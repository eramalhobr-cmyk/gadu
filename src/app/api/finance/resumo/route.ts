import { hojeSP } from "@/lib/finance/datas";
import { MES_COLS, loadMes, toItemMes } from "@/lib/finance/load";
import { JANELA_FIXOS, proporFixos } from "@/lib/finance/fixos";
import { financeLogEnabled } from "@/lib/finance/log";
import { mesclarItens } from "@/lib/finance/month";
import { previsaoRecebimento } from "@/lib/finance/previsao";
import { MesQuery } from "@/lib/finance/schemas";
import { resumoMensal } from "@/lib/finance/summary";
import { dbFail, financeGuard, invalid, ok } from "../_guard";

export const dynamic = "force-dynamic";

// Tudo o que a tela Financeiro precisa de um mês: itens com o valor do mês, gastos, config, resumo e previsão. Só leitura.
export async function GET(request: Request) {
  const g = await financeGuard();
  if ("res" in g) return g.res;
  const q = MesQuery.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success) return invalid("Mês inválido.");
  const { ano, mes } = q.data;
  try {
    const d = await loadMes(g.a.supabase, g.a.user.id, ano, mes);
    const hoje = hojeSP();
    // Lançar fixos (fase Conversa): nos primeiros meses do ano, o último valor pode estar no ano anterior.
    let anteriores: ReturnType<typeof toItemMes>[] = [];
    if (mes <= JANELA_FIXOS) {
      const r = await g.a.supabase.from("fin_item_meses").select(MES_COLS).eq("user_id", g.a.user.id).eq("ano", ano - 1).gte("mes", 13 - JANELA_FIXOS).limit(2000);
      if (r.error) throw new Error("fin_leitura");
      anteriores = ((r.data ?? []) as Record<string, unknown>[]).map(toItemMes);
    }
    return ok({
      enabled: true, ano, mes,
      config: d.config, configSalva: d.configSalva,
      itens: mesclarItens(d.itens, d.meses, ano, mes),
      gastos: d.gastos,
      fixos: proporFixos(d.itens, [...anteriores, ...d.meses], { ano, mes }),
      registro: financeLogEnabled(),
      resumo: resumoMensal({ itens: d.itens, meses: d.meses, gastos: d.gastos, config: d.config, ano, mes }),
      // Previsão só para o mês atual: olha daqui até o próximo recebimento.
      previsao: hoje.ano === ano && hoje.mes === mes ? previsaoRecebimento({ hoje, itens: d.itens, meses: d.meses, config: d.config }) : null,
    });
  } catch {
    return dbFail(null);
  }
}
