// Relatório da Dieta para levar ao médico: só o que a pessoa registrou no período, com os cálculos do app. Puro.
import { difDias, diaSP, faixaImc, imc, pesoInicial, sintomasPorDiaDaDose } from "./calculos.ts";
import { linhaTratamento } from "./contexto.ts";
import type { LinhaPdf } from "./pdf.ts";
import { ATIVIDADE_NOME, INTENSIDADE_NOME, LOCAL_NOME, SINTOMA_NOME, type Resumo, type Sintoma } from "./tipos.ts";

const n = (v: number, c = 1) => v.toLocaleString("pt-BR", { maximumFractionDigits: c, minimumFractionDigits: 0 });
const dma = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const MAX_LISTA = 60;

/** Recorta o resumo para o período [de, ate] (dias em Brasília, inclusive). */
export function noPeriodo(r: Resumo, de: string, ate: string): Resumo {
  const dentro = (t: string) => { const d = diaSP(t); return d >= de && d <= ate; };
  return {
    ...r,
    doses: r.doses.filter((x) => dentro(x.aplicada_em)),
    estoque: r.estoque.filter((x) => dentro(x.comprado_em)),
    medidas: r.medidas.filter((x) => dentro(x.medido_em)),
    fotos: [],
    refeicoes: r.refeicoes.filter((x) => dentro(x.comido_em)),
    agua: r.agua.filter((x) => dentro(x.bebido_em)),
    sintomas: r.sintomas.filter((x) => dentro(x.sentido_em)),
    atividades: r.atividades.filter((x) => dentro(x.feito_em)),
  };
}

/** Linhas do relatório. `todos` = registros sem recorte (para o peso inicial); `agora` = data de emissão. */
export function montarRelatorio(todos: Resumo, de: string, ate: string, agora: number): LinhaPdf[] {
  const p = todos.perfil;
  const r = noPeriodo(todos, de, ate);
  const L: LinhaPdf[] = [];
  const h2 = (t: string) => L.push({ tipo: "h2", texto: t });
  const pp = (t: string) => L.push({ tipo: "p", texto: t });
  const mut = (t: string) => L.push({ tipo: "mut", texto: t });

  L.push({ tipo: "h1", texto: "Relatório da Dieta" });
  mut(`Período: ${dma(de)} a ${dma(ate)} (${difDias(de, ate) + 1} dias). Emitido em ${dma(diaSP(agora))}.`);
  mut("Dados registrados pela própria pessoa no GaDu. Valores de comida são estimativas. Não substitui exame nem consulta.");
  if (!p) { pp("A Dieta não está ligada."); return L; }

  h2("Tratamento");
  pp(linhaTratamento(p) + ".");
  if (p.inicio) pp(`Começou em ${dma(p.inicio)}.`);
  if (p.medico) pp(`Médico: ${p.medico}.`);

  h2("Peso e medidas");
  const pesosPer = [...r.medidas].filter((m) => typeof m.peso_kg === "number").sort((a, b) => a.medido_em.localeCompare(b.medido_em));
  const inicial = pesoInicial(p, todos.medidas);
  if (pesosPer.length) {
    const primeiro = Number(pesosPer[0].peso_kg), ultimo = Number(pesosPer.at(-1)!.peso_kg);
    const dif = ultimo - primeiro;
    pp(`No período: de ${n(primeiro)} kg (${dma(pesosPer[0].medido_em)}) para ${n(ultimo)} kg (${dma(pesosPer.at(-1)!.medido_em)}), ${dif <= 0 ? `${n(-dif)} kg a menos` : `${n(dif)} kg a mais`}.`);
    if (inicial) pp(`Desde o início do tratamento (${n(inicial)} kg): ${ultimo <= inicial ? `${n(inicial - ultimo)} kg a menos (${n(((inicial - ultimo) / inicial) * 100)}%)` : `${n(ultimo - inicial)} kg a mais`}.`);
    const v = imc(ultimo, p.altura_cm);
    if (v) pp(`IMC atual: ${n(v)} (${faixaImc(v)}).`);
    if (p.peso_meta_kg) pp(`Peso-alvo: ${n(Number(p.peso_meta_kg))} kg.`);
  } else pp("Nenhum peso registrado no período.");
  const comMedida = [...r.medidas].filter((m) => m.cintura_cm || m.quadril_cm || m.peito_cm || m.braco_cm || m.coxa_cm || m.peso_kg).sort((a, b) => a.medido_em.localeCompare(b.medido_em));
  for (const m of comMedida.slice(-MAX_LISTA)) {
    const partes = [m.peso_kg ? `${n(Number(m.peso_kg))} kg` : "", m.cintura_cm ? `cintura ${n(Number(m.cintura_cm))} cm` : "", m.quadril_cm ? `quadril ${n(Number(m.quadril_cm))} cm` : "", m.peito_cm ? `peito ${n(Number(m.peito_cm))} cm` : "", m.braco_cm ? `braço ${n(Number(m.braco_cm))} cm` : "", m.coxa_cm ? `coxa ${n(Number(m.coxa_cm))} cm` : ""].filter(Boolean);
    pp(`${dma(m.medido_em)}: ${partes.join(", ")}`);
  }

  h2("Doses");
  const doses = [...r.doses].sort((a, b) => a.aplicada_em.localeCompare(b.aplicada_em));
  if (!doses.length) pp("Nenhuma dose registrada no período.");
  for (const d of doses.slice(-MAX_LISTA)) pp(`${dma(diaSP(d.aplicada_em))}: ${n(Number(d.dose_mg), 2)} mg${d.local ? `, ${LOCAL_NOME[d.local].toLowerCase()}` : ""}${d.observacao ? `. ${d.observacao}` : ""}`);
  if (doses.length > 1 && p.frequencia === "semanal") {
    const intervalos = doses.slice(1).map((d, i) => difDias(diaSP(doses[i].aplicada_em), diaSP(d.aplicada_em)));
    const fora = intervalos.filter((x) => x > 8).length;
    pp(`${doses.length} doses no período${fora ? `; ${fora} intervalo(s) maior(es) que 8 dias` : "; intervalos regulares"}.`);
  }

  h2("Sintomas");
  if (!r.sintomas.length) pp("Nenhum sintoma registrado no período.");
  else {
    const por = new Map<Sintoma, { vezes: number; max: number }>();
    for (const s of r.sintomas) { const x = por.get(s.sintoma) ?? { vezes: 0, max: 0 }; x.vezes++; x.max = Math.max(x.max, s.intensidade); por.set(s.sintoma, x); }
    for (const [s, x] of [...por.entries()].sort((a, b) => b[1].vezes - a[1].vezes)) pp(`${SINTOMA_NOME[s]}: ${x.vezes} vez(es), no máximo ${INTENSIDADE_NOME[x.max as 1 | 2 | 3].toLowerCase()}.`);
    const dias = sintomasPorDiaDaDose(r.sintomas, todos.doses);
    if (dias.some((v) => v > 0)) pp(`Por dia depois da dose (dia da dose, +1, +2...): ${dias.join(", ")}.`);
    const fortes = r.sintomas.filter((s) => s.intensidade === 3).sort((a, b) => a.sentido_em.localeCompare(b.sentido_em));
    for (const s of fortes.slice(-20)) pp(`Forte em ${dma(diaSP(s.sentido_em))}: ${SINTOMA_NOME[s.sintoma]}${s.observacao ? `. ${s.observacao}` : ""}`);
  }

  h2("Alimentação e água");
  const diasComida = new Set(r.refeicoes.map((x) => diaSP(x.comido_em)));
  const diasAgua = new Set(r.agua.map((x) => diaSP(x.bebido_em)));
  if (!diasComida.size && !diasAgua.size) pp("Nada registrado no período.");
  else {
    const soma = (k: "proteina_g" | "fibra_g" | "calorias") => r.refeicoes.reduce((t, x) => t + Number(x[k] ?? 0), 0);
    if (diasComida.size) {
      pp(`${r.refeicoes.length} refeições em ${diasComida.size} dia(s) com registro.`);
      pp(`Média por dia com registro: proteína ${n(soma("proteina_g") / diasComida.size, 0)} g, fibra ${n(soma("fibra_g") / diasComida.size, 0)} g, ${n(soma("calorias") / diasComida.size, 0)} kcal.`);
    }
    if (diasAgua.size) pp(`Água: média de ${n(r.agua.reduce((t, x) => t + x.ml, 0) / diasAgua.size / 1000, 2)} litros por dia com registro (meta ${n(p.agua_ml_meta / 1000, 2)} litros).`);
  }

  h2("Atividade física");
  if (!r.atividades.length) pp("Nenhuma atividade registrada no período.");
  else {
    const total = r.atividades.reduce((t, a) => t + a.minutos, 0);
    const semanas = Math.max(1, (difDias(de, ate) + 1) / 7);
    pp(`${total} minutos no período, média de ${n(total / semanas, 0)} minutos por semana.`);
    const por = new Map<string, number>();
    for (const a of r.atividades) por.set(ATIVIDADE_NOME[a.tipo], (por.get(ATIVIDADE_NOME[a.tipo]) ?? 0) + a.minutos);
    pp([...por.entries()].map(([k, v]) => `${k}: ${v} min`).join("; ") + ".");
  }
  return L;
}
