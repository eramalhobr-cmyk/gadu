// Servidor: Meus fundos da própria pessoa (cliente da SESSÃO + filtro por user_id, além da RLS). Erro → null (nunca inventa itens).
import type { SessionDb } from "../../core/types.ts";
import { classeSegura, cotasSeguras, FUNDOS_COLS, FUNDOS_COLS_LEVE, FUNDOS_MAX, type FundoComCotas, type ItemFundo } from "./fundos.ts";

/** Erro do banco que significa "tabela ainda não existe" (migração não aplicada): a tela esconde a aba. */
export const tabelaFundosAusente = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || (/invest_fundos/.test(e.message ?? "") && /does not exist|schema cache/i.test(e.message ?? "")));

function item(r: Record<string, unknown>): ItemFundo | null {
  if (typeof r.id !== "string" || typeof r.cnpj !== "string" || !/^\d{14}$/.test(r.cnpj) || typeof r.nome !== "string") return null;
  return {
    id: r.id, cnpj: r.cnpj, nome: r.nome, classe: classeSegura(r.classe),
    cotas_ate: typeof r.cotas_ate === "string" ? r.cotas_ate : null, atualizado_em: typeof r.atualizado_em === "string" ? r.atualizado_em : null,
    created_at: typeof r.created_at === "string" ? r.created_at : undefined,
  };
}

export async function carregarFundos(db: SessionDb, userId: string): Promise<ItemFundo[] | null>;
export async function carregarFundos(db: SessionDb, userId: string, comCotas: true): Promise<FundoComCotas[] | null>;
export async function carregarFundos(db: SessionDb, userId: string, comCotas = false): Promise<ItemFundo[] | FundoComCotas[] | null> {
  try {
    const { data, error } = await db.from("invest_fundos").select(comCotas ? FUNDOS_COLS : FUNDOS_COLS_LEVE).eq("user_id", userId)
      .order("created_at", { ascending: true }).limit(FUNDOS_MAX);
    if (error || !Array.isArray(data)) return null;
    return (data as Record<string, unknown>[]).flatMap((r) => {
      const i = item(r);
      if (!i) return [];
      return comCotas ? [{ ...i, cotas: cotasSeguras(r.cotas) }] : [i];
    });
  } catch {
    return null;
  }
}
