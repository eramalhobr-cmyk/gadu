import { Icon } from "./ui";

/** Microfone aberto ou fechado, sempre à vista e sem ambiguidade (fluidez da conversa por voz). */
export function MicIndicador({ aberto }: { aberto: boolean }) {
  return (
    <span className={`mic-ind ${aberto ? "on" : ""}`} data-aberto={aberto ? "1" : "0"}>
      {aberto ? <span className="mic-ind-dot" aria-hidden="true" /> : <Icon name="mic" size={16} />}
      {aberto ? "Microfone aberto" : "Microfone fechado"}
    </span>
  );
}
