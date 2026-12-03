import { UNIVERSO, type Mercado } from "./universo.ts";

/**
 * "Minha lista": ações que cada pessoa escolhe acompanhar em Investimentos (tabela invest_lista, uma linha por papel).
 * Puro (sem banco nem rede): formato do código, mercado, nome seguro, limite, achar no universo fixo e os detectores da conversa.
 * O mercado sai do formato do código: na B3 o código termina em número (PETR4, BPAC11, NVDC34); nos EUA, só letras (NVDA, BRK-B).
 * A coluna "mercado" do banco é gerada pela mesma regra.
 */
export const LISTA_MAX = 30;
export const INVEST_LISTA_ATUALIZADA = "gadu:invest-lista-atualizada";
export const LISTA_COLS = "id, ticker, nome, mercado, created_at";

export type ItemLista = { id: string; ticker: string; nome: string; mercado: Mercado; created_at?: string };
/** Papel confirmado no provedor (ou do universo fixo), pronto para entrar na lista. */
export type AtivoLista = { ticker: string; nome: string; mercado: Mercado };

/** Mesmo check da migração 20261130130001_invest_lista.sql. */
export const TICKER_RE = /^(?:[A-Z]{4}[0-9]{1,2}|[A-Z]{1,5}(?:-[A-Z])?)$/;

/** "petr4", " PETR4.SA ", "brk.b" → código no formato da tabela; fora do formato → null. */
export function normalizarTicker(v: unknown): string | null {
  if (typeof v !== "string" || v.length > 16) return null;
  let t = v.trim().toUpperCase().replace(/\s+/g, "");
  if (t.endsWith(".SA")) t = t.slice(0, -3);
  t = t.replace(/^([A-Z]{1,5})\.([A-Z])$/, "$1-$2");
  return TICKER_RE.test(t) ? t : null;
}

export const mercadoDoTicker = (ticker: string): Mercado => (/[0-9]$/.test(ticker) ? "B3" : "EUA");

/** Nome vindo do provedor: só letras, números e pontuação simples, até 80 caracteres (vai para a tela e para o contexto do GaDu). */
export function nomeSeguro(v: unknown, reserva: string): string {
  const s = typeof v === "string" ? v.normalize("NFC").replace(/[^\p{L}\p{N} &.,'()\-/]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 80).trim() : "";
  return s.length >= 1 ? s : reserva;
}

const normalizar = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9&\s]/g, " ").replace(/\s+/g, " ").trim();
const temTermo = (texto: string, termo: string) => {
  const n = normalizar(termo);
  return !!n && (` ${texto} `).includes(` ${n} `);
};

/** Busca dita ("a Nvidia", "PETR4", "Lojas Renner") → papel do universo fixo do servidor, sem rede. */
export function acharNoUniverso(busca: string): AtivoLista | null {
  const tk = normalizarTicker(busca.replace(/^(?:a|o|as|os)\s+/i, ""));
  const porTicker = tk ? UNIVERSO.find((a) => a.ticker === tk) : undefined;
  if (porTicker) return { ticker: porTicker.ticker, nome: porTicker.nome, mercado: porTicker.mercado };
  const q = normalizar(busca);
  if (!q) return null;
  const achados = UNIVERSO.filter((a) => [a.nome, a.ticker, ...a.busca, ...(a.ambiguo ?? [])].some((n) => normalizar(n) === q || temTermo(q, n)));
  // Mais de um candidato (ex.: "itau" casa Itaú Unibanco e não Itaúsa; "petro" nada): só aceita quando é um só.
  return achados.length === 1 ? { ticker: achados[0].ticker, nome: achados[0].nome, mercado: achados[0].mercado } : null;
}

/** Acha UM item da lista da pessoa pelo código ou pelo nome. Ambíguo ou ausente: null. */
export function acharNaLista(itens: readonly ItemLista[], busca: string): ItemLista | null {
  const tk = normalizarTicker(busca.replace(/^(?:a|o|as|os)\s+/i, ""));
  const porTicker = tk ? itens.find((i) => i.ticker === tk) : undefined;
  if (porTicker) return porTicker;
  const doUniverso = acharNoUniverso(busca);
  if (doUniverso) {
    const i = itens.find((x) => x.ticker === doUniverso.ticker);
    if (i) return i;
  }
  const q = normalizar(busca);
  if (q.length < 2) return null;
  const exatos = itens.filter((i) => normalizar(i.nome) === q);
  if (exatos.length === 1) return exatos[0];
  const contem = itens.filter((i) => { const n = normalizar(i.nome); return temTermo(n, q) || temTermo(q, n); });
  return contem.length === 1 ? contem[0] : null;
}

// ---- Conversa -----------------------------------------------------------------------------------------------------------

const t = (m: string) => normalizar(m);
const SOBRE_LISTA = /\b(?:minha lista|minhas acoes|lista de (?:acoes|papeis|investimentos?|acompanhamento)|na lista|da lista|nessa lista|lista de acompanhados)\b/;
const OUTRA_LISTA = /\b(?:compras?|mercado|supermercado|feira|tarefas?|afazeres)\b/;
const MUDAR = /\b(?:acompanh\w*|adicion\w*|inclu\w*|coloc\w*|poe|bota|tira|tirar|remov\w*|exclu\w*|apag\w*|segu\w*|para de acompanhar)\b/;
const SINAIS_DA_LISTA = /\b(?:como (?:esta|estao|anda|andam|vai|vao)|sinal|sinais|compr\w*|vend\w*|analise|tendencia|desempenho|resultado|subindo|caindo)\b/;

/** A conversa fala da lista de ações (e não da Lista de compras)? */
export function falaDaLista(mensagem: string): boolean {
  const x = t(mensagem);
  if (OUTRA_LISTA.test(x)) return false;
  return SOBRE_LISTA.test(x) || /\bacompanh\w*\b/.test(x);
}

/** Pedido para incluir ou tirar papel da lista ("acompanha a Nvidia", "tira a Renner da lista"). */
export function pedeMudarLista(mensagem: string): boolean {
  const x = t(mensagem);
  if (OUTRA_LISTA.test(x)) return false;
  if (/\bacompanh\w*\b/.test(x)) return true;
  return SOBRE_LISTA.test(x) && MUDAR.test(x);
}

/**
 * Papéis da lista que entram no bloco de sinais: "como está minha lista?" = a lista toda (até `max`);
 * senão, os papéis da lista citados pelo código ou pelo nome (inclusive os que estão fora do universo fixo).
 */
export function ativosDaListaNaMensagem(mensagem: string, itens: readonly ItemLista[], max = 10): ItemLista[] {
  if (!itens.length || pedeMudarLista(mensagem)) return [];
  const x = t(mensagem);
  if (SOBRE_LISTA.test(x) && !OUTRA_LISTA.test(x) && SINAIS_DA_LISTA.test(x)) return itens.slice(0, max);
  const tokens = new Set(mensagem.toUpperCase().split(/[^A-Z0-9-]+/).filter(Boolean));
  return itens.filter((i) => tokens.has(i.ticker) || (normalizar(i.nome).length >= 4 && temTermo(x, i.nome) && SINAIS_DA_LISTA.test(x))).slice(0, max);
}

/** Bloco do contexto: o que tem na lista (só código, nome e mercado; nada da pessoa vai a provedor). */
export function blocoLista(itens: readonly ItemLista[] | null): string {
  if (itens === null) return "\n\nMinha lista de ações (Investimentos): indisponível agora. Diga isso, sem inventar papéis.";
  const regra = `Para incluir ou tirar papéis, use as ações invest_lista_adicionar e invest_lista_remover (máximo de ${LISTA_MAX}). Esta lista é de ações, não é a Lista de compras.`;
  if (!itens.length) return `\n\nMinha lista de ações (Investimentos): vazia. ${regra}`;
  return `\n\nMinha lista de ações (Investimentos), ${itens.length} de ${LISTA_MAX}: ${itens.map((i) => `${i.ticker} (${i.nome}, ${i.mercado === "B3" ? "B3" : "EUA"})`).join("; ")}. ${regra}`;
}
