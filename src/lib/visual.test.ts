import { test } from "node:test";
import assert from "node:assert/strict";
import { parseVisual, visualPadrao, VISUAIS } from "./visual.ts";

test("visualPadrao: novo, a não ser que VISUAL_PADRAO=classico", () => {
  assert.equal(visualPadrao(undefined), "novo");
  assert.equal(visualPadrao(""), "novo");
  assert.equal(visualPadrao("classico"), "classico");
  assert.equal(visualPadrao("qualquer"), "novo");
});

test("parseVisual: o cookie vence o padrão; valor estranho cai no padrão", () => {
  assert.equal(parseVisual("classico", "novo"), "classico");
  assert.equal(parseVisual("novo", "classico"), "novo");
  assert.equal(parseVisual(undefined, "classico"), "classico");
  assert.equal(parseVisual("<script>", "novo"), "novo");
});

test("VISUAIS: as duas opções aparecem em Configurações", () => {
  assert.deepEqual(VISUAIS.map((v) => v.id), ["novo", "classico"]);
});
