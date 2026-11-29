import assert from "node:assert/strict";
import { test } from "node:test";
import { acaoDoMes, financeLogEnabled, fraseLog, registrarLog } from "./log.ts";

test("interruptor: desligado por padrão; só liga explicitamente", () => {
  assert.equal(financeLogEnabled({}), false);
  assert.equal(financeLogEnabled({ FINANCE_LOG_ENABLED: "0" }), false);
  assert.equal(financeLogEnabled({ FINANCE_LOG_ENABLED: "1" }), true);
  assert.equal(financeLogEnabled({ FINANCE_LOG_ENABLED: " TRUE " }), true);
});

test("ação e frase do registro", () => {
  assert.equal(acaoDoMes({ valor: 0 }, true), "conta_removida");
  assert.equal(acaoDoMes({ pago: true, valor: 210 }, true), "conta_paga");
  assert.equal(acaoDoMes({ pago: false }, true), "conta_aberta");
  assert.equal(acaoDoMes({ valor: 99 }, false), "conta_lancada");
  assert.equal(acaoDoMes({ valor: 99 }, true), "conta_valor");
  assert.equal(acaoDoMes({}, true), null);
  assert.equal(fraseLog("conta_paga", "Luz", 2026, 11, 210.5), "Luz marcada como paga em 11/2026 (R$ 210,50)");
  assert.equal(fraseLog("conta_lancada", "  ", 2026, 1), "Conta lançada em 01/2026");
  assert.ok(fraseLog("conta_valor", "x".repeat(500), 2026, 1, 1).length <= 200);
});

test("registrar: desligado não toca no banco; ligado grava pela sessão e erro não derruba", async () => {
  const chamadas: unknown[] = [];
  const db = { from: (t: string) => ({ insert: (row: unknown) => { chamadas.push([t, row]); return Promise.resolve({ error: null }); } }) };
  await registrarLog(db, "u1", { origem: "conversa", acao: "conta_paga", frase: "Luz" }, {});
  assert.equal(chamadas.length, 0);
  await registrarLog(db, "u1", { origem: "conversa", acao: "conta_paga", frase: "Luz", itemId: "i1", ano: 2026, mes: 11 }, { FINANCE_LOG_ENABLED: "1" });
  assert.deepEqual(chamadas, [["fin_log", { user_id: "u1", origem: "conversa", acao: "conta_paga", frase: "Luz", item_id: "i1", ano: 2026, mes: 11 }]]);
  const ruim = { from: () => ({ insert: () => { throw new Error("sem tabela"); } }) };
  await registrarLog(ruim, "u1", { origem: "tela", acao: "conta_paga", frase: "x" }, { FINANCE_LOG_ENABLED: "1" });
});
