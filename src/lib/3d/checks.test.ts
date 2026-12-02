import assert from "node:assert/strict";
import { test } from "node:test";
import { analyze, checkBase, checkManifold, checkMedidas, checkOverhang, checkPartes, checkSize, checkWall, contactArea, declaredWallIssues, edgeStats, estimateMinWall, partesConectadas } from "./checks.ts";
import { box, boxTris, cup } from "./fixtures.ts";
import { boundingBox, placeOnBed } from "./mesh.ts";
import { parseParams } from "./params.ts";

test("tamanho: cabe na A1 até 256 mm e falha acima, com sugestão", () => {
  assert.equal(checkSize(box(256, 256, 256)).status, "ok");
  const big = checkSize(box(300, 20, 20));
  assert.equal(big.status, "erro");
  assert.match(big.mensagem, /300/);
  assert.match(big.mensagem, /largura/);
  assert.ok(big.sugestao);
  assert.equal(checkSize({ positions: new Float32Array(0) }).status, "erro");
});

test("malha fechada: cubo ok; aberta, invertida e não-manifold detectadas", () => {
  assert.equal(checkManifold(box(10, 10, 10)).status, "ok");
  assert.deepEqual(edgeStats(box(10, 10, 10)), { open: 0, nonManifold: 0, flipped: 0, degenerate: 0, edges: 18 });
  const open = { positions: box(10, 10, 10).positions.slice(0, 11 * 9) };
  const o = checkManifold(open);
  assert.equal(o.status, "erro");
  assert.match(o.mensagem, /aberta/);
  assert.ok(o.sugestao);
  const flipped = { positions: Float32Array.from([...boxTris(0, 0, 0, 10, 10, 10).slice(0, 9 * 11), ...boxTris(0, 0, 0, 10, 10, 10, true).slice(9 * 11)]) };
  assert.ok(edgeStats(flipped).flipped > 0 || edgeStats(flipped).open > 0);
  // duas caixas que dividem uma aresta (não-manifold): 4 faces numa aresta
  const twin = { positions: Float32Array.from([...boxTris(0, 0, 0, 10, 10, 10), ...boxTris(10, 10, 0, 20, 20, 10)]) };
  assert.ok(edgeStats(twin).nonManifold > 0);
  assert.equal(checkManifold(twin).status, "erro");
  assert.equal(checkManifold({ positions: new Float32Array(0) }).status, "erro");
});

test("base plana: área de contato no z mínimo", () => {
  assert.ok(Math.abs(contactArea(box(20, 10, 5)) - 200) < 1e-6);
  assert.equal(checkBase(box(20, 10, 5)).status, "ok");
  const up = placeOnBed(box(20, 10, 5));
  assert.ok(Math.abs(contactArea(up) - 200) < 1e-4, "continua depois de mover para a mesa");
  // peça sobre um ponto: pirâmide invertida sem face plana embaixo
  const tip = { positions: Float32Array.from([0, 0, 0, 1, 0, 5, 0, 1, 5, 0, 0, 0, 0, 1, 5, 1, 0, 5]) };
  const c = checkBase(tip);
  assert.equal(c.status, "aviso");
  assert.ok(c.sugestao);
  // base minúscula numa peça grande (<1 cm² e <10% da pegada)
  const pino = { positions: Float32Array.from([...boxTris(0, 0, 0, 2, 2, 10), ...boxTris(-40, -40, 10, 40, 40, 20)]) };
  assert.equal(checkBase(pino).status, "aviso");
  // base com a face para cima não conta
  assert.equal(contactArea({ positions: Float32Array.from(boxTris(0, 0, 0, 10, 10, 1, true).slice(0, 18)) }), 0);
});

test("parede mínima (estimativa): copo de 2 mm passa; parede de 0,8 mm avisa", () => {
  const w2 = estimateMinWall(cup(40, 30, 20, 2));
  assert.ok(w2 !== null && w2 >= 1.9 && w2 <= 2.1, String(w2));
  assert.equal(checkWall(cup(40, 30, 20, 2)).status, "ok");
  const thin = checkWall(cup(40, 30, 20, 0.8));
  assert.equal(thin.status, "aviso");
  assert.equal(thin.estimativa, true);
  assert.match(thin.mensagem, /Estimativa/);
  assert.match(thin.sugestao ?? "", /1,2 mm/);
  const solid = estimateMinWall(box(20, 20, 20));
  assert.ok(solid !== null && Math.abs(solid - 20) < 0.1);
  assert.equal(estimateMinWall({ positions: new Float32Array(0) }), null);
});

test("parede mínima pelos parâmetros declarados", () => {
  const params = parseParams("parede = 1; // [0.4:0.1:5] Espessura da parede\nlargura = 10; // [1:1:50] Largura\ncube(1);");
  assert.deepEqual(declaredWallIssues(params, { parede: 1 }), ["Espessura da parede está em 1 mm"]);
  assert.deepEqual(declaredWallIssues(params, { parede: 2 }), []);
  assert.equal(checkWall(box(20, 20, 20), params, { parede: 0.8 }).status, "aviso");
});

test("balanço: peça com topo mais largo avisa; cubo não", () => {
  assert.equal(checkOverhang(box(10, 10, 10)).status, "ok");
  const tee = { positions: Float32Array.from([...boxTris(-2, -2, 0, 2, 2, 10), ...boxTris(-20, -20, 10, 20, 20, 12)]) };
  assert.equal(checkOverhang(tee).status, "aviso");
});

test("analyze reúne tudo", () => {
  const r = analyze(box(30, 20, 10));
  assert.equal(r.checks.length, 9);
  assert.equal(r.erros, 0);
  assert.equal(r.ok, true);
  assert.equal(analyze(box(300, 20, 10)).ok, false);
  const bb = boundingBox(placeOnBed(box(30, 20, 10)))!;
  assert.deepEqual([bb.min[2], (bb.min[0] + bb.max[0]) / 2, (bb.min[1] + bb.max[1]) / 2], [0, 128, 128]);
});

test("partes: um corpo ok; dois na mesa avisam; parte no ar é erro", () => {
  assert.equal(checkPartes(box(20, 10, 10)).status, "ok");
  assert.equal(partesConectadas(box(20, 10, 10)).length, 1);
  const dois = { positions: Float32Array.from([...boxTris(0, 0, 0, 10, 10, 10), ...boxTris(20, 0, 0, 30, 10, 10)]) };
  assert.equal(partesConectadas(dois).length, 2);
  const aviso = checkPartes(dois);
  assert.equal(aviso.status, "aviso");
  assert.match(aviso.mensagem, /2 corpos/);
  const tres = { positions: Float32Array.from([...boxTris(0, 0, 0, 10, 10, 10), ...boxTris(20, 0, 0, 30, 10, 10), ...boxTris(40, 0, 0, 50, 10, 10)]) };
  assert.equal(checkPartes(tres).status, "erro");
  const ar = { positions: Float32Array.from([...boxTris(0, 0, 0, 10, 10, 10), ...boxTris(20, 0, 20, 30, 10, 30)]) };
  const e = checkPartes(ar);
  assert.equal(e.status, "erro");
  assert.match(e.mensagem, /não encosta/);
  assert.ok(e.sugestao);
});

test("medidas: pega altura 40 no controle com malha de 28 mm (caixa com tampa)", () => {
  const params = parseParams("comprimento = 80; // [40:1:200] Comprimento externo da caixa\nprofundidade = 60; // [30:1:200] Profundidade externa da caixa\naltura = 40; // [20:1:150] Altura externa da caixa\nparede = 2; // [1.2:0.1:5] Espessura da parede\ncube(1);");
  const errado = checkMedidas(box(80, 60, 28), params, { comprimento: 80, profundidade: 60, altura: 40, parede: 2 });
  assert.equal(errado.status, "aviso");
  assert.match(errado.mensagem, /altura/i);
  assert.match(errado.mensagem, /40/);
  assert.match(errado.mensagem, /28/);
  const ok = checkMedidas(box(80, 60, 40), params, { comprimento: 80, profundidade: 60, altura: 40, parede: 2 });
  assert.equal(ok.status, "ok");
});

test("folga: vão de 0,2 mm entre paredes de frente é achado; 2 mm passa; cubo não tem vão", async () => {
  const { checkFolga, estimateMinGap } = await import("./checks.ts");
  const estreito = { positions: Float32Array.from([...boxTris(0, 0, 0, 10, 10, 10), ...boxTris(10.2, 0, 0, 20, 10, 10)]) };
  const g = estimateMinGap(estreito);
  assert.ok(g !== null && Math.abs(g - 0.2) < 0.01, `vão ${g}`);
  const c = checkFolga(estreito);
  assert.equal(c.status, "aviso");
  assert.equal(c.estimativa, true);
  assert.match(c.mensagem, /0,2 mm/);
  assert.match(c.sugestao ?? "", /0,2 a 0,3 mm/);
  const largo = { positions: Float32Array.from([...boxTris(0, 0, 0, 10, 10, 10), ...boxTris(12, 0, 0, 20, 10, 10)]) };
  assert.equal(checkFolga(largo).status, "ok");
  assert.equal(estimateMinGap(box(20, 20, 20)), null);
  assert.equal(checkFolga(box(20, 20, 20)).status, "ok");
});

test("folga: vão só em Z (camada) não conta; malha aberta = não checado; furo declarado < 0,4 mm = aviso", async () => {
  const { checkFolga, declaredGapIssues } = await import("./checks.ts");
  // placa a 0,2 mm acima de outra: vão vertical, feito pela altura de camada
  const empilhado = { positions: Float32Array.from([...boxTris(0, 0, 0, 10, 10, 2), ...boxTris(0, 0, 2.2, 10, 10, 4)]) };
  assert.equal(checkFolga(empilhado).status, "ok");
  assert.equal(checkFolga(box(10, 10, 10), [], {}, false).status, "nao_checado");
  const params = parseParams("furo = 0.3; // [0.1:0.1:10] Furo (mm)\nfolga = 0.2; // [0.1:0.05:0.6] Folga (mm)\ncube(10);");
  assert.deepEqual(declaredGapIssues(params, {}).length, 1, "a folga de encaixe de 0,2 mm não é cobrada");
  assert.equal(checkFolga(box(10, 10, 10), params, {}).status, "aviso");
  assert.equal(checkFolga(box(10, 10, 10), params, { furo: 3 }).status, "ok");
});

test("ponte: teto plano no ar de vão estimado ≥ 15 mm é aviso; mesa pequena e cubo passam", async () => {
  const { checkPonte, pontes } = await import("./checks.ts");
  const mesa = (w: number, d: number) => ({ positions: Float32Array.from([...boxTris(0, 0, 0, 3, d, 10), ...boxTris(w - 3, 0, 0, w, d, 10), ...boxTris(0, 0, 10, w, d, 13)]) });
  const grande = checkPonte(mesa(60, 40));
  assert.equal(grande.status, "aviso");
  assert.match(grande.mensagem, /vão de pelo menos 24 mm/);
  assert.equal(pontes(mesa(60, 40))[0]!.z, 10);
  assert.equal(checkPonte(mesa(20, 10)).status, "ok");
  assert.equal(checkPonte(box(30, 30, 30)).status, "ok");
  assert.match(checkPonte(box(30, 30, 30)).mensagem, /Não há teto/);
  assert.equal(checkPonte({ positions: new Float32Array(0) }).status, "nao_checado");
});

test("analyze: inclui furos/vãos e pontes; parede impossível de estimar é não checado (não aviso)", () => {
  const ids = analyze(box(10, 10, 10)).checks.map((c) => c.id);
  assert.ok(ids.includes("folga") && ids.includes("ponte"));
  // um triângulo só: não dá para estimar parede
  const tri = { positions: Float32Array.from([0, 0, 0, 1, 0, 0, 0, 1, 0]) };
  assert.equal(checkWall(tri).status, "nao_checado");
});
