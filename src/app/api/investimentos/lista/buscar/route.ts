import { z } from "zod";
import { buscarAtivos, textoBusca } from "@/lib/investimentos/lista-provedor";
import { listaGuard, resposta } from "../_guard";

export const dynamic = "force-dynamic";

const Query = z.object({ q: z.string().min(1).max(60) }).strict();

// Busca por código ou nome para incluir na lista. O provedor recebe só o texto da busca (nada da pessoa).
export async function GET(request: Request) {
  const g = await listaGuard();
  if ("res" in g) return g.res;
  const q = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  const texto = q.success ? textoBusca(q.data.q) : null;
  if (!texto) return resposta({ error: "invalid" }, 400);
  return resposta({ itens: await buscarAtivos(texto, { brapiToken: process.env.BRAPI_TOKEN || undefined }) });
}
