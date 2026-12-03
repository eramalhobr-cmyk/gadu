import { z } from "zod";
import { TABELA } from "@/lib/dieta/tipos";
import { BUCKET } from "../_fotos";
import { corpo, dietaGuard, falha, resposta } from "../_guard";

export const dynamic = "force-dynamic";

const Pedido = z.object({ confirmar: z.literal("APAGAR") }).strict();

// Apaga TODA a Dieta da própria pessoa: fotos (arquivos e linhas), registros e o perfil. Sem volta.
export async function POST(request: Request) {
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  if (!Pedido.safeParse(await corpo(request)).success) return resposta({ error: "invalid", message: "Confirme para apagar." }, 400);
  const db = g.a.supabase;
  const uid = g.a.user.id;
  const fotos = await db.from("dieta_fotos").select("caminho").eq("user_id", uid).limit(1000);
  if (fotos.error) return falha(fotos.error);
  const caminhos = ((fotos.data ?? []) as { caminho: string }[]).map((f) => f.caminho).filter((c) => c.startsWith(`${uid}/`));
  if (caminhos.length) {
    const rm = await db.storage.from(BUCKET).remove(caminhos).catch(() => ({ error: { message: "storage" } }));
    if (rm.error) return resposta({ error: "falha", message: "Não consegui apagar as fotos. Tente de novo." }, 503);
  }
  for (const t of [TABELA.fotos, TABELA.doses, TABELA.estoque, TABELA.medidas, TABELA.refeicoes, TABELA.agua, TABELA.sintomas, TABELA.atividades, "dieta_perfil"]) {
    const { error } = await db.from(t).delete().eq("user_id", uid);
    if (error) return falha(error);
  }
  return resposta({ ok: true });
}
