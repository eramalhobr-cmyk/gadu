"use client";
// Metas · "O que fazer agora": até 3 recomendações tiradas só dos dados reais da pessoa (GET /api/goals/recomendacoes, sem IA).
// Cada uma cita os números e a data de origem e tem UMA ação direta, sempre com cartão de confirmação e Desfazer:
// registrar progresso, concluir, adiar prazo ou abrir a meta. Quem grava são as rotas que já existem (/api/goals/*), com a sessão.
import { useCallback, useEffect, useState } from "react";
import { MSG } from "@/lib/errors";
import { dataBR } from "@/lib/goals/calc";
import type { Recomendacao } from "@/lib/goals/recomendacoes";
import { showUndo } from "@/lib/undo";
import { CardFrame, ConfirmCard } from "./ConfirmCard";
import { Field, Panel } from "./kit";
import { Icon, todayKey } from "./ui";

type Resp = { ok: boolean; status: number; json: Record<string, unknown> };
async function api(path: string, init?: RequestInit): Promise<Resp> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json", ...init?.headers }, cache: "no-store" });
  if (r.status === 401) window.location.href = "/login";
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => ({})) };
}
const dataCompleta = (iso: string) => `${dataBR(iso)}/${iso.slice(0, 4)}`;
const ICONE: Record<Recomendacao["tipo"], string> = { vencida: "bell", atrasada: "bell", prazo_proximo: "calendar", parada: "history", atingida: "check", destravar: "target", concluida: "spark" };

export function MetasRecomendacoes(props: { versao: unknown; onOpen: (id: string) => void; onChanged: () => void; say: (t: string, err?: boolean) => void }) {
  const [recs, setRecs] = useState<Recomendacao[] | null>(null);
  const [aberta, setAberta] = useState<string | null>(null);

  const load = useCallback(async () => {
    const r = await api("/api/goals/recomendacoes");
    setRecs(r.ok && Array.isArray(r.json.recomendacoes) ? (r.json.recomendacoes as Recomendacao[]) : []);
  }, []);
  useEffect(() => { void load(); }, [load, props.versao]);

  if (!recs || recs.length === 0) return null; // nada a recomendar: o painel some (sem recomendação de exemplo)
  return (
    <Panel title="O que fazer agora" icon="spark" className="mt-recs">
      <ol className="mt-recs-l">
        {recs.map((r) => (
          <li key={r.id} className="mt-rec" data-tipo={r.tipo}>
            <div className="mt-rec-top">
              <Icon name={ICONE[r.tipo] ?? "target"} size={18} />
              <div className="mt-rec-body">
                <b className="mt-t">{r.titulo}</b>
                <p className="m0">{r.texto}</p>
                <p className="muted small m0">Base: {r.fonte}.</p>
              </div>
            </div>
            {aberta === r.id
              ? <Acao rec={r} onClose={() => setAberta(null)} done={async () => { setAberta(null); props.onChanged(); /* recarrega a lista; a nova `versao` recarrega este painel */ }} say={props.say} />
              : <div className="evc-actions"><button type="button" className="btn btn-sm btn-pri" onClick={() => (r.acao.tipo === "abrir" ? props.onOpen(r.goalId) : setAberta(r.id))}>{r.acao.rotulo}</button>
                {r.acao.tipo !== "abrir" && <button type="button" className="btn btn-sm btn-quiet" onClick={() => props.onOpen(r.goalId)}>Abrir meta</button>}</div>}
          </li>
        ))}
      </ol>
    </Panel>
  );
}

/** Cartão de confirmação da ação sugerida. Nada é gravado antes do toque em Confirmar. */
function Acao({ rec, onClose, done, say }: { rec: Recomendacao; onClose: () => void; done: () => Promise<void>; say: (t: string, err?: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [valor, setValor] = useState("");
  const [prazo, setPrazo] = useState(rec.acao.tipo === "adiar" ? rec.acao.prazoSugerido : "");
  const id = rec.goalId;

  async function exec(p: Promise<Resp>, okText: string, undo: (r: Resp) => () => Promise<Resp>) {
    setBusy(true);
    const r = await p;
    setBusy(false);
    if (!r.ok) return say(typeof r.json.message === "string" ? r.json.message : MSG.save, true);
    const desfazer = undo(r);
    showUndo(okText, async () => { const u = await desfazer(); await done(); return u; });
    await done();
  }

  if (rec.acao.tipo === "concluir") {
    return <ConfirmCard icon="check" label="Concluir meta" title={rec.titulo} detail="A meta vai para Concluídas. Dá para desfazer." confirmLabel="Concluir" busy={busy} busyLabel="Salvando…"
      onCancel={onClose}
      onConfirm={() => void exec(api(`/api/goals/${id}`, { method: "PATCH", body: JSON.stringify({ status: "concluida" }) }), "Meta concluída.",
        () => () => api(`/api/goals/${id}`, { method: "PATCH", body: JSON.stringify({ status: "ativa" }) }))} />;
  }
  if (rec.acao.tipo === "adiar") {
    const a = rec.acao;
    return (
      <CardFrame icon="calendar" label="Adiar prazo" title={rec.titulo} state={busy ? "saving" : "proposed"}
        detail={`Prazo atual: ${dataCompleta(a.prazoAtual)}. ${a.base === "ritmo_atual" ? "Sugestão: a data prevista no ritmo atual (projeção)." : "Sugestão: 30 dias a partir de hoje. Escolha a data que fizer sentido."}`}>
        <Field label="Novo prazo"><input className="field" type="date" value={prazo} min={todayKey()} onChange={(e) => setPrazo(e.target.value)} required /></Field>
        <div className="evc-actions">
          <button type="button" className="btn btn-sm btn-pri" disabled={busy || !prazo} onClick={() => void exec(api(`/api/goals/${id}`, { method: "PATCH", body: JSON.stringify({ prazo }) }), `Prazo adiado para ${dataCompleta(prazo)}.`,
            () => () => api(`/api/goals/${id}`, { method: "PATCH", body: JSON.stringify({ prazo: a.prazoAtual }) }))}>{busy ? "Salvando…" : "Confirmar"}</button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={onClose}>Cancelar</button>
        </div>
      </CardFrame>
    );
  }
  if (rec.acao.tipo === "registrar") {
    const a = rec.acao;
    return (
      <CardFrame icon="plus" label="Registrar progresso" title={rec.titulo} detail={`Data: hoje (${dataCompleta(todayKey())}). Origem: manual.`} state={busy ? "saving" : "proposed"}>
        <Field label={a.rotuloValor}><input className="field" inputMode="decimal" autoComplete="off" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0" /></Field>
        <div className="evc-actions">
          <button type="button" className="btn btn-sm btn-pri" disabled={busy || !valor.trim()} onClick={() => void exec(api(`/api/goals/${id}/progresso`, { method: "POST", body: JSON.stringify({ valor, origem: "manual" }) }), "Progresso registrado.",
            (r) => () => api(`/api/goals/${id}/progresso/${String((r.json.registro as { id?: string } | undefined)?.id ?? "")}`, { method: "DELETE" }))}>{busy ? "Salvando…" : "Confirmar"}</button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={onClose}>Cancelar</button>
        </div>
      </CardFrame>
    );
  }
  return null;
}
