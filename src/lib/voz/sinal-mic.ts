// Sinal curto ao abrir e fechar o microfone (fluidez da conversa): um "bip" baixo e uma vibração leve.
// Abrir sobe de tom, fechar desce. Volume bem baixo; sem vibração com "reduzir movimento". Opcional em Ajustes.

export type TipoSinal = "abrir" | "fechar";

/** Frequências (Hz), duração (s) e volume máximo do bip. Volume fixo e baixo: nunca um som alto. */
export function parametrosSinal(tipo: TipoSinal): { de: number; para: number; duracao: number; volume: number; vibrar: number } {
  return tipo === "abrir"
    ? { de: 660, para: 990, duracao: 0.09, volume: 0.05, vibrar: 12 }
    : { de: 880, para: 520, duracao: 0.09, volume: 0.04, vibrar: 0 };
}

let ctx: AudioContext | null = null;

/** Toca o sinal. Falha em silêncio (iPhone sem toque recente, navegador sem Web Audio). */
export function tocarSinal(tipo: TipoSinal) {
  if (typeof window === "undefined") return;
  const p = parametrosSinal(tipo);
  try {
    const reduzir = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (p.vibrar && !reduzir && typeof navigator.vibrate === "function") navigator.vibrate(p.vibrar);
  } catch {}
  try {
    const AC = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AC) return;
    ctx ??= new AC();
    if (ctx.state === "suspended") void ctx.resume().catch(() => {});
    const t = ctx.currentTime;
    const osc = ctx.createOscillator();
    const ganho = ctx.createGain();
    osc.type = "sine";
    osc.frequency.setValueAtTime(p.de, t);
    osc.frequency.exponentialRampToValueAtTime(p.para, t + p.duracao);
    ganho.gain.setValueAtTime(0.0001, t);
    ganho.gain.exponentialRampToValueAtTime(p.volume, t + 0.015);
    ganho.gain.exponentialRampToValueAtTime(0.0001, t + p.duracao);
    osc.connect(ganho).connect(ctx.destination);
    osc.start(t);
    osc.stop(t + p.duracao + 0.02);
  } catch {}
}
