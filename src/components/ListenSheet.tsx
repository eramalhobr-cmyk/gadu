"use client";
import { useEffect, useRef, useState } from "react";
import { Icon } from "./ui";
import { Avatar } from "./RobotFace";
import type { FaceMode } from "./robot-engine";
import { VoiceCore } from "./VoiceCore";
import { MicIndicador } from "./MicIndicador";
import { rotuloModo, type ModoNucleo } from "@/lib/nivel-visual";
import { etapaVoz, textoEtapa } from "@/lib/voz/fluxo-voz";

/** Tela de escuta (UX-3, fluidez da conversa): um toque para falar, letra grande e etapas sempre à vista
 * (Ouvindo → Entendi → Pensando → Falando → Ouvindo de novo no modo conversa), com o microfone aberto ou fechado.
 * Depois de enviar, a tela continua aberta mostrando o que você disse e a resposta. Só apresentação; o microfone,
 * o envio e as preferências vêm do app. */
export function ListenSheet(props: {
  listening: boolean;
  /** Estado do rosto do GaDu (UX-7, palco de voz): o avatar grande reage ao ouvir, pensar e falar. */
  mode: FaceMode;
  /** Esperando a resposta do servidor. */
  busy?: boolean;
  /** Parou de ouvir e espera a transcrição na nuvem. */
  transcrevendo?: boolean;
  /** Transcrição ao vivo (a mesma do campo de mensagem). */
  text: string;
  /** Texto final pronto para enviar (fim da fala). null enquanto ouve. */
  pending: string | null;
  /** Janela para cancelar antes do envio (0 = envia na hora). */
  waitMs?: number;
  /** O último pedido enviado nesta tela e a resposta dele. */
  said?: string;
  reply?: string;
  handsFree: boolean;
  onHandsFree: (on: boolean) => void;
  /** Falar (ou, enquanto o GaDu pensa ou fala, interromper e falar). */
  onListen: () => void;
  onStop: () => void;
  onSend: (text: string) => void;
  onCancel: () => void;
  onEdit: () => void;
  onClose: () => void;
}) {
  const wait = props.waitMs ?? 1200;
  const [restante, setRestante] = useState(1);
  const sendRef = useRef(props.onSend);
  sendRef.current = props.onSend;
  // "Entendi": envia na hora (modo conversa) ou depois de uma janela curta, a menos que a pessoa cancele ou corrija.
  useEffect(() => {
    if (props.pending === null) return;
    const text = props.pending;
    if (wait <= 0) { sendRef.current(text); return; }
    const t0 = Date.now();
    setRestante(1);
    const id = setInterval(() => {
      const r = 1 - (Date.now() - t0) / wait;
      setRestante(Math.max(0, r));
      if (r <= 0) { clearInterval(id); sendRef.current(text); }
    }, 50);
    return () => clearInterval(id);
  }, [props.pending, wait]);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") props.onClose(); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [props]);

  const heard = props.text.trim();
  const etapa = etapaVoz({ listening: props.listening, transcrevendo: props.transcrevendo, pendente: props.pending !== null, mode: props.mode, busy: props.busy });
  const t = textoEtapa(etapa, { ouviu: Boolean(heard || props.said), continua: props.handsFree });
  const modo: ModoNucleo = props.listening ? "listening" : (props.mode as ModoNucleo);
  const respondendo = etapa === "pensando" || etapa === "falando";
  // Texto grande: o que está sendo ouvido; depois do envio, o que você disse.
  const grande = props.pending ?? (heard || (respondendo || etapa === "pronto" ? props.said ?? "" : ""));
  const reply = props.said && !props.listening && props.pending === null ? (props.reply ?? "").trim() : "";
  return (
    <div className="listen-wrap imersivo" role="dialog" aria-modal="true" aria-labelledby="listen-status">
      <div className="listen" data-etapa={etapa}>
        <button className="icon-btn listen-x" onClick={props.onClose} aria-label="Fechar"><Icon name="x" /></button>
        {/* Modo voz imersivo (G1): núcleo JARVIS com anéis e espectro que reagem ao som real (voice-level). */}
        <span className="listen-chip" data-modo={modo} aria-hidden="true"><i />{rotuloModo(modo, props.listening)}</span>
        <VoiceCore modo={modo}>
          <div className={`listen-ava ${props.listening ? "on" : ""}`} aria-hidden="true">
            <Avatar mode={props.listening ? "listening" : props.mode} label="" />
          </div>
        </VoiceCore>
        <MicIndicador aberto={t.micAberto} />
        <p className="listen-status" id="listen-status" role="status" aria-live="polite">{t.titulo}</p>
        <p className={`listen-text ${grande ? "" : "hint"} ${props.said && !props.listening && props.pending === null && !heard ? "listen-said" : ""}`}>
          {grande || (props.listening ? "Fale normalmente. Por exemplo: “me lembra amanhã às 9h de ligar para o médico”." : t.dica)}
        </p>
        {reply && <p className="listen-reply" aria-live="polite">{reply.length > 400 ? `${reply.slice(0, 400)}…` : reply}</p>}
        {(grande || reply) && <span className="listen-cap">{t.dica}</span>}

        {props.pending !== null ? (
          <div className="listen-acts">
            {wait > 0 && <span className="listen-prog" aria-hidden="true"><i style={{ transform: `scaleX(${restante})` }} /></span>}
            <button className="btn btn-pri listen-main" onClick={() => props.onSend(props.pending as string)}><Icon name="send" size={22} />Enviar agora</button>
            <div className="listen-row">
              <button className="btn" onClick={props.onCancel}>Cancelar</button>
              <button className="btn" onClick={props.onEdit}>Corrigir o texto</button>
            </div>
          </div>
        ) : props.listening ? (
          <div className="listen-acts">
            <button className="listen-mic on" onClick={props.onStop} aria-label="Parar de ouvir"><Icon name="stop" size={36} /></button>
            <span className="listen-cap">Toque para parar</span>
          </div>
        ) : respondendo ? (
          <div className="listen-acts">
            <button className="listen-mic" onClick={props.onListen} aria-label="Interromper e falar"><Icon name="mic" size={36} /></button>
            <span className="listen-cap">Toque para interromper e falar</span>
          </div>
        ) : (
          <div className="listen-acts">
            <button className="listen-mic" onClick={props.onListen} aria-label="Falar de novo" disabled={etapa === "transcrevendo"}><Icon name="mic" size={36} /></button>
            <span className="listen-cap">Toque para falar</span>
            {heard && <button className="btn" onClick={props.onEdit}>Corrigir e enviar</button>}
          </div>
        )}

        <label className="switch listen-hf">
          <span>Conversa contínua<small className="muted"> · depois de responder, o GaDu volta a ouvir e envia sozinho</small></span>
          <input type="checkbox" role="switch" className="sr" checked={props.handsFree} onChange={(e) => props.onHandsFree(e.target.checked)} />
          <i className="tgl" aria-hidden="true" />
        </label>
      </div>
    </div>
  );
}
