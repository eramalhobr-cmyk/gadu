// Lançar as contas fixas de um mês (fase Conversa): propõe, para cada despesa cadastrada que ainda não tem valor no mês,
// o último valor dos meses anteriores. Puro: sem banco. A conversa e a tela usam a mesma função; quem grava é a pessoa
// (PUT /api/finance/itens/:id/mes, um item por vez, com Desfazer).
import type { Item, ItemMes, YM } from "./types.ts";

/** Quantos meses para trás procurar o último valor. Uma conta sem valor há mais tempo que isso parou (não é relançada). */
export const JANELA_FIXOS = 3;
/** No máximo, quantos itens num lançamento (o cartão e a fala ficam legíveis). */
export const MAX_FIXOS = 30;

export type FixoProposto = { itemId: string; nome: string; grupo: string; valor: number; de: YM };
export type PropostaFixos = { alvo: YM; itens: FixoProposto[]; jaLancados: number };

const idx = ({ ano, mes }: YM) => ano * 12 + (mes - 1);
const deIdx = (i: number): YM => ({ ano: Math.floor(i / 12), mes: (i % 12) + 1 });

/** Último valor do item nos `janela` meses antes do alvo (o mais recente), ou null. */
export function ultimoValor(meses: ItemMes[], itemId: string, alvo: YM, janela = JANELA_FIXOS): { valor: number; de: YM } | null {
  const a = idx(alvo);
  let melhor: ItemMes | null = null;
  for (const m of meses) {
    if (m.item_id !== itemId) continue;
    const i = idx(m);
    if (i >= a || i < a - janela) continue;
    if (!melhor || i > idx(melhor)) melhor = m;
  }
  return melhor ? { valor: melhor.valor, de: deIdx(idx(melhor)) } : null;
}

/** Despesas sem valor no mês-alvo e com valor recente. `jaLancados` = despesas que já têm valor no alvo. Ordem do cadastro. */
export function proporFixos(itens: Item[], meses: ItemMes[], alvo: YM, janela = JANELA_FIXOS): PropostaFixos {
  const noAlvo = new Set(meses.filter((m) => m.ano === alvo.ano && m.mes === alvo.mes).map((m) => m.item_id));
  const despesas = itens.filter((i) => i.tipo === "despesa").sort((a, b) => a.grupo.localeCompare(b.grupo, "pt-BR") || a.ordem - b.ordem || a.nome.localeCompare(b.nome, "pt-BR"));
  const propostos: FixoProposto[] = [];
  let jaLancados = 0;
  for (const d of despesas) {
    if (noAlvo.has(d.id)) { jaLancados++; continue; }
    const u = ultimoValor(meses, d.id, alvo, janela);
    if (u) propostos.push({ itemId: d.id, nome: d.nome, grupo: d.grupo, valor: u.valor, de: u.de });
  }
  return { alvo, itens: propostos.slice(0, MAX_FIXOS), jaLancados };
}

/** Soma em centavos (sem erro de ponto flutuante). */
export const totalFixos = (itens: { valor: number }[]): number => itens.reduce((s, i) => s + Math.round(i.valor * 100), 0) / 100;
