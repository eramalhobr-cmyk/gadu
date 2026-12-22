import { z } from "zod";
import { NextResponse } from "next/server";
import { proximoLocal } from "@/lib/dieta/calculos";
import { dietaEnabled } from "@/lib/dieta/flag";
import { numeros } from "@/lib/dieta/db";
import { COLS, TABELA, type Dose } from "@/lib/dieta/tipos";
import { LOCAL_NOME } from "@/lib/dieta/tipos";
import { MSG } from "@/lib/errors";
import { ACOES_DO_TIPO, adiarPara, confirmacao, LEMBRETE_DOSE, pushAcoesEnabled } from "@/lib/push-acoes";
import { signedIn } from "../../google/_auth";

export const dynamic = "force-dynamic";

// Notificação que resolve: o service worker chama esta rota quando a pessoa toca em Feito, Tomei, Adiar 1h ou Desfazer
// na notificação. Sempre com a sessão da pessoa (a RLS faz o resto) e só para itens dela.
const Id = z.number().int().positive().max(Number.MAX_SAFE_INTEGER);
const Entrada = z.discriminatedUnion("tipo", [
  z.object({ tipo: z.literal("lembrete"), acao: z.enum(["feito", "adiar", "desfazer"]), id: Id }).strict(),
  // Dose: "tomei" registra a dose de agora; "adiar" cria um lembrete em 1 h; "desfazer" apaga a dose (id) ou o lembrete (lembrete).
  z.object({ tipo: z.literal("dose"), acao: z.enum(["tomei", "adiar", "desfazer"]), id: Id.optional(), lembrete: Id.optional(), dose: z.string().uuid().optional() }).strict(),
]);

const DESFAZER_MS = 15 * 60_000;
const NO_STORE = { "cache-control": "private, no-store" };
const resposta = (body: unknown, status = 200) => NextResponse.json(body, { status, headers: NO_STORE });

/** Só aceita chamada do próprio GaDu (o service worker manda Origin do app). */
function mesmaOrigem(request: Request): boolean {
  const origem = request.headers.get("origin");
  if (!origem) return true; // navegadores sempre mandam Origin em POST de outro site; sem Origin é o próprio app
  try { return new URL(origem).host === new URL(request.url).host || new URL(origem).host === request.headers.get("host"); } catch { return false; }
}

export async function POST(request: Request) {
  if (!pushAcoesEnabled()) return resposta({ error: "disabled" }, 404);
  if (!mesmaOrigem(request)) return resposta({ error: "forbidden" }, 403);
  const a = await signedIn();
  if (!a) return resposta({ error: "unauthorized", message: MSG.session }, 401);
  if (Number(request.headers.get("content-length") ?? "0") > 2_000) return resposta({ error: "invalid" }, 400);
  const input = Entrada.safeParse(await request.json().catch(() => null));
  if (!input.success || !ACOES_DO_TIPO[input.data.tipo].includes(input.data.acao)) return resposta({ error: "invalid" }, 400);
  const db = a.supabase;
  const uid = a.user.id;
  const e = input.data;

  if (e.tipo === "lembrete") {
    const mud = e.acao === "feito" ? { status: "done" }
      : e.acao === "adiar" ? { status: "pending", due_at: adiarPara(), sent_at: null }
      : { status: "sent" };
    const { data, error } = await db.from("reminders").update(mud).eq("user_id", uid).eq("id", e.id)
      .in("status", e.acao === "desfazer" ? ["done", "pending"] : ["sent", "pending"]).select("id").maybeSingle();
    if (error) return resposta({ error: "falha", message: MSG.save }, 503);
    if (!data) return resposta({ error: "not_found", message: MSG.notFound }, 404);
    return resposta({ ok: true, ...confirmacao("lembrete", e.acao), alvo: { tipo: "lembrete", id: e.id } });
  }

  if (!dietaEnabled()) return resposta({ error: "disabled" }, 404);

  if (e.acao === "adiar") {
    // Vira um lembrete comum em 1 h, que volta com os botões da dose. Se veio de um lembrete da dose, só reagenda.
    const q = e.id
      ? db.from("reminders").update({ status: "pending", due_at: adiarPara(), sent_at: null }).eq("user_id", uid).eq("id", e.id).select("id").maybeSingle()
      : db.from("reminders").insert({ user_id: uid, text: LEMBRETE_DOSE, due_at: adiarPara() }).select("id").single();
    const { data, error } = await q;
    if (error || !data) return resposta({ error: "falha", message: MSG.save }, 503);
    return resposta({ ok: true, ...confirmacao("dose", "adiar"), alvo: { tipo: "dose", lembrete: Number((data as { id: number }).id) } });
  }

  if (e.acao === "desfazer") {
    if (e.dose) {
      const desde = new Date(Date.now() - DESFAZER_MS).toISOString();
      const { data, error } = await db.from(TABELA.doses).delete().eq("user_id", uid).eq("id", e.dose).gte("created_at", desde).select("id").maybeSingle();
      if (error) return resposta({ error: "falha", message: MSG.save }, 503);
      if (!data) return resposta({ error: "not_found", message: "Não dá mais para desfazer. Apague na tela Dieta." }, 404);
      // A dose veio de um lembrete da dose: ele volta a ficar como avisado.
      if (e.id) await db.from("reminders").update({ status: "sent" }).eq("user_id", uid).eq("id", e.id).eq("status", "done");
    } else if (e.lembrete) {
      // Desfaz o "Adiar": apaga o lembrete criado (ou só o deixa como avisado, se já existia).
      await db.from("reminders").update({ status: "cancelled" }).eq("user_id", uid).eq("id", e.lembrete).eq("status", "pending").eq("text", LEMBRETE_DOSE);
    } else return resposta({ error: "invalid" }, 400);
    return resposta({ ok: true, ...confirmacao("dose", "desfazer") });
  }

  // Tomei: dose do perfil, local pelo rodízio, agora. Se já registrou nas últimas 12 h, não duplica.
  const perfil = await db.from("dieta_perfil").select("dose_mg, via").eq("user_id", uid).maybeSingle();
  if (perfil.error) return resposta({ error: "falha", message: MSG.save }, 503);
  const p = perfil.data as { dose_mg: number | string | null; via: string | null } | null;
  if (!p) return resposta({ error: "sem_perfil", message: "Ligue a Dieta primeiro, na tela Dieta." }, 409);
  const mg = p.dose_mg ? Number(p.dose_mg) : null;
  if (!mg) return resposta({ error: "sem_dose", message: "Abra a Dieta para dizer a dose." }, 409);
  const rec = await db.from(TABELA.doses).select(COLS.doses).eq("user_id", uid).order("aplicada_em", { ascending: false }).limit(12);
  if (rec.error) return resposta({ error: "falha", message: MSG.save }, 503);
  const doses = ((rec.data ?? []) as unknown as Dose[]).map((d) => numeros(d as unknown as Record<string, unknown>) as unknown as Dose);
  if (doses.some((d) => Date.now() - Date.parse(d.aplicada_em) < 12 * 3600_000)) {
    return resposta({ ok: true, titulo: "Dose já registrada", texto: "Você já registrou uma dose nas últimas 12 horas.", alvo: null });
  }
  const local = p.via === "oral" ? null : proximoLocal(doses);
  const { data, error } = await db.from(TABELA.doses).insert({ user_id: uid, dose_mg: mg, local, aplicada_em: new Date().toISOString() }).select("id").single();
  if (error || !data) return resposta({ error: "falha", message: MSG.save }, 503);
  if (e.id) await db.from("reminders").update({ status: "done" }).eq("user_id", uid).eq("id", e.id).in("status", ["sent", "pending"]);
  const rotulo = `${String(mg).replace(".", ",")} mg${local ? ` · ${LOCAL_NOME[local]}` : ""}`;
  return resposta({ ok: true, ...confirmacao("dose", "tomei", { dose: rotulo }), alvo: { tipo: "dose", dose: (data as { id: string }).id, ...(e.id ? { id: e.id } : {}) } });
}
