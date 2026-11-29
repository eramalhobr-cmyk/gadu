import assert from "node:assert/strict";
import { test } from "node:test";
import { MARCA_A_CONFIRMAR, comMarca, ehAConfirmar, pendentesAConfirmar, semMarca } from "./a-confirmar.ts";
import { validGasto } from "./lancamento.ts";

const NOW = Date.parse("2026-11-27T10:00:00-03:00");

test("marca: põe uma vez, reconhece, tira e cabe em 200 caracteres", () => {
  assert.equal(comMarca("Loja X"), "Loja X (a confirmar)");
  assert.equal(comMarca(comMarca("Loja X")), "Loja X (a confirmar)", "não duplica");
  assert.equal(comMarca(""), MARCA_A_CONFIRMAR);
  assert.ok(comMarca("y".repeat(300)).length <= 200);
  assert.equal(ehAConfirmar("Loja X (A confirmar)"), true);
  assert.equal(ehAConfirmar("Loja X"), false);
  assert.equal(semMarca("Loja X (a confirmar)"), "Loja X");
});

test("pendentes: só os marcados, do mais recente para o mais antigo", () => {
  const g = (id: string, dia: number, descricao: string) => ({ id, ano: 2026, mes: 11, dia, descricao });
  assert.deepEqual(pendentesAConfirmar([g("a", 2, "x (a confirmar)"), g("b", 5, "mercado"), g("c", 9, "(a confirmar)")]).map((x) => x.id), ["c", "a"]);
});

test("proposta da conversa com dúvida: vai para Outros com a marca", () => {
  assert.deepEqual(validGasto({ valor: 37, categoria: "Lazer", descricao: "Loja nova", duvida: true }, NOW), { valor: 37, categoria: "Outros", descricao: "Loja nova (a confirmar)", meio: "debito", data: "2026-11-27" });
  assert.equal(validGasto({ valor: 37, categoria: "Lazer", descricao: "Cinema" }, NOW)?.categoria, "Lazer", "sem dúvida, como antes");
});
