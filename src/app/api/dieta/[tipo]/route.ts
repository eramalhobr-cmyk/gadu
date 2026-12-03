import { z } from "zod";
import { numeros } from "@/lib/dieta/db";
import { REGISTRO_IN } from "@/lib/dieta/esquemas";
import { COLS, TABELA, TIPOS_REGISTRO, type TipoRegistro } from "@/lib/dieta/tipos";
import { corpo, dietaGuard, falha, resposta } from "../_guard";

export const dynamic = "force-dynamic";

type Contexto = { params: Promise<{ tipo: string }> };
const Tipo = z.enum(TIPOS_REGISTRO);

// Novo registro (dose, compra, medida, refeição, água, sintoma ou atividade) da própria pessoa.
export async function POST(request: Request, { params }: Contexto) {
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  const tipo = Tipo.safeParse((await params).tipo);
  if (!tipo.success) return resposta({ error: "not_found" }, 404);
  const t: TipoRegistro = tipo.data;
  const input = REGISTRO_IN[t].safeParse(await corpo(request));
  if (!input.success) return resposta({ error: "invalid", message: "Confira os valores do registro." }, 400);
  const db = g.a.supabase;
  // Precisa ter ligado a Dieta (perfil) antes de registrar.
  const perfil = await db.from("dieta_perfil").select("user_id").eq("user_id", g.a.user.id).maybeSingle();
  if (perfil.error) return falha(perfil.error);
  if (!perfil.data) return resposta({ error: "sem_perfil", message: "Ligue a Dieta primeiro, na tela Dieta." }, 409);
  const { data, error } = await db.from(TABELA[t]).insert({ ...input.data, user_id: g.a.user.id }).select(COLS[t]).single();
  return error || !data ? falha(error) : resposta({ item: numeros(data as unknown as Record<string, unknown>) }, 201);
}
