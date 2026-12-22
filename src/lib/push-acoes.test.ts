import assert from "node:assert/strict";
import { test } from "node:test";
import { ACOES_DO_TIPO, adiarPara, botoesDe, confirmacao } from "./push-acoes.ts";

test("botões: no máximo 2, a ação principal primeiro, e todos aceitos pela rota", () => {
  for (const tipo of ["lembrete", "dose"] as const) {
    const b = botoesDe(tipo);
    assert.equal(b.length, 2);
    for (const x of b) assert.ok(ACOES_DO_TIPO[tipo].includes(x.action));
  }
  assert.deepEqual(botoesDe("dose").map((b) => b.title), ["Tomei", "Adiar 1h"]);
  assert.deepEqual(botoesDe("lembrete").map((b) => b.title), ["Feito", "Adiar 1h"]);
});

test("confirmação curta para cada ação", () => {
  assert.equal(confirmacao("lembrete", "feito").titulo, "Lembrete concluído");
  assert.equal(confirmacao("dose", "tomei", { dose: "5 mg" }).texto, "5 mg. Toque em Desfazer se não foi agora.");
  assert.equal(confirmacao("dose", "adiar").titulo, "Adiado para daqui a 1 hora");
  assert.equal(confirmacao("lembrete", "desfazer").titulo, "Desfeito");
});

test("adiar: exatamente 1 hora", () => {
  assert.equal(adiarPara(0), new Date(3600_000).toISOString());
});
