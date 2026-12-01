import assert from "node:assert/strict";
import { test } from "node:test";
import {
  aplicarRegra, carregarRegras, casarRegra, completarRegra, financeRegrasEnabled, MAX_REGRAS, normalizarTermo, normTexto,
  pedidoRegra, rotuloRegra, sugerirTermo, sugestaoRegra, type Regra,
} from "./regras.ts";
import { validAcao } from "../acoes.ts";
import { resolveAcoes } from "../acoes-resolver.ts";
import { actionQuestion, describe, type ChatAction } from "../chat-actions.ts";
import { ferramentaDaAcao } from "../agentes/ferramentas.ts";

const NOW = Date.parse("2026-11-30T10:00:00-03:00");
const R = (termo: string, categoria: string): Regra => ({ termo, categoria });

test("interruptor: ligado por padrão; 0/false/off/não desligam", () => {
  assert.equal(financeRegrasEnabled({}), true);
  assert.equal(financeRegrasEnabled({ FINANCE_REGRAS_ENABLED: "1" }), true);
  for (const v of ["0", "false", "OFF", "não", "nao", " no "]) assert.equal(financeRegrasEnabled({ FINANCE_REGRAS_ENABLED: v }), false, v);
});

test("normalização: minúsculas, sem acento, pontuação vira espaço, 2 a 40 letras", () => {
  assert.equal(normalizarTermo("iFood"), "ifood");
  assert.equal(normalizarTermo("  Padaria  São João! "), "padaria sao joao");
  assert.equal(normalizarTermo("Mc Donald's"), "mc donald s");
  assert.equal(normalizarTermo("UBER*TRIP"), "uber trip");
  assert.equal(normalizarTermo(".*"), null, "regex não sobra nada");
  assert.equal(normalizarTermo("a"), null);
  assert.equal(normalizarTermo("x".repeat(41)), null);
  assert.equal(normalizarTermo(42), null);
  assert.match(normalizarTermo("Açaí da Esquina") ?? "", /^[a-z0-9]+( [a-z0-9]+)*$/, "o formato bate com o CHECK do banco");
  assert.equal(normTexto("Corrida UBER - centro"), "corrida uber centro");
});

test("casamento: termo inteiro contido na descrição; o mais longo vence; empate é alfabético; nada de pedaço de palavra", () => {
  const regras = [R("uber", "Transporte"), R("uber eats", "Restaurantes"), R("bar", "Lazer"), R("ifood", "Restaurantes")];
  assert.equal(casarRegra(regras, "Uber para o centro")?.categoria, "Transporte");
  assert.equal(casarRegra(regras, "UBER EATS pizza")?.categoria, "Restaurantes", "mais longo vence");
  assert.equal(casarRegra(regras, "iFood*pedido 123")?.categoria, "Restaurantes");
  assert.equal(casarRegra(regras, "Barbearia do Zé"), null, "'bar' não casa dentro de 'barbearia'");
  assert.equal(casarRegra(regras, "Ubervale"), null);
  assert.equal(casarRegra(regras, ""), null);
  assert.equal(casarRegra(regras, "Loja X (a confirmar)"), null);
  assert.equal(casarRegra([R("loja b", "Casa"), R("loja a", "Compras")], "loja a loja b")?.termo, "loja a", "empate: alfabético");
  assert.equal(casarRegra(regras, "uber (a confirmar)")?.termo, "uber", "a marca não atrapalha");
});

test("aplicarRegra: troca a categoria, tira 'a confirmar' e diz qual regra; sem regra, o gasto fica igual", () => {
  const regras = [R("uber", "Transporte")];
  const g = { valor: 30, categoria: "Outros", descricao: "Uber (a confirmar)", meio: "pix" as const, data: "2026-11-30" };
  assert.deepEqual(aplicarRegra(g, regras), { ...g, categoria: "Transporte", descricao: "Uber", regra: "Uber → Transporte" });
  const sem = { ...g, descricao: "corrida" };
  assert.equal(aplicarRegra(sem, regras), sem);
  assert.equal(aplicarRegra(sem, regras, "gastei 30 no uber").categoria, "Transporte", "a frase dita também serve");
  assert.equal(rotuloRegra(R("uber eats", "Restaurantes")), "Uber eats → Restaurantes");
});

test("sugestão: primeira palavra que identifica o lugar; não sugere Outros, regra igual ou acima do limite", () => {
  assert.equal(sugerirTermo("Uber para o centro"), "uber");
  assert.equal(sugerirTermo("Pix para Padaria Pão Quente (a confirmar)"), "padaria");
  assert.equal(sugerirTermo("12 34"), null);
  assert.equal(sugerirTermo(""), null);
  assert.deepEqual(sugestaoRegra([], "Uber centro", "Transporte"), { termo: "uber", categoria: "Transporte" });
  assert.equal(sugestaoRegra([], "Uber centro", "Outros"), null);
  assert.equal(sugestaoRegra([R("uber", "Transporte")], "Uber centro", "Transporte"), null);
  assert.deepEqual(sugestaoRegra([R("uber", "Lazer")], "Uber centro", "Transporte"), { termo: "uber", categoria: "Transporte" }, "muda a regra existente");
  const cheia = Array.from({ length: MAX_REGRAS }, (_, i) => R(`loja ${i}`, "Compras"));
  assert.equal(sugestaoRegra(cheia, "Uber", "Transporte"), null, "limite de 100");
});

test("pedido pela conversa, por regra: criar e remover; pergunta e frase comum não viram regra", () => {
  assert.deepEqual(pedidoRegra("Uber é sempre transporte"), { tipo: "regra_criar", termo: "uber", categoria: "Transporte", auto: true });
  assert.deepEqual(pedidoRegra("tudo do iFood é alimentação"), { tipo: "regra_criar", termo: "ifood", categoria: "Restaurantes", auto: true });
  assert.deepEqual(pedidoRegra("sempre classifica a padaria como mercado"), { tipo: "regra_criar", termo: "padaria", categoria: "Mercado", auto: true });
  assert.deepEqual(pedidoRegra("o posto Shell entra sempre em combustível"), { tipo: "regra_criar", termo: "posto shell", categoria: "Combustível", auto: true });
  assert.deepEqual(pedidoRegra("esquece a regra do Uber"), { tipo: "regra_remover", termo: "uber", auto: true });
  assert.deepEqual(pedidoRegra("para de classificar o iFood como restaurante"), { tipo: "regra_remover", termo: "ifood", auto: true });
  assert.equal(pedidoRegra("Uber é sempre transporte?"), null, "pergunta");
  assert.equal(pedidoRegra("o almoço é sempre caro"), null, "categoria fora da lista");
  assert.equal(pedidoRegra("gastei 45 no mercado no pix"), null);
  assert.equal(pedidoRegra("coloca leite na lista"), null);
  const doModelo = { tipo: "regra_criar" as const, termo: "uber", categoria: "Lazer" };
  assert.deepEqual(completarRegra([doModelo], pedidoRegra("Uber é sempre transporte")), [doModelo], "a do modelo vale");
  assert.equal(completarRegra([], pedidoRegra("Uber é sempre transporte")).length, 1);
  assert.deepEqual(completarRegra([], null), []);
});

test("validAcao: regra_criar/regra_remover normalizam o termo; inválido some; ferramenta = finanças", () => {
  assert.deepEqual(validAcao({ tipo: "regra_criar", termo: "iFood", categoria: "Restaurantes" }, NOW), { tipo: "regra_criar", termo: "ifood", categoria: "Restaurantes" });
  assert.deepEqual(validAcao({ tipo: "regra_remover", termo: " UBER " }, NOW), { tipo: "regra_remover", termo: "uber" });
  assert.equal(validAcao({ tipo: "regra_criar", termo: "x", categoria: "Lazer" }, NOW), null);
  assert.equal(validAcao({ tipo: "regra_criar", termo: "uber" }, NOW), null);
  assert.equal(validAcao({ tipo: "regra_remover", termo: "" }, NOW), null);
  assert.equal(ferramentaDaAcao("regra_criar"), "financas");
  assert.equal(ferramentaDaAcao("regra_remover"), "financas");
});

test("cartão e pergunta falada: criar, mudar e remover; gasto com regra mostra a regra de forma discreta", () => {
  const nova: ChatAction = { kind: "regra", termo: "uber", categoria: "Transporte", anterior: null, remover: false };
  const v = describe(nova);
  assert.equal(v.proposed, "Regra nova para confirmar"); assert.equal(v.title, "Uber → Transporte"); assert.equal(v.confirm, "Salvar regra"); assert.equal(v.applied, false);
  assert.match(describe({ ...nova, anterior: "Lazer" } as ChatAction).detail, /antes Lazer/);
  assert.equal(describe({ ...nova, anterior: "Lazer" } as ChatAction).proposed, "Mudar a regra?");
  assert.equal(describe({ ...nova, remover: true, anterior: "Transporte" } as ChatAction).confirm, "Remover regra");
  assert.equal(actionQuestion(nova), "Sempre classifico uber como Transporte?");
  assert.equal(actionQuestion({ ...nova, remover: true } as ChatAction), "Removo a regra de uber?");
  const gasto = describe({ kind: "gasto", g: { valor: 30, categoria: "Transporte", descricao: "Uber", meio: "pix", data: "2026-11-30", regra: "Uber → Transporte" } });
  assert.match(gasto.detail, /categoria pela regra "Uber → Transporte"/);
});

// Banco falso: filtros eq e linhas por tabela; `fail` simula a tabela ainda não criada.
function fakeDb(tables: Record<string, Record<string, unknown>[]>, fail: string[] = []) {
  const calls: { table: string; filters: [string, unknown][] }[] = [];
  return {
    calls,
    from(table: string) {
      const filters: [string, unknown][] = [];
      calls.push({ table, filters });
      const q = {
        select: () => q, order: () => q, limit: () => q,
        eq: (k: string, v: unknown) => { filters.push([k, v]); return q; },
        in: (k: string, v: unknown[]) => { filters.push([k, v]); return q; },
        then: (res: (v: unknown) => void) => res(fail.includes(table) ? { data: null, error: { code: "42P01" } } : { error: null, data: (tables[table] ?? []).filter((r) => filters.every(([k, v]) => (Array.isArray(v) ? v.includes(r[k]) : r[k] === v))) }),
      };
      return q;
    },
  };
}
const U = "u1";

test("carregarRegras: só da pessoa; erro (tabela ausente) vira lista vazia", async () => {
  const db = fakeDb({ fin_regras: [{ id: "r1", user_id: U, termo: "uber", categoria: "Transporte" }, { id: "r2", user_id: "outra", termo: "ifood", categoria: "Lazer" }] });
  assert.deepEqual(await carregarRegras(db, U), [{ id: "r1", termo: "uber", categoria: "Transporte" }]);
  assert.ok(db.calls.every((c) => c.filters.some(([k, v]) => k === "user_id" && v === U)));
  assert.deepEqual(await carregarRegras(fakeDb({}, ["fin_regras"]), U), []);
});

test("resolver: cria, muda e remove regras só da pessoa; repetida, inexistente, bloqueada e desligada não viram cartão", async () => {
  const db = fakeDb({ fin_regras: [{ id: "r1", user_id: U, termo: "uber", categoria: "Lazer" }, { id: "r9", user_id: "outra", termo: "ifood", categoria: "Mercado" }] });
  const r = await resolveAcoes(db, U, [
    { tipo: "regra_criar", termo: "uber", categoria: "transporte" },
    { tipo: "regra_criar", termo: "ifood", categoria: "alimentação" },
    { tipo: "regra_remover", termo: "padaria" },
  ], { goals: true, finance: true, regras: true, now: NOW });
  assert.deepEqual(r.actions, [
    { kind: "regra", termo: "uber", categoria: "Transporte", anterior: "Lazer", remover: false },
    { kind: "regra", termo: "ifood", categoria: "Restaurantes", anterior: null, remover: false },
  ], "a regra 'ifood' de outra pessoa não conta");
  assert.deepEqual(r.misses, ['Não achei a regra de "padaria".']);
  assert.ok(db.calls.every((c) => c.filters.some(([k, v]) => k === "user_id" && v === U)), "toda leitura filtra pela pessoa");

  const rem = await resolveAcoes(db, U, [{ tipo: "regra_remover", termo: "uber" }, { tipo: "regra_criar", termo: "uber", categoria: "Lazer" }], { goals: true, finance: true, regras: true, now: NOW });
  assert.deepEqual(rem.actions, [{ kind: "regra", termo: "uber", categoria: "Lazer", anterior: "Lazer", remover: true }]);
  assert.match(rem.misses[0] ?? "", /já existe/);

  const bloq = await resolveAcoes(db, U, [{ tipo: "regra_criar", termo: "acme", categoria: "Trabalho" }], { goals: true, finance: true, regras: true, now: NOW, blocked: (t) => /acme/i.test(t) });
  assert.deepEqual(bloq.actions, []); assert.match(bloq.misses[0] ?? "", /bloqueado/);

  for (const o of [{ finance: false, regras: true }, { finance: true, regras: false }]) {
    const off = fakeDb({ fin_regras: [] });
    const x = await resolveAcoes(off, U, [{ tipo: "regra_criar", termo: "uber", categoria: "Transporte" }], { goals: true, now: NOW, ...o });
    assert.deepEqual(x.actions, []); assert.equal(off.calls.length, 0, "desligado: nada é lido");
  }
  const semTabela = await resolveAcoes(fakeDb({}, ["fin_regras"]), U, [{ tipo: "regra_criar", termo: "uber", categoria: "Transporte" }], { goals: true, finance: true, regras: true, now: NOW });
  assert.deepEqual(semTabela.actions, []); assert.match(semTabela.misses[0] ?? "", /não estão disponíveis/);

  const cheia = fakeDb({ fin_regras: Array.from({ length: MAX_REGRAS }, (_, i) => ({ id: `r${i}`, user_id: U, termo: `loja ${i}`, categoria: "Compras" })) });
  const lim = await resolveAcoes(cheia, U, [{ tipo: "regra_criar", termo: "uber", categoria: "Transporte" }], { goals: true, finance: true, regras: true, now: NOW });
  assert.deepEqual(lim.actions, []); assert.match(lim.misses[0] ?? "", /limite de 100/);
});

test("resolver: confirmar ou corrigir a categoria de um gasto oferece 'Sempre classificar…?' (só com regras ligadas)", async () => {
  const gastos = [
    { id: "g1", user_id: U, ano: 2026, mes: 11, dia: 29, valor: 30, categoria: "Outros", descricao: "Uber centro (a confirmar)", meio: "pix", origem: "conversa" },
    { id: "g2", user_id: U, ano: 2026, mes: 11, dia: 28, valor: 50, categoria: "Lazer", descricao: "Padaria Pão Bom", meio: "pix", origem: "manual" },
  ];
  const db = fakeDb({ fin_gastos: gastos, fin_regras: [] });
  const r = await resolveAcoes(db, U, [
    { tipo: "gasto_confirmar", gasto: "uber", categoria: "Transporte" },
    { tipo: "gasto_editar", gasto: "padaria", de_valor: null, de_data: null, valor: null, categoria: "Mercado", descricao: null, meio: null, data: null },
  ], { goals: true, finance: true, regras: true, now: NOW });
  const conf = r.actions[0] as Extract<ChatAction, { kind: "gasto_confirmar" }>;
  const edit = r.actions[1] as Extract<ChatAction, { kind: "gasto_editar" }>;
  assert.deepEqual(conf.sugestaoRegra, { termo: "uber", categoria: "Transporte" });
  assert.deepEqual(edit.sugestaoRegra, { termo: "padaria", categoria: "Mercado" });
  const off = await resolveAcoes(fakeDb({ fin_gastos: gastos }), U, [{ tipo: "gasto_confirmar", gasto: "uber", categoria: "Transporte" }], { goals: true, finance: true, regras: false, now: NOW });
  assert.equal((off.actions[0] as { sugestaoRegra?: unknown }).sugestaoRegra, undefined);
  const outros = await resolveAcoes(fakeDb({ fin_gastos: gastos, fin_regras: [] }), U, [{ tipo: "gasto_confirmar", gasto: "uber", categoria: null }], { goals: true, finance: true, regras: true, now: NOW });
  assert.equal((outros.actions[0] as { sugestaoRegra?: unknown }).sugestaoRegra, undefined, "confirmar como Outros não sugere");
});
