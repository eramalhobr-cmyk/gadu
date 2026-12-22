// Service worker (public/sw.js) rodando em um "self" simulado: push, clique na notificação e reinscrição.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { test } from "node:test";
import vm from "node:vm";

type Handler = (e: Record<string, unknown>) => void;
function boot(opts: { clients?: { url: string; focus: () => Promise<unknown>; navigate?: (u: string) => Promise<unknown> }[]; resposta?: { ok: boolean; json?: unknown } | "rede" } = {}) {
  const handlers: Record<string, Handler> = {};
  const shown: { title: string; opts: Record<string, unknown> }[] = [];
  const fechadas: string[] = [];
  const opened: string[] = [];
  const calls: { url: string; init?: Record<string, unknown> }[] = [];
  const subscribed: unknown[] = [];
  const puts: { cache: string; key: string; res: Response }[] = [];
  const self = {
    location: { origin: "https://gadu.example" },
    navigator: { userAgent: "Mozilla/5.0 (Linux; Android 16) Chrome/140 Mobile" },
    addEventListener: (t: string, h: Handler) => { handlers[t] = h; },
    skipWaiting: () => Promise.resolve(),
    registration: {
      showNotification: (title: string, o: Record<string, unknown>) => { shown.push({ title, opts: o }); return Promise.resolve(); },
      getNotifications: (f: { tag: string }) => Promise.resolve(shown.filter((n) => n.opts.tag === f.tag).map((n) => ({ data: n.opts.data, close: () => { fechadas.push(n.title); } }))),
      pushManager: { subscribe: (o: unknown) => { subscribed.push(o); return Promise.resolve({ toJSON: () => ({ endpoint: "https://push.example/novo", keys: { p256dh: "p".repeat(30), auth: "a".repeat(12) } }) }); } },
    },
    clients: {
      matchAll: () => Promise.resolve(opts.clients ?? []),
      openWindow: (u: string) => { opened.push(u); return Promise.resolve(null); },
      claim: () => Promise.resolve(),
    },
  };
  const ctx = vm.createContext({
    self, URL, Uint8Array, ArrayBuffer, JSON, Promise, console,
    Response,
    caches: { open: (name: string) => Promise.resolve({ addAll: () => Promise.resolve(), put: (key: string, res: Response) => { puts.push({ cache: name, key, res }); return Promise.resolve(); } }), keys: () => Promise.resolve([]), match: () => Promise.resolve(undefined), delete: () => Promise.resolve(true) },
    fetch: (url: string, init?: Record<string, unknown>) => {
      calls.push({ url, init });
      if (opts.resposta === "rede") return Promise.reject(new Error("sem internet"));
      const r = opts.resposta ?? { ok: true };
      return Promise.resolve({ ok: r.ok, json: () => Promise.resolve(r.json ?? {}) });
    },
    setTimeout: (f: () => void) => { f(); return 0; },
    atob,
  });
  vm.runInContext(readFileSync(new URL("../public/sw.js", import.meta.url), "utf8"), ctx);
  const fire = async (type: string, e: Record<string, unknown>) => {
    let p: Promise<unknown> = Promise.resolve();
    handlers[type]({ ...e, waitUntil: (x: Promise<unknown>) => { p = x; } });
    await p;
  };
  return { handlers, fire, shown, opened, calls, subscribed, puts, fechadas };
}

test("push: mostra a notificação com ícone, selo monocromático e a rota recebida", async () => {
  const sw = boot();
  await sw.fire("push", { data: { json: () => ({ title: "Lembrete", body: "Dentista", url: "/app?tab=agenda", tag: "t1" }) } });
  const n = sw.shown[0];
  assert.equal(n.title, "Lembrete");
  assert.match(String(n.opts.icon), /icon-192/);
  assert.match(String(n.opts.badge), /badge-96/);
  assert.equal((n.opts.data as { url: string }).url, "/app?tab=agenda");
});

test("push: endereço de fora do app é trocado por /app; sem dados mostra 'GaDu'", async () => {
  const sw = boot();
  await sw.fire("push", { data: { json: () => ({ title: "x", url: "https://evil.example/" }) } });
  await sw.fire("push", {});
  await sw.fire("push", { data: { json: () => ({ title: "y", url: "//evil.example/" }) } });
  assert.equal((sw.shown[0].opts.data as { url: string }).url, "/app");
  assert.equal((sw.shown[2].opts.data as { url: string }).url, "/app");
  assert.equal(sw.shown[1].title, "GaDu");
});

test("clique: foca a janela aberta e leva para a rota certa", async () => {
  const log: string[] = [];
  const win = { url: "https://gadu.example/app?tab=hoje", focus: () => { log.push("focus"); return Promise.resolve(win); }, navigate: (u: string) => { log.push(`navigate ${u}`); return Promise.resolve(win); } };
  const sw = boot({ clients: [win] });
  let closed = 0;
  await sw.fire("notificationclick", { notification: { close: () => closed++, data: { url: "/app?tab=agenda" } } });
  assert.equal(closed, 1);
  assert.deepEqual(log, ["focus", "navigate https://gadu.example/app?tab=agenda"]);
  assert.deepEqual(sw.opened, []);
});

test("clique: sem janela aberta, abre o app na rota; URL de outro site vira /app", async () => {
  const sw = boot();
  await sw.fire("notificationclick", { notification: { close() {}, data: { url: "/app?tab=tarefas" } } });
  await sw.fire("notificationclick", { notification: { close() {}, data: { url: "https://evil.example/x" } } });
  assert.deepEqual(sw.opened, ["https://gadu.example/app?tab=tarefas", "https://gadu.example/app"]);
});

test("pushsubscriptionchange: assina de novo com a mesma chave, salva a nova e só então apaga a velha", async () => {
  const sw = boot();
  const key = new Uint8Array([1, 2, 3]).buffer;
  await sw.fire("pushsubscriptionchange", { oldSubscription: { endpoint: "https://push.example/velho", options: { applicationServerKey: key } } });
  assert.equal(sw.subscribed.length, 1);
  assert.equal((sw.subscribed[0] as { userVisibleOnly: boolean }).userVisibleOnly, true);
  assert.equal(sw.calls.length, 2);
  assert.equal(sw.calls[0].init?.method, "POST");
  assert.match(String(sw.calls[0].init?.body), /push\.example\/novo/);
  assert.match(String(sw.calls[0].init?.body), /Android/);
  assert.equal(sw.calls[1].init?.method, "DELETE");
  assert.match(String(sw.calls[1].init?.body), /push\.example\/velho/);
});

test("pushsubscriptionchange: sem chave para reassinar, não faz nada (e não quebra)", async () => {
  const sw = boot();
  await sw.fire("pushsubscriptionchange", {});
  assert.equal(sw.subscribed.length, 0);
  assert.equal(sw.calls.length, 0);
});

test("compartilhar: guarda texto e imagem no aparelho, ignora outros tipos e abre o leitor do Financeiro", async () => {
  const sw = boot();
  const fd = new FormData();
  fd.set("text", "Boleto 34191.23454 67890.123457");
  fd.append("arquivos", new Blob(["img"], { type: "image/jpeg" }), "foto.jpg");
  fd.append("arquivos", new Blob(["x"], { type: "application/zip" }), "a.zip");
  let res: Promise<Response> | undefined;
  sw.handlers.fetch({ request: new Request("https://gadu.example/compartilhar", { method: "POST", body: fd }), respondWith: (r: Promise<Response>) => { res = r; } });
  const r = await res!;
  assert.equal(r.status, 303);
  assert.match(r.headers.get("location") ?? "", /\/app\?tab=financeiro&acao=compartilhado$/);
  assert.deepEqual(sw.puts.map((p) => `${p.cache} ${p.key}`), ["gadu-compartilhar /compartilhar/arquivo-0", "gadu-compartilhar /compartilhar/meta"]);
  const meta = await sw.puts[1].res.json();
  assert.equal(meta.texto, "Boleto 34191.23454 67890.123457");
  assert.equal(meta.arquivos, 1);
  assert.equal(sw.calls.length, 0, "nada vai para o servidor");
});

test("compartilhar: outro método ou outro caminho não é interceptado", () => {
  const sw = boot();
  let chamado = false;
  sw.handlers.fetch({ request: new Request("https://gadu.example/api/finance/gastos", { method: "POST", body: "{}" }), respondWith: () => { chamado = true; } });
  assert.equal(chamado, false);
});

// Notificação que resolve: botões na notificação gravam sem abrir o app.
// Objetos criados dentro do vm têm outro protótipo: compara pelo conteúdo.
const plain = (x: unknown) => JSON.parse(JSON.stringify(x));
test("push com botões: no máximo 2, só ações conhecidas, e o alvo sem campos estranhos", async () => {
  const sw = boot();
  await sw.fire("push", { data: { json: () => ({
    title: "Lembrete", body: "Dentista", url: "/app?tab=hoje", tag: "lembrete-7",
    actions: [{ action: "feito", title: "Feito" }, { action: "apagar-tudo", title: "x" }, { action: "adiar", title: "Adiar 1h" }, { action: "tomei", title: "Tomei" }],
    alvo: { tipo: "lembrete", id: 7, extra: "não" },
  }) } });
  const n = sw.shown[0];
  assert.deepEqual(plain(n.opts.actions), [{ action: "feito", title: "Feito" }, { action: "adiar", title: "Adiar 1h" }]);
  assert.deepEqual(plain((n.opts.data as { alvo: unknown }).alvo), { tipo: "lembrete", id: 7 });
});

test("botão Feito: grava pela rota do app e troca pela confirmação com Desfazer, sem abrir o app", async () => {
  const sw = boot({ resposta: { ok: true, json: { ok: true, titulo: "Lembrete concluído", texto: "Toque em Desfazer se não foi.", alvo: { tipo: "lembrete", id: 7 } } } });
  let closed = 0;
  await sw.fire("notificationclick", { action: "feito", notification: { close: () => closed++, tag: "lembrete-7", data: { url: "/app?tab=hoje", alvo: { tipo: "lembrete", id: 7 } } } });
  assert.equal(closed, 1);
  assert.equal(sw.calls[0].url, "/api/push/acao");
  assert.deepEqual(JSON.parse(String(sw.calls[0].init?.body)), { tipo: "lembrete", id: 7, acao: "feito" });
  assert.equal(sw.opened.length, 0, "não abre o app");
  const c = sw.shown[0];
  assert.equal(c.title, "Lembrete concluído");
  assert.equal(c.opts.tag, "lembrete-7");
  assert.equal(c.opts.silent, true);
  assert.deepEqual(plain(c.opts.actions), [{ action: "desfazer", title: "Desfazer" }]);
  assert.deepEqual(sw.fechadas, ["Lembrete concluído"], "a confirmação some sozinha");
});

test("botão Desfazer: manda desfazer com o alvo da confirmação e não oferece outro Desfazer", async () => {
  const sw = boot({ resposta: { ok: true, json: { ok: true, titulo: "Desfeito", texto: "Voltou como estava." } } });
  await sw.fire("notificationclick", { action: "desfazer", notification: { close() {}, tag: "dieta-dose", data: { url: "/app?tab=dieta", alvo: { tipo: "dose", dose: "123e4567-e89b-42d3-a456-426614174000" }, confirmacao: true } } });
  assert.deepEqual(JSON.parse(String(sw.calls[0].init?.body)), { tipo: "dose", dose: "123e4567-e89b-42d3-a456-426614174000", acao: "desfazer" });
  assert.equal(sw.shown[0].title, "Desfeito");
  assert.deepEqual(plain(sw.shown[0].opts.actions), []);
});

test("botão sem sessão ou sem internet: abre o app na tela certa", async () => {
  for (const resposta of [{ ok: false }, "rede"] as const) {
    const sw = boot({ resposta });
    await sw.fire("notificationclick", { action: "tomei", notification: { close() {}, tag: "t", data: { url: "/app?tab=dieta", alvo: { tipo: "dose" } } } });
    assert.deepEqual(sw.opened, ["https://gadu.example/app?tab=dieta"]);
    assert.equal(sw.shown.length, 0);
  }
});

test("ação desconhecida ou aviso sem alvo: só abre o app (nada é gravado)", async () => {
  const sw = boot();
  await sw.fire("notificationclick", { action: "apagar-tudo", notification: { close() {}, data: { url: "/app", alvo: { tipo: "lembrete", id: 1 } } } });
  await sw.fire("notificationclick", { action: "feito", notification: { close() {}, data: { url: "/app" } } });
  assert.equal(sw.calls.length, 0);
  assert.equal(sw.opened.length, 2);
});
