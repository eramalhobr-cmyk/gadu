import assert from "node:assert/strict";
import { test } from "node:test";
import { completarAcoesFinanceiras, normFin, pedidoContaPaga, pedidoFinanceiro, pedidoLancarFixos } from "./conversa.ts";
import { extrairMes, mesNumero, resolverMes } from "./mes-texto.ts";

const NOW = Date.parse("2026-11-27T10:00:00-03:00");
const JAN = Date.parse("2027-01-10T10:00:00-03:00");

test("mês: nome, número, relativo e ano mais perto de hoje", () => {
  assert.equal(mesNumero("Março"), 3);
  assert.equal(mesNumero("nov"), 11);
  assert.equal(mesNumero(12), 12);
  assert.equal(mesNumero("13"), null);
  assert.equal(mesNumero("x"), null);
  assert.deepEqual(resolverMes(12, null, { ano: 2026, mes: 11 }), { ano: 2026, mes: 12 });
  assert.deepEqual(resolverMes(12, null, { ano: 2027, mes: 1 }), { ano: 2026, mes: 12 }, "dezembro dito em janeiro é o que passou");
  assert.deepEqual(resolverMes(1, null, { ano: 2026, mes: 12 }), { ano: 2027, mes: 1 }, "janeiro dito em dezembro é o que vem");
  assert.deepEqual(resolverMes(5, null, { ano: 2026, mes: 11 }), { ano: 2027, mes: 5 }, "empate de 6 meses fica no futuro");
  assert.deepEqual(resolverMes(5, 2025, { ano: 2026, mes: 11 }), { ano: 2025, mes: 5 });
  const h = { ano: 2026, mes: 1 };
  assert.deepEqual(extrairMes("a luz do mes passado", h).ym, { ano: 2025, mes: 12 });
  assert.deepEqual(extrairMes("fixos do mes que vem", h).ym, { ano: 2026, mes: 2 });
  assert.deepEqual(extrairMes("a luz deste mes", h), { ym: h, resto: "a luz" });
  assert.deepEqual(extrairMes("internet de novembro de 2025", h), { ym: { ano: 2025, mes: 11 }, resto: "internet" });
  assert.equal(extrairMes("a luz", h).ym, null);
});

test("normFin: minúsculas, sem acento e pontuação, números pt-BR inteiros", () => {
  assert.equal(normFin("Paguei a Luz, R$ 210,50!"), "paguei a luz 210,50");
  assert.equal(normFin("Já paguei o condomínio: 1.200"), "ja paguei o condominio 1,200");
});

test("conta paga: frases comuns viram pedido com mês e valor quando ditos", () => {
  assert.deepEqual(pedidoContaPaga("paguei a luz", NOW), { tipo: "conta_paga", conta: "luz", auto: true });
  assert.deepEqual(pedidoContaPaga("Já paguei o condomínio de novembro", NOW), { tipo: "conta_paga", conta: "condominio", ano: 2026, mes: 11, auto: true });
  assert.deepEqual(pedidoContaPaga("A conta de internet de novembro já foi paga", NOW), { tipo: "conta_paga", conta: "internet", ano: 2026, mes: 11, auto: true });
  assert.deepEqual(pedidoContaPaga("paguei a luz, veio 210,50", NOW), { tipo: "conta_paga", conta: "luz", valor: 210.5, auto: true });
  assert.deepEqual(pedidoContaPaga("paguei a escola de 1.200 reais", NOW), { tipo: "conta_paga", conta: "escola", valor: 1200, auto: true });
  assert.deepEqual(pedidoContaPaga("marca a água como paga", NOW), { tipo: "conta_paga", conta: "agua", auto: true });
  assert.deepEqual(pedidoContaPaga("o aluguel do mês passado já está pago", NOW), { tipo: "conta_paga", conta: "aluguel", ano: 2026, mes: 10, auto: true });
  assert.deepEqual(pedidoContaPaga("paguei a fatura do cartão de dezembro", JAN), { tipo: "conta_paga", conta: "fatura do cartao", ano: 2026, mes: 12, auto: true });
});

test("conta paga: gasto do dia a dia, pergunta e frase vaga não viram pedido", () => {
  assert.equal(pedidoContaPaga("paguei 45 no mercado", NOW), null, "valor antes do nome é gasto");
  assert.equal(pedidoContaPaga("gastei 30 no uber", NOW), null);
  assert.equal(pedidoContaPaga("já paguei a luz?", NOW), null, "pergunta");
  assert.equal(pedidoContaPaga("paguei o uber no shopping", NOW), null, "lugar: é gasto");
  assert.equal(pedidoContaPaga("paguei um lanche", NOW), null);
  assert.equal(pedidoContaPaga("paguei a", NOW), null);
  assert.equal(pedidoContaPaga("como estão minhas contas", NOW), null);
  assert.equal(pedidoContaPaga("paguei a conta de luz, a de água, a da internet e a do condomínio e o gás", NOW), null, "nome longo demais");
});

test("lançar fixos: mês, padrão do mês atual, um por um e exceções", () => {
  assert.deepEqual(pedidoLancarFixos("lança os fixos de dezembro", NOW), { tipo: "conta_lancar_fixos", ano: 2026, mes: 12, auto: true });
  assert.deepEqual(pedidoLancarFixos("lança as contas fixas", NOW), { tipo: "conta_lancar_fixos", ano: 2026, mes: 11, auto: true });
  assert.deepEqual(pedidoLancarFixos("Lançar os gastos fixos do mês que vem, um por um", NOW), { tipo: "conta_lancar_fixos", ano: 2026, mes: 12, separado: true, auto: true });
  assert.deepEqual(pedidoLancarFixos("lança os fixos de janeiro menos a faxina e o clube", Date.parse("2026-12-20T10:00:00-03:00")), { tipo: "conta_lancar_fixos", ano: 2027, mes: 1, exceto: ["faxina", "clube"], auto: true });
  assert.equal(pedidoLancarFixos("quais são minhas contas fixas?", NOW), null, "pergunta sem pedir para lançar");
  assert.equal(pedidoLancarFixos("lança 50 de mercado", NOW), null);
});

test("pedidoFinanceiro: lançar fixos tem prioridade; mensagem comum é null", () => {
  assert.equal(pedidoFinanceiro("lança os fixos de dezembro", NOW)?.tipo, "conta_lancar_fixos");
  assert.equal(pedidoFinanceiro("paguei a luz", NOW)?.tipo, "conta_paga");
  assert.equal(pedidoFinanceiro("bom dia, tudo bem?", NOW), null);
});

test("completar: entra o pedido se o modelo não propôs; se propôs, fica o nome dele com o mês dito pela pessoa", () => {
  const pedido = { tipo: "conta_paga" as const, conta: "conta de luz", ano: 2026, mes: 10, auto: true };
  assert.deepEqual(completarAcoesFinanceiras([], pedido), [pedido]);
  assert.deepEqual(completarAcoesFinanceiras([{ tipo: "conta_paga", conta: "Luz" }], pedido), [{ tipo: "conta_paga", conta: "Luz", ano: 2026, mes: 10 }]);
  assert.deepEqual(completarAcoesFinanceiras([{ tipo: "conta_paga", conta: "Luz", ano: 2026, mes: 11 }], pedido), [{ tipo: "conta_paga", conta: "Luz", ano: 2026, mes: 11 }], "mês do modelo, inteiro");
  const outras = [{ tipo: "nova_conversa" as const }];
  assert.deepEqual(completarAcoesFinanceiras(outras, null), outras);
});
