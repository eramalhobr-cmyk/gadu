// Conversa: o que Minha lista acrescenta ao contexto do GaDu. Lê a lista só quando a mensagem pode precisar dela.
import type { SessionDb } from "../core/types.ts";
import { ativosDaListaNaMensagem, blocoLista, falaDaLista, pedeMudarLista, type ItemLista } from "./lista.ts";
import { carregarLista } from "./lista-db.ts";
import type { Mercado } from "./universo.ts";

type AtivoSinal = { ticker: string; nome: string; mercado: Mercado };
const MAX_SINAIS = 10;
const normalizar = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const PODE_PRECISAR = /\b(?:acao|acoes|papel|papeis|sinal|sinais|bolsa|cotacao|ticker|investimentos?|carteira)\b/;

/** Mensagem que pode citar a lista ou um papel dela (código no formato da B3 ou palavra de mercado). */
export const podePrecisarDaLista = (m: string) => falaDaLista(m) || /\b[A-Za-z]{4}\d{1,2}\b/.test(m) || /\b[A-Z]{3,5}\b/.test(m) || PODE_PRECISAR.test(normalizar(m));

/** `bloqueado`: termos bloqueados da pessoa (Ajustes); papel com termo bloqueado não vai ao modelo. */
export async function contextoLista(db: SessionDb, userId: string, mensagem: string, bloqueado: (t: string) => boolean = () => false): Promise<{ bloco: string; ativos: ItemLista[]; mudar: boolean } | null> {
  if (!podePrecisarDaLista(mensagem)) return null;
  const todos = await carregarLista(db, userId);
  const itens = todos ? todos.filter((i) => !bloqueado(i.ticker) && !bloqueado(i.nome)) : null;
  const fala = falaDaLista(mensagem);
  return {
    bloco: fala ? blocoLista(itens) : "",
    ativos: itens ? ativosDaListaNaMensagem(mensagem, itens, MAX_SINAIS) : [],
    mudar: pedeMudarLista(mensagem),
  };
}

/** Papéis do universo pedidos + papéis da lista citados, sem repetir, no máximo 10. Vazio = null (sem bloco de sinais). */
export function juntarAtivos<A extends AtivoSinal>(doUniverso: readonly A[] | null, daLista: readonly AtivoSinal[]): AtivoSinal[] | null {
  const out: AtivoSinal[] = [...(doUniverso ?? [])];
  for (const a of daLista) if (!out.some((x) => x.ticker === a.ticker)) out.push({ ticker: a.ticker, nome: a.nome, mercado: a.mercado });
  return out.length ? out.slice(0, MAX_SINAIS) : null;
}
