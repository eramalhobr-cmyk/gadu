import { z } from "zod";
import { LISTA_COLS, LISTA_MAX, normalizarTicker } from "@/lib/investimentos/lista";
import { validarTicker } from "@/lib/investimentos/lista-provedor";
import { falha, listaGuard, resposta } from "./_guard";

export const dynamic = "force-dynamic";

const Novo = z.object({ ticker: z.string().min(1).max(16) }).strict();

// Minha lista: só os itens da própria pessoa (sessão + user_id, além da RLS).
export async function GET(request: Request) {
  const g = await listaGuard();
  if ("res" in g) return g.res;
  if (new URL(request.url).searchParams.size > 0) return resposta({ error: "invalid" }, 400);
  const { data, error } = await g.a.supabase.from("invest_lista").select(LISTA_COLS).eq("user_id", g.a.user.id)
    .order("created_at", { ascending: true }).order("ticker").limit(LISTA_MAX);
  if (error || !data) return falha(error);
  return resposta({ itens: data, max: LISTA_MAX });
}

// Inclui um papel: formato do código, limite, repetido e, por fim, confirmação no provedor (só o código público sai daqui).
export async function POST(request: Request) {
  const g = await listaGuard();
  if ("res" in g) return g.res;
  const input = Novo.safeParse(await request.json().catch(() => null));
  const ticker = input.success ? normalizarTicker(input.data.ticker) : null;
  if (!ticker) return resposta({ error: "invalid", message: "Use o código do papel, como PETR4 ou NVDA." }, 400);
  const db = g.a.supabase;
  const atual = await db.from("invest_lista").select("ticker").eq("user_id", g.a.user.id).limit(LISTA_MAX + 1);
  if (atual.error || !atual.data) return falha(atual.error);
  if (atual.data.some((r: { ticker: string }) => r.ticker === ticker)) return resposta({ error: "duplicado", message: "Esse papel já está na sua lista." }, 409);
  if (atual.data.length >= LISTA_MAX) return resposta({ error: "limite", message: `Sua lista já tem ${LISTA_MAX} papéis. Tire um antes de incluir outro.` }, 409);
  const ativo = await validarTicker(ticker, { brapiToken: process.env.BRAPI_TOKEN || undefined });
  if (!ativo) return resposta({ error: "nao_encontrado", message: `Não achei ${ticker} no provedor de cotações.` }, 422);
  const { data, error } = await db.from("invest_lista").insert({ user_id: g.a.user.id, ticker: ativo.ticker, nome: ativo.nome }).select(LISTA_COLS).single();
  return error || !data ? falha(error) : resposta({ item: data }, 201);
}
