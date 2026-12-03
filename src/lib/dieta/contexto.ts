// Conversa: o que a Dieta acrescenta ao contexto do GaDu. Puro (o carregamento fica no chat).
// Só números registrados pela pessoa e cálculos do app; estimativas aparecem como estimativas. Nunca orienta dose.
import {
  alertaSintomas, curvaNivel, diaSP, estoqueInfo, faixaImc, imc, metaProteina, minutosSemana, pesoAtual, progressoPeso,
  proximaDose, proximoLocal, ritmoSemanal, sequencias, sintomasRecentes, totaisDoDia, ultimaDose,
} from "./calculos.ts";
import { DIAS_SEMANA, INTENSIDADE_NOME, LOCAL_NOME, REFEICAO_NOME, REMEDIO_NOME, SINTOMA_NOME, type Perfil, type Resumo, type Sintoma } from "./tipos.ts";

const PALAVRAS = /\b(?:dieta|dose|doses|remedio|monjaro|mounjaro|ozempic|wegovy|zepbound|saxenda|rybelsus|victoza|tirzepatida|semaglutida|liraglutida|glp|caneta|canetas|apliquei|aplicar|aplicacao|injecao|injetei|proteina|proteinas|fibra|fibras|caloria|calorias|kcal|macro|macros|comi|comer|almocei|almoco|jantei|jantar|lanchei|lanche|cafe da manha|refeicao|refeicoes|bebi|beber|agua|peso|pesei|pesando|emagreci|emagrecer|engordei|quilos|kg|cintura|quadril|medidas|imc|enjoo|enjoado|enjoada|nausea|vomitei|vomito|diarreia|intestino|azia|sintoma|sintomas|caminhei|caminhada|corri|treinei|academia|exercicio|musculacao)\b/;
const norm = (t: string) => t.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

/** Mensagem que pode precisar dos dados da Dieta. */
export const pedeDieta = (m: string) => PALAVRAS.test(norm(m));

const n = (v: number, casas = 1) => v.toLocaleString("pt-BR", { maximumFractionDigits: casas });
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const diaNome = (d: string) => DIAS_SEMANA[new Date(`${d}T12:00:00Z`).getUTCDay()];

export function linhaTratamento(p: Perfil): string {
  const partes = [REMEDIO_NOME[p.remedio] + (p.nome_comercial ? ` (${p.nome_comercial})` : "") + (p.manipulado ? ", manipulado" : "")];
  if (p.dose_mg) partes.push(`${n(Number(p.dose_mg), 2)} mg`);
  partes.push(p.frequencia === "diaria" ? "todo dia" : p.dia_semana !== null ? `semanal, às ${DIAS_SEMANA[p.dia_semana]}s` : "semanal");
  partes.push(p.via === "oral" ? "comprimido" : "injeção");
  if (p.lembrete_ativo && p.hora_lembrete) partes.push(`lembrete às ${p.hora_lembrete}`);
  return partes.join(", ");
}

/** Linha curta quando a mensagem não é sobre a Dieta: o modelo sabe que ela existe e quais ações usar. */
export function linhaDietaCurta(p: Perfil): string {
  return `\n\nDIETA: a pessoa acompanha o tratamento no GaDu (${linhaTratamento(p)}). Se ela falar de remédio, comida, água, peso, sintomas ou exercício, use as ações "dieta_*". Nunca oriente dose.`;
}

/** Bloco completo (pergunta sobre a Dieta ou tela Dieta aberta). */
export function blocoDieta(r: Resumo, agora: number, bloqueado: (t: string) => boolean = () => false): string {
  const p = r.perfil;
  if (!p) return `\n\nDIETA: a pessoa ainda não ligou a Dieta. Se ela quiser, pergunte qual remédio usa e proponha {"tipo":"dieta_perfil","remedio":"..."}; ou diga que dá para ligar na tela Dieta.`;
  const hoje = diaSP(agora);
  const L: string[] = [`\n\nDIETA (dados registrados pela pessoa no GaDu; valores de comida são estimativas; NUNCA sugira mudar, pular ou dobrar dose):`];
  L.push(`- Tratamento: ${linhaTratamento(p)}${p.medico ? `; médico: ${p.medico}` : ""}${p.inicio ? `; começou em ${ddmm(p.inicio)}` : ""}.`);
  const ult = ultimaDose(r.doses);
  const prox = proximaDose(p, r.doses, agora);
  if (ult) L.push(`- Última dose: ${n(Number(ult.dose_mg), 2)} mg, ${diaNome(diaSP(ult.aplicada_em))} ${ddmm(diaSP(ult.aplicada_em))}${ult.local ? `, ${LOCAL_NOME[ult.local].toLowerCase()}` : ""}.`);
  else L.push("- Nenhuma dose registrada ainda.");
  if (prox) L.push(`- Próxima dose: ${prox.atrasada ? `ATRASADA desde ${ddmm(prox.dia)}` : prox.hoje ? "hoje" : `${diaNome(prox.dia)} ${ddmm(prox.dia)} (em ${prox.diasAte} dia${prox.diasAte === 1 ? "" : "s"})`}${prox.jaTomouHoje ? "; já tomou hoje" : ""}.${p.via !== "oral" ? ` Próximo local do rodízio: ${LOCAL_NOME[proximoLocal(r.doses)].toLowerCase()}.` : ""}`);
  const curva = curvaNivel(p, r.doses, agora);
  if (curva) L.push(`- Nível estimado do remédio agora: cerca de ${n(curva.agora, 1)} mg equivalentes (estimativa pela meia-vida de ${n(curva.meiaVida, 1)} dias; não é exame).`);
  const t = totaisDoDia(r.refeicoes, r.agua, hoje);
  const mp = metaProteina(p, r.medidas);
  L.push(`- Hoje: proteína ${n(t.proteina, 0)}${mp ? ` de ${mp} g (faltam ${Math.max(0, Math.round(mp - t.proteina))} g)` : " g"}; fibra ${n(t.fibra, 0)} de ${p.fibra_g_meta} g; água ${n(t.agua / 1000, 2)} de ${n(p.agua_ml_meta / 1000, 2)} litros; ${t.calorias} kcal${p.calorias_meta ? ` de ${p.calorias_meta}` : ""}; ${t.refeicoes} refeição(ões).`);
  const deHoje = r.refeicoes.filter((x) => diaSP(x.comido_em) === hoje && !bloqueado(x.descricao)).slice(0, 6);
  if (deHoje.length) L.push(`- Refeições de hoje: ${deHoje.map((x) => `${REFEICAO_NOME[x.refeicao]}: ${x.descricao}${x.proteina_g ? ` (${n(Number(x.proteina_g), 0)} g prot.)` : ""}`).join("; ")}.`);
  const prog = progressoPeso(p, r.medidas);
  const peso = pesoAtual(r.medidas);
  if (prog) {
    const ritmo = ritmoSemanal(r.medidas, hoje);
    const v = imc(peso, p.altura_cm);
    L.push(`- Peso: ${n(prog.atual)} kg agora; começou com ${n(prog.inicial)} kg; ${prog.perdido >= 0 ? `perdeu ${n(prog.perdido)} kg (${n(prog.pct)}%)` : `ganhou ${n(-prog.perdido)} kg`}${prog.meta ? `; peso-alvo ${n(prog.meta)} kg (faltam ${n(prog.faltam ?? 0)} kg)` : ""}${ritmo !== null ? `; ritmo ${n(ritmo)} kg por semana` : ""}${v ? `; IMC ${n(v)} (${faixaImc(v)})` : ""}.`);
  } else L.push("- Peso: nenhum registro ainda.");
  const est = estoqueInfo(p, r.estoque, r.doses, agora);
  if (est) L.push(`- Estoque do remédio: ${est.restante} dose(s) restante(s)${est.acabaEm ? `, acaba por volta de ${ddmm(est.acabaEm)}` : ""}${est.repor ? " (hora de repor)" : ""}${est.custoMes ? `; custo médio de R$ ${n(est.custoMes, 2)} por mês` : ""}.`);
  const sint = sintomasRecentes(r.sintomas, agora);
  if (sint.length) L.push(`- Sintomas nos últimos 7 dias: ${sint.map((s) => `${SINTOMA_NOME[s.sintoma as Sintoma]} ${s.vezes}x (até ${INTENSIDADE_NOME[s.max as 1 | 2 | 3].toLowerCase()})`).join("; ")}.`);
  if (alertaSintomas(r.sintomas, agora)) L.push("- ALERTA: sintoma forte ou repetido recente. Diga com calma para procurar o médico ou um pronto atendimento se não passar.");
  const min = minutosSemana(r.atividades, agora);
  if (min) L.push(`- Atividade: ${min} minutos nos últimos 7 dias.`);
  const s = sequencias(r, agora);
  L.push(`- Sequências: ${s.registro} dia(s) registrando; água na meta ${s.agua} dia(s); proteína na meta ${s.proteina} dia(s).`);
  return L.join("\n");
}
