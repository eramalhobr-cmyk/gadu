import { z } from "zod";
import { numeros } from "@/lib/dieta/db";
import { RefeicaoPatch } from "@/lib/dieta/esquemas";
import { COLS, TABELA, TIPOS_REGISTRO } from "@/lib/dieta/tipos";
import { corpo, dietaGuard, falha, resposta } from "../../_guard";

export const dynamic = "force-dynamic";

type Contexto = { params: Promise<{ tipo: string; id: string }> };
const Tipo = z.enum(TIPOS_REGISTRO);
const Id = z.uuid();

// Apaga um registro da própria pessoa. Devolve o registro apagado (o Desfazer grava de novo).
export async function DELETE(_request: Request, { params }: Contexto) {
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  const p = await params;
  const tipo = Tipo.safeParse(p.tipo);
  const id = Id.safeParse(p.id);
  if (!tipo.success) return resposta({ error: "not_found" }, 404);
  if (!id.success) return resposta({ error: "invalid" }, 400);
  const { data, error } = await g.a.supabase.from(TABELA[tipo.data]).delete()
    .eq("user_id", g.a.user.id).eq("id", id.data).select(COLS[tipo.data]).maybeSingle();
  if (error) return falha(error);
  return data ? resposta({ item: numeros(data as unknown as Record<string, unknown>) }) : resposta({ error: "not_found" }, 404);
}

// Só refeições mudam depois de gravadas (favorito e números estimados).
export async function PATCH(request: Request, { params }: Contexto) {
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  const p = await params;
  if (p.tipo !== "refeicoes") return resposta({ error: "not_found" }, 404);
  const id = Id.safeParse(p.id);
  const input = RefeicaoPatch.safeParse(await corpo(request));
  if (!id.success || !input.success) return resposta({ error: "invalid" }, 400);
  const { data, error } = await g.a.supabase.from(TABELA.refeicoes).update(input.data)
    .eq("user_id", g.a.user.id).eq("id", id.data).select(COLS.refeicoes).maybeSingle();
  if (error) return falha(error);
  return data ? resposta({ item: numeros(data as unknown as Record<string, unknown>) }) : resposta({ error: "not_found" }, 404);
}
