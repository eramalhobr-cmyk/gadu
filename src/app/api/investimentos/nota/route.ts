import { signedIn } from "../../google/_auth";
import { notaEnabled } from "@/lib/investimentos/flag";
import { AVISO_NOTA } from "@/lib/investimentos/nota/debate";
import { carregarNota } from "@/lib/investimentos/nota/gerar";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "private, no-store" };

// Nota diária de investimentos da própria pessoa (a mais recente, até 3 dias). Interruptor (404), sessão + acesso (401),
// sem parâmetros (400), tabela ausente (503). Só leitura: quem escreve é o agendador.
export async function GET(request: Request) {
  if (!notaEnabled()) return Response.json({ error: "disabled" }, { status: 404, headers: NO_STORE });
  const sessao = await signedIn();
  if (!sessao) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  if (new URL(request.url).searchParams.size > 0) return Response.json({ error: "invalid" }, { status: 400, headers: NO_STORE });
  const nota = await carregarNota(sessao.supabase, sessao.user.id).catch(() => null);
  if (nota === undefined) return Response.json({ error: "indisponivel" }, { status: 503, headers: NO_STORE });
  return Response.json({ aviso: AVISO_NOTA, nota }, { headers: NO_STORE });
}
