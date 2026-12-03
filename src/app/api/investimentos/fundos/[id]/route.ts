import { z } from "zod";
import { FUNDOS_COLS_LEVE } from "@/lib/investimentos/fundos/fundos";
import { falha, fundosGuard, resposta } from "../_guard";

type Contexto = { params: Promise<{ id: string }> };
const Id = z.uuid();

// Tira um fundo da lista da própria pessoa. Devolve o item apagado (o Desfazer inclui de novo pelo CNPJ).
export async function DELETE(_request: Request, { params }: Contexto) {
  const g = await fundosGuard();
  if ("res" in g) return g.res;
  const id = Id.safeParse((await params).id);
  if (!id.success) return resposta({ error: "invalid" }, 400);
  const { data, error } = await g.a.supabase.from("invest_fundos").delete()
    .eq("user_id", g.a.user.id).eq("id", id.data).select(FUNDOS_COLS_LEVE).maybeSingle();
  if (error) return falha(error);
  return data ? resposta({ item: data }) : resposta({ error: "not_found" }, 404);
}
