// Cliente (navegador): grava Minha lista pela rota com a sessão da pessoa. Usado pela tela e pelo cartão da conversa.
// Sem React: só fetch e o evento que faz a tela Investimentos recarregar a lista.
import { MSG } from "../errors.ts";
import { INVEST_LISTA_ATUALIZADA, type ItemLista } from "./lista.ts";
import type { ChatActionInvestLista } from "./lista-acoes.ts";

export const LISTA_API = "/api/investimentos/lista";
type Resultado = { ok: boolean; msg?: string; id?: string };

export const avisarLista = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(INVEST_LISTA_ATUALIZADA)); };

async function ler(r: Response): Promise<Record<string, unknown>> { return r.json().catch(() => ({})); }
function erro(r: Response, j: Record<string, unknown>, padrao: string): Resultado {
  if (r.status === 401 && typeof window !== "undefined") window.location.href = "/login";
  if (typeof j.message === "string" && j.message) return { ok: false, msg: j.message };
  if (r.status === 404) return { ok: false, msg: "A lista de ações está desligada no momento." };
  return { ok: false, msg: padrao };
}

/** Inclui pelo código. Devolve o item criado (o id serve para o Desfazer). */
export async function incluirNaLista(ticker: string): Promise<Resultado & { item?: ItemLista }> {
  try {
    const r = await fetch(LISTA_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ ticker }) });
    const j = await ler(r);
    if (!r.ok) return erro(r, j, "Não consegui incluir. Tente de novo.");
    const item = j.item as ItemLista | undefined;
    avisarLista();
    return { ok: true, id: item?.id, item };
  } catch {
    return { ok: false, msg: MSG.offlineDo };
  }
}

export async function tirarDaLista(id: string): Promise<Resultado> {
  try {
    const r = await fetch(`${LISTA_API}/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!r.ok) return erro(r, await ler(r), "Não consegui tirar. Tente de novo.");
    avisarLista();
    return { ok: true };
  } catch {
    return { ok: false, msg: MSG.offlineDo };
  }
}

/** Execução do cartão da conversa. */
export function executarInvestLista(a: ChatActionInvestLista): Promise<Resultado> {
  return a.kind === "invest_lista_adicionar" ? incluirNaLista(a.ticker) : tirarDaLista(a.id);
}

/** Desfazer do cartão: incluído → tira (pelo id criado); tirado → inclui de novo pelo código. */
export function desfazerInvestLista(a: ChatActionInvestLista, r: Resultado): (() => Promise<Resultado>) | undefined {
  if (a.kind === "invest_lista_adicionar") return r.id ? () => tirarDaLista(r.id!) : undefined;
  return async () => { const x = await incluirNaLista(a.ticker); return { ok: x.ok, msg: x.msg }; };
}
