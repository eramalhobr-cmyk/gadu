// Testes de interface com login, contra um servidor ligado e um usuário de TESTE isolado (nunca dados reais).
//   E2E_BASE=... E2E_STATE=/caminho/sessao.json npm run test:e2e:auth
//   ou E2E_BASE=... E2E_EMAIL=... E2E_PASSWORD=... (a sessão é criada pelo login de senha do próprio app)
// Faltando variável, a execução FALHA: teste pulado não conta como aprovado.
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const h = require("./helpers.cjs");
const { login } = require("./login.cjs");
const { WIDTHS, PHONE, DESK, page: rawPage, mockChat, fixtures, dismissGuide, overflowX, smallTargets } = h;
let BASE, STATE;
before(async () => {
  BASE = h.need("E2E_BASE");
  STATE = h.STATE ?? (process.env.E2E_EMAIL ? await login(BASE, h.need("E2E_EMAIL"), h.need("E2E_PASSWORD")) : h.need("E2E_STATE"));
  await h.launch();
});
after(h.close);
// O guia de primeiro uso (UX-4) abre sozinho para pessoa nova: os testes o pulam, menos o teste do próprio guia ({ guia: true }).
const page = async (vp, { guia, ...opts } = {}) => {
  const p = await rawPage(vp, { ...opts, state: STATE });
  if (!guia && p.addLocatorHandler) await p.addLocatorHandler(p.getByRole("button", { name: "Pular o guia" }).first(), (b) => b.click());
  return p;
};
/** Tocar e segurar o microfone central abre o painel do assistente para escrever (um toque abre a tela de escuta). */
async function holdMic(p) {
  const b = await p.locator(".dock-mic").boundingBox();
  await p.mouse.move(b.x + b.width / 2, b.y + b.height / 2);
  await p.mouse.down();
  await p.waitForTimeout(800);
  await p.mouse.up();
}

describe("app com login", () => {
  test("evento recorrente repetido no fluxo gera um cartão e uma gravação", async () => {
    const p = await page(PHONE);
    const recurrence = { frequency: "WEEKLY", interval: 2, count: 5 };
    const evento = { title: "Aula de teste", start: "2027-01-05T10:00:00-03:00", end: "2027-01-05T11:00:00-03:00", location: null, recurrence };
    const requests = [];
    await p.route("**/api/chat", (r) => r.fulfill({
      contentType: "application/x-ndjson",
      body: [{ t: "delta", text: "Preparei o evento." }, { t: "events", items: [evento, evento] }, { t: "done", memories: 0 }]
        .map((item) => JSON.stringify(item)).join("\n") + "\n",
    }));
    await p.route("**/api/calendar", async (r) => {
      requests.push(r.request().postDataJSON());
      await r.fulfill({ json: { ok: true, id: "abc123def", link: "https://example.test" } });
    });
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.fill("#msg", "Crie uma aula a cada duas semanas, cinco vezes");
    await p.click(".chat-form [aria-label=Enviar]");
    const conversa = p.locator("#conteudo");
    const criar = conversa.getByRole("button", { name: "Criar na agenda" });
    await criar.waitFor();
    assert.equal(await criar.count(), 1);
    await conversa.getByText(/a cada 2 semanas, por 5 vezes no total/).waitFor();
    await criar.evaluate((button) => {
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
      button.dispatchEvent(new MouseEvent("click", { bubbles: true }));
    });
    await conversa.getByText("Criado na agenda", { exact: true }).waitFor();
    assert.equal(requests.length, 1);
    assert.deepEqual(requests[0].recurrence, recurrence);
    await p.context().close();
  });

  test("Hoje usa a largura útil na tela grande com o assistente aberto", async () => {
    const p = await page({ width: 2560, height: 1080 });
    await p.addInitScript(() => localStorage.setItem("gadu.assist", "1"));
    await p.route("**/api/finance/resumo?*", (r) => r.fulfill({ json: { resumo: { pagoTotal: 80, despesas: 120 } } }));
    const mes = Number(new Intl.DateTimeFormat("pt-BR", { month: "numeric", timeZone: "America/Sao_Paulo" }).format());
    await p.route("**/api/finance/ano?*", (r) => r.fulfill({ json: { porMes: [
      { mes, nome: "Atual", total: 250 },
      { mes: mes + 1, nome: "Futuro", total: 999 },
    ] } }));
    await p.route("**/api/finance/tetos?*", (r) => r.fulfill({ json: { tetos: [
      { id: "1", categoria: "Mercado", gasto: 180, valor: 200 },
      { id: "2", categoria: "Transporte", gasto: 50, valor: 100 },
      { id: "3", categoria: "Lazer", gasto: 0, valor: 100 },
    ] } }));
    await p.route("**/api/goals/resumo", (r) => r.fulfill({ json: {
      enabled: true, ativas: 3, atrasadas: 1, concluidas: 1, pausadas: 1, atencao: [],
    } }));
    await p.route("**/api/investimentos", (r) => r.fulfill({ json: { cotacoes: [
      { ticker: "LREN3", nome: "Renner", preco: 12, dia: 2, horario: "2026-11-25T17:00:00Z", periodos: [], perdaMaxima63: null },
      { ticker: "CEAB3", nome: "C&A", preco: 10, dia: -1, horario: "2026-11-25T17:00:00Z", periodos: [], perdaMaxima63: null },
      null,
    ] } }));
    await p.goto(`${BASE}/app?tab=hoje`);
    const painel = p.locator(".today2");
    await painel.waitFor();
    const layout = await painel.evaluate((el) => ({
      cols: getComputedStyle(el).gridTemplateColumns.split(" ").length,
      largura: el.clientWidth,
      pai: el.parentElement.clientWidth,
    }));
    assert.equal(layout.cols, 3, "três colunas mesmo com o assistente");
    assert.ok(layout.largura >= 0.90 * layout.pai, JSON.stringify(layout));
    assert.ok(await p.getByRole("heading", { name: "Seus painéis" }).isVisible());
    await p.getByRole("img", { name: /Despesas do mês, pagas e a pagar.*80,00.*40,00/ }).waitFor();
    const gastos = p.getByRole("region", { name: "Gastos do dia a dia" });
    await gastos.getByRole("img", { name: /Gastos do dia a dia por mês.*250,00/ }).waitFor();
    assert.equal(await gastos.getByText(/999,00/).count(), 0, "mês futuro fora do gráfico");
    await gastos.getByRole("img", { name: /Mercado.*180,00.*200,00.*90%/ }).waitFor();
    await gastos.getByRole("img", { name: /Transporte.*50%/ }).waitFor();
    assert.equal(await gastos.getByRole("img", { name: /Lazer/ }).count(), 0, "dois limites mais usados");
    await p.getByRole("img", { name: /Metas por situação.*2 Em andamento.*1 Atrasadas.*1 Concluídas.*1 Pausadas/ }).waitFor();
    const mercado = p.getByRole("region", { name: "Investimentos" });
    await mercado.getByText("+2%", { exact: true }).waitFor();
    await mercado.getByText("-1%", { exact: true }).waitFor();
    await mercado.getByText("Sem dados", { exact: true }).waitFor();
    await p.route("**/api/investimentos/sinais?*", (r) => r.fulfill({ json: {
      grupo: "acompanhados", aviso: "", fundamentos: "Sem dados fundamentais: o estudo usa só preços.", referencias: [], itens: [], indisponiveis: [],
    } }));
    await mercado.getByRole("button", { name: "Abrir Investimentos" }).click();
    await p.getByRole("tab", { name: "Acompanhados" }).waitFor();
    await p.getByText("Não é recomendação de investimento", { exact: false }).first().waitFor();
    await p.context().close();
  });

  test("Hoje no celular apresenta estados vazios com dados ainda não disponíveis", async () => {
    const p = await page(PHONE);
    await p.route("**/api/finance/resumo?*", (r) => r.fulfill({ json: { resumo: { pagoTotal: 0, despesas: 0 } } }));
    await p.route("**/api/finance/ano?*", (r) => r.fulfill({ json: { porMes: [] } }));
    await p.route("**/api/finance/tetos?*", (r) => r.fulfill({ json: { tetos: [] } }));
    await p.route("**/api/goals/resumo", (r) => r.fulfill({ json: {
      enabled: true, ativas: 0, atrasadas: 0, concluidas: 0, pausadas: 0, atencao: [],
    } }));
    await p.route("**/api/investimentos", (r) => r.fulfill({ status: 503, json: { error: "fonte_desligada" } }));
    await p.goto(`${BASE}/app?tab=hoje`);
    await p.getByRole("button", { name: "Ver números do mês" }).click();
    await p.getByText("Nenhuma despesa registrada neste mês.").waitFor();
    await p.getByText("Nenhum gasto do dia a dia neste período.").waitFor();
    await p.getByText("Nenhum limite por categoria definido.").waitFor();
    await p.getByText("Nenhuma meta cadastrada.").waitFor();
    await p.getByText("A variação das ações não está disponível agora.").waitFor();
    assert.equal(await p.locator(".today-charts").getByRole("img").count(), 0);
    assert.equal(await overflowX(p), 0);
    await p.context().close();
  });

  test("sem rolagem lateral e com alvos de 44 px em 7 larguras", async () => {
    const problems = [];
    for (const w of WIDTHS) {
      const p = await page({ width: w, height: 900 });
      for (const tab of ["hoje", "modulos", "conversa", "tarefas", "ajustes", "casa"]) {
        await p.goto(`${BASE}/app?tab=${tab}`);
        await p.waitForTimeout(1200);
        // Pessoa nova vê o guia abrir sozinho: ele também precisa ter alvos de 44 px, e depois é fechado para medir a tela de baixo.
        if (tab === "hoje" && await p.getByRole("dialog").isVisible()) {
          const smallGuide = await smallTargets(p);
          if (smallGuide.length) problems.push(`${w}px guia: ${smallGuide.join(", ")}`);
          await dismissGuide(p);
        }
        const ox = await overflowX(p);
        if (ox > 0) problems.push(`${w}px ${tab}: rolagem lateral ${ox}px`);
        const small = await smallTargets(p);
        if (small.length) problems.push(`${w}px ${tab}: ${small.join(", ")}`);
        // Texto de cartão espremido pelos botões (uma palavra por linha): mínimo de 120 px.
        const apertados = await p.$$eval(".row-i .wrap-t", (els) => els.filter((e) => e.offsetParent && e.getBoundingClientRect().width < 120).map((e) => e.textContent.slice(0, 30)));
        if (apertados.length) problems.push(`${w}px ${tab}: texto espremido: ${apertados.join(" | ")}`);
      }
      await p.context().close();
    }
    assert.deepEqual(problems, []);
  });

  test("celular sem menu lateral: a conta e os módulos ficam em Mais", async () => {
    const p = await page(PHONE);
    await p.goto(`${BASE}/app?tab=hoje`);
    assert.equal(await p.$(".bar-menu"), null, "sem botão de menu no topo");
    assert.equal(await p.$(".menu-wrap"), null, "sem menu sanfona");
    await p.click(".dock-item >> text=Mais");
    await p.waitForSelector(".more");
    assert.match(p.url(), /tab=modulos/);
    await p.click(".more-tile >> text=Configurações");
    await p.waitForSelector("#g-conta");
    assert.match(p.url(), /tab=ajustes/);
    // Endereços antigos continuam válidos e abrem a mesma tela de Configurações.
    for (const old of ["perfil", "integracoes"]) {
      await p.goto(`${BASE}/app?tab=${old}`);
      await p.waitForSelector("#g-conta");
      assert.equal(await p.textContent(".bar-title h1"), "Configurações");
    }
    await p.context().close();
  });

  test("Lista de compras no celular: adiciona, marca, reabre e remove um item", async () => {
    const p = await page(PHONE);
    const item = "Aveia de teste " + Date.now();
    try {
      await p.goto(`${BASE}/app?tab=modulos`);
      await p.getByRole("button", { name: /Lista de compras/ }).click();
      await p.getByLabel("O que você precisa comprar?").fill(item);
      await p.getByRole("button", { name: "Adicionar", exact: true }).click();
      const checkbox = p.getByRole("checkbox", { name: new RegExp(item) });
      await checkbox.waitFor();
      const comprado = p.locator("label").filter({ hasText: item }).getByText("Comprado", { exact: true });
      await checkbox.click();
      await comprado.waitFor();
      await p.reload();
      await checkbox.waitFor();
      assert.ok(await checkbox.isChecked(), "estado salvo na conta");
      await checkbox.click();
      await p.getByText("Item voltou aos pendentes.", { exact: true }).waitFor();
      await checkbox.waitFor();
      assert.ok(!await checkbox.isChecked(), "item voltou aos pendentes");
      assert.equal(await overflowX(p), 0, "sem rolagem lateral no celular");
      await p.getByRole("button", { name: `Remover ${item}` }).click();
      await p.getByText("Item removido.", { exact: true }).waitFor();
      await p.waitForFunction((nome) => !document.querySelector('input[type="checkbox"]') || !Array.from(document.querySelectorAll('label')).some((el) => el.textContent.includes(nome)), item);
    } finally {
      await p.context().close();
    }
  });

  test("Lembretes no celular: vazio convida a falar, cria, conclui com Desfazer e apaga com confirmação", async () => {
    const p = await page(PHONE);
    // Fixture em memória: nada é gravado na conta de teste.
    let lista = [];
    let seq = 0;
    const patches = [];
    await p.route("**/api/lembretes**", async (r) => {
      const req = r.request();
      const m = /\/api\/lembretes\/(\d+)/.exec(req.url());
      if (req.method() === "GET") return r.fulfill({ json: { lembretes: lista } });
      if (req.method() === "POST") {
        const b = req.postDataJSON();
        const novo = { id: ++seq, text: b.texto, due_at: b.quando, status: "pending", sent_at: null };
        lista = [...lista, novo];
        return r.fulfill({ status: 201, json: { lembrete: novo } });
      }
      if (req.method() === "PATCH" && m) {
        const b = req.postDataJSON();
        patches.push(b);
        lista = lista.map((l) => (l.id === Number(m[1]) ? { ...l, ...(b.status ? { status: b.status } : {}), ...(b.texto ? { text: b.texto } : {}), ...(b.quando ? { due_at: b.quando } : {}) } : l));
        return r.fulfill({ json: { lembrete: lista.find((l) => l.id === Number(m[1])) } });
      }
      return r.abort();
    });
    try {
      let chats = 0;
      p.on("request", (r) => { if (r.url().includes("/api/chat")) chats++; });
      await p.goto(`${BASE}/app?tab=conversa`);
      await p.fill("#msg", "abre os lembretes");
      await p.click(".chat-form [aria-label=Enviar]");
      await p.waitForURL(/tab=lembretes/);
      assert.equal(chats, 0, "navegação por voz sem chamar o modelo");
      await p.getByRole("heading", { name: "Lembretes", level: 1, exact: true }).waitFor();
      await p.getByText("Nenhum lembrete por aqui").waitFor();
      await p.locator(".empty-say").first().waitFor();

      await p.getByRole("button", { name: "Novo lembrete" }).click();
      await p.getByLabel("O que lembrar?").fill("Regar as plantas de teste");
      await p.getByRole("button", { name: "Criar", exact: true }).click();
      const proximos = p.getByRole("list", { name: "Próximos" });
      await proximos.getByText("Regar as plantas de teste").waitFor();
      await p.locator(".undo-toast").getByText("Lembrete criado.").waitFor();
      assert.equal(await overflowX(p), 0, "sem rolagem lateral no celular");

      await p.getByRole("button", { name: "Concluir Regar as plantas de teste" }).click();
      const recentes = p.getByRole("list", { name: "Avisados e concluídos" });
      await recentes.getByText(/^Concluído · /).waitFor();
      await p.locator(".undo-toast").getByRole("button", { name: "Desfazer" }).click();
      await proximos.getByText("Regar as plantas de teste").waitFor();
      assert.deepEqual(patches.map((x) => x.status), ["done", "pending"], "Desfazer volta à situação anterior");

      await p.getByRole("button", { name: "Apagar Regar as plantas de teste" }).click();
      await p.getByText("Apagar Regar as plantas de teste?").waitFor();
      await p.getByRole("button", { name: "Apagar", exact: true }).click();
      await p.getByText("Nenhum lembrete por aqui").waitFor();
      assert.equal(patches.at(-1).status, "cancelled");
    } finally {
      await p.context().close();
    }
  });

  test("Voltar do Android volta de tela em vez de fechar o app; abrir direto numa tela volta para Hoje", async () => {
    const p = await page(PHONE);
    await p.goto(`${BASE}/app?tab=hoje`);
    await p.click(".dock-item >> text=Tarefas");
    await p.waitForURL(/tab=tarefas/);
    await p.click(".dock-item >> text=Mais");
    await p.waitForSelector(".more");
    await p.click(".more-tile >> text=Agenda");
    await p.waitForURL(/tab=agenda/);
    await p.goBack();
    await p.waitForURL(/tab=modulos/);
    await p.waitForSelector(".more");
    await p.goBack();
    await p.waitForURL(/tab=tarefas/);
    await p.goBack();
    await p.waitForURL(/tab=hoje/);
    // Link direto (atalho, notificação): o primeiro Voltar leva para Hoje, ainda dentro do app.
    await p.goto(`${BASE}/app?tab=metas`);
    await p.goBack();
    await p.waitForURL(/tab=hoje/);
    await p.context().close();
  });

  test("Metas no celular: “O que fazer agora” com números e base; adiar prazo só depois de confirmar; resumo no Hoje", async () => {
    const p = await page(PHONE);
    const G = "e2e-goal-0001";
    const meta = {
      goal: { id: G, titulo: "Meta de teste", descricao: null, categoria: "saude", categoria_nome: null, medicao: "numerica", unidade: "km", agregacao: "soma",
        valor_inicial: 0, valor_alvo: 30, inicio: "2026-09-01", prazo: "2026-11-20", status: "ativa", concluida_em: null },
      progresso: { semDados: false, atual: 24, alvo: 30, pct: 80, fracao: 0.8, restante: 6, ultimoRegistro: "2026-11-25" },
      ritmo: { situacao: "vencida", diasRestantes: -10, esperadoPct: null, porDia: null, porSemana: null },
    };
    const rec = { id: `vencida:${G}`, tipo: "vencida", goalId: G, titulo: "Meta de teste", urgencia: 101,
      texto: "O prazo venceu em 20/11/2026 (há 10 dias), com 24 km de 30 km. Projeção: no ritmo atual (1 km por semana), chega a 30 km por volta de 11/01/2027.",
      fonte: "2 registros de 03/11 a 30/11 · último em 25/11/2026 · prazo 20/11/2026 · hoje 30/11/2026",
      acao: { tipo: "adiar", rotulo: "Adiar prazo", prazoSugerido: "2027-01-11", base: "ritmo_atual", prazoAtual: "2026-11-20" } };
    const patches = [];
    let recsAtuais = [rec];
    await p.route("**/api/goals", (r) => r.fulfill({ json: { metas: [meta] } }));
    await p.route("**/api/goals/recomendacoes", (r) => r.fulfill({ json: { hoje: "2026-11-30", recomendacoes: recsAtuais } }));
    await p.route(`**/api/goals/${G}`, (r) => {
      if (r.request().method() !== "PATCH") return r.fallback();
      patches.push(r.request().postDataJSON());
      recsAtuais = [];
      return r.fulfill({ json: { meta } });
    });
    await p.goto(`${BASE}/app?tab=metas`);
    const painel = p.locator(".mt-recs");
    await painel.getByText("O prazo venceu em 20/11/2026 (há 10 dias), com 24 km de 30 km.", { exact: false }).waitFor();
    await painel.getByText("Base: 2 registros de 03/11 a 30/11", { exact: false }).waitFor();
    await painel.getByRole("button", { name: "Adiar prazo" }).click();
    const data = painel.getByLabel("Novo prazo");
    assert.equal(await data.inputValue(), "2027-01-11", "sugere a data prevista no ritmo atual");
    assert.equal(patches.length, 0, "nada gravado antes de confirmar");
    assert.equal(await overflowX(p), 0);
    await painel.getByRole("button", { name: "Cancelar" }).click();
    assert.equal(patches.length, 0, "cancelar não grava");
    await painel.getByRole("button", { name: "Adiar prazo" }).click();
    await painel.getByRole("button", { name: "Confirmar" }).click();
    await p.getByText("Prazo adiado para 11/01/2027.", { exact: false }).waitFor();
    assert.deepEqual(patches, [{ prazo: "2027-01-11" }]);
    await p.locator(".mt-recs").waitFor({ state: "detached" });

    await p.route("**/api/goals/resumo", (r) => r.fulfill({ json: {
      enabled: true, ativas: 1, atrasadas: 1, concluidas: 0, pausadas: 0,
      atencao: [{ id: G, titulo: "Meta de teste", situacao: "vencida", pct: 80, semDados: false, prazo: "2026-11-20", texto: "Prazo vencido em 20/11" }],
      recomendacao: { goalId: G, titulo: "Meta de teste", tipo: "vencida", texto: rec.texto },
    } }));
    await p.goto(`${BASE}/app?tab=hoje`);
    const linha = p.locator(".prog-rec");
    await linha.getByText("O que fazer agora").waitFor();
    await linha.getByText("chega a 30 km por volta de 11/01/2027", { exact: false }).waitFor();
    assert.equal(await p.locator(".prog-goal").count(), 1, "a mesma meta não aparece duas vezes no Hoje");
    assert.equal(await overflowX(p), 0);
    await p.context().close();
  });

  test("Agenda de filhos no celular: referência, troca que persiste, desfazer e consulta de data", async () => {
    const p = await page(PHONE);
    try {
      // Referência: o próximo sábado (data fictícia relativa a hoje).
      const d = new Date(Date.now() - 3 * 3600_000);
      d.setUTCDate(d.getUTCDate() + ((6 - d.getUTCDay() + 7) % 7 || 7));
      const sab = d.toISOString().slice(0, 10);
      await p.goto(`${BASE}/app?tab=modulos`);
      await p.getByRole("button", { name: /^Agenda de filhos/ }).click();
      assert.match(p.url(), /tab=filhos/);
      const editar = p.getByRole("button", { name: "Editar", exact: true });
      const campo = p.getByLabel("Um dia de um fim de semana em que as crianças ficam com você");
      await Promise.race([editar.waitFor(), campo.waitFor()]);
      if (await editar.isVisible()) await editar.click();
      await campo.fill(sab);
      await p.getByRole("button", { name: "Salvar referência" }).click();
      await p.getByText("Referência salva.", { exact: true }).waitFor();
      // Alterna: o fim de semana da referência é com você; o seguinte, com o outro responsável.
      // A lista mostra "sex dd/mm a dom dd/mm": procura pelo domingo do fim de semana da referência.
      const dom = new Date(`${sab}T12:00:00Z`);
      dom.setUTCDate(dom.getUTCDate() + 1);
      const domTxt = `dom ${dom.toISOString().slice(8, 10)}/${dom.toISOString().slice(5, 7)}`;
      const itens = p.locator("ul li").filter({ hasText: /Com você|Com o outro responsável/ });
      await itens.filter({ hasText: domTxt }).filter({ hasText: "Com você" }).first().waitFor();
      const textos = await itens.allTextContents();
      const i = textos.findIndex((t) => t.includes(domTxt));
      assert.ok(i >= 0 && textos[i].includes("Com você"), "referência com você");
      assert.ok(textos[i + 1].includes("Com o outro responsável"), "o seguinte alterna");
      // Troca o seguinte e confere depois de recarregar.
      await itens.nth(i + 1).getByRole("button", { name: /^Trocar o fim de semana/ }).click();
      await p.getByText("Fim de semana trocado.", { exact: true }).waitFor();
      await p.reload();
      await itens.nth(i + 1).getByText(/Com você · troca/).waitFor();
      await itens.nth(i + 1).getByRole("button", { name: /^Desfazer a troca/ }).click();
      await p.getByText("Troca desfeita. Voltou ao combinado.", { exact: true }).waitFor();
      // Calendário do mês: grade com a cor de cada fim de semana; tocar no sábado da referência mostra o detalhe.
      const grade = p.getByRole("grid", { name: /^Agenda de filhos,/ });
      await grade.waitFor();
      const diaSab = grade.getByRole("gridcell", { name: new RegExp(`, ${+sab.slice(8, 10)} de .*com você`) }).first();
      if (await diaSab.count() === 0) await p.getByRole("button", { name: "Próximo mês" }).click();
      await grade.getByRole("gridcell", { name: new RegExp(`^sábado, ${+sab.slice(8, 10)} de .*com você`) }).first().click();
      await p.getByRole("region", { name: "Fim de semana escolhido" }).getByText("Com você").waitFor();
      // Consulta de data: o sábado da referência.
      await p.getByLabel("Data", { exact: true }).fill(sab);
      await p.getByRole("button", { name: "Consultar", exact: true }).click();
      await p.getByText(/com você · fim de semana\./).waitFor();
      assert.equal(await overflowX(p), 0, "sem rolagem lateral no celular");
      assert.deepEqual(await smallTargets(p), [], "alvos de 44 px");
    } finally {
      await p.context().close();
    }
  });

  test("Compras no celular: pedidos lidos do e-mail, entrega de hoje e Google desconectado", async () => {
    const p = await page(PHONE);
    try {
      // /api/compras simulado com dados sintéticos: o teste nunca lê e-mail real.
      const hoje = new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10);
      const pedido = (o) => ({ chave: o.numero, loja: "Loja Exemplo", numero: o.numero, situacao: o.situacao, previsao: o.previsao ?? null, rastreio: o.rastreio ?? null, atualizadoEm: new Date().toISOString(), emails: 1, thread: "t" + o.numero, assunto: "Pedido " + o.numero });
      const a = pedido({ numero: "111111", situacao: "enviado", previsao: hoje, rastreio: "AB123456789BR" });
      const b = pedido({ numero: "222222", situacao: "confirmado" });
      let conectado = true;
      await p.route("**/api/compras", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(conectado
        ? { connected: true, hoje, pedidos: [a, b], calendario: { dias: [{ dia: hoje, pedidos: [a] }], semPrevisao: [b] }, omitidos: 1 }
        : { connected: false, error: "not_connected" }) }));
      await p.goto(`${BASE}/app?tab=modulos`);
      await p.getByRole("button", { name: /^Compras/ }).click();
      await p.getByText("Pedido 111111", { exact: false }).first().waitFor();
      assert.match(p.url(), /tab=compras/);
      await p.getByText("Próximas entregas").waitFor();
      await p.getByText("Sem previsão no e-mail").first().waitFor();
      assert.ok(await p.getByRole("button", { name: "Copiar o código de rastreio AB123456789BR" }).isVisible(), "rastreio a um toque");
      await p.getByText("1 e-mail ficou de fora", { exact: false }).waitFor();
      assert.equal(await overflowX(p), 0, "sem rolagem lateral no celular");
      assert.deepEqual(await smallTargets(p), [], "alvos de 44 px");
      conectado = false;
      await p.reload();
      await p.getByRole("link", { name: "Conectar o Google" }).waitFor();
    } finally {
      await p.context().close();
    }
  });

  test("barra de baixo e tela Mais: só o que funciona, planejados numa linha Em breve", async () => {
    const p = await page(PHONE);
    await p.goto(`${BASE}/app?tab=hoje`);
    const labels = await p.$$eval(".dockbar .dock-item span", (els) => els.map((e) => e.textContent));
    assert.deepEqual(labels, ["Hoje", "Conversa", "Tarefas", "Mais"]);
    assert.ok(await p.$(".dockbar .dock-mic[aria-label='Falar com o GaDu']"), "microfone grande no centro");
    await p.click(".dock-item >> text=Mais");
    await p.waitForSelector(".more");
    const tiles = await p.$$eval(".more-tile", (els) => els.map((e) => e.textContent));
    // Financeiro e Metas a um toque (somem se FINANCE_ENABLED=0 ou GOALS_ENABLED=0 no servidor de teste).
    for (const name of ["Agenda", "Financeiro", "Metas", "Projetos", "Memória", "Agentes", "Conversas anteriores", "Configurações", "Ajuda"]) {
      assert.ok(tiles.some((t) => t.includes(name)), name);
    }
    assert.ok(!tiles.filter((t) => !t.startsWith("3D")).some((t) => /Planejado|Beta/.test(t)), "sem selos técnicos nos blocos");
    // UX-7: Mais agrupado por áreas, cada grupo com um exemplo do que dizer.
    const groups = await p.$$eval(".more-group h2", (els) => els.map((e) => e.textContent));
    for (const g of ["Meu dia", "Agentes e criação", "Conta e ajuda"]) assert.ok(groups.includes(g), `grupo ${g}`);
    assert.ok((await p.$$(".more-head p")).length >= 3, "exemplo do que dizer em cada grupo");
    // 3D Studio (Beta): desligado por padrão (MODELING_3D_ENABLED só liga com 1). Sem a variável no servidor de teste, não aparece
    // nem em "Em breve" como bloco; com E2E_3D=1 (servidor com a variável), aparece como "3D" e abre /app/3d.
    const com3d = process.env.E2E_3D === "1";
    assert.equal(tiles.some((t) => t.startsWith("3D")), com3d, "entrada 3D só com o interruptor ligado");
    await p.click(".more-soon >> text=Casa Inteligente");
    await p.waitForSelector(".mp-hero");
    assert.ok((await p.textContent(".honest")).includes("ainda não existe"));
    await p.context().close();
  });

  test("Hoje: até 5 blocos, lista única com Feito/Adiar no item e Desfazer", async () => {
    const p = await page(PHONE);
    await fixtures(p, { tasks: [] });
    const patches = [];
    // Depois de fixtures: este tratador vem primeiro e deixa gravar (PATCH) só a tarefa fictícia.
    await p.route("**/rest/v1/tasks**", async (route) => {
      if (route.request().method() === "PATCH") { patches.push(route.request().postDataJSON()); return route.fulfill({ status: 204, body: "" }); }
      return route.fallback();
    });
    await p.route("**/api/attention**", (route) => route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({
      enabled: true, more: 0, unavailable: [],
      items: [{ tag: "T1", kind: "atrasada", label: "Tarefa atrasada", text: "Tarefa fictícia de teste", view: "tarefas", omitted: false, ref: { table: "tasks", id: 999999 } }],
    }) }));
    await p.goto(`${BASE}/app?tab=hoje`);
    await p.waitForSelector(".attn-i >> text=Tarefa fictícia de teste");
    const blocks = await p.$$eval(".today2 > section, .today2 > .panel", (els) => els.length);
    assert.ok(blocks <= 6, `blocos no Hoje: ${blocks}`);
    for (const band of ["Agora", "Depois", "Progresso"]) assert.ok(await p.$(`.band-t >> text=${band}`), `faixa ${band} (UX-7)`);
    assert.ok(await p.$(".band-prog .prog-ring"), "progresso do dia");
    for (const gone of ["Módulos do GaDu", "Precisa de atenção", "Recomendações do GaDu"]) assert.equal(await p.$(`text=${gone}`), null, gone);
    assert.ok(await p.$(".talk-big >> text=Falar com o GaDu"), "botão grande de falar");
    await p.click(".attn-i [aria-label^='Feito']");
    await p.waitForSelector(".undo-toast >> text=Desfazer");
    assert.equal(await p.$(".attn-i >> text=Tarefa fictícia de teste"), null, "some da lista");
    await p.getByText("Entre os e-mails recentes consultados", { exact: false }).waitFor();
    await p.click(".undo-toast >> text=Desfazer");
    await p.waitForSelector(".attn-i >> text=Tarefa fictícia de teste");
    assert.equal(patches.length, 2, "gravou e desfez");
    assert.equal(patches[0].status, "done");
    assert.equal(patches[1].status, "open");
    // Lembretes: ficam em "Mais opções" (UX-4); o número abre a lista aqui mesmo.
    await p.click(".more-opts > summary");
    await p.click(".see-i[aria-controls=rem-list]");
    await p.waitForSelector("#rem-list");
    await p.context().close();
  });

  test("conteúdo não fica escondido atrás da barra de baixo", async () => {
    const p = await page(PHONE);
    await p.goto(`${BASE}/app?tab=hoje`);
    await p.waitForTimeout(1500);
    const r = await p.evaluate(() => {
      const main = document.querySelector("main.page");
      main.scrollTop = main.scrollHeight;
      const last = [...main.querySelectorAll(".wrap > *")].pop().getBoundingClientRect();
      const dock = document.querySelector(".dockbar").getBoundingClientRect();
      return { last: last.bottom, dock: dock.top };
    });
    assert.ok(r.last <= r.dock + 1, `último bloco (${r.last}) acima da barra (${r.dock})`);
    await p.context().close();
  });

  test("tema claro e escuro alternam", async () => {
    const p = await page(DESK);
    await p.goto(`${BASE}/app?tab=hoje`);
    const before = await p.getAttribute("html", "data-theme");
    await p.click(`.bar-actions [aria-label^="Usar tema"]`);
    const afterT = await p.getAttribute("html", "data-theme");
    assert.notEqual(before, afterT);
    await p.click(`.bar-actions [aria-label^="Usar tema"]`);
    await p.context().close();
  });

  test("assistente no celular: abre ao segurar o microfone central, fecha com Voltar e pela alça; histórico é o mesmo da conversa completa", async () => {
    const p = await page(PHONE);
    const calls = await mockChat(p);
    await p.goto(`${BASE}/app?tab=tarefas`);
    await holdMic(p);
    await p.waitForSelector(".assist.open");
    await p.goBack();
    await p.waitForTimeout(300);
    assert.equal(await p.$(".assist.open"), null, "Voltar fecha o assistente");
    assert.match(p.url(), /tab=tarefas/);
    await holdMic(p);
    await p.fill("#assist-msg", "olá do painel");
    await p.click(".assist [aria-label=Enviar]");
    await p.waitForSelector(".assist .bub.b >> text=Resposta de teste.");
    assert.equal(calls.n, 1);
    await p.click(".assist [aria-label='Abrir a conversa completa']");
    await p.waitForSelector(".chat-log .bub.u >> text=olá do painel");
    await p.click(".dock-item >> text=Hoje");
    await holdMic(p);
    await p.click(".assist-grab");
    assert.equal(await p.$(".assist.open"), null, "alça fecha");
    await p.context().close();
  });

  test("voz em um toque: tela de escuta mostra Entendi, envia sozinho em 1,2 s, fica aberta com a resposta; Cancelar não envia", async () => {
    let p = await page(PHONE, { voice: "final" });
    let calls = await mockChat(p, { delay: 300 });
    await p.goto(`${BASE}/app?tab=tarefas`);
    await p.click(".dock-mic");
    await p.waitForSelector(".listen-status >> text=Entendi");
    assert.equal(await p.textContent(".listen-text"), "teste de voz");
    assert.equal(await p.getAttribute(".listen .mic-ind", "data-aberto"), "0", "microfone fechado depois de entender");
    await p.waitForSelector(".listen-status >> text=Pensando", { timeout: 3000 });
    // A tela continua aberta: o que foi dito e a resposta aparecem nela (e no painel atrás).
    await p.waitForSelector(".listen-reply >> text=Resposta de teste.");
    assert.equal(calls.n, 1, "enviou sozinho depois da janela curta");
    assert.match(await p.textContent(".listen-text"), /teste de voz/);
    await p.keyboard.press("Escape");
    await p.waitForSelector(".listen", { state: "detached" });
    await p.waitForSelector(".assist.open .bub.b >> text=Resposta de teste.");
    await p.context().close();

    p = await page(PHONE, { voice: "final" });
    calls = await mockChat(p);
    await p.goto(`${BASE}/app?tab=hoje`);
    await p.click(".talk-big");
    await p.waitForSelector(".listen-status >> text=Entendi");
    await p.click(".listen-row >> text=Cancelar");
    await p.waitForTimeout(2000);
    assert.equal(calls.n, 0, "Cancelar não envia");
    await p.goBack();
    await p.waitForTimeout(300);
    assert.equal(await p.$(".listen"), null, "Voltar fecha a tela de escuta");
    assert.match(p.url(), /tab=hoje/);
    await p.context().close();
  });

  test("conversa contínua na tela de escuta: envia na hora, sem janela de espera; microfone aberto à vista ao ouvir", async () => {
    const p = await page(PHONE, { voice: "final" });
    await p.addInitScript(() => { try { const k = "gadu.prefs"; const v = JSON.parse(localStorage.getItem(k) || "{}"); localStorage.setItem(k, JSON.stringify({ ...v, handsFree: true, micSound: false })); } catch {} });
    const calls = await mockChat(p);
    await p.goto(`${BASE}/app?tab=hoje`);
    const t0 = Date.now();
    await p.click(".dock-mic");
    await p.waitForSelector(".listen-reply >> text=Resposta de teste.");
    assert.ok(calls.n >= 1, "enviou");
    assert.ok(Date.now() - t0 < 2500, `sem a contagem de antes (${Date.now() - t0} ms)`);
    assert.equal(await p.$(".listen-prog"), null, "sem barra de espera no modo conversa");
    await p.keyboard.press("Escape");
    await p.context().close();
  });

  test("modo voz imersivo (G1): tela cheia, núcleo com anéis e espectro ligado ao nível da voz", async () => {
    const p = await page(PHONE, { voice: "hang" });
    await p.goto(`${BASE}/app?tab=hoje`);
    await p.click(".dock-mic");
    await p.waitForSelector(".listen-wrap.imersivo .vcore");
    assert.equal(await p.$$eval(".vcore .vc-spec line", (l) => l.length), 60, "60 traços no espectro");
    assert.match(await p.$eval(".listen-chip", (e) => e.textContent || ""), /Ouvindo/i);
    const box = await p.$eval(".listen", (e) => { const r = e.getBoundingClientRect(); return { w: r.width, h: r.height }; });
    assert.ok(box.w >= 389 && box.h >= 800, `tela cheia (${box.w}x${box.h})`);
    await p.waitForFunction(() => getComputedStyle(document.querySelector(".vcore")).getPropertyValue("--lvl").trim() !== "");
    const lvl = Number(await p.$eval(".vcore", (e) => e.style.getPropertyValue("--lvl")));
    assert.ok(lvl >= 0 && lvl <= 1, `--lvl entre 0 e 1 (${lvl})`);
    await p.keyboard.press("Escape");
    assert.equal(await p.$(".listen"), null);
    await p.context().close();
  });

  test("palco de voz (UX-7): avatar grande na escuta e na Conversa, pequeno ao digitar", async () => {
    let p = await page(PHONE, { voice: "hang" });
    await p.goto(`${BASE}/app?tab=hoje`);
    await p.click(".dock-mic");
    await p.waitForSelector(".listen-ava.on canvas");
    const ava = await p.$eval(".listen-ava", (e) => e.getBoundingClientRect().width);
    assert.ok(ava >= 150, `avatar da escuta com ${ava}px`);
    await p.keyboard.press("Escape");
    await p.click(".dock-item >> text=Conversa");
    await p.waitForSelector(".chat2.stage-big");
    const big = await p.$eval(".chat-ava", (e) => e.getBoundingClientRect().width);
    assert.ok(big >= 110, `avatar da Conversa vazia com ${big}px`);
    await p.focus("#msg");
    await p.waitForTimeout(400);
    const small = await p.$eval(".chat-ava", (e) => e.getBoundingClientRect().width);
    assert.ok(small <= 50, `avatar encolhe ao digitar (${small}px)`);
    await p.context().close();

    p = await page(DESK, { voice: "hang" });
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.waitForSelector(".chat-ava canvas");
    const desk = await p.$eval(".chat-ava", (e) => e.getBoundingClientRect().width);
    assert.ok(desk >= 240, `palco do computador com ${desk}px`);
    await p.context().close();
  });

  test("Guia: Mapa do GaDu mostra as ligações e o que dizer (UX-7)", async () => {
    const p = await page(PHONE);
    await p.goto(`${BASE}/app/guia#mapa`);
    await p.waitForSelector(".gmap-svg");
    const nodes = await p.$$eval(".gmap-svg a", (a) => a.map((e) => e.getAttribute("aria-label")));
    assert.ok(nodes.includes("Abrir Tarefas") && nodes.includes("Abrir Agenda"), `nós do mapa: ${nodes}`);
    const rows = await p.$$eval(".gmap-list li", (l) => l.map((e) => e.textContent));
    assert.ok(rows.length >= 3 && rows.every((t) => t.includes("“")), "cada ligação traz uma frase para dizer");
    assert.ok((await overflowX(p)) <= 0, "mapa sem rolagem lateral");
    await p.context().close();
  });

  test("um microfone só no celular (UX-7 R3): o do campo aparece ao escrever", async () => {
    const p = await page(PHONE, { voice: "hang" });
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.waitForSelector(".dock-mic");
    assert.equal(await p.isVisible(".chat-box [aria-label=Falar]"), false, "sem microfone duplicado em repouso");
    await p.focus("#msg");
    assert.equal(await p.isVisible(".chat-box [aria-label=Falar]"), true, "ditado ao escrever");
    await p.context().close();
    const d = await page(DESK, { voice: "hang" });
    await d.goto(`${BASE}/app?tab=conversa`);
    assert.equal(await d.isVisible(".chat-box [aria-label=Falar]"), true, "no computador o microfone do campo fica");
    await d.context().close();
  });

  test("o que posso dizer aqui (UX-7 M5): frases da tela, pelo botão ou pedindo", async () => {
    const p = await page(PHONE);
    let chats = 0;
    p.on("request", (r) => { if (r.url().includes("/api/chat")) chats++; });
    await p.goto(`${BASE}/app?tab=metas`);
    await p.click(".say-btn");
    await p.waitForSelector(".say-pop >> text=Corri 5 km hoje");
    await p.click(".say-pop >> text=Corri 5 km hoje");
    assert.equal(await p.isVisible(".say-pop"), false, "fecha ao escolher");
    assert.equal(await p.inputValue("#assist-msg"), "Corri 5 km hoje", "a frase vai para o campo do assistente, sem enviar");
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.fill("#msg", "O que posso dizer aqui?");
    await p.click(".chat-form [aria-label=Enviar]");
    await p.waitForSelector(".say-pop >> text=Começa uma conversa nova");
    await p.keyboard.press("Escape");
    assert.equal(await p.isVisible(".say-pop"), false, "Esc fecha");
    assert.equal(chats, 0, "sem chamar o modelo");
    await p.context().close();
  });

  test("navegação por intenção (UX-7 G2): abre e volta sem chamar o modelo", async () => {
    const d = await page(DESK);
    let chats = 0;
    d.on("request", (r) => { if (r.url().includes("/api/chat")) chats++; });
    await d.goto(`${BASE}/app?tab=conversa`);
    await d.fill("#msg", "abre a agenda");
    await d.click(".chat-form [aria-label=Enviar]");
    await d.waitForURL(/tab=agenda/);
    await d.click("[aria-label='Abrir o assistente']");
    await d.fill("#assist-msg", "volta");
    await d.click(".assist-composer [aria-label=Enviar]");
    await d.waitForURL(/tab=conversa/);
    assert.equal(chats, 0, "sem chamar o modelo");
    await d.context().close();
  });

  test("painéis de resumo (G2): “mostra o resumo das tarefas” abre o painel, sem número inventado", async () => {
    const d = await page(DESK);
    let chats = 0;
    d.on("request", (r) => { if (r.url().includes("/api/chat")) chats++; });
    await d.goto(`${BASE}/app?tab=hoje`);
    await d.waitForSelector("#painel .gkpi-row");
    await d.click("[aria-label='Abrir o assistente']");
    await d.fill("#assist-msg", "mostra o resumo das tarefas");
    await d.click(".assist-composer [aria-label=Enviar]");
    await d.waitForURL(/tab=tarefas/);
    await d.waitForSelector("#painel .gkpi-row");
    for (const tab of ["tarefas", "metas", "agentes"]) {
      await d.goto(`${BASE}/app?tab=${tab}`);
      const txt = await d.waitForSelector("#painel", { timeout: 15000 }).then((el) => el.innerText()).catch(() => "");
      if (tab === "tarefas") assert.ok(txt, `${tab}: tem painel`); // metas e agentes só mostram painel quando existe algum registro
      assert.ok(!/NaN|undefined|Infinity/.test(txt), `${tab}: sem NaN/undefined no painel`);
    }
    assert.equal(chats, 0, "sem chamar o modelo");
    await d.context().close();
  });

  test("resumo falado dos painéis (M4): botão Ouvir e “lê o resumo”", async () => {
    const d = await page(DESK);
    let chats = 0;
    d.on("request", (r) => { if (r.url().includes("/api/chat")) chats++; });
    await d.goto(`${BASE}/app?tab=tarefas`);
    await d.waitForSelector("#painel[data-falar]:not([data-falar=''])", { timeout: 15000 });
    await d.evaluate(() => { window.__falas = []; window.speechSynthesis.speak = (u) => { window.__falas.push(u.text); }; });
    await d.click("#painel .pnl-ouvir");
    await d.waitForFunction(() => window.__falas.join(" ").length > 0);
    assert.match(await d.evaluate(() => window.__falas.join(" ")), /tarefa/i, "fala o resumo das tarefas");
    const box = await d.$eval("#painel .pnl-ouvir", (b) => { const r = b.getBoundingClientRect(); return { w: r.width, h: r.height }; });
    assert.ok(box.w >= 44 && box.h >= 44, "botão Ouvir com 44 px");
    assert.equal(chats, 0, "sem chamar o modelo");
    await d.context().close();
  });

  test("paleta Ctrl+K e menu compacto (UX-7 M6), sem chamar o modelo", async () => {
    const d = await page(DESK);
    let chats = 0;
    d.on("request", (r) => { if (r.url().includes("/api/chat")) chats++; });
    await d.goto(`${BASE}/app?tab=hoje`);
    await d.waitForSelector(".pal-btn");
    await d.keyboard.press("Control+k");
    await d.waitForSelector(".pal [role=combobox]");
    await d.keyboard.type("agen");
    await d.keyboard.press("Enter");
    await d.waitForURL(/tab=agenda/);
    assert.equal(await d.$(".pal"), null, "fecha ao executar");
    await d.keyboard.press("Control+k");
    await d.keyboard.type("recolher");
    await d.keyboard.press("Enter");
    await d.waitForSelector(".app.nav-mini");
    await d.click("[aria-label='Abrir o assistente']");
    await d.fill("#assist-msg", "expande o menu");
    await d.click(".assist-composer [aria-label=Enviar]");
    await d.waitForSelector(".app:not(.nav-mini)");
    await d.keyboard.press("Control+k");
    await d.keyboard.press("Escape");
    assert.equal(await d.$(".pal"), null, "Esc fecha");
    assert.equal(chats, 0, "sem chamar o modelo");
    await d.context().close();
  });

  test("“e-mails da vercel não são importantes” cria a regra na Memória, sem chamar o modelo", async () => {
    const d = await page(DESK);
    let chats = 0;
    d.on("request", (r) => { if (r.url().includes("/api/chat")) chats++; });
    await d.goto(`${BASE}/app?tab=hoje`);
    await d.click("[aria-label='Abrir o assistente']");
    await d.waitForSelector("#assist-msg");
    const salvou = d.waitForResponse((r) => r.url().includes("/api/email/nao-importante") && r.request().method() === "POST");
    await d.fill("#assist-msg", "e-mails da vercel não são importantes");
    await d.click(".assist-composer [aria-label=Enviar]");
    assert.equal((await salvou).status(), 200, "a regra foi gravada");
    await d.goto(`${BASE}/app?tab=memoria`);
    await d.waitForFunction(() => document.body.innerText.includes("E-mails de vercel não são importantes"), null, { timeout: 15000 });
    assert.equal(chats, 0, "sem chamar o modelo");
    await d.context().close();
  });

  test("tema JARVIS (G2): barra flutuante, microfone sólido por cima e nada escondido atrás dela", async () => {
    const p = await page(PHONE);
    await p.goto(`${BASE}/app?tab=hoje`);
    await p.waitForSelector(".dock-mic");
    const r = await p.evaluate(() => {
      const mic = document.querySelector(".dock-mic"), bar = document.querySelector(".dockbar");
      const cs = getComputedStyle(mic), bs = getComputedStyle(bar);
      const main = document.querySelector("main.page") || document.querySelector("#conteudo");
      const lineAbove = [...document.querySelectorAll(".dock-item[aria-current]")].map((e) => getComputedStyle(e, "::before").display);
      return { z: cs.zIndex, bg: cs.backgroundImage, border: cs.borderTopWidth, radius: bs.borderTopLeftRadius, micTop: mic.getBoundingClientRect().top, mainBottom: main ? main.getBoundingClientRect().bottom : 0, lineAbove };
    });
    assert.equal(r.z, "3", "microfone por cima da barra e do conteúdo");
    assert.match(r.bg, /linear-gradient/, "microfone preenchido");
    assert.equal(r.border, "0px", "sem traço em volta do microfone");
    assert.equal(r.radius, "30px", "barra flutuante arredondada");
    assert.ok(r.lineAbove.every((d) => d === "none"), "sem traço por cima do item atual");
    assert.ok(r.mainBottom > 0 && r.mainBottom <= r.micTop + 1, `a área rolável termina acima do microfone (${r.mainBottom} ≤ ${r.micTop})`);
    await p.context().close();
  });

  test("voz: microfone negado mostra aviso claro", async () => {
    const p = await page(PHONE, { voice: "deny" });
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.focus("#msg"); // UX-7 R3: no celular o microfone do campo só aparece ao escrever (ditado para revisar)
    await p.click(".chat-box [aria-label=Falar]");
    await p.waitForSelector("text=O microfone está bloqueado");
    await p.context().close();
  });

  test("voz: envio automático desligado deixa a transcrição no campo para revisar", async () => {
    const p = await page(PHONE, { voice: "final" });
    const calls = await mockChat(p);
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.focus("#msg"); // UX-7 R3: no celular o microfone do campo só aparece ao escrever (ditado para revisar)
    await p.click(".chat-box [aria-label=Falar]");
    await p.waitForTimeout(600);
    assert.equal(await p.inputValue("#msg"), "teste de voz");
    assert.equal(calls.n, 0, "não enviou sozinho");
    await p.context().close();
  });

  test("voz: escuta para sozinha em até 20 s", async () => {
    const p = await page(PHONE, { voice: "hang" });
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.focus("#msg"); // UX-7 R3: no celular o microfone do campo só aparece ao escrever (ditado para revisar)
    await p.click(".chat-box [aria-label=Falar]");
    assert.equal(await p.getAttribute(".chat-box .round", "aria-pressed"), "true");
    await p.waitForTimeout(20_800);
    assert.equal(await p.evaluate(() => window.__rec.stops >= 1), true);
    assert.equal(await p.getAttribute(".chat-box .round", "aria-pressed"), "false");
    await p.context().close();
  });

  test("voz: tocar durante a resposta interrompe e não abre o microfone", async () => {
    const p = await page(PHONE, { voice: "hang" });
    await mockChat(p, { delay: 4000 });
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.fill("#msg", "pergunta longa");
    await p.click(".chat-box [aria-label=Enviar]");
    await p.waitForSelector(".chat-box [aria-label='Parar resposta']");
    await p.click(".chat-box [aria-label='Parar resposta']");
    await p.waitForTimeout(300);
    assert.equal(await p.evaluate(() => window.__rec.starts), 0, "microfone não abriu");
    assert.ok(await p.$(".chat-box [aria-label=Falar]"), "voltou ao estado pronto");
    await p.context().close();
  });

  test("voz: trocar de tela com o microfone aberto e sem controle visível para a escuta", async () => {
    const p = await page(PHONE, { voice: "hang" });
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.focus("#msg"); // UX-7 R3: no celular o microfone do campo só aparece ao escrever (ditado para revisar)
    await p.click(".chat-box [aria-label=Falar]");
    await p.click(".dock-item >> text=Hoje");
    await p.waitForTimeout(200);
    assert.equal(await p.evaluate(() => window.__rec.stops >= 1), true);
    await p.context().close();
  });

  test("configurações: interruptores acessíveis e envio automático desligado por padrão", async () => {
    const p = await page(PHONE);
    await p.goto(`${BASE}/app?tab=ajustes`);
    const n = await p.$$eval("[role=switch]", (els) => els.length);
    assert.ok(n >= 3);
    const auto = p.locator(".switch", { hasText: "Enviar sozinho" });
    assert.equal(await auto.locator("input").isChecked(), false);
    await auto.click();
    assert.equal(await auto.locator("input").isChecked(), true, "a linha inteira é clicável");
    await auto.click();
    const nuvem = p.locator(".switch", { hasText: "Transcrição na nuvem" });
    assert.equal(await nuvem.locator("input").isChecked(), false, "transcrição paga só com escolha da pessoa");
    await p.context().close();
  });

  test("tarefas e projetos com fixtures, estado vazio e erro", async () => {
    const today = new Date().toLocaleDateString("en-CA", { timeZone: "America/Sao_Paulo" });
    let p = await page(PHONE);
    await fixtures(p, {
      tasks: [{ id: 1, title: "Tarefa de teste atrasada", status: "open", priority: 1, due_date: "2020-01-01", project_id: null, done_at: null, link: null, projects: null }, { id: 2, title: "Tarefa de teste de hoje", status: "open", priority: 2, due_date: today, project_id: null, done_at: null, link: null, projects: null }],
      projects: [{ id: 1, name: "Projeto de teste", goal: "Objetivo de teste", next_steps: null, status: "active", color: "sig", tasks: [{ status: "open" }, { status: "done" }] }],
    });
    await p.goto(`${BASE}/app?tab=tarefas`);
    await p.waitForSelector("text=Tarefa de teste atrasada");
    await p.waitForSelector("text=Tarefa de teste de hoje");
    await p.goto(`${BASE}/app?tab=projetos`);
    await p.waitForSelector("text=Projeto de teste");
    await p.context().close();

    p = await page(PHONE);
    await fixtures(p, { tasks: [], projects: [] });
    await p.goto(`${BASE}/app?tab=projetos`);
    await p.waitForSelector("text=Nenhum projeto ainda");
    await p.goto(`${BASE}/app?tab=tarefas`);
    await p.waitForSelector("text=Nenhuma tarefa aberta");
    await p.context().close();

    p = await page(PHONE);
    await fixtures(p, { tasksStatus: 500 });
    await p.goto(`${BASE}/app?tab=tarefas`);
    await p.waitForSelector("text=Não consegui carregar as tarefas.");
    await p.context().close();
  });

  test("computador: menu recolhível e painel do assistente com largura ajustável", async () => {
    const p = await page(DESK);
    await p.goto(`${BASE}/app?tab=hoje`);
    // UX-7: menu lateral agrupado por áreas, como a tela Mais.
    const navGroups = await p.$$eval(".nav .nav-group-t", (els) => els.map((e) => e.textContent));
    assert.ok(navGroups.includes("Meu dia") && navGroups.includes("Agentes e criação"), `grupos do menu: ${navGroups}`);
    await p.click(".nav-collapse");
    const w = await p.evaluate(() => document.querySelector(".nav").getBoundingClientRect().width);
    assert.ok(w <= 80, `menu recolhido (${w}px)`);
    await p.click(".nav-collapse");
    await p.click(`.bar-actions [aria-label="Abrir o assistente"]`);
    await p.waitForSelector(".assist.open .assist-head");
    const head = await p.evaluate(() => document.querySelector(".assist-head").getBoundingClientRect().top);
    assert.ok(head >= 0, "cabeçalho do painel visível");
    const w1 = await p.evaluate(() => document.querySelector(".assist").getBoundingClientRect().width);
    await p.focus(".assist-resize");
    await p.keyboard.press("ArrowLeft");
    const w2 = await p.evaluate(() => document.querySelector(".assist").getBoundingClientRect().width);
    assert.ok(w2 > w1, `alargou (${w1} → ${w2})`);
    await p.keyboard.press("ArrowRight");
    await p.click(".assist-head [aria-label='Fechar o assistente']");
    await p.context().close();
  });

  test("guia de primeiro uso: 3 passos, pular, Voltar do Android fecha e refazer em Configurações", async () => {
    const p = await page(PHONE, { guia: true });
    await p.goto(`${BASE}/app?tab=ajustes`);
    // Pessoa nova (usuário do CI): o guia abre sozinho no passo 1. Quem já passou por ele (usuário de teste antigo) não vê nada aqui.
    const abriuSozinho = await p.getByRole("dialog").waitFor({ timeout: 4000 }).then(() => true, () => false);
    if (abriuSozinho) {
      assert.match(await p.getByRole("dialog").innerText(), /Passo 1 de 3/);
      await p.getByRole("button", { name: "Pular o guia" }).last().click();
      await p.getByRole("dialog").waitFor({ state: "detached" });
    }
    await p.click("text=Ver o guia de primeiro uso");
    const guia = p.getByRole("dialog");
    await guia.waitFor();
    assert.match(await guia.innerText(), /Passo 1 de 3/);
    await guia.getByRole("button", { name: "Continuar" }).click();
    assert.match(await guia.innerText(), /Passo 2 de 3/);
    await guia.getByRole("button", { name: "Continuar" }).click();
    assert.match(await guia.innerText(), /Passo 3 de 3/);
    // Voltar do Android fecha o guia (uma entrada no histórico).
    await p.goBack();
    await guia.waitFor({ state: "detached" });
    assert.match(p.url(), /\/app/);
    // Pular fecha de novo.
    await p.click("text=Ver o guia de primeiro uso");
    await p.getByRole("button", { name: "Pular o guia" }).last().click();
    await guia.waitFor({ state: "detached" });
    await p.context().close();
  });

  test("3D por voz: peça nova pedida na conversa gera uma vez no Studio vazio", async () => {
    assert.equal(process.env.E2E_3D, "1", "E2E_3D=1 e MODELING_3D_ENABLED=1 no servidor de teste");
    const p = await page(PHONE);
    // IA do 3D simulada (sem custo): o teste confere só o pedido que chega e quantas vezes.
    const pedidos = [];
    await p.route("**/api/3d/generate", async (route) => {
      pedidos.push(JSON.parse(route.request().postData() || "{}"));
      await route.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ scad: "lado = 20; // [5:1:50] Lado (mm)\n$fn = 24;\ncube(lado);" }) });
    });
    await p.goto(`${BASE}/app?tab=hoje`);
    // O cartão confirmado guarda o pedido na sessão e abre o Studio (o mesmo que o ActionCard faz).
    await p.evaluate(() => sessionStorage.setItem("gadu.3d.criar", JSON.stringify({ pedido: "Gancho de parede para chaves", t: Date.now() })));
    await p.goto(`${BASE}/app/3d`);
    await p.waitForFunction(() => document.querySelector("textarea")?.value === "Gancho de parede para chaves");
    await p.waitForTimeout(800);
    assert.equal(pedidos.length, 1, "gera uma vez só");
    assert.equal(pedidos[0].modo, "novo");
    assert.equal(pedidos[0].pedido, "Gancho de parede para chaves");
    assert.equal(await p.evaluate(() => sessionStorage.getItem("gadu.3d.criar")), null, "o pedido é apagado depois de lido");
    await p.reload();
    await p.waitForTimeout(800);
    assert.equal(pedidos.length, 1, "recarregar não gera de novo");
    await p.context().close();
  });

  test("3D Studio no celular: Abrir uma peça salva mostra a prévia, o pedido e as versões", async () => {
    // Precisa do interruptor ligado no servidor (scripts/e2e-auth-local.sh define MODELING_3D_ENABLED=1 e E2E_3D=1).
    assert.equal(process.env.E2E_3D, "1", "E2E_3D=1 e MODELING_3D_ENABLED=1 no servidor de teste");
    const p = await page(PHONE);
    await p.goto(`${BASE}/app/3d`);
    const SCAD1 = "lado = 20; // [5:1:50] Lado do cubo (mm)\n$fn = 24;\ncube(lado);";
    const SCAD2 = "lado = 22; // [5:1:50] Lado do cubo (mm)\n$fn = 24;\ncube(lado);";
    const criado = await p.evaluate(async ({ scad, pedido }) => {
      const r = await fetch("/api/3d/pecas", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ pedido, scad }) });
      const j = await r.json();
      return { ok: r.ok, status: r.status, id: j?.peca?.id, titulo: j?.peca?.titulo };
    }, { scad: SCAD1, pedido: "Um cubo de teste de 20 mm" });
    assert.equal(criado.ok, true, `criar peça: HTTP ${criado.status}`);
    assert.ok(criado.id, "id da peça");
    const versao = await p.evaluate(async ({ id, scad }) => {
      const r = await fetch(`/api/3d/pecas/${id}/versoes`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ modo: "refinar", pedido: "Deixa 2 mm mais alto", scad }) });
      return { ok: r.ok, status: r.status };
    }, { id: criado.id, scad: SCAD2 });
    assert.equal(versao.ok, true, `versão: HTTP ${versao.status}`);

    const aguardarVisivel = (sel) => p.waitForFunction((s) => {
      const el = document.querySelector(s);
      if (!el) return false;
      const r = el.getBoundingClientRect();
      return r.bottom > 40 && r.top < window.innerHeight - 20 && r.width > 0;
    }, sel);

    await p.goto(`${BASE}/app/3d`);
    await p.waitForSelector(".s3d-pecas");
    await p.getByRole("button", { name: `Abrir ${criado.titulo}` }).click();
    await p.waitForSelector("#s3d-peca");
    await p.waitForSelector("#s3d-pedido");
    await p.waitForSelector("#s3d-versoes");
    assert.match(await p.locator("#s3d-pedido").innerText(), /cubo de teste de 20 mm/i);
    assert.match(await p.locator("#s3d-versoes").innerText(), /Versões \(2\)/);
    assert.match(await p.locator("#s3d-versoes").innerText(), /Deixa 2 mm mais alto/);
    await aguardarVisivel("#s3d-peca");

    await p.goto(`${BASE}/app/3d?peca=${criado.id}`);
    await p.waitForSelector("#s3d-peca");
    await p.waitForSelector("#s3d-pedido");
    await p.waitForSelector("#s3d-versoes");
    assert.match(await p.locator("#s3d-pedido").innerText(), /cubo de teste de 20 mm/i);
    assert.match(await p.locator("#s3d-versoes").innerText(), /Versões \(2\)/);
    await aguardarVisivel("#s3d-peca");
    // Veredito único junto do botão de baixar: o cubo de 22 mm passa em tudo depois de montado.
    await p.waitForFunction(() => /Pode imprimir/.test(document.querySelector("#s3d-veredito")?.textContent || ""), null, { timeout: 45_000 });
    await p.getByRole("button", { name: "Abrir no Bambu Studio" }).waitFor();
    await p.context().close();
  });
  test("Investimentos mostra um único aviso de dados e tenta novamente sem trocar de aba", async () => {
    const p = await page(PHONE);
    let falha = true;
    const pedidos = { sugestoes: 0, sinais: 0, cotacoes: 0 };
    const resposta = (chave, dados) => (r) => {
      pedidos[chave]++;
      return r.fulfill(falha ? { status: 503, json: { error: "falha" } } : { json: dados });
    };
    try {
      await p.route("**/api/investimentos/lista", (r) => r.fulfill({ json: { itens: [] } }));
      await p.route("**/api/investimentos/fundos", (r) => r.fulfill({ status: 404, json: {} }));
      await p.route("**/api/investimentos/nota", (r) => r.fulfill({ status: 404, json: {} }));
      await p.route("**/api/investimentos/sugestoes", resposta("sugestoes", {
        base: "acompanhados", indisponiveis: [], fundos: 0,
        itens: [{ tipo: "acao", id: "TEST3", nome: "Papel de teste", acao: "manter", fonte: "Teste",
          horario: "2026-12-03T15:00:00Z", motivos: [], confianca: 60, mudou: false }],
      }));
      await p.route("**/api/investimentos/sinais?*", resposta("sinais", {
        grupo: "acompanhados", referencias: [], itens: [], indisponiveis: [],
      }));
      await p.route("**/api/investimentos", resposta("cotacoes", {
        cotacoes: [{ ticker: "LREN3", preco: 12, dia: 2, horario: "2026-12-03T15:00:00Z", periodos: [], perdaMaxima63: null }],
      }));
      await p.goto(`${BASE}/app?tab=investimentos`);
      const tela = p.locator("#conteudo");
      await tela.getByText("Variação por pregões", { exact: true }).click();
      const aviso = tela.getByRole("alert");
      await aviso.getByText("Alguns dados de mercado estão indisponíveis.", { exact: false }).waitFor();
      await tela.getByText("Cotação indisponível", { exact: true }).first().waitFor();
      await tela.getByText("Calculando as sugestões…", { exact: true }).waitFor({ state: "hidden" });
      await tela.getByText("Calculando sinais…", { exact: true }).waitFor({ state: "hidden" });
      assert.equal(await aviso.count(), 1);
      assert.equal(await tela.getByRole("button", { name: "Tentar de novo", exact: true }).count(), 1);
      falha = false;
      await aviso.getByRole("button", { name: "Tentar de novo" }).click();
      await aviso.waitFor({ state: "hidden" });
      await tela.getByText("TEST3", { exact: true }).waitFor();
      await tela.getByText("R$ 12,00", { exact: true }).waitFor();
      assert.ok(Object.values(pedidos).every((n) => n >= 2), JSON.stringify(pedidos));
      assert.equal(await tela.getByRole("tab", { name: "Acompanhados" }).getAttribute("aria-selected"), "true");
      assert.equal(await overflowX(p), 0);
    } finally {
      await p.context().close();
    }
  });

  test("Investimentos: Minha lista é a primeira aba, busca e inclui por toque, tira com Desfazer e aceita cartão da conversa", async () => {
    const p = await page(PHONE);
    let itens = [{ id: "00000000-0000-4000-8000-0000000000c1", ticker: "LREN3", nome: "Lojas Renner", mercado: "B3", created_at: "2026-11-30T00:00:00Z" }];
    const escritas = [];
    const sinal = (ticker, nome, mercado) => ({ ticker, nome, mercado, moeda: mercado === "B3" ? "BRL" : "USD", fonte: "Yahoo Finance", preco: 10, horario: new Date().toISOString(), variacaoDia: 0.01, sinal: "manter", nota: 0, confianca: 40, motivos: ["Teste."], analistas: [], indicadores: {}, grafico: { precos: [], sma200: [] }, backtest: null });
    await p.route("**/api/investimentos/sinais?*", (r) => {
      const grupo = new URL(r.request().url()).searchParams.get("grupo");
      const lista = grupo === "lista" ? itens.map((i) => sinal(i.ticker, i.nome, i.mercado)) : [];
      return r.fulfill({ json: { grupo, aviso: "", fundamentos: "Sem dados fundamentais: o estudo usa só preços.", referencias: [], itens: lista, indisponiveis: [] } });
    });
    await p.route("**/api/investimentos", (r) => r.fulfill({ status: 503, json: { error: "fonte_desligada" } }));
    await p.route("**/api/investimentos/lista/buscar?*", (r) => r.fulfill({ json: { itens: [{ ticker: "ABEV3", nome: "Ambev de teste", mercado: "B3" }] } }));
    await p.route("**/api/investimentos/lista", async (r) => {
      if (r.request().method() === "POST") {
        const { ticker } = r.request().postDataJSON();
        escritas.push(`POST ${ticker}`);
        const item = { id: `00000000-0000-4000-8000-0000000000${String(10 + itens.length)}`, ticker, nome: ticker === "ABEV3" ? "Ambev de teste" : ticker, mercado: /\d$/.test(ticker) ? "B3" : "EUA" };
        itens = [...itens, item];
        return r.fulfill({ status: 201, json: { item } });
      }
      return r.fulfill({ json: { itens, max: 30 } });
    });
    await p.route("**/api/investimentos/lista/0000*", async (r) => {
      const id = r.request().url().split("/").at(-1);
      escritas.push(`DELETE ${id}`);
      const item = itens.find((i) => i.id === id);
      itens = itens.filter((i) => i.id !== id);
      await r.fulfill(item ? { json: { item } } : { status: 404, json: { error: "not_found" } });
    });
    await p.goto(`${BASE}/app?tab=investimentos`);
    const abas = p.getByRole("tab");
    await p.getByRole("tab", { name: "Minha lista" }).waitFor();
    assert.equal(await abas.first().innerText(), "Minha lista", "primeira aba com a lista cheia");
    assert.equal(await p.getByRole("tab", { name: "Minha lista" }).getAttribute("aria-selected"), "true");
    await p.getByRole("heading", { name: "LREN3" }).waitFor();
    await p.getByLabel("Buscar ação por código ou nome").fill("ambev");
    await p.getByRole("button", { name: "Buscar", exact: true }).click();
    await p.getByRole("button", { name: "Incluir ABEV3 na minha lista" }).click();
    await p.getByText("ABEV3 (Ambev de teste) entrou na sua lista.").waitFor();
    await p.getByRole("heading", { name: "ABEV3" }).waitFor();
    assert.deepEqual(escritas, ["POST ABEV3"]);
    await p.getByRole("button", { name: "Tirar LREN3 da minha lista" }).click();
    await p.getByText("LREN3 saiu da sua lista.").waitFor();
    await p.getByRole("button", { name: "Desfazer" }).click();
    await p.getByRole("button", { name: "Tirar LREN3 da minha lista" }).waitFor();
    assert.deepEqual(escritas, ["POST ABEV3", "DELETE 00000000-0000-4000-8000-0000000000c1", "POST LREN3"]);
    assert.equal(await overflowX(p), 0, "sem rolagem lateral a 390 px");
    assert.deepEqual(await smallTargets(p), [], "alvos de 44 px");

    // Pela conversa: o cartão só grava depois do toque, e o Desfazer tira de novo.
    const card = { kind: "invest_lista_adicionar", ticker: "NVDA", nome: "Nvidia", mercado: "EUA" };
    await p.route("**/api/chat", (r) => r.fulfill({
      contentType: "application/x-ndjson",
      body: [{ t: "delta", text: "Preparei, é só confirmar." }, { t: "acoes", items: [card] }, { t: "done", memories: 0 }].map((x) => JSON.stringify(x)).join("\n") + "\n",
    }));
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.fill("#msg", "acompanha a Nvidia");
    await p.click(".chat-form [aria-label=Enviar]");
    const conversa = p.locator("#conteudo");
    const incluir = conversa.getByRole("button", { name: "Incluir", exact: true });
    await incluir.waitFor();
    await conversa.getByText("NVDA · Nvidia").waitFor();
    assert.equal(escritas.length, 3, "nada gravado antes de confirmar");
    await incluir.click();
    await conversa.getByText("Incluído na sua lista", { exact: true }).waitFor();
    assert.equal(escritas[3], "POST NVDA");
    await p.getByRole("button", { name: "Desfazer" }).first().click();
    await p.waitForTimeout(500);
    assert.match(escritas[4] ?? "", /^DELETE /, "Desfazer tira o papel incluído");
    await p.context().close();
  });

  test("Financeiro pela conversa: lançar os fixos do mês num cartão só, nada gravado antes do toque, e Desfazer", async () => {
    const p = await page(PHONE);
    const card = { kind: "fixos_lancar", ano: 2026, mes: 12, itens: [{ itemId: "00000000-0000-4000-8000-0000000000f1", nome: "Luz de teste", valor: 180.5 }, { itemId: "00000000-0000-4000-8000-0000000000f2", nome: "Internet de teste", valor: 100 }], jaLancados: 1 };
    await p.route("**/api/chat", (r) => r.fulfill({
      contentType: "application/x-ndjson",
      body: [{ t: "delta", text: "Preparei as contas fixas." }, { t: "acoes", items: [card] }, { t: "done", memories: 0 }].map((x) => JSON.stringify(x)).join("\n") + "\n",
    }));
    const puts = [];
    await p.route("**/api/finance/itens/*/mes", async (r) => { puts.push({ url: r.request().url(), body: r.request().postDataJSON() }); await r.fulfill({ json: { ok: true, atualizados: [] } }); });
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.fill("#msg", "lança os fixos de dezembro");
    await p.click(".chat-form [aria-label=Enviar]");
    const conversa = p.locator("#conteudo");
    const lancar = conversa.getByRole("button", { name: "Lançar todas" });
    await lancar.waitFor();
    await conversa.getByText("Luz de teste R$ 180,50 · Internet de teste R$ 100,00").waitFor();
    await conversa.getByText(/Total R\$ 280,50 · dezembro de 2026 · em aberto · 1 já estava lançada/).waitFor();
    assert.equal(puts.length, 0, "nada gravado antes de confirmar");
    assert.equal(await overflowX(p), 0, "sem rolagem lateral a 390 px");
    await lancar.click();
    await conversa.getByText("Contas lançadas", { exact: true }).waitFor();
    assert.deepEqual(puts.map((x) => x.body), [
      { ano: 2026, mes: 12, valor: 180.5, escopo: "mes", origem: "conversa" },
      { ano: 2026, mes: 12, valor: 100, escopo: "mes", origem: "conversa" },
    ]);
    await p.getByRole("button", { name: "Desfazer" }).first().click();
    await p.waitForTimeout(500);
    assert.deepEqual(puts.slice(2).map((x) => x.body), [{ ano: 2026, mes: 12, valor: 0, origem: "conversa" }, { ano: 2026, mes: 12, valor: 0, origem: "conversa" }], "Desfazer tira do mês só as que o cartão lançou");
    await p.context().close();
  });

  test("Financeiro na tela: contas fixas para lançar e gasto a confirmar, no celular", async () => {
    const p = await page(PHONE);
    const resumo = { ano: 2026, mes: 12, receitas: 0, recebido: 0, aReceber: 0, contas: { total: 0, pago: 0, aberto: 0, qtd: 0, qtdPagas: 0 }, diaADia: { total: 37, qtd: 1, porCategoria: [{ categoria: "Outros", total: 37, qtd: 1 }] }, credito: { total: 0, qtd: 0, naFatura: false }, cartao: null, despesas: 37, pagoTotal: 37, aPagar: 0, pctPago: 100, sobra: -37, sobraRealizada: -37, avisos: [] };
    const itemFixo = { id: "00000000-0000-4000-8000-0000000000f1", tipo: "despesa", grupo: "Moradia", nome: "Luz de teste", nota: null, ordem: 0, dia: 10, dia_estimado: false, movivel: false, nao_caixa: false, cartao_id: null, segue_id: null, mes: null };
    await p.route("**/api/finance/resumo?*", (r) => r.fulfill({ json: {
      enabled: true, ano: 2026, mes: 12, config: { dia_adiantamento: 15, dia_restante: 1, adiantamento_pct: 0, receita_principal_id: null, cartao_principal_id: null }, configSalva: false,
      itens: [itemFixo], gastos: [{ id: "00000000-0000-4000-8000-0000000000a1", ano: 2026, mes: 12, dia: 3, valor: 37, categoria: "Outros", descricao: "Loja de teste (a confirmar)", meio: "pix", origem: "conversa" }],
      resumo, previsao: null, registro: false,
      fixos: { alvo: { ano: 2026, mes: 12 }, itens: [{ itemId: itemFixo.id, nome: "Luz de teste", grupo: "Moradia", valor: 180.5, de: { ano: 2026, mes: 11 } }], jaLancados: 0 },
    } }));
    await p.route("**/api/finance/ano?*", (r) => r.fulfill({ json: { porMes: [] } }));
    await p.route("**/api/finance/tetos*", (r) => r.fulfill({ json: { tetos: [] } }));
    const escritas = [];
    await p.route("**/api/finance/itens/*/mes", async (r) => { escritas.push(r.request().postDataJSON()); await r.fulfill({ json: { ok: true } }); });
    await p.route("**/api/finance/gastos/*", async (r) => { escritas.push(r.request().postDataJSON()); await r.fulfill({ json: { gasto: {} } }); });
    await p.goto(`${BASE}/app?tab=financeiro`);
    await p.getByRole("heading", { name: "Lançar contas fixas" }).waitFor();
    await p.getByRole("button", { name: "Lançar Luz de teste, R$ 180,50" }).click();
    await p.waitForTimeout(300);
    assert.deepEqual(escritas[0], { ano: 2026, mes: 12, valor: 180.5, escopo: "mes", origem: "tela" });
    await p.getByRole("tab", { name: "Dia a dia" }).click();
    await p.getByText("1 gasto a confirmar", { exact: false }).waitFor();
    await p.getByRole("button", { name: /Confirmar gasto de R\$ 37,00/ }).click();
    await p.waitForTimeout(300);
    assert.deepEqual(escritas[1], { descricao: "Loja de teste" }, "confirmar tira só a marca");
    assert.equal(await overflowX(p), 0, "sem rolagem lateral a 390 px");
    await p.context().close();
  });

  test("Regras de classificação pela conversa: cartão, nada gravado antes do toque, e Desfazer", async () => {
    const p = await page(PHONE);
    const card = { kind: "regra", termo: "uber", categoria: "Transporte", anterior: null, remover: false };
    await p.route("**/api/chat", (r) => r.fulfill({
      contentType: "application/x-ndjson",
      body: [{ t: "delta", text: "Preparei, é só confirmar." }, { t: "acoes", items: [card] }, { t: "done", memories: 0 }].map((x) => JSON.stringify(x)).join("\n") + "\n",
    }));
    const pedidos = [];
    await p.route("**/api/finance/regras*", async (r) => {
      pedidos.push({ metodo: r.request().method(), url: r.request().url(), body: r.request().postDataJSON() });
      await r.fulfill({ json: r.request().method() === "PUT" ? { regra: { id: "r1", termo: "uber", categoria: "Transporte" }, anterior: null } : { ok: true } });
    });
    await p.goto(`${BASE}/app?tab=conversa`);
    await p.fill("#msg", "Uber é sempre transporte");
    await p.click(".chat-form [aria-label=Enviar]");
    const conversa = p.locator("#conteudo");
    const salvar = conversa.getByRole("button", { name: "Salvar regra" });
    await salvar.waitFor();
    await conversa.getByText("Uber → Transporte").waitFor();
    assert.equal(pedidos.filter((x) => x.metodo !== "GET").length, 0, "nada gravado antes de confirmar");
    assert.equal(await overflowX(p), 0, "sem rolagem lateral a 390 px");
    await salvar.click();
    await conversa.getByText("Regra salva", { exact: true }).waitFor();
    assert.deepEqual(pedidos.filter((x) => x.metodo === "PUT").map((x) => x.body), [{ termo: "uber", categoria: "Transporte" }]);
    await p.getByRole("button", { name: "Desfazer" }).first().click();
    await p.waitForTimeout(500);
    assert.ok(pedidos.some((x) => x.metodo === "DELETE" && /termo=uber/.test(x.url)), "Desfazer apaga a regra nova");
    await p.context().close();
  });

  test("Regras de classificação na tela: lista, categoria pela regra ao lançar e 'Sempre classificar…?' ao confirmar (celular)", async () => {
    const p = await page(PHONE);
    const resumo = { ano: 2026, mes: 12, receitas: 0, recebido: 0, aReceber: 0, contas: { total: 0, pago: 0, aberto: 0, qtd: 0, qtdPagas: 0 }, diaADia: { total: 22, qtd: 1, porCategoria: [{ categoria: "Mercado", total: 22, qtd: 1 }] }, credito: { total: 0, qtd: 0, naFatura: false }, cartao: null, despesas: 22, pagoTotal: 22, aPagar: 0, pctPago: 100, sobra: -22, sobraRealizada: -22, avisos: [] };
    await p.route("**/api/finance/resumo?*", (r) => r.fulfill({ json: {
      enabled: true, ano: 2026, mes: 12, config: { dia_adiantamento: 15, dia_restante: 1, adiantamento_pct: 0, receita_principal_id: null, cartao_principal_id: null }, configSalva: false,
      itens: [], gastos: [{ id: "00000000-0000-4000-8000-0000000000b1", ano: 2026, mes: 12, dia: 3, valor: 22, categoria: "Mercado", descricao: "Padaria de teste (a confirmar)", meio: "pix", origem: "conversa" }],
      resumo, previsao: null, registro: false,
    } }));
    await p.route("**/api/finance/ano?*", (r) => r.fulfill({ json: { porMes: [] } }));
    await p.route("**/api/finance/tetos*", (r) => r.fulfill({ json: { tetos: [] } }));
    const escritas = [];
    await p.route("**/api/finance/gastos/*", async (r) => { escritas.push({ url: r.request().url(), body: r.request().postDataJSON() }); await r.fulfill({ json: { gasto: {} } }); });
    await p.route("**/api/finance/regras*", async (r) => {
      const m = r.request().method();
      if (m === "GET") return r.fulfill({ json: { ativo: true, max: 100, regras: [{ id: "r1", termo: "uber", categoria: "Transporte" }] } });
      escritas.push({ metodo: m, url: r.request().url(), body: r.request().postDataJSON() });
      return r.fulfill({ json: m === "PUT" ? { regra: { id: "r2", termo: "padaria", categoria: "Mercado" }, anterior: null } : { ok: true, anterior: "Transporte" } });
    });
    await p.goto(`${BASE}/app?tab=financeiro`);
    await p.getByRole("tab", { name: "Dia a dia" }).click();
    await p.getByRole("heading", { name: "Regras de classificação" }).waitFor();
    await p.getByRole("button", { name: "Remover a regra Uber → Transporte" }).waitFor();
    // Lançar: a descrição com o termo escolhe a categoria e mostra a regra, sem gravar nada.
    await p.getByPlaceholder("Ex.: mercado do bairro").fill("Uber para o centro");
    await p.getByText("Categoria pela regra “Uber → Transporte”.").waitFor();
    assert.equal(await p.getByRole("button", { name: "Transporte", exact: true }).getAttribute("aria-pressed"), "true");
    assert.equal(escritas.length, 0, "nada gravado só por digitar");
    // Confirmar um gasto a confirmar oferece a regra; "Sim, sempre" grava pela rota.
    await p.getByRole("button", { name: /Confirmar gasto de R\$ 22,00/ }).click();
    await p.getByText("Sempre classificar “Padaria” como Mercado?").waitFor();
    assert.deepEqual(escritas[0].body, { descricao: "Padaria de teste" });
    await p.getByRole("button", { name: "Sim, sempre" }).click();
    await p.getByText("Regra salva: Padaria entra em Mercado.").waitFor();
    assert.equal(escritas[1].metodo, "PUT");
    assert.deepEqual(escritas[1].body, { termo: "padaria", categoria: "Mercado" });
    // Remover uma regra da lista.
    await p.getByRole("button", { name: "Remover a regra Uber → Transporte" }).click();
    await p.waitForTimeout(300);
    assert.ok(escritas.some((x) => x.metodo === "DELETE" && /termo=uber/.test(x.url)));
    assert.equal(await overflowX(p), 0, "sem rolagem lateral a 390 px");
    await p.context().close();
  });

  test("ajustes: uso por tipo com teto, quanto falta, minutos de áudio e 3 meses (celular)", async () => {
    const p = await page(PHONE);
    const pedidos = [];
    await p.route("**/api/usage/detalhe?*", (r) => { pedidos.push(r.request().url()); return r.fulfill({ json: {
      mes: "2026-11", gasto: 1.25, teto: 5, reservado: 0.25, falta: 3.5, completo: true,
      tipos: [
        { tipo: "chat", rotulo: "Conversa", custo: 1.2, vezes: 12 },
        { tipo: "transcribe", rotulo: "Transcrição", custo: 0.0042, vezes: 3, segundos: 150 },
      ],
      meses: [
        { mes: "2026-11", rotulo: "nov/2026", custo: 1.25, vezes: 15 },
        { mes: "2026-10", rotulo: "out/2026", custo: 0, vezes: 0 },
        { mes: "2026-09", rotulo: "set/2026", custo: 0.5, vezes: 1 },
      ],
    } }); });
    await p.goto(`${BASE}/app?tab=ajustes`);
    const card = p.locator(".uso-det");
    await card.getByRole("heading", { name: "Seu uso por tipo" }).waitFor();
    await card.getByRole("img", { name: /Teto de nov\/2026.*1,50.*5,00.*30%/ }).waitFor();
    await card.getByText(/Falta: US\$ 3,50/).waitFor();
    await card.getByText("12 mensagens").waitFor();
    await card.getByText("3 min de áudio").waitFor();
    await card.getByText("US$ 0,0042").waitFor();
    await card.getByText("out/2026").waitFor();
    assert.match(pedidos[0], /meses=3/);
    assert.equal(await overflowX(p), 0, "sem rolagem lateral a 390 px");
    await p.context().close();
  });

  test("administração: consumo por pessoa só para admin, ordenado e com % do teto", async () => {
    const p = await page(PHONE);
    await p.route("**/api/admin/people", (r) => r.fulfill({ json: { people: [], invites: [] } }));
    await p.route("**/api/admin/saude", (r) => r.fulfill({ json: { ligado: false, disponivel: false } }));
    await p.route("**/api/admin/consumo?*", (r) => r.fulfill({ json: {
      mes: "2026-11", total: 2.5, tetoFonte: "servidor", completo: true,
      pessoas: [
        { id: "a", nome: "Pessoa de teste A", email: "a@exemplo.test", custo: 2, teto: 2.5, tetoProprio: false, pct: 80,
          tipos: [{ tipo: "chat", rotulo: "Conversa", custo: 2, vezes: 4 }], motores: [{ motor: "modelo-teste", provedor: "gateway", custo: 2, vezes: 4 }] },
        { id: "b", nome: "Pessoa de teste B", email: "b@exemplo.test", custo: 0.5, teto: 20, tetoProprio: false, pct: 3, tipos: [], motores: [] },
      ],
    } }));
    await p.goto(`${BASE}/app?tab=admin`);
    const painel = p.locator("#adm-consumo");
    if (process.env.E2E_ADMIN === "1") {
      await painel.waitFor();
      const nomes = await painel.locator(".adm-consumo .t").allInnerTexts();
      assert.deepEqual(nomes.slice(0, 2), ["Pessoa de teste A", "Pessoa de teste B"]);
      await painel.getByText("80%").waitFor();
      await painel.getByText(/padrão do servidor/).waitFor();
      await painel.getByText("Pessoa de teste A").click();
      await painel.getByText("modelo-teste").waitFor();
      assert.equal(await overflowX(p), 0, "sem rolagem lateral a 390 px");
    } else {
      // Pessoa comum: ?tab=admin cai em Configurações e o painel nem aparece.
      await p.getByRole("heading", { name: "Seu uso por tipo" }).waitFor();
      assert.equal(await painel.count(), 0);
    }
    await p.context().close();
  });

  test("administração: mudar o teto de uma pessoa, com confirmação e volta ao padrão", async () => {
    const p = await page(PHONE);
    const patches = [];
    let tetoB = { teto: 20, tetoProprio: false };
    await p.route("**/api/admin/people", (r) => r.fulfill({ json: { people: [], invites: [] } }));
    await p.route("**/api/admin/saude", (r) => r.fulfill({ json: { ligado: false, disponivel: false } }));
    await p.route("**/api/admin/consumo**", async (r) => {
      const req = r.request();
      if (req.method() === "PATCH") {
        const body = req.postDataJSON();
        patches.push(body);
        tetoB = body.limite === null ? { teto: 20, tetoProprio: false } : { teto: body.limite, tetoProprio: true };
        return r.fulfill({ json: { ok: true, userId: body.userId, ...tetoB } });
      }
      return r.fulfill({ json: {
        mes: "2026-11", total: 0.5, tetoFonte: "banco", completo: true,
        pessoas: [{ id: "00000000-0000-4000-8000-0000000000b2", nome: "Pessoa de teste B", email: "b@exemplo.test", custo: 0.5, ...tetoB,
          pct: Math.round((0.5 / tetoB.teto) * 100), tipos: [], motores: [] }],
      } });
    });
    await p.goto(`${BASE}/app?tab=admin`);
    const painel = p.locator("#adm-consumo");
    if (process.env.E2E_ADMIN === "1") {
      await painel.waitFor();
      assert.equal(await painel.getByText(/padrão do servidor/).count(), 0, "função do banco existe: sem o aviso do servidor");
      await painel.getByText(/· padrão/).waitFor();
      await painel.getByText("Pessoa de teste B").click();
      await painel.getByRole("button", { name: "Mudar teto" }).click();
      const campo = painel.getByLabel(/Novo teto do mês/);
      await campo.fill("1,234");
      assert.ok(await painel.getByRole("button", { name: "Salvar" }).isDisabled(), "3 casas não salva");
      await campo.fill("7,50");
      await painel.getByRole("button", { name: "Salvar" }).click();
      await painel.getByText("Mudar o teto de Pessoa de teste B para US$ 7,50?").waitFor();
      assert.equal(patches.length, 0, "nada gravado antes de confirmar");
      await painel.getByRole("button", { name: "Sim, mudar" }).click();
      await painel.getByText(/· teto próprio/).waitFor();
      assert.deepEqual(patches[0], { userId: "00000000-0000-4000-8000-0000000000b2", limite: 7.5 });
      const altura = await painel.getByRole("button", { name: "Mudar teto" }).evaluate((el) => el.getBoundingClientRect().height);
      assert.ok(altura >= 44, `botão com 44 px (${altura})`);
      await painel.getByRole("button", { name: "Mudar teto" }).click();
      await painel.getByRole("button", { name: "Voltar ao padrão" }).click();
      await painel.getByText("Voltar o teto de Pessoa de teste B ao padrão?").waitFor();
      await painel.getByRole("button", { name: "Sim, mudar" }).click();
      await painel.getByText(/· padrão/).waitFor();
      assert.deepEqual(patches[1], { userId: "00000000-0000-4000-8000-0000000000b2", limite: null });
      assert.equal(await overflowX(p), 0, "sem rolagem lateral a 390 px");
    } else {
      assert.equal(await painel.count(), 0);
    }
    await p.context().close();
  });
});
