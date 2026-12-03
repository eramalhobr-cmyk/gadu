// Cliente (navegador): grava Meus fundos pela rota com a sessão da pessoa. Usado pela tela e pelo cartão da conversa.
import { MSG } from "../../errors.ts";
import type { ChatActionInvestFundo } from "./acoes.ts";
import { INVEST_FUNDOS_ATUALIZADO, type ItemFundo } from "./fundos.ts";

export const FUNDOS_API = "/api/investimentos/fundos";
type Resultado = { ok: boolean; msg?: string; id?: string };

export const avisarFundos = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(INVEST_FUNDOS_ATUALIZADO)); };
async function ler(r: Response): Promise<Record<string, unknown>> { return r.json().catch(() => ({})); }
function erro(r: Response, j: Record<string, unknown>, padrao: string): Resultado {
  if (r.status === 401 && typeof window !== "undefined") window.location.href = "/login";
  if (typeof j.message === "string" && j.message) return { ok: false, msg: j.message };
  if (r.status === 404) return { ok: false, msg: "Os fundos estão desligados no momento." };
  return { ok: false, msg: padrao };
}

export async function incluirFundo(cnpj: string): Promise<Resultado & { item?: ItemFundo }> {
  try {
    const r = await fetch(FUNDOS_API, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ cnpj }) });
    const j = await ler(r);
    if (!r.ok) return erro(r, j, "Não consegui incluir. Tente de novo.");
    const item = j.item as ItemFundo | undefined;
    avisarFundos();
    return { ok: true, id: item?.id, item };
  } catch {
    return { ok: false, msg: MSG.offlineDo };
  }
}

export async function tirarFundo(id: string): Promise<Resultado> {
  try {
    const r = await fetch(`${FUNDOS_API}/${encodeURIComponent(id)}`, { method: "DELETE" });
    if (!r.ok) return erro(r, await ler(r), "Não consegui tirar. Tente de novo.");
    avisarFundos();
    return { ok: true };
  } catch {
    return { ok: false, msg: MSG.offlineDo };
  }
}

export function executarInvestFundo(a: ChatActionInvestFundo): Promise<Resultado> {
  return a.kind === "invest_fundo_adicionar" ? incluirFundo(a.cnpj) : tirarFundo(a.id);
}

export function desfazerInvestFundo(a: ChatActionInvestFundo, r: Resultado): (() => Promise<Resultado>) | undefined {
  if (a.kind === "invest_fundo_adicionar") return r.id ? () => tirarFundo(r.id!) : undefined;
  return async () => { const x = await incluirFundo(a.cnpj); return { ok: x.ok, msg: x.msg }; };
}
