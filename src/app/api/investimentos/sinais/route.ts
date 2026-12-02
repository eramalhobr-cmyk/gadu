import { z } from "zod";
import { signedIn } from "../../google/_auth";
import { carregarGrupo, carregarSinais } from "@/lib/investimentos/analise";
import { listaEnabled, sinaisEnabled } from "@/lib/investimentos/flag";
import { normalizarTicker } from "@/lib/investimentos/lista";
import { carregarLista } from "@/lib/investimentos/lista-db";
import { acharAtivo } from "@/lib/investimentos/universo";

export const dynamic = "force-dynamic";

const NO_STORE = { "cache-control": "private, no-store" };
const Query = z.object({
  grupo: z.enum(["acompanhados", "ia", "brasil", "lista"]).default("acompanhados"),
  ticker: z.string().regex(/^[A-Za-z0-9-]{1,8}$/).optional(),
}).strict();

// Sinais por grupo do universo fixo, da lista da pessoa (grupo=lista) ou de um papel. Sessão + acesso (401), interruptor (404),
// zod nos parâmetros (400). Nenhum dado da pessoa vai ao provedor: só símbolos públicos (do universo ou já validados na lista).
export async function GET(request: Request) {
  if (!sinaisEnabled()) return Response.json({ error: "disabled" }, { status: 404, headers: NO_STORE });
  const sessao = await signedIn();
  if (!sessao) return Response.json({ error: "unauthorized" }, { status: 401, headers: NO_STORE });
  const q = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success) return Response.json({ error: "invalid" }, { status: 400, headers: NO_STORE });
  const opts = { brapiToken: process.env.BRAPI_TOKEN || undefined };
  // A lista só é lida quando o pedido precisa dela (grupo=lista ou papel fora do universo).
  const lista = async () => (listaEnabled() ? carregarLista(sessao.supabase, sessao.user.id) : null);
  if (q.data.ticker) {
    const tk = normalizarTicker(q.data.ticker);
    const ativo = (tk && acharAtivo(tk)) || (tk ? (await lista())?.find((i) => i.ticker === tk) : undefined);
    if (!ativo) return Response.json({ error: "invalid" }, { status: 400, headers: NO_STORE });
    return Response.json({ grupo: null, ...(await carregarSinais([ativo], opts)) }, { headers: NO_STORE });
  }
  if (q.data.grupo === "lista") {
    const itens = await lista();
    if (!itens) return Response.json({ error: "indisponivel" }, { status: listaEnabled() ? 503 : 404, headers: NO_STORE });
    return Response.json({ grupo: "lista", ...(await carregarSinais(itens, opts)) }, { headers: NO_STORE });
  }
  return Response.json(await carregarGrupo(q.data.grupo, opts), { headers: NO_STORE });
}
