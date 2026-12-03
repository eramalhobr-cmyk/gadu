// Leitura de boleto e de Pix "copia e cola" sem IA e sem custo: só as regras públicas da Febraban e do Banco Central.
//  - Boleto bancário: código de barras (44 dígitos) ou linha digitável (47). Valor e vencimento vêm no próprio código.
//  - Conta de consumo e tributo (começa com 8): código (44) ou linha (48). Valor vem no código; vencimento, em geral, não.
//  - Pix copia e cola (BR Code, começa com 000201): valor (campo 54) e nome de quem recebe (59), quando vierem.
// Os dígitos verificadores são conferidos: um número errado não vira conta.

export type LeituraBoleto = {
  tipo: "boleto" | "convenio";
  /** Código de barras de 44 dígitos (guardado só na tela, nunca no banco). */
  codigo: string;
  /** Valor em reais; null quando o código não traz valor (valor livre). */
  valor: number | null;
  /** Vencimento AAAA-MM-DD; null quando não vem no código. */
  vencimento: string | null;
  /** Banco emissor (3 dígitos), só no boleto bancário. */
  banco: string | null;
};

export type LeituraPix = { tipo: "pix"; valor: number | null; nome: string | null; cidade: string | null };

export type Leitura = LeituraBoleto | LeituraPix;

const soDigitos = (s: string) => s.replace(/\D/g, "");

/** Módulo 10 (pesos 2 e 1 a partir da direita), usado nos campos da linha digitável e no convênio com identificador 6 ou 7. */
export function mod10(num: string): number {
  let soma = 0;
  let peso = 2;
  for (let i = num.length - 1; i >= 0; i--) {
    let p = Number(num[i]) * peso;
    if (p > 9) p = Math.floor(p / 10) + (p % 10);
    soma += p;
    peso = peso === 2 ? 1 : 2;
  }
  return (10 - (soma % 10)) % 10;
}

/** Módulo 11 (pesos 2 a 9 a partir da direita). `boleto`: resto que daria 0, 10 ou 11 vira 1; convênio: resto 0 ou 1 vira 0. */
export function mod11(num: string, modo: "boleto" | "convenio"): number {
  let soma = 0;
  let peso = 2;
  for (let i = num.length - 1; i >= 0; i--) {
    soma += Number(num[i]) * peso;
    peso = peso === 9 ? 2 : peso + 1;
  }
  const resto = soma % 11;
  if (modo === "convenio") return resto === 0 || resto === 1 ? 0 : 11 - resto;
  const dv = 11 - resto;
  return dv === 0 || dv === 10 || dv === 11 ? 1 : dv;
}

const DIA_MS = 86_400_000;
const BASE_ANTIGA = Date.UTC(1997, 9, 7); // fator 0 = 07/10/1997
const BASE_NOVA = Date.UTC(2025, 1, 22); // o fator chegou a 9999 em 21/02/2025 e voltou a 1000 em 22/02/2025
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);

/** Fator de vencimento → data. Desde 2025 o fator recomeça em 1000; fica a data mais perto de hoje. 0 = sem vencimento. */
export function vencimentoDoFator(fator: number, hojeMs: number): string | null {
  if (!Number.isInteger(fator) || fator <= 0) return null;
  const antiga = BASE_ANTIGA + fator * DIA_MS;
  if (fator < 1000) return iso(antiga);
  const nova = BASE_NOVA + (fator - 1000) * DIA_MS;
  return Math.abs(nova - hojeMs) < Math.abs(antiga - hojeMs) ? iso(nova) : iso(antiga);
}

function boletoDoCodigo(c: string, hojeMs: number): LeituraBoleto | null {
  if (!/^\d{44}$/.test(c) || c[0] === "8") return null;
  if (mod11(c.slice(0, 4) + c.slice(5), "boleto") !== Number(c[4])) return null;
  const centavos = Number(c.slice(9, 19));
  return { tipo: "boleto", codigo: c, valor: centavos > 0 ? centavos / 100 : null, vencimento: vencimentoDoFator(Number(c.slice(5, 9)), hojeMs), banco: c.slice(0, 3) };
}

function convenioDoCodigo(c: string): LeituraBoleto | null {
  if (!/^\d{44}$/.test(c) || c[0] !== "8") return null;
  const id = c[2];
  const modo = id === "6" || id === "7" ? "mod10" : id === "8" || id === "9" ? "mod11" : null;
  if (!modo) return null;
  const sem = c.slice(0, 3) + c.slice(4);
  const dv = modo === "mod10" ? mod10(sem) : mod11(sem, "convenio");
  if (dv !== Number(c[3])) return null;
  // Identificador 6 ou 8: valor efetivo em reais; 7 ou 9: valor de referência (índice), que não serve como valor.
  const centavos = Number(c.slice(4, 15));
  const valor = (id === "6" || id === "8") && centavos > 0 ? centavos / 100 : null;
  return { tipo: "convenio", codigo: c, valor, vencimento: null, banco: null };
}

/** Linha digitável do boleto (47) → código de barras, conferindo os três campos. */
function linhaBoletoParaCodigo(l: string): string | null {
  if (!/^\d{47}$/.test(l)) return null;
  const campos: [number, number][] = [[0, 9], [10, 20], [21, 31]];
  for (const [a, b] of campos) if (mod10(l.slice(a, b)) !== Number(l[b])) return null;
  return l.slice(0, 4) + l[32] + l.slice(33, 47) + l.slice(4, 9) + l.slice(10, 20) + l.slice(21, 31);
}

/** Linha do convênio (48 = 4 blocos de 11 + DV) → código de barras, conferindo cada bloco. */
function linhaConvenioParaCodigo(l: string): string | null {
  if (!/^8\d{47}$/.test(l)) return null;
  const id = l[2];
  const f = id === "6" || id === "7" ? (s: string) => mod10(s) : id === "8" || id === "9" ? (s: string) => mod11(s, "convenio") : null;
  if (!f) return null;
  let codigo = "";
  for (let i = 0; i < 4; i++) {
    const bloco = l.slice(i * 12, i * 12 + 11);
    if (f(bloco) !== Number(l[i * 12 + 11])) return null;
    codigo += bloco;
  }
  return codigo;
}

/** Um número (só dígitos) → boleto ou convênio validado, ou null. */
export function lerNumeroBoleto(digitos: string, hojeMs = Date.now()): LeituraBoleto | null {
  const d = soDigitos(digitos);
  if (d.length === 44) return d[0] === "8" ? convenioDoCodigo(d) : boletoDoCodigo(d, hojeMs);
  if (d.length === 47) { const c = linhaBoletoParaCodigo(d); return c ? boletoDoCodigo(c, hojeMs) : null; }
  if (d.length === 48) { const c = linhaConvenioParaCodigo(d); return c ? convenioDoCodigo(c) : null; }
  return null;
}

// ---- Pix (BR Code / EMV) ----
function tlv(s: string): Map<string, string> | null {
  const m = new Map<string, string>();
  let i = 0;
  while (i < s.length) {
    if (i + 4 > s.length) return null;
    const id = s.slice(i, i + 2);
    const len = Number(s.slice(i + 2, i + 4));
    if (!/^\d{2}$/.test(s.slice(i + 2, i + 4)) || i + 4 + len > s.length) return null;
    m.set(id, s.slice(i + 4, i + 4 + len));
    i += 4 + len;
  }
  return m;
}

/** CRC16-CCITT (0x1021, início 0xFFFF), o do BR Code. */
export function crc16(s: string): string {
  let crc = 0xffff;
  for (let i = 0; i < s.length; i++) {
    crc ^= s.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) crc = crc & 0x8000 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

export function lerPix(texto: string): LeituraPix | null {
  const i = texto.indexOf("000201");
  if (i < 0) return null;
  // O nome de quem recebe pode ter espaços: o código vai até o "6304" + CRC que confere (o CRC cobre tudo antes dele).
  let s = "";
  for (let j = texto.indexOf("6304", i + 6); j >= 0 && j - i < 600; j = texto.indexOf("6304", j + 1)) {
    const c = texto.slice(i, j + 8);
    if (/[0-9A-Fa-f]{4}$/.test(c) && crc16(c.slice(0, -4)) === c.slice(-4).toUpperCase()) { s = c; break; }
  }
  if (s.length < 30) return null;
  const m = tlv(s);
  // Precisa ter a conta de quem recebe (campos 26 a 51).
  if (!m || ![...m.keys()].some((k) => Number(k) >= 26 && Number(k) <= 51)) return null;
  const v = m.get("54");
  const valor = v && /^\d{1,10}(\.\d{1,2})?$/.test(v) && Number(v) > 0 ? Number(v) : null;
  const limpa = (x: string | undefined) => (x ? x.replace(/\s+/g, " ").trim().slice(0, 60) || null : null);
  return { tipo: "pix", valor, nome: limpa(m.get("59")), cidade: limpa(m.get("60")) };
}

/**
 * Procura um boleto ou um Pix em qualquer texto (o que veio do "Compartilhar", o que a pessoa colou ou o que a câmera leu).
 * Aceita a linha digitável com pontos e espaços, como os bancos mostram.
 */
export function lerTexto(texto: string, hojeMs = Date.now()): Leitura | null {
  const t = String(texto ?? "").slice(0, 4000);
  const pix = lerPix(t);
  if (pix) return pix;
  const candidatos = t.match(/\d[\d.\s-]{42,70}\d/g) ?? [];
  for (const c of candidatos) {
    const r = lerNumeroBoleto(c, hojeMs);
    if (r) return r;
  }
  // Sem separadores fixos: tenta o texto inteiro só com os dígitos (por exemplo, a linha quebrada em várias linhas).
  return lerNumeroBoleto(soDigitos(t), hojeMs);
}

/** Nome sugerido para a conta, a partir do banco ou do convênio. A pessoa pode trocar. */
export function nomeSugerido(l: Leitura): string {
  if (l.tipo === "pix") return l.nome ? `Pix ${l.nome}` : "Pix";
  if (l.tipo === "convenio") {
    const seg = l.codigo[1];
    return seg === "1" ? "Prefeitura" : seg === "2" ? "Saneamento" : seg === "3" ? "Energia ou gás" : seg === "4" ? "Telecomunicação" : seg === "5" ? "Órgão público" : "Conta";
  }
  return "Boleto";
}
