// "Tudo por voz" para a Dieta: validação da proposta do modelo, regra do prompt, cartão e pergunta falada.
// Puro: sem banco nem rede. A resolução (perfil, último registro, rodízio) fica em resolver.ts; a execução, em cliente.ts.
import type { ActionView } from "../chat-actions.ts";
import { parseNumero } from "../goals/numero.ts";
import type { PerfilPatch } from "./esquemas.ts";
import {
  ATIVIDADES, LOCAIS, REFEICOES, SINTOMAS, TIPOS_REGISTRO,
  type Atividade, type Local, type Refeicao, type Sintoma, type TipoRegistro,
} from "./tipos.ts";

export const TIPOS_DIETA = ["dieta_dose", "dieta_refeicao", "dieta_agua", "dieta_medida", "dieta_sintoma", "dieta_atividade", "dieta_estoque", "dieta_perfil", "dieta_apagar"] as const;
type Macros = { calorias: number | null; proteina_g: number | null; carbo_g: number | null; gordura_g: number | null; fibra_g: number | null };
export type AcaoDieta =
  | { tipo: "dieta_dose"; dose_mg: number | null; local: Local | null; quando: string | null }
  | ({ tipo: "dieta_refeicao"; descricao: string; refeicao: Refeicao | null; quando: string | null } & Macros)
  | { tipo: "dieta_agua"; ml: number }
  | { tipo: "dieta_medida"; peso_kg: number | null; cintura_cm: number | null; quadril_cm: number | null; peito_cm: number | null; braco_cm: number | null; coxa_cm: number | null; data: string | null }
  | { tipo: "dieta_sintoma"; sintoma: Sintoma; intensidade: 1 | 2 | 3; observacao: string | null }
  | { tipo: "dieta_atividade"; atividade: Atividade; minutos: number; intensidade: 1 | 2 | 3 }
  | { tipo: "dieta_estoque"; doses: number; preco: number | null; dose_mg: number | null }
  | { tipo: "dieta_perfil"; mudancas: PerfilPatch }
  | { tipo: "dieta_apagar"; registro: TipoRegistro };

export type ChatActionDieta =
  | { kind: "dieta_registro"; tipo: TipoRegistro; dados: Record<string, unknown>; titulo: string; detalhe: string; pergunta: string }
  | { kind: "dieta_apagar"; tipo: TipoRegistro; id: string; dados: Record<string, unknown>; titulo: string; detalhe: string; pergunta: string }
  | { kind: "dieta_perfil"; mudancas: PerfilPatch; anterior: PerfilPatch | null; titulo: string; detalhe: string; pergunta: string };
export const KINDS_DIETA = ["dieta_registro", "dieta_apagar", "dieta_perfil"] as const;

const norm = (s: unknown) => String(s ?? "").toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9\s_]/g, " ").replace(/\s+/g, " ").trim();
const txt = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\0/g, "").trim().replace(/\s+/g, " ").slice(0, max) : "");
const numEntre = (v: unknown, min: number, max: number): number | null => {
  if (v === undefined || v === null || v === "") return null;
  const n = parseNumero(v);
  return n !== null && n >= min && n <= max ? Math.round(n * 100) / 100 : null;
};
const intens = (v: unknown): 1 | 2 | 3 => {
  const k = norm(v);
  if (k === "3" || k.startsWith("fort") || k.startsWith("muit") || k.startsWith("grave")) return 3;
  if (k === "2" || k.startsWith("moder") || k.startsWith("medi")) return 2;
  return 1;
};
/** Instante passado (até 7 dias) ou null (= agora). */
function quando(v: unknown, now: number): string | null {
  if (typeof v !== "string" || !v.trim()) return null;
  const t = Date.parse(v);
  if (!Number.isFinite(t) || t > now + 3_600_000 || t < now - 7 * 86_400_000) return null;
  return new Date(t).toISOString();
}
const diaPassado = (v: unknown, now: number): string | null => {
  if (typeof v !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(v)) return null;
  const t = Date.parse(`${v}T12:00:00Z`);
  return Number.isFinite(t) && t <= now + 86_400_000 && t >= now - 60 * 86_400_000 ? v : null;
};

/** "coxa esquerda", "barriga do lado direito", "braço dir" → código do local. */
export function localDeTexto(v: unknown): Local | null {
  const k = norm(v);
  if (!k) return null;
  if ((LOCAIS as readonly string[]).includes(k.replace(/ /g, "_"))) return k.replace(/ /g, "_") as Local;
  const parte = /coxa|perna/.test(k) ? "coxa" : /braco/.test(k) ? "braco" : /barriga|abdom|umbigo|ventre/.test(k) ? "abdomen" : null;
  const lado = /esq/.test(k) ? "esq" : /dir/.test(k) ? "dir" : null;
  return parte && lado ? (`${parte}_${lado}` as Local) : null;
}
const SINONIMO_SINTOMA: [RegExp, Sintoma][] = [
  [/enjo|nause|ansia/, "nausea"], [/vomit/, "vomito"], [/diarr|solt/, "diarreia"], [/pres|constip|prisao/, "prisao_ventre"],
  [/azia|refluxo|queima/, "azia"], [/dor (na |de )?barriga|abdom|colica|estomago/, "dor_abdominal"], [/cansa|fadiga|fraqueza|sono/, "cansaco"],
  [/cabeca|enxaqueca/, "dor_cabeca"], [/tontur|tont/, "tontura"], [/apetite|fome/, "falta_apetite"], [/local|picada|vermelh|coceira/, "reacao_local"],
];
export function sintomaDeTexto(v: unknown): Sintoma | null {
  const k = norm(v).replace(/ /g, "_");
  if ((SINTOMAS as readonly string[]).includes(k)) return k as Sintoma;
  const t = norm(v);
  return SINONIMO_SINTOMA.find(([re]) => re.test(t))?.[1] ?? (t ? "outro" : null);
}
const SINONIMO_ATIVIDADE: [RegExp, Atividade][] = [[/caminh|andar|andei/, "caminhada"], [/corr/, "corrida"], [/muscul|academia|peso|forca|treino/, "musculacao"], [/bike|bicic|pedal|spinning/, "bicicleta"], [/nata|nadei|piscina/, "natacao"], [/danc/, "danca"]];
export function atividadeDeTexto(v: unknown): Atividade | null {
  const k = norm(v);
  if ((ATIVIDADES as readonly string[]).includes(k)) return k as Atividade;
  return SINONIMO_ATIVIDADE.find(([re]) => re.test(k))?.[1] ?? (k ? "outro" : null);
}
const refeicaoDe = (v: unknown): Refeicao | null => {
  const k = norm(v);
  if ((REFEICOES as readonly string[]).includes(k)) return k as Refeicao;
  if (/cafe|manha/.test(k)) return "cafe";
  if (/almo/.test(k)) return "almoco";
  if (/lanch/.test(k)) return "lanche";
  if (/jant/.test(k)) return "jantar";
  if (/ceia/.test(k)) return "ceia";
  return null;
};
const REGISTRO_APELIDO: Record<string, TipoRegistro> = {
  dose: "doses", doses: "doses", aplicacao: "doses", injecao: "doses", estoque: "estoque", compra: "estoque", caneta: "estoque",
  medida: "medidas", medidas: "medidas", peso: "medidas", refeicao: "refeicoes", refeicoes: "refeicoes", comida: "refeicoes",
  agua: "agua", copo: "agua", sintoma: "sintomas", sintomas: "sintomas", atividade: "atividades", atividades: "atividades", exercicio: "atividades", treino: "atividades",
};

/** Valida a proposta do modelo (nunca confia: tudo é conferido e limitado). Inválida → null. */
export function validAcaoDieta(o: Record<string, unknown>, now = Date.now()): AcaoDieta | null {
  switch (o.tipo) {
    case "dieta_dose":
      return { tipo: "dieta_dose", dose_mg: numEntre(o.dose_mg ?? o.dose, 0.01, 100), local: localDeTexto(o.local), quando: quando(o.quando, now) };
    case "dieta_refeicao": {
      const descricao = txt(o.descricao, 200);
      if (!descricao) return null;
      return {
        tipo: "dieta_refeicao", descricao, refeicao: refeicaoDe(o.refeicao), quando: quando(o.quando, now),
        calorias: numEntre(o.calorias, 0, 5000) === null ? null : Math.round(numEntre(o.calorias, 0, 5000)!),
        proteina_g: numEntre(o.proteina_g ?? o.proteina, 0, 400), carbo_g: numEntre(o.carbo_g ?? o.carboidrato, 0, 800),
        gordura_g: numEntre(o.gordura_g ?? o.gordura, 0, 400), fibra_g: numEntre(o.fibra_g ?? o.fibra, 0, 150),
      };
    }
    case "dieta_agua": {
      const litros = numEntre(o.litros, 0.01, 3);
      const ml = numEntre(o.ml, 10, 3000) ?? (litros !== null ? litros * 1000 : null);
      return ml ? { tipo: "dieta_agua", ml: Math.round(ml) } : null;
    }
    case "dieta_medida": {
      const m = {
        peso_kg: numEntre(o.peso_kg ?? o.peso, 25, 400), cintura_cm: numEntre(o.cintura_cm ?? o.cintura, 30, 250), quadril_cm: numEntre(o.quadril_cm ?? o.quadril, 30, 250),
        peito_cm: numEntre(o.peito_cm ?? o.peito, 30, 250), braco_cm: numEntre(o.braco_cm ?? o.braco, 10, 100), coxa_cm: numEntre(o.coxa_cm ?? o.coxa, 20, 150),
      };
      if (Object.values(m).every((v) => v === null)) return null;
      return { tipo: "dieta_medida", ...m, data: diaPassado(o.data, now) };
    }
    case "dieta_sintoma": {
      const sintoma = sintomaDeTexto(o.sintoma);
      return sintoma ? { tipo: "dieta_sintoma", sintoma, intensidade: intens(o.intensidade), observacao: txt(o.observacao, 200) || (sintoma === "outro" ? txt(o.sintoma, 200) || null : null) } : null;
    }
    case "dieta_atividade": {
      const atividade = atividadeDeTexto(o.atividade ?? o.tipo_atividade);
      const minutos = numEntre(o.minutos, 1, 600);
      return atividade && minutos ? { tipo: "dieta_atividade", atividade, minutos: Math.round(minutos), intensidade: o.intensidade === undefined ? 2 : intens(o.intensidade) } : null;
    }
    case "dieta_estoque": {
      const doses = numEntre(o.doses, 1, 60);
      return doses ? { tipo: "dieta_estoque", doses: Math.round(doses), preco: numEntre(o.preco, 0, 100000), dose_mg: numEntre(o.dose_mg, 0.01, 100) } : null;
    }
    case "dieta_perfil": {
      const mud: PerfilPatch = {};
      const dose = numEntre(o.dose_mg, 0.01, 100); if (dose !== null) mud.dose_mg = dose;
      const ds = numEntre(o.dia_semana, 0, 6); if (ds !== null) mud.dia_semana = Math.round(ds);
      if (typeof o.hora_lembrete === "string" && /^([01]\d|2[0-3]):[0-5]\d$/.test(o.hora_lembrete)) mud.hora_lembrete = o.hora_lembrete;
      if (typeof o.lembrete_ativo === "boolean") mud.lembrete_ativo = o.lembrete_ativo;
      const meta = numEntre(o.peso_meta_kg, 25, 400); if (meta !== null) mud.peso_meta_kg = meta;
      const alt = numEntre(o.altura_cm, 90, 250); if (alt !== null) mud.altura_cm = alt;
      const agua = numEntre(o.agua_ml_meta, 500, 6000); if (agua !== null) mud.agua_ml_meta = Math.round(agua);
      const prot = numEntre(o.proteina_g_kg, 0.5, 3); if (prot !== null) mud.proteina_g_kg = prot;
      const fib = numEntre(o.fibra_g_meta, 5, 80); if (fib !== null) mud.fibra_g_meta = Math.round(fib);
      const cal = numEntre(o.calorias_meta, 600, 6000); if (cal !== null) mud.calorias_meta = Math.round(cal);
      const rem = norm(o.remedio);
      if (rem === "tirzepatida" || rem === "semaglutida" || rem === "liraglutida" || rem === "outro") mud.remedio = rem;
      if (o.frequencia === "semanal" || o.frequencia === "diaria") mud.frequencia = o.frequencia;
      return Object.keys(mud).length ? { tipo: "dieta_perfil", mudancas: mud } : null;
    }
    case "dieta_apagar": {
      const k = norm(o.registro);
      const registro = (TIPOS_REGISTRO as readonly string[]).includes(k) ? (k as TipoRegistro) : REGISTRO_APELIDO[k] ?? null;
      return registro ? { tipo: "dieta_apagar", registro } : null;
    }
    default:
      return null;
  }
}

export const REGRA_DIETA = `Dieta (acompanhamento de quem usa remédio GLP-1, como tirzepatida ou semaglutida; só quando a pessoa ligou a Dieta, ver bloco DIETA): {"tipo":"dieta_dose","dose_mg":5,"local":"coxa esquerda","quando":"AAAA-MM-DDTHH:MM:00-03:00"} ("apliquei 5 mg na coxa esquerda", "tomei a dose": dose_mg e local são opcionais; sem dose, o app usa a dose do tratamento; sem local, sugere o próximo do rodízio; quando só se não foi agora);
  {"tipo":"dieta_refeicao","descricao":"arroz, feijão e frango grelhado","refeicao":"cafe|almoco|lanche|jantar|ceia","calorias":550,"proteina_g":35,"carbo_g":60,"gordura_g":15,"fibra_g":8} ("almocei arroz, feijão e frango": estime calorias, proteína, carboidrato, gordura e fibra por porções típicas brasileiras; o cartão mostra que é estimativa e a pessoa confirma); {"tipo":"dieta_agua","ml":500} ("bebi meio litro", "tomei 2 copos de água" = 500);
  {"tipo":"dieta_medida","peso_kg":82.4,"cintura_cm":95,"data":"AAAA-MM-DD"} ("pesei 82,4", "minha cintura está com 95": só o que a pessoa disse); {"tipo":"dieta_sintoma","sintoma":"enjoo","intensidade":"leve|moderado|forte"} ("estou enjoado", "tive diarreia forte");
  {"tipo":"dieta_atividade","atividade":"caminhada","minutos":30,"intensidade":"leve|moderado|forte"}; {"tipo":"dieta_estoque","doses":4,"preco":1200} ("comprei uma caneta com 4 doses por 1200 reais");
  {"tipo":"dieta_perfil","dose_mg":7.5,"dia_semana":1,"hora_lembrete":"09:00","lembrete_ativo":true,"peso_meta_kg":75,"agua_ml_meta":2500,"proteina_g_kg":1.2} ("o médico subiu minha dose para 7,5", "muda o lembrete para segunda às 9", "minha meta de peso é 75": só o que muda; dia_semana 0=domingo … 6=sábado; para ligar a Dieta pela primeira vez inclua "remedio":"tirzepatida|semaglutida|liraglutida|outro");
  {"tipo":"dieta_apagar","registro":"agua|refeicao|dose|medida|sintoma|atividade|estoque"} ("apaga o último copo de água", "aquela refeição foi engano": apaga o registro mais recente desse tipo).
  Para perguntas ("quanto de proteína falta hoje?", "quando é a próxima dose?"), responda com o bloco DIETA, sem ação. NUNCA sugira mudar, pular ou dobrar a dose do remédio: só o médico decide. Sintoma forte ou que não passa: diga para procurar o médico.`;

export function describeDieta(a: ChatActionDieta): ActionView {
  const apagar = a.kind === "dieta_apagar";
  return {
    icon: "heart",
    proposed: apagar ? "Registro para apagar" : a.kind === "dieta_perfil" ? "Mudança no tratamento" : "Registro da Dieta",
    done: apagar ? "Apagado" : a.kind === "dieta_perfil" ? "Tratamento atualizado" : "Registrado na Dieta",
    undone: "Descartado",
    title: a.titulo,
    detail: a.detalhe,
    confirm: apagar ? "Apagar" : a.kind === "dieta_perfil" ? "Salvar" : "Registrar",
    busy: "Salvando…",
    applied: false,
    open: { label: "Ver Dieta", view: "dieta" },
  };
}
export const perguntaDieta = (a: ChatActionDieta) => a.pergunta;
