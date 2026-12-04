import { falaNaturalEnabled } from "@/lib/voz/fala-config";
import { redirect } from "next/navigation";
import { needsOnboarding } from "@/lib/onboarding";
import type { Msg } from "@/components/GaduApp";
import { cookies } from "next/headers";
import { parseView } from "@/lib/modules";
import { financeEnabled } from "@/lib/finance/flag";
import { anexosEnabled } from "@/lib/anexos/flag";
import { listaComprasEnabled } from "@/lib/lista-compras/flag";
import { comprasEnabled } from "@/lib/compras/flag";
import { agendaFilhosEnabled } from "@/lib/filhos/flag";
import { goalsEnabled } from "@/lib/goals/flag";
import { modeling3dEnabled } from "@/lib/3d/flag";
import { dietaEnabled } from "@/lib/dieta/flag";
import { parseTheme, THEME_COOKIE } from "@/lib/theme";
import { APP_VERSION } from "@/lib/config";
import { accessOf } from "@/lib/access";
import { supabaseServer } from "@/lib/supabase/server";

export type AppParams = { google?: string; tab?: string; start?: string; acao?: string };

/** Dados que toda tela do app precisa (cabeçalho, menu, conversa, voz). Redireciona para o login sem acesso. */
export async function loadApp({ google, tab, start, acao }: AppParams = {}) {
  const supabase = await supabaseServer();
  const { data: auth } = await supabase.auth.getUser();
  const user = auth.user;
  const access = await accessOf(supabase, user);
  if (!user || !access.ok) redirect("/login");

  // Abre na última conversa, para continuar de onde parou.
  const [profile, convo] = await Promise.all([
    supabase.from("profiles").select("display_name, settings").eq("id", user.id).maybeSingle(),
    supabase.from("conversations").select("id").order("updated_at", { ascending: false }).limit(1).maybeSingle(),
  ]);
  let messages: Msg[] = [];
  if (convo.data) {
    const { data } = await supabase
      .from("messages")
      .select("id, role, content, provider")
      .eq("conversation_id", convo.data.id)
      .order("created_at", { ascending: false })
      .limit(30);
    messages = (data ?? []).reverse().map((m) => ({ id: String(m.id), role: m.role as "user" | "assistant", content: m.content as string, via: (m.provider as string) || undefined }));
  }
  const settings = (profile.data?.settings ?? {}) as { blocked?: unknown; morningLink?: unknown; tips?: unknown };
  const morning = typeof settings.morningLink === "string" && /^https:\/\//.test(settings.morningLink) ? settings.morningLink : "";
  const name = String(profile.data?.display_name ?? user.user_metadata?.full_name ?? "").split(" ")[0];

  return {
    supabase,
    props: {
      name,
      email: user.email ?? "",
      initialConversationId: (convo.data?.id as number) ?? null,
      initialMessages: messages,
      initialBlocked: Array.isArray(settings.blocked) ? settings.blocked.map(String) : [],
      version: APP_VERSION,
      morningLink: morning,
      // FINANCE_ENABLED=0 e GOALS_ENABLED=0 escondem a tela: o endereço ?tab=financeiro (ou metas) volta para o Hoje.
      initialView: (() => { const v = parseView(tab, access.admin); return ((v === "financeiro" && !financeEnabled()) || (v === "metas" && !goalsEnabled()) || (v === "lista_compras" && !listaComprasEnabled()) || (v === "compras" && !comprasEnabled()) || (v === "filhos" && !agendaFilhosEnabled()) || (v === "dieta" && !dietaEnabled()) ? null : v) ?? (google ? "conversa" : "hoje"); })(),
      financeEnabled: financeEnabled(),
      anexosEnabled: anexosEnabled(),
      goalsEnabled: goalsEnabled(),
      listaComprasEnabled: listaComprasEnabled(),
      comprasEnabled: comprasEnabled(),
      agendaFilhosEnabled: agendaFilhosEnabled(),
      dietaEnabled: dietaEnabled(),
      naturalVoiceEnabled: falaNaturalEnabled(),
      modeling3dEnabled: modeling3dEnabled(),
      initialTheme: parseTheme((await cookies()).get(THEME_COOKIE)?.value),
      admin: access.admin,
      seenTips: Array.isArray(settings.tips) ? settings.tips.map(String).slice(0, 20) : [],
      // Pessoa nova (sem o guia feito e sem dicas vistas) abre o guia de primeiro uso. Preferência em profiles.settings.onboarding, sem migração.
      showOnboarding: needsOnboarding(settings),
      autoStart: (start === "briefing" || start === "review" || start === "falar" ? start : null) as "briefing" | "review" | "falar" | null,
      // Atalhos do app instalado e Compartilhar do celular: uma ação só, lida pela tela de destino.
      acao: (acao === "gasto" || acao === "compartilhado" || acao === "ler" || acao === "dose" ? acao : null) as "gasto" | "compartilhado" | "ler" | "dose" | null,
      flash: typeof google === "string" ? google.slice(0, 20) : null,
    },
  };
}
