import { getVercelOidcToken } from "@vercel/oidc";
import { releaseBudget, reserveBudget, settleBudget } from "@/lib/ai-budget";
import { serverConfig } from "@/lib/config";
import { anexoIaEnabled, anexosEnabled } from "@/lib/anexos/flag";
import { lerExtrato, mesesDoExtrato, type LinhaExtrato } from "@/lib/anexos/extrato";
import { AnexoIaFalhou, IA_SAIDA_MAX, INSTRUCAO_ANEXO, lerComIa, tokensEstimados, type Uso } from "@/lib/anexos/ia";
import { montarExtrato, type ExtratoProposto } from "@/lib/anexos/montar";
import { textoDoPdf } from "@/lib/anexos/pdf-texto";
import { ANEXO_MAX_BYTES, decodificar, limparParaIA, nomeSeguro, tipoDoArquivo } from "@/lib/anexos/texto";
import { financeEnabled } from "@/lib/finance/flag";
import { isSensitive } from "@/lib/privacy";
import { hojeSP } from "@/lib/finance/datas";
import { carregarRegras } from "@/lib/finance/regras";
import { costUsd, estimateMaxCost } from "@/lib/pricing";
import { signedIn } from "../../google/_auth";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";
export const maxDuration = 60;

const NO_STORE = { "cache-control": "private, no-store" };
const resposta = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });
const MSG_IA_DESLIGADA = "Ler foto ou PDF escaneado usa IA, e isso ainda está desligado. Mande o PDF que o banco gera, ou o extrato em CSV ou OFX.";

// Arquivo anexado → texto para a conversa (sem dado sensível) e, se for extrato, as propostas de gasto.
// Nada é gravado aqui: o arquivo não é guardado, e os gastos só entram quando a pessoa confirma (POST /api/finance/gastos).
export async function POST(request: Request) {
  if (!anexosEnabled()) return resposta({ error: "disabled" }, 404);
  const a = await signedIn();
  if (!a) return resposta({ error: "unauthorized" }, 401);
  if (Number(request.headers.get("content-length") ?? "0") > ANEXO_MAX_BYTES + 20_000) return resposta({ error: "grande", message: "Arquivo grande demais. O limite é 4 MB." }, 413);
  const form = await request.formData().catch(() => null);
  const arquivo = form?.get("arquivo");
  const perguntaRaw = form?.get("pergunta");
  const pergunta = typeof perguntaRaw === "string" ? perguntaRaw.replace(/\0/g, "").trim().slice(0, 300) || null : null;
  if (!(arquivo instanceof Blob) || arquivo.size === 0) return resposta({ error: "invalid", message: "Escolha um arquivo." }, 400);
  if (arquivo.size > ANEXO_MAX_BYTES) return resposta({ error: "grande", message: "Arquivo grande demais. O limite é 4 MB." }, 413);
  const nome = nomeSeguro(arquivo instanceof File ? arquivo.name : "arquivo");
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  const tipo = tipoDoArquivo(bytes, nome);
  if (!tipo) return resposta({ error: "tipo", message: "Ainda não leio esse tipo de arquivo. Use PDF, foto (JPG, PNG), CSV, OFX ou TXT." }, 415);

  const hoje = hojeSP();
  let texto = "";
  let resumo: string | null = null;
  let linhas: LinhaExtrato[] | null = null;
  let cartao = false;
  let via: "local" | "ia" = "local";

  if (tipo === "texto") texto = decodificar(bytes);
  else if (tipo === "pdf") texto = textoDoPdf(bytes);
  const local = texto ? lerExtrato(texto, hoje) : null;
  if (local) { linhas = local.linhas; cartao = local.cartao; }

  // Foto, ou PDF sem camada de texto: só a IA lê.
  const precisaIa = tipo === "imagem" || (tipo === "pdf" && texto.replace(/\s/g, "").length < 40);
  if (precisaIa) {
    if (!anexoIaEnabled()) return resposta({ error: "ia_desligada", message: MSG_IA_DESLIGADA }, 422);
    const credencial = process.env.AI_GATEWAY_API_KEY || (process.env.VERCEL ? await getVercelOidcToken().catch(() => "") : "");
    if (!credencial) return resposta({ error: "indisponivel", message: "A leitura com IA está indisponível agora." }, 503);
    const modelo = serverConfig().gatewayCheapModel;
    // Mesma regra da foto do prato (S-01): reserva antes, liquida pelo custo real, libera se falhar. Sem orçamento verificável, não chama.
    const reserva = await reserveBudget(a.user.id, "vision", estimateMaxCost(modelo, INSTRUCAO_ANEXO.length + (pergunta?.length ?? 0) + tokensEstimados(tipo, bytes.length) * 3, IA_SAIDA_MAX));
    if (!reserva.ok) {
      if (reserva.reason === "unavailable") return resposta({ error: "indisponivel", message: "Não consegui verificar seu orçamento de IA agora." }, 503);
      return resposta({ error: "teto", message: "O teto de gasto com IA do mês foi atingido." }, 402);
    }
    let liquidou = false;
    const liquidar = async (uso: Uso) => {
      liquidou = await settleBudget(a.user.id, reserva.id, "vision", { provider: "gateway", model: modelo, input: uso.input_tokens, output: uso.output_tokens, cost: costUsd({ model: modelo, ...uso }) });
    };
    try {
      const r = await lerComIa(bytes, tipo === "pdf" ? "pdf" : "imagem", pergunta, { credencial, modelo, signal: request.signal });
      await liquidar(r.uso);
      texto = r.leitura.texto;
      resumo = r.leitura.resumo;
      if (r.leitura.linhas.length) linhas = r.leitura.linhas;
      via = "ia";
    } catch (e) {
      const uso = (e as { uso?: Uso }).uso;
      if (uso) await liquidar(uso);
      if (e instanceof AnexoIaFalhou) return resposta({ error: "falha", message: "Não consegui ler esse arquivo agora. Tente de novo." }, 502);
      console.error("anexo: erro inesperado na leitura com IA");
      return resposta({ error: "falha", message: "Não consegui ler esse arquivo agora." }, 500);
    } finally {
      if (!liquidou) await releaseBudget(a.user.id, reserva.id);
    }
  }

  // Extrato: confere o que já foi lançado nos meses dele e aplica as regras de categoria da pessoa (leitura pela sessão, RLS).
  let extrato: ExtratoProposto | null = null;
  if (linhas?.length && financeEnabled()) {
    const meses = mesesDoExtrato(linhas);
    const anos = [...new Set(meses.map((m) => m.ano))];
    const [g, regras] = await Promise.all([
      a.supabase.from("fin_gastos").select("ano, mes, dia, valor").eq("user_id", a.user.id).in("ano", anos).in("mes", [...new Set(meses.map((m) => m.mes))]).limit(5000),
      carregarRegras(a.supabase, a.user.id),
    ]);
    if (g.error) return resposta({ error: "indisponivel", message: "Não consegui conferir seus gastos agora. Tente de novo." }, 503);
    const existentes = ((g.data ?? []) as Record<string, unknown>[]).map((r) => ({ ano: Number(r.ano), mes: Number(r.mes), dia: Number(r.dia), valor: Number(r.valor) }));
    extrato = montarExtrato(linhas, cartao, existentes, regras);
  }

  const limpo = limparParaIA(texto);
  if (!limpo.texto && !extrato && !resumo) return resposta({ error: "vazio", message: tipo === "pdf" ? "Não achei texto nesse PDF." : "O arquivo está vazio." }, 422);
  return resposta({ nome, tipo, via, resumo: resumo && !isSensitive(resumo) ? resumo : null, texto: limpo.texto, omitidas: limpo.omitidas, extrato });
}
