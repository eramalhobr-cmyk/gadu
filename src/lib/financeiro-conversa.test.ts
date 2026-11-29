// Fase Conversa do Financeiro: validação das ações, resolução só entre os itens da própria pessoa, cartões e perguntas faladas.
import assert from "node:assert/strict";
import { test } from "node:test";
import { validAcao } from "./acoes.ts";
import { resolveAcoes } from "./acoes-resolver.ts";
import { actionQuestion, describe, type ChatAction } from "./chat-actions.ts";
import { ferramentaDaAcao } from "./agentes/ferramentas.ts";

const NOW = Date.parse("2026-11-27T10:00:00-03:00");
const U = "u1";

// Banco falso: devolve as linhas que batem com eq/in e guarda os filtros (toda leitura precisa filtrar por user_id).
function fakeDb(tables: Record<string, Record<string, unknown>[]>) {
  const calls: { table: string; filters: [string, unknown][] }[] = [];
  return {
    calls,
    from(table: string) {
      const filters: [string, unknown][] = [];
      calls.push({ table, filters });
      const q = {
        select: () => q, order: () => q, limit: () => q, maybeSingle: () => Promise.resolve({ data: null, error: null }),
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        in: (k: string, v: unknown[]) => { filters.push([k, v]); return q; },
        then: (res: (v: unknown) => void) => res({ error: null, data: (tables[table] ?? []).filter((r) => filters.every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : r[k] === v))) }),
      };
      return q;
    },
  };
}
const item = (id: string, nome: string, user_id = U, tipo = "despesa", ordem = 0) => ({ id, tipo, grupo: "Moradia", nome, nota: null, ordem, dia: 10, dia_estimado: false, movivel: false, nao_caixa: false, cartao_id: null, segue_id: null, user_id });
const mes = (item_id: string, ano: number, m: number, valor: number, pago = false, user_id = U) => ({ item_id, ano, mes: m, valor, pago, via_reserva: false, nota: null, user_id });
const base = () => fakeDb({
  fin_itens: [item("luz", "Luz", U, "despesa", 1), item("net", "Internet", U, "despesa", 2), item("sal", "Salário", U, "receita"), item("cond", "Condomínio", U, "despesa", 3), item("x", "Luz da casa de praia", "outra")],
  fin_item_meses: [
    mes("luz", 2026, 10, 170, true), mes("luz", 2026, 11, 180.5), mes("net", 2026, 11, 100, true), mes("sal", 2026, 11, 5000),
    mes("cond", 2026, 9, 600, true), mes("x", 2026, 11, 999, false, "outra"), mes("x", 2026, 12, 999, false, "outra"),
  ],
  fin_gastos: [
    { id: "g1", ano: 2026, mes: 11, dia: 20, valor: 37, categoria: "Outros", descricao: "Loja nova (a confirmar)", meio: "pix", origem: "conversa", user_id: U },
    { id: "g2", ano: 2026, mes: 11, dia: 21, valor: 12, categoria: "Mercado", descricao: "feira", meio: "pix", origem: "manual", user_id: U },
  ],
});

test("validação: conta_paga com mês e valor; lançar fixos; confirmar gasto; tudo é da ferramenta Finanças", () => {
  assert.deepEqual(validAcao({ tipo: "conta_paga", conta: "luz" }, NOW), { tipo: "conta_paga", conta: "luz" }, "sem mês continua igual");
  assert.deepEqual(validAcao({ tipo: "conta_paga", conta: "luz", mes: "novembro", valor: "210,50" }, NOW), { tipo: "conta_paga", conta: "luz", ano: 2026, mes: 11, valor: 210.5 });
  assert.deepEqual(validAcao({ tipo: "conta_paga", conta: "luz", mes: 13, valor: -1 }, NOW), { tipo: "conta_paga", conta: "luz" }, "mês e valor inválidos somem");
  assert.deepEqual(validAcao({ tipo: "conta_desmarcar", conta: "luz", mes: 1 }, NOW), { tipo: "conta_desmarcar", conta: "luz", ano: 2027, mes: 1 });
  assert.deepEqual(validAcao({ tipo: "conta_lancar_fixos", mes: 12, exceto: ["faxina", ""], separado: true }, NOW), { tipo: "conta_lancar_fixos", ano: 2026, mes: 12, exceto: ["faxina"], separado: true });
  assert.deepEqual(validAcao({ tipo: "conta_lancar_fixos" }, NOW), { tipo: "conta_lancar_fixos" });
  assert.deepEqual(validAcao({ tipo: "gasto_confirmar", gasto: "loja", categoria: "mercado" }, NOW), { tipo: "gasto_confirmar", gasto: "loja", categoria: "Mercado" });
  assert.deepEqual(validAcao({ tipo: "conta_paga", conta: "luz", auto: true }, NOW), { tipo: "conta_paga", conta: "luz" }, "o modelo não marca auto");
  for (const t of ["conta_paga", "conta_lancar_fixos", "gasto_confirmar"] as const) assert.equal(ferramentaDaAcao(t), "financas");
});

test("conta paga de outro mês: acha a conta da pessoa naquele mês; valor diferente mostra antes e depois", async () => {
  const db = base();
  const r = await resolveAcoes(db, U, [{ tipo: "conta_paga", conta: "luz", ano: 2026, mes: 11, valor: 210 }], { goals: true, finance: true, now: NOW });
  assert.deepEqual(r.actions, [{ kind: "conta_paga", itemId: "luz", nome: "Luz", valor: 210, ano: 2026, mes: 11, antes: 180.5 }]);
  assert.ok(db.calls.every((c) => c.filters.some(([k, v]) => k === "user_id" && v === U)), "toda leitura filtra por user_id");
});

test("conta paga num mês sem valor: usa o último valor (lança já pago) ou pede o valor; já paga avisa", async () => {
  const r = await resolveAcoes(base(), U, [{ tipo: "conta_paga", conta: "luz", ano: 2026, mes: 12 }, { tipo: "conta_paga", conta: "internet" }], { goals: true, finance: true, now: NOW });
  assert.deepEqual(r.actions, [{ kind: "conta_paga", itemId: "luz", nome: "Luz", valor: 180.5, ano: 2026, mes: 12, antes: null }]);
  assert.match(r.misses.join(" "), /Internet" já está marcada como paga neste mês/);
  const r2 = await resolveAcoes(base(), U, [{ tipo: "conta_paga", conta: "condomínio", ano: 2027, mes: 3 }], { goals: true, finance: true, now: NOW });
  assert.equal(r2.actions.length, 0);
  assert.match(r2.misses[0], /não tem valor em março de 2027/);
});

test("conta paga reconhecida por regra: sem achar a conta e sem valor, fica em silêncio; com valor, avisa; nunca acha a de outra pessoa", async () => {
  const r = await resolveAcoes(base(), U, [{ tipo: "conta_paga", conta: "almoço", auto: true }], { goals: true, finance: true, now: NOW });
  assert.deepEqual(r, { actions: [], misses: [] });
  const r2 = await resolveAcoes(base(), U, [{ tipo: "conta_paga", conta: "casa de praia", valor: 999, auto: true }], { goals: true, finance: true, now: NOW });
  assert.equal(r2.actions.length, 0, "a conta de outra pessoa não aparece");
  assert.match(r2.misses[0], /Se foi um gasto do dia a dia/);
  const off = await resolveAcoes(base(), U, [{ tipo: "conta_paga", conta: "luz" }, { tipo: "conta_lancar_fixos" }], { goals: true, finance: false, now: NOW });
  assert.deepEqual(off, { actions: [], misses: [] }, "Finanças desligado: nada");
});

test("lançar fixos: um cartão com as contas sem valor no mês; exceções; um por um; nada a lançar", async () => {
  const r = await resolveAcoes(base(), U, [{ tipo: "conta_lancar_fixos", ano: 2026, mes: 12 }], { goals: true, finance: true, now: NOW });
  assert.deepEqual(r.actions, [{ kind: "fixos_lancar", ano: 2026, mes: 12, itens: [{ itemId: "luz", nome: "Luz", valor: 180.5 }, { itemId: "net", nome: "Internet", valor: 100 }, { itemId: "cond", nome: "Condomínio", valor: 600 }], jaLancados: 0 }]);
  const r2 = await resolveAcoes(base(), U, [{ tipo: "conta_lancar_fixos", ano: 2026, mes: 12, exceto: ["condominio"], separado: true }], { goals: true, finance: true, now: NOW });
  assert.deepEqual(r2.actions.map((a) => (a as Extract<ChatAction, { kind: "fixos_lancar" }>).itens.map((i) => i.nome)), [["Luz"], ["Internet"]]);
  const r3 = await resolveAcoes(base(), U, [{ tipo: "conta_lancar_fixos", ano: 2026, mes: 12, itens: ["internet"] }], { goals: true, finance: true, now: NOW });
  assert.deepEqual((r3.actions[0] as Extract<ChatAction, { kind: "fixos_lancar" }>).itens.map((i) => i.itemId), ["net"]);
  const r4 = await resolveAcoes(base(), U, [{ tipo: "conta_lancar_fixos", ano: 2026, mes: 11 }], { goals: true, finance: true, now: NOW });
  assert.deepEqual(r4.actions, [{ kind: "fixos_lancar", ano: 2026, mes: 11, itens: [{ itemId: "cond", nome: "Condomínio", valor: 600 }], jaLancados: 2 }], "novembro já tem luz e internet; o condomínio de setembro está na janela");
  const r5 = await resolveAcoes(base(), U, [{ tipo: "conta_lancar_fixos", ano: 2026, mes: 10 }, { tipo: "conta_lancar_fixos", ano: 2027, mes: 6 }], { goals: true, finance: true, now: NOW });
  assert.deepEqual(r5.actions.map((a) => (a as Extract<ChatAction, { kind: "fixos_lancar" }>).itens.map((i) => i.nome)), [["Condomínio"]]);
  assert.match(r5.misses.join(" "), /Não achei contas fixas com valor nos meses anteriores para lançar em junho de 2027/);
});

test("lançar fixos: termo bloqueado fica de fora com aviso", async () => {
  const r = await resolveAcoes(base(), U, [{ tipo: "conta_lancar_fixos", ano: 2026, mes: 12 }], { goals: true, finance: true, now: NOW, blocked: (t) => /condom/i.test(t) });
  assert.deepEqual((r.actions[0] as Extract<ChatAction, { kind: "fixos_lancar" }>).itens.map((i) => i.nome), ["Luz", "Internet"]);
  assert.match(r.misses.join(" "), /regra de privacidade/);
});

test("confirmar gasto a confirmar: acha só entre os marcados, tira a marca e troca a categoria", async () => {
  const r = await resolveAcoes(base(), U, [{ tipo: "gasto_confirmar", gasto: "", categoria: "Lazer" }, { tipo: "gasto_confirmar", gasto: "feira", categoria: null }], { goals: true, finance: true, now: NOW });
  assert.deepEqual(r.actions, [{ kind: "gasto_confirmar", id: "g1", valor: 37, data: "2026-11-20", descricao: "Loja nova", descricaoAntes: "Loja nova (a confirmar)", categoria: "Lazer", categoriaAntes: "Outros" }]);
  assert.match(r.misses.join(" "), /Não achei o gasto "feira" entre os a confirmar/);
});

test("cartões e perguntas faladas", () => {
  const now = new Date(NOW);
  const paga: ChatAction = { kind: "conta_paga", itemId: "luz", nome: "Luz", valor: 210, ano: 2026, mes: 10, antes: 180.5 };
  assert.equal(describe(paga, now).detail, "R$ 180,50 → R$ 210,00 · 10/2026");
  assert.equal(actionQuestion(paga, now), "Marco a conta Luz de outubro, de 210 reais, como paga?");
  const nova: ChatAction = { kind: "conta_paga", itemId: "luz", nome: "Luz", valor: 90, ano: 2026, mes: 11, antes: null };
  assert.equal(describe(nova, now).detail, "R$ 90,00 (lança o valor no mês) · 11/2026");
  assert.equal(actionQuestion(nova, now), "Marco a conta Luz, de 90 reais, como paga?");
  const fixos: ChatAction = { kind: "fixos_lancar", ano: 2026, mes: 12, itens: [{ itemId: "a", nome: "Luz", valor: 180.5 }, { itemId: "b", nome: "Internet", valor: 100 }], jaLancados: 1 };
  const v = describe(fixos, now);
  assert.equal(v.proposed, "Lançar 2 contas fixas?");
  assert.equal(v.confirm, "Lançar todas");
  assert.equal(v.title, "Luz R$ 180,50 · Internet R$ 100,00");
  assert.equal(v.detail, "Total R$ 280,50 · dezembro de 2026 · em aberto · 1 já estava lançada");
  assert.match(actionQuestion(fixos, now), /^Lanço 2 contas fixas em dezembro de 2026, somando .+: Luz, Internet\?$/);
  const um: ChatAction = { ...fixos, itens: [fixos.itens[0]], jaLancados: 0 };
  assert.equal(describe(um, now).confirm, "Lançar");
  assert.match(actionQuestion(um, now), /^Lanço a conta Luz, de .+, em dezembro de 2026\?$/);
  const conf: ChatAction = { kind: "gasto_confirmar", id: "g1", valor: 37, data: "2026-11-20", descricao: "Loja nova", descricaoAntes: "Loja nova (a confirmar)", categoria: "Lazer", categoriaAntes: "Outros" };
  assert.equal(describe(conf, now).detail, "20/11 · Outros → Lazer · sai de \"a confirmar\"");
  assert.match(actionQuestion(conf, now), /^Confirmo o gasto de .+, Loja nova, como Lazer\?$/);
});
