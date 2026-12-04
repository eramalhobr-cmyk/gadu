// Leitura com IA de foto ou PDF escaneado (modelo pequeno com visão, pelo AI Gateway da Vercel), atrás de ANEXO_IA_ENABLED.
// O arquivo NÃO é guardado: vai só nesta chamada. A saída é texto e, se for extrato, as linhas, que a pessoa confere.
import Anthropic from "@anthropic-ai/sdk";
import { z } from "zod";
import type { LinhaExtrato } from "./extrato.ts";
import { midiaDaImagem, type TipoAnexo } from "./texto.ts";

export const IA_SAIDA_MAX = 3_000;
export class AnexoIaFalhou extends Error {}
export type Uso = { input_tokens: number; output_tokens: number };

export const INSTRUCAO_ANEXO = `Você lê um arquivo que a pessoa anexou numa conversa (foto, print ou PDF), em português do Brasil.
Responda SÓ com um objeto JSON, sem texto antes ou depois:
{"resumo":"1 ou 2 frases do que é o arquivo","texto":"o conteúdo útil transcrito, em linhas","extrato":[{"data":"AAAA-MM-DD","descricao":"estabelecimento","valor":0.00,"sentido":"saida|entrada"}]}
Regras: em "texto", NUNCA escreva números de conta, agência, cartão, CPF, CNPJ, chave Pix, código de barras nem senhas (troque por "•••");
"extrato" só quando for extrato, fatura, comprovante ou lista de compras com valores; senão []. Valor sempre positivo, com ponto decimal.
Ignore linhas de saldo e totais. Se não der para ler, devolva resumo explicando e texto vazio.`;

const Linha = z.object({
  data: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  descricao: z.string().transform((s) => s.replace(/\s+/g, " ").trim().slice(0, 120)),
  valor: z.coerce.number().positive().max(10_000_000),
  sentido: z.enum(["saida", "entrada"]),
});
const Saida = z.object({
  resumo: z.string().transform((s) => s.replace(/\s+/g, " ").trim().slice(0, 400)),
  texto: z.string().default("").transform((s) => s.slice(0, 20_000)),
  extrato: z.array(Linha).max(400).default([]),
});
export type LeituraIa = { resumo: string; texto: string; linhas: LinhaExtrato[] };

/** Lê o JSON da resposta (tolerante a cercas de código). Linhas inválidas saem; JSON inválido → null. */
export function lerSaidaIa(texto: string): LeituraIa | null {
  const m = texto.match(/\{[\s\S]*\}/);
  if (!m) return null;
  try {
    const bruto = JSON.parse(m[0]) as Record<string, unknown>;
    const linhasOk = Array.isArray(bruto.extrato) ? bruto.extrato.filter((l) => Linha.safeParse(l).success) : [];
    const r = Saida.safeParse({ ...bruto, extrato: linhasOk });
    if (!r.success) return null;
    return { resumo: r.data.resumo, texto: r.data.texto, linhas: r.data.extrato.map((l) => ({ ...l, valor: Math.round(l.valor * 100) / 100 })) };
  } catch {
    return null;
  }
}

/** Tokens de entrada para a reserva do orçamento: imagem reduzida ~1.600; PDF ~2.500 por página (estimada pelo tamanho). */
export function tokensEstimados(tipo: TipoAnexo, bytes: number): number {
  if (tipo === "imagem") return 2_000;
  const paginas = Math.min(20, Math.max(1, Math.ceil(bytes / 150_000)));
  return paginas * 2_500;
}

export async function lerComIa(arquivo: Uint8Array, tipo: "imagem" | "pdf", pergunta: string | null, opts: { credencial: string; modelo: string; signal?: AbortSignal }): Promise<{ leitura: LeituraIa; uso: Uso }> {
  const client = new Anthropic({ apiKey: opts.credencial, baseURL: "https://ai-gateway.vercel.sh", maxRetries: 1, timeout: 50_000 });
  const data = Buffer.from(arquivo).toString("base64");
  const bloco = tipo === "pdf"
    ? { type: "document" as const, source: { type: "base64" as const, media_type: "application/pdf" as const, data } }
    : { type: "image" as const, source: { type: "base64" as const, media_type: midiaDaImagem(arquivo), data } };
  let msg;
  try {
    msg = await client.messages.create({
      model: opts.modelo,
      max_tokens: IA_SAIDA_MAX,
      system: INSTRUCAO_ANEXO,
      messages: [{ role: "user", content: [bloco, { type: "text", text: pergunta ? `Pergunta da pessoa: ${pergunta}` : "Leia este arquivo." }] }],
    }, { signal: opts.signal });
  } catch {
    throw new AnexoIaFalhou("chamada");
  }
  const texto = msg.content.map((c) => (c.type === "text" ? c.text : "")).join("");
  const uso = { input_tokens: msg.usage.input_tokens ?? 0, output_tokens: msg.usage.output_tokens ?? 0 };
  const leitura = lerSaidaIa(texto);
  if (!leitura) throw Object.assign(new AnexoIaFalhou("formato"), { uso });
  return { leitura, uso };
}
