// Regras de classificação (fase Conversa, §6.3): "Uber é sempre transporte", "tudo do iFood é alimentação". Cada pessoa guarda
// termo → categoria em fin_regras (migração 20261130140001) e o GaDu classifica sozinho os próximos gastos.
// Simples e previsível: o termo é normalizado (minúsculas, sem acento, só letras e números separados por um espaço) e casa
// quando aparece INTEIRO na descrição normalizada do mesmo jeito (sem regex da pessoa). Vence o termo mais longo.
// Puro, menos `carregarRegras` (lê pela sessão e devolve [] em qualquer erro: sem a tabela, tudo funciona como antes).
import type { AcaoProposta } from "../acoes.ts";
import type { SessionDb } from "../core/types.ts";
import { semMarca } from "./a-confirmar.ts";
import { categoriaConhecida } from "./lancamento.ts";

export type Regra = { id?: string; termo: string; categoria: string };

/** Até quantas regras cada pessoa guarda (a rota confere antes de criar). */
export const MAX_REGRAS = 100;
export const TERMO_MIN = 2;
export const TERMO_MAX = 40;

/** Interruptor FINANCE_REGRAS_ENABLED: LIGADO por padrão; "0" (ou false/off/não) desliga sem novo deploy. */
export function financeRegrasEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.FINANCE_REGRAS_ENABLED ?? "").trim().toLowerCase();
  return !["0", "false", "off", "no", "nao", "não"].includes(v);
}

/** Texto normalizado para casar: minúsculas, sem acento, tudo que não é letra ou número vira espaço. */
export function normTexto(s: string | null | undefined): string {
  return (s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9]+/g, " ").trim();
}

/** Termo como o banco guarda ("iFood!" → "ifood", "Padaria São João" → "padaria sao joao"). Fora de 2 a 40 letras: null. */
export function normalizarTermo(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const t = normTexto(raw);
  return t.length >= TERMO_MIN && t.length <= TERMO_MAX ? t : null;
}

/** A regra que vale para o texto: o termo aparece inteiro; empate de tamanho decide pela ordem alfabética (determinístico). */
export function casarRegra<R extends Regra>(regras: readonly R[], texto: string | null | undefined): R | null {
  const t = ` ${normTexto(semMarca(texto ?? ""))} `;
  if (t.trim() === "") return null;
  let melhor: R | null = null;
  for (const r of regras) {
    if (!r.termo || !t.includes(` ${r.termo} `)) continue;
    if (!melhor || r.termo.length > melhor.termo.length || (r.termo.length === melhor.termo.length && r.termo < melhor.termo)) melhor = r;
  }
  return melhor;
}

/** Termo para mostrar: "uber eats" → "Uber eats". */
export const termoExibicao = (termo: string) => (termo ? termo.charAt(0).toUpperCase() + termo.slice(1) : termo);
/** "Uber → Transporte". */
export const rotuloRegra = (r: Regra) => `${termoExibicao(r.termo)} → ${r.categoria}`;

/** Gasto proposto com a categoria da regra (sai de "a confirmar"); `regra` = o rótulo mostrado no cartão. */
export function aplicarRegra<G extends { categoria: string; descricao: string }>(g: G, regras: readonly Regra[], textoExtra?: string): G & { regra?: string } {
  const r = casarRegra(regras, g.descricao) ?? (textoExtra ? casarRegra(regras, textoExtra) : null);
  if (!r) return g;
  return { ...g, categoria: r.categoria, descricao: semMarca(g.descricao), regra: rotuloRegra(r) };
}

const GENERICAS = new Set(["gasto", "gastos", "compra", "compras", "pagamento", "pago", "paguei", "conta", "contas", "pix", "debito", "credito", "cartao", "reais", "real", "valor", "hoje", "ontem", "para", "pra", "com", "sem", "uma", "uns", "umas", "dos", "das", "nos", "nas", "pelo", "pela", "outros", "outro", "coisa", "coisas"]);

/** Termo sugerido a partir da descrição: a primeira palavra que identifica o lugar ("Uber para o centro" → "uber"). */
export function sugerirTermo(descricao: string | null | undefined): string | null {
  for (const w of normTexto(semMarca(descricao ?? "")).split(" ")) {
    if (w.length < 3 || /^\d+$/.test(w) || GENERICAS.has(w)) continue;
    return normalizarTermo(w);
  }
  return null;
}

/**
 * Oferta "Sempre classificar 'X' como Y?" depois de confirmar ou corrigir a categoria. Null quando não faz sentido:
 * categoria Outros, descrição sem termo, a mesma regra já existe ou a pessoa já tem o máximo de regras.
 */
export function sugestaoRegra(regras: readonly Regra[], descricao: string | null | undefined, categoria: string): Regra | null {
  if (!categoria.trim() || categoria === "Outros") return null;
  const termo = sugerirTermo(descricao);
  if (!termo) return null;
  const existe = regras.find((r) => r.termo === termo);
  if (existe?.categoria === categoria) return null;
  if (!existe && regras.length >= MAX_REGRAS) return null;
  return { termo, categoria };
}

/** Regras da própria pessoa (sessão + user_id, além da RLS). Qualquer erro (tabela ainda não criada, rede): lista vazia. */
export async function carregarRegras(db: SessionDb, userId: string): Promise<Regra[]> {
  try {
    const r = await db.from("fin_regras").select("id, termo, categoria").eq("user_id", userId).limit(MAX_REGRAS);
    if (r.error || !Array.isArray(r.data)) return [];
    return (r.data as Record<string, unknown>[]).flatMap((x) => {
      const termo = normalizarTermo(x.termo);
      return termo && typeof x.categoria === "string" ? [{ id: String(x.id), termo, categoria: x.categoria }] : [];
    });
  } catch {
    return [];
  }
}

// ---- Pedido pela conversa, por regra (sem IA) ----------------------------------------------------------------------
export type PedidoRegra = Extract<AcaoProposta, { tipo: "regra_criar" | "regra_remover" }>;

const ART = /^(?:(?:o|a|os|as|um|uma|todo|toda|tudo)\s+)*(?:(?:do|da|dos|das|de|no|na|que\s+for\s+d[oa])\s+)?/;
const limparTermo = (s: string) => s.replace(ART, "").replace(/^(?:gastos?|compras?|corridas?|pedidos?)\s+(?:d[oa]s?|de|no|na)\s+/, "").replace(/\s+(?:sempre|tambem|agora)$/, "").trim();
const limparCat = (s: string) => s.replace(/^(?:a\s+|o\s+)?(?:categoria\s+)?(?:de\s+)?/, "").replace(/\s+(?:sempre|tambem|por favor|daqui pra frente|daqui para frente|a partir de agora)$/g, "").trim();

/** Categoria dita, só se for uma da lista padrão (ou apelido). Evita confundir "o almoço é sempre caro" com uma regra. */
function catDita(s: string): string | null {
  const c = limparCat(s);
  return categoriaConhecida(c) ?? categoriaConhecida(c.split(" ")[0] ?? "") ?? null;
}
function termoDito(s: string): string | null {
  const t = limparTermo(s);
  if (!t || t.split(" ").length > 4) return null;
  return normalizarTermo(t);
}

/**
 * "Uber é sempre transporte", "tudo do iFood é alimentação", "sempre classifica a padaria como mercado", "o posto entra sempre
 * em combustível" → regra_criar. "Esquece a regra do Uber", "para de classificar o iFood" → regra_remover. Pergunta: nada.
 */
export function pedidoRegra(message: string): PedidoRegra | null {
  if (/\?\s*$/.test(message.trim())) return null;
  const t = normTexto(message.slice(0, 200)).replace(/^(?:(?:oi|ola|gadu|entao|olha|ah|por favor)\s+)+/, "");
  if (!t) return null;
  let m: RegExpExecArray | null;
  if ((m = /^(?:(?:esquece|esqueca|apaga|apague|remove|remova|tira|tire|exclui|exclua|desfaz|desfaca|cancela|cancele)\s+a\s+regra|para\s+de\s+classificar|nao\s+classifica\s+mais)\s+(?:d[oa]s?\s+|de\s+|para\s+o\s+|para\s+a\s+|pro\s+|pra\s+)?(.+?)(?:\s+como\s+.+)?$/.exec(t))) {
    const termo = termoDito(m[1]);
    return termo ? { tipo: "regra_remover", termo, auto: true } : null;
  }
  const criar: RegExp[] = [
    /^(?:sempre\s+)?(?:classifica|classifique|classificar|coloca|coloque|poe|ponha|lanca|lance)\s+(?:sempre\s+)?(.+?)\s+(?:como|em|na|no)\s+(.+)$/,
    /^tudo\s+(?:que\s+for\s+)?(?:d[oa]s?|de|no|na)\s+(.+?)\s+(?:e|eh|vai\s+para|vai\s+pra|entra\s+como|entra\s+em|conta\s+como)\s+(?:sempre\s+)?(.+)$/,
    /^(.+?)\s+(?:e|eh|sera)\s+sempre\s+(.+)$/,
    /^(.+?)\s+(?:vai|entra|conta|fica)\s+sempre\s+(?:como|em|para|pra|na|no)\s+(.+)$/,
  ];
  for (const re of criar) {
    if (!(m = re.exec(t))) continue;
    const termo = termoDito(m[1]), categoria = catDita(m[2]);
    if (termo && categoria) return { tipo: "regra_criar", termo, categoria, auto: true };
  }
  return null;
}

/** Junta o pedido reconhecido por regra às ações do modelo: se o modelo já propôs uma regra, vale a dele. */
export function completarRegra(acoes: AcaoProposta[], pedido: PedidoRegra | null): AcaoProposta[] {
  if (!pedido || acoes.some((a) => a.tipo === "regra_criar" || a.tipo === "regra_remover")) return acoes;
  return [...acoes, pedido];
}
