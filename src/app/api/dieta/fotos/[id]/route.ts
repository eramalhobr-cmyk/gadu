import { z } from "zod";
import { COLS, TABELA, type Foto } from "@/lib/dieta/tipos";
import { BUCKET } from "../../_fotos";
import { dietaGuard, falha, resposta } from "../../_guard";

export const dynamic = "force-dynamic";

type Contexto = { params: Promise<{ id: string }> };
const Id = z.uuid();

// Apaga a foto (arquivo e linha) da própria pessoa. Sem Desfazer: a tela pergunta antes.
export async function DELETE(_request: Request, { params }: Contexto) {
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  const id = Id.safeParse((await params).id);
  if (!id.success) return resposta({ error: "invalid" }, 400);
  const db = g.a.supabase;
  const { data, error } = await db.from(TABELA.fotos).select(COLS.fotos).eq("user_id", g.a.user.id).eq("id", id.data).maybeSingle();
  if (error) return falha(error);
  const foto = data as Foto | null;
  if (!foto) return resposta({ error: "not_found" }, 404);
  if (foto.caminho.startsWith(`${g.a.user.id}/`)) {
    const rm = await db.storage.from(BUCKET).remove([foto.caminho]).catch(() => ({ error: { message: "storage" } }));
    if (rm.error) return resposta({ error: "falha", message: "Não consegui apagar a foto. Tente de novo." }, 503);
  }
  const del = await db.from(TABELA.fotos).delete().eq("user_id", g.a.user.id).eq("id", id.data);
  return del.error ? falha(del.error) : resposta({ ok: true });
}
