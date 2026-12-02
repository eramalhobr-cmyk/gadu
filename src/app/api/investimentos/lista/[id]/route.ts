import { z } from "zod";
import { LISTA_COLS } from "@/lib/investimentos/lista";
import { falha, listaGuard, resposta } from "../_guard";

type Contexto = { params: Promise<{ id: string }> };
const Id = z.uuid();

// Tira um papel da lista da própria pessoa. Devolve o item apagado (o Desfazer inclui de novo pelo código).
export async function DELETE(_request: Request, { params }: Contexto) {
  const g = await listaGuard();
  if ("res" in g) return g.res;
  const id = Id.safeParse((await params).id);
  if (!id.success) return resposta({ error: "invalid" }, 400);
  const { data, error } = await g.a.supabase.from("invest_lista").delete()
    .eq("user_id", g.a.user.id).eq("id", id.data).select(LISTA_COLS).maybeSingle();
  if (error) return falha(error);
  return data ? resposta({ item: data }) : resposta({ error: "not_found" }, 404);
}
