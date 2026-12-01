// Fluidez da conversa por voz: em que etapa a conversa está e o que a tela diz em cada uma.
// Ouvindo → Entendi (texto) → Pensando → Falando → (Aguardando sua confirmação) → Ouvindo de novo (modo conversa).
// O microfone aberto ou fechado aparece sempre, sem ambiguidade. Funções puras: o app só passa o estado atual.

export type EtapaVoz = "ouvindo" | "transcrevendo" | "entendi" | "pensando" | "falando" | "confirmando" | "pronto";

export type EstadoVoz = {
  /** O microfone está aberto agora. */
  listening: boolean;
  /** Parou de ouvir e espera a transcrição na nuvem. */
  transcrevendo?: boolean;
  /** Há uma fala final esperando o envio. */
  pendente?: boolean;
  /** Estado do rosto do GaDu. */
  mode: "idle" | "listening" | "thinking" | "speaking";
  /** Esperando a resposta do servidor. */
  busy?: boolean;
  /** Uma confirmação de ação (sim ou não) está aberta. */
  confirmando?: boolean;
};

export function etapaVoz(e: EstadoVoz): EtapaVoz {
  if (e.confirmando) return "confirmando";
  if (e.transcrevendo) return "transcrevendo";
  if (e.listening) return "ouvindo";
  if (e.pendente) return "entendi";
  if (e.mode === "speaking") return "falando";
  if (e.busy || e.mode === "thinking") return "pensando";
  return "pronto";
}

export type TextoEtapa = { titulo: string; dica: string; micAberto: boolean };

/** O que a tela de escuta mostra em cada etapa. `ouviu` = já existe texto reconhecido; `continua` = modo conversa. */
export function textoEtapa(etapa: EtapaVoz, o: { ouviu?: boolean; continua?: boolean } = {}): TextoEtapa {
  switch (etapa) {
    case "ouvindo": return { titulo: "Estou ouvindo", dica: "Fale normalmente. Eu envio quando você parar.", micAberto: true };
    case "transcrevendo": return { titulo: "Entendendo…", dica: "Parei de ouvir. Estou transformando sua fala em texto.", micAberto: false };
    case "entendi": return { titulo: "Entendi", dica: "Enviando. Toque em Cancelar se não for isso.", micAberto: false };
    case "pensando": return { titulo: "Pensando…", dica: "Toque no microfone para interromper e falar.", micAberto: false };
    case "falando": return { titulo: "Falando", dica: o.continua ? "Quando eu terminar, volto a ouvir. Toque no microfone para interromper." : "Toque no microfone para interromper e falar.", micAberto: false };
    case "confirmando": return { titulo: "Aguardando sua confirmação", dica: "Responda sim ou não.", micAberto: false };
    case "pronto": return o.ouviu
      ? { titulo: "Sua vez", dica: o.continua ? "Já volto a ouvir." : "Toque no microfone para falar.", micAberto: false }
      : { titulo: "Não ouvi nada", dica: "Toque no microfone para falar de novo.", micAberto: false };
  }
}

/** Janela para cancelar o envio da fala na tela de escuta (antes eram 3 s). */
export const ESPERA_ENVIO_MS = 1200;

/** Modo conversa ou envio automático: a fala vai na hora. Senão, uma janela curta para cancelar ou corrigir. */
export function esperaEnvioMs(p: { handsFree: boolean; autoSend: boolean }): number {
  return p.handsFree || p.autoSend ? 0 : ESPERA_ENVIO_MS;
}

export type EtapaConfirmacao = "asking" | "listening" | "working";

/** O cartão de confirmação diz claramente se o GaDu espera a resposta por voz (microfone aberto) ou por toque. */
export function textoConfirmacao(stage: EtapaConfirmacao, micAberto: boolean, podeOuvir = true): { titulo: string; dica: string; micAberto: boolean } {
  if (stage === "working") return { titulo: "Gravando…", dica: "Um instante.", micAberto: false };
  if (micAberto) return { titulo: "Pode falar: sim ou não", dica: "Estou ouvindo sua resposta. Ou toque em Sim ou Não.", micAberto: true };
  if (!podeOuvir) return { titulo: "Toque para responder", dica: "Toque em Sim ou Não.", micAberto: false };
  if (stage === "listening") return { titulo: "Abrindo o microfone…", dica: "Já vou ouvir sua resposta. Ou toque em Sim ou Não.", micAberto: false };
  return { titulo: "Ouça a pergunta", dica: "Quando eu terminar, abro o microfone para você dizer sim ou não. Ou toque agora.", micAberto: false };
}
