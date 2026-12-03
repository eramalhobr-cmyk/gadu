// Dieta: cálculos puros (sem banco, rede nem React). Datas no horário de Brasília.
// Nada aqui orienta dose: só conta, soma e estima a partir do que a pessoa registrou.
import {
  LOCAIS, MEIA_VIDA_DIAS, type Agua, type AtividadeReg, type Dose, type Estoque, type Local, type Medida, type Perfil,
  type Refeicao, type RefeicaoReg, type Resumo, type SintomaReg,
} from "./tipos.ts";

const TZ = "America/Sao_Paulo";
const DIA_MS = 86_400_000;
const fmtDia = new Intl.DateTimeFormat("en-CA", { timeZone: TZ, year: "numeric", month: "2-digit", day: "2-digit" });
const fmtHora = new Intl.DateTimeFormat("en-GB", { timeZone: TZ, hour: "2-digit", minute: "2-digit", hourCycle: "h23" });
const fmtSemana = new Intl.DateTimeFormat("en-US", { timeZone: TZ, weekday: "short" });
const SEMANA = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];

/** Dia (AAAA-MM-DD) em Brasília de um instante. Datas puras (AAAA-MM-DD) voltam iguais. */
export function diaSP(t: string | number | Date): string {
  if (typeof t === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t)) return t;
  return fmtDia.format(new Date(t));
}
/** Minutos desde a meia-noite em Brasília. */
export function minutosSP(t: number | Date): number {
  const [h, m] = fmtHora.format(new Date(t)).split(":").map(Number);
  return h * 60 + m;
}
export const diaSemanaSP = (t: number | Date): number => SEMANA.indexOf(fmtSemana.format(new Date(t)));
/** Diferença em dias entre duas datas AAAA-MM-DD (b - a). */
export const difDias = (a: string, b: string): number => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DIA_MS);
export const somaDias = (dia: string, n: number): string => new Date(Date.parse(`${dia}T12:00:00Z`) + n * DIA_MS).toISOString().slice(0, 10);
const r1 = (n: number) => Math.round(n * 10) / 10;

// ----- Corpo -------------------------------------------------------------------------------------------------
export function imc(pesoKg: number | null | undefined, alturaCm: number | null | undefined): number | null {
  if (!pesoKg || !alturaCm) return null;
  const m = alturaCm / 100;
  return r1(pesoKg / (m * m));
}
export function faixaImc(v: number | null): string | null {
  if (v === null) return null;
  if (v < 18.5) return "abaixo do peso";
  if (v < 25) return "peso adequado";
  if (v < 30) return "sobrepeso";
  if (v < 35) return "obesidade grau 1";
  if (v < 40) return "obesidade grau 2";
  return "obesidade grau 3";
}
const porData = <T,>(xs: T[], col: (x: T) => string) => [...xs].sort((a, b) => col(a).localeCompare(col(b)));
/** Registros de peso em ordem (mais antigo primeiro). */
export const pesos = (medidas: Medida[]) => porData(medidas.filter((m) => typeof m.peso_kg === "number"), (m) => m.medido_em).map((m) => ({ dia: m.medido_em, kg: Number(m.peso_kg) }));
export function pesoAtual(medidas: Medida[]): number | null {
  const p = pesos(medidas);
  return p.length ? p[p.length - 1].kg : null;
}
export function pesoInicial(perfil: Perfil | null, medidas: Medida[]): number | null {
  if (perfil?.peso_inicial_kg) return Number(perfil.peso_inicial_kg);
  const p = pesos(medidas);
  return p.length ? p[0].kg : null;
}
/** Ritmo em kg por semana nas últimas 4 semanas (negativo = perdendo). Precisa de 2 pesos com 7+ dias entre eles. */
export function ritmoSemanal(medidas: Medida[], hoje: string): number | null {
  const p = pesos(medidas).filter((x) => difDias(x.dia, hoje) <= 28);
  if (p.length < 2) return null;
  const dias = difDias(p[0].dia, p[p.length - 1].dia);
  if (dias < 7) return null;
  return r1(((p[p.length - 1].kg - p[0].kg) / dias) * 7);
}
export type Progresso = { inicial: number; atual: number; perdido: number; pct: number; meta: number | null; faltam: number | null; pctMeta: number | null };
export function progressoPeso(perfil: Perfil | null, medidas: Medida[]): Progresso | null {
  const inicial = pesoInicial(perfil, medidas);
  const atual = pesoAtual(medidas);
  if (inicial === null || atual === null) return null;
  const meta = perfil?.peso_meta_kg ? Number(perfil.peso_meta_kg) : null;
  const perdido = r1(inicial - atual);
  const faltam = meta !== null ? r1(Math.max(0, atual - meta)) : null;
  const pctMeta = meta !== null && inicial > meta ? Math.max(0, Math.min(100, Math.round(((inicial - atual) / (inicial - meta)) * 100))) : null;
  return { inicial, atual, perdido, pct: r1((perdido / inicial) * 100), meta, faltam, pctMeta };
}

// ----- Metas do dia --------------------------------------------------------------------------------------------
/** Meta de proteína em gramas: g por kg × peso atual (ou o inicial). Sem peso: null. */
export function metaProteina(perfil: Perfil | null, medidas: Medida[]): number | null {
  if (!perfil) return null;
  const peso = pesoAtual(medidas) ?? pesoInicial(perfil, medidas);
  return peso ? Math.round(peso * Number(perfil.proteina_g_kg)) : null;
}
export type Totais = { calorias: number; proteina: number; carbo: number; gordura: number; fibra: number; agua: number; refeicoes: number };
export function totaisDoDia(refeicoes: RefeicaoReg[], agua: Agua[], dia: string): Totais {
  const t: Totais = { calorias: 0, proteina: 0, carbo: 0, gordura: 0, fibra: 0, agua: 0, refeicoes: 0 };
  for (const r of refeicoes) {
    if (diaSP(r.comido_em) !== dia) continue;
    t.refeicoes++;
    t.calorias += Number(r.calorias ?? 0);
    t.proteina += Number(r.proteina_g ?? 0);
    t.carbo += Number(r.carbo_g ?? 0);
    t.gordura += Number(r.gordura_g ?? 0);
    t.fibra += Number(r.fibra_g ?? 0);
  }
  for (const a of agua) if (diaSP(a.bebido_em) === dia) t.agua += a.ml;
  return { ...t, proteina: r1(t.proteina), carbo: r1(t.carbo), gordura: r1(t.gordura), fibra: r1(t.fibra) };
}
/** Sugestão de refeição pela hora (Brasília). */
export function refeicaoPorHora(t: number | Date): Refeicao {
  const m = minutosSP(t);
  if (m < 10 * 60 + 30) return "cafe";
  if (m < 15 * 60) return "almoco";
  if (m < 18 * 60) return "lanche";
  if (m < 21 * 60 + 30) return "jantar";
  return "ceia";
}

// ----- Doses ---------------------------------------------------------------------------------------------------
export const ultimaDose = (doses: Dose[]): Dose | null => porData(doses, (d) => d.aplicada_em).at(-1) ?? null;
export type ProximaDose = { dia: string; hoje: boolean; atrasada: boolean; diasAte: number; jaTomouHoje: boolean };
/**
 * Próxima dose: semanal = 7 dias depois da última (ou o dia da semana escolhido); diária = hoje, se ainda não tomou.
 * Atrasada = o dia já passou sem registro. Sem perfil ou sem dado nenhum para calcular: null.
 */
export function proximaDose(perfil: Perfil | null, doses: Dose[], agora: number): ProximaDose | null {
  if (!perfil) return null;
  const hoje = diaSP(agora);
  const ult = ultimaDose(doses);
  const ultDia = ult ? diaSP(ult.aplicada_em) : null;
  const jaTomouHoje = ultDia === hoje;
  let dia: string | null = null;
  if (perfil.frequencia === "diaria") dia = jaTomouHoje ? somaDias(hoje, 1) : hoje;
  else if (ultDia) dia = somaDias(ultDia, 7);
  else if (perfil.dia_semana !== null && perfil.dia_semana !== undefined) {
    const dif = (perfil.dia_semana - diaSemanaSP(agora) + 7) % 7;
    dia = somaDias(hoje, dif);
  }
  if (!dia) return null;
  const diasAte = difDias(hoje, dia);
  return { dia, hoje: diasAte === 0, atrasada: diasAte < 0, diasAte, jaTomouHoje };
}
/** "08:30" ou "08:30:00" → minutos do dia; inválido → null. */
export function minutosDaHora(h: string | null | undefined): number | null {
  const m = /^([01]\d|2[0-3]):([0-5]\d)(?::[0-5]\d)?$/.exec(h ?? "");
  return m ? Number(m[1]) * 60 + Number(m[2]) : null;
}
/**
 * Lembrete da dose (cron): só com o lembrete ligado, na janela de 3 h depois do horário, uma vez por dia,
 * quando a dose é hoje ou está atrasada há no máximo 2 dias, e a pessoa ainda não registrou a dose de hoje.
 */
export function lembreteDaDose(perfil: Perfil | null, doses: Dose[], agora: number): { titulo: string; texto: string } | null {
  if (!perfil?.lembrete_ativo) return null;
  const hora = minutosDaHora(perfil.hora_lembrete);
  if (hora === null) return null;
  const min = minutosSP(agora);
  if (min < hora || min > hora + 180) return null;
  const hoje = diaSP(agora);
  if (perfil.ultimo_lembrete && String(perfil.ultimo_lembrete).slice(0, 10) >= hoje) return null;
  const p = proximaDose(perfil, doses, agora);
  if (!p || p.jaTomouHoje) return null;
  if (!p.hoje && !(p.atrasada && p.diasAte >= -2)) return null;
  return { titulo: "Dose do remédio", texto: p.atrasada ? "A dose está atrasada. Registre quando aplicar." : "Hoje é dia da dose. Registre quando aplicar." };
}
/** Rodízio: o local usado há mais tempo (os nunca usados primeiro, na ordem da lista). */
export function proximoLocal(doses: Dose[]): Local {
  const ultimo = new Map<Local, string>();
  for (const d of doses) if (d.local && (!ultimo.has(d.local) || ultimo.get(d.local)! < d.aplicada_em)) ultimo.set(d.local, d.aplicada_em);
  const nunca = LOCAIS.find((l) => !ultimo.has(l));
  if (nunca) return nunca;
  return [...LOCAIS].sort((a, b) => ultimo.get(a)!.localeCompare(ultimo.get(b)!))[0];
}
/** Locais em ordem de uso recente (o último primeiro), para o mapa do corpo. */
export function usoDosLocais(doses: Dose[]): Map<Local, { vezes: number; ultimo: string }> {
  const m = new Map<Local, { vezes: number; ultimo: string }>();
  for (const d of doses) {
    if (!d.local) continue;
    const x = m.get(d.local);
    m.set(d.local, { vezes: (x?.vezes ?? 0) + 1, ultimo: !x || x.ultimo < d.aplicada_em ? d.aplicada_em : x.ultimo });
  }
  return m;
}
/** Doses registradas no dia da semana mais comum (para sugerir o dia do lembrete). */
export function sequenciaDoses(perfil: Perfil | null, doses: Dose[]): number {
  if (!perfil || perfil.frequencia !== "semanal") return 0;
  const dias = porData(doses, (d) => d.aplicada_em).map((d) => diaSP(d.aplicada_em)).reverse();
  let n = dias.length ? 1 : 0;
  for (let i = 1; i < dias.length; i++) {
    const gap = difDias(dias[i], dias[i - 1]);
    if (gap >= 5 && gap <= 9) n++;
    else break;
  }
  return n;
}

export type PontoCurva = { dia: string; nivel: number };
/**
 * Curva ESTIMADA do remédio no corpo (mg equivalentes), somando o decaimento exponencial de cada dose pela meia-vida
 * pública do princípio ativo. Não é exame nem orientação: só um desenho para entender o ritmo da semana.
 */
export function curvaNivel(perfil: Perfil | null, doses: Dose[], agora: number, dias = 28): { pontos: PontoCurva[]; agora: number; meiaVida: number } | null {
  const hl = perfil ? MEIA_VIDA_DIAS[perfil.remedio] : null;
  if (!hl || !doses.length) return null;
  const nivelEm = (t: number) => doses.reduce((s, d) => {
    const dt = (t - Date.parse(d.aplicada_em)) / DIA_MS;
    return dt < 0 ? s : s + Number(d.dose_mg) * Math.pow(0.5, dt / hl);
  }, 0);
  const pontos: PontoCurva[] = [];
  const hoje = diaSP(agora);
  for (let i = dias - 1; i >= -7; i--) {
    const dia = somaDias(hoje, -i);
    pontos.push({ dia, nivel: Math.round(nivelEm(Date.parse(`${dia}T15:00:00Z`)) * 100) / 100 });
  }
  return { pontos, agora: Math.round(nivelEm(agora) * 100) / 100, meiaVida: hl };
}

// ----- Estoque -------------------------------------------------------------------------------------------------
export type EstoqueInfo = { comprado: number; usadas: number; restante: number; acabaEm: string | null; repor: boolean; custoMes: number | null; custoTotal: number };
/** Doses compradas menos as aplicadas desde a primeira compra. Avisa repor com 1 dose (semanal) ou 7 (diária). */
export function estoqueInfo(perfil: Perfil | null, estoque: Estoque[], doses: Dose[], agora: number): EstoqueInfo | null {
  if (!estoque.length) return null;
  const inicio = porData(estoque, (e) => e.comprado_em)[0].comprado_em;
  const comprado = estoque.reduce((s, e) => s + e.doses, 0);
  const usadas = doses.filter((d) => diaSP(d.aplicada_em) >= inicio).length;
  const restante = Math.max(0, comprado - usadas);
  const diaria = perfil?.frequencia === "diaria";
  const passo = diaria ? 1 : 7;
  const prox = proximaDose(perfil, doses, agora);
  const base = prox ? prox.dia : diaSP(agora);
  const acabaEm = restante > 0 ? somaDias(base, (restante - 1) * passo + passo) : null;
  const pagos = estoque.filter((e) => typeof e.preco === "number" && e.preco > 0);
  const custoTotal = Math.round(pagos.reduce((s, e) => s + Number(e.preco), 0) * 100) / 100;
  const dosesPagas = pagos.reduce((s, e) => s + e.doses, 0);
  const custoMes = dosesPagas ? Math.round((custoTotal / dosesPagas) * (diaria ? 30 : 4.33) * 100) / 100 : null;
  return { comprado, usadas, restante, acabaEm, repor: restante <= (diaria ? 7 : 1), custoMes, custoTotal };
}

// ----- Sintomas ------------------------------------------------------------------------------------------------
/** Sinal de alerta: sintoma forte nas últimas 48 h, ou 2+ vômitos em 24 h. Mostra o texto fixo de procurar o médico. */
export function alertaSintomas(sintomas: SintomaReg[], agora: number): boolean {
  const em = (h: number) => sintomas.filter((s) => agora - Date.parse(s.sentido_em) <= h * 3_600_000 && Date.parse(s.sentido_em) <= agora + 60_000);
  return em(48).some((s) => s.intensidade === 3) || em(24).filter((s) => s.sintoma === "vomito").length >= 2;
}
/** Sintomas por dia depois da dose (0 = dia da dose … 6), para ver se aparecem logo depois da aplicação. */
export function sintomasPorDiaDaDose(sintomas: SintomaReg[], doses: Dose[]): number[] {
  const dias = porData(doses, (d) => d.aplicada_em).map((d) => diaSP(d.aplicada_em));
  const out = [0, 0, 0, 0, 0, 0, 0];
  for (const s of sintomas) {
    const ds = diaSP(s.sentido_em);
    const antes = dias.filter((d) => d <= ds).at(-1);
    if (!antes) continue;
    const n = difDias(antes, ds);
    if (n >= 0 && n <= 6) out[n]++;
  }
  return out;
}
export function sintomasRecentes(sintomas: SintomaReg[], agora: number, dias = 7) {
  const de = somaDias(diaSP(agora), -dias + 1);
  const m = new Map<string, { vezes: number; max: number }>();
  for (const s of sintomas) {
    if (diaSP(s.sentido_em) < de) continue;
    const x = m.get(s.sintoma);
    m.set(s.sintoma, { vezes: (x?.vezes ?? 0) + 1, max: Math.max(x?.max ?? 0, s.intensidade) });
  }
  return [...m.entries()].sort((a, b) => b[1].vezes - a[1].vezes).map(([sintoma, v]) => ({ sintoma, ...v }));
}

// ----- Atividade ----------------------------------------------------------------------------------------------
export function minutosSemana(atividades: AtividadeReg[], agora: number): number {
  const de = somaDias(diaSP(agora), -6);
  return atividades.filter((a) => diaSP(a.feito_em) >= de).reduce((s, a) => s + a.minutos, 0);
}

// ----- Sequências e conquistas ---------------------------------------------------------------------------------
/** Dias seguidos (terminando hoje ou ontem) em que `ok(dia)` vale. */
export function sequencia(ok: (dia: string) => boolean, hoje: string, max = 366): number {
  let d = ok(hoje) ? hoje : somaDias(hoje, -1);
  let n = 0;
  while (n < max && ok(d)) { n++; d = somaDias(d, -1); }
  return n;
}
export type Conquista = { id: string; titulo: string; feito: boolean; detalhe: string };
export type Sequencias = { registro: number; agua: number; proteina: number; doses: number };
export function sequencias(r: Resumo, agora: number): Sequencias {
  const hoje = diaSP(agora);
  const diasRegistro = new Set<string>([
    ...r.refeicoes.map((x) => diaSP(x.comido_em)), ...r.agua.map((x) => diaSP(x.bebido_em)), ...r.doses.map((x) => diaSP(x.aplicada_em)),
    ...r.medidas.map((x) => x.medido_em), ...r.sintomas.map((x) => diaSP(x.sentido_em)), ...r.atividades.map((x) => diaSP(x.feito_em)),
  ]);
  const metaAgua = r.perfil?.agua_ml_meta ?? 2000;
  const metaProt = metaProteina(r.perfil, r.medidas);
  return {
    registro: sequencia((d) => diasRegistro.has(d), hoje),
    agua: sequencia((d) => totaisDoDia([], r.agua, d).agua >= metaAgua, hoje),
    proteina: metaProt ? sequencia((d) => totaisDoDia(r.refeicoes, [], d).proteina >= metaProt, hoje) : 0,
    doses: sequenciaDoses(r.perfil, r.doses),
  };
}
export function conquistas(r: Resumo, agora: number): Conquista[] {
  const s = sequencias(r, agora);
  const prog = progressoPeso(r.perfil, r.medidas);
  const pct = prog?.pct ?? 0;
  const c = (id: string, titulo: string, feito: boolean, detalhe: string): Conquista => ({ id, titulo, feito, detalhe });
  return [
    c("primeira_dose", "Primeira dose registrada", r.doses.length > 0, "Registre uma dose."),
    c("doses_4", "Um mês de doses em dia", s.doses >= 4, `${Math.min(s.doses, 4)} de 4 semanas seguidas.`),
    c("agua_7", "Uma semana de água na meta", s.agua >= 7, `${Math.min(s.agua, 7)} de 7 dias.`),
    c("proteina_7", "Uma semana de proteína na meta", s.proteina >= 7, `${Math.min(s.proteina, 7)} de 7 dias.`),
    c("registro_30", "30 dias registrando", s.registro >= 30, `${Math.min(s.registro, 30)} de 30 dias seguidos.`),
    c("peso_5", "5% do peso inicial", pct >= 5, prog ? `${Math.max(0, pct).toLocaleString("pt-BR")}% até agora.` : "Registre o peso."),
    c("peso_10", "10% do peso inicial", pct >= 10, prog ? `${Math.max(0, pct).toLocaleString("pt-BR")}% até agora.` : "Registre o peso."),
    c("meta_peso", "Peso-alvo alcançado", !!prog && prog.meta !== null && prog.atual <= prog.meta, prog?.meta ? `Faltam ${prog.faltam?.toLocaleString("pt-BR")} kg.` : "Defina o peso-alvo."),
  ];
}
