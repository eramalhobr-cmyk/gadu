import { embed, embeddingsAvailable, toVector } from "@/lib/embeddings";
import { releaseBudget, reserveBudget, settleBudget } from "@/lib/ai-budget";
import { custoEmbed, dividirTokens, filtrarHits, palavrasChave, pedeLembranca, textoParaIndexar, tokensEstimados, type Hit, type Kind } from "@/lib/busca-significado";

// Parte de servidor da busca por significado (regras puras em src/lib/busca-significado.ts).
// Custo: toda chamada de embedding entra no orçamento como tipo 'embed' (migração 20261130150001).
//  - Pesquisa na tela e indexação: RESERVA antes (fail closed); sem reserva, não chama a IA.
//  - Pesquisa dentro do chat: a resposta já passou pela reserva do chat, então só registra o consumo.

// Mesmo padrão de src/lib/embeddings.ts (não importado de lá para não depender de mais um nome exportado).
const MODELO = process.env.EMBED_MODEL || "openai/text-embedding-3-small";

// Cliente mínimo do Supabase usado aqui (sessão ou servidor). Tipado largo de propósito: os dois clientes servem.
/* eslint-disable @typescript-eslint/no-explicit-any */
type Db = { rpc: (fn: string, args?: Record<string, unknown>) => any; from: (t: string) => any };

const faltaFuncao = (e: unknown) => {
  const c = (e as { code?: string } | null)?.code;
  return c === "PGRST202" || c === "42883";
};

/** Tokens da chamada: o que o Gateway informou ou a estimativa conservadora. */
export function tokensDe(vecs: number[][], texts: string[]): number {
  const t = (vecs as unknown as { tokens?: number }).tokens;
  return typeof t === "number" && t > 0 ? t : tokensEstimados(texts);
}

const uso = (tokens: number) => ({ provider: "gateway", model: MODELO, input: tokens, output: 0, cost: custoEmbed(tokens) });

/**
 * Vetor da pergunta, com o custo no orçamento. `reservar`: reserva antes e, sem reserva, devolve null (fail closed).
 * Sem `reservar` (só no chat, que já reservou a resposta): chama e registra o consumo como 'embed'.
 */
export async function vetorDaPergunta(userId: string, texto: string, opts: { reservar: boolean }): Promise<number[] | null> {
  if (!embeddingsAvailable()) return null;
  const texts = [texto.slice(0, 1000)];
  let rid: string | null = null;
  if (opts.reservar) {
    const r = await reserveBudget(userId, "embed", custoEmbed(tokensEstimados(texts)) * 2);
    if (!r.ok) return null;
    rid = r.id;
  }
  let vecs: number[][];
  try {
    vecs = await embed(texts);
  } catch (e) {
    await releaseBudget(userId, rid);
    throw e;
  }
  const registro = settleBudget(userId, rid, "embed", uso(tokensDe(vecs, texts))).catch(() => false);
  if (opts.reservar) await registro; // na tela, liquida antes de responder; no chat, segue em paralelo à resposta
  return vecs[0] ?? null;
}

type Linha = { kind: string; ref_id: number; content: string; similarity: number; conversation_id?: number | null; role?: string | null; source_at?: string | null };
const paraHit = (r: Linha): Hit => ({
  kind: r.kind as Kind,
  ref_id: Number(r.ref_id),
  content: String(r.content ?? ""),
  similarity: Number(r.similarity),
  conversation_id: r.conversation_id ?? (r.kind === "conversation" ? Number(r.ref_id) : null),
  role: r.role === "assistant" || r.role === "user" ? r.role : null,
  source_at: r.source_at ?? null,
});

/** Busca no índice da pessoa (cliente da SESSÃO: RLS + filtro por auth.uid() na função). Sem a função nova, usa a antiga. */
export async function buscarNoIndice(db: Db, vec: number[], opts: { count: number; kinds?: Kind[] | null }): Promise<Hit[]> {
  const args = { query_embedding: toVector(vec), match_count: opts.count, kinds: opts.kinds ?? null };
  const nova = await db.rpc("busca_significado", args);
  if (!nova.error) return ((nova.data ?? []) as Linha[]).map(paraHit);
  if (!faltaFuncao(nova.error)) throw new Error("busca_significado falhou");
  const antiga = await db.rpc("search_similar", { ...args, match_count: Math.min(opts.count, 20) });
  if (antiga.error) throw new Error("search_similar falhou");
  return ((antiga.data ?? []) as Linha[]).map(paraHit);
}

/** Contingência sem embeddings (ou se a busca falhar): busca por palavras nas memórias aprovadas e nas mensagens. */
export async function buscarPorTexto(db: Db, message: string, conversaAtual: number | null): Promise<Hit[]> {
  const q = palavrasChave(message);
  if (!q) return [];
  const opt = { type: "websearch", config: "portuguese" };
  let msgs = db.from("messages").select("id, content, conversation_id, created_at, role").textSearch("search", q, opt);
  if (conversaAtual) msgs = msgs.neq("conversation_id", conversaAtual);
  const [m, me] = await Promise.all([
    msgs.order("created_at", { ascending: false }).limit(6),
    db.from("memories").select("id, content, updated_at").eq("status", "approved").textSearch("search", q, opt).limit(4),
  ]);
  return [
    ...((me.data ?? []) as { id: number; content: string; updated_at: string }[]).map((x) => ({ kind: "memory" as const, ref_id: x.id, content: x.content, similarity: 1, source_at: x.updated_at })),
    ...((m.data ?? []) as { id: number; content: string; conversation_id: number; created_at: string; role: string }[]).map((x) => ({
      kind: "message" as const, ref_id: x.id, content: `${x.role === "assistant" ? "GaDu" : "Você"}: ${x.content.slice(0, 400)}`, similarity: 1,
      conversation_id: x.conversation_id, role: x.role === "assistant" ? ("assistant" as const) : ("user" as const), source_at: x.created_at,
    })),
  ];
}

/**
 * Contexto do chat. Pergunta de lembrança: mais trechos, inclusive mensagens, e contingência por palavras.
 * Outras mensagens: como antes (memórias, resumos, tarefas e projetos parecidos). Nunca lança erro.
 */
export async function contextoDoChat(db: Db, userId: string, message: string, conversaAtual: number | null): Promise<{ hits: Hit[]; lembranca: boolean }> {
  const lembranca = pedeLembranca(message);
  if (!lembranca && message.trim().length < 12) return { hits: [], lembranca };
  try {
    const vec = await vetorDaPergunta(userId, message, { reservar: false });
    if (vec) {
      const hits = await buscarNoIndice(db, vec, lembranca ? { count: 14 } : { count: 6, kinds: ["memory", "conversation", "task", "project"] });
      if (hits.length || !lembranca) return { hits, lembranca };
    }
  } catch (e) {
    console.error("busca por significado no chat falhou", e instanceof Error ? e.message.slice(0, 80) : "erro");
  }
  if (!lembranca) return { hits: [], lembranca };
  try {
    return { hits: await buscarPorTexto(db, message, conversaAtual), lembranca };
  } catch {
    return { hits: [], lembranca };
  }
}

// ---------------------------------------------------------------------------------------------------------
// Indexação (agendador, cliente com a chave secreta: filtra por pessoa em tudo)
// ---------------------------------------------------------------------------------------------------------
export type ParaIndexar = { user_id: string; kind: Kind; ref_id: number; content: string };

/**
 * Indexa em lote com orçamento: uma reserva 'embed' por pessoa (sem reserva, os itens dela ficam para depois),
 * uma única chamada de embedding para todos e a liquidação de cada pessoa pela sua parte dos tokens.
 * Devolve as pessoas indexadas.
 */
export async function indexarComOrcamento(db: Db, rows: ParaIndexar[]): Promise<{ ok: Set<string>; indexed: number }> {
  const porPessoa = new Map<string, ParaIndexar[]>();
  for (const r of rows) if (r.content.trim()) (porPessoa.get(r.user_id) ?? porPessoa.set(r.user_id, []).get(r.user_id)!).push(r);
  const reservas = new Map<string, string>();
  await Promise.all([...porPessoa].map(async ([u, rs]) => {
    const r = await reserveBudget(u, "embed", custoEmbed(tokensEstimados(rs.map((x) => x.content))) * 2);
    if (r.ok) reservas.set(u, r.id);
  }));
  const ok = rows.filter((r) => reservas.has(r.user_id) && r.content.trim());
  if (!ok.length) return { ok: new Set(), indexed: 0 };
  const texts = ok.map((r) => r.content.slice(0, 4000));
  let vecs: number[][];
  try {
    vecs = await embed(texts);
  } catch (e) {
    await Promise.all([...reservas].map(([u, rid]) => releaseBudget(u, rid)));
    throw e;
  }
  const agora = new Date().toISOString();
  const { error } = await db.from("search_index").upsert(
    ok.map((r, i) => ({ user_id: r.user_id, kind: r.kind, ref_id: r.ref_id, content: texts[i], embedding: toVector(vecs[i]), updated_at: agora })),
    { onConflict: "user_id,kind,ref_id" },
  );
  // A chamada paga já aconteceu: liquida sempre, mesmo se a gravação falhar.
  const chars = new Map<string, number>();
  for (const [i, r] of ok.entries()) chars.set(r.user_id, (chars.get(r.user_id) ?? 0) + texts[i].length);
  const parte = dividirTokens(tokensDe(vecs, texts), chars);
  await Promise.all([...reservas].map(([u, rid]) => settleBudget(u, rid, "embed", uso(parte.get(u) ?? 1)).catch(() => false)));
  if (error) throw new Error("gravação do índice falhou");
  return { ok: new Set(reservas.keys()), indexed: ok.length };
}

type Fila = { user_id: string; ref_id: number; conversation_id: number; role: string; content: string };

/**
 * Mensagens das conversas: lote pequeno por rodada (até 20 por pessoa, 40 no total), em ordem, com cursor por
 * pessoa. O backfill do histórico é esse mesmo lote, rodada a rodada. Pula dado sensível e termos bloqueados
 * (o cursor avança sobre eles). Sem a migração, não faz nada.
 */
export async function indexarMensagens(db: Db, bloqueados: Set<string>, lote = { total: 40, porPessoa: 20 }): Promise<number> {
  const { data, error } = await db.rpc("index_backlog_messages", { p_lim: lote.total, p_per_user: lote.porPessoa });
  if (error) {
    if (faltaFuncao(error)) return 0;
    throw new Error("fila de mensagens indisponível");
  }
  const fila = ((data ?? []) as Fila[]).filter((r) => !bloqueados.has(r.user_id));
  if (!fila.length) return 0;
  const pessoas = [...new Set(fila.map((r) => r.user_id))];
  // Termos bloqueados de cada pessoa (Ajustes). Sem conseguir ler, não indexa ninguém nesta rodada.
  const perfis = await db.from("profiles").select("id, settings").in("id", pessoas);
  if (perfis.error) throw new Error("termos bloqueados indisponíveis");
  const termos = new Map<string, string[]>();
  for (const p of (perfis.data ?? []) as { id: string; settings?: { blocked?: unknown } | null }[]) {
    termos.set(p.id, Array.isArray(p.settings?.blocked) ? (p.settings!.blocked as unknown[]).filter((x): x is string => typeof x === "string") : []);
  }
  const rows: ParaIndexar[] = [];
  for (const m of fila) {
    const t = textoParaIndexar(m, termos.get(m.user_id) ?? []);
    if (t) rows.push({ user_id: m.user_id, kind: "message", ref_id: Number(m.ref_id), content: t });
  }
  const comItens = new Set(rows.map((r) => r.user_id));
  const { ok, indexed } = rows.length ? await indexarComOrcamento(db, rows) : { ok: new Set<string>(), indexed: 0 };
  // Avança o cursor de quem foi indexado e de quem só tinha mensagens puladas. Quem ficou sem orçamento espera.
  await Promise.all(pessoas.filter((u) => ok.has(u) || !comItens.has(u)).map((u) => {
    const ultimo = Math.max(...fila.filter((r) => r.user_id === u).map((r) => Number(r.ref_id)));
    return db.rpc("index_messages_advance", { p_user: u, p_last: ultimo });
  }));
  return indexed;
}

/** Pesquisa da tela (/api/search): reserva o orçamento, busca no índice e tira dado sensível e termos bloqueados. */
export async function pesquisar(db: Db, userId: string, q: string, blocked: string[]): Promise<Hit[] | null> {
  const vec = await vetorDaPergunta(userId, q, { reservar: true });
  if (!vec) return null;
  const hits = await buscarNoIndice(db, vec, { count: 20 });
  return filtrarHits(hits, blocked).filter((h) => h.similarity > 0.3);
}
