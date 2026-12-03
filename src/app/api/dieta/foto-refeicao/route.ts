import { getVercelOidcToken } from "@vercel/oidc";
import { releaseBudget, reserveBudget, settleBudget } from "@/lib/ai-budget";
import { serverConfig } from "@/lib/config";
import { dietaFotoIaEnabled } from "@/lib/dieta/flag";
import { estimarRefeicao, FOTO_MAX_BYTES, FotoIaFalhou, INSTRUCAO, SAIDA_MAX, type Uso } from "@/lib/dieta/foto-ia";
import { costUsd, estimateMaxCost } from "@/lib/pricing";
import { dietaGuard, resposta } from "../_guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const ehJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;
// Uma foto reduzida pelo app (até 1280 px) custa perto de 1.600 tokens de entrada.
const TOKENS_IMAGEM = 1_600;

// Foto do prato → estimativa (nada é gravado aqui; a pessoa confere e salva pela rota de refeições).
export async function POST(request: Request) {
  if (!dietaFotoIaEnabled()) return resposta({ error: "disabled", message: "A estimativa pela foto está desligada." }, 404);
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  if (Number(request.headers.get("content-length") ?? "0") > FOTO_MAX_BYTES + 10_000) return resposta({ error: "grande", message: "Foto grande demais." }, 413);
  const form = await request.formData().catch(() => null);
  const arquivo = form?.get("foto");
  const dicaRaw = form?.get("dica");
  const dica = typeof dicaRaw === "string" ? dicaRaw.replace(/\0/g, "").trim().slice(0, 200) || null : null;
  if (!(arquivo instanceof Blob) || arquivo.size > FOTO_MAX_BYTES) return resposta({ error: "invalid", message: "Foto inválida." }, 400);
  const foto = new Uint8Array(await arquivo.arrayBuffer());
  if (!ehJpeg(foto)) return resposta({ error: "invalid", message: "Use uma foto JPEG." }, 400);

  const credencial = process.env.AI_GATEWAY_API_KEY || (process.env.VERCEL ? await getVercelOidcToken().catch(() => "") : "");
  if (!credencial) return resposta({ error: "indisponivel", message: "A estimativa pela foto está indisponível agora." }, 503);
  const modelo = serverConfig().gatewayCheapModel;

  // S-01: reserva com o id da sessão. Sem conseguir verificar o orçamento, não chama a IA (fail closed).
  const estimativa = estimateMaxCost(modelo, INSTRUCAO.length + (dica?.length ?? 0) + TOKENS_IMAGEM * 3, SAIDA_MAX);
  const reserva = await reserveBudget(g.a.user.id, "vision", estimativa);
  if (!reserva.ok) {
    if (reserva.reason === "unavailable") return resposta({ error: "indisponivel", message: "Não consegui verificar seu orçamento de IA agora." }, 503);
    return resposta({ error: "teto", message: "O teto de gasto com IA do mês foi atingido." }, 402);
  }
  let liquidou = false;
  const liquidar = async (uso: Uso) => {
    liquidou = await settleBudget(g.a.user.id, reserva.id, "vision", { provider: "gateway", model: modelo, input: uso.input_tokens, output: uso.output_tokens, cost: costUsd({ model: modelo, ...uso }) });
  };
  try {
    const r = await estimarRefeicao(foto, dica, { credencial, modelo, signal: request.signal });
    await liquidar(r.uso);
    if (!r.estimativa.prato) return resposta({ error: "nao_prato", message: "Não achei comida nessa foto. Tente outra." }, 422);
    return resposta({ estimativa: r.estimativa });
  } catch (e) {
    const uso = (e as { uso?: Uso }).uso;
    if (uso) await liquidar(uso);
    if (e instanceof FotoIaFalhou) return resposta({ error: "falha", message: "Não consegui estimar agora. Tente de novo ou escreva o que comeu." }, 502);
    console.error("dieta foto: erro inesperado");
    return resposta({ error: "falha", message: "Não consegui estimar agora." }, 500);
  } finally {
    if (!liquidou) await releaseBudget(g.a.user.id, reserva.id);
  }
}
