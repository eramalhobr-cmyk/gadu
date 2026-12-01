import type { SessionDb } from "../core/types.ts";
import { LISTA_COLS, LISTA_MAX, normalizarTicker, type ItemLista } from "./lista.ts";

/** Erro do banco que significa "tabela ainda não existe" (migração não aplicada): a tela esconde a aba. */
export const tabelaAusente = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || /invest_lista/.test(e.message ?? "") && /does not exist|schema cache/i.test(e.message ?? ""));

/** Lista da própria pessoa (cliente da SESSÃO + filtro por user_id, além da RLS). Erro → null (nunca inventa itens). */
export async function carregarLista(db: SessionDb, userId: string): Promise<ItemLista[] | null> {
  try {
    const { data, error } = await db.from("invest_lista").select(LISTA_COLS).eq("user_id", userId)
      .order("created_at", { ascending: true }).order("ticker").limit(LISTA_MAX);
    if (error || !Array.isArray(data)) return null;
    return (data as ItemLista[]).filter((i) => typeof i.id === "string" && normalizarTicker(i.ticker) === i.ticker && typeof i.nome === "string");
  } catch {
    return null;
  }
}
