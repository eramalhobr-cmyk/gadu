import assert from "node:assert/strict";
import { test } from "node:test";
import { analisarSerie } from "./analise.ts";
import { blocoSugestoes, fraseSugestao, linhaResumo, ordenarSugestoes, pedeSugestoes, recente, resumir, sugestaoDeAcao, type Sugestao } from "./sugestoes.ts";

const agora = Date.parse("2026-12-03T15:00:00Z");
const s = (id: string, acao: Sugestao["acao"], extra: Partial<Sugestao> = {}): Sugestao => ({
  tipo: "acao", id, nome: `Empresa ${id}`, acao, ontem: acao, mudou: false, confianca: 50, motivos: ["Preço acima da média de 200 dias."],
  horario: "2026-12-02T20:00:00Z", fonte: "Yahoo Finance", ...extra,
});

test("ordem: o que mudou primeiro, depois vender, comprar, manter e sem sugestão", () => {
  const r = ordenarSugestoes([s("AAAA3", "manter"), s("BBBB3", "compra", { confianca: 40 }), s("CCCC3", "compra", { confianca: 70 }), s("DDDD3", "venda"), s("EEEE3", "sem_dados"), s("FFFF3", "manter", { ontem: "compra", mudou: true })]);
  assert.deepEqual(r.map((x) => x.id), ["FFFF3", "DDDD3", "CCCC3", "BBBB3", "AAAA3", "EEEE3"]);
});

test("frases e resumo em pt-BR, com o verbo certo para fundo", () => {
  assert.equal(fraseSugestao(s("PETR4", "venda", { ontem: "manter", mudou: true })), "PETR4 passou de manter para vender.");
  assert.equal(fraseSugestao(s("VALE3", "compra")), "VALE3: comprar.");
  assert.equal(fraseSugestao(s("X", "venda", { tipo: "fundo", nome: "Fundo DI" })), "Fundo DI: resgatar.");
  assert.equal(fraseSugestao(s("ITUB4", "sem_dados")), "ITUB4: sem sugestão por falta de histórico.");
  const r = resumir([s("A", "venda", { mudou: true, ontem: "manter" }), s("B", "manter"), s("C", "manter")]);
  assert.equal(linhaResumo(r), "1 mudou desde ontem · 1 vender · 2 manter");
  assert.equal(linhaResumo(resumir([])), "");
});

test("detector de pedido: só com assunto de investimento", () => {
  for (const m of ["Quais as sugestões de hoje para minhas ações?", "o que faço com meus fundos?", "devo vender alguma ação?", "compro ou vendo PETR4 hoje? minha carteira", "me recomenda algo da minha lista"]) assert.ok(pedeSugestoes(m), m);
  for (const m of ["sugestões de presente para minha mãe", "o que faço para o jantar?", "devo comprar leite?", "recomenda um filme", "sugestão de item para a lista de compras"]) assert.equal(pedeSugestoes(m), false, m);
});

test("bloco: dado velho fica de fora e é citado; sem lista = acompanhados; nunca promete ordem", () => {
  const b = blocoSugestoes([s("PETR4", "venda", { ontem: "manter", mudou: true }), s("VALE3", "compra", { horario: "2026-11-01T20:00:00Z" })], agora, "acompanhados");
  assert.match(b, /PETR4 \(Empresa PETR4\) · Vender · ontem era Manter · confiança 50%/);
  assert.match(b, /Sem dados atuais: VALE3/);
  assert.match(b, /lista da pessoa está vazia/);
  assert.match(b, /não compra, não vende, não envia ordem e não move dinheiro/);
  assert.match(blocoSugestoes(null, agora), /indisponíveis agora/);
  assert.match(blocoSugestoes([s("VALE3", "compra", { horario: "2026-11-01T20:00:00Z" })], agora), /sem dados atuais verificados/);
});

test("recente: fundo aceita mais dias que ação; data no futuro ou inválida não", () => {
  const h = "2026-11-25T12:00:00Z";
  assert.equal(recente({ tipo: "acao", horario: h }, agora), false);
  assert.equal(recente({ tipo: "fundo", horario: h }, agora), true);
  assert.equal(recente({ tipo: "acao", horario: "2026-12-04T12:00:00Z" }, agora), false);
  assert.equal(recente({ tipo: "acao", horario: "ontem" }, agora), false);
});

test("sinal de ontem: mesmo motor sem o último dia; virada vira 'mudou'", () => {
  // 400 dias subindo devagar e um último dia de queda forte: o sinal de hoje pode diferir do de ontem, nunca o contrário do cálculo.
  const datas: number[] = [], fechamentos: number[] = [];
  let p = 10;
  for (let i = 0; i < 400; i++) { p *= 1.002; datas.push(1_700_000_000 + i * 86_400); fechamentos.push(p); }
  const serie = { datas, fechamentos, simbolo: "TEST3.SA", fonte: "Yahoo Finance" as const, preco: p, horario: "2026-12-02T20:00:00Z", moeda: "BRL" };
  const a = analisarSerie({ ticker: "TEST3", nome: "Teste", mercado: "B3" }, serie, null);
  assert.equal(a.sinal, "compra");
  assert.equal(a.sinalOntem, "compra");
  assert.equal(sugestaoDeAcao(a).mudou, false);
  const virou = sugestaoDeAcao({ ...a, sinal: "manter", sinalOntem: "compra" });
  assert.equal(virou.mudou, true);
  assert.equal(virou.ontem, "compra");
  assert.equal(sugestaoDeAcao({ ...a, sinalOntem: "sem_dados" }).ontem, null);
});
