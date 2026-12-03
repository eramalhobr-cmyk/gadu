// Servidor: transforma as propostas de Dieta em cartões SÓ com os dados da própria pessoa (cliente da sessão + user_id).
// Nada é gravado aqui: quem grava é a pessoa (toque ou "sim"), pelas rotas /api/dieta/*.
import type { SessionDb } from "../core/types.ts";
import type { AcaoDieta, ChatActionDieta } from "./acoes.ts";
import { proximoLocal, refeicaoPorHora } from "./calculos.ts";
import { carregarPerfil, numeros } from "./db.ts";
import type { PerfilPatch } from "./esquemas.ts";
import {
  ATIVIDADE_NOME, COL_DATA, COLS, DIAS_SEMANA, INTENSIDADE_NOME, LOCAL_NOME, REFEICAO_NOME, REMEDIO_NOME, SINTOMA_NOME, TABELA,
  type Dose, type Perfil, type TipoRegistro,
} from "./tipos.ts";

export type OptsDieta = { ligado: boolean; blocked: (text: string) => boolean; now?: number };

const n = (v: number, casas = 1) => v.toLocaleString("pt-BR", { maximumFractionDigits: casas });
const mg = (v: number) => `${n(v, 2)} mg`;
const ml = (v: number) => (v >= 1000 ? `${n(v / 1000, 2)} litro${v >= 2000 ? "s" : ""}` : `${v} ml`);
const real = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
const hm = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", weekday: "short", hour: "2-digit", minute: "2-digit" }).replace(".", "");

const NOME_REGISTRO: Record<TipoRegistro, string> = { doses: "dose", estoque: "compra do remédio", medidas: "medida", refeicoes: "refeição", agua: "registro de água", sintomas: "sintoma", atividades: "atividade" };
const ARTIGO: Record<TipoRegistro, string> = { doses: "a", estoque: "a", medidas: "a", refeicoes: "a", agua: "o", sintomas: "o", atividades: "a" };

/** Resumo legível de uma linha já gravada (para o cartão de apagar). */
export function descreverLinha(tipo: TipoRegistro, r: Record<string, unknown>): string {
  switch (tipo) {
    case "doses": return `${mg(Number(r.dose_mg))}${r.local ? ` · ${LOCAL_NOME[r.local as keyof typeof LOCAL_NOME]}` : ""} · ${hm(String(r.aplicada_em))}`;
    case "estoque": return `${r.doses} doses${typeof r.preco === "number" ? ` · ${real(r.preco)}` : ""}`;
    case "medidas": return [r.peso_kg ? `${n(Number(r.peso_kg))} kg` : "", r.cintura_cm ? `cintura ${n(Number(r.cintura_cm))} cm` : ""].filter(Boolean).join(" · ") || "medidas";
    case "refeicoes": return `${r.descricao} · ${hm(String(r.comido_em))}`;
    case "agua": return `${ml(Number(r.ml))} · ${hm(String(r.bebido_em))}`;
    case "sintomas": return `${SINTOMA_NOME[r.sintoma as keyof typeof SINTOMA_NOME]} · ${hm(String(r.sentido_em))}`;
    case "atividades": return `${ATIVIDADE_NOME[r.tipo as keyof typeof ATIVIDADE_NOME]} · ${r.minutos} min`;
  }
}

function macros(a: { calorias: number | null; proteina_g: number | null; carbo_g: number | null; gordura_g: number | null; fibra_g: number | null }): string {
  const p: string[] = [];
  if (a.calorias !== null) p.push(`${a.calorias} kcal`);
  if (a.proteina_g !== null) p.push(`${n(a.proteina_g)} g de proteína`);
  if (a.carbo_g !== null) p.push(`${n(a.carbo_g)} g de carboidrato`);
  if (a.gordura_g !== null) p.push(`${n(a.gordura_g)} g de gordura`);
  if (a.fibra_g !== null) p.push(`${n(a.fibra_g)} g de fibra`);
  return p.join(" · ");
}

function descreverPerfil(m: PerfilPatch): string[] {
  const p: string[] = [];
  if (m.remedio) p.push(`Remédio: ${REMEDIO_NOME[m.remedio]}`);
  if (m.frequencia) p.push(m.frequencia === "diaria" ? "Dose diária" : "Dose semanal");
  if (typeof m.dose_mg === "number") p.push(`Dose: ${mg(m.dose_mg)}`);
  if (typeof m.dia_semana === "number") p.push(`Dia da dose: ${DIAS_SEMANA[m.dia_semana]}`);
  if (m.hora_lembrete) p.push(`Lembrete às ${m.hora_lembrete}`);
  if (typeof m.lembrete_ativo === "boolean") p.push(m.lembrete_ativo ? "Lembrete ligado" : "Lembrete desligado");
  if (typeof m.peso_meta_kg === "number") p.push(`Peso-alvo: ${n(m.peso_meta_kg)} kg`);
  if (typeof m.altura_cm === "number") p.push(`Altura: ${n(m.altura_cm)} cm`);
  if (typeof m.agua_ml_meta === "number") p.push(`Água: ${ml(m.agua_ml_meta)} por dia`);
  if (typeof m.proteina_g_kg === "number") p.push(`Proteína: ${n(m.proteina_g_kg)} g por kg`);
  if (typeof m.fibra_g_meta === "number") p.push(`Fibra: ${m.fibra_g_meta} g por dia`);
  if (typeof m.calorias_meta === "number") p.push(`Calorias: ${m.calorias_meta} kcal por dia`);
  return p;
}

export async function resolverDieta(db: SessionDb, userId: string, acoes: AcaoDieta[], opts: OptsDieta): Promise<{ actions: ChatActionDieta[]; misses: string[] }> {
  const actions: ChatActionDieta[] = [];
  const misses: string[] = [];
  if (!opts.ligado || !acoes.length) return { actions, misses };
  const now = opts.now ?? Date.now();
  const p = await carregarPerfil(db, userId);
  if (!p || p.ausente) return { actions, misses: ["A Dieta não está disponível agora."] };
  const perfil: Perfil | null = p.perfil;
  let dosesCache: Dose[] | null = null;
  const doses = async () => {
    if (dosesCache) return dosesCache;
    const r = await db.from(TABELA.doses).select(COLS.doses).eq("user_id", userId).order("aplicada_em", { ascending: false }).limit(12);
    dosesCache = r.error ? [] : ((r.data ?? []) as Dose[]).map(numeros);
    return dosesCache;
  };
  const reg = (tipo: TipoRegistro, dados: Record<string, unknown>, titulo: string, detalhe: string, pergunta: string) =>
    actions.push({ kind: "dieta_registro", tipo, dados, titulo, detalhe, pergunta });

  for (const a of acoes) {
    if (a.tipo === "dieta_perfil") {
      if (!perfil && !a.mudancas.remedio) { misses.push("Para ligar a Dieta, me diga qual remédio você usa (tirzepatida, semaglutida ou outro)."); continue; }
      const linhas = descreverPerfil(a.mudancas);
      const anterior: PerfilPatch | null = perfil ? Object.fromEntries(Object.keys(a.mudancas).map((k) => [k, (perfil as Record<string, unknown>)[k] ?? null])) as PerfilPatch : null;
      actions.push({
        kind: "dieta_perfil", mudancas: a.mudancas, anterior,
        titulo: perfil ? "Atualizar o tratamento" : "Ligar a Dieta", detalhe: linhas.join(" · "),
        pergunta: perfil ? `Atualizo o tratamento: ${linhas.join(", ")}?` : `Ligo a Dieta com ${linhas.join(", ")}?`,
      });
      continue;
    }
    if (!perfil) { misses.push("A Dieta ainda não está ligada. Me diga qual remédio você usa, ou abra a tela Dieta."); break; }
    switch (a.tipo) {
      case "dieta_dose": {
        const dose = a.dose_mg ?? (perfil.dose_mg ? Number(perfil.dose_mg) : null);
        if (!dose) { misses.push("Qual foi a dose, em mg?"); break; }
        const local = perfil.via === "oral" ? null : a.local ?? proximoLocal(await doses());
        const dados = { dose_mg: dose, local, ...(a.quando ? { aplicada_em: a.quando } : {}) };
        const onde = local ? LOCAL_NOME[local] : perfil.via === "oral" ? "Comprimido" : "";
        reg("doses", dados, `Dose de ${mg(dose)}`, [onde, a.quando ? hm(a.quando) : "Agora", !a.local && local ? "Local sugerido pelo rodízio" : ""].filter(Boolean).join(" · "),
          `Registro a dose de ${mg(dose)}${local ? `, ${LOCAL_NOME[local].toLowerCase()}` : ""}?`);
        break;
      }
      case "dieta_refeicao": {
        if (opts.blocked(a.descricao)) break;
        const refeicao = a.refeicao ?? refeicaoPorHora(a.quando ? Date.parse(a.quando) : now);
        const { tipo: _t, quando: q, refeicao: _r, ...resto } = a;
        const dados = { ...resto, refeicao, origem: "voz", ...(q ? { comido_em: q } : {}) };
        const m = macros(a);
        reg("refeicoes", dados, `${REFEICAO_NOME[refeicao]}: ${a.descricao}`, m ? `Estimativa: ${m}` : "Sem valores estimados",
          `Registro no ${REFEICAO_NOME[refeicao].toLowerCase()}: ${a.descricao}${a.proteina_g !== null ? `, com cerca de ${n(a.proteina_g, 0)} gramas de proteína` : ""}?`);
        break;
      }
      case "dieta_agua":
        reg("agua", { ml: a.ml }, `Água: ${ml(a.ml)}`, "Agora", `Registro ${ml(a.ml)} de água?`);
        break;
      case "dieta_medida": {
        const { tipo: _t, data, ...m } = a;
        const dados = { ...Object.fromEntries(Object.entries(m).filter(([, v]) => v !== null)), ...(data ? { medido_em: data } : {}) };
        const partes = [m.peso_kg !== null ? `Peso ${n(m.peso_kg)} kg` : "", m.cintura_cm !== null ? `Cintura ${n(m.cintura_cm)} cm` : "", m.quadril_cm !== null ? `Quadril ${n(m.quadril_cm)} cm` : "",
          m.peito_cm !== null ? `Peito ${n(m.peito_cm)} cm` : "", m.braco_cm !== null ? `Braço ${n(m.braco_cm)} cm` : "", m.coxa_cm !== null ? `Coxa ${n(m.coxa_cm)} cm` : ""].filter(Boolean);
        reg("medidas", dados, partes.join(" · "), data ? `Dia ${data.slice(8, 10)}/${data.slice(5, 7)}` : "Hoje", `Registro ${partes.join(", ").toLowerCase()}?`);
        break;
      }
      case "dieta_sintoma": {
        if (a.observacao && opts.blocked(a.observacao)) break;
        const dados = { sintoma: a.sintoma, intensidade: a.intensidade, ...(a.observacao ? { observacao: a.observacao } : {}) };
        reg("sintomas", dados, `${SINTOMA_NOME[a.sintoma]} · ${INTENSIDADE_NOME[a.intensidade]}`, a.intensidade === 3 ? "Sintoma forte: procure seu médico se não passar." : "Agora",
          `Registro ${SINTOMA_NOME[a.sintoma].toLowerCase()}, ${INTENSIDADE_NOME[a.intensidade].toLowerCase()}?`);
        break;
      }
      case "dieta_atividade":
        reg("atividades", { tipo: a.atividade, minutos: a.minutos, intensidade: a.intensidade }, `${ATIVIDADE_NOME[a.atividade]} · ${a.minutos} min`, INTENSIDADE_NOME[a.intensidade],
          `Registro ${ATIVIDADE_NOME[a.atividade].toLowerCase()} de ${a.minutos} minutos?`);
        break;
      case "dieta_estoque": {
        const dados = { doses: a.doses, ...(a.preco !== null ? { preco: a.preco } : {}), ...(a.dose_mg !== null ? { dose_mg: a.dose_mg } : {}) };
        reg("estoque", dados, `Compra: ${a.doses} doses`, [a.dose_mg !== null ? mg(a.dose_mg) : "", a.preco !== null ? real(a.preco) : ""].filter(Boolean).join(" · ") || "Estoque do remédio",
          `Registro a compra de ${a.doses} doses${a.preco !== null ? ` por ${real(a.preco)}` : ""}?`);
        break;
      }
      case "dieta_apagar": {
        const r = await db.from(TABELA[a.registro]).select(COLS[a.registro]).eq("user_id", userId).order(COL_DATA[a.registro], { ascending: false }).order("created_at", { ascending: false }).limit(1).maybeSingle();
        if (r.error || !r.data) { misses.push(`Não achei ${NOME_REGISTRO[a.registro]} para apagar.`); break; }
        const linha = numeros(r.data as Record<string, unknown>);
        const { id, ...dados } = linha;
        const desc = descreverLinha(a.registro, linha);
        if (opts.blocked(desc)) break;
        actions.push({ kind: "dieta_apagar", tipo: a.registro, id: String(id), dados, titulo: `Apagar ${NOME_REGISTRO[a.registro]}`, detalhe: desc, pergunta: `Apago ${ARTIGO[a.registro]} ${NOME_REGISTRO[a.registro]}: ${desc}?` });
        break;
      }
    }
  }
  return { actions, misses };
}
