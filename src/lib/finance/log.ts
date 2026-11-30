// Registro (log) das mudanças nas contas (fase Conversa, §3.1 "Registro"): quando, por onde (tela ou conversa) e uma frase curta.
// Depende da tabela fin_log (migração 20261127120001, aplicada em produção em 30/11/2026). Por isso fica atrás de FINANCE_LOG_ENABLED,
// DESLIGADO por padrão: sem a variável, nada é lido nem gravado e a tela não mostra o Registro. Falha ao gravar nunca derruba a ação.
import type { SessionDb } from "../core/types.ts";
import { formatBRL } from "./money.ts";

export type LogAcao = "conta_paga" | "conta_aberta" | "conta_valor" | "conta_lancada" | "conta_removida";
export type LogOrigem = "tela" | "conversa";
export type LogEntrada = { id: string; origem: LogOrigem; acao: LogAcao; frase: string; ano: number | null; mes: number | null; created_at: string };

/** Ligado só com FINANCE_LOG_ENABLED=1 (ou true/on/sim). O padrão é desligado (em produção está ligado desde 30/11/2026). */
export function financeLogEnabled(env: Record<string, string | undefined> = process.env): boolean {
  return ["1", "true", "on", "sim", "yes"].includes((env.FINANCE_LOG_ENABLED ?? "").trim().toLowerCase());
}

const mm = (ano: number, mes: number) => `${String(mes).padStart(2, "0")}/${ano}`;

/** Frase curta do registro (sem dado sensível além do nome da conta, que é da própria pessoa). Até 200 caracteres. */
export function fraseLog(acao: LogAcao, nome: string, ano: number, mes: number, valor?: number): string {
  const n = nome.replace(/\s+/g, " ").trim().slice(0, 80) || "Conta";
  const v = valor !== undefined ? ` (${formatBRL(valor)})` : "";
  const t = {
    conta_paga: `${n} marcada como paga em ${mm(ano, mes)}${v}`,
    conta_aberta: `${n} voltou para em aberto em ${mm(ano, mes)}`,
    conta_valor: `${n}: valor de ${mm(ano, mes)} mudou${v}`,
    conta_lancada: `${n} lançada em ${mm(ano, mes)}${v}`,
    conta_removida: `${n} saiu de ${mm(ano, mes)}`,
  }[acao];
  return t.slice(0, 200);
}

/** Qual ação do registro uma gravação do mês representa (null = nada a registrar). */
export function acaoDoMes(b: { valor?: number; pago?: boolean }, existia: boolean): LogAcao | null {
  if (b.valor === 0) return "conta_removida";
  if (b.pago === true) return "conta_paga";
  if (b.pago === false) return "conta_aberta";
  if (b.valor !== undefined) return existia ? "conta_valor" : "conta_lancada";
  return null;
}

/** Grava uma linha (cliente da SESSÃO, RLS). Desligado: não faz nada. Erro: só um aviso no servidor. */
export async function registrarLog(db: SessionDb, userId: string, e: { origem: LogOrigem; acao: LogAcao; frase: string; itemId?: string; ano?: number; mes?: number }, env: Record<string, string | undefined> = process.env): Promise<void> {
  if (!financeLogEnabled(env)) return;
  try {
    const r = await db.from("fin_log").insert({ user_id: userId, origem: e.origem, acao: e.acao, frase: e.frase, item_id: e.itemId ?? null, ano: e.ano ?? null, mes: e.mes ?? null });
    if (r.error) console.error("finance: registro não gravado", r.error.code ?? "desconhecido");
  } catch {
    console.error("finance: registro não gravado");
  }
}
