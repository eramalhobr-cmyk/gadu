import { financeLogEnabled, type LogEntrada } from "@/lib/finance/log";
import { dbFail, financeGuard, ok } from "../_guard";

export const dynamic = "force-dynamic";

// Registro das últimas mudanças nas contas (só leitura, cliente da sessão + user_id). Com FINANCE_LOG_ENABLED desligado
// (padrão, enquanto a tabela fin_log não existe em produção) responde vazio, sem tocar no banco.
export async function GET() {
  const g = await financeGuard();
  if ("res" in g) return g.res;
  if (!financeLogEnabled()) return ok({ ativo: false, log: [] });
  const { data, error } = await g.a.supabase.from("fin_log").select("id, origem, acao, frase, ano, mes, created_at").eq("user_id", g.a.user.id).order("created_at", { ascending: false }).limit(20);
  if (error) return dbFail(error);
  return ok({ ativo: true, log: (data ?? []) as LogEntrada[] });
}
