// Notificação que resolve: rota /api/push/acao com Supabase simulado em memória (só dados sintéticos).
// Garante: interruptor, origem, sessão e zod; só mexe nos itens da pessoa da sessão; "Tomei" registra a dose com o
// rodízio e não duplica; "Adiar" vira lembrete em 1 h; "Desfazer" volta como estava e só vale por pouco tempo.
import assert from "node:assert/strict";
import { beforeEach, mock, test } from "node:test";

const src = (p: string) => new URL(`../src/${p}`, import.meta.url).href;
const A = "00000000-0000-4000-8000-0000000000a1";
const B = "00000000-0000-4000-8000-0000000000b1";

type Row = Record<string, unknown>;
let db: Record<string, Row[]> = {};
let semFiltroUser = 0;
let seq = 100;

function from(t: string) {
  let op: "select" | "insert" | "update" | "delete" = "select";
  let payload: Row = {};
  const filtros: ((r: Row) => boolean)[] = [];
  let temUser = false;
  const rows = () => (db[t] ??= []);
  const run = () => {
    if (op !== "insert" && !temUser) semFiltroUser++;
    if (op === "insert") {
      const r: Row = { id: t === "dieta_doses" ? `00000000-0000-4000-8000-${String(++seq).padStart(12, "0")}` : ++seq, status: "pending", created_at: new Date().toISOString(), ...payload };
      rows().push(r);
      return [r];
    }
    const hit = rows().filter((r) => filtros.every((f) => f(r)));
    if (op === "update") hit.forEach((r) => Object.assign(r, payload));
    if (op === "delete") db[t] = rows().filter((r) => !hit.includes(r));
    return hit;
  };
  const q = {
    select: () => q,
    insert: (p: Row) => { op = "insert"; payload = p; return q; },
    update: (p: Row) => { op = "update"; payload = p; return q; },
    delete: () => { op = "delete"; return q; },
    eq: (c: string, v: unknown) => { if (c === "user_id") temUser = true; filtros.push((r) => r[c] === v); return q; },
    in: (c: string, v: unknown[]) => { filtros.push((r) => v.includes(r[c])); return q; },
    gte: (c: string, v: string) => { filtros.push((r) => String(r[c]) >= v); return q; },
    order: () => q,
    limit: () => q,
    maybeSingle: async () => ({ data: run()[0] ?? null, error: null }),
    single: async () => ({ data: run()[0] ?? null, error: null }),
    then: (ok: (v: { data: Row[]; error: null }) => unknown) => Promise.resolve({ data: run(), error: null }).then(ok),
  };
  return q;
}

let session: { supabase: unknown; user: { id: string }; admin: boolean } | null = null;
mock.module(src("app/api/google/_auth.ts"), { namedExports: { signedIn: async () => session } });
const { POST } = await import("../src/app/api/push/acao/route.ts");

const envio = (body: unknown, origin: string | null = "https://gadu.example") =>
  POST(new Request("https://gadu.example/api/push/acao", { method: "POST", headers: { "content-type": "application/json", ...(origin ? { origin } : {}) }, body: JSON.stringify(body) }));

const horasAtras = (h: number) => new Date(Date.now() - h * 3600_000).toISOString();

beforeEach(() => {
  delete process.env.PUSH_ACOES_ENABLED; delete process.env.DIETA_ENABLED;
  semFiltroUser = 0;
  session = { supabase: { from }, user: { id: A }, admin: false };
  db = {
    reminders: [
      { id: 7, user_id: A, text: "Dentista", status: "sent", due_at: horasAtras(0.1), sent_at: horasAtras(0.1) },
      { id: 8, user_id: B, text: "De outra pessoa", status: "sent", due_at: horasAtras(0.1), sent_at: horasAtras(0.1) },
    ],
    dieta_perfil: [{ user_id: A, dose_mg: 5, via: "subcutanea" }],
    dieta_doses: [{ id: "00000000-0000-4000-8000-000000000001", user_id: A, dose_mg: 5, local: "abdomen_esq", aplicada_em: horasAtras(24 * 7), created_at: horasAtras(24 * 7) }],
  };
});

test("interruptor, origem de outro site, sessão e entrada inválida", async () => {
  process.env.PUSH_ACOES_ENABLED = "0";
  assert.equal((await envio({ tipo: "lembrete", id: 7, acao: "feito" })).status, 404);
  delete process.env.PUSH_ACOES_ENABLED;
  assert.equal((await envio({ tipo: "lembrete", id: 7, acao: "feito" }, "https://evil.example")).status, 403);
  assert.equal((await envio({ tipo: "lembrete", id: 7, acao: "tomei" })).status, 400, "ação de outro tipo");
  assert.equal((await envio({ tipo: "lembrete", id: 7, acao: "feito", extra: 1 })).status, 400, "campo a mais");
  session = null;
  assert.equal((await envio({ tipo: "lembrete", id: 7, acao: "feito" })).status, 401);
  assert.equal(db.reminders[0].status, "sent", "nada mudou");
});

test("lembrete: Feito conclui, Desfazer volta para avisado, e o de outra pessoa não é tocado", async () => {
  const r = await envio({ tipo: "lembrete", id: 7, acao: "feito" });
  assert.equal(r.status, 200);
  const j = await r.json();
  assert.equal(j.titulo, "Lembrete concluído");
  assert.deepEqual(j.alvo, { tipo: "lembrete", id: 7 });
  assert.equal(db.reminders[0].status, "done");
  await envio({ tipo: "lembrete", id: 7, acao: "desfazer" });
  assert.equal(db.reminders[0].status, "sent");
  assert.equal((await envio({ tipo: "lembrete", id: 8, acao: "feito" })).status, 404);
  assert.equal(db.reminders[1].status, "sent");
  assert.equal(semFiltroUser, 0, "toda consulta filtra pela pessoa da sessão");
});

test("lembrete: Adiar 1h rearma o aviso uma hora depois", async () => {
  const antes = Date.now();
  await envio({ tipo: "lembrete", id: 7, acao: "adiar" });
  const r = db.reminders[0];
  assert.equal(r.status, "pending");
  assert.equal(r.sent_at, null);
  const delta = Date.parse(String(r.due_at)) - antes;
  assert.ok(delta >= 59 * 60_000 && delta <= 61 * 60_000);
});

test("dose: Tomei registra a dose do perfil no próximo local do rodízio; Desfazer apaga", async () => {
  const j = await (await envio({ tipo: "dose", acao: "tomei" })).json();
  assert.equal(j.ok, true);
  assert.equal(j.titulo, "Dose registrada");
  assert.match(j.texto, /^5 mg · Barriga, lado direito\./);
  const nova = db.dieta_doses.at(-1)!;
  assert.equal(nova.user_id, A);
  assert.equal(nova.dose_mg, 5);
  assert.equal(nova.local, "abdomen_dir", "rodízio: o lado que não foi usado");
  assert.equal(j.alvo.dose, nova.id);
  await envio({ tipo: "dose", acao: "desfazer", dose: j.alvo.dose });
  assert.equal(db.dieta_doses.length, 1);
});

test("dose: não duplica se já registrou nas últimas 12 horas", async () => {
  db.dieta_doses.push({ id: "00000000-0000-4000-8000-000000000002", user_id: A, dose_mg: 5, local: "abdomen_dir", aplicada_em: horasAtras(2), created_at: horasAtras(2) });
  const j = await (await envio({ tipo: "dose", acao: "tomei" })).json();
  assert.equal(j.titulo, "Dose já registrada");
  assert.equal(j.alvo, null, "sem Desfazer");
  assert.equal(db.dieta_doses.length, 2);
});

test("dose: Desfazer só vale por 15 minutos", async () => {
  const id = "00000000-0000-4000-8000-000000000001";
  const r = await envio({ tipo: "dose", acao: "desfazer", dose: id });
  assert.equal(r.status, 404);
  assert.equal(db.dieta_doses.length, 1);
});

test("dose: Adiar cria lembrete em 1 h; o Tomei pelo lembrete conclui o lembrete; Desfazer do adiar cancela", async () => {
  const j = await (await envio({ tipo: "dose", acao: "adiar" })).json();
  const lem = db.reminders.find((r) => r.id === j.alvo.lembrete)!;
  assert.equal(lem.text, "Tomar a dose do remédio");
  assert.equal(lem.user_id, A);
  assert.equal(lem.status, "pending");
  await envio({ tipo: "dose", acao: "desfazer", lembrete: j.alvo.lembrete });
  assert.equal(lem.status, "cancelled");
  lem.status = "sent";
  const t = await (await envio({ tipo: "dose", acao: "tomei", id: lem.id })).json();
  assert.equal(lem.status, "done");
  assert.equal(t.alvo.id, lem.id);
});

test("dose: sem perfil da Dieta pede para ligar; Dieta desligada é 404", async () => {
  db.dieta_perfil = [];
  assert.equal((await envio({ tipo: "dose", acao: "tomei" })).status, 409);
  process.env.DIETA_ENABLED = "0";
  assert.equal((await envio({ tipo: "dose", acao: "tomei" })).status, 404);
});
