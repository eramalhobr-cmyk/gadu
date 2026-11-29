import assert from "node:assert/strict";
import { test } from "node:test";
import { proporFixos, totalFixos, ultimoValor } from "./fixos.ts";
import type { Item, ItemMes } from "./types.ts";

const it = (id: string, nome: string, tipo: Item["tipo"] = "despesa", ordem = 0): Item => ({ id, tipo, grupo: "Moradia", nome, nota: null, ordem, dia: 10, dia_estimado: false, movivel: false, nao_caixa: false, cartao_id: null, segue_id: null });
const m = (item_id: string, ano: number, mes: number, valor: number, pago = false): ItemMes => ({ item_id, ano, mes, valor, pago, via_reserva: false, nota: null });

test("último valor: o mais recente dentro da janela de 3 meses antes do alvo, atravessando o ano", () => {
  const meses = [m("a", 2026, 10, 100), m("a", 2026, 12, 120), m("a", 2027, 2, 999)];
  assert.deepEqual(ultimoValor(meses, "a", { ano: 2027, mes: 1 }), { valor: 120, de: { ano: 2026, mes: 12 } });
  assert.equal(ultimoValor(meses, "a", { ano: 2027, mes: 5 })?.valor, 999, "maio olha fevereiro, março e abril");
  assert.equal(ultimoValor(meses, "a", { ano: 2027, mes: 6 }), null, "junho já não vê fevereiro");
  assert.equal(ultimoValor(meses, "a", { ano: 2027, mes: 2 })?.valor, 120, "o próprio mês-alvo não conta");
});

test("propor: só despesas sem valor no alvo e com valor recente; conta parada há tempo não volta", () => {
  const itens = [it("luz", "Luz", "despesa", 1), it("net", "Internet", "despesa", 2), it("sal", "Salário", "receita"), it("velha", "Academia", "despesa", 3), it("ja", "Aluguel", "despesa", 0)];
  const meses = [m("luz", 2026, 11, 180.5, true), m("net", 2026, 10, 100), m("sal", 2026, 11, 5000), m("velha", 2026, 6, 90), m("ja", 2026, 12, 1500), m("ja", 2026, 11, 1500)];
  const p = proporFixos(itens, meses, { ano: 2026, mes: 12 });
  assert.deepEqual(p.itens.map((x) => [x.nome, x.valor]), [["Luz", 180.5], ["Internet", 100]]);
  assert.equal(p.jaLancados, 1, "o aluguel já está em dezembro");
  assert.equal(totalFixos(p.itens), 280.5);
  assert.equal(totalFixos([{ valor: 0.1 }, { valor: 0.2 }]), 0.3, "soma em centavos");
});

test("propor: nada a lançar quando tudo já está no mês", () => {
  const p = proporFixos([it("luz", "Luz")], [m("luz", 2026, 12, 10)], { ano: 2026, mes: 12 });
  assert.deepEqual(p, { alvo: { ano: 2026, mes: 12 }, itens: [], jaLancados: 1 });
});
