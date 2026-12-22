// Notificação que resolve: botões na própria notificação (Tomei, Feito, Adiar 1h) que gravam sem abrir o app.
// Puro: o que vai no aviso e o texto da confirmação. Quem grava é a rota /api/push/acao, com a sessão da pessoa.
// No Android os botões aparecem; no iPhone não há botões e o toque abre o app na tela certa, como antes.

/** PUSH_ACOES_ENABLED=0 tira os botões e desliga a rota. Ligado por padrão (sem custo e sem tabela nova). */
export const pushAcoesEnabled = () => process.env.PUSH_ACOES_ENABLED !== "0";

export type TipoAcao = "lembrete" | "dose";
export type AcaoPush = "feito" | "adiar" | "tomei" | "desfazer";
export type BotaoPush = { action: AcaoPush; title: string };
/** O que o aviso carrega para a ação: só o tipo e o id do item (nunca dado sensível). */
export type AlvoPush = { tipo: TipoAcao; id?: number };

export const ADIAR_MIN = 60;

/** O Chrome no Android mostra até 2 botões: a ação principal primeiro. */
export function botoesDe(tipo: TipoAcao): BotaoPush[] {
  return tipo === "dose"
    ? [{ action: "tomei", title: "Tomei" }, { action: "adiar", title: "Adiar 1h" }]
    : [{ action: "feito", title: "Feito" }, { action: "adiar", title: "Adiar 1h" }];
}

/** Ações aceitas por tipo (a rota recusa o resto). */
export const ACOES_DO_TIPO: Record<TipoAcao, readonly AcaoPush[]> = {
  lembrete: ["feito", "adiar", "desfazer"],
  dose: ["tomei", "adiar", "desfazer"],
};

/** Texto da notificação de confirmação que substitui a original (com o botão Desfazer). */
export function confirmacao(tipo: TipoAcao, acao: AcaoPush, extra?: { dose?: string }): { titulo: string; texto: string } {
  if (acao === "desfazer") return { titulo: "Desfeito", texto: "Voltou como estava." };
  if (acao === "adiar") return { titulo: "Adiado para daqui a 1 hora", texto: "Eu aviso de novo." };
  if (tipo === "dose") return { titulo: "Dose registrada", texto: extra?.dose ? `${extra.dose}. Toque em Desfazer se não foi agora.` : "Toque em Desfazer se não foi agora." };
  return { titulo: "Lembrete concluído", texto: "Toque em Desfazer se não foi." };
}

/** Horário do adiamento (ISO), a partir de agora. */
export const adiarPara = (agora = Date.now()) => new Date(agora + ADIAR_MIN * 60_000).toISOString();

/** Texto do lembrete criado quando a pessoa adia a dose. */
export const LEMBRETE_DOSE = "Tomar a dose do remédio";
