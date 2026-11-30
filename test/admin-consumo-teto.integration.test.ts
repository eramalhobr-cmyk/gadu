// PATCH /api/admin/consumo: teto próprio por pessoa, com Supabase simulado.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

const src = (p: string) => new URL(`../src/${p}`, import.meta.url).href;
const ADMIN = "00000000-0000-4000-8000-000000000001";
const PESSOA = "00000000-0000-4000-8000-000000000002";

let admin = true;
let rpcs: { name: string; args: unknown }[] = [];
let setError: { code: string; message: string } | null = null;
let custom: number | null = null;

mock.module(src("app/api/admin/_admin.ts"), { namedExports: { adminOnly: async () => (admin ? { user: { id: ADMIN }, admin: true, supabase: {} } : null) } });
mock.module(src("lib/supabase/admin.ts"), {
  namedExports: {
    supabaseAdmin: () => ({
      rpc: async (name: string, args: { p_user?: string; p_limit?: number | null; p_users?: string[] }) => {
        rpcs.push({ name, args });
        if (name === "server_set_user_budget") {
          if (setError) return { data: null, error: setError };
          custom = args.p_limit ?? null;
          return { data: null, error: null };
        }
        if (name === "server_budget_limits") {
          return { data: (args.p_users ?? []).map((id) => ({ user_id: id, monthly_limit_usd: custom ?? 20, custom: custom !== null })), error: null };
        }
        return { data: null, error: { code: "42883", message: "x" } };
      },
    }),
  },
});

const { PATCH } = await import(src("app/api/admin/consumo/route.ts")) as { PATCH: (r: Request) => Promise<Response> };
const patch = (body: unknown) => PATCH(new Request("http://localhost/api/admin/consumo", { method: "PATCH", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

beforeEach(() => { admin = true; rpcs = []; setError = null; custom = null; });

test("define o teto próprio e devolve o valor lido do banco", async () => {
  const res = await patch({ userId: PESSOA, limite: 12.5 });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, userId: PESSOA, teto: 12.5, tetoProprio: true });
  assert.deepEqual(rpcs[0], { name: "server_set_user_budget", args: { p_user: PESSOA, p_limit: 12.5 } });
});

test("null volta ao padrão", async () => {
  const res = await patch({ userId: PESSOA, limite: null });
  assert.equal(res.status, 200);
  assert.deepEqual(await res.json(), { ok: true, userId: PESSOA, teto: 20, tetoProprio: false });
  assert.deepEqual(rpcs[0], { name: "server_set_user_budget", args: { p_user: PESSOA, p_limit: null } });
});

test("sem ser administrador: 403 e nada chamado", async () => {
  admin = false;
  const res = await patch({ userId: PESSOA, limite: 5 });
  assert.equal(res.status, 403);
  assert.equal(rpcs.length, 0);
});

test("corpo inválido: 400 e nada chamado", async () => {
  for (const b of [{ userId: PESSOA, limite: 1001 }, { userId: PESSOA, limite: 1.005 }, { userId: "x", limite: 1 }, { userId: PESSOA, limite: 1, role: "admin" }, "texto"]) {
    const res = await patch(b);
    assert.equal(res.status, 400, JSON.stringify(b));
  }
  assert.equal(rpcs.length, 0);
});

test("recusa do banco vira 400; outro erro vira 500", async () => {
  setError = { code: "23503", message: "fk" };
  assert.equal((await patch({ userId: PESSOA, limite: 5 })).status, 400);
  setError = { code: "XX000", message: "falhou" };
  assert.equal((await patch({ userId: PESSOA, limite: 5 })).status, 500);
});
