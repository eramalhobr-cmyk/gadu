import { loadDadosMetas } from "@/lib/goals/load";
import { recomendar } from "@/lib/goals/recomendacoes";
import { goalsGuard, hojeIso, ok, unavailable } from "../_guard";

export const dynamic = "force-dynamic";

// "O que fazer agora" em Metas: até 3 recomendações tiradas só dos registros, marcos, tarefas e prazos da própria pessoa.
// Só leitura, sem IA e sem custo. As ações sugeridas usam as rotas que já existem, sempre com confirmação na tela.
export async function GET() {
  const g = await goalsGuard();
  if ("res" in g) return g.res;
  try {
    const hoje = hojeIso();
    const dados = await loadDadosMetas(g.a.supabase, g.a.user.id, hoje);
    return ok({ hoje, recomendacoes: recomendar(dados, hoje) });
  } catch {
    return unavailable();
  }
}
