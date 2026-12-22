// Visual do app: "novo" (HUD vivo, 22/12/2026: o tema JARVIS com HUD animado em volta do GaDu) ou "classico" (tema JARVIS puro). Igual ao tema, a escolha fica num cookie
// para o servidor já entregar a página com o visual certo (sem piscar). Todo o CSS do novo está em visual-novo.css,
// sob :root[data-visual="novo"]; com "classico" nada dele se aplica.
// Para voltar ao clássico: em Configurações > Visual (só neste aparelho), ou VISUAL_PADRAO=classico na Vercel (para todos
// que não escolheram), ou reverter o PR.
export type Visual = "novo" | "classico";
export const VISUAL_COOKIE = "gadu_visual";
export const VISUAIS: { id: Visual; label: string; hint: string }[] = [
  { id: "novo", label: "Novo", hint: "HUD animado em volta do GaDu: mostra quando ele ouve, pensa e responde." },
  { id: "classico", label: "Clássico", hint: "O visual anterior, sem o HUD animado." },
];

/** Padrão de quem nunca escolheu: o novo, a não ser que VISUAL_PADRAO=classico. */
export function visualPadrao(env: string | undefined = process.env.VISUAL_PADRAO): Visual {
  return env === "classico" ? "classico" : "novo";
}

export function parseVisual(v: unknown, padrao: Visual = visualPadrao()): Visual {
  return v === "novo" || v === "classico" ? v : padrao;
}

/** Visual em uso no navegador (o que o servidor aplicou no <html>). */
export function readVisual(): Visual {
  if (typeof document === "undefined") return "novo";
  return document.documentElement.dataset.visual === "classico" ? "classico" : "novo";
}

export function applyVisual(v: Visual) {
  document.documentElement.dataset.visual = v;
  document.cookie = `${VISUAL_COOKIE}=${v}; path=/; max-age=31536000; samesite=lax`;
}
