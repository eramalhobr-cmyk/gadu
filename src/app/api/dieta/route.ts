import { carregarResumo } from "@/lib/dieta/db";
import { dietaFotoIaEnabled } from "@/lib/dieta/flag";
import { assinar } from "./_fotos";
import { dietaGuard, falha, resposta } from "./_guard";

export const dynamic = "force-dynamic";

// Tudo da Dieta da própria pessoa (sessão + user_id, além da RLS). Sem perfil: a tela mostra o começo.
export async function GET(request: Request) {
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  if (new URL(request.url).searchParams.size > 0) return resposta({ error: "invalid" }, 400);
  const r = await carregarResumo(g.a.supabase, g.a.user.id);
  if (!r) return falha();
  if (r.ausente) return falha({ code: "42P01" });
  const fotos = await assinar(g.a.supabase, r.resumo.fotos);
  return resposta({ resumo: { ...r.resumo, fotos }, fotoIa: dietaFotoIaEnabled(), agora: Date.now() });
}
