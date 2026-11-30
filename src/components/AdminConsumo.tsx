"use client";
import { useEffect, useState } from "react";
import { lerTeto, mesDe, pctUsado, perguntaTeto, quantidade, rotuloMes, TETO_MAX, usd, type ConsumoPessoa } from "@/lib/consumo";
import { Field, Panel } from "./kit";

type Resposta = { mes: string; total: number; pessoas: ConsumoPessoa[]; tetoFonte: "banco" | "servidor"; completo: boolean };

const tom = (pct: number | null) => (pct === null ? "" : pct >= 100 ? "bad" : pct >= 80 ? "hot" : "ok");

/**
 * Mudar o teto mensal próprio de uma pessoa: campo em US$, confirmação e "Voltar ao padrão".
 * Grava pelo PATCH /api/admin/consumo (só administrador) e devolve o teto novo lido do banco.
 */
function MudarTeto({ p, onSalvo }: { p: ConsumoPessoa; onSalvo: (teto: number | null, proprio: boolean) => void }) {
  const [aberto, setAberto] = useState(false);
  const [texto, setTexto] = useState("");
  const [pedido, setPedido] = useState<{ limite: number | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [erro, setErro] = useState("");
  const valor = lerTeto(texto);

  const fechar = () => { setAberto(false); setPedido(null); setTexto(""); setErro(""); };
  async function salvar(limite: number | null) {
    setBusy(true); setErro("");
    try {
      const r = await fetch("/api/admin/consumo", {
        method: "PATCH", headers: { "content-type": "application/json" },
        body: JSON.stringify({ userId: p.id, limite }),
      });
      if (!r.ok) throw new Error();
      const j = (await r.json()) as { teto: number | null; tetoProprio: boolean };
      fechar();
      onSalvo(typeof j.teto === "number" ? j.teto : null, !!j.tetoProprio);
    } catch {
      setErro("Não consegui mudar o teto. Tente de novo.");
      setPedido(null);
    } finally {
      setBusy(false);
    }
  }

  if (!aberto) {
    return <button type="button" className="btn btn-sm teto-abrir" onClick={() => { setAberto(true); setTexto(p.teto === null ? "" : String(p.teto).replace(".", ",")); }}>Mudar teto</button>;
  }
  if (pedido) {
    return (
      <div className="teto-form" role="group" aria-label="Confirmar teto">
        <p className="m0"><b>{perguntaTeto(p.nome, pedido.limite)}</b></p>
        <div className="row">
          <button type="button" className="btn btn-pri btn-sm" disabled={busy} onClick={() => salvar(pedido.limite)}>{busy ? "Salvando…" : "Sim, mudar"}</button>
          <button type="button" className="btn btn-sm" disabled={busy} onClick={() => setPedido(null)}>Não</button>
        </div>
      </div>
    );
  }
  return (
    <form className="teto-form" onSubmit={(e) => { e.preventDefault(); if (valor !== null) setPedido({ limite: valor }); }}>
      <Field label="Novo teto do mês (US$)" note={`de 0 a ${TETO_MAX}`}>
        <input className="field" inputMode="decimal" autoComplete="off" value={texto} onChange={(e) => setTexto(e.target.value)}
          aria-invalid={texto !== "" && valor === null} placeholder="Ex.: 10,00" />
      </Field>
      {texto !== "" && valor === null && <p className="muted fs-sm m0" role="alert">Use um valor de 0 a {TETO_MAX}, com até 2 casas.</p>}
      {erro && <div className="notice" role="alert">{erro}</div>}
      <div className="row">
        <button type="submit" className="btn btn-pri btn-sm" disabled={valor === null}>Salvar</button>
        {p.tetoProprio && <button type="button" className="btn btn-sm" onClick={() => setPedido({ limite: null })}>Voltar ao padrão</button>}
        <button type="button" className="btn btn-sm btn-quiet" onClick={fechar}>Cancelar</button>
      </div>
    </form>
  );
}

/** Administração › consumo de IA do mês por pessoa (nome e e-mail apenas), por tipo e motor, e o teto de cada uma. */
export function AdminConsumo() {
  const atual = mesDe(new Date());
  const [mes, setMes] = useState(atual);
  const [d, setD] = useState<Resposta | null>(null);
  const [err, setErr] = useState(false);

  // Atualiza só a pessoa mudada (o painel continua aberto, sem recarregar a lista).
  const trocarTeto = (id: string, teto: number | null, proprio: boolean) =>
    setD((x) => x && { ...x, pessoas: x.pessoas.map((q) => (q.id === id ? { ...q, teto, tetoProprio: proprio, pct: pctUsado(q.custo, teto) } : q)) });

  useEffect(() => {
    let vivo = true;
    setD(null); setErr(false);
    fetch(`/api/admin/consumo?mes=${encodeURIComponent(mes)}`, { cache: "no-store" })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error())))
      .then((j: Resposta) => { if (vivo) setD(j); })
      .catch(() => { if (vivo) setErr(true); });
    return () => { vivo = false; };
  }, [mes]);

  return (
    <Panel title="Consumo de IA por pessoa" icon="coin" id="adm-consumo"
      action={
        <label className="row nowrap">
          <span className="sr">Mês</span>
          <input className="field" type="month" value={mes} max={atual} onChange={(e) => e.target.value && setMes(e.target.value)} aria-label="Mês do consumo" />
        </label>
      }>
      {err ? <div className="notice" role="alert">Não consegui carregar o consumo.</div>
        : !d ? <p className="muted" role="status">Carregando…</p>
        : (
          <>
            <p className="muted fs-sm m0">Total de {rotuloMes(d.mes)}: <b className="tnum">{usd(d.total)}</b></p>
            {d.tetoFonte === "servidor" && <p className="muted fs-sm m0">Teto mostrado: o padrão do servidor. O teto próprio de cada pessoa ainda não é lido aqui.</p>}
            {!d.completo && <p className="muted fs-sm m0">Muito uso no mês: os números mostram só uma parte.</p>}
            {d.pessoas.length === 0 ? <p className="muted">Ninguém por aqui.</p> : (
              <div className="rows">
                {d.pessoas.map((p) => (
                  <details className="adm-consumo" key={p.id}>
                    <summary className="row-i">
                      <div className="grow">
                        <span className="t">{p.nome}</span>
                        <span className="s">{p.email && p.email !== p.nome ? `${p.email} · ` : ""}teto {p.teto === null ? "desconhecido" : usd(p.teto)}{d.tetoFonte === "banco" ? (p.tetoProprio ? " · teto próprio" : " · padrão") : ""}</span>
                      </div>
                      <span className="tnum">{usd(p.custo)}</span>
                      {p.pct !== null && <span className={`tag ${tom(p.pct)}`}>{p.pct}%</span>}
                    </summary>
                    {d.tetoFonte === "banco" && p.nome !== "Pessoa removida" && <MudarTeto p={p} onSalvo={(teto, proprio) => trocarTeto(p.id, teto, proprio)} />}
                    {p.tipos.length === 0 ? <p className="muted small">Sem uso neste mês.</p> : (
                      <>
                        <h3 className="fs-sm m0">Por tipo</h3>
                        <div className="rows">
                          {p.tipos.map((t) => (
                            <div className="row-i" key={t.tipo}>
                              <div className="grow"><span className="t">{t.rotulo}</span><span className="s">{quantidade(t)}</span></div>
                              <span className="tnum">{usd(t.custo)}</span>
                            </div>
                          ))}
                        </div>
                        <h3 className="fs-sm m0">Por motor</h3>
                        <div className="rows">
                          {p.motores.map((m) => (
                            <div className="row-i" key={`${m.provedor}|${m.motor}`}>
                              <div className="grow"><span className="t break-all">{m.motor}</span><span className="s">{m.provedor} · {m.vezes} {m.vezes === 1 ? "uso" : "usos"}</span></div>
                              <span className="tnum">{usd(m.custo)}</span>
                            </div>
                          ))}
                        </div>
                      </>
                    )}
                  </details>
                ))}
              </div>
            )}
          </>
        )}
    </Panel>
  );
}
