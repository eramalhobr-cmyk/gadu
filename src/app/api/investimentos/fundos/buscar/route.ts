import { z } from "zod";
import { buscarNoCatalogo, carregarCatalogo } from "@/lib/investimentos/fundos/cvm";
import { fundosGuard, resposta } from "../_guard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Query = z.object({ q: z.string().trim().min(2).max(80) }).strict();

// Busca no cadastro público da CVM (fundos abertos em funcionamento), por CNPJ ou palavras do nome ("itau di", "verde").
// Nada da pessoa sai do servidor: o cadastro inteiro é baixado e filtrado aqui (cache de 12 h).
export async function GET(request: Request) {
  const g = await fundosGuard();
  if ("res" in g) return g.res;
  const q = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!q.success) return resposta({ error: "invalid" }, 400);
  const cat = await carregarCatalogo().catch(() => null);
  if (!cat) return resposta({ error: "cvm", message: "O cadastro da CVM não respondeu. Tente de novo em alguns minutos." }, 503);
  return resposta({ itens: buscarNoCatalogo(cat, q.data.q, 10) });
}
