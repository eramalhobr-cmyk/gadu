import { listaEnabled } from "@/lib/investimentos/flag";
import { tabelaAusente } from "@/lib/investimentos/lista-db";
import { signedIn } from "../../google/_auth";

const NO_STORE = { "cache-control": "private, no-store" };
export const resposta = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

/** Interruptor (404) antes de tudo; depois sessão + acesso (401). */
export async function listaGuard() {
  if (!listaEnabled()) return { res: resposta({ error: "disabled" }, 404) } as const;
  const a = await signedIn();
  if (!a) return { res: resposta({ error: "unauthorized" }, 401) } as const;
  return { a } as const;
}

/** Falha segura: sem a tabela (migração ainda não aplicada) a tela esconde a aba; nada vaza do erro do banco. */
export function falha(error?: { code?: string; message?: string } | null) {
  if (tabelaAusente(error)) return resposta({ error: "indisponivel" }, 503);
  if (error?.code === "23505") return resposta({ error: "duplicado", message: "Esse papel já está na sua lista." }, 409);
  if (error?.code === "42501") return resposta({ error: "forbidden" }, 403);
  return resposta({ error: "falha", message: "Não consegui acessar a sua lista. Tente de novo." }, 503);
}
