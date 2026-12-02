"use client";
// "Sempre classificar 'uber' como Transporte?": uma pergunta curta e opcional depois de confirmar ou corrigir a categoria de um gasto
// (na conversa e na tela). "Sim" grava a regra pela rota /api/finance/regras, com a sessão, e oferece Desfazer. "Agora não" some.
import { useState } from "react";
import { termoExibicao, type Regra } from "@/lib/finance/regras";
import { showUndo } from "@/lib/undo";

async function call(path: string, init?: RequestInit): Promise<{ ok: boolean; json: Record<string, unknown> }> {
  try {
    const r = await fetch(path, { ...init, headers: { "content-type": "application/json" }, cache: "no-store" });
    return { ok: r.ok, json: await r.json().catch(() => ({})) };
  } catch {
    return { ok: false, json: {} };
  }
}

/** Grava a regra e devolve como desfazer (volta a categoria anterior, ou apaga a regra nova). */
export async function salvarRegra(r: Regra): Promise<{ ok: boolean; msg?: string; undo?: () => Promise<{ ok: boolean }> }> {
  const res = await call("/api/finance/regras", { method: "PUT", body: JSON.stringify({ termo: r.termo, categoria: r.categoria }) });
  if (!res.ok) return { ok: false, msg: typeof res.json.message === "string" ? res.json.message : "Não consegui salvar a regra. Tente de novo." };
  const anterior = typeof res.json.anterior === "string" ? res.json.anterior : null;
  return {
    ok: true,
    undo: () => (anterior
      ? call("/api/finance/regras", { method: "PUT", body: JSON.stringify({ termo: r.termo, categoria: anterior }) })
      : call(`/api/finance/regras?termo=${encodeURIComponent(r.termo)}`, { method: "DELETE" })),
  };
}

export function RegraSugestao({ regra, onSalva, onFechar }: { regra: Regra; onSalva?: () => void; onFechar?: () => void }) {
  const [st, setSt] = useState<"pergunta" | "salvando" | "salva" | "fechada">("pergunta");
  const [erro, setErro] = useState("");
  if (st === "fechada") return null;
  if (st === "salva") return <p className="muted small regra-sug" role="status">Regra salva: {termoExibicao(regra.termo)} entra em {regra.categoria}.</p>;
  async function sim() {
    setSt("salvando"); setErro("");
    const r = await salvarRegra(regra);
    if (!r.ok) { setErro(r.msg ?? ""); setSt("pergunta"); return; }
    setSt("salva");
    if (r.undo) { const u = r.undo; showUndo("Regra salva.", async () => { const x = await u(); onSalva?.(); return x; }); }
    onSalva?.();
  }
  return (
    <div className="regra-sug" role="group" aria-label="Sugestão de regra">
      <span className="small">Sempre classificar “{termoExibicao(regra.termo)}” como {regra.categoria}?</span>
      <span className="regra-sug-b">
        <button type="button" className="btn btn-sm" disabled={st === "salvando"} onClick={() => void sim()}>{st === "salvando" ? "Salvando…" : "Sim, sempre"}</button>
        <button type="button" className="btn btn-sm btn-ghost" disabled={st === "salvando"} onClick={() => { setSt("fechada"); onFechar?.(); }}>Agora não</button>
      </span>
      {erro && <span className="evc-err" role="alert">{erro}</span>}
    </div>
  );
}
