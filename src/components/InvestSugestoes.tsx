"use client";
// Sugestões de hoje (Investimentos e Hoje): comprar, manter ou vender por papel da pessoa, com o que mudou desde ontem.
// Só leitura. O GaDu não envia ordem nem move dinheiro: a pessoa decide e aplica no banco dela.
import { useEffect, useState } from "react";
import { INVEST_LISTA_ATUALIZADA } from "@/lib/investimentos/lista";
import { AVISO_SUGESTOES, fraseSugestao, linhaResumo, resumir, TEXTO_SUGESTAO, type Sugestao } from "@/lib/investimentos/sugestoes";
import type { SinalId } from "@/lib/investimentos/sinais";
import { Icon } from "./ui";

import { INVEST_FUNDOS_ATUALIZADO } from "@/lib/investimentos/fundos/fundos";
const ICONE: Record<SinalId, string> = { compra: "▲", manter: "■", venda: "▼", sem_dados: "–" };
const dia = new Intl.DateTimeFormat("pt-BR", { day: "2-digit", month: "2-digit", timeZone: "America/Sao_Paulo" });

export type DadosSugestoes = { base: "lista" | "acompanhados"; itens: Sugestao[]; indisponiveis: string[]; aviso: string; fundos: number };
type Estado = { estado: "carregando" } | { estado: "oculto" } | { estado: "erro" } | { estado: "ok"; dados: DadosSugestoes };

/** Lê /api/investimentos/sugestoes e recarrega quando a lista de ações ou de fundos muda. */
export function useSugestoes(versao = 0): [Estado, () => void] {
  const [estado, setEstado] = useState<Estado>({ estado: "carregando" });
  const [rev, setRev] = useState(0);
  useEffect(() => {
    const mudou = () => setRev((n) => n + 1);
    window.addEventListener(INVEST_LISTA_ATUALIZADA, mudou);
    window.addEventListener(INVEST_FUNDOS_ATUALIZADO, mudou);
    return () => { window.removeEventListener(INVEST_LISTA_ATUALIZADA, mudou); window.removeEventListener(INVEST_FUNDOS_ATUALIZADO, mudou); };
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/investimentos/sugestoes", { cache: "no-store", signal: ctrl.signal }).then(async (r) => {
      const j = await r.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (r.status === 404) return setEstado({ estado: "oculto" });
      if (!r.ok || !j || !Array.isArray(j.itens)) return setEstado((e) => (e.estado === "ok" ? e : { estado: "erro" }));
      setEstado({ estado: "ok", dados: { base: j.base === "lista" ? "lista" : "acompanhados", itens: j.itens, indisponiveis: Array.isArray(j.indisponiveis) ? j.indisponiveis : [], aviso: typeof j.aviso === "string" ? j.aviso : AVISO_SUGESTOES, fundos: typeof j.fundos === "number" ? j.fundos : 0 } });
    }).catch(() => { if (!ctrl.signal.aborted) setEstado((e) => (e.estado === "ok" ? e : { estado: "erro" })); });
    return () => ctrl.abort();
  }, [rev, versao]);
  return [estado, () => setRev((n) => n + 1)];
}

type NotaDia = { dia: string; texto: string; analistas: { id: string; nome: string; texto: string }[] };

/** Nota diária por IA (debate de analistas), escrita pelo agendador de manhã. Some quando não há nota ou o recurso está desligado. */
export function NotaDoDia() {
  const [nota, setNota] = useState<{ nota: NotaDia; aviso: string } | null>(null);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch("/api/investimentos/nota", { cache: "no-store", signal: ctrl.signal }).then(async (r) => {
      const j = await r.json().catch(() => null);
      if (ctrl.signal.aborted || !r.ok || !j?.nota || typeof j.nota.texto !== "string") return;
      setNota({ nota: { dia: String(j.nota.dia), texto: j.nota.texto, analistas: Array.isArray(j.nota.analistas) ? j.nota.analistas : [] }, aviso: typeof j.aviso === "string" ? j.aviso : "" });
    }).catch(() => {});
    return () => ctrl.abort();
  }, []);
  if (!nota) return null;
  return (
    <div className="inv-nota" aria-labelledby="inv-nota-titulo">
      <p id="inv-nota-titulo" className="inv-nota-titulo"><Icon name="spark" size={14} /> Nota do dia · {dia.format(new Date(`${nota.nota.dia}T12:00:00-03:00`))}</p>
      <p>{nota.nota.texto}</p>
      {nota.nota.analistas.length > 0 && (
        <details className="inv-nota-mesa">
          <summary>Como cada analista viu</summary>
          <ul>{nota.nota.analistas.map((a) => <li key={a.id}><b>{a.nome}:</b> {a.texto}</li>)}</ul>
        </details>
      )}
      {nota.aviso && <p className="muted small">{nota.aviso}</p>}
    </div>
  );
}

export function SugestoesPainel({ versao, onAsk, busy }: { versao: number; onAsk: (m: string) => void; busy: boolean }) {
  const [s, recarregar] = useSugestoes(versao);
  if (s.estado === "oculto") return null;
  return (
    <section className="hud-frame card inv-sug" aria-labelledby="inv-sug-titulo">
      <div className="inv-top">
        <div>
          <h3 id="inv-sug-titulo">Sugestões de hoje</h3>
          <p className="muted small">{s.estado === "ok" && s.dados.base === "acompanhados" ? `Com os papéis acompanhados${s.dados.fundos ? " e os seus fundos" : ""}. Monte a sua lista para ter as suas ações.` : `Para a sua lista${s.estado === "ok" && s.dados.fundos ? " e os seus fundos" : ""}. Você decide e aplica no seu banco.`}</p>
        </div>
        <button className="btn btn-sm inv-ask" disabled={busy || s.estado !== "ok" || !s.dados.itens.length} onClick={() => onAsk("Quais são as sugestões de hoje para os meus investimentos? Explique o que mudou.")}>Perguntar ao GaDu</button>
      </div>
      <NotaDoDia />
      {s.estado === "carregando" && <p role="status" className="muted">Calculando as sugestões…</p>}
      {s.estado === "erro" && <div className="notice" role="alert">Não consegui calcular as sugestões. <button className="link-btn" onClick={recarregar}>Tentar de novo</button></div>}
      {s.estado === "ok" && (s.dados.itens.length === 0
        ? <p className="muted" role="status">Sem dados de preço agora. Tente mais tarde.</p>
        : <>
          <p className="inv-sug-resumo"><b>{linhaResumo(resumir(s.dados.itens))}</b></p>
          <ul className="inv-sug-lista">
            {s.dados.itens.map((i) => (
              <li key={`${i.tipo}-${i.id}`} className="inv-sug-item">
                <span className={`inv-sinal inv-${i.acao}`}><span aria-hidden="true">{ICONE[i.acao]}</span> {TEXTO_SUGESTAO[i.tipo][i.acao]}</span>
                <div className="inv-sug-txt">
                  <p><b>{i.tipo === "acao" ? i.id : i.nome}</b>{i.tipo === "acao" && <span className="muted"> · {i.nome}</span>}</p>
                  {i.mudou && i.ontem && <p className="inv-sug-mudou">{fraseSugestao(i)}</p>}
                  {i.motivos[0] && <p className="muted small">{i.motivos[0]}{i.acao !== "sem_dados" ? ` Confiança ${i.confianca}%.` : ""}</p>}
                  <p className="muted small">{i.fonte} · dados de {dia.format(new Date(i.horario))}</p>
                </div>
              </li>
            ))}
          </ul>
          {s.dados.indisponiveis.length > 0 && <p className="muted small">Sem dados agora: {s.dados.indisponiveis.join(", ")}.</p>}
        </>)}
      <p className="muted small" role="note">{s.estado === "ok" ? s.dados.aviso : AVISO_SUGESTOES}</p>
    </section>
  );
}

/** Cartão do Hoje: só aparece quando a pessoa tem papéis na lista ou fundos (com a lista vazia, o Hoje já mostra os Acompanhados). */
export function InvestHojeCard({ onOpen }: { onOpen: () => void }) {
  const [s] = useSugestoes();
  if (s.estado !== "ok" || (s.dados.base !== "lista" && !s.dados.fundos) || !s.dados.itens.length) return null;
  const r = resumir(s.dados.itens);
  const destaque = s.dados.itens.find((i) => i.mudou) ?? s.dados.itens.find((i) => i.acao === "venda") ?? s.dados.itens.find((i) => i.acao === "compra");
  return (
    <div className="prog-goals"><button className="prog-goal" onClick={onOpen} aria-label="Abrir as sugestões de investimentos">
      <span className="s"><Icon name="coin" size={14} /> Investimentos hoje</span>
      <span className="t">{destaque ? fraseSugestao(destaque) : "Nada mudou desde ontem."}</span>
      <span className="s">{linhaResumo(r)} · sugestão automática</span>
    </button></div>
  );
}
