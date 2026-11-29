// Fase Conversa do Financeiro: reconhece, por regra (sem IA), "paguei a luz", "a conta de internet de novembro já foi paga"
// e "lança os fixos de dezembro". O resultado é só uma PROPOSTA de ação (bloco "acoes"): o servidor resolve os nomes entre
// os itens da própria pessoa e ela confirma no cartão ou dizendo "sim". Puro: sem banco nem rede.
import type { AcaoProposta } from "../acoes.ts";
import { hojeSP } from "./datas.ts";
import { extrairMes } from "./mes-texto.ts";
import { parseValor } from "./money.ts";

export type PedidoContaPaga = Extract<AcaoProposta, { tipo: "conta_paga" }>;
export type PedidoFixos = Extract<AcaoProposta, { tipo: "conta_lancar_fixos" }>;
export type PedidoFinanceiro = PedidoContaPaga | PedidoFixos;

/** Minúsculas, sem acento, sem pontuação (menos , e . dentro de números). */
export function normFin(s: string): string {
  return s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "")
    .replace(/r\$\s*/g, "")
    .replace(/(\d)[.,](?=\d)/g, "$1\u0000").replace(/[^a-z0-9\u0000\s]/g, " ").replace(/\u0000/g, ",")
    .replace(/\s+/g, " ").trim();
}

const RE_VALOR = /\b(?:de|deu|veio|vieram|por|foi de|foram|no valor de|valor de|custou|ficou em|ficou)\s+(\d[\d,]*)(?:\s*(mil|reais|real|conto|contos))?\b|\b(\d[\d,]*)\s*(mil|reais|real|conto|contos)\b/;
function extrairValor(t: string): { valor: number | null; resto: string } {
  const m = RE_VALOR.exec(t);
  if (!m) return { valor: null, resto: t };
  const bruto = (m[1] ?? m[3]).replace(/,(\d{3})(?!\d)/g, "$1");
  let v = parseValor(bruto);
  if (v !== null && (m[2] ?? m[4]) === "mil") v = parseValor(String(v * 1000));
  return { valor: v, resto: (t.slice(0, m.index) + " " + t.slice(m.index + m[0].length)).replace(/\s+/g, " ").trim() };
}

const INICIO = /^(?:(?:oi|ola|gadu|entao|bom|olha|ah)\s+)*(?:eu\s+)?(?:ja\s+)?/;
const FIM_RUIDO = /\b(?:ja|hoje|ontem|agora|tambem|certo|ok|viu|tudo|inteira|inteiro)\b/g;
/** Não é conta fixa: lugar ou compra ("paguei o uber no shopping" vira gasto, não conta). */
const NAO_CONTA = /^(?:pro|pra|para|um|uma|uns|umas)\b|\b(?:no|na|nos|nas|em|num|numa)\b/;

function nomeConta(resto: string): string | null {
  const n = resto.replace(FIM_RUIDO, " ").replace(/\s+/g, " ").trim()
    .replace(/^(?:a|o|as|os)\s+/, "")
    .replace(/^(?:conta|contas|boleto|parcela|mensalidade)\s+(?:de|da|do|das|dos)\s+/, "")
    .replace(/^(?:a|o|as|os)\s+/, "")
    .replace(/\s+(?:de|do|da|e|que|como|com)$/, "").trim();
  if (!n || n.length < 2 || n.length > 60 || /\d/.test(n) || NAO_CONTA.test(n)) return null;
  if (n.split(" ").length > 5) return null;
  return n;
}

/** "paguei a luz", "já paguei o condomínio de novembro", "a conta de internet de novembro já foi paga", "marca a água como paga". */
export function pedidoContaPaga(message: string, now: number = Date.now()): PedidoContaPaga | null {
  const t = normFin(message.slice(0, 300)).replace(INICIO, "");
  if (!t || /\?$/.test(message.trim())) return null;
  let resto: string | null = null;
  let m: RegExpExecArray | null;
  if ((m = /^(?:paguei|quitei)\s+((?:a|o|as|os|conta|boleto)\s+.+)$/.exec(t))) resto = m[1];
  else if ((m = /^(?:marca|marque|marcar|marcou|pode marcar)\s+(.+?)\s+como\s+(?:paga|pago|pagas|pagos|quitada|quitado)\b(.*)$/.exec(t))) resto = `${m[1]} ${m[2]}`;
  else if ((m = /^(.+?)\s+(?:ja\s+)?(?:foi|foram|esta|estao|ta|tao|ficou)\s+(?:paga|pago|pagas|pagos|quitada|quitado)\b(.*)$/.exec(t))) resto = `${m[1]} ${m[2]}`;
  if (!resto) return null;
  const hoje = hojeSP(now);
  const v = extrairValor(resto);
  const mes = extrairMes(v.resto, hoje);
  const conta = nomeConta(mes.resto);
  if (!conta) return null;
  return { tipo: "conta_paga", conta, ...(mes.ym ? { ano: mes.ym.ano, mes: mes.ym.mes } : {}), ...(v.valor !== null ? { valor: v.valor } : {}), auto: true };
}

const LANCAR = /\b(?:lanca|lance|lancar|lancem|registra|registre|registrar|cria|crie|criar|poe|ponha|coloca|coloque|colocar|repete|repita|repetir|copia|copie|copiar|gera|gere|gerar)\b/;
const FIXOS = /\b(?:fixos|fixas|contas fixas|gastos fixos|despesas fixas|contas do mes|contas mensais)\b/;
const SEPARADO = /\b(?:um por um|uma por uma|item a item|item por item|um de cada vez|uma de cada vez|separad[oa]s?|individualmente|cada um)\b/;
const EXCETO = /\b(?:menos|exceto|tirando|fora|sem)\s+(.+)$/;

/** "lança os fixos de dezembro", "lança as contas fixas do mês que vem, menos a faxina", "um por um". Sem mês: o mês atual. */
export function pedidoLancarFixos(message: string, now: number = Date.now()): PedidoFixos | null {
  const t = normFin(message.slice(0, 300));
  if (!LANCAR.test(t) || !FIXOS.test(t)) return null;
  const separado = SEPARADO.test(t);
  const hoje = hojeSP(now);
  const { ym, resto } = extrairMes(t.replace(SEPARADO, " "), hoje);
  const ex = EXCETO.exec(resto);
  const exceto = ex ? ex[1].split(/\s*(?:,|\be\b)\s*/).map((x) => x.replace(/^(?:a|o|as|os)\s+/, "").replace(/^(?:conta|contas)\s+(?:de|da|do)\s+/, "").trim()).filter((x) => x.length >= 2 && x.length <= 60).slice(0, 10) : [];
  const alvo = ym ?? hoje;
  return { tipo: "conta_lancar_fixos", ano: alvo.ano, mes: alvo.mes, ...(exceto.length ? { exceto } : {}), ...(separado ? { separado } : {}), auto: true };
}

/** O pedido financeiro da mensagem (lançar fixos tem prioridade), ou null. */
export function pedidoFinanceiro(message: string, now: number = Date.now()): PedidoFinanceiro | null {
  return pedidoLancarFixos(message, now) ?? pedidoContaPaga(message, now);
}

/**
 * Junta o pedido reconhecido por regra às ações do modelo. Se o modelo já propôs o mesmo tipo, fica a dele (o nome que ele
 * escreveu costuma ser melhor), completada com o mês, o valor e as opções que a pessoa disse. Senão, o pedido entra.
 */
export function completarAcoesFinanceiras(acoes: AcaoProposta[], pedido: PedidoFinanceiro | null): AcaoProposta[] {
  if (!pedido) return acoes;
  const i = acoes.findIndex((a) => a.tipo === pedido.tipo);
  if (i < 0) return [...acoes, pedido];
  const dele = acoes[i] as PedidoFinanceiro;
  const { auto: _auto, ...extra } = pedido;
  void _auto;
  const junto = { ...extra, ...Object.fromEntries(Object.entries(dele).filter(([k, v]) => v !== undefined && k !== "auto")) } as PedidoFinanceiro;
  // Mês: o que a pessoa disse vale junto (ano e mês nunca se misturam entre os dois).
  if (dele.mes === undefined && pedido.mes !== undefined) Object.assign(junto, { ano: pedido.ano, mes: pedido.mes });
  else if (dele.mes !== undefined) Object.assign(junto, { ano: dele.ano, mes: dele.mes });
  return acoes.map((a, k) => (k === i ? junto : a));
}
