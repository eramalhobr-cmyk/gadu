// Dieta: rotas /api/dieta/* e /api/chat com Supabase simulado (RLS imitada) e IA simulada. Só dados sintéticos.
// Garante: interruptores (404), sessão (401), zod (400), sem perfil (409), só itens da própria sessão (outro = 404),
// foto que não é JPEG recusada antes da IA, relatório em PDF, e na conversa: bloco só com dados da sessão,
// termos bloqueados fora do contexto e nada gravado antes da confirmação.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

type Row = Record<string, unknown>;
const src = (p: string) => new URL(`../src/${p}`, import.meta.url).href;
const A = "11111111-1111-4111-8111-111111111111";
const B = "22222222-2222-4222-8222-222222222222";
const ID = (n: number) => `00000000-0000-4000-8000-${String(n).padStart(12, "0")}`;

let sessionUser: string | null = A;
let generic: Record<string, Row[]> = {};
let writes: { table: string; op: string }[] = [];
let tablesRead: string[] = [];
let providerCalls: { context?: string }[] = [];
let modelText = "Ok.";
let budgetCalls: string[] = [];

/** Consulta encadeável que imita a RLS: só linhas do usuário da sessão, filtradas pelos .eq. */
function query(table: string) {
  const eqs: [string, unknown][] = [];
  let mode: "rows" | "one" = "rows";
  let op: "select" | "insert" | "update" | "delete" = "select";
  let novo: Row | null = null;
  const own = () => (generic[table] ?? []).filter((r) => (r.user_id ?? r.id) === sessionUser);
  const result = () => {
    if (table === "conversations") return { data: { id: 1 }, error: null };
    if (op === "insert") {
      if (novo!.user_id !== sessionUser) return { data: null, error: { code: "42501" } };
      const row = { id: ID((generic[table] ?? []).length + 100), ...novo };
      (generic[table] ??= []).push(row);
      return { data: row, error: null };
    }
    const rs = own().filter((r) => eqs.every(([c, v]) => r[c] === v));
    if (op === "delete") generic[table] = (generic[table] ?? []).filter((r) => !rs.includes(r));
    if (op === "update") rs.forEach((r) => Object.assign(r, novo));
    const copia = rs.map((r) => ({ ...r })); // o Supabase devolve cópias
    return { data: mode === "one" ? copia[0] ?? null : copia, error: null };
  };
  const p: object = new Proxy(function () {}, {
    get: (_t, key) => {
      if (key === "then") return (res: (v: unknown) => unknown, rej: (e: unknown) => unknown) => Promise.resolve(result()).then(res, rej);
      if (key === "eq") return (c: string, v: unknown) => { eqs.push([c, v]); return p; };
      if (key === "insert") return (row: Row) => { writes.push({ table, op: "insert" }); op = "insert"; novo = row; return p; };
      if (key === "update") return (row: Row) => { writes.push({ table, op: "update" }); op = "update"; novo = row; return p; };
      if (key === "delete") return () => { writes.push({ table, op: "delete" }); op = "delete"; return p; };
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
  storage: { from: () => ({ createSignedUrls: async () => ({ data: [], error: null }), upload: async () => ({ error: null }), remove: async () => ({ error: null }) }) },
};

mock.module(src("lib/supabase/server.ts"), { namedExports: { supabaseServer: async () => sessionDb } });
mock.module(src("lib/supabase/admin.ts"), {
  namedExports: {
    supabaseAdmin: () => ({
      rpc: (name: string) => { budgetCalls.push(name); return Promise.resolve({ data: { allowed: true, reservation_id: ID(9), amount: 0.01, spent: 0, reserved: 0, limit: 20, ok: true }, error: null }); },
      from: () => { throw new Error("a Dieta nunca é lida com a chave secreta"); },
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

const geral = await import(src("app/api/dieta/route.ts"));
const perfilR = await import(src("app/api/dieta/perfil/route.ts"));
const tipoR = await import(src("app/api/dieta/[tipo]/route.ts"));
const itemR = await import(src("app/api/dieta/[tipo]/[id]/route.ts"));
const fotoR = await import(src("app/api/dieta/foto-refeicao/route.ts"));
const relR = await import(src("app/api/dieta/relatorio/route.ts"));
const { POST: chatPOST } = await import(src("app/api/chat/route.ts"));

const perfil = (user: string, extra: Row = {}) => ({
  user_id: user, remedio: "tirzepatida", nome_comercial: null, manipulado: false, via: "injecao", frequencia: "semanal", dose_mg: "5", dia_semana: 4,
  hora_lembrete: "09:00:00", lembrete_ativo: true, inicio: "2026-09-01", altura_cm: "175", peso_inicial_kg: "100", peso_meta_kg: "80",
  proteina_g_kg: "1.2", agua_ml_meta: 2000, fibra_g_meta: 25, calorias_meta: null, medico: null, ...extra,
});

beforeEach(() => {
  sessionUser = A; writes = []; tablesRead = []; providerCalls = []; modelText = "Ok."; budgetCalls = [];
  delete process.env.DIETA_ENABLED; delete process.env.DIETA_FOTO_IA_ENABLED;
  generic = {
    profiles: [{ id: A, display_name: "Ana Teste", settings: { blocked: ["acme"] } }, { id: B, display_name: "Beto", settings: {} }],
    dieta_perfil: [perfil(A), perfil(B, { dose_mg: "12.5" })],
    dieta_doses: [
      { id: ID(1), user_id: A, aplicada_em: "2026-11-26T12:00:00-03:00", dose_mg: "5", local: "coxa_esq", observacao: null },
      { id: ID(2), user_id: B, aplicada_em: "2026-11-27T12:00:00-03:00", dose_mg: "12.5", local: "braco_dir", observacao: "dose de Beto" },
    ],
    dieta_refeicoes: [
      { id: ID(3), user_id: A, comido_em: new Date().toISOString(), refeicao: "almoco", descricao: "almoço na Acme", calorias: 600, proteina_g: "40", carbo_g: null, gordura_g: null, fibra_g: null, origem: "texto", favorito: false },
    ],
    dieta_medidas: [], dieta_estoque: [], dieta_fotos: [], dieta_agua: [], dieta_sintomas: [], dieta_atividades: [],
  };
});

const req = (path: string, init?: RequestInit) => new Request(`http://localhost${path}`, init);
const json = (method: string, body: unknown) => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
const ctxTipo = (tipo: string) => ({ params: Promise.resolve({ tipo }) });
const ctxItem = (tipo: string, id: string) => ({ params: Promise.resolve({ tipo, id }) });
const jpeg = () => { const f = new FormData(); f.append("foto", new Blob([new Uint8Array([0xff, 0xd8, 0xff, 0xe0, 1, 2, 3])], { type: "image/jpeg" }), "p.jpg"); return f; };

test("interruptor desligado: 404 em todas as rotas antes de olhar a sessão", async () => {
  process.env.DIETA_ENABLED = "0";
  sessionUser = null;
  const rs = [
    await geral.GET(req("/api/dieta")),
    await perfilR.PUT(req("/api/dieta/perfil", json("PUT", { remedio: "tirzepatida" }))),
    await tipoR.POST(req("/api/dieta/agua", json("POST", { ml: 250 })), ctxTipo("agua")),
    await itemR.DELETE(req("/x"), ctxItem("agua", ID(1))),
    await fotoR.POST(req("/api/dieta/foto-refeicao", { method: "POST", body: jpeg() })),
    await relR.GET(req("/api/dieta/relatorio")),
  ];
  for (const r of rs) assert.equal(r.status, 404);
  assert.deepEqual(writes, []);
});

test("sessão 401, zod 400 e sem perfil 409", async () => {
  sessionUser = null;
  assert.equal((await geral.GET(req("/api/dieta"))).status, 401);
  assert.equal((await tipoR.POST(req("/x", json("POST", { ml: 250 })), ctxTipo("agua"))).status, 401);
  sessionUser = A;
  assert.equal((await geral.GET(req("/api/dieta?x=1"))).status, 400);
  for (const body of [{ ml: 5 }, { ml: 250, user_id: B }, { ml: "muito" }, null]) assert.equal((await tipoR.POST(req("/x", json("POST", body)), ctxTipo("agua"))).status, 400, JSON.stringify(body));
  assert.equal((await tipoR.POST(req("/x", json("POST", { ml: 250 })), ctxTipo("perfil"))).status, 404);
  assert.equal((await itemR.DELETE(req("/x"), ctxItem("agua", "../x"))).status, 400);
  assert.equal((await perfilR.PUT(req("/x", json("PUT", { dose_mg: 999 })))).status, 400);
  assert.equal((await relR.GET(req("/api/dieta/relatorio?de=ontem"))).status, 400);
  generic.dieta_perfil = generic.dieta_perfil.filter((p) => p.user_id !== A);
  const sem = await tipoR.POST(req("/x", json("POST", { ml: 250 })), ctxTipo("agua"));
  assert.equal(sem.status, 409);
  assert.equal((await sem.json()).error, "sem_perfil");
  assert.equal((await perfilR.PUT(req("/x", json("PUT", { dose_mg: 5 })))).status, 400, "criar exige o remédio");
  assert.deepEqual(writes.filter((w) => w.table.startsWith("dieta_")), []);
});

test("GET: só os dados da sessão, com números convertidos", async () => {
  const j = await (await geral.GET(req("/api/dieta"))).json();
  assert.equal(j.resumo.perfil.dose_mg, 5);
  assert.equal(j.resumo.perfil.hora_lembrete, "09:00");
  assert.deepEqual(j.resumo.doses.map((d: Row) => d.id), [ID(1)]);
  assert.ok(!JSON.stringify(j).includes("Beto"));
  assert.equal(j.fotoIa, true);
});

test("POST grava com o dono da sessão; DELETE do item de outra pessoa dá 404 e o item continua", async () => {
  const r = await tipoR.POST(req("/x", json("POST", { ml: 300 })), ctxTipo("agua"));
  assert.equal(r.status, 201);
  assert.equal((await r.json()).item.user_id, A);
  assert.equal((await itemR.DELETE(req("/x"), ctxItem("doses", ID(2)))).status, 404);
  assert.ok(generic.dieta_doses.some((d) => d.id === ID(2)));
  const ok = await itemR.DELETE(req("/x"), ctxItem("doses", ID(1)));
  assert.equal(ok.status, 200);
  assert.equal((await ok.json()).item.dose_mg, 5);
  assert.equal((await itemR.PATCH(req("/x", json("PATCH", { favorito: true })), ctxItem("doses", ID(1)))).status, 404, "só refeições mudam");
});

test("PUT perfil: mescla e devolve o anterior (o Desfazer usa)", async () => {
  const j = await (await perfilR.PUT(req("/x", json("PUT", { dose_mg: 7.5 })))).json();
  assert.equal(j.perfil.dose_mg, 7.5);
  assert.equal(j.anterior.dose_mg, 5);
  assert.equal(j.criado, false);
  assert.equal(generic.dieta_perfil.find((p) => p.user_id === B)!.dose_mg, "12.5");
});

test("foto do prato: interruptor próprio e recusa o que não é JPEG antes de reservar orçamento", async () => {
  process.env.DIETA_FOTO_IA_ENABLED = "0";
  assert.equal((await fotoR.POST(req("/x", { method: "POST", body: jpeg() }))).status, 404);
  delete process.env.DIETA_FOTO_IA_ENABLED;
  const f = new FormData();
  f.append("foto", new Blob([new Uint8Array([0x89, 0x50, 0x4e, 0x47])], { type: "image/png" }), "p.png");
  assert.equal((await fotoR.POST(req("/x", { method: "POST", body: f }))).status, 400);
  assert.equal((await fotoR.POST(req("/x", { method: "POST", body: new FormData() }))).status, 400);
  assert.deepEqual(budgetCalls, []);
  assert.deepEqual(writes, []);
});

test("relatório: PDF só com dados da sessão", async () => {
  const r = await relR.GET(req("/api/dieta/relatorio"));
  assert.equal(r.status, 200);
  assert.equal(r.headers.get("content-type"), "application/pdf");
  const s = Buffer.from(await r.arrayBuffer()).toString("latin1");
  assert.ok(s.startsWith("%PDF-1.4"));
  assert.ok(!s.includes("12,5 mg") && !s.includes("Beto"));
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

test("conversa: pergunta da Dieta leva o bloco da sessão, sem termos bloqueados e sem dado de outra pessoa", async () => {
  await chat("quanto de proteína falta hoje?");
  assert.match(ctx(), /DIETA \(dados registrados/);
  assert.match(ctx(), /Última dose: 5 mg/);
  assert.ok(!ctx().includes("12,5") && !ctx().includes("Beto"), "nada de B");
  assert.ok(!ctx().toLowerCase().includes("acme"), "termo bloqueado fica fora");
  providerCalls = [];
  await chat("marca reunião amanhã às 10");
  assert.match(ctx(), /DIETA: a pessoa acompanha o tratamento/);
  assert.doesNotMatch(ctx(), /Última dose/);
});

test("conversa: dose, água e apagar viram cartões; nada é gravado antes da confirmação", async () => {
  modelText = META_TXT([{ tipo: "dieta_dose" }, { tipo: "dieta_agua", ml: 500 }, { tipo: "dieta_apagar", registro: "dose" }]);
  const ev = await chat("tomei a dose, bebi meio litro e apaga a dose");
  const items = ev.find((e) => e.t === "acoes")?.items ?? [];
  assert.equal(items.length, 3);
  const doseItem = items.find((i) => i.kind === "dieta_registro" && i.tipo === "doses")!;
  assert.equal((doseItem.dados as Row).dose_mg, 5, "dose do perfil da sessão");
  assert.equal((doseItem.dados as Row).local, "abdomen_esq", "rodízio: local ainda não usado primeiro");
  assert.equal(items.find((i) => i.kind === "dieta_apagar")!.id, ID(1), "só a dose da sessão");
  assert.deepEqual(writes.filter((w) => w.table.startsWith("dieta_")), [], "o chat só propõe");
});

test("conversa: interruptor desligado = sem cartão, sem bloco e sem ler as tabelas", async () => {
  process.env.DIETA_ENABLED = "0";
  modelText = META_TXT([{ tipo: "dieta_agua", ml: 500 }]);
  const ev = await chat("bebi meio litro de água");
  assert.equal(ev.find((e) => e.t === "acoes"), undefined);
  assert.ok(!tablesRead.some((t) => t.startsWith("dieta_")));
  assert.doesNotMatch(ctx(), /DIETA/);
});

// ---- Anexo na conversa (04/12/2026) -------------------------------------------------------------------------------------
async function chatCom(body: Record<string, unknown>): Promise<Ev[]> {
  const res: Response = await chatPOST(new Request("http://localhost/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));
  assert.equal(res.status, 200);
  return (await res.text()).trim().split("\n").filter(Boolean).map((l) => JSON.parse(l) as Ev);
}

test("anexo: o texto do arquivo entra no contexto como dado; a gravação guarda só o nome", async () => {
  await chatCom({ message: "Resuma este extrato.", anexo: { nome: "extrato.pdf", texto: "03/11 UBER -23,40\n05/11 PADARIA -12,00", resumo: null, extrato: true } });
  assert.match(ctx(), /<<<ARQUIVO\n03\/11 UBER -23,40/);
  assert.match(ctx(), /NÃO proponha gastos/);
  const msgs = generic.messages ?? [];
  assert.ok(!JSON.stringify(msgs).includes("PADARIA"), "o conteúdo do arquivo não é gravado");
});

test("anexo com dado sensível não vai para a IA; com termo bloqueado, vai a mensagem sem o arquivo", async () => {
  const ev = await chatCom({ message: "O que é isso?", anexo: { nome: "x.txt", texto: "Agência 1234 Conta corrente 56789-0" } });
  assert.ok(ev.some((e) => e.t === "notice" && e.kind === "privacy"));
  assert.equal(providerCalls.length, 0);
  const ev2 = await chatCom({ message: "O que é isso?", anexo: { nome: "x.txt", texto: "Relatório da Acme" } });
  assert.ok(ev2.some((e) => e.t === "notice" && /bloqueou/.test(e.text ?? "")));
  assert.ok(!ctx().toLowerCase().includes("acme"));
  assert.ok(!ctx().includes("<<<ARQUIVO"));
});

test("anexo inválido (texto grande demais) é recusado pelo zod", async () => {
  const res: Response = await chatPOST(new Request("http://localhost/api/chat", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ message: "oi", anexo: { nome: "a", texto: "x".repeat(13_000) } }) }));
  assert.equal(res.status, 400);
});
