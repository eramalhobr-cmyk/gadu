import assert from "node:assert/strict";
import { test } from "node:test";
import type { Report } from "./checks.ts";
import { checkMedidas, checkPartes, checkWall } from "./checks.ts";
import { box, boxTris, cup } from "./fixtures.ts";
import { parseParams } from "./params.ts";
import { deltaAlturaPedido, mensagemQualidade, pedeParedeFina, problemaAltura, problemasQualidade, tolAltura } from "./qualidade.ts";

test("deltaAlturaPedido: '2 mm mais alto' e variações; ignora pedido que não é de altura", () => {
  assert.equal(deltaAlturaPedido("Deixa 2 mm mais alto"), 2);
  assert.equal(deltaAlturaPedido("2mm mais alta"), 2);
  assert.equal(deltaAlturaPedido("deixa 2,5 mm mais baixo"), -2.5);
  assert.equal(deltaAlturaPedido("3 mm mais grosso"), 3);
  assert.equal(deltaAlturaPedido("aumenta a altura em 5 mm"), 5);
  assert.equal(deltaAlturaPedido("diminui a altura em 3 mm"), -3);
  assert.equal(deltaAlturaPedido("mais 2 mm de altura"), 2);
  assert.equal(deltaAlturaPedido("um suporte de celular inclinado"), null);
  assert.equal(deltaAlturaPedido("parede de 2 mm"), null);
  assert.equal(deltaAlturaPedido("2 mm mais fino"), null);
});

test("problemaAltura: o suporte que só aumentou a aba (+1,8 mm) falha; +2 mm passa", () => {
  const p = problemaAltura("Deixa 2 mm mais alto", 18.7, 20.5);
  assert.ok(p);
  assert.match(p!, /18,7/);
  assert.match(p!, /20,5/);
  assert.match(p!, /altura TOTAL|comprimento do apoio/i);
  assert.equal(problemaAltura("Deixa 2 mm mais alto", 18.7, 20.7), null);
  assert.equal(problemaAltura("um gancho de parede", 60, 60), null);
  assert.ok(tolAltura(2) <= 0.2);
});

test("pedeParedeFina: só quando a pessoa pede parede fina de propósito", () => {
  assert.equal(pedeParedeFina("Um chaveiro com o nome GADU"), false);
  assert.equal(pedeParedeFina("parede de 2 mm"), false);
  assert.equal(pedeParedeFina("deixa a parede bem fina"), true);
  assert.equal(pedeParedeFina("parede de 0,8 mm"), true);
});

test("problemasQualidade: junta partes, medidas, parede e altura; uma vez cada", () => {
  const params = parseParams("altura = 40; // [10:1:80] Altura externa\\nlargura = 80; // [10:1:200] Largura\\ncube(1);");
  const report: Report = {
    checks: [
      checkPartes({ positions: Float32Array.from([...boxTris(0, 0, 0, 10, 10, 10), ...boxTris(20, 0, 20, 30, 10, 30)]) }),
      checkMedidas(box(80, 60, 28), params, { altura: 40, largura: 80 }),
      checkWall(cup(40, 30, 20, 0.8)),
    ],
    ok: false, avisos: 2, erros: 1,
  };
  const probs = problemasQualidade({ report, pedido: "Deixa 2 mm mais alto", zAntes: 18.7, zDepois: 20.5 });
  assert.ok(probs.some((s) => /encosta|corpos/i.test(s)));
  assert.ok(probs.some((s) => /40/u.test(s) && /28/.test(s)));
  assert.ok(probs.some((s) => /1,2 mm/.test(s)));
  assert.ok(probs.some((s) => /altura TOTAL|18,7/.test(s)));
  assert.equal(problemasQualidade({ report: { checks: [checkWall(cup(40, 30, 20, 0.8))], ok: true, avisos: 1, erros: 0 }, pedido: "parede bem fina" }).length, 0);
  const msg = mensagemQualidade(probs);
  assert.match(msg, /^1\. /);
  assert.ok(msg.length <= 1500);
});

test("medidasDoPedido: triplo, medida com nome antes de citar uma parte e corpos esperados", async () => {
  const { medidasDoPedido } = await import("./qualidade.ts");
  assert.deepEqual(medidasDoPedido("Uma caixa com tampa, 100 × 60 × 40 mm"), { triplo: [100, 60, 40], eixos: {}, corpos: 2 });
  assert.deepEqual(medidasDoPedido("Um suporte de celular com 70 mm de largura").eixos, { largura: 70 });
  assert.deepEqual(medidasDoPedido("porta-lápis de altura 90 mm").eixos, { altura: 90 });
  // a altura é da aba, não da peça
  assert.deepEqual(medidasDoPedido("suporte com uma aba de 10 mm de altura").eixos, {});
  assert.deepEqual(medidasDoPedido("2 mm mais alto").eixos, {});
  assert.equal(medidasDoPedido("um gancho de parede").corpos, null);
  assert.equal(medidasDoPedido("caixa sem tampa").corpos, null);
  assert.equal(medidasDoPedido("um encaixe em duas peças").corpos, 2);
});

test("conferirPedido: caixa errada, medida que não aparece, tampa colada e cabeçalho que não bate", async () => {
  const { conferirPedido, cabecalhoDeclarado } = await import("./qualidade.ts");
  const g1 = { size: [100, 60, 40] as [number, number, number], corpos: [[100, 60, 40]] as [number, number, number][] };
  assert.deepEqual(conferirPedido("caixa de 100 x 60 x 40 mm", "", g1), []);
  assert.deepEqual(conferirPedido("caixa de 60 x 40 x 100 mm", "", g1), [], "a ordem dos eixos não importa");
  assert.match(conferirPedido("caixa de 100 x 60 x 50 mm", "", g1)[0]!, /100 × 60 × 50/);
  assert.match(conferirPedido("caixa com tampa, 100 x 60 x 40 mm", "", g1).join(" "), /caixa e tampa/);
  const lado = { size: [210, 60, 40] as [number, number, number], corpos: [[100, 60, 40], [100, 60, 6]] as [number, number, number][] };
  assert.deepEqual(conferirPedido("caixa com tampa, 100 x 60 x 40 mm", "", lado), [], "o corpo da caixa tem a medida pedida");
  assert.match(conferirPedido("suporte com 70 mm de largura", "", g1)[0]!, /largura de 70 mm/);
  assert.deepEqual(cabecalhoDeclarado("// medidas: 80 x 50 x 30 mm; corpos: 1\nlargura = 80; // [10:1:100] L\n"), { triplo: [80, 50, 30], corpos: 1 });
  assert.match(conferirPedido("um gancho", "// medidas: 80 x 50 x 30 mm; corpos: 1", g1)[0]!, /cabeçalho do código diz 80 × 50 × 30/);
  assert.match(conferirPedido("um gancho", "// medidas: 100 x 60 x 40 mm; corpos: 1", lado).join(" "), /diz 1 corpo/);
  assert.deepEqual(conferirPedido("um gancho", "cube(10);", g1), [], "sem pedido nem cabeçalho, nada é cobrado");
});

test("problemasQualidade: furo/vão estreito e a conferência do pedido entram na correção automática", async () => {
  const { checkFolga } = await import("./checks.ts");
  const m = { positions: Float32Array.from([...boxTris(0, 0, 0, 10, 10, 10), ...boxTris(10.2, 0, 0, 20, 10, 10)]) };
  const report: Report = { checks: [checkFolga(m)], ok: true, avisos: 1, erros: 0 };
  assert.equal(problemasQualidade({ report, pedido: "dois blocos" }).length, 1);
  const g = { size: [30, 30, 30] as [number, number, number], corpos: [[30, 30, 30]] as [number, number, number][] };
  assert.match(problemasQualidade({ report: null, pedido: "cubo de 20 x 20 x 20 mm", geometria: g }).join(" "), /20 × 20 × 20/);
  assert.deepEqual(problemasQualidade({ report: null, pedido: "cubo de 20 x 20 x 20 mm" }), [], "sem geometria não confere");
});

test("conferirPedido: o cabeçalho só cobra desvio grande (90 declarado, 80 medido passa; 70 × 90 × 60 contra 106 de fundo falha)", async () => {
  const { conferirPedido } = await import("./qualidade.ts");
  const lapis = { size: [80, 80, 90] as [number, number, number], corpos: [[80, 80, 90]] as [number, number, number][] };
  assert.deepEqual(conferirPedido("um porta-lápis", "// medidas: 90 x 90 x 90 mm; corpos: 1", lapis), []);
  const sup = { size: [70, 105.9, 61.6] as [number, number, number], corpos: [[70, 105.9, 61.6]] as [number, number, number][] };
  assert.equal(conferirPedido("um suporte", "// medidas: 70 x 90 x 60 mm; corpos: 1", sup).length, 1);
});
