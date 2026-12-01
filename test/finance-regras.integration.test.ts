// Integração de /api/finance/regras: Supabase em memória (RLS imitada), sem rede e sem chave secreta.
// Garante: 401 sem sessão, FINANCE_ENABLED=0 e FINANCE_REGRAS_ENABLED=0 desligam, termo normalizado, um termo por pessoa
// (PUT troca e devolve a anterior para o Desfazer), limite de 100, DELETE 404 sem regra, isolamento entre pessoas e falha segura
// quando a tabela ainda não existe (a leitura responde vazia).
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
let semTabela = false;

mock.module(src("lib/supabase/server.ts"), {
  namedExports: {
    supabaseServer: async () => {
      const db = makeFinDb(store, () => sessionUser, log);
      return {
        auth: { getUser: async () => ({ data: { user: sessionUser ? { id: sessionUser, email: "teste@exemplo.com" } : null } }) },
        from: (t: string) => {
          if (semTabela && t === "fin_regras") {
            const err = { data: null, error: { code: "PGRST205", message: "tabela não encontrada" } };
            const q: Record<string, unknown> = new Proxy({}, { get: (_o, k) => (k === "then" ? (res: (v: unknown) => unknown) => Promise.resolve(err).then(res) : k === "single" || k === "maybeSingle" ? () => Promise.resolve(err) : () => q) });
            return q;
          }
          return db.from(t);
        },
      };
    },
  },
});
mock.module(src("lib/supabase/admin.ts"), { namedExports: { supabaseAdmin: () => { adminCalls++; throw new Error("finanças nunca usa a chave secreta"); } } });
mock.module(src("lib/access.ts"), { namedExports: { accessOf: async () => ({ ok: true, admin: false }) } });
mock.module("next/server", { namedExports: { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } } });

const regras = await import(src("app/api/finance/regras/route.ts"));
const req = (path: string, method = "GET", body?: unknown) => new Request(`http://localhost${path}`, { method, headers: { "content-type": "application/json" }, body: body === undefined ? undefined : JSON.stringify(body) });
const J = async (r: Response) => ({ status: r.status, json: (await r.json()) as Record<string, any> });
const put = (body: unknown) => regras.PUT(req("/api/finance/regras", "PUT", body));

beforeEach(() => { sessionUser = A; store = {}; log = { tables: [], writes: [] }; adminCalls = 0; semTabela = false; delete process.env.FINANCE_ENABLED; delete process.env.FINANCE_REGRAS_ENABLED; });
afterEach(() => { delete process.env.FINANCE_ENABLED; delete process.env.FINANCE_REGRAS_ENABLED; assert.equal(adminCalls, 0, "a chave secreta nunca é usada"); });

const todas = (): [string, () => Promise<Response>][] => [
  ["GET", () => regras.GET()],
  ["PUT", () => put({ termo: "uber", categoria: "Transporte" })],
  ["DELETE", () => regras.DELETE(req("/api/finance/regras?termo=uber", "DELETE"))],
];

test("sem sessão: 401 e nada é consultado; FINANCE_ENABLED=0: 404", async () => {
  sessionUser = null;
  for (const [nome, fn] of todas()) assert.equal((await J(await fn())).status, 401, nome);
  assert.deepEqual(log.tables, []);
  sessionUser = A; process.env.FINANCE_ENABLED = "0";
  for (const [nome, fn] of todas()) assert.equal((await J(await fn())).status, 404, nome);
  assert.deepEqual(log.tables, []);
});

test("FINANCE_REGRAS_ENABLED=0: GET vazio e inativo, PUT/DELETE 404, nada tocado", async () => {
  process.env.FINANCE_REGRAS_ENABLED = "0";
  const g = await J(await regras.GET());
  assert.equal(g.status, 200); assert.equal(g.json.ativo, false); assert.deepEqual(g.json.regras, []);
  assert.equal((await J(await put({ termo: "uber", categoria: "Transporte" }))).status, 404);
  assert.equal((await J(await regras.DELETE(req("/api/finance/regras?termo=uber", "DELETE")))).status, 404);
  assert.deepEqual(log.tables, []);
});

test("PUT normaliza o termo e a categoria, user_id da sessão; segundo PUT troca e devolve a anterior; DELETE devolve a categoria", async () => {
  let r = await J(await put({ termo: "  UBER! ", categoria: "transporte", user_id: B }));
  assert.equal(r.status, 200);
  assert.deepEqual({ termo: r.json.regra.termo, categoria: r.json.regra.categoria, anterior: r.json.anterior }, { termo: "uber", categoria: "Transporte", anterior: null });
  assert.equal(store.fin_regras![0]!.user_id, A, "user_id sempre da sessão");
  r = await J(await put({ termo: "Uber", categoria: "Lazer" }));
  assert.equal(r.json.anterior, "Transporte"); assert.equal(store.fin_regras!.length, 1, "um termo por pessoa");
  assert.equal((await J(await put({ termo: ".*", categoria: "Lazer" }))).status, 400, "regex/pontuação não vira termo");
  assert.equal((await J(await put({ termo: "uber", categoria: "" }))).status, 400);
  assert.equal((await J(await put({ termo: "x".repeat(41), categoria: "Lazer" }))).status, 400);
  r = await J(await regras.DELETE(req("/api/finance/regras?termo=UBER", "DELETE")));
  assert.equal(r.status, 200); assert.equal(r.json.anterior, "Lazer");
  assert.equal((await J(await regras.DELETE(req("/api/finance/regras?termo=uber", "DELETE")))).status, 404);
  assert.equal((await J(await regras.DELETE(req("/api/finance/regras", "DELETE")))).status, 400);
});

test("isolamento: B não lê, não muda e não apaga a regra de A (e pode ter o mesmo termo)", async () => {
  await put({ termo: "uber", categoria: "Transporte" });
  sessionUser = B;
  assert.deepEqual((await J(await regras.GET())).json.regras, []);
  assert.equal((await J(await regras.DELETE(req("/api/finance/regras?termo=uber", "DELETE")))).status, 404);
  const r = await J(await put({ termo: "uber", categoria: "Lazer" }));
  assert.equal(r.json.anterior, null, "B cria a própria, sem enxergar a de A");
  sessionUser = A;
  const g = await J(await regras.GET());
  assert.deepEqual(g.json.regras.map((x: { termo: string; categoria: string }) => [x.termo, x.categoria]), [["uber", "Transporte"]]);
  assert.equal(g.json.ativo, true); assert.equal(g.json.max, 100);
});

test("limite de 100 regras por pessoa: a 101ª é recusada, mudar uma existente continua valendo", async () => {
  store.fin_regras = Array.from({ length: 100 }, (_, i) => ({ id: `r${i}`, user_id: A, termo: `loja ${i}`, categoria: "Compras", created_at: "" }));
  const r = await J(await put({ termo: "uber", categoria: "Transporte" }));
  assert.equal(r.status, 400); assert.match(r.json.message, /limite de 100/);
  assert.equal((await J(await put({ termo: "loja 1", categoria: "Casa" }))).status, 200);
  sessionUser = B;
  assert.equal((await J(await put({ termo: "uber", categoria: "Transporte" }))).status, 200, "o limite é por pessoa");
});

test("sem a tabela (migração não aplicada): GET responde vazio e inativo (falha segura); PUT não quebra o servidor", async () => {
  semTabela = true;
  const g = await J(await regras.GET());
  assert.equal(g.status, 200); assert.equal(g.json.ativo, false); assert.deepEqual(g.json.regras, []);
  assert.equal((await J(await put({ termo: "uber", categoria: "Transporte" }))).status, 503);
});
