// Dieta: estimativa da refeição pela foto do prato (modelo com visão, pelo AI Gateway da Vercel).
// A foto NÃO é guardada: vai só nesta chamada. O resultado é uma ESTIMATIVA que a pessoa confere antes de salvar.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import { REFEICOES } from "./tipos.ts";

export const FOTO_MAX_BYTES = 1_500_000;
export const SAIDA_MAX = 700;

export class FotoIaFalhou extends Error {}

const Estimativa = z.object({
  prato: z.boolean(),
  descricao: z.string().transform((s) => s.replace(/\s+/g, " ").trim().slice(0, 200)),
  itens: z.array(z.object({ nome: z.string().max(80), porcao: z.string().max(60).optional() })).max(12).default([]),
  refeicao: z.enum(REFEICOES).nullable().optional(),
  calorias: z.coerce.number().min(0).max(5000),
  proteina_g: z.coerce.number().min(0).max(400),
  carbo_g: z.coerce.number().min(0).max(800),
  gordura_g: z.coerce.number().min(0).max(400),
  fibra_g: z.coerce.number().min(0).max(150),
  confianca: z.enum(["baixa", "media", "alta"]).default("media"),
});
export type EstimativaRefeicao = z.infer<typeof Estimativa>;

export const INSTRUCAO = `Você estima a composição de uma refeição a partir da foto, para um diário alimentar em português do Brasil.
Responda SÓ com um objeto JSON, sem texto antes ou depois, com estes campos:
{"prato":true,"descricao":"frase curta do que tem no prato","itens":[{"nome":"arroz branco","porcao":"4 colheres"}],"refeicao":"cafe|almoco|lanche|jantar|ceia|null","calorias":0,"proteina_g":0,"carbo_g":0,"gordura_g":0,"fibra_g":0,"confianca":"baixa|media|alta"}
Regras: estime porções pelo tamanho aparente; use valores típicos de tabelas brasileiras (TACO); números inteiros ou com uma casa;
se a foto não for de comida ou bebida, devolva "prato":false e zeros; nunca dê conselho médico nem fale de remédio.
Se a pessoa mandou uma dica de texto, use-a para identificar os alimentos e as quantidades.`;

/** Lê o JSON da resposta (tolerante a cercas de código). Inválido → null. */
export function lerEstimativa(texto: string): EstimativaRefeicao | null {
  const m = texto.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const r = Estimativa.safeParse(JSON.parse(m[0]));
    if (!r.success) return null;
    const v = r.data;
    const um = (n: number) => Math.round(n * 10) / 10;
    return { ...v, calorias: Math.round(v.calorias), proteina_g: um(v.proteina_g), carbo_g: um(v.carbo_g), gordura_g: um(v.gordura_g), fibra_g: um(v.fibra_g) };
  } catch {
    return null;
  }
}

export type Uso = { input_tokens: number; output_tokens: number };
export async function estimarRefeicao(foto: Uint8Array, dica: string | null, opts: { credencial: string; modelo: string; signal?: AbortSignal }): Promise<{ estimativa: EstimativaRefeicao; uso: Uso }> {
  const client = new Anthropic({ apiKey: opts.credencial, baseURL: "https://ai-gateway.vercel.sh", maxRetries: 1, timeout: 40_000 });
  let msg;
  try {
    msg = await client.messages.create({
      model: opts.modelo,
      max_tokens: SAIDA_MAX,
      system: INSTRUCAO,
      messages: [{
        role: "user",
        content: [
          { type: "image", source: { type: "base64", media_type: "image/jpeg", data: Buffer.from(foto).toString("base64") } },
          { type: "text", text: dica ? `Dica da pessoa: ${dica}` : "Estime esta refeição." },
        ],
      }],
    }, { signal: opts.signal });
  } catch {
    throw new FotoIaFalhou("chamada");
  }
  const texto = msg.content.map((c) => (c.type === "text" ? c.text : "")).join("");
  const estimativa = lerEstimativa(texto);
  const uso = { input_tokens: msg.usage.input_tokens ?? 0, output_tokens: msg.usage.output_tokens ?? 0 };
  if (!estimativa) throw Object.assign(new FotoIaFalhou("formato"), { uso });
  return { estimativa, uso };
}
