// Minha lista (Investimentos): rotas /api/investimentos/lista* e /api/chat com Supabase (RLS imitada), IA e provedor simulados.
// Garante: interruptor (404), sessão (401), zod (400), tabela ausente = 503 "indisponivel" (a tela esconde a aba), limite de 30,
// repetido (409), código conferido no provedor antes de gravar (só o código sai), e na conversa: a ação só acha itens da sessão,
// respeita o interruptor e os termos bloqueados e não grava nada antes da confirmação. Só dados sintéticos.
import assert from "node:assert/strict";
import { afterEach, beforeEach, mock, test } from "node:test";

type Row = Record<string, unknown>;
const src = (p: string) => new URL(`../src/${p}`, import.meta.url).href;
const RID = "3f2b1c9e-8d7a-4b6c-9e5f-1a2b3c4d5e6f";
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";

let sessionUser: string | null = A;
let generic: Record<string, Row[]> = {};
let writes: { table: string; op: string; rows: unknown[] }[] = [];
let tablesRead: string[] = [];
let semTabela = false;
let semTabelaFundos = false;
let semTabelaNotas = false;
let providerCalls: { context?: string }[] = [];
let modelText = "Ok.";
let pedidos: string[] = [];

/** Consulta encadeável que imita a RLS: só linhas do usuário da sessão, filtradas pelos .eq. */
function query(table: string) {
  const eqs: [string, unknown][] = [];
  let mode: "rows" | "one" = "rows";
  let op: "select" | "insert" | "delete" = "select";
  let novo: Row | null = null;
  const own = () => (generic[table] ?? []).filter((r) => (r.user_id ?? r.id) === sessionUser);
  const result = () => {
    if (table === "conversations") return { data: { id: 1 }, error: null };
    if (table === "invest_lista" && semTabela) return { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.invest_lista' in the schema cache" } };
    if (table === "invest_notas" && semTabelaNotas) return { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.invest_notas' in the schema cache" } };
    if (table === "invest_fundos" && semTabelaFundos) return { data: null, error: { code: "PGRST205", message: "Could not find the table 'public.invest_fundos' in the schema cache" } };
    if (op === "insert") {
      if (novo!.user_id !== sessionUser) return { data: null, error: { code: "42501" } };
      if (own().some((r) => (r.ticker !== undefined && r.ticker === novo!.ticker) || (r.cnpj !== undefined && r.cnpj === novo!.cnpj))) return { data: null, error: { code: "23505" } };
      const row = { id: `00000000-0000-4000-8000-${String((generic[table] ?? []).length + 1).padStart(12, "0")}`, mercado: /\d$/.test(String(novo!.ticker)) ? "B3" : "EUA", created_at: "2026-12-01T00:00:00Z", ...novo };
      (generic[table] ??= []).push(row);
      return { data: row, error: null };
    }
    const rs = own().filter((r) => eqs.every(([c, v]) => r[c] === v));
    if (op === "delete") generic[table] = (generic[table] ?? []).filter((r) => !rs.includes(r));
    return { data: mode === "one" ? rs[0] ?? null : rs, error: null };
  };
  const p: object = new Proxy(function () {}, {
    get: (_t, key) => {
      if (key === "then") return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
      if (key === "eq") return (c: string, v: unknown) => { eqs.push([c, v]); return p; };
      if (key === "insert") return (row: Row) => { writes.push({ table, op: "insert", rows: [row] }); op = "insert"; novo = row; return p; };
      if (key === "delete") return () => { writes.push({ table, op: "delete", rows: [] }); op = "delete"; return p; };
      if (key === "update" || key === "upsert") return (...rows: unknown[]) => { writes.push({ table, op: String(key), rows }); return p; };
      if (key === "maybeSingle" || key === "single") return () => { mode = "one"; return Promise.resolve(result()); };
      return () => p;
    },
    apply: () => p,
  });
  return p;
}
const sessionDb = {
  auth: { getUser: async () => ({ data: { user: sessionUser ? { id: sessionUser, email: "teste@exemplo.com" } : null } }) },
  rpc: (name: string) => {
    const ok: Record<string, unknown> = { month_spend_by_provider: [], consume_daily_quota: { allowed: true, used: 1, limit: 150 } };
    return Promise.resolve({ data: ok[name] ?? null, error: null });
  },
  from: (table: string) => { tablesRead.push(table); return query(table); },
};

mock.module(src("lib/supabase/server.ts"), { namedExports: { supabaseServer: async () => sessionDb } });
mock.module(src("lib/supabase/admin.ts"), {
  namedExports: {
    supabaseAdmin: () => ({
      rpc: (name: string) => {
        const ok: Record<string, unknown> = {
          server_reserve_ai_budget: { allowed: true, reservation_id: RID, amount: 0.25, spent: 1, reserved: 0.25, limit: 20 },
          server_settle_ai_budget: { ok: true, cost: 0.01, over: false },
          server_release_ai_budget: { ok: true, released: true },
        };
        return Promise.resolve({ data: ok[name] ?? null, error: null });
      },
      from: () => { throw new Error("a lista nunca é lida com a chave secreta"); },
    }),
  },
});
mock.module(src("lib/access.ts"), { namedExports: { accessOf: async (_db: unknown, user: unknown) => ({ ok: !!user, admin: false }) } });
mock.module(src("lib/embeddings.ts"), { namedExports: { embeddingsAvailable: () => false, embed: async () => [], toVector: () => "[]" } });
mock.module(src("lib/llm/complete.ts"), { namedExports: { complete: async () => ({ text: "", provider: "anthropic", model: "x", input: 0, output: 0, cost: 0 }) } });
const fmt = await import(src("lib/google-format.ts"));
mock.module(src("lib/google.ts"), {
  namedExports: {
    googleIntent: fmt.googleIntent, formatEvents: fmt.formatEvents, formatMails: fmt.formatMails, GoogleError: class extends Error {},
    accessToken: async () => "tok", events: async () => [], inbox: async () => [],
  },
});
class BudgetReached extends Error {}
class NoProviderError extends Error {}
class AllProvidersFailed extends Error { kind = "other"; }
mock.module(src("lib/llm/router.ts"), {
  namedExports: {
    BudgetReached, NoProviderError, AllProvidersFailed,
    routeChat: async function* (req: { onUsage?: (u: unknown) => void; context?: string }) {
      providerCalls.push({ context: req.context });
      yield { type: "provider", name: "Claude", id: "anthropic" };
      yield { type: "text", text: modelText };
      req.onUsage?.({ provider: "anthropic", model: "claude-opus-5-5", input_tokens: 1000, output_tokens: 100 });
    },
  },
});
mock.module("next/server", { namedExports: { after: () => {}, NextResponse: { json: (body: unknown, init?: ResponseInit) => Response.json(body, init) } } });

const lista = await import(src("app/api/investimentos/lista/route.ts"));
const item = await import(src("app/api/investimentos/lista/[id]/route.ts"));
const buscar = await import(src("app/api/investimentos/lista/buscar/route.ts"));
const sinais = await import(src("app/api/investimentos/sinais/route.ts"));
const sugestoes = await import(src("app/api/investimentos/sugestoes/route.ts"));
const fundosR = await import(src("app/api/investimentos/fundos/route.ts"));
const fundoItem = await import(src("app/api/investimentos/fundos/[id]/route.ts"));
const fundosBuscar = await import(src("app/api/investimentos/fundos/buscar/route.ts"));
const cronFundos = await import(src("app/api/cron/fundos/route.ts"));
const cvm = await import(src("lib/investimentos/fundos/cvm.ts"));
const notaR = await import(src("app/api/investimentos/nota/route.ts"));
const cronNota = await import(src("app/api/cron/invest-nota/route.ts"));
const { spNow } = await import(src("lib/briefing.ts"));
const { POST: chatPOST } = await import(src("app/api/chat/route.ts"));

const realFetch = globalThis.fetch;
const D0 = 1_700_000_000;
function chart(symbol: string) {
  const timestamp: number[] = [], close: number[] = [];
  let p = 20;
  for (let i = 0; i < 480; i++) { p *= 1.001 + 0.01 * Math.sin(i); timestamp.push(D0 + i * 86_400); close.push(p); }
  const brl = symbol.endsWith(".SA") || symbol === "^BVSP";
  return { chart: { result: [{ meta: { symbol, currency: brl ? "BRL" : "USD", instrumentType: "EQUITY", longName: `Empresa ${symbol}`, regularMarketPrice: p, regularMarketTime: timestamp.at(-1) }, timestamp, indicators: { quote: [{ close }], adjclose: [{ adjclose: close }] } }] } };
}
const EXISTEM = new Set(["ABEV3.SA", "PETR4.SA", "NVDA", "LREN3.SA", "^BVSP", "SPY", "WEGE3.SA"]);

const L = (user: string, ticker: string, nome: string, n: number) => ({ id: `00000000-0000-4000-8000-0000000000${String(n).padStart(2, "0")}`, user_id: user, ticker, nome, mercado: /\d$/.test(ticker) ? "B3" : "EUA", created_at: "2026-11-30T00:00:00Z" });

beforeEach(() => {
  sessionUser = A; writes = []; tablesRead = []; semTabela = false; semTabelaFundos = false; semTabelaNotas = false; providerCalls = []; modelText = "Ok."; pedidos = [];
  generic = {
    profiles: [{ id: A, display_name: "Ana Teste", settings: { blocked: ["acme"] } }, { id: B, display_name: "Beto", settings: {} }],
    invest_lista: [L(A, "LREN3", "Lojas Renner", 1), L(B, "WEGE3", "WEG", 2)],
    invest_fundos: [],
    invest_notas: [],
  };
  delete process.env.INVESTIMENTOS_FUNDOS_ENABLED;
  delete process.env.INVESTIMENTOS_NOTA_ENABLED;
  delete process.env.INVESTIMENTOS_LISTA_ENABLED; delete process.env.INVESTIMENTOS_SINAIS_ENABLED; delete process.env.BRAPI_TOKEN;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    pedidos.push(url.toString());
    assert.equal(url.hostname, "query1.finance.yahoo.com", "só o provedor público");
    if (url.pathname.endsWith("/search")) return Response.json({ quotes: [{ symbol: "ABEV3.SA", shortname: "AMBEV S/A ON", quoteType: "EQUITY", exchange: "SAO" }] });
    const s = decodeURIComponent(url.pathname.split("/").at(-1)!);
    return EXISTEM.has(s) ? Response.json(chart(s)) : new Response("{}", { status: 404 });
  }) as typeof fetch;
});
afterEach(() => { globalThis.fetch = realFetch; delete process.env.INVESTIMENTOS_LISTA_ENABLED; });

const req = (path: string, init?: RequestInit) => new Request(`http://localhost${path}`, init);
const post = (body: unknown) => lista.POST(req("/api/investimentos/lista", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const del = (id: string) => item.DELETE(req(`/api/investimentos/lista/${id}`, { method: "DELETE" }), { params: Promise.resolve({ id }) });
const semDadosDaPessoa = () => pedidos.every((u) => !/1111|2222|teste@|Ana/i.test(u));

test("rotas: interruptor 404 antes de tudo, sessão 401, zod 400", async () => {
  process.env.INVESTIMENTOS_LISTA_ENABLED = "0";
  for (const r of [await lista.GET(req("/api/investimentos/lista")), await post({ ticker: "NVDA" }), await del("00000000-0000-4000-8000-000000000001"), await buscar.GET(req("/api/investimentos/lista/buscar?q=ambev"))]) assert.equal(r.status, 404);
  delete process.env.INVESTIMENTOS_LISTA_ENABLED;
  sessionUser = null;
  assert.equal((await lista.GET(req("/api/investimentos/lista"))).status, 401);
  assert.equal((await post({ ticker: "NVDA" })).status, 401);
  sessionUser = A;
  for (const body of [{ ticker: "^BVSP" }, { ticker: "NVDA", extra: 1 }, { ticker: 5 }, null]) assert.equal((await post(body)).status, 400, JSON.stringify(body));
  assert.equal((await del("../x")).status, 400);
  assert.equal((await buscar.GET(req("/api/investimentos/lista/buscar?q=x"))).status, 400);
  assert.equal((await lista.GET(req("/api/investimentos/lista?x=1"))).status, 400);
  assert.deepEqual(writes.filter((w) => w.table === "invest_lista"), []);
  assert.equal(pedidos.length, 0);
});

test("GET: só a lista da sessão; sem a tabela, 503 indisponivel", async () => {
  const j = await (await lista.GET(req("/api/investimentos/lista"))).json();
  assert.deepEqual(j.itens.map((i: Row) => i.ticker), ["LREN3"]);
  assert.equal(j.max, 30);
  semTabela = true;
  const r = await lista.GET(req("/api/investimentos/lista"));
  assert.equal(r.status, 503);
  assert.deepEqual(await r.json(), { error: "indisponivel" });
});

test("POST: confere no provedor, grava com o dono da sessão, recusa repetido, inexistente e acima do limite", async () => {
  const r = await post({ ticker: "abev3.sa" });
  assert.equal(r.status, 201);
  const j = await r.json();
  assert.equal(j.item.ticker, "ABEV3");
  assert.equal(j.item.nome, "Empresa ABEV3.SA");
  assert.equal(j.item.user_id, A);
  assert.ok(pedidos.some((u) => u.includes("ABEV3.SA")) && semDadosDaPessoa());
  assert.equal((await post({ ticker: "LREN3" })).status, 409);
  assert.equal((await post({ ticker: "ZZZZ" })).status, 422);
  generic.invest_lista = Array.from({ length: 30 }, (_, i) => L(A, `AAA${String.fromCharCode(65 + i % 26)}${i < 26 ? "" : "B"}`.slice(0, 5), "x", i + 10));
  const cheia = await post({ ticker: "NVDA" });
  assert.equal(cheia.status, 409);
  assert.match((await cheia.json()).message, /30/);
});

test("DELETE: só o item da sessão; o de outra pessoa dá 404 e continua lá", async () => {
  assert.equal((await del("00000000-0000-4000-8000-000000000002")).status, 404);
  assert.ok(generic.invest_lista.some((r) => r.ticker === "WEGE3"));
  const r = await del("00000000-0000-4000-8000-000000000001");
  assert.equal(r.status, 200);
  assert.equal((await r.json()).item.ticker, "LREN3");
  assert.ok(!generic.invest_lista.some((r) => r.ticker === "LREN3"));
});

test("buscar: universo sem rede e nome pelo Yahoo, sem dado da pessoa", async () => {
  const n = await (await buscar.GET(req("/api/investimentos/lista/buscar?q=Nvidia"))).json();
  assert.equal(n.itens[0].ticker, "NVDA");
  const a = await (await buscar.GET(req("/api/investimentos/lista/buscar?q=ambev"))).json();
  assert.deepEqual(a.itens.map((x: Row) => x.ticker), ["ABEV3"]);
  assert.ok(semDadosDaPessoa());
});

test("sinais da lista (grupo=lista e papel fora do universo que está na lista)", async () => {
  generic.invest_lista.push(L(A, "ABEV3", "Ambev", 3));
  const j = await (await sinais.GET(req("/api/investimentos/sinais?grupo=lista"))).json();
  assert.equal(j.grupo, "lista");
  assert.deepEqual(j.itens.map((x: Row) => x.ticker).sort(), ["ABEV3", "LREN3"]);
  assert.equal((await (await sinais.GET(req("/api/investimentos/sinais?ticker=abev3"))).json()).itens[0].ticker, "ABEV3");
  assert.equal((await sinais.GET(req("/api/investimentos/sinais?ticker=WEGE3"))).status, 200, "WEGE3 está no universo");
  generic.invest_lista.push(L(B, "ITSA3", "x", 4));
  assert.equal((await sinais.GET(req("/api/investimentos/sinais?ticker=ITSA3"))).status, 400, "papel só da lista de outra pessoa");
  semTabela = true;
  assert.equal((await sinais.GET(req("/api/investimentos/sinais?grupo=lista"))).status, 503);
  process.env.INVESTIMENTOS_LISTA_ENABLED = "0";
  assert.equal((await sinais.GET(req("/api/investimentos/sinais?grupo=lista"))).status, 404);
});

// ---- Conversa -----------------------------------------------------------------------------------------------------------
type Ev = { t: string; kind?: string; text?: string; items?: Row[] };
async function chat(message: string): Promise<Ev[]> {
  const res: Response = await chatPOST(new Request("http://localhost/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message }) }));
  assert.equal(res.status, 200);
  return (await res.text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Ev);
}
const META_TXT = (acoes: unknown[]) => `Preparei, é só confirmar.\n<<<META>>>\n${JSON.stringify({ memorias: [], acoes })}`;
const ctx = () => providerCalls[0]?.context ?? "";

test("conversa: 'o que tem na minha lista?' leva só a lista da sessão ao contexto; lista de compras não", async () => {
  await chat("o que tem na minha lista?");
  assert.match(ctx(), /Minha lista de ações \(Investimentos\), 1 de 30: LREN3 \(Lojas Renner, B3\)/);
  assert.ok(!ctx().includes("WEGE3"), "nada da lista de B");
  providerCalls = [];
  await chat("o que tem na minha lista de compras?");
  assert.ok(!ctx().includes("Minha lista de ações"));
  assert.deepEqual(writes.filter((w) => w.table === "invest_lista"), []);
});

test("conversa: incluir e tirar viram cartões só com itens da sessão; nada é gravado antes da confirmação", async () => {
  generic.invest_lista.push(L(A, "ACME3", "Acme Participações", 5));
  modelText = META_TXT([
    { tipo: "invest_lista_adicionar", busca: "a Nvidia" },
    { tipo: "invest_lista_adicionar", busca: "Ambev" },
    { tipo: "invest_lista_remover", busca: "Renner" },
    { tipo: "invest_lista_remover", busca: "WEG" },
    { tipo: "invest_lista_remover", busca: "Acme" },
  ]);
  const ev = await chat("acompanha a Nvidia e a Ambev e tira a Renner da lista");
  assert.deepEqual(ev.find((e) => e.t === "acoes")?.items, [
    { kind: "invest_lista_adicionar", ticker: "NVDA", nome: "Nvidia", mercado: "EUA" },
    { kind: "invest_lista_adicionar", ticker: "ABEV3", nome: "Empresa ABEV3.SA", mercado: "B3" },
    { kind: "invest_lista_remover", id: "00000000-0000-4000-8000-000000000001", ticker: "LREN3", nome: "Lojas Renner", mercado: "B3" },
  ]);
  assert.ok(ev.some((e) => e.t === "notice" && /WEG/.test(e.text ?? "")), "WEG é de outra pessoa: não acha");
  assert.ok(!ctx().includes("ACME3") && !ctx().toLowerCase().includes("acme"), "termo bloqueado fica fora do contexto");
  assert.ok(!ctx().includes("Sinais de investimentos"), "pedido de mudança não leva o bloco de sinais");
  assert.deepEqual(writes.filter((w) => w.table === "invest_lista"), [], "o chat só propõe");
  assert.ok(semDadosDaPessoa());
});

test("conversa: interruptor desligado = sem cartão, sem bloco e sem ler a tabela", async () => {
  process.env.INVESTIMENTOS_LISTA_ENABLED = "0";
  modelText = META_TXT([{ tipo: "invest_lista_adicionar", busca: "PETR4" }]);
  const ev = await chat("adiciona PETR4 na minha lista");
  assert.equal(ev.find((e) => e.t === "acoes"), undefined);
  assert.ok(!tablesRead.includes("invest_lista"));
  assert.ok(!ctx().includes("Minha lista de ações"));
  assert.deepEqual(writes.filter((w) => w.table === "invest_lista"), []);
});

// ---- Sugestões de hoje -------------------------------------------------------------------------------------------------
test("sugestões: interruptor 404, sessão 401, parâmetro 400; lista da sessão ou, vazia, os Acompanhados", async () => {
  process.env.INVESTIMENTOS_SINAIS_ENABLED = "0";
  assert.equal((await sugestoes.GET(req("/api/investimentos/sugestoes"))).status, 404);
  delete process.env.INVESTIMENTOS_SINAIS_ENABLED;
  sessionUser = null;
  assert.equal((await sugestoes.GET(req("/api/investimentos/sugestoes"))).status, 401);
  sessionUser = A;
  assert.equal((await sugestoes.GET(req("/api/investimentos/sugestoes?x=1"))).status, 400);
  const r = await sugestoes.GET(req("/api/investimentos/sugestoes"));
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.base, "lista");
  assert.deepEqual(j.itens.map((i: Row) => i.id), ["LREN3"], "só a lista da sessão, nada de WEGE3");
  assert.ok(["compra", "manter", "venda", "sem_dados"].includes(j.itens[0].acao));
  assert.match(j.aviso, /não compra, não vende e não move dinheiro/);
  assert.deepEqual(writes, [], "só leitura");
  generic.invest_lista = generic.invest_lista.filter((x) => x.user_id !== A);
  const v = await (await sugestoes.GET(req("/api/investimentos/sugestoes"))).json();
  assert.equal(v.base, "acompanhados");
  semTabela = true;
  const t = await (await sugestoes.GET(req("/api/investimentos/sugestoes"))).json();
  assert.equal(t.base, "acompanhados", "sem a tabela: Acompanhados, sem erro");
  assert.ok(semDadosDaPessoa());
});

test("conversa: 'sugestões de hoje' leva o bloco com a lista da sessão, sem papel com termo bloqueado nem bloco de sinais", async () => {
  generic.invest_lista.push(L(A, "ACME3", "Acme Participações", 5));
  await chat("quais as sugestões de hoje para minhas ações?");
  assert.match(ctx(), /Sugestões de investimentos de hoje \(lista de ações da pessoa/);
  assert.match(ctx(), /sem dados atuais verificados \(LREN3\)/, "dado sintético é antigo: não vira sugestão");
  assert.match(ctx(), /não compra, não vende, não envia ordem/);
  assert.ok(!ctx().toLowerCase().includes("acme"), "termo bloqueado fora");
  assert.ok(!ctx().includes("WEGE3"));
  assert.ok(!ctx().includes("Sinais de investimentos ("), "não repete o bloco de sinais");
  assert.ok(semDadosDaPessoa());
});

test("voz no Financeiro: 'exclui a Renner das minhas ações' vira cartão de tirar da lista", async () => {
  modelText = META_TXT([{ tipo: "invest_lista_remover", busca: "Renner" }]);
  const res: Response = await chatPOST(new Request("http://localhost/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "exclui a Renner das minhas ações", context: { module: "financeiro", view: "financeiro" } }) }));
  assert.equal(res.status, 200);
  const ev = (await res.text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Ev);
  assert.deepEqual(ev.find((e) => e.t === "acoes")?.items, [{ kind: "invest_lista_remover", id: "00000000-0000-4000-8000-000000000001", ticker: "LREN3", nome: "Lojas Renner", mercado: "B3" }]);
  assert.ok(!ctx().includes("Sinais de investimentos"), "pedido de mudança não leva sinais");
  assert.deepEqual(writes.filter((w) => w.table === "invest_lista"), []);
});

// ---- Meus fundos (CVM) -------------------------------------------------------------------------------------------------
import { deflateRawSync } from "node:zlib";
function zipDe(nome: string, txt: string): Uint8Array {
  const dados = Buffer.from(txt, "latin1"), comp = deflateRawSync(dados), n = Buffer.from(nome);
  const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(dados.length, 22); l.writeUInt16LE(n.length, 26);
  const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(dados.length, 24); c.writeUInt16LE(n.length, 28);
  const cd = Buffer.concat([c, n]);
  const fim = Buffer.alloc(22); fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(1, 8); fim.writeUInt16LE(1, 10); fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(30 + n.length + comp.length, 16);
  return new Uint8Array(Buffer.concat([l, n, comp, cd, fim]));
}
const CADASTRO = "ID_Registro_Fundo;ID_Registro_Classe;CNPJ_Classe;Codigo_CVM;Data_Registro;Data_Constituicao;Data_Inicio;Tipo_Classe;Denominacao_Social;Situacao;Data_Inicio_Situacao;Classificacao;Indicador_Desempenho;Classe_Cotas;Classificacao_Anbima;Tributacao_Longo_Prazo;Entidade_Investimento;Permitido_Aplicacao_CemPorCento_Exterior;Classe_ESG;Forma_Condominio;Exclusivo;Publico_Alvo;Patrimonio_Liquido\n"
  + "1;1;11222333000181;1;;;;Classes de Cotas de Fundos FIF;ITAÚ PRIVILÈGE REFERENCIADO DI FIF;Em Funcionamento Normal;;Renda Fixa;;;;;;;;Aberto;N;;5000\n"
  + "1;2;45997418000153;1;;;;Classes de Cotas de Fundos FIF;ACME AÇÕES FIF;Em Funcionamento Normal;;Ações;;;;;;;;Aberto;N;;9000\n";
let cvmPedidos: string[] = [];
function comCvm() {
  cvm.limparCacheCatalogo();
  cvmPedidos = [];
  const anterior = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = new URL(String(input));
    if (url.hostname === "dados.cvm.gov.br") { cvmPedidos.push(url.toString()); return new Response(Buffer.from(zipDe("registro_classe.csv", CADASTRO))); }
    if (url.hostname === "api.bcb.gov.br") { cvmPedidos.push(url.toString()); return Response.json(Array.from({ length: 30 }, (_, i) => ({ data: `${String((i % 28) + 1).padStart(2, "0")}/11/2026`, valor: "0.05" }))); }
    return anterior(input, init);
  }) as typeof fetch;
}
const postFundo = (body: unknown) => fundosR.POST(req("/api/investimentos/fundos", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
const F = (user: string, cnpj: string, nome: string, n: number, extra: Row = {}) => ({ id: `00000000-0000-4000-8000-0000000001${String(n).padStart(2, "0")}`, user_id: user, cnpj, nome, classe: "renda_fixa", cotas: [], cotas_ate: null, atualizado_em: null, created_at: "2026-12-03T00:00:00Z", ...extra });

test("fundos: interruptor 404, sessão 401, zod e CNPJ 400, tabela ausente 503", async () => {
  comCvm();
  process.env.INVESTIMENTOS_FUNDOS_ENABLED = "0";
  for (const r of [await fundosR.GET(req("/api/investimentos/fundos")), await postFundo({ cnpj: "11222333000181" }), await fundosBuscar.GET(req("/api/investimentos/fundos/buscar?q=itau"))]) assert.equal(r.status, 404);
  delete process.env.INVESTIMENTOS_FUNDOS_ENABLED;
  sessionUser = null;
  assert.equal((await fundosR.GET(req("/api/investimentos/fundos"))).status, 401);
  sessionUser = A;
  for (const body of [{ cnpj: "11222333000182" }, { cnpj: "11222333000181", nome: "x" }, { cnpj: 1 }, null]) assert.equal((await postFundo(body)).status, 400, JSON.stringify(body));
  assert.equal((await fundosBuscar.GET(req("/api/investimentos/fundos/buscar?q=a"))).status, 400);
  semTabelaFundos = true;
  const r = await fundosR.GET(req("/api/investimentos/fundos"));
  assert.equal(r.status, 503);
  assert.equal((await r.json()).error, "indisponivel");
  assert.deepEqual(cvmPedidos, [], "nada vai à CVM sem precisar");
});

test("fundos: busca no cadastro, inclui com nome e classe da CVM (nunca do pedido), repetido 409, tira só o da sessão", async () => {
  comCvm();
  generic.invest_fundos = [F(B, "45997418000153", "ACME AÇÕES FIF", 9)];
  const b = await (await fundosBuscar.GET(req("/api/investimentos/fundos/buscar?q=itau%20di"))).json();
  assert.deepEqual(b.itens.map((f: Row) => f.cnpj), ["11222333000181"]);
  const r = await postFundo({ cnpj: "11.222.333/0001-81" });
  assert.equal(r.status, 201);
  const ins = writes.find((w) => w.table === "invest_fundos" && w.op === "insert")!.rows[0] as Row;
  assert.deepEqual(ins, { user_id: A, cnpj: "11222333000181", nome: "ITAÚ PRIVILÈGE REFERENCIADO DI FIF", classe: "renda_fixa" }, "sem cotas vindas do pedido");
  assert.equal((await postFundo({ cnpj: "11222333000181" })).status, 409);
  assert.equal((await postFundo({ cnpj: "34567890000117" })).status, 400, "dígito inválido");
  const fora = await postFundo({ cnpj: "11444777000161" });
  assert.equal(fora.status, 422, "CNPJ válido fora do cadastro");
  const delB = await fundoItem.DELETE(req("/x", { method: "DELETE" }), { params: Promise.resolve({ id: "00000000-0000-4000-8000-000000000109" }) });
  assert.equal(delB.status, 404, "fundo de outra pessoa");
  assert.ok(cvmPedidos.every((u) => !/1111|2222|teste@|Ana/i.test(u)), "nenhum dado da pessoa vai à CVM");
});

test("fundos: GET traz a sugestão; histórico em carga = sem sugestão; sugestões de hoje juntam fundos", async () => {
  comCvm();
  generic.invest_fundos = [F(A, "11222333000181", "ITAÚ PRIVILÈGE REFERENCIADO DI FIF", 1), F(B, "45997418000153", "ACME AÇÕES FIF", 9)];
  const j = await (await fundosR.GET(req("/api/investimentos/fundos"))).json();
  assert.equal(j.fundos.length, 1);
  assert.equal(j.itens[0].acao, "sem_dados");
  assert.match(j.itens[0].motivos[0], /Histórico em carga/);
  assert.match(j.aviso, /não compra, não vende e não move dinheiro/);
  const s = await (await sugestoes.GET(req("/api/investimentos/sugestoes"))).json();
  assert.equal(s.fundos, 1);
  assert.ok(s.itens.some((i: Row) => i.tipo === "fundo" && i.id === "11222333000181"));
  assert.ok(!JSON.stringify(s).includes("45997418000153"), "fundo de B fora");
});

test("conversa: 'acompanha o fundo Itaú DI' vira cartão; 'meus fundos' leva a lista sem termo bloqueado; nada gravado", async () => {
  comCvm();
  generic.invest_fundos = [F(A, "45997418000153", "ACME AÇÕES FIF", 2), F(A, "34567890000117", "VERDE FIF", 3)];
  modelText = META_TXT([{ tipo: "invest_fundo_adicionar", busca: "Itaú DI" }, { tipo: "invest_fundo_remover", busca: "Verde" }]);
  const ev = await chat("acompanha o fundo Itaú DI e tira o fundo Verde");
  assert.deepEqual(ev.find((e) => e.t === "acoes")?.items, [
    { kind: "invest_fundo_adicionar", cnpj: "11222333000181", nome: "ITAÚ PRIVILÈGE REFERENCIADO DI FIF" },
    { kind: "invest_fundo_remover", id: "00000000-0000-4000-8000-000000000103", cnpj: "34567890000117", nome: "VERDE FIF" },
  ]);
  assert.match(ctx(), /Meus fundos \(Investimentos\)/);
  assert.ok(!ctx().toLowerCase().includes("acme"), "termo bloqueado fora do contexto");
  assert.deepEqual(writes.filter((w) => w.table === "invest_fundos"), [], "o chat só propõe");
  process.env.INVESTIMENTOS_FUNDOS_ENABLED = "0";
  providerCalls = [];
  const off = await chat("acompanha o fundo Itaú DI");
  assert.equal(off.find((e) => e.t === "acoes"), undefined);
  assert.ok(!ctx().includes("Meus fundos"));
});

test("agendador dos fundos: só com o CRON_SECRET", async () => {
  delete process.env.CRON_SECRET;
  assert.equal((await cronFundos.GET(req("/api/cron/fundos"))).status, 401);
  process.env.CRON_SECRET = "segredo-de-teste";
  assert.equal((await cronFundos.GET(req("/api/cron/fundos", { headers: { authorization: "Bearer errado-de-teste" } }))).status, 401);
  process.env.INVESTIMENTOS_FUNDOS_ENABLED = "0";
  const r = await cronFundos.GET(req("/api/cron/fundos", { headers: { authorization: "Bearer segredo-de-teste" } }));
  assert.deepEqual(await r.json(), { ok: true, desligado: true });
  delete process.env.CRON_SECRET;
});

// ---- Nota diária por IA ---------------------------------------------------------------------------------------------
const NOTA = (user: string, dia: string, texto: string) => ({ id: `nota-${user}-${dia}`, user_id: user, dia, texto, analistas: [{ id: "tecnico", nome: "Técnico", texto: "Leitura sintética." }], created_at: `${dia}T09:10:00Z` });

test("nota: interruptor 404, sessão 401, parâmetro 400, tabela ausente 503, só a nota da sessão", async () => {
  process.env.INVESTIMENTOS_NOTA_ENABLED = "0";
  assert.equal((await notaR.GET(req("/api/investimentos/nota"))).status, 404);
  delete process.env.INVESTIMENTOS_NOTA_ENABLED;
  process.env.INVESTIMENTOS_SINAIS_ENABLED = "0";
  assert.equal((await notaR.GET(req("/api/investimentos/nota"))).status, 404, "sem sinais, sem nota");
  delete process.env.INVESTIMENTOS_SINAIS_ENABLED;
  sessionUser = null;
  assert.equal((await notaR.GET(req("/api/investimentos/nota"))).status, 401);
  sessionUser = A;
  assert.equal((await notaR.GET(req("/api/investimentos/nota?x=1"))).status, 400);
  semTabelaNotas = true;
  assert.equal((await notaR.GET(req("/api/investimentos/nota"))).status, 503);
  semTabelaNotas = false;
  const vazio = await (await notaR.GET(req("/api/investimentos/nota"))).json();
  assert.equal(vazio.nota, null);
  const hoje = spNow().day;
  generic.invest_notas = [NOTA(A, hoje, "Nota sintética de A."), NOTA(B, hoje, "Nota sintética de B.")];
  const j = await (await notaR.GET(req("/api/investimentos/nota"))).json();
  assert.equal(j.nota.texto, "Nota sintética de A.");
  assert.equal(j.nota.analistas[0].nome, "Técnico");
  assert.match(j.aviso, /Não é recomendação/);
  assert.ok(!JSON.stringify(j).includes("de B"));
});

test("conversa: 'Começar o dia' leva a nota de hoje; nota de outro dia ou de outra pessoa não entra; desligada não entra", async () => {
  const hoje = spNow().day;
  generic.invest_notas = [NOTA(B, hoje, "Nota sintética de B.")];
  await chat("Começar o dia");
  assert.ok(!ctx().includes("Nota de investimentos de hoje"), "sem nota da pessoa");
  generic.invest_notas = [NOTA(A, "2026-01-02", "Nota velha.")];
  providerCalls = [];
  await chat("Começar o dia");
  assert.ok(!ctx().includes("Nota velha"));
  generic.invest_notas = [NOTA(A, hoje, "VALE3 virou compra; o cético pede calma.")];
  providerCalls = [];
  await chat("Começar o dia");
  assert.match(ctx(), /Nota de investimentos de hoje .*VALE3 virou compra; o cético pede calma\./);
  assert.match(ctx(), /não é recomendação/);
  assert.deepEqual(writes.filter((w) => w.table === "invest_notas"), [], "a conversa só lê");
  process.env.INVESTIMENTOS_NOTA_ENABLED = "0";
  providerCalls = [];
  await chat("Começar o dia");
  assert.ok(!ctx().includes("Nota de investimentos"));
});

test("agendador da nota: só com o CRON_SECRET; desligado não gasta", async () => {
  delete process.env.CRON_SECRET;
  assert.equal((await cronNota.GET(req("/api/cron/invest-nota"))).status, 401);
  process.env.CRON_SECRET = "segredo-de-teste";
  assert.equal((await cronNota.GET(req("/api/cron/invest-nota", { headers: { authorization: "Bearer outro-de-teste" } }))).status, 401);
  process.env.INVESTIMENTOS_NOTA_ENABLED = "0";
  const r = await cronNota.GET(req("/api/cron/invest-nota", { headers: { authorization: "Bearer segredo-de-teste" } }));
  assert.deepEqual(await r.json(), { ok: true, desligado: true });
  delete process.env.CRON_SECRET;
});

test("nota desligada em Ajustes: a rota devolve vazio e a conversa não leva a nota", async () => {
  const hoje = spNow().day;
  generic.invest_notas = [NOTA(A, hoje, "Nota sintética de A.")];
  generic.profiles = [...(generic.profiles ?? []).filter((p) => p.id !== A), { id: A, display_name: "Ana Teste", settings: { investNota: { enabled: false } } }];
  const j = await (await notaR.GET(req("/api/investimentos/nota"))).json();
  assert.equal(j.nota, null);
  providerCalls = [];
  await chat("Começar o dia");
  assert.ok(!ctx().includes("Nota de investimentos"));
});
