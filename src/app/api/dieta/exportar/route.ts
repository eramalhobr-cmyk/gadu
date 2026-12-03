import { carregarResumo } from "@/lib/dieta/db";
import { dietaGuard, falha } from "../_guard";

export const dynamic = "force-dynamic";

// Exporta toda a Dieta da própria pessoa em JSON (portabilidade, LGPD). As fotos vão só com a data e o ângulo.
export async function GET() {
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  const r = await carregarResumo(g.a.supabase, g.a.user.id);
  if (!r || r.ausente) return falha(r?.ausente ? { code: "42P01" } : null);
  const { fotos, ...resto } = r.resumo;
  const corpo = JSON.stringify({ exportado_em: new Date().toISOString(), ...resto, fotos: fotos.map((f) => ({ tirada_em: f.tirada_em, angulo: f.angulo })) }, null, 2);
  return new Response(corpo, { headers: { "content-type": "application/json; charset=utf-8", "content-disposition": "attachment; filename=\"gadu-dieta.json\"", "cache-control": "private, no-store" } });
}
