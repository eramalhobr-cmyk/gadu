// Revisão de 23/11 (PR #22): /api/search só chama os embeddings pagos dentro do limite por pessoa; sem contador, não chama (fail closed).
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

const src = (p: string) => new URL(`../src/${p}`, import.meta.url).href;
let answer: () => Promise<{ data: unknown; error: unknown }> = async () => ({ data: { allowed: true }, error: null });
let adminThrows = false;
let embeds = 0;
let hits: { bucket: string; hash: string; limit: number }[] = [];
let reserves: string[] = [];
let settles = 0;
let blockedTerms: string[] = [];
const RESERVA_OK = { data: { allowed: true, reservation_id: "00000000-0000-4000-8000-000000000002", amount: 0.01 }, error: null };
let reserveAnswer: () => unknown = () => RESERVA_OK;
let searchRows: unknown[] = [];

mock.module(src("lib/supabase/admin.ts"), {
  namedExports: {
    supabaseAdmin: () => {
      if (adminThrows) throw new Error("sem chave");
      return {
        rpc: (n: string, a: { p_bucket: string; p_key_hash: string; p_limit: number; p_kind?: string }) => {
          // Busca por significado: a pesquisa reserva 'embed' no orçamento e liquida pelo custo real.
          if (n === "server_reserve_ai_budget") { reserves.push(String(a.p_kind)); return Promise.resolve(reserveAnswer()); }
          if (n === "server_settle_ai_budget") { settles++; return Promise.resolve({ data: { ok: true }, error: null }); }
          if (n === "server_release_ai_budget") return Promise.resolve({ data: { ok: true }, error: null });
          hits.push({ bucket: a.p_bucket, hash: a.p_key_hash, limit: a.p_limit });
          return answer();
        },
      };
    },
  },
});
mock.module(src("lib/embeddings.ts"), {
  namedExports: {
    embeddingsAvailable: () => true,
    embed: async (t: string[]) => { embeds++; return t.map(() => [0.1]); },
    toVector: (v: number[]) => `[${v.join(",")}]`,
  },
});
mock.module(src("app/api/google/_auth.ts"), {
  namedExports: {
    signedIn: async () => ({
      user: { id: "11111111-1111-1111-1111-111111111111" }, admin: false,
      supabase: {
        rpc: async (n: string) => (n === "busca_significado" ? { data: searchRows, error: null } : { data: [{ kind: "memoria", ref_id: 1, content: "x", similarity: 0.9 }], error: null }),
        from: () => ({ select: () => ({ eq: () => ({ maybeSingle: async () => ({ data: { settings: { blocked: blockedTerms } }, error: null }) }) }) }),
      },
    }),
  },
});

const { GET } = await import(src("app/api/search/route.ts"));
const call = async () => (await GET(new Request("http://localhost/api/search?q=condominio"))).json();

beforeEach(() => {
  embeds = 0; hits = []; reserves = []; settles = 0; blockedTerms = []; adminThrows = false; reserveAnswer = () => RESERVA_OK;
  answer = async () => ({ data: { allowed: true }, error: null });
  searchRows = [{ kind: "message", ref_id: 7, content: "Você: reunião sintética na escola", similarity: 0.8, conversation_id: 3, role: "user", source_at: "2026-11-12T15:00:00Z" }];
});

test("dentro do limite: chama embeddings e conta por pessoa (só hash)", async () => {
  const j = await call();
  assert.equal(j.semantic, true);
  assert.equal(embeds, 1);
  assert.equal(hits[0].bucket, "verify_email");
  assert.equal(hits[0].limit, 60);
  assert.ok(!hits[0].hash.includes("1111"), "só o hash vai para o banco");
});

test("acima do limite: não chama a IA paga", async () => {
  answer = async () => ({ data: { allowed: false, retry_after: 300 }, error: null });
  const j = await call();
  assert.equal(j.semantic, false);
  assert.equal(j.limited, true);
  assert.equal(embeds, 0);
});

test("contador indisponível: fail closed, sem IA", async () => {
  adminThrows = true;
  assert.equal((await call()).semantic, false);
  answer = async () => ({ data: null, error: { message: "fora" } });
  adminThrows = false;
  assert.equal((await call()).semantic, false);
  assert.equal(embeds, 0);
});

test("o balde usado pela busca existe no CHECK de private.rate_limits (o banco recusaria qualquer outro)", async () => {
  const { readFileSync } = await import("node:fs");
  const { SEARCH_BUCKET } = await import(src("lib/rate-limit.ts"));
  const sql = readFileSync(new URL("../supabase/migrations/20261122120001_seguranca_p1_aditiva.sql", import.meta.url), "utf8");
  const lista = /bucket text not null check \(bucket in \(([^)]*)\)\)/.exec(sql)?.[1] ?? "";
  const buckets = [...lista.matchAll(/'([a-z_]+)'/g)].map((m) => m[1]);
  assert.ok(buckets.length >= 8);
  assert.ok(buckets.includes(SEARCH_BUCKET), `${SEARCH_BUCKET} fora do CHECK`);
  await call();
  assert.ok(hits.every((h) => buckets.includes(h.bucket)));
});

test("busca por significado: reserva 'embed', liquida e traz a origem (conversa e data)", async () => {
  const j = await call();
  assert.equal(j.semantic, true);
  assert.deepEqual(reserves, ["embed"]);
  assert.equal(settles, 1, "custo liquidado no orçamento");
  assert.equal(j.results[0].conversation_id, 3);
  assert.equal(j.results[0].origin, "conversa de 12/11/2026 (você disse)");
});

test("busca por significado: sem reserva (teto ou migração ausente), não chama a IA e a tela fica com a busca por texto", async () => {
  reserveAnswer = () => ({ data: { allowed: false, reason: "invalid" }, error: null });
  const j = await call();
  assert.equal(j.semantic, false);
  assert.equal(embeds, 0);
});

test("busca por significado: termo bloqueado em Ajustes e dado sensível não voltam", async () => {
  blockedTerms = ["escola"];
  searchRows = [
    { kind: "message", ref_id: 7, content: "Você: reunião sintética na escola", similarity: 0.8, conversation_id: 3, role: "user" },
    { kind: "memory", ref_id: 8, content: "meu cpf é 529.982.247-25", similarity: 0.8 },
    { kind: "memory", ref_id: 9, content: "prefiro reuniões de manhã", similarity: 0.7 },
  ];
  const j = await call();
  assert.deepEqual(j.results.map((r: { ref_id: number }) => r.ref_id), [9]);
});

test("interruptor BUSCA_SIGNIFICADO_ENABLED=0: comportamento anterior, sem reserva", async () => {
  process.env.BUSCA_SIGNIFICADO_ENABLED = "0";
  try {
    const j = await call();
    assert.equal(j.semantic, true);
    assert.equal(reserves.length, 0);
  } finally {
    delete process.env.BUSCA_SIGNIFICADO_ENABLED;
  }
});
