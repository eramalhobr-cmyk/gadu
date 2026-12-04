// Anexos: rota /api/anexos/ler com Supabase simulado (RLS imitada). Só dados sintéticos.
// Garante: interruptor (404), sessão (401), tipo recusado (415), foto sem a IA ligada (422, sem reservar orçamento),
// extrato CSV lido sem IA com duplicado marcado só contra os gastos DA SESSÃO, nada gravado, e conta bancária fora do texto.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";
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
    supabaseServer: async () => {
      const db = makeFinDb(store, () => sessionUser, log);
      return { auth: { getUser: async () => ({ data: { user: sessionUser ? { id: sessionUser, email: "teste@exemplo.com" } : null } }) }, from: (t: string) => db.from(t) };
    },
  },
});
mock.module(src("lib/supabase/admin.ts"), { namedExports: { supabaseAdmin: () => { adminCalls++; throw new Error("o orçamento não deve ser tocado sem IA"); } } });
mock.module(src("lib/access.ts"), { namedExports: { accessOf: async (_db: unknown, user: unknown) => ({ ok: !!user, admin: false }) } });
mock.module("next/server", { namedExports: { NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } } });

const { POST } = await import(src("app/api/anexos/ler/route.ts"));

function envio(nome: string, conteudo: string | Uint8Array<ArrayBuffer>, tipo = "text/csv") {
  const fd = new FormData();
  fd.append("arquivo", new File([conteudo], nome, { type: tipo }));
  return new Request("http://x/api/anexos/ler", { method: "POST", body: fd });
}
const CSV = "Agência 1234 Conta corrente 56789-0\nData;Histórico;Valor\n03/11/2026;UBER TRIP;-23,40\n04/11/2026;LOJA EXEMPLO;-50,00\n05/11/2026;PIX RECEBIDO;100,00";

beforeEach(() => {
  sessionUser = A; log = { tables: [], writes: [] }; adminCalls = 0;
  delete process.env.ANEXOS_ENABLED; delete process.env.ANEXO_IA_ENABLED; delete process.env.FINANCE_ENABLED;
  store = {
    fin_gastos: [
      { id: "g1", user_id: A, ano: 2026, mes: 11, dia: 3, valor: 23.4, categoria: "Transporte", descricao: "uber", meio: "debito", origem: "manual" },
      { id: "g2", user_id: B, ano: 2026, mes: 11, dia: 4, valor: 50, categoria: "Compras", descricao: "loja", meio: "debito", origem: "manual" },
    ],
    fin_regras: [],
  };
});

test("interruptor desligado: 404; sem sessão: 401", async () => {
  process.env.ANEXOS_ENABLED = "0";
  assert.equal((await POST(envio("a.csv", CSV))).status, 404);
  delete process.env.ANEXOS_ENABLED;
  sessionUser = null;
  assert.equal((await POST(envio("a.csv", CSV))).status, 401);
});

test("tipo desconhecido é recusado antes de qualquer leitura", async () => {
  const r = await POST(envio("planilha.xlsx", "PK\u0003\u0004", "application/octet-stream"));
  assert.equal(r.status, 415);
  assert.equal(log.tables.length, 0);
});

test("foto sem a leitura por IA ligada: 422 explicando, sem tocar no orçamento", async () => {
  const jpeg = new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 0, 0x10, 0x4a, 0x46]);
  const r = await POST(envio("comprovante.jpg", jpeg, "image/jpeg"));
  assert.equal(r.status, 422);
  const j = await r.json();
  assert.equal(j.error, "ia_desligada");
  assert.match(j.message, /CSV ou OFX/);
  assert.equal(adminCalls, 0);
});

test("extrato CSV sem IA: duplicado só contra os gastos da sessão, nada gravado, conta bancária fora do texto", async () => {
  const r = await POST(envio("extrato.csv", CSV));
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.via, "local");
  assert.equal(j.extrato.saidas, 2);
  assert.equal(j.extrato.entradas, 1);
  const [uber, loja] = j.extrato.linhas;
  assert.equal(uber.duplicado, true, "o Uber já foi lançado pela própria pessoa");
  assert.equal(loja.duplicado, false, "o gasto igual de OUTRA pessoa não conta (RLS)");
  assert.equal(loja.lancar, true);
  assert.equal(log.writes.length, 0, "ler não grava nada");
  assert.ok(!/56789/.test(j.texto), "número da conta não vai para a conversa");
  assert.equal(j.omitidas, 1);
  assert.equal(adminCalls, 0);
});

test("Financeiro desligado: lê o texto, mas não monta extrato nem lê gastos", async () => {
  process.env.FINANCE_ENABLED = "0";
  const j = await (await POST(envio("extrato.csv", CSV))).json();
  assert.equal(j.extrato, null);
  assert.ok(!log.tables.includes("fin_gastos"));
});
