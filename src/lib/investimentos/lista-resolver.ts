// Servidor: resolve as ações de Minha lista SÓ entre os itens da própria pessoa (cliente da sessão + user_id, além da RLS).
// Nada é gravado aqui: sai um cartão, e quem grava é a pessoa (toque ou "sim"), pela rota /api/investimentos/lista.
import type { SessionDb } from "../core/types.ts";
import { acharNaLista, acharNoUniverso, LISTA_MAX, type AtivoLista, type ItemLista } from "./lista.ts";
import type { AcaoInvestLista, ChatActionInvestLista } from "./lista-acoes.ts";
import { carregarLista } from "./lista-db.ts";

export type OptsInvestLista = {
  /** Interruptor INVESTIMENTOS_LISTA_ENABLED (desligado: nada vira cartão e a tabela nem é lida). */
  ligado: boolean;
  blocked: (text: string) => boolean;
  /** Acha UM papel confirmado no provedor (só o texto da busca sai). Ausente: só o universo fixo do servidor. */
  buscar?: (q: string) => Promise<AtivoLista | null>;
};

export async function resolverInvestLista(
  db: SessionDb, userId: string, acoes: AcaoInvestLista[], opts: OptsInvestLista,
): Promise<{ actions: ChatActionInvestLista[]; misses: string[] }> {
  const actions: ChatActionInvestLista[] = [];
  const misses: string[] = [];
  if (!opts.ligado || !acoes.length) return { actions, misses };
  const lista: ItemLista[] | null = await carregarLista(db, userId);
  if (!lista) return { actions, misses: ["A sua lista de ações não está disponível agora."] };
  let tamanho = lista.length;
  for (const a of acoes) {
    if (opts.blocked(a.busca)) continue;
    if (a.tipo === "invest_lista_remover") {
      const item = acharNaLista(lista, a.busca);
      if (!item) { misses.push(`"${a.busca}" não está na sua lista de ações.`); continue; }
      if (opts.blocked(item.nome) || actions.some((x) => x.ticker === item.ticker)) continue;
      actions.push({ kind: "invest_lista_remover", id: item.id, ticker: item.ticker, nome: item.nome, mercado: item.mercado });
      tamanho--;
      continue;
    }
    let ativo: AtivoLista | null = acharNoUniverso(a.busca);
    if (!ativo && opts.buscar) ativo = await opts.buscar(a.busca).catch(() => null);
    if (!ativo) { misses.push(`Não achei a ação "${a.busca}". Diga o código, como PETR4 ou NVDA.`); continue; }
    if (opts.blocked(ativo.nome) || opts.blocked(ativo.ticker)) continue;
    if (lista.some((i) => i.ticker === ativo.ticker) || actions.some((x) => x.kind === "invest_lista_adicionar" && x.ticker === ativo.ticker)) {
      misses.push(`${ativo.ticker} já está na sua lista.`);
      continue;
    }
    if (tamanho >= LISTA_MAX) { misses.push(`Sua lista já tem ${LISTA_MAX} papéis. Tire um antes de incluir outro.`); continue; }
    actions.push({ kind: "invest_lista_adicionar", ticker: ativo.ticker, nome: ativo.nome, mercado: ativo.mercado });
    tamanho++;
  }
  return { actions, misses };
}
