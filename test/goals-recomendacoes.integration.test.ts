// Integração de GET /api/goals/recomendacoes e da linha "O que fazer agora" do resumo do Hoje.
// Supabase em memória (RLS imitada), sem rede, sem chave secreta e sem IA. Garante: 401 sem sessão, GOALS_ENABLED=0 desliga,
// só dados da própria pessoa, no máximo 3, só leitura (nada é gravado) e números com a data de origem.
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";
import { makeFinDb, type FinStore } from "./fin-fake.ts";

const src = (p: string) => new URL(`../src/${p}`, import.meta.url).href;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

let sessionUser: string | null = A;
let store: FinStore = {};
let log: { tables: string[]; writes: { table: string; op: string; rows: Record<string, unknown>[] }[] } = { tables: [], writes: [] };
let adminCalls = 0;

mock.module(src("lib/supabase/server.ts"), {
  namedExports: {
    supabaseServer: async () => ({
      auth: { getUser: async () => ({ data: { user: sessionUser ? { id: sessionUser, email: "teste@exemplo.com" } : null } }) },
      ...makeFinDb(store, () => sessionUser, log),
    }),
  },
});
mock.module(src("lib/supabase/admin.ts"), { namedExports: { supabaseAdmin: () => { adminCalls++; throw new Error("metas nunca usa a chave secreta"); } } });
mock.module(src("lib/access.ts"), { namedExports: { accessOf: async () => ({ ok: true, admin: false }) } });
mock.module("next/server", { namedExports: { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } } });

const recs = await import(src("app/api/goals/recomendacoes/route.ts"));
const resumo = await import(src("app/api/goals/resumo/route.ts"));
const { hojeSP, isoDia } = await import(src("lib/finance/datas.ts"));

const J = async (r: Response) => ({ status: r.status, json: (await r.json()) as Record<string, any> });
const diasAtras = (n: number) => isoDia(hojeSP(Date.now() - n * 86_400_000));
const diasFrente = (n: number) => isoDia(hojeSP(Date.now() + n * 86_400_000));
const goal = (id: string, user: string, o: Record<string, unknown> = {}) => ({
  id, user_id: user, titulo: `Meta ${id}`, categoria: "saude", medicao: "numerica", agregacao: "soma", valor_inicial: 0, valor_alvo: 10,
  inicio: diasAtras(60), prazo: null, status: "ativa", unidade: "km", descricao: null, categoria_nome: null, concluida_em: null, created_at: "2026-01-01", ...o,
});
const prog = (id: string, user: string, goal_id: string, valor: number, data: string) => ({ id, user_id: user, goal_id, valor, data, origem: "manual", nota: null, created_at: `${data}T12:00:00Z` });

beforeEach(() => { sessionUser = A; store = {}; log = { tables: [], writes: [] }; adminCalls = 0; delete process.env.GOALS_ENABLED; });
afterEach(() => { delete process.env.GOALS_ENABLED; assert.equal(adminCalls, 0, "a chave secreta nunca é usada"); });

test("sem sessão: 401 e nada é consultado; GOALS_ENABLED=0: 404 'disabled'", async () => {
  sessionUser = null;
  const r = await J(await recs.GET());
  assert.equal(r.status, 401);
  assert.deepEqual(log.tables, []);
  sessionUser = A;
  process.env.GOALS_ENABLED = "0";
  const d = await J(await recs.GET());
  assert.deepEqual([d.status, d.json.error], [404, "disabled"]);
  assert.deepEqual(log.tables, []);
});

test("sem metas: lista vazia (nenhuma recomendação de exemplo); resumo com recomendacao null", async () => {
  const r = await J(await recs.GET());
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.recomendacoes, []);
  assert.equal((await J(await resumo.GET())).json.recomendacao, null);
});

test("só dados da sessão, no máximo 3, mais urgente primeiro, com números e data de origem; nada é gravado", async () => {
  store.goals = [
    goal("vencida", A, { titulo: "Vencida", prazo: diasAtras(3) }),
    goal("parada", A, { titulo: "Parada" }),
    goal("batida", A, { titulo: "Batida", valor_alvo: 5 }),
    goal("atrasada", A, { titulo: "Atrasada", valor_alvo: 100, prazo: diasFrente(30) }),
    goal("tranquila", A, { titulo: "Tranquila" }),
    goal("b1", B, { titulo: "SEGREDO-B", prazo: diasAtras(10) }),
  ];
  store.goal_progress = [
    prog("p1", A, "vencida", 2, diasAtras(40)), prog("p2", A, "parada", 1, diasAtras(20)), prog("p3", A, "batida", 5, diasAtras(1)),
    prog("p4", A, "atrasada", 3, diasAtras(5)), prog("p5", A, "tranquila", 1, diasAtras(2)), prog("pb", B, "b1", 999, diasAtras(1)),
  ];
  const r = await J(await recs.GET());
  assert.equal(r.status, 200);
  const lista = r.json.recomendacoes as any[];
  assert.deepEqual(lista.map((x) => x.tipo), ["vencida", "atrasada", "atingida"]);
  assert.ok(!JSON.stringify(r.json).includes("SEGREDO-B") && !JSON.stringify(r.json).includes("999"), "nada de outra pessoa");
  for (const x of lista) assert.match(x.fonte, /hoje \d{2}\/\d{2}\/\d{4}/);
  assert.match(lista[0].texto, /O prazo venceu em .* \(há 3 dias\), com 2 km de 10 km\./);
  assert.equal(lista[0].acao.tipo, "adiar");
  assert.equal(lista[2].acao.tipo, "concluir");
  assert.equal(log.writes.length, 0, "só leitura");

  const s = await J(await resumo.GET());
  assert.deepEqual([s.json.recomendacao.goalId, s.json.recomendacao.tipo], ["vencida", "vencida"]);
  assert.equal(log.writes.length, 0);
});

test("B não vê as recomendações de A", async () => {
  store.goals = [goal("a1", A, { titulo: "Meta de A", prazo: diasAtras(2) })];
  sessionUser = B;
  assert.deepEqual((await J(await recs.GET())).json.recomendacoes, []);
});
