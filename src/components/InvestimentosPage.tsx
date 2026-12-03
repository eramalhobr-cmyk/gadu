"use client";

import { useEffect, useState } from "react";
import { PEDIDO_PESQUISA } from "@/lib/investimentos/pesquisa";
import { ACOMPANHADOS, type Papel } from "@/lib/investimentos/cotacoes";
import type { RespostaSinais, SinalAcao } from "@/lib/investimentos/analise";
import type { SinalId } from "@/lib/investimentos/sinais";
import { GRUPOS, type GrupoId } from "@/lib/investimentos/universo";
import { INVEST_LISTA_ATUALIZADA, LISTA_MAX, type ItemLista } from "@/lib/investimentos/lista";
import { LISTA_API } from "@/lib/investimentos/lista-cliente";
import { InvestListaPainel } from "./InvestListaPainel";
import { SugestoesPainel, useSugestoes } from "./InvestSugestoes";
import { InvestFundosPainel, useMeusFundos } from "./InvestFundosPainel";

const reais = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const percentual = new Intl.NumberFormat("pt-BR", { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 2 });
const pct1 = new Intl.NumberFormat("pt-BR", { style: "percent", signDisplay: "exceptZero", maximumFractionDigits: 1 });
const data = new Intl.DateTimeFormat("pt-BR", { dateStyle: "short", timeStyle: "short", timeZone: "America/Sao_Paulo" });
const dataCurta = new Intl.DateTimeFormat("pt-BR", { month: "short", year: "2-digit", timeZone: "UTC" });
const formatar = (v: number | null) => v === null ? "Sem dados" : percentual.format(v / 100);
const moeda = (v: number, m: string) => new Intl.NumberFormat("pt-BR", { style: "currency", currency: m || "BRL" }).format(v);
const AVISO = "Só sugestão, com dados públicos. Não é recomendação de investimento: você decide e aplica no seu banco. O GaDu não compra, não vende e não move dinheiro.";

// Cor + símbolo + texto: o sinal nunca depende só da cor.
const SINAL: Record<SinalId, { texto: string; icone: string }> = {
  compra: { texto: "Compra", icone: "▲" },
  manter: { texto: "Manter", icone: "■" },
  venda: { texto: "Venda", icone: "▼" },
  sem_dados: { texto: "Sem sinal", icone: "–" },
};

type EstadoSinais = { estado: "carregando" } | { estado: "erro" } | { estado: "desligado" } | { estado: "ok"; dados: RespostaSinais };
type Aba = GrupoId | "lista" | "fundos";
/** Minha lista: "oculta" quando o interruptor está desligado ou a tabela ainda não existe (a aba some). */
type EstadoLista = { estado: "carregando" } | { estado: "oculta" } | { estado: "erro" } | { estado: "ok"; itens: ItemLista[]; max: number };

/** Lê Minha lista e recarrega quando a tela ou um cartão da conversa muda a lista. */
function useMinhaLista(): [EstadoLista, () => void] {
  const [lista, setLista] = useState<EstadoLista>({ estado: "carregando" });
  const [rev, setRev] = useState(0);
  useEffect(() => {
    const mudou = () => setRev((n) => n + 1);
    window.addEventListener(INVEST_LISTA_ATUALIZADA, mudou);
    return () => window.removeEventListener(INVEST_LISTA_ATUALIZADA, mudou);
  }, []);
  useEffect(() => {
    const ctrl = new AbortController();
    fetch(LISTA_API, { cache: "no-store", signal: ctrl.signal }).then(async (r) => {
      const j = await r.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (r.status === 404 || j?.error === "indisponivel") return setLista({ estado: "oculta" });
      if (!r.ok || !j || !Array.isArray(j.itens)) return setLista((l) => (l.estado === "ok" ? l : { estado: "erro" }));
      setLista({ estado: "ok", itens: j.itens, max: typeof j.max === "number" ? j.max : LISTA_MAX });
    }).catch(() => { if (!ctrl.signal.aborted) setLista((l) => (l.estado === "ok" ? l : { estado: "erro" })); });
    return () => ctrl.abort();
  }, [rev]);
  return [lista, () => setRev((n) => n + 1)];
}

export function InvestimentosPage({ onAsk, busy }: { onAsk: (mensagem: string) => void; busy: boolean }) {
  const [escolhida, setGrupo] = useState<Aba | null>(null);
  const [sinais, setSinais] = useState<Partial<Record<Aba, EstadoSinais>>>({});
  const [versao, setVersao] = useState(0);
  const [lista, recarregarLista] = useMinhaLista();
  const [fundos, recarregarFundos] = useMeusFundos(versao);
  const comLista = lista.estado === "ok" || lista.estado === "erro";
  const listaCheia = lista.estado === "ok" && lista.itens.length > 0;
  // "Minha lista" é a primeira aba (e a aberta) quando tem papéis; vazia, fica no fim. Sem a tabela ou desligada, some.
  const abasAcoes: { id: Aba; nome: string }[] = !comLista ? GRUPOS : listaCheia ? [{ id: "lista", nome: "Minha lista" }, ...GRUPOS] : [...GRUPOS, { id: "lista", nome: "Minha lista" }];
  // "Fundos" logo depois de Minha lista; some quando o interruptor está desligado ou a tabela ainda não existe.
  const comFundos = fundos.estado !== "oculto" && fundos.estado !== "carregando";
  const abas: { id: Aba; nome: string }[] = comFundos ? [...abasAcoes.slice(0, listaCheia ? 1 : 0), { id: "fundos", nome: "Fundos" }, ...abasAcoes.slice(listaCheia ? 1 : 0)] : abasAcoes;
  const padrao: Aba = listaCheia ? "lista" : "acompanhados";
  const grupo: Aba = escolhida && abas.some((a) => a.id === escolhida) ? escolhida : (lista.estado === "carregando" ? "acompanhados" : padrao);
  const [sugestoes] = useSugestoes(versao);
  const [cotacoes, recarregarCotacoes] = useCotacoes(grupo === "acompanhados", versao);
  const chaveLista = lista.estado === "ok" ? lista.itens.map((i) => i.ticker).join(",") : "";

  useEffect(() => {
    const ctrl = new AbortController();
    if (grupo === "fundos") return;
    if (grupo === "lista" && !chaveLista) { setSinais((s) => ({ ...s, lista: { estado: "ok", dados: { grupo: "lista", aviso: AVISO, fundamentos: "", referencias: [], itens: [], indisponiveis: [] } } })); return; }
    setSinais((s) => ({ ...s, [grupo]: { estado: "carregando" } }));
    fetch(`/api/investimentos/sinais?grupo=${grupo}`, { signal: ctrl.signal }).then(async (r) => {
      const j = await r.json().catch(() => null);
      if (ctrl.signal.aborted) return;
      if (!r.ok || !j || !Array.isArray(j.itens)) {
        setSinais((s) => ({ ...s, [grupo]: { estado: r.status === 404 ? "desligado" : "erro" } }));
        return;
      }
      setSinais((s) => ({ ...s, [grupo]: { estado: "ok", dados: j } }));
    }).catch(() => {
      if (!ctrl.signal.aborted) setSinais((s) => ({ ...s, [grupo]: { estado: "erro" } }));
    });
    return () => ctrl.abort();
  }, [grupo, versao, grupo === "lista" ? chaveLista : ""]); // eslint-disable-line react-hooks/exhaustive-deps

  const atual = sinais[grupo] ?? { estado: "carregando" as const };
  const falhaSugestoes = sugestoes.estado === "erro" || (sugestoes.estado === "ok" && !sugestoes.dados.itens.length && sugestoes.dados.indisponiveis.length > 0);
  const falhaSinais = grupo !== "fundos" && (atual.estado === "erro" ||
    (atual.estado === "ok" && !atual.dados.itens.length && atual.dados.indisponiveis.length > 0));
  const falhaCotacoes = grupo === "acompanhados" && cotacoes.estado === "erro";


  return (
    <main className="page" id="conteudo">
      <div className="wrap stack">
        <header className="ph">
          <div><h2>Investimentos</h2><p>Sinais de compra, manter ou venda calculados com preços públicos.</p></div>
          <div className="row wrap-actions">
            <button className="btn" onClick={() => { setVersao((v) => v + 1); recarregarLista(); }}>Atualizar</button>
          </div>
        </header>
        <p className="notice inv-aviso" role="note"><b>Atenção:</b> {AVISO}</p>
        {(falhaSugestoes || falhaSinais || falhaCotacoes) && (
          <div className="notice" role="alert">
            Alguns dados de mercado estão indisponíveis.{" "}
            <button className="link-btn" onClick={() => setVersao((v) => v + 1)}>Tentar de novo</button>
          </div>
        )}
        <SugestoesPainel estado={sugestoes} onAsk={onAsk} busy={busy} />

        <div className="seg" role="tablist" aria-label="Grupos de ações">
          {abas.map((g) => (
            <button key={g.id} role="tab" id={`tab-inv-${g.id}`} aria-selected={grupo === g.id} aria-controls={`pn-inv-${g.id}`} onClick={() => setGrupo(g.id)}>{g.nome}</button>
          ))}
        </div>

        {grupo === "fundos" ? (
          <section role="tabpanel" id="pn-inv-fundos" aria-labelledby="tab-inv-fundos" className="stack">
            <InvestFundosPainel estado={fundos} recarregar={recarregarFundos} onAsk={onAsk} busy={busy} />
            <ComoFuncionaFundos />
          </section>
        ) : (
        <section role="tabpanel" id={`pn-inv-${grupo}`} aria-labelledby={`tab-inv-${grupo}`} className="stack">
          {grupo === "lista" && lista.estado === "ok" && <InvestListaPainel itens={lista.itens} max={lista.max} />}
          {grupo === "lista" && lista.estado === "erro" && <div className="notice" role="alert">Não consegui abrir a sua lista. <button className="link-btn" onClick={recarregarLista}>Tentar de novo</button></div>}
          {atual.estado === "carregando" && <p role="status" className="muted">Calculando sinais…</p>}
          {atual.estado === "desligado" && <p role="status" className="muted">Os sinais estão desligados agora.</p>}
          {atual.estado === "ok" && (atual.dados.itens.length === 0
            ? (falhaSinais || (grupo === "lista" && !chaveLista) ? null : <p className="muted" role="status">Nenhum dado disponível agora. Tente mais tarde.</p>)
            : <>
              <div className="market-grid">
                {atual.dados.itens.map((a) => <CartaoSinal key={a.ticker} a={a} busy={busy} onAsk={onAsk} />)}
              </div>
              {atual.dados.indisponiveis.length > 0 && <p className="muted">Sem dados agora: {atual.dados.indisponiveis.join(", ")}.</p>}
              <p className="muted small">
                Referência: {atual.dados.referencias.map((r) => r.disponivel ? r.nome : `${r.nome} (indisponível)`).join(", ")}. {atual.dados.fundamentos}
              </p>
            </>)}
          <ComoFunciona />
          {grupo === "acompanhados" && <CotacoesBrapi estado={cotacoes} recarregar={recarregarCotacoes} busy={busy} onAsk={onAsk} />}
        </section>
        )}
      </div>
    </main>
  );
}

function CartaoSinal({ a, busy, onAsk }: { a: SinalAcao; busy: boolean; onAsk: (m: string) => void }) {
  const s = SINAL[a.sinal];
  const b = a.backtest;
  return (
    <article className="hud-frame card market-card inv-card" aria-labelledby={`inv-${a.ticker}`}>
      <div className="inv-top">
        <div>
          <h3 id={`inv-${a.ticker}`}>{a.ticker}</h3>
          <p className="muted">{a.nome}</p>
        </div>
        <span className={`inv-sinal inv-${a.sinal}`}><span aria-hidden="true">{s.icone}</span> {s.texto}</span>
      </div>
      <p className="inv-preco">
        <strong className="num">{moeda(a.preco, a.moeda)}</strong>
        {a.variacaoDia !== null && <span className="muted"> {pct1.format(a.variacaoDia)} no último pregão</span>}
      </p>
      {a.sinal !== "sem_dados" && <p className="inv-conf">Confiança <b>{a.confianca}%</b></p>}
      <ul className="inv-motivos">{a.motivos.map((m) => <li key={m}>{m}</li>)}</ul>
      <MiniGrafico ticker={a.ticker} precos={a.grafico.precos} media={a.grafico.sma200} />
      {b ? (
        <details className="inv-bt">
          <summary>{b.perdeuDaReferencia ? "No último ano, a regra perdeu de só segurar a ação" : "No último ano, a regra ganhou de só segurar a ação"}</summary>
          <p><b>Teste da regra</b> <span className="muted">({dataCurta.format(new Date(b.inicio))} a {dataCurta.format(new Date(b.fim))}, custo 0,1% por troca)</span></p>
          <dl>
            <div><dt>Regra</dt><dd>{pct1.format(b.retornoRegra)}</dd></div>
            <div><dt>Comprar e segurar</dt><dd>{pct1.format(b.retornoSegurar)}</dd></div>
            <div><dt>Maior queda (regra × segurar)</dt><dd>{pct1.format(b.quedaRegra)} × {pct1.format(b.quedaSegurar)}</dd></div>
            <div><dt>Acerto · trocas</dt><dd>{b.acerto === null ? "—" : `${Math.round(b.acerto * 100)}%`} · {b.trocas}</dd></div>
          </dl>
          <p className={b.perdeuDaReferencia ? "inv-perdeu" : "inv-ganhou"}>
            {b.perdeuDaReferencia ? "A regra perdeu de comprar e segurar." : "A regra ganhou de comprar e segurar."}
          </p>
        </details>
      ) : <p className="muted">Histórico curto para testar a regra.</p>}
      <small className="muted">{a.fonte} · {data.format(new Date(a.horario))}</small>
      <button className="btn btn-sm inv-ask" disabled={busy} onClick={() => onAsk(`Como está a ${a.nome} (${a.ticker})? Explique o sinal.`)}>Perguntar ao GaDu</button>
    </article>
  );
}

/** Preço do último ano (linha cheia) e média de 200 dias (tracejada). */
function MiniGrafico({ ticker, precos, media }: { ticker: string; precos: number[]; media: (number | null)[] }) {
  if (precos.length < 2) return null;
  const valores = [...precos, ...media.filter((v): v is number => v !== null)];
  const min = Math.min(...valores), max = Math.max(...valores);
  const W = 100, H = 36, esc = (v: number) => H - 2 - ((v - min) / (max - min || 1)) * (H - 4);
  const x = (i: number) => (i / (precos.length - 1)) * W;
  const linha = precos.map((v, i) => `${x(i).toFixed(2)},${esc(v).toFixed(2)}`).join(" ");
  const linhaMedia = media.map((v, i) => (v === null ? null : `${x(i).toFixed(2)},${esc(v).toFixed(2)}`)).filter(Boolean).join(" ");
  const variacao = precos[precos.length - 1] / precos[0] - 1;
  return (
    <figure className="inv-graf">
      <svg viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="none" role="img" aria-label={`${ticker}: preço no último ano, ${pct1.format(variacao)}${linhaMedia ? ", com a média de 200 dias" : ""}`}>
        {linhaMedia && <polyline points={linhaMedia} className="inv-graf-media" vectorEffect="non-scaling-stroke" />}
        <polyline points={linha} className="inv-graf-preco" vectorEffect="non-scaling-stroke" />
      </svg>
      <figcaption className="muted small">1 ano · <span className="inv-leg-preco">preço</span>{linhaMedia && <> · <span className="inv-leg-media">média de 200 dias</span></>}</figcaption>
    </figure>
  );
}

function ComoFuncionaFundos() {
  return (
    <details className="inv-como">
      <summary>Como a sugestão do fundo é calculada</summary>
      <p>Quatro “analistas” dão nota de -1 a +1 com a cota diária publicada pela CVM: <b>Desempenho</b> (quanto rendeu acima ou abaixo do CDI, ou do Ibovespa nos fundos de ações, em 3, 6 e 12 meses), <b>Consistência</b> (em quantos meses do ano bateu a referência), <b>Risco</b> (maior queda no ano, com faixas por classe) e <b>Fluxo</b> (dinheiro entrando ou saindo do fundo em 3 meses).</p>
      <p>A média ponderada vira Aplicar mais (nota ≥ 0,25), Resgatar (≤ -0,25) ou Manter. Não considera taxa de administração, come-cotas, imposto nem prazo de resgate: confira no app do banco antes de decidir.</p>
      <p>Fontes: cadastro e informe diário da CVM (dados abertos), CDI do Banco Central e Ibovespa. Resultado passado não garante resultado futuro.</p>
    </details>
  );
}

function ComoFunciona() {
  return (
    <details className="inv-como">
      <summary>Como o sinal é calculado</summary>
      <p>Quatro “analistas” dão uma nota de -1 a +1: <b>Tendência</b> (médias de 50 e 200 dias), <b>Momento</b> (alta ou queda em 3, 6 e 12 meses, MACD e RSI), <b>Força relativa</b> (contra o Ibovespa ou o S&amp;P 500) e <b>Risco</b> (volatilidade e distância da máxima).</p>
      <p>A média ponderada vira Compra (nota ≥ 0,25), Venda (≤ -0,25) ou Manter. O teste aplica a regra dia a dia só com o que se sabia naquele dia, cobra 0,1% por troca e compara com comprar e segurar.</p>
      <p>Não usa balanços nem notícias. Resultado passado não garante resultado futuro.</p>
    </details>
  );
}

type EstadoCotacoes = { estado: "carregando" | "erro" | "desligado" } | { estado: "ok"; papeis: (Papel | null)[] };

function useCotacoes(ativo: boolean, versao: number): [EstadoCotacoes, () => void] {
  const [cotacoes, setCotacoes] = useState<EstadoCotacoes>({ estado: "carregando" });
  const [rev, setRev] = useState(0);
  useEffect(() => {
    if (!ativo) return;
    const ctrl = new AbortController();
    setCotacoes({ estado: "carregando" });
    fetch("/api/investimentos", { signal: ctrl.signal }).then(async (r) => {
      const j = await r.json();
      if (ctrl.signal.aborted) return;
      if (!r.ok || !Array.isArray(j?.cotacoes) || !j.cotacoes.some(Boolean)) {
        setCotacoes({ estado: j?.error === "fonte_desligada" ? "desligado" : "erro" });
        return;
      }
      setCotacoes({ estado: "ok", papeis: j.cotacoes });
    }).catch(() => {
      if (!ctrl.signal.aborted) setCotacoes({ estado: "erro" });
    });
    return () => ctrl.abort();
  }, [ativo, rev, versao]);
  return [cotacoes, () => setRev((v) => v + 1)];
}

/** Variação por pregões dos três papéis acompanhados e a comparação pelo GaDu. */
function CotacoesBrapi({ estado, recarregar, onAsk, busy }: { estado: EstadoCotacoes; recarregar: () => void; onAsk: (mensagem: string) => void; busy: boolean }) {
  const cotacoes = estado.estado === "ok" ? estado.papeis : null;
  return (
    <details className="inv-como">
      <summary>Variação por pregões</summary>
      <div className="row wrap-actions">
        <button className="btn" onClick={recarregar}>Atualizar cotações</button>
        <button className="btn btn-pri" disabled={busy || !cotacoes?.some(Boolean)} onClick={() => onAsk(PEDIDO_PESQUISA)}>Comparar com o GaDu</button>
      </div>
      {estado.estado === "desligado" && <p className="muted" role="status">A fonte de cotações ainda precisa ser conectada.</p>}
      {estado.estado === "carregando" && <p role="status">Carregando cotações…</p>}
      <div className="market-grid">
        {ACOMPANHADOS.map(({ ticker, nome }) => {
          const papel = cotacoes?.find((p) => p?.ticker === ticker);
          const periodos = papel?.periodos ?? [];
          return (
            <article className="hud-frame card market-card" key={ticker}>
              <h3>{ticker}</h3>
              <p>{nome}</p>
              {papel ? <>
                <strong className="num">{reais.format(papel.preco)}</strong>
                <span> No dia {formatar(papel.dia)}</span>
                <dl>{periodos.map((p) => <div key={p.sessoes}><dt>{p.sessoes} pregões</dt><dd>{formatar(p.variacao)}</dd></div>)}</dl>
                {papel.perdaMaxima63 !== null && <p>Maior queda desde um pico em 63 pregões: {formatar(papel.perdaMaxima63)}</p>}
                <small className="muted">{papel.baseAjustada ? "Série ajustada" : "Fechamentos sem ajuste verificado"} · brapi · {data.format(new Date(papel.horario))}</small>
              </> : <p className="muted">{estado.estado === "carregando" ? "Aguardando cotação" : "Cotação indisponível"}</p>}
            </article>
          );
        })}
      </div>
      <p className="muted">Variações históricas podem usar a série ajustada do provedor. As cotações podem ter atraso.</p>
    </details>
  );
}
