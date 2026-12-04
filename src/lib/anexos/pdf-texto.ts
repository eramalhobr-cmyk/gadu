// Texto de um PDF SEM IA e sem biblioteca: serve para o PDF "de verdade" que o banco gera (com camada de texto).
// PDF escaneado (só imagem) devolve vazio, e aí só a leitura com IA resolve.
// Cobre o que extratos usam: streams FlateDecode, object streams, fontes simples (WinAnsi) e fontes com ToUnicode.
// Não executa nada do arquivo: só lê bytes. Limites de tamanho e de tempo protegem contra arquivo malicioso.
import { inflateSync } from "node:zlib";

type Obj = { dict: string; data: string | null };
type CMap = { bytes: number; map: Map<number, string> };

const MAX_STREAM = 8_000_000; // depois de descomprimir
const latin1 = (b: Uint8Array) => Buffer.from(b).toString("latin1");

function inflar(raw: string): string | null {
  try {
    const out = inflateSync(Buffer.from(raw, "latin1"), { maxOutputLength: MAX_STREAM });
    return out.toString("latin1");
  } catch {
    return null;
  }
}

function lerObjetos(s: string): Map<number, Obj> {
  const objs = new Map<number, Obj>();
  const re = /(\d+)\s+\d+\s+obj\b([\s\S]*?)\bendobj/g;
  for (const m of s.matchAll(re)) {
    const corpo = m[2];
    const i = corpo.search(/\bstream\r?\n/);
    if (i < 0) { objs.set(+m[1], { dict: corpo, data: null }); continue; }
    const dict = corpo.slice(0, i);
    const ini = corpo.indexOf("\n", i) + 1;
    const fim = corpo.lastIndexOf("endstream");
    let raw = corpo.slice(ini, fim < 0 ? undefined : fim).replace(/\r?\n$/, "");
    let data: string | null = raw;
    if (/\/Filter\s*\/FlateDecode|\/Filter\s*\[\s*\/FlateDecode\s*\]/.test(dict)) data = inflar(raw);
    else if (/\/Filter/.test(dict)) data = null; // outros filtros (imagens): não interessam
    raw = "";
    objs.set(+m[1], { dict, data });
  }
  // Object streams: objetos (como as fontes) guardados comprimidos dentro de outro objeto.
  for (const o of [...objs.values()]) {
    if (!/\/Type\s*\/ObjStm/.test(o.dict) || !o.data) continue;
    const n = Number(o.dict.match(/\/N\s+(\d+)/)?.[1] ?? 0);
    const first = Number(o.dict.match(/\/First\s+(\d+)/)?.[1] ?? 0);
    const nums = o.data.slice(0, first).trim().split(/\s+/).map(Number);
    for (let k = 0; k < Math.min(n, 5000); k++) {
      const num = nums[2 * k], off = nums[2 * k + 1], prox = k + 1 < n ? nums[2 * k + 3] : o.data.length - first;
      if (!Number.isFinite(num) || objs.has(num)) continue;
      objs.set(num, { dict: o.data.slice(first + off, first + prox), data: null });
    }
  }
  return objs;
}

function hexBytes(h: string): number[] {
  const t = h.replace(/[^0-9a-f]/gi, "");
  const out: number[] = [];
  for (let i = 0; i < t.length; i += 2) out.push(parseInt((t[i] + (t[i + 1] ?? "0")), 16));
  return out;
}

const utf16 = (h: string) => {
  const b = hexBytes(h);
  let s = "";
  for (let i = 0; i + 1 < b.length; i += 2) s += String.fromCharCode((b[i] << 8) | b[i + 1]);
  return s;
};

function lerCMap(s: string): CMap {
  const map = new Map<number, string>();
  const cs = s.match(/begincodespacerange\s*<([0-9a-f]+)>/i);
  const bytes = cs ? Math.max(1, Math.ceil(cs[1].length / 2)) : 2;
  for (const bloco of s.matchAll(/beginbfchar([\s\S]*?)endbfchar/gi)) {
    for (const m of bloco[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]*)>/gi)) map.set(parseInt(m[1], 16), utf16(m[2]));
  }
  for (const bloco of s.matchAll(/beginbfrange([\s\S]*?)endbfrange/gi)) {
    for (const m of bloco[1].matchAll(/<([0-9a-f]+)>\s*<([0-9a-f]+)>\s*(<[0-9a-f]+>|\[[^\]]*\])/gi)) {
      const a = parseInt(m[1], 16), z = Math.min(parseInt(m[2], 16), a + 5000);
      if (m[3].startsWith("[")) {
        const itens = [...m[3].matchAll(/<([0-9a-f]+)>/gi)].map((x) => utf16(x[1]));
        for (let c = a; c <= z && c - a < itens.length; c++) map.set(c, itens[c - a]);
      } else {
        const base = utf16(m[3].slice(1, -1));
        const ult = base.charCodeAt(base.length - 1);
        for (let c = a; c <= z; c++) map.set(c, base.slice(0, -1) + String.fromCharCode(ult + (c - a)));
      }
    }
  }
  return { bytes, map };
}

/** Nome do recurso (/F1) → mapa da fonte. Aproximação: junta os recursos de todas as páginas. */
function fontes(objs: Map<number, Obj>): Map<string, CMap | null> {
  const out = new Map<string, CMap | null>();
  const cmapDe = (ref: number): CMap | null => {
    const f = objs.get(ref);
    const tu = f?.dict.match(/\/ToUnicode\s+(\d+)\s+\d+\s+R/);
    const c = tu ? objs.get(+tu[1])?.data : null;
    return c ? lerCMap(c) : null;
  };
  const registrar = (txt: string) => {
    for (const m of txt.matchAll(/\/([^\s/<>[\]()]+)\s+(\d+)\s+\d+\s+R/g)) if (!out.has(m[1])) out.set(m[1], cmapDe(+m[2]));
  };
  for (const o of objs.values()) {
    for (const m of o.dict.matchAll(/\/Font\s*<<([\s\S]*?)>>/g)) registrar(m[1]);
    const ref = o.dict.match(/\/Font\s+(\d+)\s+\d+\s+R/);
    if (ref) registrar(objs.get(+ref[1])?.dict ?? "");
  }
  return out;
}

type Seg = { y: number; x: number; t: string; ordem: number; tam: number };

function literal(s: string, i: number): [number[], number] {
  const out: number[] = [];
  let nivel = 1;
  i++;
  while (i < s.length && nivel > 0) {
    const ch = s[i];
    if (ch === "\\") {
      const n = s[i + 1];
      const esc: Record<string, number> = { n: 10, r: 13, t: 9, b: 8, f: 12, "(": 40, ")": 41, "\\": 92 };
      if (n in esc) { out.push(esc[n]); i += 2; continue; }
      if (/[0-7]/.test(n)) { const m = s.slice(i + 1, i + 4).match(/^[0-7]{1,3}/)![0]; out.push(parseInt(m, 8) & 255); i += 1 + m.length; continue; }
      i += 2; continue; // quebra de linha escapada e outros
    }
    if (ch === "(") nivel++;
    else if (ch === ")") { nivel--; if (nivel === 0) break; }
    out.push(ch.charCodeAt(0) & 255);
    i++;
  }
  return [out, i + 1];
}

function decodificarTexto(b: number[], f: CMap | null | undefined): string {
  if (!f) return String.fromCharCode(...b);
  let s = "";
  for (let i = 0; i + f.bytes <= b.length; i += f.bytes) {
    let c = 0;
    for (let k = 0; k < f.bytes; k++) c = (c << 8) | b[i + k];
    s += f.map.get(c) ?? (f.bytes === 1 ? String.fromCharCode(c) : "");
  }
  return s;
}

function segmentos(conteudo: string, fs: Map<string, CMap | null>, ordem0: number): Seg[] {
  const segs: Seg[] = [];
  const pilha: (number | string | number[][] | null)[] = [];
  let fonte: CMap | null | undefined;
  let x = 0, y = 0, lx = 0, ly = 0, sx = 1, sy = 1, lead = 0, tam = 10;
  let arr: (number[] | number)[] | null = null;
  const emitir = (t: string) => { if (t) segs.push({ x, y, t, ordem: ordem0 + segs.length, tam: Math.abs(tam * sx) || 10 }); };
  let i = 0;
  const n = conteudo.length;
  while (i < n) {
    const ch = conteudo[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === "%") { while (i < n && conteudo[i] !== "\n") i++; continue; }
    if (ch === "(") { const [b, j] = literal(conteudo, i); i = j; if (arr) arr.push(b); else pilha.push(decodificarTexto(b, fonte)); continue; }
    if (ch === "<" && conteudo[i + 1] !== "<") { const j = conteudo.indexOf(">", i); const b = hexBytes(conteudo.slice(i + 1, j)); i = j + 1; if (arr) arr.push(b); else pilha.push(decodificarTexto(b, fonte)); continue; }
    if (ch === "<" || ch === ">") { i += 2; continue; }
    if (ch === "[") { arr = []; i++; continue; }
    if (ch === "]") {
      let t = "";
      for (const it of arr ?? []) t += typeof it === "number" ? (it < -180 ? " " : "") : decodificarTexto(it, fonte);
      pilha.push(t); arr = null; i++; continue;
    }
    const m = conteudo.slice(i, i + 64).match(/^(\/[^\s/<>[\]()%]*|[+-]?(?:\d+\.?\d*|\.\d+)|[A-Za-z'"*]+[0-9]?)/);
    if (!m) { i++; continue; }
    const tok = m[1];
    i += tok.length;
    if (/^[+-]?(\d|\.)/.test(tok)) { if (arr) arr.push(Number(tok)); else pilha.push(Number(tok)); continue; }
    if (tok.startsWith("/")) { pilha.push(tok.slice(1)); continue; }
    const num = (k: number) => Number(pilha[pilha.length - k]) || 0;
    switch (tok) {
      case "Tf": fonte = fs.get(String(pilha[pilha.length - 2])); tam = num(1) || tam; break;
      case "BT": x = lx = 0; y = ly = 0; sx = sy = 1; break;
      case "Tm": sx = num(6) || 1; sy = num(3) || 1; x = lx = num(2); y = ly = num(1); break;
      case "Td": lx += num(2) * sx; ly += num(1) * sy; x = lx; y = ly; break;
      case "TD": lead = -num(1); lx += num(2) * sx; ly += num(1) * sy; x = lx; y = ly; break;
      case "TL": lead = num(1); break;
      case "T*": ly -= lead * sy; x = lx; y = ly; break;
      case "Tj": case "TJ": emitir(String(pilha[pilha.length - 1] ?? "")); break;
      case "'": case '"': ly -= lead * sy; x = lx; y = ly; emitir(String(pilha[pilha.length - 1] ?? "")); break;
    }
    pilha.length = 0;
  }
  return segs;
}

/** Largura aproximada (em "ems") de uma fonte sem serifa, como Arial e Helvetica. */
function largura(t: string): number {
  let w = 0;
  for (const c of t) {
    if (c === "M" || c === "W" || c === "m" || c === "w") w += 0.85;
    else if (c === "I" || c === "J") w += 0.3;
    else if (/[A-ZÀ-Ý]/.test(c)) w += 0.69;
    else if (/[iljtfr]/.test(c)) w += 0.29;
    else if (/[\s.,:;/'|!]/.test(c)) w += 0.28;
    else w += 0.556;
  }
  return w;
}

/** Junta os pedaços em linhas (mesma altura, da esquerda para a direita). */
function juntar(segs: Seg[]): string {
  const linhas: { y: number; segs: Seg[] }[] = [];
  for (const s of segs) {
    const l = linhas.length ? linhas[linhas.length - 1] : null;
    if (l && Math.abs(l.y - s.y) <= 2) l.segs.push(s);
    else linhas.push({ y: s.y, segs: [s] });
  }
  // Sem a largura real das letras: estima pela forma da letra (largura()). Pedaço colado no anterior (kerning) não ganha espaço.
  return linhas.map((l) => {
    let out = "", fim = -Infinity;
    for (const s of l.segs.sort((a, b) => a.x - b.x || a.ordem - b.ordem)) {
      out += out && s.x - fim > s.tam * 0.25 ? ` ${s.t}` : s.t;
      fim = Math.max(fim, s.x + largura(s.t) * s.tam);
    }
    return out.replace(/\s+/g, " ").trim();
  }).filter(Boolean).join("\n");
}

/** Texto do PDF, linha a linha. Vazio quando não há camada de texto (PDF escaneado) ou o formato não é suportado. */
export function textoDoPdf(bytes: Uint8Array, maxChars = 200_000): string {
  const s = latin1(bytes);
  if (!s.startsWith("%PDF")) return "";
  if (/\/Encrypt\b/.test(s)) return ""; // PDF com senha: não dá para ler sem a senha
  const objs = lerObjetos(s);
  const fs = fontes(objs);
  const partes: string[] = [];
  let total = 0;
  const nums = [...objs.keys()].sort((a, b) => a - b);
  for (const k of nums) {
    const o = objs.get(k)!;
    if (!o.data || !/\bBT\b/.test(o.data) || !/T[jJ]|'/.test(o.data)) continue;
    if (/\/Type\s*\/(XObject|ObjStm|XRef)/.test(o.dict) && !/\/Subtype\s*\/Form/.test(o.dict)) continue;
    const t = juntar(segmentos(o.data, fs, 0));
    if (t) { partes.push(t); total += t.length; }
    if (total > maxChars) break;
  }
  return partes.join("\n").replace(/[\u0000-\u0008\u000b-\u001f]/g, "").slice(0, maxChars);
}
