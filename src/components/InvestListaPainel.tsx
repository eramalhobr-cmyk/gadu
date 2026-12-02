"use client";

import { MSG } from "@/lib/errors";
import { useState, type FormEvent } from "react";
import { ACOMPANHADOS } from "@/lib/investimentos/cotacoes";
import type { AtivoLista, ItemLista } from "@/lib/investimentos/lista";
import { incluirNaLista, LISTA_API, tirarDaLista } from "@/lib/investimentos/lista-cliente";
import { EmptyState, Field, Panel } from "./kit";
import styles from "./InvestListaPainel.module.css";

type Aviso = { texto: string; desfazer?: () => Promise<void> };
const MERCADO: Record<AtivoLista["mercado"], string> = { B3: "B3", EUA: "EUA" };

/**
 * Minha lista: buscar (código ou nome) e incluir, tirar com Desfazer. A gravação é pela rota com a sessão;
 * a lista começa vazia e a pessoa pode começar com os três Acompanhados num toque (nada é semeado no banco).
 */
export function InvestListaPainel({ itens, max }: { itens: ItemLista[]; max: number }) {
  const [busca, setBusca] = useState("");
  const [resultados, setResultados] = useState<AtivoLista[] | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState<Aviso | null>(null);
  const cheia = itens.length >= max;

  async function buscar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = busca.trim();
    if (q.length < 2 || buscando) return;
    setBuscando(true); setErro(""); setResultados(null);
    try {
      const r = await fetch(`${LISTA_API}/buscar?q=${encodeURIComponent(q)}`, { cache: "no-store" });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || !Array.isArray(j.itens)) { setErro("Não consegui buscar agora. Tente de novo."); return; }
      setResultados(j.itens);
    } catch {
      setErro(MSG.offlineDo);
    } finally {
      setBuscando(false);
    }
  }

  async function incluir(ticker: string, nome: string) {
    setGravando(true); setErro(""); setAviso(null);
    const r = await incluirNaLista(ticker);
    setGravando(false);
    if (!r.ok) { setErro(r.msg ?? "Não consegui incluir."); return; }
    setResultados(null); setBusca("");
    const id = r.id;
    setAviso({ texto: `${ticker} (${nome}) entrou na sua lista.`, desfazer: id ? async () => { await tirarDaLista(id); } : undefined });
  }

  async function tirar(item: ItemLista) {
    setGravando(true); setErro(""); setAviso(null);
    const r = await tirarDaLista(item.id);
    setGravando(false);
    if (!r.ok) { setErro(r.msg ?? "Não consegui tirar."); return; }
    setAviso({ texto: `${item.ticker} saiu da sua lista.`, desfazer: async () => { await incluirNaLista(item.ticker); } });
  }

  async function comecarComAcompanhados() {
    setGravando(true); setErro(""); setAviso(null);
    for (const a of ACOMPANHADOS) {
      const r = await incluirNaLista(a.ticker);
      if (!r.ok) { setErro(r.msg ?? "Não consegui incluir todos."); break; }
    }
    setGravando(false);
  }

  const naLista = new Set(itens.map((i) => i.ticker));

  return (
    <Panel title="Minha lista" icon="coin" action={<span className={styles.contador}>{itens.length} de {max}</span>}>
      <form className={styles.form} onSubmit={buscar} role="search">
        <Field label="Buscar ação por código ou nome">
          <input className="field" type="search" value={busca} maxLength={40} onChange={(e) => setBusca(e.target.value)} placeholder="PETR4, Nvidia…" disabled={gravando || cheia} autoComplete="off" />
        </Field>
        <button className="btn btn-pri" disabled={gravando || buscando || cheia || busca.trim().length < 2}>{buscando ? "Buscando…" : "Buscar"}</button>
      </form>
      {cheia && <p className="muted">Sua lista chegou a {max} papéis. Tire um para incluir outro.</p>}
      <p className="muted small">Diga também: <q>acompanha a Nvidia</q> ou <q>tira a Renner da lista</q>.</p>

      {resultados !== null && (resultados.length === 0
        ? <p role="status" className="muted">Nada encontrado. Tente o código, como PETR4 ou NVDA.</p>
        : <ul className={styles.lista} aria-label="Resultados da busca">
          {resultados.map((a) => (
            <li key={a.ticker} className={styles.item}>
              <span className={styles.nome}><b>{a.ticker}</b> {a.nome}<small>{MERCADO[a.mercado]}</small></span>
              {naLista.has(a.ticker)
                ? <span className="muted">Já está na lista</span>
                : <button type="button" className="btn" disabled={gravando || cheia} aria-label={`Incluir ${a.ticker} na minha lista`} onClick={() => void incluir(a.ticker, a.nome)}>Incluir</button>}
            </li>
          ))}
        </ul>)}

      <div role="status" className={styles.status}>
        {aviso && <p>{aviso.texto} {aviso.desfazer && <button type="button" className="link-btn" disabled={gravando} onClick={async () => { const d = aviso.desfazer!; setAviso(null); setGravando(true); await d(); setGravando(false); }}>Desfazer</button>}</p>}
      </div>
      {erro && <p role="alert" className="notice">{erro}</p>}

      {itens.length === 0 ? (
        <EmptyState title="Sua lista está vazia" text="Busque um papel acima ou comece com os três acompanhados." phrase="Acompanha a Nvidia"
          action={<button type="button" className="btn" disabled={gravando} onClick={() => void comecarComAcompanhados()}>Começar com {ACOMPANHADOS.map((a) => a.ticker).join(", ")}</button>} />
      ) : (
        <ul className={styles.lista} aria-label="Papéis da minha lista">
          {itens.map((i) => (
            <li key={i.id} className={styles.item}>
              <span className={styles.nome}><b>{i.ticker}</b> {i.nome}<small>{MERCADO[i.mercado]}</small></span>
              <button type="button" className="btn" disabled={gravando} aria-label={`Tirar ${i.ticker} da minha lista`} onClick={() => void tirar(i)}>Tirar</button>
            </li>
          ))}
        </ul>
      )}
    </Panel>
  );
}
