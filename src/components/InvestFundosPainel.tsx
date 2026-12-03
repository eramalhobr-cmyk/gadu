"use client";
// Meus fundos (Investimentos): buscar no cadastro público da CVM (inclusive fundos do Itaú), acompanhar e ver a sugestão
// de cada um (aplicar mais, manter ou resgatar). O GaDu só acompanha: não aplica, não resgata e não move dinheiro.
import { MSG } from "@/lib/errors";
import { useEffect, useState, type FormEvent } from "react";
import type { FundoCatalogo } from "@/lib/investimentos/fundos/cvm";
import { FUNDOS_API, incluirFundo, tirarFundo } from "@/lib/investimentos/fundos/cliente";
import { formatarCnpj, INVEST_FUNDOS_ATUALIZADO, NOME_CLASSE } from "@/lib/investimentos/fundos/fundos";
import type { FundoAnalisado } from "@/lib/investimentos/fundos/carga";
import { fraseSugestao, TEXTO_SUGESTAO, type Sugestao } from "@/lib/investimentos/sugestoes";
import type { SinalId } from "@/lib/investimentos/sinais";
import { EmptyState, Field, Panel } from "./kit";
import styles from "./InvestListaPainel.module.css";

const ICONE: Record<SinalId, string> = { compra: "▲", manter: "■", venda: "▼", sem_dados: "–" };
const pct1 = new Intl.NumberFormat("pt-BR", { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 });
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}/${d.slice(0, 4)}`;
const p = (v: number | null) => (v === null ? "sem dados" : pct1.format(v));

type Estado = { estado: "carregando" } | { estado: "oculto" } | { estado: "erro" } | { estado: "ok"; fundos: FundoAnalisado[]; itens: Sugestao[]; max: number };
type Aviso = { texto: string; desfazer?: () => Promise<void> };

/** Lê Meus fundos; "oculto" quando o interruptor está desligado ou a tabela ainda não existe (a aba some). */
export function useMeusFundos(versao = 0): [Estado, () => void] {
  const [estado, setEstado] = useState<Estado>({ estado: "carregando" });
  const [rev, setRev] = useState(0);
  useEffect(() => {
    const mudou = () => setRev((n) => n + 1);
    window.addEventListener(INVEST_FUNDOS_ATUALIZADO, mudou);
    return () => window.removeEventListener(INVEST_FUNDOS_ATUALIZADO, mudou);
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(FUNDOS_API, { cache: "no-store", signal: ctrl.signal }).then(async (r) => {
      const j = await r.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (r.status === 404 || j?.error === "indisponivel") return setEstado({ estado: "oculto" });
      if (!r.ok || !j || !Array.isArray(j.fundos)) return setEstado((e) => (e.estado === "ok" ? e : { estado: "erro" }));
      setEstado({ estado: "ok", fundos: j.fundos, itens: Array.isArray(j.itens) ? j.itens : [], max: typeof j.max === "number" ? j.max : 20 });
    }).catch(() => { if (!ctrl.signal.aborted) setEstado((e) => (e.estado === "ok" ? e : { estado: "erro" })); });
    return () => ctrl.abort();
  }, [rev, versao]);
  return [estado, () => setRev((n) => n + 1)];
}

export function InvestFundosPainel({ estado, recarregar, onAsk, busy }: { estado: Estado; recarregar: () => void; onAsk: (m: string) => void; busy: boolean }) {
  const [busca, setBusca] = useState("");
  const [resultados, setResultados] = useState<FundoCatalogo[] | null>(null);
  const [buscando, setBuscando] = useState(false);
  const [gravando, setGravando] = useState(false);
  const [erro, setErro] = useState("");
  const [aviso, setAviso] = useState<Aviso | null>(null);
  if (estado.estado === "oculto") return null;
  if (estado.estado === "carregando") return <p role="status" className="muted">Abrindo os seus fundos…</p>;
  if (estado.estado === "erro") return <div className="notice" role="alert">Não consegui abrir os seus fundos. <button className="link-btn" onClick={recarregar}>Tentar de novo</button></div>;
  const { fundos, itens, max } = estado;
  const cheia = fundos.length >= max;
  const acompanhados = new Set(fundos.map((f) => f.cnpj));

  async function buscar(e: FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const q = busca.trim();
    if (q.length < 2 || buscando) return;
    setBuscando(true); setErro(""); setResultados(null);
    try {
      const r = await fetch(`${FUNDOS_API}/buscar?q=${encodeURIComponent(q)}`, { cache: "no-store" });
      const j = await r.json().catch(() => null);
      if (!r.ok || !j || !Array.isArray(j.itens)) { setErro(typeof j?.message === "string" ? j.message : "Não consegui buscar agora. Tente de novo."); return; }
      setResultados(j.itens);
    } catch {
      setErro(MSG.offlineDo);
    } finally {
      setBuscando(false);
    }
  }

  async function incluir(f: FundoCatalogo) {
    setGravando(true); setErro(""); setAviso(null);
    const r = await incluirFundo(f.cnpj);
    setGravando(false);
    if (!r.ok) { setErro(r.msg ?? "Não consegui incluir."); return; }
    setResultados(null); setBusca("");
    const id = r.id;
    setAviso({ texto: `${f.nome} entrou nos seus fundos. As cotas da CVM chegam em alguns minutos.`, desfazer: id ? async () => { await tirarFundo(id); } : undefined });
  }

  async function tirar(f: FundoAnalisado) {
    setGravando(true); setErro(""); setAviso(null);
    const r = await tirarFundo(f.id);
    setGravando(false);
    if (!r.ok) { setErro(r.msg ?? "Não consegui tirar."); return; }
    setAviso({ texto: `${f.nome} saiu dos seus fundos.`, desfazer: async () => { await incluirFundo(f.cnpj); } });
  }

  return (
    <Panel title="Meus fundos" icon="coin" action={<span className={styles.contador}>{fundos.length} de {max}</span>}>
      <form className={styles.form} onSubmit={buscar} role="search">
        <Field label="Buscar fundo por nome ou CNPJ">
          <input className="field" type="search" value={busca} maxLength={80} onChange={(e) => setBusca(e.target.value)} placeholder="Itaú DI, Verde, 00.000.000/0001-00…" disabled={gravando || cheia} autoComplete="off" />
        </Field>
        <button className="btn btn-pri" disabled={gravando || buscando || cheia || busca.trim().length < 2}>{buscando ? "Buscando…" : "Buscar"}</button>
      </form>
      {cheia && <p className="muted">Você chegou a {max} fundos. Tire um para incluir outro.</p>}
      <p className="muted small">Fonte: cadastro e informe diário da CVM. Diga também: <q>acompanha o fundo Itaú Privilège DI</q>.</p>

      {resultados !== null && (resultados.length === 0
        ? <p role="status" className="muted">Nada encontrado. Tente outras palavras do nome ou o CNPJ.</p>
        : <ul className={styles.lista} aria-label="Fundos encontrados">
          {resultados.map((f) => (
            <li key={f.cnpj} className={styles.item}>
              <span className={styles.nome}><b>{f.nome}</b><small>{NOME_CLASSE[f.classe]} · CNPJ {formatarCnpj(f.cnpj)}</small></span>
              {acompanhados.has(f.cnpj)
                ? <span className="muted">Já acompanha</span>
                : <button type="button" className="btn" disabled={gravando || cheia} aria-label={`Acompanhar ${f.nome}`} onClick={() => void incluir(f)}>Acompanhar</button>}
            </li>
          ))}
        </ul>)}

      <div role="status" className={styles.status}>
        {aviso && <p>{aviso.texto} {aviso.desfazer && <button type="button" className="link-btn" disabled={gravando} onClick={async () => { const d = aviso.desfazer!; setAviso(null); setGravando(true); await d(); setGravando(false); }}>Desfazer</button>}</p>}
      </div>
      {erro && <p role="alert" className="notice">{erro}</p>}

      {fundos.length === 0
        ? <EmptyState title="Nenhum fundo ainda" text="Busque pelo nome, como Itaú DI, ou pelo CNPJ que aparece no app do banco." phrase="Acompanha o fundo Itaú Privilège DI" />
        : <div className="market-grid">
          {fundos.map((f) => {
            const s = itens.find((i) => i.id === f.cnpj);
            const acao = s?.acao ?? "sem_dados";
            const n = f.avaliacao.numeros;
            return (
              <article key={f.id} className="hud-frame card market-card inv-card" aria-labelledby={`fundo-${f.id}`}>
                <div className="inv-top">
                  <div>
                    <h3 id={`fundo-${f.id}`}>{f.nome}</h3>
                    <p className="muted small">{NOME_CLASSE[f.classe]} · CNPJ {formatarCnpj(f.cnpj)}</p>
                  </div>
                  <span className={`inv-sinal inv-${acao}`}><span aria-hidden="true">{ICONE[acao]}</span> {TEXTO_SUGESTAO.fundo[acao]}</span>
                </div>
                {s?.mudou && <p className="inv-sug-mudou">{fraseSugestao(s)}</p>}
                {f.cotas_ate ? <>
                  {acao !== "sem_dados" && <p className="inv-conf">Confiança <b>{f.avaliacao.confianca}%</b></p>}
                  <ul className="inv-motivos">{(s?.motivos ?? f.avaliacao.motivos).map((m) => <li key={m}>{m}</li>)}</ul>
                  <MiniCota nome={f.nome} pontos={f.grafico} />
                  <dl className="inv-bt">
                    <div><dt>12 meses (fundo × {f.referencia})</dt><dd>{p(n.ret12m)} × {p(n.ref12m)}</dd></div>
                    <div><dt>6 meses (fundo × {f.referencia})</dt><dd>{p(n.ret6m)} × {p(n.ref6m)}</dd></div>
                    <div><dt>Maior queda no ano</dt><dd>{p(n.quedaMaxima)}</dd></div>
                  </dl>
                  <small className="muted">CVM · cota de {ddmm(f.cotas_ate)}</small>
                </> : <p className="muted">Histórico em carga: as cotas da CVM chegam em alguns minutos.</p>}
                <div className="row wrap-actions">
                  <button className="btn btn-sm inv-ask" disabled={busy || !f.cotas_ate} onClick={() => onAsk(`Como está o meu fundo ${f.nome}? Explique a sugestão.`)}>Perguntar ao GaDu</button>
                  <button className="btn btn-sm inv-ask" disabled={gravando} aria-label={`Tirar ${f.nome} dos meus fundos`} onClick={() => void tirar(f)}>Tirar</button>
                </div>
              </article>
            );
          })}
        </div>}
    </Panel>
  );
}

/** Cota do último ano, em linha. */
function MiniCota({ nome, pontos }: { nome: string; pontos: number[] }) {
  if (pontos.length < 2) return null;
  const min = Math.min(...pontos), max = Math.max(...pontos);
  const W = 100, H = 36, y = (v: number) => H - 2 - ((v - min) / (max - min || 1)) * (H - 4);
  const linha = pontos.map((v, i) => `${((i / (pontos.length - 1)) * W).toFixed(2)},${y(v).toFixed(2)}`).join(" ");
  return (
    <figure className="inv-graf">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${nome}: cota no período, ${pct1.format(pontos[pontos.length - 1] / pontos[0] - 1)}`}>
        <polyline points={linha} className="inv-graf-preco" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="muted small">cota no último ano</figcaption>
    </figure>
  );
}
