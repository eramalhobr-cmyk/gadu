import { dietaEnabled } from "@/lib/dieta/flag";
import { tabelaAusente } from "@/lib/dieta/db";
import { signedIn } from "../google/_auth";

const NO_STORE = { "cache-control": "private, no-store" };
export const resposta = (body: unknown, status = 200) => Response.json(body, { status, headers: NO_STORE });

/** Interruptor (404) antes de tudo; depois sessão + acesso (401). */
export async function dietaGuard() {
  if (!dietaEnabled()) return { res: resposta({ error: "disabled" }, 404) } as const;
  const a = await signedIn();
  if (!a) return { res: resposta({ error: "unauthorized" }, 401) } as const;
  return { a } as const;
}

/** Falha segura: sem a tabela (migração não aplicada) a tela avisa; nada vaza do erro do banco. */
export function falha(error?: { code?: string; message?: string } | null) {
  if (tabelaAusente(error)) return resposta({ error: "indisponivel", message: "A Dieta ainda não está disponível." }, 503);
  if (error?.code === "42501") return resposta({ error: "forbidden", message: "Sua conta não pode gravar agora." }, 403);
  if (error?.code === "23514" || error?.code === "22P02") return resposta({ error: "invalid", message: "Algum valor está fora do esperado." }, 400);
  return resposta({ error: "falha", message: "Não consegui acessar a Dieta. Tente de novo." }, 503);
}

export async function corpo(request: Request): Promise<unknown> {
  const len = Number(request.headers.get("content-length") ?? "0");
  if (len > 20_000) return null;
  return request.json().catch(() => null);
}
