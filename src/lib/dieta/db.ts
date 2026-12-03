// Dieta: leitura no servidor com o cliente da SESSÃO (RLS) e filtro por user_id. Erro → null (nunca inventa dado).
import type { SessionDb } from "../core/types.ts";
import { COL_DATA, COLS, PERFIL_COLS, RESUMO_VAZIO, TABELA, type Perfil, type Resumo, type TipoRegistro } from "./tipos.ts";

/** Erro do banco que significa "tabela ainda não existe" (migração não aplicada). */
export const tabelaAusente = (e: { code?: string; message?: string } | null | undefined) =>
  !!e && (e.code === "42P01" || e.code === "PGRST205" || (/dieta_/.test(e.message ?? "") && /does not exist|schema cache/i.test(e.message ?? "")));

/** Quantos registros de cada tipo a tela carrega (o suficiente para gráficos, sequências e relatório de 90 dias). */
export const LIMITE: Record<TipoRegistro | "fotos", number> = { doses: 120, estoque: 60, medidas: 400, fotos: 120, refeicoes: 600, agua: 900, sintomas: 400, atividades: 300 };
const NUMEROS = ["dose_mg", "preco", "peso_kg", "cintura_cm", "quadril_cm", "peito_cm", "braco_cm", "coxa_cm", "proteina_g", "carbo_g", "gordura_g", "fibra_g", "altura_cm", "peso_inicial_kg", "peso_meta_kg", "proteina_g_kg"];
/** O PostgREST devolve numeric como texto: converte para número. */
export function numeros<T extends Record<string, unknown>>(row: T): T {
  const out: Record<string, unknown> = { ...row };
  for (const k of NUMEROS) if (typeof out[k] === "string") out[k] = Number(out[k]);
  if (typeof out.hora_lembrete === "string") out.hora_lembrete = (out.hora_lembrete as string).slice(0, 5);
  return out as T;
}

export async function carregarPerfil(db: SessionDb, userId: string): Promise<{ perfil: Perfil | null; ausente: boolean } | null> {
  try {
    const { data, error } = await db.from("dieta_perfil").select(PERFIL_COLS).eq("user_id", userId).maybeSingle();
    if (error) return tabelaAusente(error) ? { perfil: null, ausente: true } : null;
    return { perfil: data ? numeros(data as Perfil) : null, ausente: false };
  } catch {
    return null;
  }
}

/** Tudo da Dieta da pessoa (com limites). `desde` (AAAA-MM-DD) recorta os registros por data. */
export async function carregarResumo(db: SessionDb, userId: string, desde?: string): Promise<{ resumo: Resumo; ausente: boolean } | null> {
  const p = await carregarPerfil(db, userId);
  if (!p) return null;
  if (p.ausente) return { resumo: RESUMO_VAZIO, ausente: true };
  if (!p.perfil) return { resumo: RESUMO_VAZIO, ausente: false };
  const tipos = Object.keys(LIMITE) as (TipoRegistro | "fotos")[];
  try {
    const res = await Promise.all(tipos.map((t) => {
      let q = db.from(TABELA[t]).select(COLS[t]).eq("user_id", userId);
      if (desde) q = q.gte(COL_DATA[t], desde);
      return q.order(COL_DATA[t], { ascending: false }).limit(LIMITE[t]);
    }));
    if (res.some((r: { error: unknown }) => r.error)) return null;
    const resumo = { ...RESUMO_VAZIO, perfil: p.perfil } as Resumo;
    tipos.forEach((t, i) => { (resumo as Record<string, unknown>)[t] = ((res[i].data ?? []) as Record<string, unknown>[]).map(numeros); });
    return { resumo, ausente: false };
  } catch {
    return null;
  }
}
