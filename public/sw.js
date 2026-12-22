// Service worker do GaDu: deixa o app abrir rápido e mostra uma tela amigável sem internet.
// Nunca guarda respostas de API, login ou dados da pessoa. Única exceção: o que a pessoa manda pelo "Compartilhar"
// fica guardado só até o leitor do Financeiro abrir (segundos) e é apagado assim que é lido.
const VERSION = "gadu-v9";
const SHARE = "gadu-compartilhar";
const SHELL = ["/offline", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png", "/icons/badge-96.png"];

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(VERSION).then((c) => c.addAll(SHELL)).then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(
    caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && k !== SHARE).map((k) => caches.delete(k)))).then(() => self.clients.claim()),
  );
});

// "Compartilhar → GaDu" (share_target do manifesto): guarda o texto e até 5 arquivos (imagem ou PDF, até 10 MB cada)
// e abre o leitor de boleto e Pix. Não envia nada para o servidor.
async function receberCompartilhado(req) {
  try {
    const fd = await req.formData();
    await caches.delete(SHARE);
    const c = await caches.open(SHARE);
    const texto = ["title", "text", "url"].map((k) => fd.get(k)).filter((v) => typeof v === "string" && v).join("\n").slice(0, 4000);
    const arquivos = fd.getAll("arquivos").filter((f) => f && typeof f === "object" && f.size > 0 && f.size <= 10 * 1024 * 1024 && /^(image\/|application\/pdf$)/.test(f.type)).slice(0, 5);
    await Promise.all(arquivos.map((f, i) => c.put(`/compartilhar/arquivo-${i}`, new Response(f, { headers: { "content-type": f.type } }))));
    await c.put("/compartilhar/meta", new Response(JSON.stringify({ texto, arquivos: arquivos.length, em: Date.now() }), { headers: { "content-type": "application/json" } }));
    return Response.redirect(new URL("/app?tab=financeiro&acao=compartilhado", self.location.origin).href, 303);
  } catch {
    return Response.redirect(new URL("/app?tab=financeiro&acao=ler", self.location.origin).href, 303);
  }
}

self.addEventListener("fetch", (event) => {
  const req = event.request;
  const url = new URL(req.url);
  if (req.method === "POST" && url.origin === self.location.origin && url.pathname === "/compartilhar") {
    event.respondWith(receberCompartilhado(req));
    return;
  }
  if (req.method !== "GET") return;
  if (url.origin !== self.location.origin) return;
  if (url.pathname.startsWith("/api/") || url.pathname.startsWith("/auth/")) return;

  // Arquivos estáticos versionados: cache primeiro.
  if (url.pathname.startsWith("/_next/static/") || url.pathname.startsWith("/icons/")) {
    event.respondWith(
      caches.match(req).then((hit) => hit || fetch(req).then((res) => {
        if (res.ok) { const copy = res.clone(); caches.open(VERSION).then((c) => c.put(req, copy)); }
        return res;
      })),
    );
    return;
  }
  // Páginas: sempre da rede; sem internet, mostra a tela offline.
  if (req.mode === "navigate") {
    event.respondWith(fetch(req).catch(() => caches.match("/offline")));
  }
});

// Notificações: lembretes e briefing da manhã. O conteúdo vem do servidor do GaDu.
self.addEventListener("push", (event) => {
  let d = {};
  try { d = event.data ? event.data.json() : {}; } catch { d = { body: event.data ? event.data.text() : "" }; }
  const url = typeof d.url === "string" && d.url.startsWith("/") && !d.url.startsWith("//") ? d.url : "/app";
  event.waitUntil(
    self.registration.showNotification(d.title || "GaDu", {
      body: d.body || "",
      icon: "/icons/icon-192.png?v=4",
      badge: "/icons/badge-96.png",
      tag: d.tag || undefined,
      renotify: Boolean(d.tag),
      actions: botoes(d.actions),
      data: { url, alvo: alvoValido(d.alvo) },
    }),
  );
});

// Notificação que resolve: até 2 botões (Tomei, Feito, Adiar 1h) que gravam sem abrir o app. Só ações conhecidas.
const ACOES = { feito: 1, adiar: 1, tomei: 1, desfazer: 1 };
function botoes(lista) {
  if (!Array.isArray(lista)) return [];
  return lista.filter((b) => b && ACOES[b.action] && typeof b.title === "string").slice(0, 2).map((b) => ({ action: b.action, title: b.title.slice(0, 20) }));
}
function alvoValido(a) {
  if (!a || (a.tipo !== "lembrete" && a.tipo !== "dose")) return null;
  const out = { tipo: a.tipo };
  for (const k of ["id", "lembrete"]) if (Number.isSafeInteger(a[k]) && a[k] > 0) out[k] = a[k];
  if (typeof a.dose === "string" && /^[0-9a-f-]{36}$/i.test(a.dose)) out.dose = a.dose;
  return out;
}
const espera = (ms) => new Promise((r) => setTimeout(r, ms));

/** Toque num botão: grava pela rota do app (com a sessão) e troca a notificação pela confirmação com Desfazer. */
async function resolver(notificacao, acao) {
  const dados = notificacao.data || {};
  const alvo = dados.alvo;
  const url = dados.url || "/app";
  let r = null;
  try {
    const res = await fetch("/api/push/acao", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ ...alvo, acao }) });
    r = res.ok ? await res.json() : null;
  } catch { r = null; }
  // Sem sessão, sem internet ou erro: abre o app na tela certa para a pessoa resolver lá.
  if (!r || !r.ok) return abrir(url);
  const tag = notificacao.tag || `acao-${Date.now()}`;
  const proximo = acao !== "desfazer" && r.alvo ? alvoValido(r.alvo) : null;
  await self.registration.showNotification(r.titulo || "Feito", {
    body: r.texto || "",
    icon: "/icons/icon-192.png?v=4",
    badge: "/icons/badge-96.png",
    tag,
    silent: true,
    actions: proximo ? [{ action: "desfazer", title: "Desfazer" }] : [],
    data: { url, alvo: proximo, confirmacao: true },
  });
  // A confirmação some sozinha depois de alguns segundos (o Desfazer vale enquanto ela está na tela).
  await espera(proximo ? 12000 : 4000);
  const abertas = await self.registration.getNotifications({ tag });
  for (const n of abertas) if (n.data && n.data.confirmacao) n.close();
}

function abrir(raw) {
  // Só rotas do próprio GaDu (nunca outro site, mesmo que o servidor mande).
  const target = new URL(raw, self.location.origin);
  const url = target.origin === self.location.origin ? target.href : new URL("/app", self.location.origin).href;
  return self.clients.matchAll({ type: "window", includeUncontrolled: true }).then((list) => {
    for (const c of list) {
      // Foca primeiro (precisa do toque do usuário ainda valendo) e depois leva para a rota certa.
      if (new URL(c.url).origin === self.location.origin && "focus" in c) {
        return c.focus().then((w) => (w && "navigate" in w && w.url !== url ? w.navigate(url) : w)).catch(() => self.clients.openWindow(url));
      }
    }
    return self.clients.openWindow(url);
  });
}

self.addEventListener("notificationclick", (event) => {
  event.notification.close();
  const dados = event.notification.data || {};
  if (event.action && ACOES[event.action] && dados.alvo) {
    event.waitUntil(resolver(event.notification, event.action));
    return;
  }
  event.waitUntil(abrir(dados.url || "/app"));
});

// A assinatura de push expirou ou foi trocada pelo navegador: assina de novo e avisa o servidor,
// senão os lembretes simplesmente deixam de chegar sem ninguém perceber.
self.addEventListener("pushsubscriptionchange", (event) => {
  event.waitUntil((async () => {
    const old = event.oldSubscription;
    const key = (old && old.options && old.options.applicationServerKey) || (event.newSubscription && event.newSubscription.options && event.newSubscription.options.applicationServerKey);
    let sub = event.newSubscription;
    if (!sub) {
      if (!key) return;
      sub = await self.registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: key instanceof ArrayBuffer ? new Uint8Array(key) : key });
    }
    const j = sub.toJSON();
    const body = JSON.stringify({ endpoint: j.endpoint, keys: j.keys, device: /iphone|ipad/i.test(self.navigator.userAgent) ? "iPhone" : /android/i.test(self.navigator.userAgent) ? "Android" : "Computador" });
    const r = await fetch("/api/push", { method: "POST", credentials: "same-origin", headers: { "content-type": "application/json" }, body });
    // Só apaga a inscrição velha depois de salvar a nova.
    if (r.ok && old && old.endpoint && old.endpoint !== j.endpoint) {
      await fetch("/api/push", { method: "DELETE", credentials: "same-origin", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: old.endpoint }) }).catch(() => {});
    }
  })().catch(() => {}));
});
