import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, type Check, type Report } from "./checks.ts";
import { box, boxTris } from "./fixtures.ts";
import { veredito } from "./veredito.ts";

const rep = (checks: Check[]): Report => ({ checks, ok: !checks.some((c) => c.status === "erro"), avisos: checks.filter((c) => c.status === "aviso").length, erros: checks.filter((c) => c.status === "erro").length });
const ck = (id: Check["id"], status: Check["status"]): Check => ({ id, titulo: id, status, mensagem: "m" });

test("veredito: sem relatório (peça montando, render velho) é Não checado, nunca aprovado", () => {
  const v = veredito(null);
  assert.equal(v.resultado, "nao_checado");
  assert.equal(v.rotulo, "Não checado");
  assert.match(v.fala, /^Não checado\./);
  assert.equal(veredito(rep([])).resultado, "nao_checado");
});

test("veredito: tudo ok = Pode imprimir, com motivos curtos e a ressalva do fatiador na fala", () => {
  const v = veredito(analyze(box(20, 20, 20)));
  assert.equal(v.resultado, "pode");
  assert.equal(v.rotulo, "Pode imprimir");
  assert.ok(v.motivos.length >= 1 && v.motivos.every((m) => m.length < 80));
  assert.match(v.fala, /Bambu Studio/);
});

test("veredito: qualquer checagem não feita derruba o Pode imprimir para Não checado", () => {
  const v = veredito(rep([ck("tamanho", "ok"), ck("malha", "ok"), ck("ponte", "nao_checado")]));
  assert.equal(v.resultado, "nao_checado");
  assert.match(v.motivos.join(" "), /Não deu para checar as pontes/);
  const dois = veredito(rep([ck("parede", "nao_checado"), ck("folga", "nao_checado")]));
  assert.match(dois.motivos[0], /as paredes e os furos e vãos/);
});

test("veredito: erro ou aviso = Atenção, erros primeiro, e cita o que não deu para checar", () => {
  const v = veredito(rep([ck("balanco", "aviso"), ck("tamanho", "erro"), ck("ponte", "nao_checado")]));
  assert.equal(v.resultado, "atencao");
  assert.equal(v.rotulo, "Atenção");
  assert.match(v.motivos[0], /tamanho da mesa/);
  assert.match(v.motivos[1], /suporte/);
  assert.match(v.motivos[2], /Não deu para checar/);
  assert.match(v.fala, /^Atenção\./);
});

test("veredito: vão de 0,2 mm entre duas partes vira Atenção com o motivo do furo/vão", () => {
  const m = { positions: Float32Array.from([...boxTris(0, 0, 0, 10, 10, 10), ...boxTris(10.2, 0, 0, 20, 10, 10)]) };
  const v = veredito(analyze(m));
  assert.equal(v.resultado, "atencao");
  assert.ok(v.motivos.some((x) => /0,4 mm/.test(x)));
});
