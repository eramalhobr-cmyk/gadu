// Busca por significado no chat (aprovada em 30/11/2026). A rota real roda com Supabase, embeddings e IA simulados.
// Garante: pergunta de lembrança busca também nas mensagens e o prompt cita a origem (data e conversa); a busca usa o
// cliente da SESSÃO (RLS, só itens da pessoa); termos bloqueados não voltam; o custo do embedding vai para o
// orçamento como 'embed' (pelo servidor, com o id da sessão); sem a função nova, usa a antiga; interruptor desliga.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

type Rpc = { data: unknown; error: unknown };
const src = (p: string) => new URL(`../src/${p}`, import.meta.url).href;
const RID = "3f2b1c9e-8d7a-4b6c-9e5f-1a2b3c4d5e6f";
const ok = (data: unknown) => async () => ({ data, error: null });
const err = async () => ({ data: null, error: { message: "indisponível" } });

let rpcs: Record<string, (args?: Record<string, unknown>) => Promise<Rpc>> = {};
let rpcCalls: { name: string; args?: Record<string, unknown>; client: "user" | "admin" }[] = [];
let inserts: { table: string; row: unknown }[] = [];
let contexts: string[] = [];
let embedCalls = 0;
let blocked: string[] = [];
const HITS = [
  { kind: "message", ref_id: 41, content: "Você: a reunião sintética da escola ficou para quinta às 18h", similarity: 0.71, conversation_id: 9, role: "user", source_at: "2026-11-12T15:00:00Z" },
  { kind: "memory", ref_id: 5, content: "[Família] a escola sintética fica perto do parque", similarity: 0.52, conversation_id: null, role: null, source_at: "2026-10-03T12:00:00Z" },
  { kind: "message", ref_id: 42, content: "Você: assunto segredo-bloqueado", similarity: 0.6, conversation_id: 9, role: "user", source_at: "2026-11-12T15:01:00Z" },
];

function query(table: string) {
  const result = { data: table === "conversations" ? { id: 1 } : table === "profiles" ? { display_name: "Teste", settings: { blocked } } : [], error: null, count: 0 };
  const p: object = new Proxy(function () {}, {
    get: (_t, key) => {
      if (key === "then") return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result).then(res, rej);
      if (key === "insert") return (row: unknown) => { inserts.push({ table, row }); return p; };
      return () => p;
    },
    apply: () => p,
  });
  return p;
}

mock.module(src("lib/supabase/server.ts"), {
  namedExports: {
    supabaseServer: async () => ({
      auth: { getUser: async () => ({ data: { user: { id: "user-test", email: "teste@exemplo.com" } } }) },
      rpc: (name: string, args?: Record<string, unknown>) => { rpcCalls.push({ name, args, client: "user" }); return (rpcs[name] ?? err)(args); },
      from: (table: string) => query(table),
    }),
  },
});
mock.module(src("lib/supabase/admin.ts"), {
  namedExports: {
    supabaseAdmin: () => ({
      rpc: (name: string, args?: Record<string, unknown>) => { rpcCalls.push({ name, args, client: "admin" }); return (rpcs[name] ?? err)(args); },
      from: (table: string) => ({ insert: async (row: unknown) => { inserts.push({ table, row }); return { error: null }; } }),
    }),
  },
});
mock.module(src("lib/access.ts"), { namedExports: { accessOf: async () => ({ ok: true, admin: false }) } });
mock.module(src("lib/embeddings.ts"), {
  namedExports: { embeddingsAvailable: () => true, embed: async (t: string[]) => { embedCalls++; return t.map(() => [0.1, 0.2]); }, toVector: (v: number[]) => `[${v.join(",")}]` },
});
mock.module(src("lib/llm/complete.ts"), { namedExports: { complete: async () => ({ text: "", provider: "anthropic", model: "x", input: 0, output: 0, cost: 0 }) } });
mock.module(src("lib/google.ts"), {
  namedExports: {
    googleIntent: () => ({ agenda: false, email: false, week: false }),
    accessToken: async () => "", events: async () => [], inbox: async () => [],
    formatEvents: () => "", formatMails: () => "", GoogleError: class extends Error {},
  },
});
class BudgetReached extends Error {}
class NoProviderError extends Error {}
class AllProvidersFailed extends Error { kind = "other"; }
mock.module(src("lib/llm/router.ts"), {
  namedExports: {
    BudgetReached, NoProviderError, AllProvidersFailed,
    routeChat: async function* (req: { onUsage?: (u: unknown) => void; context?: string }) {
      contexts.push(req.context ?? "");
      yield { type: "provider", name: "Claude", id: "anthropic" };
      yield { type: "text", text: "Na conversa de 12/11/2026 você disse que ficou para quinta." };
      req.onUsage?.({ provider: "anthropic", model: "claude-opus-5-5", input_tokens: 1000, output_tokens: 100 });
    },
  },
});
mock.module("next/server", { namedExports: { after: () => {} } });

const { POST } = await import(src("app/api/chat/route.ts"));
const chat = async (message: string) => {
  const res: Response = await POST(new Request("http://localhost/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message }) }));
  await res.text();
  await new Promise((r) => setTimeout(r, 20)); // o registro do consumo do embedding segue em paralelo
};

beforeEach(() => {
  rpcs = {
    month_spend_by_provider: ok([]),
    server_reserve_ai_budget: ok({ allowed: true, reservation_id: RID, amount: 0.25, spent: 1, reserved: 0.25, limit: 20 }),
    consume_daily_quota: ok({ allowed: true, used: 1, limit: 150 }),
    server_settle_ai_budget: ok({ ok: true, cost: 0.01, over: false }),
    server_release_ai_budget: ok({ ok: true, released: true }),
    busca_significado: ok(HITS),
    search_similar: ok([]),
  };
  rpcCalls = []; inserts = []; contexts = []; embedCalls = 0; blocked = ["segredo-bloqueado"];
  delete process.env.BUSCA_SIGNIFICADO_ENABLED;
});

test("pergunta de lembrança: busca nas mensagens pela sessão e o prompt cita data e origem", async () => {
  await chat("o que eu falei sobre a escola?");
  const busca = rpcCalls.filter((c) => c.name === "busca_significado");
  assert.equal(busca.length, 1);
  assert.equal(busca[0].client, "user", "busca com o cliente da sessão (RLS), nunca com a chave secreta");
  assert.equal(busca[0].args?.kinds, null, "lembrança inclui mensagens");
  const ctx = contexts[0];
  assert.match(ctx, /\[L1\] \(conversa de 12\/11\/2026 \(você disse\)\) Você: a reunião sintética da escola/);
  assert.match(ctx, /\(memória de 03\/10\/2026\)/);
  assert.match(ctx, /cite a origem/);
  assert.match(ctx, /só leitura/);
  assert.ok(!ctx.includes("segredo-bloqueado"), "termo bloqueado em Ajustes não volta");
});

test("custo do embedding vai para o orçamento como 'embed', com o id da sessão", async () => {
  await chat("o que eu falei sobre a escola?");
  assert.equal(embedCalls, 1);
  const embedUse = inserts.filter((i) => i.table === "usage_events" && (i.row as { kind?: string }).kind === "embed");
  assert.equal(embedUse.length, 1, "consumo do embedding registrado");
  const row = embedUse[0].row as { user_id: string; cost_usd: number; input_tokens: number };
  assert.equal(row.user_id, "user-test");
  assert.ok(row.cost_usd > 0 && row.cost_usd < 0.0001, `custo pequeno e positivo (${row.cost_usd})`);
});

test("mensagem comum: só memórias, resumos, tarefas e projetos (como antes)", async () => {
  await chat("me ajuda a organizar a semana com calma");
  const busca = rpcCalls.find((c) => c.name === "busca_significado");
  assert.deepEqual(busca?.args?.kinds, ["memory", "conversation", "task", "project"]);
  assert.ok(!contexts[0].includes("pergunta de lembrança"));
});

test("sem a migração (função nova ausente), usa a busca antiga", async () => {
  rpcs.busca_significado = async () => ({ data: null, error: { code: "PGRST202", message: "Could not find the function" } });
  rpcs.search_similar = ok([{ kind: "memory", ref_id: 5, content: "[Família] a escola sintética fica perto do parque", similarity: 0.52 }]);
  await chat("o que eu falei sobre a escola?");
  assert.equal(rpcCalls.filter((c) => c.name === "search_similar").length, 1);
  assert.match(contexts[0], /\[L1\] \(memória\) \[Família\] a escola sintética/);
});

test("lembrança sem nada parecido: o modelo é avisado para não inventar", async () => {
  rpcs.busca_significado = ok([]);
  await chat("o que eu falei sobre a viagem?");
  assert.match(contexts[0], /não achei nada parecido/);
});

test("interruptor BUSCA_SIGNIFICADO_ENABLED=0: comportamento anterior (sem função nova, sem 'embed')", async () => {
  process.env.BUSCA_SIGNIFICADO_ENABLED = "0";
  await chat("o que eu falei sobre a escola?");
  assert.equal(rpcCalls.filter((c) => c.name === "busca_significado").length, 0);
  assert.equal(rpcCalls.filter((c) => c.name === "search_similar").length, 1);
  assert.ok(!inserts.some((i) => i.table === "usage_events" && (i.row as { kind?: string }).kind === "embed"));
});
