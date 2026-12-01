import { blockedTerm, isSensitive } from "./privacy.ts";

// Busca por significado (aprovada pelo Eduardo em 30/11/2026): "o que eu falei sobre a escola?" acha nas memórias e
// nas conversas mesmo sem as palavras exatas. Aqui ficam as regras puras (sem banco nem rede), testadas à parte.
// Banco: migração 20261130150001 (tipo 'message' no índice, cursor por pessoa, função busca_significado, tipo 'embed'
// no orçamento). Servidor: src/lib/busca-significado-servidor.ts.

/**
 * Interruptor de emergência (servidor). LIGADO por padrão; BUSCA_SIGNIFICADO_ENABLED=0 volta ao comportamento
 * anterior: sem indexar mensagens, sem a função nova e sem reservar orçamento para embeddings.
 */
export function buscaSignificadoEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.BUSCA_SIGNIFICADO_ENABLED ?? "").trim().toLowerCase();
  return !["0", "false", "off", "no", "nao", "não"].includes(v);
}

export type Kind = "memory" | "conversation" | "task" | "project" | "message";
export type Hit = {
  kind: Kind;
  ref_id: number;
  content: string;
  similarity: number;
  conversation_id?: number | null;
  role?: "user" | "assistant" | null;
  source_at?: string | null;
};

// ---------------------------------------------------------------------------------------------------------
// Pergunta de lembrança
// ---------------------------------------------------------------------------------------------------------
const sem = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const LEMBRANCA = [
  /\bo que (eu )?(te )?(falei|disse|contei|comentei|escrevi|mencionei|pedi)\b/,
  /\b(eu )?(te )?(falei|disse|contei|comentei|mencionei) (algo|alguma coisa|sobre|de|que)\b/,
  /\bquando (eu )?(combinei|marquei|falei|disse|comentei|decidi|conversamos|falamos)\b/,
  /\bqual (era|foi) (o|a) (nome|numero|endereco|data|dia|hora|valor|lugar|escola|medico|restaurante|livro|filme)\b/,
  /\b(como|qual) (era|foi) (aquel[ea]|aquilo)\b/,
  /\b(voce|vc) (lembra|se lembra|sabe) (o que|quando|qual|do que|da |do |de |que )/,
  // "lembra do que…", mas não "me lembra de pagar…" (isso é pedido de lembrete).
  /(?<!\bme )(?<!\bmi )\b(lembra|se lembra) (o que|quando|qual|do que|da |do |de |que )/,
  /\b(ja )?(falamos|conversamos) (sobre|de|disso|nisso)\b/,
  /\b(a gente|nos) (ja )?(falou|falamos|conversou|conversamos) (sobre|de|disso|nisso)\b/,
  /\bo que (a gente|nos) (combinou|combinamos|falou|falamos|decidiu|decidimos|conversou|conversamos)\b/,
];

/** "O que eu falei sobre…", "quando combinei…", "qual era o nome do…": perguntas sobre o que já foi dito. */
export function pedeLembranca(message: string): boolean {
  const t = sem(message);
  return LEMBRANCA.some((r) => r.test(t));
}

// ---------------------------------------------------------------------------------------------------------
// Origem e formatação
// ---------------------------------------------------------------------------------------------------------
/** Data curta em Brasília (dd/mm/aaaa). */
export function dataCurta(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", year: "numeric" }).format(d);
}

const NOME: Record<Kind, string> = { memory: "memória", conversation: "resumo da conversa", task: "tarefa", project: "projeto", message: "conversa" };

/** "conversa de 12/11/2026 (você disse)", "memória de 03/10/2026". */
export function origem(h: Hit): string {
  const d = dataCurta(h.source_at);
  const quem = h.kind === "message" ? (h.role === "assistant" ? " (o GaDu respondeu)" : " (você disse)") : "";
  return `${NOME[h.kind] ?? h.kind}${d ? ` de ${d}` : ""}${quem}`;
}

/** Tira o que não pode voltar: dado sensível e termos que a pessoa bloqueou em Ajustes (ela pode ter bloqueado depois). */
export function filtrarHits<T extends { content: string }>(hits: T[], blocked: string[]): T[] {
  return hits.filter((h) => h.content && !isSensitive(h.content) && !blockedTerm(h.content, blocked));
}

// Teste real (01/12/2026, frases fictícias): "colégio" x "escola" deu 0,46; assunto sem relação deu 0,32.
export const LIMIAR_LEMBRANCA = 0.35;
export const LIMIAR_CONTEXTO = 0.4;

/**
 * Bloco do prompt. Numa pergunta de lembrança, cada trecho vem com a origem e o modelo é instruído a citar
 * (data e conversa ou memória) e a só ler: nada de propor gravação a partir daqui.
 */
export function blocoBusca(hits: Hit[], opts: { lembranca: boolean; blocked: string[]; conversaAtual?: number | null }): string {
  const limiar = opts.lembranca ? LIMIAR_LEMBRANCA : LIMIAR_CONTEXTO;
  const ok = filtrarHits(hits, opts.blocked)
    .filter((h) => h.similarity > limiar)
    .filter((h) => !(h.kind === "message" && opts.conversaAtual && h.conversation_id === opts.conversaAtual))
    .slice(0, opts.lembranca ? 8 : 6);
  if (!ok.length) {
    return opts.lembranca
      ? "\n\nBusca por significado (pergunta de lembrança): não achei nada parecido nas memórias e conversas salvas. Diga isso com franqueza e não invente o que a pessoa teria dito."
      : "";
  }
  if (!opts.lembranca) {
    return "\n\nItens relacionados encontrados por significado (use só se ajudar):\n" + ok.map((h) => `- (${origem(h)}) ${h.content.slice(0, 300)}`).join("\n");
  }
  return (
    "\n\nBusca por significado (pergunta de lembrança). Trechos das memórias e conversas da própria pessoa, do mais parecido para o menos:\n" +
    ok.map((h, i) => `[L${i + 1}] (${origem(h)}) ${h.content.slice(0, 400)}`).join("\n") +
    "\nResponda só com base nesses trechos e cite a origem em linguagem simples (ex.: \"na conversa de 12/11/2026 você disse…\" ou \"na sua memória…\")." +
    " Se os trechos não respondem, diga que não achou. Isto é só leitura: não proponha gravar nada por causa desses trechos."
  );
}

// ---------------------------------------------------------------------------------------------------------
// Tela: resultados agrupados
// ---------------------------------------------------------------------------------------------------------
export const GRUPOS: { kind: Kind; titulo: string }[] = [
  { kind: "memory", titulo: "Memórias" },
  { kind: "message", titulo: "Nas conversas" },
  { kind: "conversation", titulo: "Resumos de conversas" },
  { kind: "task", titulo: "Tarefas" },
  { kind: "project", titulo: "Projetos" },
];

export function agrupar<T extends { kind: string }>(hits: T[]): { kind: Kind; titulo: string; itens: T[] }[] {
  return GRUPOS.map((g) => ({ ...g, itens: hits.filter((h) => h.kind === g.kind) })).filter((g) => g.itens.length > 0);
}

// ---------------------------------------------------------------------------------------------------------
// Indexação de mensagens
// ---------------------------------------------------------------------------------------------------------
export const MIN_USUARIO = 12;
export const MAX_RESPOSTA = 500;

/**
 * Texto que vai para o índice, ou null para pular. Da pessoa: a mensagem inteira (até 1.500 caracteres), se tiver
 * pelo menos 12. Do GaDu: só o começo da resposta (500 caracteres), que costuma ter o essencial, e nunca o aviso
 * "(sem resposta)". Dado sensível e termos bloqueados nunca entram.
 */
export function textoParaIndexar(m: { role: string; content: string }, blocked: string[]): string | null {
  const t = (m.content ?? "").replace(/\s+/g, " ").trim();
  if (!t || isSensitive(t) || blockedTerm(t, blocked)) return null;
  if (m.role === "user") return t.length >= MIN_USUARIO ? `Você: ${t.slice(0, 1500)}` : null;
  if (m.role === "assistant") {
    if (t.length < MIN_USUARIO || t === "(sem resposta)") return null;
    return `GaDu: ${t.length > MAX_RESPOSTA ? t.slice(0, MAX_RESPOSTA) + "…" : t}`;
  }
  return null;
}

// ---------------------------------------------------------------------------------------------------------
// Custo dos embeddings
// ---------------------------------------------------------------------------------------------------------
/** US$ por milhão de tokens do modelo de embedding (text-embedding-3-small no AI Gateway). */
export const EMBED_PRECO_MILHAO = 0.02;

/** Tokens de entrada: o que o Gateway informou, ou estimativa conservadora (3 caracteres por token). */
export function tokensEstimados(texts: string[]): number {
  return Math.max(1, Math.ceil(texts.reduce((n, t) => n + Math.min(t.length, 4000), 0) / 3));
}

export function custoEmbed(tokens: number): number {
  return (Math.max(0, tokens) * EMBED_PRECO_MILHAO) / 1_000_000;
}

/** Divide os tokens de uma chamada em lote entre as pessoas, pelo tamanho do texto de cada uma. */
export function dividirTokens(total: number, porPessoa: Map<string, number>): Map<string, number> {
  const soma = [...porPessoa.values()].reduce((a, b) => a + b, 0) || 1;
  const out = new Map<string, number>();
  for (const [u, chars] of porPessoa) out.set(u, Math.max(1, Math.round((total * chars) / soma)));
  return out;
}

/** Palavras para a busca por texto (contingência sem embeddings): tira as palavras da pergunta de lembrança. */
const VAZIAS = new Set("o a os as um uma de do da dos das que eu voce vc te me se em no na nos nas sobre para pra por com qual quando como era foi falei disse contei comentei combinei marquei lembra sabe ja algo alguma coisa isso aquilo aquele aquela nome e ou ao".split(" "));
export function palavrasChave(message: string): string {
  return message
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s]/gu, " ")
    .split(/\s+/)
    .filter((w) => w.length >= 3 && !VAZIAS.has(sem(w)))
    .slice(0, 6)
    .join(" or ");
}
