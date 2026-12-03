import { PerfilIn } from "@/lib/dieta/esquemas";
import { numeros } from "@/lib/dieta/db";
import { PERFIL_COLS, type Perfil } from "@/lib/dieta/tipos";
import { corpo, dietaGuard, falha, resposta } from "../_guard";

export const dynamic = "force-dynamic";

// Liga a Dieta (cria o perfil) ou muda campos do perfil (mescla com o que existe). Para criar, o remédio é obrigatório.
export async function PUT(request: Request) {
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  const input = PerfilIn.safeParse(await corpo(request));
  if (!input.success) return resposta({ error: "invalid", message: "Confira os campos do tratamento." }, 400);
  const db = g.a.supabase;
  const atual = await db.from("dieta_perfil").select(PERFIL_COLS).eq("user_id", g.a.user.id).maybeSingle();
  if (atual.error) return falha(atual.error);
  if (!atual.data && !input.data.remedio) return resposta({ error: "invalid", message: "Escolha o remédio para ligar a Dieta." }, 400);
  const linha = { ...input.data, user_id: g.a.user.id, updated_at: new Date().toISOString() };
  const q = atual.data
    ? db.from("dieta_perfil").update(linha).eq("user_id", g.a.user.id)
    : db.from("dieta_perfil").insert(linha);
  const { data, error } = await q.select(PERFIL_COLS).single();
  if (error || !data) return falha(error);
  return resposta({ perfil: numeros(data as Perfil), anterior: atual.data ? numeros(atual.data as Perfil) : null, criado: !atual.data });
}

// Desliga a Dieta tirando só o perfil (os registros ficam; para apagar tudo, /api/dieta/apagar-tudo).
export async function DELETE() {
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  const { error } = await g.a.supabase.from("dieta_perfil").delete().eq("user_id", g.a.user.id);
  return error ? falha(error) : resposta({ ok: true });
}
