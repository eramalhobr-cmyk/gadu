import { detectarAssinaturas } from "@/lib/finance/assinaturas";
import { hojeSP } from "@/lib/finance/datas";
import { loadAssinaturas } from "@/lib/finance/load";
import { dbFail, financeGuard, ok } from "../_guard";

export const dynamic = "force-dynamic";

// Assinaturas, aumentos e serviços repetidos dos últimos 6 meses. Só leitura, sem IA, sem parâmetros (sempre a partir de hoje).
export async function GET() {
  const g = await financeGuard();
  if ("res" in g) return g.res;
  try {
    const hoje = hojeSP();
    const d = await loadAssinaturas(g.a.supabase, g.a.user.id, hoje.ano, hoje.mes);
    return ok({ assinaturas: detectarAssinaturas({ ...d, hoje: { ano: hoje.ano, mes: hoje.mes } }) });
  } catch {
    return dbFail(null);
  }
}
