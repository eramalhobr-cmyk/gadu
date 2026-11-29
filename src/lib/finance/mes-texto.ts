// Mês dito na conversa ("de novembro", "do mês passado", "dezembro de 2026") → ano e mês. Puro.
import { MESES, type YM } from "./types.ts";

const sem = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const NOMES = MESES.map(sem); // "marco" sem cedilha

/** 1 a 12 a partir de número ou nome ("nov", "novembro", "março"); senão null. */
export function mesNumero(v: unknown): number | null {
  if (typeof v === "number") return Number.isInteger(v) && v >= 1 && v <= 12 ? v : null;
  if (typeof v !== "string") return null;
  const k = sem(v.trim());
  if (/^\d{1,2}$/.test(k)) return mesNumero(Number(k));
  if (k.length < 3) return null;
  const i = NOMES.findIndex((n) => n === k || n.startsWith(k));
  return i >= 0 ? i + 1 : null;
}

const idx = ({ ano, mes }: YM) => ano * 12 + (mes - 1);

/**
 * Ano do mês dito sem ano: o mais perto de hoje (dezembro dito em janeiro é o que passou; janeiro dito em dezembro é o que vem).
 * Empate (6 meses de distância) fica no futuro. Com ano, usa o ano.
 */
export function resolverMes(mes: number, ano: number | null, hoje: YM): YM {
  if (ano) return { ano, mes };
  const h = idx(hoje);
  const cands = [hoje.ano - 1, hoje.ano, hoje.ano + 1].map((a) => ({ ano: a, mes }));
  cands.sort((x, y) => Math.abs(idx(x) - h) - Math.abs(idx(y) - h) || idx(y) - idx(x));
  return cands[0];
}

const somar = (ym: YM, d: number): YM => { const i = idx(ym) + d; return { ano: Math.floor(i / 12), mes: (i % 12) + 1 }; };

const RE_NOME = new RegExp(`\\b(?:(?:de|do mes de|referente a|referente ao mes de|em|no mes de|para|pra)\\s+)?(${NOMES.join("|")})(?:\\s+de\\s+(20\\d\\d))?\\b`);
const RE_REL: [RegExp, number][] = [
  [/\b(?:do|deste|desse|neste|nesse|este|esse|no)\s+mes\s+passado\b|\bdo mes anterior\b/, -1],
  [/\b(?:do|para o|pro|no)\s+(?:proximo mes|mes que vem)\b/, 1],
  [/\b(?:deste|desse|neste|nesse|este|esse|do)\s+mes\b/, 0],
];

/** Acha o mês num texto já normalizado (minúsculas, sem acento). Devolve o mês e o texto sem o trecho do mês. */
export function extrairMes(t: string, hoje: YM): { ym: YM | null; resto: string } {
  for (const [re, d] of RE_REL) {
    const m = re.exec(t);
    if (m) return { ym: somar(hoje, d), resto: (t.slice(0, m.index) + " " + t.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim() };
  }
  const m = RE_NOME.exec(t);
  if (!m) return { ym: null, resto: t };
  const mes = NOMES.indexOf(m[1]) + 1;
  const ano = m[2] ? Number(m[2]) : null;
  return { ym: resolverMes(mes, ano, hoje), resto: (t.slice(0, m.index) + " " + t.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim() };
}

export const nomeMes = ({ ano, mes }: YM) => `${MESES[mes - 1]} de ${ano}`;
