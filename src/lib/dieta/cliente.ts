// Cliente (navegador): grava a Dieta pelas rotas com a sessão da pessoa. Usado pela tela, pelo cartão do Hoje e pela conversa.
// Sem React: só fetch e o evento que faz as telas recarregarem.
import { MSG } from "../errors.ts";
import type { ChatActionDieta } from "./acoes.ts";
import type { PerfilPatch } from "./esquemas.ts";
import { DIETA_ATUALIZADA, type TipoRegistro } from "./tipos.ts";

export const DIETA_API = "/api/dieta";
export type Resultado = { ok: boolean; msg?: string; id?: string; item?: Record<string, unknown> };

export const avisarDieta = () => { if (typeof window !== "undefined") window.dispatchEvent(new Event(DIETA_ATUALIZADA)); };

async function ler(r: Response): Promise<Record<string, unknown>> { return r.json().catch(() => ({})); }
function erro(r: Response, j: Record<string, unknown>, padrao: string): Resultado {
  if (r.status === 401 && typeof window !== "undefined") window.location.href = "/login";
  if (typeof j.message === "string" && j.message) return { ok: false, msg: j.message };
  if (r.status === 404) return { ok: false, msg: "A Dieta está desligada no momento." };
  return { ok: false, msg: padrao };
}
async function chamar(url: string, init: RequestInit, padrao: string): Promise<Resultado> {
  try {
    const r = await fetch(url, init);
    const j = await ler(r);
    if (!r.ok) return erro(r, j, padrao);
    const item = j.item as Record<string, unknown> | undefined;
    avisarDieta();
    return { ok: true, id: typeof item?.id === "string" ? item.id : undefined, item: item ?? (j as Record<string, unknown>) };
  } catch {
    return { ok: false, msg: MSG.offlineDo };
  }
}
const json = (method: string, body: unknown): RequestInit => ({ method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

/** Título da meta de peso criada pela Dieta (em Metas, agregação "último valor", unidade kg). */
export const tituloMetaPeso = (alvo: number) => `Chegar a ${alvo.toLocaleString("pt-BR", { maximumFractionDigits: 1 })} kg`;
type MetaResumo = { goal: { id: string; titulo: string; unidade: string | null; agregacao: string; categoria: string; status: string } };
/** Meta de peso ativa da pessoa em Metas (kg, último valor, saúde), se houver. */
export async function metaDePeso(): Promise<MetaResumo["goal"] | null> {
  try {
    const r = await fetch("/api/goals?status=ativa", { cache: "no-store" });
    if (!r.ok) return null;
    const j = (await r.json()) as { metas?: MetaResumo[] };
    return (j.metas ?? []).map((m) => m.goal).find((g) => g.unidade === "kg" && g.agregacao === "ultimo" && g.categoria === "saude") ?? null;
  } catch {
    return null;
  }
}
/** Cria em Metas a meta "Chegar a X kg" (a Dieta registra o peso nela daqui em diante). */
export async function criarMetaPeso(inicial: number, alvo: number): Promise<Resultado> {
  return chamar("/api/goals", json("POST", { titulo: tituloMetaPeso(alvo), categoria: "saude", medicao: "numerica", unidade: "kg", agregacao: "ultimo", valor_inicial: inicial, valor_alvo: alvo }), "Não consegui criar a meta. Tente de novo.");
}
/** Peso novo na Dieta também vira registro na meta de peso (se existir). Falha aqui não desfaz o registro da Dieta. */
async function sincronizarPeso(dados: Record<string, unknown>) {
  if (typeof dados.peso_kg !== "number") return;
  const meta = await metaDePeso();
  if (!meta) return;
  await fetch(`/api/goals/${encodeURIComponent(meta.id)}/progresso`, json("POST", { valor: dados.peso_kg, ...(typeof dados.medido_em === "string" ? { data: dados.medido_em } : {}), origem: "manual", nota: "Dieta" })).catch(() => null);
}

export async function registrar(tipo: TipoRegistro, dados: Record<string, unknown>): Promise<Resultado> {
  const r = await chamar(`${DIETA_API}/${tipo}`, json("POST", dados), "Não consegui registrar. Tente de novo.");
  if (r.ok && tipo === "medidas") void sincronizarPeso(dados);
  return r;
}
export const apagarRegistro = (tipo: TipoRegistro, id: string) => chamar(`${DIETA_API}/${tipo}/${encodeURIComponent(id)}`, { method: "DELETE" }, "Não consegui apagar. Tente de novo.");
export const mudarRefeicao = (id: string, dados: Record<string, unknown>) => chamar(`${DIETA_API}/refeicoes/${encodeURIComponent(id)}`, json("PATCH", dados), MSG.save);
export const salvarPerfil = (mudancas: PerfilPatch) => chamar(`${DIETA_API}/perfil`, json("PUT", mudancas), "Não consegui salvar o tratamento. Tente de novo.");
export const tirarPerfil = () => chamar(`${DIETA_API}/perfil`, { method: "DELETE" }, "Não consegui desligar. Tente de novo.");
export const apagarTudo = () => chamar(`${DIETA_API}/apagar-tudo`, json("POST", { confirmar: "APAGAR" }), "Não consegui apagar. Tente de novo.");

/** Execução do cartão da conversa. */
export function executarDieta(a: ChatActionDieta): Promise<Resultado> {
  if (a.kind === "dieta_registro") return registrar(a.tipo, a.dados);
  if (a.kind === "dieta_apagar") return apagarRegistro(a.tipo, a.id);
  return salvarPerfil(a.mudancas);
}

/** Desfazer do cartão: registro → apaga o criado; apagado → grava de novo; perfil → volta os valores de antes (ou desliga). */
export function desfazerDieta(a: ChatActionDieta, r: Resultado): (() => Promise<Resultado>) | undefined {
  if (a.kind === "dieta_registro") return r.id ? () => apagarRegistro(a.tipo, r.id!) : undefined;
  if (a.kind === "dieta_apagar") return () => registrar(a.tipo, a.dados);
  return a.anterior ? () => salvarPerfil(a.anterior!) : () => tirarPerfil();
}
