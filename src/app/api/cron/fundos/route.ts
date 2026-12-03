import { NextResponse } from "next/server";
import { timingSafeEqual } from "node:crypto";
import { fundosEnabled } from "@/lib/investimentos/flag";
import { atualizarFundos } from "@/lib/investimentos/fundos/atualizar";
import { supabaseAdmin } from "@/lib/supabase/admin";
import { capturarErroServidor } from "@/lib/telemetria/capturar";

export const dynamic = "force-dynamic";
export const maxDuration = 300;

// Agendador dos fundos (Vercel Cron, a cada 10 min): baixa o informe diário da CVM (dados abertos, sem custo) e grava as cotas.
// Só a Vercel chama, com o CRON_SECRET. Usa a chave secreta do Supabase e filtra cada gravação por id e user_id.
function authorized(request: Request): boolean {
  const secret = process.env.CRON_SECRET ?? "";
  const got = request.headers.get("authorization") ?? "";
  const want = `Bearer ${secret}`;
  return Boolean(secret) && got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want));
}

export async function GET(request: Request) {
  if (!authorized(request)) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  if (!fundosEnabled()) return NextResponse.json({ ok: true, desligado: true });
  const db = supabaseAdmin();
  try {
    // S-04: quem não está ativo não tem os fundos atualizados. Sem a lista, não processa ninguém às cegas.
    const { data, error } = await db.from("members").select("user_id").neq("access", "active");
    if (error) throw new Error("lista de bloqueados indisponível");
    const bloqueados = new Set((data ?? []).map((m: { user_id: string }) => m.user_id));
    const r = await atualizarFundos(db, { bloqueados });
    return NextResponse.json({ ok: true, ...r });
  } catch (e) {
    // Tabela ainda não criada (migração não aplicada): não é erro do agendador.
    const msg = e instanceof Error ? e.message : "";
    if (msg === "fundos indisponíveis") return NextResponse.json({ ok: true, indisponivel: true });
    await capturarErroServidor(e, { rota: "/api/cron/fundos" }).catch(() => {});
    return NextResponse.json({ ok: false }, { status: 500 });
  }
}
