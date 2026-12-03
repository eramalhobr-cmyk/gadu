import { z } from "zod";
import { carregarCatalogo, cnpjValido, soDigitos } from "@/lib/investimentos/fundos/cvm";
import { carregarSugestoesFundos } from "@/lib/investimentos/fundos/carga";
import { FUNDOS_COLS_LEVE, FUNDOS_MAX } from "@/lib/investimentos/fundos/fundos";
import { AVISO_SUGESTOES } from "@/lib/investimentos/sugestoes";
import { falha, fundosGuard, resposta } from "./_guard";

export const dynamic = "force-dynamic";
export const maxDuration = 60;

const Novo = z.object({ cnpj: z.string().min(14).max(20) }).strict();

// Meus fundos com a sugestão de cada um (só os da sessão; cotas gravadas pelo agendador).
export async function GET(request: Request) {
  const g = await fundosGuard();
  if ("res" in g) return g.res;
  if (new URL(request.url).searchParams.size > 0) return resposta({ error: "invalid" }, 400);
  const r = await carregarSugestoesFundos(g.a.supabase, g.a.user.id);
  if (!r) {
    // Lê de novo só para saber se é tabela ausente (503 "indisponivel") ou outra falha.
    const { error } = await g.a.supabase.from("invest_fundos").select("id").eq("user_id", g.a.user.id).limit(1);
    return falha(error ?? { code: "falha" });
  }
  return resposta({ fundos: r.fundos, itens: r.itens, max: FUNDOS_MAX, aviso: AVISO_SUGESTOES });
}

// Inclui um fundo pelo CNPJ: formato e dígitos, limite, repetido e confirmação no cadastro público da CVM antes de gravar.
// Nome e classe vêm do cadastro (nunca do pedido). O histórico de cotas chega pelo agendador em alguns minutos.
export async function POST(request: Request) {
  const g = await fundosGuard();
  if ("res" in g) return g.res;
  const input = Novo.safeParse(await request.json().catch(() => null));
  const cnpj = input.success ? soDigitos(input.data.cnpj) : "";
  if (!cnpjValido(cnpj)) return resposta({ error: "invalid", message: "CNPJ inválido. Confira os 14 números." }, 400);
  const db = g.a.supabase;
  const atual = await db.from("invest_fundos").select("cnpj").eq("user_id", g.a.user.id).limit(FUNDOS_MAX + 1);
  if (atual.error || !atual.data) return falha(atual.error);
  if (atual.data.some((r: { cnpj: string }) => r.cnpj === cnpj)) return resposta({ error: "duplicado", message: "Esse fundo já está na sua lista." }, 409);
  if (atual.data.length >= FUNDOS_MAX) return resposta({ error: "limite", message: `Você já acompanha ${FUNDOS_MAX} fundos. Tire um antes de incluir outro.` }, 409);
  const cat = await carregarCatalogo().catch(() => null);
  if (!cat) return resposta({ error: "cvm", message: "O cadastro da CVM não respondeu. Tente de novo em alguns minutos." }, 503);
  const f = cat.find((x) => x.cnpj === cnpj);
  if (!f) return resposta({ error: "nao_encontrado", message: "Não achei esse CNPJ entre os fundos abertos da CVM." }, 422);
  const { data, error } = await db.from("invest_fundos").insert({ user_id: g.a.user.id, cnpj: f.cnpj, nome: f.nome, classe: f.classe }).select(FUNDOS_COLS_LEVE).single();
  return error || !data ? falha(error) : resposta({ item: data }, 201);
}
