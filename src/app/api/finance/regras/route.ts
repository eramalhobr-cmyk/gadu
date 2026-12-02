import { NextResponse } from "next/server";
import { z } from "zod";
import { nomeCategoria } from "@/lib/finance/tetos";
import { financeRegrasEnabled, MAX_REGRAS, normalizarTermo, type Regra } from "@/lib/finance/regras";
import { dbFail, financeGuard, invalid, NO_STORE, notFound, ok, readJson } from "../_guard";

export const dynamic = "force-dynamic";

// Regras de classificação ("Uber → Transporte"). Sempre a sessão (RLS) e .eq("user_id"); o user_id do corpo é descartado.
// FINANCE_REGRAS_ENABLED=0 (ou a tabela fin_regras ainda não criada): a leitura responde vazia e a tela esconde as regras.

const Body = z.object({ termo: z.string().trim().min(1).max(80), categoria: z.string().trim().min(1).max(40) });
const COLS = "id, termo, categoria";
const toRegra = (r: Record<string, unknown>): Regra => ({ id: String(r.id), termo: String(r.termo), categoria: String(r.categoria) });
/** Tabela ou coluna ainda inexistente (migração não aplicada): falha segura, como se não houvesse regras. */
const semTabela = (e: { code?: string } | null | undefined) => ["42P01", "PGRST205", "PGRST204", "42703"].includes(e?.code ?? "");
const desligado = () => NextResponse.json({ error: "disabled" }, { status: 404, headers: NO_STORE });

export async function GET() {
  const g = await financeGuard();
  if ("res" in g) return g.res;
  if (!financeRegrasEnabled()) return ok({ ativo: false, max: MAX_REGRAS, regras: [] });
  const { data, error } = await g.a.supabase.from("fin_regras").select(COLS).eq("user_id", g.a.user.id).order("termo").limit(MAX_REGRAS);
  if (error) return semTabela(error) ? ok({ ativo: false, max: MAX_REGRAS, regras: [] }) : dbFail(error);
  return ok({ ativo: true, max: MAX_REGRAS, regras: ((data ?? []) as Record<string, unknown>[]).map(toRegra) });
}

// Cria a regra do termo (ou muda a categoria dela). Devolve a categoria anterior (ou null) para o Desfazer. Até MAX_REGRAS por pessoa.
export async function PUT(request: Request) {
  const g = await financeGuard();
  if ("res" in g) return g.res;
  if (!financeRegrasEnabled()) return desligado();
  const { supabase, user } = g.a;
  const p = Body.safeParse(await readJson(request));
  if (!p.success) return invalid("Confira o termo e a categoria.");
  const termo = normalizarTermo(p.data.termo);
  if (!termo) return invalid("O termo precisa ter de 2 a 40 letras ou números.");
  const categoria = nomeCategoria(p.data.categoria);
  const antes = await supabase.from("fin_regras").select(COLS).eq("user_id", user.id).eq("termo", termo).maybeSingle();
  if (antes.error) return dbFail(antes.error);
  const anterior = antes.data ? String((antes.data as { categoria: unknown }).categoria) : null;
  if (!antes.data) {
    const n = await supabase.from("fin_regras").select("id").eq("user_id", user.id).limit(MAX_REGRAS);
    if (n.error) return dbFail(n.error);
    if ((n.data ?? []).length >= MAX_REGRAS) return invalid(`Você chegou ao limite de ${MAX_REGRAS} regras. Remova uma para criar outra.`);
  }
  const r = antes.data
    ? await supabase.from("fin_regras").update({ categoria }).eq("id", (antes.data as { id: string }).id).eq("user_id", user.id).select(COLS).single()
    : await supabase.from("fin_regras").insert({ user_id: user.id, termo, categoria }).select(COLS).single();
  if (r.error || !r.data) return dbFail(r.error);
  return ok({ regra: toRegra(r.data as Record<string, unknown>), anterior });
}

// Remove a regra do termo (?termo=…). Devolve a categoria que tinha, para o Desfazer.
export async function DELETE(request: Request) {
  const g = await financeGuard();
  if ("res" in g) return g.res;
  if (!financeRegrasEnabled()) return desligado();
  const termo = normalizarTermo(new URL(request.url).searchParams.get("termo") ?? "");
  if (!termo) return invalid("Faltou o termo.");
  const r = await g.a.supabase.from("fin_regras").delete().eq("user_id", g.a.user.id).eq("termo", termo).select("categoria");
  if (r.error) return dbFail(r.error);
  if (!r.data?.length) return notFound();
  return ok({ ok: true, termo, anterior: String((r.data[0] as { categoria: unknown }).categoria) });
}
