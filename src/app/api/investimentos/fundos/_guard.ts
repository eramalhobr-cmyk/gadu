import { fundosEnabled } from "@/lib/investimentos/flag";
import { tabelaFundosAusente } from "@/lib/investimentos/fundos/db";
import { signedIn } from "../../google/_auth";

const NO_STORE = { "cache-control": "private, no-store" };
export const resposta = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

/** Interruptor (404) antes de tudo; depois sessão + acesso (401). */
export async function fundosGuard() {
  if (!fundosEnabled()) return { res: resposta({ error: "disabled" }, 404) } as const;
  const a = await signedIn();
  if (!a) return { res: resposta({ error: "unauthorized" }, 401) } as const;
  return { a } as const;
}

/** Falha segura: sem a tabela (migração ainda não aplicada) a tela esconde a aba; nada vaza do erro do banco. */
export function falha(error?: { code?: string; message?: string } | null) {
  if (tabelaFundosAusente(error)) return resposta({ error: "indisponivel" }, 503);
  if (error?.code === "23505") return resposta({ error: "duplicado", message: "Esse fundo já está na sua lista." }, 409);
  if (error?.code === "42501") return resposta({ error: "forbidden" }, 403);
  return resposta({ error: "falha", message: "Não consegui acessar os seus fundos. Tente de novo." }, 503);
}
