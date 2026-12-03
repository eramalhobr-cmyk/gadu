// "Sugestões de hoje" de Investimentos: comprar, manter ou vender, por papel da pessoa (e por fundo, quando houver).
// Puro: sem rede, sem banco, sem relógio (o "agora" vem de fora). Reaproveita o motor de sinais (sinais.ts) e diz o que
// mudou desde o pregão anterior. É só sugestão: o GaDu não envia ordem, não compra, não vende e não move dinheiro.
import type { SinalAcao } from "./analise.ts";
import type { SinalId } from "./sinais.ts";

export type TipoSugestao = "acao" | "fundo";
export type Sugestao = {
  tipo: TipoSugestao;
  /** Código do papel (PETR4) ou CNPJ do fundo, só números. */
  id: string;
  nome: string;
  acao: SinalId;
  /** Sugestão com os dados até o dia útil anterior. null = sem base para comparar. */
  ontem: SinalId | null;
  mudou: boolean;
  confianca: number;
  /** Motivos curtos em pt-BR, do mais forte ao mais fraco (no máximo 3). */
  motivos: string[];
  /** Data de referência dos dados (ISO). */
  horario: string;
  fonte: string;
};

export const AVISO_SUGESTOES = "Sugestão automática com dados públicos. Não é recomendação de investimento. Você decide e aplica no seu banco: o GaDu não compra, não vende e não move dinheiro.";

/** Texto do verbo na tela e na fala. Para fundo, "Comprar" é aplicar mais e "Vender" é resgatar. */
export const TEXTO_SUGESTAO: Record<TipoSugestao, Record<SinalId, string>> = {
  acao: { compra: "Comprar", manter: "Manter", venda: "Vender", sem_dados: "Sem sugestão" },
  fundo: { compra: "Aplicar mais", manter: "Manter", venda: "Resgatar", sem_dados: "Sem sugestão" },
};

const DIA = 86_400_000;
/** Dado mais velho que isso não vira sugestão (feriado longo + atraso do provedor cabem). */
export const IDADE_MAX_DIAS: Record<TipoSugestao, number> = { acao: 7, fundo: 10 };

export function sugestaoDeAcao(a: SinalAcao): Sugestao {
  const ontem = a.sinalOntem === "sem_dados" ? null : a.sinalOntem;
  return {
    tipo: "acao", id: a.ticker, nome: a.nome, acao: a.sinal, ontem,
    mudou: ontem !== null && a.sinal !== "sem_dados" && ontem !== a.sinal,
    confianca: a.confianca, motivos: a.motivos.slice(0, 3), horario: a.horario, fonte: a.fonte,
  };
}

/** Dado recente o bastante? Data inválida ou no futuro (mais de 5 min) = não. */
export function recente(s: Pick<Sugestao, "tipo" | "horario">, agora: number): boolean {
  const idade = agora - Date.parse(s.horario);
  return Number.isFinite(idade) && idade >= -5 * 60_000 && idade <= IDADE_MAX_DIAS[s.tipo] * DIA;
}

const PESO: Record<SinalId, number> = { venda: 0, compra: 1, manter: 2, sem_dados: 3 };

/** Primeiro o que mudou desde ontem; depois vender, comprar, manter e sem sugestão; dentro de cada grupo, maior confiança. */
export function ordenarSugestoes(itens: readonly Sugestao[]): Sugestao[] {
  return [...itens].sort((a, b) => Number(b.mudou) - Number(a.mudou) || PESO[a.acao] - PESO[b.acao] || b.confianca - a.confianca || a.id.localeCompare(b.id));
}

export type Resumo = { total: number; compra: number; venda: number; manter: number; semDados: number; mudaram: number };
export function resumir(itens: readonly Sugestao[]): Resumo {
  const n = (s: SinalId) => itens.filter((i) => i.acao === s).length;
  return { total: itens.length, compra: n("compra"), venda: n("venda"), manter: n("manter"), semDados: n("sem_dados"), mudaram: itens.filter((i) => i.mudou).length };
}

const rotulo = (s: Sugestao) => (s.tipo === "acao" ? s.id : s.nome);

/** Uma frase curta por item, para a tela e para a fala. */
export function fraseSugestao(s: Sugestao): string {
  const t = TEXTO_SUGESTAO[s.tipo];
  if (s.acao === "sem_dados") return `${rotulo(s)}: sem sugestão por falta de histórico.`;
  if (s.mudou && s.ontem) return `${rotulo(s)} passou de ${t[s.ontem].toLowerCase()} para ${t[s.acao].toLowerCase()}.`;
  return `${rotulo(s)}: ${t[s.acao].toLowerCase()}.`;
}

/** Linha do Hoje: "2 mudaram · 1 vender · 3 manter". Vazio quando não há itens. */
export function linhaResumo(r: Resumo): string {
  const partes: string[] = [];
  if (r.mudaram) partes.push(r.mudaram === 1 ? "1 mudou desde ontem" : `${r.mudaram} mudaram desde ontem`);
  if (r.venda) partes.push(`${r.venda} vender`);
  if (r.compra) partes.push(`${r.compra} comprar`);
  if (r.manter) partes.push(`${r.manter} manter`);
  if (!partes.length && r.semDados) partes.push("sem sugestão por falta de histórico");
  return partes.join(" · ");
}

// ---- Conversa -----------------------------------------------------------------------------------------------------------

const normalizar = (t: string) => t.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const PEDIDO = /\b(?:sugest\w*|recomend\w*|o que (?:eu )?(?:faco|fazer|compro|vendo|resgato|aplico)|devo (?:comprar|vender|manter|resgatar|aplicar)|compro ou vendo|vendo ou (?:compro|mantenho)|mantenho ou vendo|hora de (?:comprar|vender|resgatar))\b/;
const ASSUNTO = /\b(?:acao|acoes|papel|papeis|investimentos?|carteira|fundos?|bolsa|minha lista|b3)\b/;

/** "Quais as sugestões de hoje para minhas ações?", "o que faço com meus fundos?", "devo vender alguma ação?". */
export function pedeSugestoes(mensagem: string): boolean {
  const t = normalizar(mensagem);
  return PEDIDO.test(t) && ASSUNTO.test(t) && !/\b(?:lista de compras|mercado da esquina|supermercado)\b/.test(t);
}

/** Bloco do contexto do GaDu: só o que o servidor calculou. Dado velho sai e é citado como sem dados. */
export function blocoSugestoes(itens: readonly Sugestao[] | null, agora: number, base: "lista" | "acompanhados" | "fundos" | "tudo" = "lista"): string {
  const regras = "Responda curto, em pt-BR. Comece pelo que mudou desde ontem, depois vender, comprar e manter. Diga o motivo principal de cada um. Diga que é sugestão automática com dados públicos, não é recomendação, e que a pessoa decide e aplica no banco dela: o GaDu não compra, não vende, não envia ordem e não move dinheiro. Não invente preço-alvo, notícia, balanço ou previsão. Não proponha ações do app neste pedido.";
  if (itens === null) return `\n\nSugestões de investimentos de hoje: indisponíveis agora. Diga isso, sem estimar nada. ${regras}`;
  const atuais = ordenarSugestoes(itens.filter((s) => recente(s, agora)));
  const velhos = itens.filter((s) => !recente(s, agora)).map(rotulo);
  const origem = base === "acompanhados" ? "papéis acompanhados pelo app (a lista da pessoa está vazia)" : base === "fundos" ? "fundos da pessoa" : base === "tudo" ? "lista de ações e fundos da pessoa" : "lista de ações da pessoa";
  if (!atuais.length) return `\n\nSugestões de investimentos de hoje (${origem}): sem dados atuais verificados${velhos.length ? ` (${velhos.join(", ")})` : ""}. Diga isso e não estime nada. ${regras}`;
  const linhas = atuais.map((s) => {
    const t = TEXTO_SUGESTAO[s.tipo];
    const ident = s.tipo === "acao" ? `${s.id} (${s.nome})` : `fundo ${s.nome} (CNPJ ${s.id})`;
    const mudanca = s.mudou && s.ontem ? ` · ontem era ${t[s.ontem]}` : "";
    return `${ident} · ${t[s.acao]}${mudanca} · confiança ${s.confianca}% · motivos: ${s.motivos.join(" ") || "sem motivos"} · dados de ${s.horario.slice(0, 10)} · fonte ${s.fonte}`;
  });
  return `\n\nSugestões de investimentos de hoje (${origem}; motor de sinais do app, só com dados públicos de preço):\n${linhas.join("\n")}${velhos.length ? `\nSem dados atuais: ${velhos.join(", ")}.` : ""}\n${regras}`;
}
