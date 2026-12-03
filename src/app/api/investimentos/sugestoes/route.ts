import { signedIn } from "../../google/_auth";
import { listaEnabled, sinaisEnabled } from "@/lib/investimentos/flag";
import { carregarSugestoesAcoes } from "@/lib/investimentos/sugestoes-carga";
import { AVISO_SUGESTOES } from "@/lib/investimentos/sugestoes";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "private, no-store" };

// Sugestões de hoje (comprar, manter ou vender) dos papéis da própria pessoa. Interruptor dos sinais (404), sessão + acesso (401),
// sem parâmetros (400). Só leitura: nada é gravado e nenhuma ordem é enviada.
export async function GET(request: Request) {
  if (!sinaisEnabled()) return Response.json({ error: "disabled" }, { status: 404, headers: NO_STORE });
  const sessao = await signedIn();
  if (!sessao) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  if (new URL(request.url).searchParams.size > 0) return Response.json({ error: "invalid" }, { status: 400, headers: NO_STORE });
  try {
    const r = await carregarSugestoesAcoes(sessao.supabase, sessao.user.id, { lista: listaEnabled(), brapiToken: process.env.BRAPI_TOKEN || undefined });
    return Response.json({ aviso: AVISO_SUGESTOES, ...r, agora: Date.now() }, { headers: NO_STORE });
  } catch {
    return Response.json({ error: "falha", message: "Não consegui calcular as sugestões agora." }, { status: 503, headers: NO_STORE });
  }
}
