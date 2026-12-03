// Dieta: validação (zod) de tudo que chega às rotas e aos cartões da conversa. Mesmos limites da migração 20261202120001.
import { z } from "zod";
import { ANGULOS, ATIVIDADES, FREQUENCIAS, LOCAIS, ORIGENS, REFEICOES, REMEDIOS, SINTOMAS, VIAS, type TipoRegistro } from "./tipos.ts";

const texto = (max: number) => z.string().transform((s) => s.replace(/\0/g, "").trim().replace(/\s+/g, " ")).pipe(z.string().min(1).max(max));
const textoOpc = (max: number) => z.union([texto(max), z.literal("").transform(() => null), z.null()]).optional();
const num = (min: number, max: number) => z.coerce.number().refine(Number.isFinite).pipe(z.number().min(min).max(max));
const numOpc = (min: number, max: number) => z.union([num(min, max), z.null()]).optional();
const dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((s) => !Number.isNaN(Date.parse(`${s}T12:00:00Z`)));
/** Instante: até 400 dias para trás e no máximo 1 dia para frente (registro é do que já aconteceu). */
const instante = z.string().max(40).refine((s) => {
  const t = Date.parse(s);
  return Number.isFinite(t) && t <= Date.now() + 86_400_000 && t >= Date.now() - 400 * 86_400_000;
}, "data fora do intervalo");
const intensidade = z.coerce.number().int().min(1).max(3);

export const DoseIn = z.object({
  aplicada_em: instante.optional(),
  dose_mg: num(0.01, 100),
  local: z.enum(LOCAIS).nullable().optional(),
  observacao: textoOpc(200),
}).strict();
export const EstoqueIn = z.object({
  comprado_em: dia.optional(),
  doses: z.coerce.number().int().min(1).max(60),
  dose_mg: numOpc(0.01, 100),
  preco: numOpc(0, 100000),
  descricao: textoOpc(60),
}).strict();
export const MedidaIn = z.object({
  medido_em: dia.optional(),
  peso_kg: numOpc(25, 400),
  cintura_cm: numOpc(30, 250),
  quadril_cm: numOpc(30, 250),
  peito_cm: numOpc(30, 250),
  braco_cm: numOpc(10, 100),
  coxa_cm: numOpc(20, 150),
}).strict().refine((m) => [m.peso_kg, m.cintura_cm, m.quadril_cm, m.peito_cm, m.braco_cm, m.coxa_cm].some((v) => typeof v === "number"), "informe ao menos uma medida");
export const RefeicaoIn = z.object({
  comido_em: instante.optional(),
  refeicao: z.enum(REFEICOES),
  descricao: texto(200),
  calorias: z.union([z.coerce.number().int().min(0).max(5000), z.null()]).optional(),
  proteina_g: numOpc(0, 400),
  carbo_g: numOpc(0, 800),
  gordura_g: numOpc(0, 400),
  fibra_g: numOpc(0, 150),
  origem: z.enum(ORIGENS).optional(),
  favorito: z.boolean().optional(),
}).strict();
export const AguaIn = z.object({ bebido_em: instante.optional(), ml: z.coerce.number().int().min(10).max(3000) }).strict();
export const SintomaIn = z.object({
  sentido_em: instante.optional(),
  sintoma: z.enum(SINTOMAS),
  intensidade: intensidade.optional(),
  observacao: textoOpc(200),
}).strict();
export const AtividadeIn = z.object({
  feito_em: instante.optional(),
  tipo: z.enum(ATIVIDADES),
  minutos: z.coerce.number().int().min(1).max(600),
  intensidade: intensidade.optional(),
  observacao: textoOpc(200),
}).strict();

export const REGISTRO_IN: Record<TipoRegistro, z.ZodType<Record<string, unknown>>> = {
  doses: DoseIn, estoque: EstoqueIn, medidas: MedidaIn, refeicoes: RefeicaoIn, agua: AguaIn, sintomas: SintomaIn, atividades: AtividadeIn,
};
/** Só o favorito (e os números) de uma refeição podem ser mudados depois; o resto é tirar e lançar de novo. */
export const RefeicaoPatch = z.object({
  favorito: z.boolean().optional(),
  descricao: texto(200).optional(),
  refeicao: z.enum(REFEICOES).optional(),
  calorias: z.union([z.coerce.number().int().min(0).max(5000), z.null()]).optional(),
  proteina_g: numOpc(0, 400),
  carbo_g: numOpc(0, 800),
  gordura_g: numOpc(0, 400),
  fibra_g: numOpc(0, 150),
}).strict().refine((o) => Object.keys(o).length > 0);

const hora = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d(:00)?$/).transform((s) => s.slice(0, 5));
/** Perfil: todos os campos opcionais (PUT mescla com o que já existe). Para criar, `remedio` é obrigatório (conferido na rota). */
export const PerfilIn = z.object({
  remedio: z.enum(REMEDIOS).optional(),
  nome_comercial: textoOpc(40),
  manipulado: z.boolean().optional(),
  via: z.enum(VIAS).optional(),
  frequencia: z.enum(FREQUENCIAS).optional(),
  dose_mg: numOpc(0.01, 100),
  dia_semana: z.union([z.coerce.number().int().min(0).max(6), z.null()]).optional(),
  hora_lembrete: z.union([hora, z.null()]).optional(),
  lembrete_ativo: z.boolean().optional(),
  inicio: z.union([dia, z.null()]).optional(),
  altura_cm: numOpc(90, 250),
  peso_inicial_kg: numOpc(25, 400),
  peso_meta_kg: numOpc(25, 400),
  proteina_g_kg: num(0.5, 3).optional(),
  agua_ml_meta: z.coerce.number().int().min(500).max(6000).optional(),
  fibra_g_meta: z.coerce.number().int().min(5).max(80).optional(),
  calorias_meta: z.union([z.coerce.number().int().min(600).max(6000), z.null()]).optional(),
  medico: textoOpc(80),
}).strict();
export type PerfilPatch = z.infer<typeof PerfilIn>;

export const FotoMeta = z.object({ tirada_em: dia.optional(), angulo: z.enum(ANGULOS).optional() }).strict();
