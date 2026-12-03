import { z } from "zod";
import { diaSP, difDias, somaDias } from "@/lib/dieta/calculos";
import { carregarResumo } from "@/lib/dieta/db";
import { gerarPdf } from "@/lib/dieta/pdf";
import { montarRelatorio } from "@/lib/dieta/relatorio";
import { dietaGuard, falha, resposta } from "../_guard";

export const dynamic = "force-dynamic";

const Dia = z.string().regex(/^\d{4}-\d{2}-\d{2}$/).refine((d) => !Number.isNaN(Date.parse(`${d}T12:00:00Z`)));
const Query = z.object({ de: Dia.optional(), ate: Dia.optional() }).strict();

// Relatório em PDF para levar ao médico (padrão: últimos 90 dias; no máximo 400). Só dados da própria pessoa.
export async function GET(request: Request) {
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  const q = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success) return resposta({ error: "invalid", message: "Período inválido." }, 400);
  const agora = Date.now();
  const hoje = diaSP(agora);
  const ate = q.data.ate && q.data.ate < hoje ? q.data.ate : hoje;
  const de = q.data.de ?? somaDias(ate, -89);
  if (de > ate || difDias(de, ate) > 400) return resposta({ error: "invalid", message: "Escolha um período de até 400 dias." }, 400);
  const r = await carregarResumo(g.a.supabase, g.a.user.id);
  if (!r || r.ausente) return falha(r?.ausente ? { code: "42P01" } : null);
  if (!r.resumo.perfil) return resposta({ error: "sem_perfil", message: "Ligue a Dieta primeiro." }, 409);
  const pdf = gerarPdf(montarRelatorio(r.resumo, de, ate, agora), "GaDu · Relatório da Dieta");
  return new Response(Buffer.from(pdf), {
    headers: { "content-type": "application/pdf", "content-disposition": `attachment; filename="gadu-dieta-${de}-a-${ate}.pdf"`, "cache-control": "private, no-store" },
  });
}
