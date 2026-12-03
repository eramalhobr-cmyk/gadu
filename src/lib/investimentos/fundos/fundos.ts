// Meus fundos: tipos, limites e o que a conversa usa (puro: sem rede nem banco).
import type { Classe, Ponto } from "./cvm.ts";

export const FUNDOS_MAX = 20;
export const formatarCnpj = (c: string) => c.replace(/^(\d{2})(\d{3})(\d{3})(\d{4})(\d{2})$/, "$1.$2.$3/$4-$5");
export const FUNDOS_COLS = "id, cnpj, nome, classe, cotas, cotas_ate, atualizado_em, created_at";
export const FUNDOS_COLS_LEVE = "id, cnpj, nome, classe, cotas_ate, atualizado_em, created_at";
export const INVEST_FUNDOS_ATUALIZADO = "gadu:invest-fundos-atualizado";
export const NOME_CLASSE: Record<Classe, string> = { renda_fixa: "Renda fixa", acoes: "Ações", multimercado: "Multimercado", cambial: "Cambial", outro: "Outro" };

export type ItemFundo = { id: string; cnpj: string; nome: string; classe: Classe; cotas_ate: string | null; atualizado_em: string | null; created_at?: string };
export type FundoComCotas = ItemFundo & { cotas: Ponto[] };

const sem = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const CLASSES = new Set<Classe>(["renda_fixa", "acoes", "multimercado", "cambial", "outro"]);
export const classeSegura = (v: unknown): Classe => (typeof v === "string" && CLASSES.has(v as Classe) ? (v as Classe) : "outro");

/** Cotas lidas do banco, só as válidas, em ordem. Nunca confia no formato salvo. */
export function cotasSeguras(v: unknown): Ponto[] {
  if (!Array.isArray(v)) return [];
  const out: Ponto[] = [];
  for (const p of v) {
    if (!Array.isArray(p) || typeof p[0] !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(p[0])) continue;
    const [c, pl, f, n] = [p[1], p[2], p[3], p[4]].map(Number);
    if (!(c > 0) || !Number.isFinite(pl) || !Number.isFinite(f) || !Number.isFinite(n)) continue;
    out.push([p[0], c, pl, f, n]);
  }
  return out.sort((a, b) => a[0].localeCompare(b[0]));
}

/** Junta cotas novas às antigas (a nova vence na mesma data) e guarda só os últimos `max` dias úteis. */
export function juntarCotas(antigas: readonly Ponto[], novas: readonly Ponto[], max = 300): Ponto[] {
  const m = new Map<string, Ponto>();
  for (const p of antigas) m.set(p[0], p);
  for (const p of novas) m.set(p[0], p);
  return [...m.values()].sort((a, b) => a[0].localeCompare(b[0])).slice(-max);
}

/** Acha um fundo da pessoa pelo CNPJ ou por palavras do nome. Ambíguo = null. */
export function acharFundo<T extends Pick<ItemFundo, "cnpj" | "nome">>(itens: readonly T[], busca: string): T | null {
  const d = busca.replace(/\D/g, "");
  if (d.length === 14) return itens.find((i) => i.cnpj === d) ?? null;
  const palavras = sem(busca).split(/[^a-z0-9]+/).filter((p) => p.length >= 2 && !["o", "a", "de", "do", "da", "fundo", "meu"].includes(p));
  if (!palavras.length) return null;
  const achados = itens.filter((i) => { const n = ` ${sem(i.nome).replace(/[^a-z0-9]+/g, " ")} `; return palavras.every((p) => n.includes(p.length >= 4 ? ` ${p}` : ` ${p} `)); });
  return achados.length === 1 ? achados[0] : null;
}

/** A mensagem fala de fundos de investimento (e não de "fundo do mar", "pano de fundo"...). */
export function falaDeFundos(mensagem: string): boolean {
  const t = sem(mensagem);
  if (/\b(?:pano de fundo|fundo do (?:mar|poco|quintal)|no fundo|a fundo|fundo de tela|plano de fundo)\b/.test(t)) return false;
  return /\bfundos?\b/.test(t);
}

/** Bloco do contexto: os fundos da pessoa (CNPJ, nome, classe). */
export function blocoFundos(itens: readonly ItemFundo[] | null): string {
  if (itens === null) return "\n\nMeus fundos (Investimentos): indisponível agora. Diga isso, sem inventar fundos.";
  const regra = `Para incluir ou tirar fundos, use as ações invest_fundo_adicionar e invest_fundo_remover (máximo de ${FUNDOS_MAX}). O GaDu só acompanha: não aplica nem resgata.`;
  if (!itens.length) return `\n\nMeus fundos (Investimentos): nenhum. ${regra}`;
  return `\n\nMeus fundos (Investimentos), ${itens.length} de ${FUNDOS_MAX}: ${itens.map((i) => `${i.nome} (CNPJ ${i.cnpj}, ${NOME_CLASSE[i.classe]}${i.cotas_ate ? `, cota até ${i.cotas_ate}` : ", histórico em carga"})`).join("; ")}. ${regra}`;
}
