// Dados abertos da CVM (dados.cvm.gov.br, sem chave e sem custo): informe diário dos fundos (cota, patrimônio, captação,
// resgate, cotistas) e cadastro das classes (nome, situação, classificação). Leitor próprio: nenhum código de biblioteca
// de terceiros foi copiado. Só o CNPJ público sai daqui; nenhum dado da pessoa vai à CVM (os arquivos são baixados inteiros).
import { inflateRawSync } from "node:zlib";

export type Classe = "renda_fixa" | "acoes" | "multimercado" | "cambial" | "outro";
/** [data AAAA-MM-DD, cota, patrimônio líquido, captação líquida do dia, cotistas] */
export type Ponto = [string, number, number, number, number];
export type FundoCatalogo = { cnpj: string; nome: string; classe: Classe; pl: number };

export const HOST_CVM = "https://dados.cvm.gov.br";
export const urlInforme = (ano: number, mes: number) => `${HOST_CVM}/dados/FI/DOC/INF_DIARIO/DADOS/inf_diario_fi_${ano}${String(mes).padStart(2, "0")}.zip`;
export const URL_CADASTRO = `${HOST_CVM}/dados/FI/CAD/DADOS/registro_fundo_classe.zip`;

const MAX_ZIP = 40 * 1024 * 1024;
const MAX_CSV = 160 * 1024 * 1024;
const PRAZO_MS = 45_000;

export const soDigitos = (v: string) => v.replace(/\D/g, "");
export const cnpjValido = (v: string) => /^\d{14}$/.test(v) && !/^(\d)\1{13}$/.test(v) && dv(v.slice(0, 12)) === v.slice(12);
function dv(base: string): string {
  const calc = (s: string, pesos: number[]) => { const r = s.split("").reduce((t, d, i) => t + Number(d) * pesos[i], 0) % 11; return r < 2 ? 0 : 11 - r; };
  const p1 = [5, 4, 3, 2, 9, 8, 7, 6, 5, 4, 3, 2];
  const d1 = calc(base, p1);
  const d2 = calc(base + d1, [6, ...p1]);
  return `${d1}${d2}`;
}

/** Lê um arquivo de um ZIP (diretório central; deflate ou sem compressão). Tamanhos com teto: nada de bomba de compressão. */
export function lerZip(buf: Uint8Array, nome?: (n: string) => boolean): Map<string, Buffer> {
  const b = Buffer.from(buf.buffer, buf.byteOffset, buf.byteLength);
  let fim = -1;
  for (let i = b.length - 22; i >= Math.max(0, b.length - 22 - 65_535); i--) if (b.readUInt32LE(i) === 0x06054b50) { fim = i; break; }
  if (fim < 0) throw new Error("zip inválido");
  const total = b.readUInt16LE(fim + 10);
  let p = b.readUInt32LE(fim + 16);
  const out = new Map<string, Buffer>();
  for (let k = 0; k < total; k++) {
    if (p + 46 > b.length || b.readUInt32LE(p) !== 0x02014b50) throw new Error("zip inválido");
    const metodo = b.readUInt16LE(p + 10), comp = b.readUInt32LE(p + 20), tam = b.readUInt32LE(p + 24);
    const n = b.readUInt16LE(p + 28), e = b.readUInt16LE(p + 30), c = b.readUInt16LE(p + 32), local = b.readUInt32LE(p + 42);
    const arquivo = b.toString("latin1", p + 46, p + 46 + n);
    p += 46 + n + e + c;
    if (nome && !nome(arquivo)) continue;
    if (tam > MAX_CSV || local + 30 > b.length || b.readUInt32LE(local) !== 0x04034b50) throw new Error("zip inválido");
    const ini = local + 30 + b.readUInt16LE(local + 26) + b.readUInt16LE(local + 28);
    const dados = b.subarray(ini, ini + comp);
    if (metodo === 0) out.set(arquivo, Buffer.from(dados));
    else if (metodo === 8) out.set(arquivo, inflateRawSync(dados, { maxOutputLength: MAX_CSV }));
    else throw new Error("compressão não suportada");
  }
  return out;
}

/** Baixa um ZIP da CVM com prazo, sem redirecionamento e com teto de tamanho. 404 (mês sem arquivo) = null. */
export async function baixarZip(url: string, consultar: typeof fetch = fetch): Promise<Uint8Array | null> {
  if (!url.startsWith(`${HOST_CVM}/`)) throw new Error("host não permitido");
  const r = await consultar(url, { redirect: "error", cache: "no-store", signal: AbortSignal.timeout(PRAZO_MS) });
  if (r.status === 404) { void r.body?.cancel().catch(() => {}); return null; }
  if (!r.ok) { void r.body?.cancel().catch(() => {}); throw new Error(`CVM respondeu ${r.status}`); }
  const tam = Number(r.headers.get("content-length") ?? 0);
  if (tam > MAX_ZIP) { void r.body?.cancel().catch(() => {}); throw new Error("arquivo grande demais"); }
  const buf = new Uint8Array(await r.arrayBuffer());
  if (buf.byteLength > MAX_ZIP) throw new Error("arquivo grande demais");
  return buf;
}

const num = (v: string | undefined) => { const n = Number((v ?? "").trim()); return Number.isFinite(n) ? n : NaN; };

/**
 * Informe diário de um mês, só para os CNPJs pedidos. Lê a linha da classe (sem subclasse); se o fundo só tiver linhas de
 * subclasse, usa a primeira subclasse dele. Aceita o cabeçalho antigo (CNPJ_FUNDO) e o da Resolução 175 (CNPJ_FUNDO_CLASSE).
 */
export function lerInforme(csv: string, cnpjs: ReadonlySet<string>): Map<string, Ponto[]> {
  const out = new Map<string, Ponto[]>();
  const fim1 = csv.indexOf("\n");
  if (fim1 < 0) return out;
  const cab = csv.slice(0, fim1).replace(/\r$/, "").split(";");
  const col = (...nomes: string[]) => cab.findIndex((c) => nomes.includes(c.trim()));
  const iCnpj = col("CNPJ_FUNDO_CLASSE", "CNPJ_FUNDO"), iSub = col("ID_SUBCLASSE"), iData = col("DT_COMPTC"), iCota = col("VL_QUOTA");
  const iPl = col("VL_PATRIM_LIQ"), iCapt = col("CAPTC_DIA"), iResg = col("RESG_DIA"), iCot = col("NR_COTST");
  if ([iCnpj, iData, iCota, iPl].some((i) => i < 0)) throw new Error("cabeçalho do informe mudou");
  const subs = new Map<string, { sub: string; pts: Ponto[] }>();
  let ini = fim1 + 1;
  while (ini < csv.length) {
    let fim = csv.indexOf("\n", ini);
    if (fim < 0) fim = csv.length;
    const linha = csv.slice(ini, fim);
    ini = fim + 1;
    // Atalho: só separa a linha toda quando o CNPJ interessa.
    const a = iCnpj === 0 ? 0 : nthSep(linha, iCnpj);
    if (a < 0) continue;
    const b = linha.indexOf(";", a);
    const cnpj = soDigitos(linha.slice(a, b < 0 ? undefined : b));
    if (!cnpjs.has(cnpj)) continue;
    const f = linha.replace(/\r$/, "").split(";");
    const data = (f[iData] ?? "").trim(), cota = num(f[iCota]), pl = num(f[iPl]);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(data) || !(cota > 0) || cota > 1e12 || !(pl >= 0)) continue;
    const capt = iCapt >= 0 ? num(f[iCapt]) : 0, resg = iResg >= 0 ? num(f[iResg]) : 0, cot = iCot >= 0 ? num(f[iCot]) : 0;
    const p: Ponto = [data, cota, pl, (Number.isFinite(capt) ? capt : 0) - (Number.isFinite(resg) ? resg : 0), Number.isFinite(cot) ? cot : 0];
    const sub = iSub >= 0 ? (f[iSub] ?? "").trim() : "";
    if (!sub) { const l = out.get(cnpj) ?? []; l.push(p); out.set(cnpj, l); continue; }
    const s = subs.get(cnpj);
    if (!s) subs.set(cnpj, { sub, pts: [p] });
    else if (s.sub === sub) s.pts.push(p);
  }
  for (const [cnpj, s] of subs) if (!out.has(cnpj)) out.set(cnpj, s.pts);
  for (const l of out.values()) l.sort((x, y) => x[0].localeCompare(y[0]));
  return out;
}
function nthSep(linha: string, n: number): number {
  let i = -1;
  for (let k = 0; k < n; k++) { i = linha.indexOf(";", i + 1); if (i < 0) return -1; }
  return i + 1;
}

const sem = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
export function classeDe(classificacao: string): Classe {
  const c = sem(classificacao);
  if (c.includes("renda fixa")) return "renda_fixa";
  if (c.includes("acoes")) return "acoes";
  if (c.includes("multimercado")) return "multimercado";
  if (c.includes("cambial")) return "cambial";
  return "outro";
}
const nomeLimpo = (v: string) => v.replace(/[^\p{L}\p{N} .,&()/\-+]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 160);

/** Cadastro das classes: só fundos FIF em funcionamento normal (os que têm cota diária aberta). */
export function lerCadastro(csv: string): FundoCatalogo[] {
  const linhas = csv.split("\n");
  const cab = (linhas[0] ?? "").replace(/\r$/, "").split(";");
  const col = (n: string) => cab.findIndex((c) => c.trim() === n);
  const iCnpj = col("CNPJ_Classe"), iTipo = col("Tipo_Classe"), iNome = col("Denominacao_Social"), iSit = col("Situacao"), iCls = col("Classificacao"), iPl = col("Patrimonio_Liquido");
  if ([iCnpj, iTipo, iNome, iSit].some((i) => i < 0)) throw new Error("cabeçalho do cadastro mudou");
  const out: FundoCatalogo[] = [];
  const vistos = new Set<string>();
  for (let k = 1; k < linhas.length; k++) {
    const f = linhas[k].replace(/\r$/, "").split(";");
    if (!/FIF\b/.test(f[iTipo] ?? "") || (f[iSit] ?? "").trim() !== "Em Funcionamento Normal") continue;
    const cnpj = soDigitos(f[iCnpj] ?? "").padStart(14, "0");
    const nome = nomeLimpo(f[iNome] ?? "");
    if (!/^\d{14}$/.test(cnpj) || !nome || vistos.has(cnpj)) continue;
    vistos.add(cnpj);
    const pl = num(f[iPl]);
    out.push({ cnpj, nome, classe: classeDe(iCls >= 0 ? f[iCls] ?? "" : ""), pl: Number.isFinite(pl) ? pl : 0 });
  }
  return out;
}

/** Busca por CNPJ (exato) ou por palavras do nome (todas precisam aparecer). Maiores patrimônios primeiro. */
export function buscarNoCatalogo(cat: readonly FundoCatalogo[], q: string, max = 10): FundoCatalogo[] {
  const d = soDigitos(q);
  if (d.length === 14) return cat.filter((f) => f.cnpj === d).slice(0, 1);
  const palavras = sem(q).split(/[^a-z0-9]+/).filter((p) => p.length >= 2 && !["de", "do", "da", "fundo", "fundos", "fi", "o", "a"].includes(p));
  if (!palavras.length) return [];
  return cat.filter((f) => { const n = ` ${sem(f.nome).replace(/[^a-z0-9]+/g, " ")} `; return palavras.every((p) => n.includes(p.length >= 4 ? ` ${p}` : ` ${p} `)); })
    .sort((a, b) => b.pl - a.pl).slice(0, max);
}

let cache: { em: number; dados: Promise<FundoCatalogo[]> } | null = null;
const VALIDADE = 12 * 3_600_000;
/** Cadastro em memória por 12 h (a instância é reaproveitada); um pedido de cada vez baixa o arquivo (~7 MB). */
export function carregarCatalogo(consultar: typeof fetch = fetch, agora = Date.now()): Promise<FundoCatalogo[]> {
  if (cache && agora - cache.em < VALIDADE) return cache.dados;
  const dados = (async () => {
    const zip = await baixarZip(URL_CADASTRO, consultar);
    if (!zip) throw new Error("cadastro indisponível");
    const arq = lerZip(zip, (n) => n === "registro_classe.csv").get("registro_classe.csv");
    if (!arq) throw new Error("cadastro sem registro_classe.csv");
    return lerCadastro(new TextDecoder("latin1").decode(arq));
  })();
  cache = { em: agora, dados };
  dados.catch(() => { if (cache?.dados === dados) cache = null; });
  return dados;
}
/** Só para testes. */
export const limparCacheCatalogo = () => { cache = null; };
