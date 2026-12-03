import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { releaseBudget, reserveBudget, settleBudget } from "@/lib/ai-budget";
import { complete } from "@/lib/llm/complete";
import { fundosEnabled, notaEnabled } from "@/lib/investimentos/flag";
import { gerarNotas } from "@/lib/investimentos/nota/gerar";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { capturarErroServidor } from "@/lib/telemetria/capturar";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Nota diária de investimentos (Vercel Cron, dias úteis de manhã cedo): debate de 4 analistas + gestor no modelo barato,
// uma vez por pessoa por dia. Só a Vercel chama, com o CRON_SECRET. Cada nota reserva e liquida o custo no orçamento de IA.
function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  const got = request.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  return Boolean(secret) && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!notaEnabled()) return NextResponse.json({ ok: true, desligado: true });
  const db = supabaseAdmin();
  const prazo = Date.now() + 200_000;
  try {
    // S-04: quem não está ativo não ganha nota (nem custo). Sem a lista, não processa ninguém às cegas.
    const { data, error } = await db.from("members").select("user_id").neq("access", "active");
    if (error) throw new Error("lista de bloqueados indisponível");
    const bloqueados = new Set((data ?? []).map((m: { user_id: string }) => m.user_id));
    const r = await gerarNotas(db, {
      bloqueados, prazo, fundos: fundosEnabled(), brapiToken: process.env.BRAPI_TOKEN || undefined,
      completar: (prompt, maxTokens) => complete(prompt, { maxTokens, semRaciocinio: true, timeoutMs: 30_000, deadline: prazo + 60_000 }),
      orcamento: {
        reservar: async (userId, usd) => {
          const res = await reserveBudget(userId, "summary", usd);
          return res.ok ? { ok: true, id: res.id } : { ok: false };
        },
        liquidar: (userId, id, uso) => settleBudget(userId, id, "summary", uso),
        liberar: (userId, id) => releaseBudget(userId, id),
      },
    });
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    const msg = e instanceof Error ? e.message : "";
    if (msg === "notas indisponíveis") return NextResponse.json({ ok: true, indisponivel: true });
    await capturarErroServidor(e, { rota: "/api/cron/invest-nota" }).catch(() => {});
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
