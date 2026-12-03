// Dieta: tipos, rótulos e limites. Puro (sem banco, rede nem React). Espelha os checks da migração 20261202120001.

export const REMEDIOS = ["tirzepatida", "semaglutida", "liraglutida", "outro"] as const;
export type Remedio = (typeof REMEDIOS)[number];
export const REMEDIO_NOME: Record<Remedio, string> = { tirzepatida: "Tirzepatida", semaglutida: "Semaglutida", liraglutida: "Liraglutida", outro: "Outro remédio" };
/** Meia-vida aproximada (dias), da bula pública de cada princípio ativo. Usada só para a curva ESTIMADA. */
export const MEIA_VIDA_DIAS: Record<Remedio, number | null> = { tirzepatida: 5, semaglutida: 7, liraglutida: 0.54, outro: null };

export const VIAS = ["injecao", "oral"] as const;
export type Via = (typeof VIAS)[number];
export const FREQUENCIAS = ["semanal", "diaria"] as const;
export type Frequencia = (typeof FREQUENCIAS)[number];

export const LOCAIS = ["abdomen_esq", "abdomen_dir", "coxa_esq", "coxa_dir", "braco_esq", "braco_dir"] as const;
export type Local = (typeof LOCAIS)[number];
export const LOCAL_NOME: Record<Local, string> = {
  abdomen_esq: "Barriga, lado esquerdo", abdomen_dir: "Barriga, lado direito",
  coxa_esq: "Coxa esquerda", coxa_dir: "Coxa direita",
  braco_esq: "Braço esquerdo", braco_dir: "Braço direito",
};

export const REFEICOES = ["cafe", "almoco", "lanche", "jantar", "ceia"] as const;
export type Refeicao = (typeof REFEICOES)[number];
export const REFEICAO_NOME: Record<Refeicao, string> = { cafe: "Café da manhã", almoco: "Almoço", lanche: "Lanche", jantar: "Jantar", ceia: "Ceia" };
export const ORIGENS = ["foto", "texto", "voz", "favorito", "manual"] as const;
export type Origem = (typeof ORIGENS)[number];

export const SINTOMAS = ["nausea", "vomito", "diarreia", "prisao_ventre", "azia", "dor_abdominal", "cansaco", "dor_cabeca", "tontura", "falta_apetite", "reacao_local", "outro"] as const;
export type Sintoma = (typeof SINTOMAS)[number];
export const SINTOMA_NOME: Record<Sintoma, string> = {
  nausea: "Enjoo", vomito: "Vômito", diarreia: "Diarreia", prisao_ventre: "Intestino preso", azia: "Azia",
  dor_abdominal: "Dor na barriga", cansaco: "Cansaço", dor_cabeca: "Dor de cabeça", tontura: "Tontura",
  falta_apetite: "Sem fome", reacao_local: "Reação no local da aplicação", outro: "Outro",
};
export const INTENSIDADE_NOME: Record<1 | 2 | 3, string> = { 1: "Leve", 2: "Moderado", 3: "Forte" };

export const ATIVIDADES = ["caminhada", "corrida", "musculacao", "bicicleta", "natacao", "danca", "outro"] as const;
export type Atividade = (typeof ATIVIDADES)[number];
export const ATIVIDADE_NOME: Record<Atividade, string> = { caminhada: "Caminhada", corrida: "Corrida", musculacao: "Musculação", bicicleta: "Bicicleta", natacao: "Natação", danca: "Dança", outro: "Outra atividade" };

export const ANGULOS = ["frente", "lado", "costas"] as const;
export type Angulo = (typeof ANGULOS)[number];
export const ANGULO_NOME: Record<Angulo, string> = { frente: "Frente", lado: "Lado", costas: "Costas" };

export const DIAS_SEMANA = ["domingo", "segunda", "terça", "quarta", "quinta", "sexta", "sábado"] as const;

export type Perfil = {
  remedio: Remedio;
  nome_comercial: string | null;
  manipulado: boolean;
  via: Via;
  frequencia: Frequencia;
  dose_mg: number | null;
  dia_semana: number | null;
  hora_lembrete: string | null;
  lembrete_ativo: boolean;
  ultimo_lembrete?: string | null;
  inicio: string | null;
  altura_cm: number | null;
  peso_inicial_kg: number | null;
  peso_meta_kg: number | null;
  proteina_g_kg: number;
  agua_ml_meta: number;
  fibra_g_meta: number;
  calorias_meta: number | null;
  medico: string | null;
};
export const PERFIL_COLS = "remedio, nome_comercial, manipulado, via, frequencia, dose_mg, dia_semana, hora_lembrete, lembrete_ativo, inicio, altura_cm, peso_inicial_kg, peso_meta_kg, proteina_g_kg, agua_ml_meta, fibra_g_meta, calorias_meta, medico";

export type Dose = { id: string; aplicada_em: string; dose_mg: number; local: Local | null; observacao: string | null };
export type Estoque = { id: string; comprado_em: string; doses: number; dose_mg: number | null; preco: number | null; descricao: string | null };
export type Medida = { id: string; medido_em: string; peso_kg: number | null; cintura_cm: number | null; quadril_cm: number | null; peito_cm: number | null; braco_cm: number | null; coxa_cm: number | null };
export type Foto = { id: string; tirada_em: string; angulo: Angulo; caminho: string; url?: string | null };
export type RefeicaoReg = { id: string; comido_em: string; refeicao: Refeicao; descricao: string; calorias: number | null; proteina_g: number | null; carbo_g: number | null; gordura_g: number | null; fibra_g: number | null; origem: Origem; favorito: boolean };
export type Agua = { id: string; bebido_em: string; ml: number };
export type SintomaReg = { id: string; sentido_em: string; sintoma: Sintoma; intensidade: 1 | 2 | 3; observacao: string | null };
export type AtividadeReg = { id: string; feito_em: string; tipo: Atividade; minutos: number; intensidade: 1 | 2 | 3; observacao: string | null };

/** Tabelas de registro (uma rota genérica por tipo). */
export const TIPOS_REGISTRO = ["doses", "estoque", "medidas", "refeicoes", "agua", "sintomas", "atividades"] as const;
export type TipoRegistro = (typeof TIPOS_REGISTRO)[number];
export const TABELA: Record<TipoRegistro | "fotos", string> = {
  doses: "dieta_doses", estoque: "dieta_estoque", medidas: "dieta_medidas", refeicoes: "dieta_refeicoes",
  agua: "dieta_agua", sintomas: "dieta_sintomas", atividades: "dieta_atividades", fotos: "dieta_fotos",
};
export const COLS: Record<TipoRegistro | "fotos", string> = {
  doses: "id, aplicada_em, dose_mg, local, observacao",
  estoque: "id, comprado_em, doses, dose_mg, preco, descricao",
  medidas: "id, medido_em, peso_kg, cintura_cm, quadril_cm, peito_cm, braco_cm, coxa_cm",
  refeicoes: "id, comido_em, refeicao, descricao, calorias, proteina_g, carbo_g, gordura_g, fibra_g, origem, favorito",
  agua: "id, bebido_em, ml",
  sintomas: "id, sentido_em, sintoma, intensidade, observacao",
  atividades: "id, feito_em, tipo, minutos, intensidade, observacao",
  fotos: "id, tirada_em, angulo, caminho",
};
/** Coluna de data de cada tabela (ordenação e recortes). */
export const COL_DATA: Record<TipoRegistro | "fotos", string> = {
  doses: "aplicada_em", estoque: "comprado_em", medidas: "medido_em", refeicoes: "comido_em",
  agua: "bebido_em", sintomas: "sentido_em", atividades: "feito_em", fotos: "tirada_em",
};

export type Resumo = {
  perfil: Perfil | null;
  doses: Dose[];
  estoque: Estoque[];
  medidas: Medida[];
  fotos: Foto[];
  refeicoes: RefeicaoReg[];
  agua: Agua[];
  sintomas: SintomaReg[];
  atividades: AtividadeReg[];
};
export const RESUMO_VAZIO: Resumo = { perfil: null, doses: [], estoque: [], medidas: [], fotos: [], refeicoes: [], agua: [], sintomas: [], atividades: [] };

/** Evento que faz a tela Dieta (e o cartão do Hoje) recarregar depois de um registro pela conversa. */
export const DIETA_ATUALIZADA = "gadu:dieta-atualizada";

/** Texto fixo de segurança: o GaDu nunca orienta dose; sinais de alerta mandam procurar o médico. */
export const AVISO_MEDICO = "O GaDu só registra e lembra. Mudança de dose é com o seu médico.";
export const AVISO_ALERTA = "Sintoma forte ou que não passa: procure seu médico ou um pronto atendimento.";
