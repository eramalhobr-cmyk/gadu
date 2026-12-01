import { metasAtencao, ritmoTexto } from "@/lib/goals/calc";
import { loadDadosMetas } from "@/lib/goals/load";
import { recomendar } from "@/lib/goals/recomendacoes";
import { goalsGuard, hojeIso, ok, unavailable } from "../_guard";

export const dynamic = "force-dynamic";

// Resumo para a tela Hoje: contagens e as metas que pedem atenção (atrasadas, vencidas ou com prazo próximo). Sem IA.
export async function GET() {
  const g = await goalsGuard();
  if ("res" in g) return g.res;
  try {
    const hoje = hojeIso();
    const dados = await loadDadosMetas(g.a.supabase, g.a.user.id, hoje);
    const metas = dados.map((d) => d.meta);
    const [rec] = recomendar(dados, hoje, 1);
    const ativas = metas.filter((m) => m.goal.status === "ativa");
    return ok({
      enabled: true,
      total: metas.length,
      ativas: ativas.length,
      pausadas: metas.filter((m) => m.goal.status === "pausada").length,
      concluidas: metas.filter((m) => m.goal.status === "concluida").length,
      atrasadas: ativas.filter((m) => m.ritmo.situacao === "atrasada" || m.ritmo.situacao === "vencida").length,
      atencao: metasAtencao(ativas).map((m) => ({ id: m.goal.id, titulo: m.goal.titulo, situacao: m.ritmo.situacao, pct: m.progresso.pct, semDados: m.progresso.semDados, prazo: m.goal.prazo, texto: ritmoTexto(m) })),
      // A recomendação mais urgente ("O que fazer agora"), para uma linha só no Hoje. null quando nenhuma meta pede nada.
      recomendacao: rec ? { goalId: rec.goalId, titulo: rec.titulo, tipo: rec.tipo, texto: rec.texto } : null,
    });
  } catch {
    return unavailable();
  }
}
