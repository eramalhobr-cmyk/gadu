// Dieta: cálculos, validação da voz, contexto da conversa, leitura da foto, zod, lembrete, relatório e PDF. Só dados sintéticos.
import assert from "node:assert/strict";
import { test } from "node:test";
import {
  alertaSintomas, curvaNivel, diaSP, estoqueInfo, imc, lembreteDaDose, metaProteina, minutosDaHora, progressoPeso, proximaDose,
  proximoLocal, refeicaoPorHora, sequencia, sintomasPorDiaDaDose, somaDias, totaisDoDia,
} from "./calculos.ts";
import { localDeTexto, sintomaDeTexto, validAcaoDieta } from "./acoes.ts";
import { blocoDieta, linhaDietaCurta, pedeDieta } from "./contexto.ts";
import { lerEstimativa } from "./foto-ia.ts";
import { DoseIn, PerfilIn, RefeicaoIn } from "./esquemas.ts";
import { gerarPdf, quebrar, winAnsi } from "./pdf.ts";
import { montarRelatorio, noPeriodo } from "./relatorio.ts";
import { RESUMO_VAZIO, type Dose, type Perfil, type Resumo } from "./tipos.ts";

// 2026-12-03 12:00 em Brasília (quinta-feira).
const AGORA = Date.parse("2026-12-03T15:00:00Z");
const perfil: Perfil = {
  remedio: "tirzepatida", nome_comercial: null, manipulado: false, via: "injecao", frequencia: "semanal", dose_mg: 5, dia_semana: 4,
  hora_lembrete: "09:00", lembrete_ativo: true, inicio: "2026-09-01", altura_cm: 175, peso_inicial_kg: 100, peso_meta_kg: 80,
  proteina_g_kg: 1.2, agua_ml_meta: 2000, fibra_g_meta: 25, calorias_meta: null, medico: null,
} as Perfil;
const dose = (dia: string, local: Dose["local"] = "abdomen_esq", mg = 5): Dose => ({ id: `d-${dia}`, aplicada_em: `${dia}T12:00:00-03:00`, dose_mg: mg, local, observacao: null });

test("dias em Brasília e soma de dias", () => {
  assert.equal(diaSP(Date.parse("2026-12-04T02:00:00Z")), "2026-12-03"); // 23h em Brasília
  assert.equal(somaDias("2026-12-30", 3), "2027-01-02");
});

test("IMC, meta de proteína e progresso do peso", () => {
  assert.equal(Math.round(imc(100, 175)! * 10) / 10, 32.7);
  assert.equal(imc(null, 175), null);
  const medidas = [{ id: "m1", medido_em: "2026-12-01", peso_kg: 90, cintura_cm: null, quadril_cm: null, peito_cm: null, braco_cm: null, coxa_cm: null }];
  assert.equal(metaProteina(perfil, medidas), 108);
  const p = progressoPeso(perfil, medidas)!;
  assert.equal(p.perdido, 10);
  assert.equal(p.faltam, 10);
});

test("próxima dose semanal: 7 dias depois da última; atrasada quando passou", () => {
  assert.deepEqual(proximaDose(perfil, [dose("2026-11-26")], AGORA), { dia: "2026-12-03", hoje: true, atrasada: false, diasAte: 0, jaTomouHoje: false });
  const atrasada = proximaDose(perfil, [dose("2026-11-20")], AGORA)!;
  assert.equal(atrasada.atrasada, true);
  assert.equal(proximaDose(perfil, [dose("2026-12-03")], AGORA)!.jaTomouHoje, true);
  // Sem dose: usa o dia da semana escolhido (quinta = hoje).
  assert.equal(proximaDose(perfil, [], AGORA)!.hoje, true);
  assert.equal(proximaDose(null, [], AGORA), null);
});

test("rodízio: nunca usado primeiro, depois o usado há mais tempo", () => {
  assert.equal(proximoLocal([]), "abdomen_esq");
  assert.equal(proximoLocal([dose("2026-11-26", "abdomen_esq")]), "abdomen_dir");
  const todos = (["abdomen_esq", "abdomen_dir", "coxa_esq", "coxa_dir", "braco_esq", "braco_dir"] as const).map((l, i) => dose(`2026-11-0${i + 1}`, l));
  assert.equal(proximoLocal(todos), "abdomen_esq");
});

test("curva estimada: meia-vida e só com remédio conhecido", () => {
  const c = curvaNivel(perfil, [dose("2026-11-28")], AGORA)!;
  assert.equal(c.meiaVida, 5);
  assert.ok(c.agora > 2 && c.agora < 3, `nível ${c.agora}`); // ~5 dias depois de 5 mg
  assert.equal(curvaNivel({ ...perfil, remedio: "outro" }, [dose("2026-11-28")], AGORA), null);
});

test("estoque: restante e aviso de repor", () => {
  const e = estoqueInfo(perfil, [{ id: "e", comprado_em: "2026-11-01", doses: 4, dose_mg: 5, preco: 1200, descricao: null }], [dose("2026-11-05"), dose("2026-11-12"), dose("2026-11-19")], AGORA)!;
  assert.equal(e.restante, 1);
  assert.equal(e.repor, true);
  assert.equal(e.custoTotal, 1200);
});

test("totais do dia, refeição pela hora e sequência", () => {
  const r = [{ id: "r", comido_em: "2026-12-03T12:30:00-03:00", refeicao: "almoco" as const, descricao: "x", calorias: 500, proteina_g: 40, carbo_g: 50, gordura_g: 10, fibra_g: 8, origem: "texto" as const, favorito: false }];
  const t = totaisDoDia(r, [{ id: "a", bebido_em: "2026-12-03T10:00:00-03:00", ml: 500 }], "2026-12-03");
  assert.equal(t.proteina, 40);
  assert.equal(t.agua, 500);
  assert.equal(refeicaoPorHora(Date.parse("2026-12-03T15:30:00Z")), "almoco"); // 12h30
  assert.equal(sequencia((d) => d >= "2026-12-01", "2026-12-03"), 3);
});

test("sintomas: alerta para forte recente e contagem por dia da dose", () => {
  const s = [{ id: "s", sentido_em: "2026-12-02T10:00:00-03:00", sintoma: "nausea" as const, intensidade: 3 as const, observacao: null }];
  assert.equal(alertaSintomas(s, AGORA), true);
  assert.equal(alertaSintomas([{ ...s[0], intensidade: 1 }], AGORA), false);
  assert.equal(sintomasPorDiaDaDose(s, [dose("2026-11-30")])[2], 1);
});

test("lembrete da dose: janela de 3 h, uma vez por dia, só no dia ou até 2 dias de atraso", () => {
  const nove = Date.parse("2026-12-03T12:30:00Z"); // 9h30 em Brasília
  assert.equal(minutosDaHora("09:00:00"), 540);
  assert.equal(minutosDaHora("25:00"), null);
  assert.ok(lembreteDaDose(perfil, [dose("2026-11-26")], nove));
  assert.equal(lembreteDaDose(perfil, [dose("2026-11-26")], Date.parse("2026-12-03T11:00:00Z")), null); // 8h: antes do horário
  assert.equal(lembreteDaDose({ ...perfil, ultimo_lembrete: "2026-12-03" }, [dose("2026-11-26")], nove), null);
  assert.equal(lembreteDaDose({ ...perfil, lembrete_ativo: false }, [dose("2026-11-26")], nove), null);
  assert.equal(lembreteDaDose(perfil, [dose("2026-12-03")], nove), null); // já tomou
  assert.equal(lembreteDaDose(perfil, [dose("2026-11-28")], nove), null); // dose só dia 05
  assert.match(lembreteDaDose(perfil, [dose("2026-11-24")], nove)!.texto, /atrasada/);
  assert.equal(lembreteDaDose(perfil, [dose("2026-11-10")], nove), null); // atraso longo: não insiste
});

test("voz: valida e limita a proposta do modelo", () => {
  assert.deepEqual(validAcaoDieta({ tipo: "dieta_dose", dose_mg: "7,5", local: "coxa esquerda" }, AGORA), { tipo: "dieta_dose", dose_mg: 7.5, local: "coxa_esq", quando: null });
  assert.equal(validAcaoDieta({ tipo: "dieta_dose", dose_mg: 500 }, AGORA)!.tipo, "dieta_dose");
  assert.equal((validAcaoDieta({ tipo: "dieta_dose", dose_mg: 500 }, AGORA) as { dose_mg: number | null }).dose_mg, null);
  assert.deepEqual(validAcaoDieta({ tipo: "dieta_agua", litros: 0.5 }, AGORA), { tipo: "dieta_agua", ml: 500 });
  assert.equal(validAcaoDieta({ tipo: "dieta_refeicao", descricao: "" }, AGORA), null);
  assert.equal(validAcaoDieta({ tipo: "dieta_medida" }, AGORA), null);
  assert.equal((validAcaoDieta({ tipo: "dieta_sintoma", sintoma: "enjoo", intensidade: "forte" }, AGORA) as { intensidade: number }).intensidade, 3);
  assert.deepEqual(validAcaoDieta({ tipo: "dieta_apagar", registro: "copo" }, AGORA), { tipo: "dieta_apagar", registro: "agua" });
  assert.equal(validAcaoDieta({ tipo: "dieta_perfil", remedio: "qualquer" }, AGORA), null);
  assert.equal(validAcaoDieta({ tipo: "dieta_dose", quando: "2020-01-01T00:00:00Z" }, AGORA)!.tipo, "dieta_dose");
  assert.equal((validAcaoDieta({ tipo: "dieta_dose", quando: "2020-01-01T00:00:00Z" }, AGORA) as { quando: string | null }).quando, null);
  assert.equal(validAcaoDieta({ tipo: "outra" }, AGORA), null);
  assert.equal(localDeTexto("barriga do lado direito"), "abdomen_dir");
  assert.equal(sintomaDeTexto("enjoado"), "nausea");
});

test("contexto: palavras da Dieta e bloco sem orientar dose", () => {
  assert.ok(pedeDieta("Quanto de proteína falta hoje?"));
  assert.ok(pedeDieta("apliquei o Mounjaro"));
  assert.ok(!pedeDieta("Marca reunião amanhã"));
  assert.match(linhaDietaCurta(perfil), /Nunca oriente dose/);
  const r: Resumo = { ...RESUMO_VAZIO, perfil, doses: [dose("2026-11-26")] };
  const b = blocoDieta(r, AGORA);
  assert.match(b, /NUNCA sugira mudar, pular ou dobrar dose/);
  assert.match(b, /Próxima dose: hoje/);
  assert.match(blocoDieta(RESUMO_VAZIO, AGORA), /ainda não ligou/);
  const comTermo: Resumo = { ...r, refeicoes: [{ id: "r", comido_em: "2026-12-03T12:00:00-03:00", refeicao: "almoco", descricao: "almoço na Empresa X", calorias: null, proteina_g: null, carbo_g: null, gordura_g: null, fibra_g: null, origem: "texto", favorito: false }] };
  assert.doesNotMatch(blocoDieta(comTermo, AGORA, (t) => /empresa x/i.test(t)), /Empresa X/);
});

test("foto do prato: lê só JSON válido e arredonda", () => {
  const e = lerEstimativa('```json\n{"prato":true,"descricao":"arroz e feijão","calorias":512.6,"proteina_g":20.44,"carbo_g":80,"gordura_g":10,"fibra_g":9}\n```')!;
  assert.equal(e.calorias, 513);
  assert.equal(e.proteina_g, 20.4);
  assert.equal(e.confianca, "media");
  assert.equal(lerEstimativa("não sei"), null);
  assert.equal(lerEstimativa('{"prato":true,"descricao":"x","calorias":99999,"proteina_g":1,"carbo_g":1,"gordura_g":1,"fibra_g":1}'), null);
});

test("zod: rejeita campo extra, valor fora do limite e data futura", () => {
  assert.ok(DoseIn.safeParse({ dose_mg: 5, local: "coxa_dir" }).success);
  assert.ok(!DoseIn.safeParse({ dose_mg: 5, user_id: "x" }).success);
  assert.ok(!DoseIn.safeParse({ dose_mg: 0 }).success);
  assert.ok(!DoseIn.safeParse({ dose_mg: 5, aplicada_em: new Date(Date.now() + 3 * 86_400_000).toISOString() }).success);
  assert.ok(!RefeicaoIn.safeParse({ descricao: "   " }).success);
  assert.ok(PerfilIn.safeParse({ remedio: "semaglutida" }).success);
  assert.ok(!PerfilIn.safeParse({ remedio: "outro-qualquer" }).success);
});

test("PDF: WinAnsi com acentos, escapes e arquivo bem formado", () => {
  assert.deepEqual(winAnsi("ção"), [0xe7, 0xe3, 0x6f]);
  assert.deepEqual(winAnsi("(a)"), [0x5c, 0x28, 0x61, 0x5c, 0x29]);
  assert.deepEqual(winAnsi("–😀"), [0x96, 0x3f]);
  assert.ok(quebrar("palavra ".repeat(100), 10).length > 3);
  const linhas = Array.from({ length: 120 }, (_, i) => ({ tipo: "p" as const, texto: `Linha ${i} com acentuação` }));
  const pdf = gerarPdf([{ tipo: "h1", texto: "Relatório" }, ...linhas], "Rodapé");
  const s = Buffer.from(pdf).toString("latin1");
  assert.ok(s.startsWith("%PDF-1.4"));
  assert.ok(s.trimEnd().endsWith("%%EOF"));
  assert.match(s, /\/Count 3 /);
  const xref = Number(/startxref\n(\d+)/.exec(s)![1]);
  assert.equal(s.slice(xref, xref + 4), "xref");
  // Cada deslocamento da tabela aponta para o começo de um objeto.
  const offs = [...s.slice(xref).matchAll(/^(\d{10}) 00000 n $/gm)].map((m) => Number(m[1]));
  offs.forEach((o, i) => assert.ok(s.startsWith(`${i + 1} 0 obj`, o), `objeto ${i + 1}`));
});

test("relatório: recorta o período e resume peso, doses, sintomas e comida", () => {
  const todos: Resumo = {
    ...RESUMO_VAZIO, perfil,
    doses: [dose("2026-10-01"), dose("2026-11-19"), dose("2026-11-26")],
    medidas: [
      { id: "a", medido_em: "2026-11-15", peso_kg: 95, cintura_cm: 100, quadril_cm: null, peito_cm: null, braco_cm: null, coxa_cm: null },
      { id: "b", medido_em: "2026-12-01", peso_kg: 92, cintura_cm: null, quadril_cm: null, peito_cm: null, braco_cm: null, coxa_cm: null },
    ],
    sintomas: [{ id: "s", sentido_em: "2026-11-20T10:00:00-03:00", sintoma: "nausea", intensidade: 3, observacao: null }],
    refeicoes: [{ id: "r", comido_em: "2026-11-20T12:00:00-03:00", refeicao: "almoco", descricao: "x", calorias: 600, proteina_g: 40, carbo_g: null, gordura_g: null, fibra_g: 6, origem: "texto", favorito: false }],
  };
  assert.equal(noPeriodo(todos, "2026-11-01", "2026-12-03").doses.length, 2);
  const t = montarRelatorio(todos, "2026-11-01", "2026-12-03", AGORA).map((l) => l.texto).join("\n");
  assert.match(t, /de 95 kg .* para 92 kg .* 3 kg a menos/);
  assert.match(t, /Desde o início do tratamento \(100 kg\): 8 kg a menos/);
  assert.match(t, /2 doses no período; intervalos regulares/);
  assert.match(t, /Náusea|Enjoo/);
  assert.match(t, /proteína 40 g/);
  assert.doesNotMatch(t, /01\/10\/2026/);
});
