"use client";
// HUD vivo (visual novo, 22/12/2026): camadas em volta do avatar que mostram o que o GaDu está fazendo.
// Em repouso: anéis lentos e escuros. Ouvindo: espectro âmbar que sobe com a voz real. Pensando: varredura girando,
// pontos em órbita e anel acelerado. Respondendo: espectro ciano com a voz. Só aparece com data-visual="novo"
// (o CSS esconde no clássico, e o laço para quando está escondido). Decorativo: aria-hidden; o estado em texto
// continua ao lado do avatar.
import { useRef } from "react";
import { useNivel } from "@/components/VoiceCore";
import { espectro, type ModoNucleo } from "@/lib/nivel-visual";

const N = 72;
const R0 = 67; // raio onde o espectro nasce (o avatar ocupa ~62 de 100 no viewBox)

export function HudVivo({ modo }: { modo: ModoNucleo }) {
  const ref = useRef<HTMLDivElement>(null);
  const linhas = useRef<(SVGLineElement | null)[]>([]);
  const voz = useRef<SVGTextElement | null>(null);
  useNivel(ref, modo, (lvl, t) => {
    const el = ref.current;
    if (!el || el.offsetParent === null) return; // escondido (visual clássico ou tela fechada)
    const e = espectro(N, lvl, t);
    for (let i = 0; i < N; i++) linhas.current[i]?.setAttribute("y1", (100 - R0 - 1 - e[i] * 15).toFixed(1));
    if (voz.current) voz.current.textContent = String(Math.round(lvl * 100)).padStart(2, "0");
  });
  const ticks = Array.from({ length: 60 }, (_, i) => i);
  return (
    <div className="hudv" ref={ref} data-modo={modo} aria-hidden="true">
      <svg viewBox="0 0 200 200">
        <defs>
          <linearGradient id="hudv-sweep" x1="0" y1="0" x2="1" y2="0">
            <stop offset="0" stopColor="currentColor" stopOpacity="0" />
            <stop offset="1" stopColor="currentColor" stopOpacity="0.55" />
          </linearGradient>
        </defs>
        {/* Mira nos cantos */}
        <g className="hv-mira">
          <path d="M8 26 V8 H26" /><path d="M174 8 H192 V26" /><path d="M192 174 V192 H174" /><path d="M26 192 H8 V174" />
        </g>
        {/* Régua externa fixa */}
        <g className="hv-ticks">
          {ticks.map((i) => (
            <line key={i} x1="100" x2="100" y1="3" y2={i % 5 === 0 ? 9 : 6} transform={`rotate(${i * 6} 100 100)`} />
          ))}
        </g>
        {/* Medidores laterais: enchem com o nível da voz */}
        <path className="hv-gauge-bg" d="M 23 140 A 88 88 0 0 1 23 60" pathLength={100} />
        <path className="hv-gauge" d="M 23 140 A 88 88 0 0 1 23 60" pathLength={100} />
        <path className="hv-gauge-bg" d="M 177 60 A 88 88 0 0 1 177 140" pathLength={100} />
        <path className="hv-gauge hv-gauge-r" d="M 177 60 A 88 88 0 0 1 177 140" pathLength={100} />
        <text className="hv-lbl" x="2" y="47">VOZ</text>
        <text className="hv-num" x="2" y="160" ref={voz}>00</text>
        {/* Anel com arcos, gira em sentido contrário */}
        <circle className="hv-arcos" cx="100" cy="100" r="92" pathLength={100} />
        {/* Anel segmentado, acelera com o estado */}
        <circle className="hv-seg" cx="100" cy="100" r="84" pathLength={360} />
        {/* Varredura e órbita (pensando) */}
        <g className="hv-sweep"><path d="M100 100 L100 22 A78 78 0 0 1 155 45 Z" fill="url(#hudv-sweep)" /></g>
        <g className="hv-orbita">
          <circle cx="100" cy="21" r="2.4" /><circle cx="179" cy="100" r="1.6" /><circle cx="44" cy="155" r="1.9" />
        </g>
        {/* Espectro: nasce na borda do avatar */}
        <g className="hv-spec">
          {Array.from({ length: N }, (_, i) => (
            <line key={i} ref={(el) => { linhas.current[i] = el; }} x1="100" x2="100" y1={100 - R0 - 1} y2={100 - R0} transform={`rotate(${(i * 360) / N} 100 100)`} />
          ))}
        </g>
      </svg>
    </div>
  );
}
