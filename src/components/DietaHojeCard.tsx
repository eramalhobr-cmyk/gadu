"use client";
// Cartão da Dieta na tela Hoje: só aparece para quem ligou a Dieta. Próxima dose, proteína e água do dia.
import { useEffect, useState } from "react";
import { diaSP, metaProteina, proximaDose, totaisDoDia } from "@/lib/dieta/calculos";
import { DIETA_ATUALIZADA, type Resumo } from "@/lib/dieta/tipos";
import { Icon } from "./ui";

const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;

export function textoDose(p: ReturnType<typeof proximaDose>): string {
  if (!p) return "Registre a primeira dose.";
  if (p.jaTomouHoje) return "Dose de hoje registrada.";
  if (p.atrasada) return `Dose atrasada desde ${ddmm(p.dia)}.`;
  if (p.hoje) return "Dose é hoje.";
  return p.diasAte === 1 ? "Próxima dose amanhã." : `Próxima dose em ${p.diasAte} dias (${ddmm(p.dia)}).`;
}

export function DietaHojeCard({ onOpen }: { onOpen: () => void }) {
  const [dados, setDados] = useState<{ r: Resumo; agora: number } | null>(null);
  useEffect(() => {
    let vivo = true;
    const carregar = async () => {
      try {
        const res = await fetch("/api/dieta", { cache: "no-store" });
        const j = res.ok ? ((await res.json()) as { resumo?: Resumo; agora?: number }) : null;
        if (vivo && j?.resumo?.perfil) setDados({ r: j.resumo, agora: j.agora ?? Date.now() });
      } catch { /* sem Dieta: o cartão não aparece */ }
    };
    void carregar();
    window.addEventListener(DIETA_ATUALIZADA, carregar);
    return () => { vivo = false; window.removeEventListener(DIETA_ATUALIZADA, carregar); };
  }, []);
  if (!dados) return null;
  const { r, agora } = dados;
  const p = r.perfil!;
  const t = totaisDoDia(r.refeicoes, r.agua, diaSP(agora));
  const mp = metaProteina(p, r.medidas);
  const prox = proximaDose(p, r.doses, agora);
  return (
    <button className="prog-goal" onClick={onOpen} aria-label="Abrir a Dieta">
      <span className="s"><Icon name="heart" size={14} /> Dieta</span>
      <span className="t">{textoDose(prox)}</span>
      <span className="s">Proteína {Math.round(t.proteina)}{mp ? ` de ${mp} g` : " g"} · Água {(t.agua / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} de {(p.agua_ml_meta / 1000).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} litros</span>
    </button>
  );
}
