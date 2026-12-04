"use client";
// Financeiro (base): Contas e Dia a dia. Tudo passa pelas rotas /api/finance/* (sessão obrigatória, RLS); nada de chave no navegador.
import { MSG, loadFailed } from "@/lib/errors";
import { FinAssinaturas } from "./FinAssinaturas";
import { LerBoleto } from "./LerBoleto";
import { ImportarExtrato } from "./ImportarExtrato";
import { Fragment, useCallback, useEffect, useMemo, useState } from "react";
import { formatBRL, formatBRLRound } from "@/lib/finance/money";
import type { ItemComMes } from "@/lib/finance/month";
import type { PrevisaoRecebimento } from "@/lib/finance/previsao";
import type { ResumoMensal } from "@/lib/finance/summary";
import { totalFixos, type PropostaFixos } from "@/lib/finance/fixos";
import { ehAConfirmar, semMarca } from "@/lib/finance/a-confirmar";
import { casarRegra, rotuloRegra, sugestaoRegra, termoExibicao, type Regra } from "@/lib/finance/regras";
import { RegraSugestao } from "./RegraSugestao";
import type { LogEntrada } from "@/lib/finance/log";
import { CATEGORIAS, GRUPOS, MEIOS, MEIO_LABEL, MESES, type Config, type Gasto, type Meio } from "@/lib/finance/types";
import { ConfirmCard } from "./ConfirmCard";
import { Bars, Kpi, KpiRow, Meter, PainelHead, Ring, Spark } from "./charts";
import { falaFinancas } from "@/lib/painel-fala";
import { pctDe } from "@/lib/painel";
import { SalarioSimulador } from "./SalarioSimulador";
import { EmptyState, Field, ModuleScreen, Panel, PrimaryAction } from "./kit";
import { showUndo } from "@/lib/undo";
import { Icon, todayKey } from "./ui";

type Payload = { enabled: boolean; config: Config; configSalva: boolean; itens: ItemComMes[]; gastos: Gasto[]; resumo: ResumoMensal; previsao: PrevisaoRecebimento | null; fixos?: PropostaFixos; registro?: boolean };
type Tab = "contas" | "dia" | "tetos" | "salario";
type Filtro = "todas" | "aberto" | "pagas";

async function api(path: string, init?: RequestInit): Promise<{ ok: boolean; status: number; json: Record<string, unknown> }> {
  const r = await fetch(path, { ...init, headers: { "content-type": "application/json", ...init?.headers }, cache: "no-store" });
  if (r.status === 401) window.location.href = "/login";
  return { ok: r.ok, status: r.status, json: await r.json().catch(() => ({})) };
}
const br = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

/** `acao` vem dos atalhos do app instalado e do Compartilhar: "gasto" abre o lançamento, "compartilhado" lê o que chegou, "ler" abre o leitor. */
export type FinAcao = "gasto" | "compartilhado" | "ler";

export function FinanceiroPage({ acao, onAcao, anexos = false }: { acao?: FinAcao | null; onAcao?: () => void; anexos?: boolean } = {}) {
  const hoje = todayKey();
  const [ano, setAno] = useState(Number(hoje.slice(0, 4)));
  const [mes, setMes] = useState(Number(hoje.slice(5, 7)));
  const [tab, setTab] = useState<Tab>("contas");
  const [data, setData] = useState<Payload | null>(null);
  const [erro, setErro] = useState<string | null>(null);
  const [toast, setToast] = useState<{ text: string; err?: boolean } | null>(null);
  const [leitor, setLeitor] = useState<null | "colar" | "compartilhado" | "extrato">(null);
  // PDF que chegou pelo Compartilhar (o leitor de boleto passa para o de extrato).
  const [pdfCompartilhado, setPdfCompartilhado] = useState<Blob | null>(null);

  const load = useCallback(async () => {
    const r = await api(`/api/finance/resumo?ano=${ano}&mes=${mes}`);
    if (r.status === 404) return setErro("O Financeiro está desligado no momento.");
    if (!r.ok) return setErro(loadFailed("o mês"));
    setErro(null);
    setData(r.json as unknown as Payload);
  }, [ano, mes]);
  useEffect(() => { setData(null); void load(); }, [load]);
  // Gastos lançados pelo cartão de extrato da conversa: recarrega o mês aberto.
  useEffect(() => {
    const on = () => void load();
    window.addEventListener("gadu:financeiro-mudou", on);
    return () => window.removeEventListener("gadu:financeiro-mudou", on);
  }, [load]);

  const say = (text: string, err = false) => { setToast({ text, err }); window.setTimeout(() => setToast(null), 4000); };
  /** Executa uma gravação, avisa o resultado e recarrega. */
  async function run(p: Promise<{ ok: boolean; json: Record<string, unknown> }>, okText: string, undo?: () => Promise<{ ok: boolean; json: Record<string, unknown> }>): Promise<boolean> {
    const r = await p;
    if (!r.ok) { say(typeof r.json.message === "string" ? r.json.message : MSG.save, true); return false; }
    // Com como desfazer: o aviso único "Feito · Desfazer". Sem: o aviso simples desta tela.
    if (undo) showUndo(okText, async () => { const u = await undo(); await load(); return u; });
    else say(okText);
    await load();
    return true;
  }
  const go = (d: number) => { const n = mes + d; if (n < 1) { setAno(ano - 1); setMes(12); } else if (n > 12) { setAno(ano + 1); setMes(1); } else setMes(n); };
  const isAtual = ano === Number(hoje.slice(0, 4)) && mes === Number(hoje.slice(5, 7));

  function lancarGasto() {
    setTab("dia");
    window.setTimeout(() => { const el = document.getElementById("fin-valor"); el?.scrollIntoView({ block: "center" }); el?.focus(); }, 60);
  }
  // Atalho ou Compartilhar: age uma vez, quando o mês já carregou (o campo de valor só existe depois disso).
  useEffect(() => {
    if (!acao || !data) return;
    if (acao === "gasto") lancarGasto();
    else { setTab("contas"); setLeitor(acao === "compartilhado" ? "compartilhado" : "colar"); window.setTimeout(() => document.getElementById("ler-boleto")?.scrollIntoView({ block: "start" }), 60); }
    onAcao?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [acao, data]);
  return (
    <ModuleScreen title="Financeiro" text="Contas do mês e gastos do dia a dia. Pergunte ao GaDu ou lance por aqui."
      action={<PrimaryAction onClick={lancarGasto}>Lançar gasto</PrimaryAction>}>

        <nav className="fin-month" aria-label="Mês">
          <button className="icon-btn" onClick={() => go(-1)} aria-label="Mês anterior"><span aria-hidden="true" className="flip-x"><Icon name="chevron" /></span></button>
          <b aria-live="polite">{MESES[mes - 1]} de {ano}</b>
          <button className="icon-btn" onClick={() => go(1)} aria-label="Próximo mês"><Icon name="chevron" /></button>
        </nav>
        {!isAtual && <button className="link-btn" onClick={() => { setAno(Number(hoje.slice(0, 4))); setMes(Number(hoje.slice(5, 7))); }}>Voltar para o mês atual</button>}

        {toast && <p className={`fin-toast ${toast.err ? "err" : ""}`} role="status">{toast.text}</p>}
        {erro && <div className="notice" role="alert">{erro} <button className="link-btn" onClick={load}>Tentar de novo</button></div>}
        {!data && !erro && <p className="muted">Carregando…</p>}

        {data && (
          <>
            <Resumo r={data.resumo} previsao={data.previsao} parte="topo" />
            <div className="seg" role="tablist" aria-label="Seções do Financeiro">
              <button role="tab" id="tab-contas" aria-selected={tab === "contas"} aria-controls="pn-contas" onClick={() => setTab("contas")}>Contas</button>
              <button role="tab" id="tab-dia" aria-selected={tab === "dia"} aria-controls="pn-dia" onClick={() => setTab("dia")}>Dia a dia</button>
              <button role="tab" id="tab-tetos" aria-selected={tab === "tetos"} aria-controls="pn-tetos" onClick={() => setTab("tetos")}>Tetos e ano</button>
              <button role="tab" id="tab-salario" aria-selected={tab === "salario"} aria-controls="pn-salario" onClick={() => setTab("salario")}>Salário</button>
            </div>
            {tab === "contas"
              ? <div role="tabpanel" id="pn-contas" aria-labelledby="tab-contas" className="stack">
                {leitor === "extrato"
                  ? <ImportarExtrato inicial={pdfCompartilhado} onFechar={() => { setLeitor(null); setPdfCompartilhado(null); }} onFeito={(t) => { say(t); void load(); }} />
                  : leitor
                  ? <LerBoleto compartilhado={leitor === "compartilhado"} contas={data.itens.filter((i) => i.tipo === "despesa").map((i) => ({ id: i.id, nome: i.nome }))} onFechar={() => setLeitor(null)} onFeito={(t) => { setLeitor(null); say(t); void load(); }}
                      onPdf={anexos ? (f) => { setPdfCompartilhado(f); setLeitor("extrato"); } : undefined} />
                  : <div className="form-actions">
                      <button className="btn" onClick={() => setLeitor("colar")}>Ler boleto ou Pix</button>
                      {anexos && <button className="btn" onClick={() => setLeitor("extrato")}><Icon name="clip" size={18} />Importar extrato</button>}
                    </div>}
                {data.fixos && data.fixos.itens.length > 0 && <LancarFixos fixos={data.fixos} run={run} />}<Contas data={data} ano={ano} mes={mes} run={run} /><FinAssinaturas versao={data} />{data.registro && <Registro versao={data} />}<ConfigPanel data={data} run={run} /></div>
              : tab === "dia"
                ? <div role="tabpanel" id="pn-dia" aria-labelledby="tab-dia" className="stack"><DiaADia data={data} ano={ano} mes={mes} isAtual={isAtual} run={run} /></div>
                : tab === "tetos"
                  ? <div role="tabpanel" id="pn-tetos" aria-labelledby="tab-tetos" className="stack"><TetosAno ano={ano} mes={mes} versao={data} run={run} /></div>
                  : <div role="tabpanel" id="pn-salario" aria-labelledby="tab-salario"><SalarioSimulador config={data.config} itens={data.itens} ano={ano} mes={mes} run={run} /></div>}
            {/* UX-8: o resto dos números fica recolhido no fim, para as abas ficarem logo abaixo do saldo. */}
            <details className="fin-mais">
              <summary>Mais números do mês</summary>
              <div className="stack">
                <Resumo r={data.resumo} previsao={data.previsao} parte="resto" />
                <FinPainel ano={ano} mes={mes} versao={data} resumo={data.resumo} onTetos={() => setTab("tetos")} />
              </div>
            </details>
          </>
        )}
    </ModuleScreen>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
function Resumo({ r, previsao, parte }: { r: ResumoMensal; previsao: PrevisaoRecebimento | null; parte: "topo" | "resto" }) {
  const vazio = r.receitas === 0 && r.despesas === 0;
  const maxCat = Math.max(0, ...r.diaADia.porCategoria.map((c) => c.total));
  if (parte === "topo") return (
    <>
      <Panel title="Saldo do mês" icon="coin">
        {vazio ? <EmptyState icon="coin" title="Nada lançado neste mês" text="Cadastre suas contas e receitas na aba Contas e lance os gastos em Dia a dia. Os números aparecem aqui." phrase="Gastei 45 no mercado no pix" /> : (
          <>
            <span className={`fin-big fin-num ${r.sobra < 0 ? "bad" : "ok"}`} aria-label={`Sobra do mês: ${formatBRL(r.sobra)}`}>{formatBRLRound(r.sobra)}</span>
            <span className="muted">Sobra prevista: receitas {formatBRL(r.receitas)} − despesas {formatBRL(r.despesas)}</span>
            <div className="fin-bar" role="img" aria-label={`${r.pctPago}% das despesas já pagas`}><i style={{ width: `${Math.min(100, r.pctPago)}%` }} /></div>
            <span className="muted small">{r.pctPago}% pago · {formatBRL(r.pagoTotal)} pagos, {formatBRL(r.aPagar)} a pagar{r.recebido > 0 || r.receitas > 0 ? ` · recebido ${formatBRL(r.recebido)} de ${formatBRL(r.receitas)}` : ""}</span>
          </>
        )}
      </Panel>
      {r.avisos.map((a) => <p key={a} className="fin-warn" role="note"><Icon name="lock" size={16} />{a}</p>)}
    </>
  );
  return (
    <>
      {!vazio && (
        <div className="kpis" aria-label="Resumo do mês">
          <div className="kpi"><span className="n fin-num">{formatBRLRound(r.receitas)}</span><span className="l">Receitas</span></div>
          <div className="kpi"><span className="n fin-num">{formatBRLRound(r.contas.total)}</span><span className="l">Contas ({r.contas.qtdPagas}/{r.contas.qtd} pagas)</span></div>
          <div className="kpi"><span className="n fin-num">{formatBRLRound(r.diaADia.total)}</span><span className="l">Dia a dia ({r.diaADia.qtd})</span></div>
          <div className="kpi"><span className="n fin-num">{formatBRLRound(r.aPagar)}</span><span className="l">A pagar</span></div>
        </div>
      )}
      {previsao?.proximo && (
        <Panel title="Até o próximo recebimento" icon="calendar">
          <p>{previsao.proximo.rotulo}: <b className="fin-num">{formatBRL(previsao.proximo.valor)}</b> em {br(previsao.proximo.data)} ({previsao.proximo.dias === 1 ? "amanhã" : `em ${previsao.proximo.dias} dias`}){previsao.proximo.estimado ? " · estimado" : ""}.</p>
          <p>Até lá vencem <b className="fin-num">{formatBRL(previsao.contasAteLa.total)}</b> em {previsao.contasAteLa.qtd} conta{previsao.contasAteLa.qtd === 1 ? "" : "s"}.</p>
          {previsao.contasAteLa.itens.length > 0 && <ul className="plist">{previsao.contasAteLa.itens.map((i, k) => <li key={k}><span>{br(i.data)} · {i.nome} · {formatBRL(i.valor)}</span></li>)}</ul>}
          {previsao.vencidasEmAberto.qtd > 0 && <p className="muted small">{previsao.vencidasEmAberto.qtd} conta{previsao.vencidasEmAberto.qtd === 1 ? "" : "s"} com vencimento passado e em aberto ({formatBRL(previsao.vencidasEmAberto.total)}). Se já pagou, marque como paga.</p>}
          {previsao.semDia > 0 && <p className="muted small">{previsao.semDia} item{previsao.semDia === 1 ? "" : "s"} sem dia de vencimento ficaram de fora desta conta.</p>}
        </Panel>
      )}
      {r.diaADia.porCategoria.length > 0 && (
        <Panel title="Dia a dia por categoria" icon="spark">
          <div className="rows">
            {r.diaADia.porCategoria.map((c) => (
              <div className="fin-cat" key={c.categoria}>
                <div className="grow"><span>{c.categoria} <span className="muted small">· {c.qtd}</span></span><div className="fin-bar cat" aria-hidden="true"><i style={{ width: `${maxCat ? Math.round((c.total / maxCat) * 100) : 0}%` }} /></div></div>
                <span className="fin-num">{formatBRL(c.total)}</span>
              </div>
            ))}
          </div>
          {r.credito.qtd > 0 && <p className="muted small">{r.credito.naFatura ? `Os ${r.credito.qtd} gastos no crédito (${formatBRL(r.credito.total)}) já estão na fatura do cartão e não entram aqui.` : `Inclui ${r.credito.qtd} gasto${r.credito.qtd === 1 ? "" : "s"} no crédito.`}</p>}
        </Panel>
      )}
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
type Run = (p: Promise<{ ok: boolean; json: Record<string, unknown> }>, okText: string, undo?: () => Promise<{ ok: boolean; json: Record<string, unknown> }>) => Promise<boolean>;

function Contas({ data, ano, mes, run }: { data: Payload; ano: number; mes: number; run: Run }) {
  const [filtro, setFiltro] = useState<Filtro>("todas");
  const [novo, setNovo] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);
  const noMes = data.itens.filter((i) => i.mes);
  const fora = data.itens.filter((i) => !i.mes && !i.cartao_id);
  const visiveis = noMes.filter((i) => filtro === "todas" || (filtro === "pagas" ? i.mes!.pago : !i.mes!.pago));
  const filhos = (id: string) => noMes.filter((i) => i.cartao_id === id);
  const raiz = visiveis.filter((i) => !i.cartao_id || !noMes.some((c) => c.id === i.cartao_id));
  const grupos = useMemo(() => {
    const m = new Map<string, ItemComMes[]>();
    for (const i of raiz) { const k = `${i.tipo === "receita" ? "Receitas · " : ""}${i.grupo}`; m.set(k, [...(m.get(k) ?? []), i]); }
    return [...m.entries()];
  }, [raiz]);

  const marcar = (id: string, pago: boolean) => api(`/api/finance/itens/${id}/mes`, { method: "PUT", body: JSON.stringify({ ano, mes, pago }) });
  const togglePago = (i: ItemComMes) => run(marcar(i.id, !i.mes!.pago), i.mes!.pago ? "Marcada em aberto." : i.tipo === "receita" ? "Receita marcada como recebida." : "Conta marcada como paga.", () => marcar(i.id, Boolean(i.mes!.pago)));

  // Função (não componente): o formulário aberto não pode ser remontado a cada aviso na tela.
  const renderRow = (i: ItemComMes, sub?: boolean): React.ReactNode => (
    <Fragment key={i.id}>
      <div className={`fin-row ${sub ? "sub" : ""} ${i.mes?.pago ? "paid" : ""}`}>
        <button className={`tl-tick ${i.mes?.pago ? "on" : ""}`} aria-pressed={Boolean(i.mes?.pago)} aria-label={`${i.mes?.pago ? "Marcar em aberto" : i.tipo === "receita" ? "Marcar como recebida" : "Marcar como paga"}: ${i.nome}`} onClick={() => togglePago(i)}>
          <span>{i.mes?.pago && <Icon name="check" size={14} />}</span>
        </button>
        <div className="grow">
          <span className="t">{i.nome}</span>
          <span className="s">{i.dia ? `dia ${i.dia}${i.dia_estimado ? " (estimado)" : ""}` : "sem dia"}{i.cartao_id ? " · dentro do cartão" : ""}{i.mes?.via_reserva ? " · via reserva" : ""}{i.mes?.nota ? ` · ${i.mes.nota}` : ""}</span>
        </div>
        <button className="fin-val fin-num" onClick={() => setEditando(editando === i.id ? null : i.id)} aria-expanded={editando === i.id} aria-label={`Editar ${i.nome}, ${formatBRL(i.mes!.valor)}`}>{formatBRL(i.mes!.valor)}</button>
      </div>
      {editando === i.id && <ItemEditor item={i} itens={data.itens} ano={ano} mes={mes} run={run} onClose={() => setEditando(null)} />}
      {!sub && filhos(i.id).filter((c) => filtro === "todas" || (filtro === "pagas" ? c.mes!.pago : !c.mes!.pago)).map((c) => renderRow(c, true))}
    </Fragment>
  );

  return (
    <Panel title="Contas e receitas" icon="check" action={<button className="btn btn-sm btn-pri" onClick={() => setNovo(!novo)} aria-expanded={novo}><Icon name="plus" size={16} />Adicionar</button>}>
      {novo && <ItemForm itens={data.itens} ano={ano} mes={mes} run={run} onClose={() => setNovo(false)} />}
      <div className="fin-filters" role="group" aria-label="Filtro">
        {([["todas", "Todas"], ["aberto", "Em aberto"], ["pagas", "Pagas"]] as [Filtro, string][]).map(([k, l]) => <button key={k} className="chip" aria-pressed={filtro === k} onClick={() => setFiltro(k)}>{l}</button>)}
      </div>
      {noMes.length === 0 && fora.length === 0 && !novo && (
        <EmptyState icon="check" title="Nenhuma conta neste mês" text="Cadastre aluguel, escola, assinaturas, salário… Cada item guarda o valor de cada mês e se já foi pago." action={<button className="btn btn-sm btn-pri" onClick={() => setNovo(true)}>Adicionar a primeira</button>} />
      )}
      {noMes.length > 0 && visiveis.length === 0 && <p className="muted">Nada {filtro === "pagas" ? "pago" : "em aberto"} neste mês.</p>}
      {grupos.map(([g, lista]) => (
        <div key={g}><h3 className="fin-grp">{g}</h3><div className="rows">{lista.map((i) => renderRow(i))}</div></div>
      ))}
      {fora.length > 0 && (
        <div>
          <h3 className="fin-grp">Sem valor neste mês</h3>
          <div className="rows">
            {fora.map((i) => (
              <div key={i.id}>
                <div className="fin-row">
                  <div className="grow"><span className="t">{i.nome}</span><span className="s">{i.tipo === "receita" ? "Receita" : "Conta"} · {i.grupo}</span></div>
                  <button className="btn btn-sm" onClick={() => setEditando(editando === i.id ? null : i.id)} aria-expanded={editando === i.id}>Definir valor</button>
                </div>
                {editando === i.id && <ItemEditor item={i} itens={data.itens} ano={ano} mes={mes} run={run} onClose={() => setEditando(null)} />}
              </div>
            ))}
          </div>
        </div>
      )}
    </Panel>
  );
}

function ItemForm({ itens, ano, mes, run, onClose }: { itens: ItemComMes[]; ano: number; mes: number; run: Run; onClose: () => void }) {
  const [tipo, setTipo] = useState<"despesa" | "receita">("despesa");
  const [nome, setNome] = useState("");
  const [grupo, setGrupo] = useState("");
  const [valor, setValor] = useState("");
  const [dia, setDia] = useState("");
  const [proximos, setProximos] = useState(true);
  const [cartao, setCartao] = useState("");
  const [busy, setBusy] = useState(false);
  const cartoes = itens.filter((i) => i.tipo === "despesa");
  async function save(e: React.FormEvent) {
    e.preventDefault();
    if (!nome.trim() || !valor.trim()) return;
    setBusy(true);
    const body = { tipo, nome, grupo: grupo.trim() || (tipo === "receita" ? "Receitas" : "Geral"), ...(dia ? { dia: Number(dia) } : {}), ...(tipo === "despesa" && cartao ? { cartao_id: cartao } : {}), inicial: { ano, mes, valor: valor.trim(), escopo: proximos ? "proximos" : "mes" } };
    const ok = await run(api("/api/finance/itens", { method: "POST", body: JSON.stringify(body) }), tipo === "receita" ? "Receita adicionada." : "Conta adicionada.");
    setBusy(false);
    if (ok) onClose();
  }
  return (
    <form className="fin-edit" onSubmit={save} aria-label="Nova conta ou receita">
      <div className="seg" role="group" aria-label="Tipo">
        <button type="button" aria-selected={tipo === "despesa"} onClick={() => setTipo("despesa")}>Conta (sai)</button>
        <button type="button" aria-selected={tipo === "receita"} onClick={() => setTipo("receita")}>Receita (entra)</button>
      </div>
      <Field label="Nome"><input className="field" value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} required placeholder={tipo === "receita" ? "Ex.: Salário" : "Ex.: Aluguel"} /></Field>
      <div className="two">
        <Field label="Valor do mês (R$)"><input id="fin-valor" className="field" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} required placeholder="0,00" /></Field>
        <label className="fld"><span>Dia <em className="opt">(opcional)</em></span><input className="field" inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="1 a 31" /></label>
      </div>
      <label className="fld"><span>Grupo <em className="opt">(opcional)</em></span><input className="field" list="fin-grupos" value={grupo} maxLength={40} onChange={(e) => setGrupo(e.target.value)} placeholder={tipo === "receita" ? "Receitas" : "Ex.: Moradia"} /></label>
      <datalist id="fin-grupos">{GRUPOS.map((g) => <option key={g} value={g} />)}</datalist>
      {tipo === "despesa" && cartoes.length > 0 && (
        <label className="fld"><span>Dentro da fatura de <em className="opt">(não soma de novo)</em></span>
          <select className="field" value={cartao} onChange={(e) => setCartao(e.target.value)}><option value="">Nenhum</option>{cartoes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select>
        </label>
      )}
      <label className="fin-chk"><input type="checkbox" checked={proximos} onChange={(e) => setProximos(e.target.checked)} />Repetir este valor até dezembro</label>
      <div className="form-actions"><button className="btn btn-pri" disabled={busy} type="submit">{busy ? "Salvando…" : "Salvar"}</button><button className="btn" type="button" onClick={onClose}>Cancelar</button></div>
    </form>
  );
}

function ItemEditor({ item, itens, ano, mes, run, onClose }: { item: ItemComMes; itens: ItemComMes[]; ano: number; mes: number; run: Run; onClose: () => void }) {
  const [valor, setValor] = useState(item.mes ? String(item.mes.valor).replace(".", ",") : "");
  const [proximos, setProximos] = useState(false);
  const [nome, setNome] = useState(item.nome);
  const [grupo, setGrupo] = useState(item.grupo);
  const [dia, setDia] = useState(item.dia ? String(item.dia) : "");
  const [estimado, setEstimado] = useState(item.dia_estimado);
  const [cartao, setCartao] = useState(item.cartao_id ?? "");
  const [reserva, setReserva] = useState(Boolean(item.mes?.via_reserva));
  const [confirma, setConfirma] = useState(false);
  const cartoes = itens.filter((i) => i.tipo === "despesa" && i.id !== item.id);
  async function save(e: React.FormEvent) {
    e.preventDefault();
    const cad = await run(api(`/api/finance/itens/${item.id}`, { method: "PATCH", body: JSON.stringify({ nome, grupo, dia: dia ? Number(dia) : null, dia_estimado: estimado, ...(item.tipo === "despesa" ? { cartao_id: cartao || null } : {}) }) }), "Item atualizado.");
    if (!cad) return;
    if (valor.trim()) {
      const ok = await run(api(`/api/finance/itens/${item.id}/mes`, { method: "PUT", body: JSON.stringify({ ano, mes, valor: valor.trim(), escopo: proximos ? "proximos" : "mes", ...(item.mes ? { via_reserva: reserva } : {}) }) }), proximos ? "Valor salvo para este mês e os próximos." : "Valor deste mês salvo.");
      if (!ok) return;
    }
    onClose();
  }
  return (
    <form className="fin-edit" onSubmit={save} aria-label={`Editar ${item.nome}`}>
      <div className="two">
        <label className="fld"><span>Valor de {MESES[mes - 1]} (R$)</span><input id="fin-valor" className="field" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" /></label>
        <Field label="Dia"><input className="field" inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value.replace(/\D/g, "").slice(0, 2))} placeholder="1 a 31" /></Field>
      </div>
      <label className="fin-chk"><input type="checkbox" checked={proximos} onChange={(e) => setProximos(e.target.checked)} />Valer também para os próximos meses (até dezembro)</label>
      <label className="fin-chk"><input type="checkbox" checked={estimado} onChange={(e) => setEstimado(e.target.checked)} />Dia estimado</label>
      {item.tipo === "despesa" && item.mes && <label className="fin-chk"><input type="checkbox" checked={reserva} onChange={(e) => setReserva(e.target.checked)} />Paga com a reserva neste mês</label>}
      <Field label="Nome"><input className="field" value={nome} maxLength={80} onChange={(e) => setNome(e.target.value)} required /></Field>
      <Field label="Grupo"><input className="field" list="fin-grupos" value={grupo} maxLength={40} onChange={(e) => setGrupo(e.target.value)} required /></Field>
      {item.tipo === "despesa" && (
        <label className="fld"><span>Dentro da fatura de</span>
          <select className="field" value={cartao} onChange={(e) => setCartao(e.target.value)}><option value="">Nenhum</option>{cartoes.map((c) => <option key={c.id} value={c.id}>{c.nome}</option>)}</select>
        </label>
      )}
      <div className="form-actions">
        <button className="btn btn-pri" type="submit">Salvar</button>
        <button className="btn" type="button" onClick={onClose}>Cancelar</button>
        {item.mes && <button className="btn" type="button" onClick={async () => { if (await run(api(`/api/finance/itens/${item.id}/mes`, { method: "PUT", body: JSON.stringify({ ano, mes, valor: 0 }) }), "Item tirado deste mês.")) onClose(); }}>Não tem neste mês</button>}
        {!confirma && <button className="btn btn-bad" type="button" onClick={() => setConfirma(true)}>Apagar</button>}
      </div>
      {confirma && <ConfirmCard danger icon="coin" title="Apagar esta conta ou receita?" detail="Some de todos os meses." confirmLabel="Apagar" onConfirm={async () => { if (await run(api(`/api/finance/itens/${item.id}`, { method: "DELETE" }), "Item apagado, com todos os meses.")) onClose(); }} onCancel={() => setConfirma(false)} />}
    </form>
  );
}

function ConfigPanel({ data, run }: { data: Payload; run: Run }) {
  const c = data.config;
  const [adi, setAdi] = useState(String(c.adiantamento_pct));
  const [diaAdi, setDiaAdi] = useState(String(c.dia_adiantamento));
  const [diaRest, setDiaRest] = useState(String(c.dia_restante));
  const [receita, setReceita] = useState(c.receita_principal_id ?? "");
  const [cartao, setCartao] = useState(c.cartao_principal_id ?? "");
  const receitas = data.itens.filter((i) => i.tipo === "receita");
  const despesas = data.itens.filter((i) => i.tipo === "despesa");
  return (
    <details className="panel">
      <summary className="panel-head"><h2><Icon name="gear" size={18} />Configurar recebimentos e cartão</h2></summary>
      <form className="form-grid" onSubmit={(e) => { e.preventDefault(); void run(api("/api/finance/config", { method: "PUT", body: JSON.stringify({ adiantamento_pct: Number(adi.replace(",", ".")), dia_adiantamento: Number(diaAdi), dia_restante: Number(diaRest), receita_principal_id: receita || null, cartao_principal_id: cartao || null }) }), "Configuração salva."); }}>
        <label className="fld"><span>Receita principal (salário)</span>
          <select className="field" value={receita} onChange={(e) => setReceita(e.target.value)}><option value="">Nenhuma</option>{receitas.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}</select>
        </label>
        <div className="grid-3">
          <Field label="% no adiantamento"><input className="field" inputMode="decimal" value={adi} onChange={(e) => setAdi(e.target.value)} /></Field>
          <Field label="Dia do adiantamento"><input className="field" inputMode="numeric" value={diaAdi} onChange={(e) => setDiaAdi(e.target.value.replace(/\D/g, "").slice(0, 2))} /></Field>
          <Field label="Dia do restante"><input className="field" inputMode="numeric" value={diaRest} onChange={(e) => setDiaRest(e.target.value.replace(/\D/g, "").slice(0, 2))} /></Field>
        </div>
        <label className="fld"><span>Cartão principal (fatura)</span>
          <select className="field" value={cartao} onChange={(e) => setCartao(e.target.value)}><option value="">Nenhum</option>{despesas.map((i) => <option key={i.id} value={i.id}>{i.nome}</option>)}</select>
        </label>
        <p className="muted small">Com 0% de adiantamento, a receita entra inteira no dia dela. Gastos no crédito não somam de novo quando o cartão principal tem fatura no mês.</p>
        <div className="form-actions"><button className="btn btn-pri" type="submit">Salvar</button></div>
      </form>
    </details>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
/** Contas fixas sem valor neste mês, com o último valor de cada uma (fase Conversa). Lança todas ou uma por uma, com Desfazer. */
function LancarFixos({ fixos, run }: { fixos: PropostaFixos; run: Run }) {
  const [busy, setBusy] = useState(false);
  const { ano, mes } = fixos.alvo;
  const gravar = (itemId: string, valor: number) => api(`/api/finance/itens/${itemId}/mes`, { method: "PUT", body: JSON.stringify({ ano, mes, valor, escopo: "mes", origem: "tela" }) });
  const tirar = (itemId: string) => api(`/api/finance/itens/${itemId}/mes`, { method: "PUT", body: JSON.stringify({ ano, mes, valor: 0, origem: "tela" }) });
  async function seq(ids: string[], f: (id: string) => Promise<{ ok: boolean; json: Record<string, unknown> }>) {
    let ultimo = { ok: true, json: {} as Record<string, unknown> };
    for (const id of ids) { ultimo = await f(id); if (!ultimo.ok) break; }
    return ultimo;
  }
  async function todas() {
    setBusy(true);
    const ids = fixos.itens.map((i) => i.itemId);
    const valor = new Map(fixos.itens.map((i) => [i.itemId, i.valor]));
    await run(seq(ids, (id) => gravar(id, valor.get(id)!)), `${ids.length} contas lançadas.`, () => seq(ids, tirar));
    setBusy(false);
  }
  return (
    <Panel title="Lançar contas fixas" icon="plus" action={fixos.itens.length > 1 ? <button className="btn btn-sm btn-pri" disabled={busy} onClick={todas}>{busy ? "Lançando…" : "Lançar todas"}</button> : undefined}>
      <p className="muted small">Sem valor em {MESES[mes - 1]}: {fixos.itens.length === 1 ? "1 conta" : `${fixos.itens.length} contas`}, {formatBRL(totalFixos(fixos.itens))} pelo último valor. Também dá para falar: “lança os fixos do mês”.</p>
      <div className="rows">
        {fixos.itens.map((i) => (
          <div key={i.itemId} className="fin-row">
            <div className="grow"><span className="t">{i.nome}</span><span className="s">{i.grupo} · valor de {String(i.de.mes).padStart(2, "0")}/{i.de.ano}</span></div>
            <span className="fin-num">{formatBRL(i.valor)}</span>
            <button className="btn btn-sm" disabled={busy} onClick={() => run(gravar(i.itemId, i.valor), "Conta lançada.", () => tirar(i.itemId))} aria-label={`Lançar ${i.nome}, ${formatBRL(i.valor)}`}>Lançar</button>
          </div>
        ))}
      </div>
    </Panel>
  );
}

/** Registro das últimas mudanças nas contas (FINANCE_LOG_ENABLED). Some quando não há nada. */
function Registro({ versao }: { versao: unknown }) {
  const [log, setLog] = useState<LogEntrada[] | null>(null);
  useEffect(() => { void api("/api/finance/log").then((r) => setLog(r.ok && Array.isArray(r.json.log) ? (r.json.log as LogEntrada[]) : [])); }, [versao]);
  if (!log?.length) return null;
  const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
  return (
    <Panel title="Registro" icon="book">
      <ul className="plist">{log.slice(0, 10).map((e) => <li key={e.id}><span>{quando(e.created_at)} · {e.frase}{e.origem === "conversa" ? " · pela conversa" : ""}</span></li>)}</ul>
    </Panel>
  );
}

function DiaADia({ data, ano, mes, isAtual, run }: { data: Payload; ano: number; mes: number; isAtual: boolean; run: Run }) {
  const [valor, setValor] = useState("");
  const [cat, setCat] = useState<string>("Mercado");
  const [meio, setMeio] = useState<Meio>("debito");
  const [dia, setDia] = useState(isAtual ? String(Number(todayKey().slice(8, 10))) : "1");
  const [desc, setDesc] = useState("");
  const [busy, setBusy] = useState(false);
  const [editando, setEditando] = useState<string | null>(null);
  useEffect(() => { setDia(isAtual ? String(Number(todayKey().slice(8, 10))) : "1"); }, [isAtual, ano, mes]);
  // Regras de classificação (FINANCE_REGRAS_ENABLED): a descrição que casa com uma regra escolhe a categoria, a não ser que a
  // pessoa toque em outra; depois de confirmar ou corrigir, o GaDu oferece "Sempre classificar…?".
  const [regras, setRegras] = useState<{ ativo: boolean; max: number; lista: Regra[] }>({ ativo: false, max: 100, lista: [] });
  const [catManual, setCatManual] = useState(false);
  const [oferta, setOferta] = useState<Regra | null>(null);
  const carregarRegras = useCallback(async () => {
    const r = await api("/api/finance/regras");
    if (r.ok) setRegras({ ativo: r.json.ativo === true, max: Number(r.json.max) || 100, lista: Array.isArray(r.json.regras) ? (r.json.regras as Regra[]) : [] });
  }, []);
  useEffect(() => { void carregarRegras(); }, [carregarRegras]);
  const regraDoForm = regras.ativo ? casarRegra(regras.lista, desc) : null;
  function mudarDesc(v: string) {
    setDesc(v);
    const r = regras.ativo ? casarRegra(regras.lista, v) : null;
    if (r && !catManual) setCat(r.categoria);
  }
  const oferecer = (descricao: string, categoria: string) => setOferta(regras.ativo ? sugestaoRegra(regras.lista, descricao, categoria) : null);

  async function lancar(e: React.FormEvent) {
    e.preventDefault();
    if (!valor.trim()) return;
    setBusy(true);
    const ok = await run(api("/api/finance/gastos", { method: "POST", body: JSON.stringify({ ano, mes, dia: Number(dia || 1), valor: valor.trim(), categoria: cat, descricao: desc, meio, origem: "manual" }) }), "Gasto lançado.");
    setBusy(false);
    if (ok) { setValor(""); setDesc(""); setCatManual(false); }
  }
  // "A confirmar": confirmar mantém a categoria e tira a marca; para trocar a categoria, edite o gasto (ou diga na conversa).
  const confirmar = (g: Gasto) => {
    const patchGasto = (body: Record<string, unknown>) => api(`/api/finance/gastos/${g.id}`, { method: "PATCH", body: JSON.stringify(body) });
    return run(patchGasto({ descricao: semMarca(g.descricao) }), "Gasto confirmado.", () => patchGasto({ descricao: g.descricao })).then((ok) => { if (ok) oferecer(g.descricao, g.categoria); return ok; });
  };
  const pendentes = data.gastos.filter((g) => ehAConfirmar(g.descricao)).length;
  const porDia = useMemo(() => {
    const m = new Map<number, Gasto[]>();
    for (const g of data.gastos) m.set(g.dia, [...(m.get(g.dia) ?? []), g]);
    return [...m.entries()].sort((a, b) => b[0] - a[0]);
  }, [data.gastos]);

  return (
    <>
      <Panel title="Lançar gasto" icon="plus">
        <form className="fin-edit" onSubmit={lancar} aria-label="Lançar gasto">
          <div className="two">
            <Field label="Valor (R$)"><input id="fin-valor" className="field" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" required /></Field>
            <Field label="Dia"><input className="field" inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value.replace(/\D/g, "").slice(0, 2))} required /></Field>
          </div>
          <div className="chips" role="group" aria-label="Categoria">{CATEGORIAS.map((c) => <button type="button" key={c} className="chip" aria-pressed={cat === c} onClick={() => { setCat(c); setCatManual(true); }}>{c}</button>)}</div>
          <div className="seg" role="group" aria-label="Meio de pagamento">{MEIOS.map((m) => <button type="button" key={m} aria-selected={meio === m} onClick={() => setMeio(m)}>{MEIO_LABEL[m]}</button>)}</div>
          <label className="fld"><span>Descrição <em className="opt">(opcional)</em></span><input className="field" value={desc} maxLength={200} onChange={(e) => mudarDesc(e.target.value)} placeholder="Ex.: mercado do bairro" /></label>
          {regraDoForm && cat === regraDoForm.categoria && <p className="regra-nota" role="status">Categoria pela regra “{rotuloRegra(regraDoForm)}”.</p>}
          <div className="form-actions"><button className="btn btn-pri" type="submit" disabled={busy}>{busy ? "Lançando…" : "Lançar"}</button></div>
        </form>
        <p className="muted small">Também dá para falar: “gastei 45 no mercado no pix”. O GaDu prepara o lançamento e você confirma.</p>
      </Panel>
      <Panel title="Gastos do mês" icon="coin">
        {oferta && <RegraSugestao key={`${oferta.termo}|${oferta.categoria}`} regra={oferta} onSalva={() => void carregarRegras()} onFechar={() => setOferta(null)} />}
        {pendentes > 0 && <p className="fin-warn" role="note"><Icon name="bell" size={16} />{pendentes === 1 ? "1 gasto a confirmar" : `${pendentes} gastos a confirmar`}: confira a categoria e toque em Confirmar.</p>}
        {data.gastos.length === 0 ? (
          <EmptyState icon="coin" title="Nenhum gasto neste mês" text="Lance acima ou fale com o GaDu." phrase="Gastei 45 no mercado no pix" />
        ) : porDia.map(([d, lista]) => (
          <div key={d}>
            <h3 className="fin-grp">Dia {String(d).padStart(2, "0")}/{String(mes).padStart(2, "0")}</h3>
            <div className="rows">
              {lista.map((g) => (
                <div key={g.id}>
                  <div className="fin-row">
                    <div className="grow"><span className="t">{semMarca(g.descricao) || g.categoria}{ehAConfirmar(g.descricao) && <em className="fin-pend"> · a confirmar</em>}</span><span className="s">{g.categoria} · {MEIO_LABEL[g.meio]}{g.meio === "credito" && data.resumo.credito.naFatura ? " · já na fatura" : ""}{g.origem !== "manual" ? ` · ${g.origem}` : ""}</span></div>
                    {ehAConfirmar(g.descricao) && <button className="btn btn-sm" onClick={() => confirmar(g)} aria-label={`Confirmar gasto de ${formatBRL(g.valor)} em ${g.categoria}`}>Confirmar</button>}
                    <button className="fin-val fin-num" aria-expanded={editando === g.id} aria-label={`Editar gasto de ${formatBRL(g.valor)}, ${g.categoria}`} onClick={() => setEditando(editando === g.id ? null : g.id)}>{formatBRL(g.valor)}</button>
                  </div>
                  {editando === g.id && <GastoEditor g={g} run={run} onClose={() => setEditando(null)} onSalvo={(categoria, descricao) => { if (categoria !== g.categoria) oferecer(descricao, categoria); }} />}
                </div>
              ))}
            </div>
          </div>
        ))}
      </Panel>
      {regras.ativo && <RegrasPanel regras={regras.lista} max={regras.max} run={run} recarregar={carregarRegras} />}
    </>
  );
}

/** Regras de classificação: lista com Remover (com Desfazer) e um formulário curto para criar. Também dá para falar. */
function RegrasPanel({ regras, max, run, recarregar }: { regras: Regra[]; max: number; run: Run; recarregar: () => Promise<void> }) {
  const [termo, setTermo] = useState("");
  const [cat, setCat] = useState<string>("Transporte");
  const [busy, setBusy] = useState(false);
  const put = (t: string, c: string) => api("/api/finance/regras", { method: "PUT", body: JSON.stringify({ termo: t, categoria: c }) });
  const del = (t: string) => api(`/api/finance/regras?termo=${encodeURIComponent(t)}`, { method: "DELETE" });
  const comRecarga = <T,>(p: Promise<T>) => p.then(async (x) => { await recarregar(); return x; });
  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!termo.trim() || !cat.trim()) return;
    setBusy(true);
    const r = await put(termo, cat);
    const anterior = typeof r.json.anterior === "string" ? r.json.anterior : null;
    const t = (r.json.regra as Regra | undefined)?.termo ?? termo;
    const ok = await run(Promise.resolve(r), "Regra salva.", () => comRecarga(anterior ? put(t, anterior) : del(t)));
    setBusy(false);
    if (ok) { setTermo(""); await recarregar(); }
  }
  const remover = async (r: Regra) => { if (await run(del(r.termo), "Regra removida.", () => comRecarga(put(r.termo, r.categoria)))) await recarregar(); };
  return (
    <Panel title="Regras de classificação" icon="spark">
      <p className="muted small">Quando a descrição do gasto tem o termo, o GaDu usa a categoria sozinho. Vale o termo mais longo.</p>
      {regras.length === 0
        ? <EmptyState icon="spark" title="Nenhuma regra ainda" text="Crie aqui ou fale com o GaDu." phrase="Uber é sempre transporte" />
        : <div className="rows">{regras.map((r) => (
          <div className="fin-row" key={r.termo}>
            <div className="grow"><span className="t">{termoExibicao(r.termo)}</span><span className="s">{r.categoria}</span></div>
            <button className="btn btn-sm" onClick={() => void remover(r)} aria-label={`Remover a regra ${rotuloRegra(r)}`}>Remover</button>
          </div>
        ))}</div>}
      {regras.length < max
        ? <form className="fin-edit" onSubmit={salvar} aria-label="Nova regra">
          <div className="two">
            <Field label="Termo"><input className="field" value={termo} maxLength={40} onChange={(e) => setTermo(e.target.value)} placeholder="Ex.: uber" required /></Field>
            <Field label="Categoria"><input className="field" list="fin-cats-regra" value={cat} maxLength={40} onChange={(e) => setCat(e.target.value)} required /></Field>
          </div>
          <datalist id="fin-cats-regra">{CATEGORIAS.map((c) => <option key={c} value={c} />)}</datalist>
          <div className="form-actions"><button className="btn btn-pri" type="submit" disabled={busy || !termo.trim()}>{busy ? "Salvando…" : "Salvar regra"}</button></div>
        </form>
        : <p className="muted small">Você chegou ao limite de {max} regras. Remova uma para criar outra.</p>}
    </Panel>
  );
}

function GastoEditor({ g, run, onClose, onSalvo }: { g: Gasto; run: Run; onClose: () => void; onSalvo?: (categoria: string, descricao: string) => void }) {
  const [valor, setValor] = useState(String(g.valor).replace(".", ","));
  const [dia, setDia] = useState(String(g.dia));
  const [cat, setCat] = useState(g.categoria);
  const [meio, setMeio] = useState<Meio>(g.meio);
  const [desc, setDesc] = useState(g.descricao);
  const [confirma, setConfirma] = useState(false);
  return (
    <form className="fin-edit" aria-label="Editar gasto" onSubmit={async (e) => { e.preventDefault(); if (await run(api(`/api/finance/gastos/${g.id}`, { method: "PATCH", body: JSON.stringify({ valor: valor.trim(), dia: Number(dia), categoria: cat, meio, descricao: desc }) }), "Gasto atualizado.")) { onClose(); onSalvo?.(cat.trim(), desc); } }}>
      <div className="two">
        <Field label="Valor (R$)"><input id="fin-valor" className="field" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} required /></Field>
        <Field label="Dia"><input className="field" inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value.replace(/\D/g, "").slice(0, 2))} required /></Field>
      </div>
      <Field label="Categoria"><input className="field" list="fin-cats" value={cat} maxLength={40} onChange={(e) => setCat(e.target.value)} required /></Field>
      <datalist id="fin-cats">{CATEGORIAS.map((c) => <option key={c} value={c} />)}</datalist>
      <div className="seg" role="group" aria-label="Meio de pagamento">{MEIOS.map((m) => <button type="button" key={m} aria-selected={meio === m} onClick={() => setMeio(m)}>{MEIO_LABEL[m]}</button>)}</div>
      <Field label="Descrição"><input className="field" value={desc} maxLength={200} onChange={(e) => setDesc(e.target.value)} /></Field>
      <div className="form-actions">
        <button className="btn btn-pri" type="submit">Salvar</button>
        <button className="btn" type="button" onClick={onClose}>Cancelar</button>
        {!confirma && <button className="btn btn-bad" type="button" onClick={() => setConfirma(true)}>Apagar</button>}
      </div>
      {confirma && <ConfirmCard danger icon="coin" title="Apagar este gasto?" detail="Dá para desfazer logo depois." confirmLabel="Apagar" onConfirm={async () => { if (await run(api(`/api/finance/gastos/${g.id}`, { method: "DELETE" }), "Gasto apagado.", () => api("/api/finance/gastos", { method: "POST", body: JSON.stringify({ ano: g.ano, mes: g.mes, dia: g.dia, valor: g.valor, categoria: g.categoria, descricao: g.descricao, meio: g.meio, origem: g.origem }) }))) onClose(); }} onCancel={() => setConfirma(false)} />}
    </form>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
// Tetos por categoria (mês aberto na tela) e totais do ano até hoje. Os números vêm prontos do servidor.
type TetoSt = { id: string; categoria: string; valor: number; gasto: number; pct: number; resta: number; nivel: "ok" | "alerta" | "estourou" };
type Acum = { ano: number; ateMes: number; total: number; qtd: number; porCategoria: { categoria: string; total: number; qtd: number }[]; porMes: { mes: number; nome: string; total: number }[] };
const NIVEL_TXT = { ok: "Dentro do teto", alerta: "Passou de 80%", estourou: "Estourou" } as const;

function TetosAno({ ano, mes, versao, run }: { ano: number; mes: number; versao: unknown; run: Run }) {
  const [tetos, setTetos] = useState<TetoSt[] | null>(null);
  const [acum, setAcum] = useState<Acum | null>(null);
  const [falhou, setFalhou] = useState(false);
  const [cat, setCat] = useState<string>(CATEGORIAS[0]);
  const [valor, setValor] = useState("");
  const [busy, setBusy] = useState(false);
  const carregar = useCallback(async () => {
    const [t, a] = await Promise.all([api(`/api/finance/tetos?ano=${ano}&mes=${mes}`), api(`/api/finance/ano?ano=${ano}`)]);
    setFalhou(!t.ok || !a.ok);
    setTetos(t.ok ? (t.json.tetos as TetoSt[]) : []);
    setAcum(a.ok ? (a.json as unknown as Acum) : null);
  }, [ano, mes]);
  useEffect(() => { void carregar(); }, [carregar, versao]);

  async function salvar(e: React.FormEvent) {
    e.preventDefault();
    if (!valor.trim() || busy) return;
    setBusy(true);
    const antes = tetos?.find((t) => t.categoria === cat)?.valor ?? null;
    const ok = await run(api("/api/finance/tetos", { method: "PUT", body: JSON.stringify({ categoria: cat, valor }) }), `Teto de ${cat} salvo.`,
      () => (antes === null ? api(`/api/finance/tetos?categoria=${encodeURIComponent(cat)}`, { method: "DELETE" }) : api("/api/finance/tetos", { method: "PUT", body: JSON.stringify({ categoria: cat, valor: antes }) })));
    setBusy(false);
    if (ok) setValor("");
  }
  const tirar = (t: TetoSt) => run(api(`/api/finance/tetos?categoria=${encodeURIComponent(t.categoria)}`, { method: "DELETE" }), `Teto de ${t.categoria} removido.`,
    () => api("/api/finance/tetos", { method: "PUT", body: JSON.stringify({ categoria: t.categoria, valor: t.valor }) }));
  const maxCat = acum?.porCategoria[0]?.total ?? 0;

  return (
    <>
      <Panel title={`Tetos de ${MESES[mes - 1]}`} icon="target">
        {falhou && <p className="muted small" role="alert">{loadFailed("os tetos")}</p>}
        {tetos === null ? <p className="muted">Carregando…</p> : tetos.length === 0
          ? <EmptyState icon="target" title="Nenhum teto ainda" text="Escolha uma categoria e um valor por mês. O GaDu avisa aqui, no Hoje e na conversa quando passar de 80% e de 100%." phrase="Põe um teto de 800 para restaurante" />
          : (
            <div className="rows">
              {tetos.map((t) => (
                <div className={`fin-cat fin-teto ${t.nivel}`} key={t.id}>
                  <div className="grow">
                    <span>{t.categoria} <span className={`muted small fin-teto-n ${t.nivel}`}>· {NIVEL_TXT[t.nivel]} ({t.pct}%)</span></span>
                    <div className="fin-bar cat" aria-hidden="true"><i style={{ width: `${Math.min(100, t.pct)}%` }} /></div>
                    <span className="muted small">{formatBRL(t.gasto)} de {formatBRL(t.valor)} · {t.nivel === "estourou" ? `${formatBRL(t.gasto - t.valor)} acima` : `restam ${formatBRL(t.resta)}`}</span>
                  </div>
                  <button className="btn btn-sm" onClick={() => void tirar(t)} aria-label={`Tirar o teto de ${t.categoria}`}>Tirar</button>
                </div>
              ))}
            </div>
          )}
        <form className="form-grid" onSubmit={salvar}>
          <Field label="Categoria">
            <select className="field" value={cat} onChange={(e) => setCat(e.target.value)}>{CATEGORIAS.map((c) => <option key={c}>{c}</option>)}</select>
          </Field>
          <Field label="Teto por mês (R$)">
            <input className="field" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="800" />
          </Field>
          <button className="btn btn-pri" type="submit" disabled={busy || !valor.trim()}>{tetos?.some((t) => t.categoria === cat) ? "Mudar teto" : "Salvar teto"}</button>
        </form>
      </Panel>

      <Panel title={`${ano} até ${acum ? MESES[acum.ateMes - 1] : "agora"}`} icon="spark">
        {!acum ? <p className="muted">{falhou ? loadFailed("o ano") : "Carregando…"}</p> : acum.qtd === 0
          ? <p className="muted">Nenhum gasto do dia a dia lançado em {ano}.</p>
          : (
            <>
              <p className="fin-big"><b>{formatBRL(acum.total)}</b> <span className="muted small">em {acum.qtd} gasto{acum.qtd === 1 ? "" : "s"} do dia a dia (contas fixas fora)</span></p>
              <div className="rows">
                {acum.porCategoria.map((c) => (
                  <div className="fin-cat" key={c.categoria}>
                    <div className="grow"><span>{c.categoria} <span className="muted small">· {c.qtd}</span></span><div className="fin-bar cat" aria-hidden="true"><i style={{ width: `${maxCat ? Math.round((c.total / maxCat) * 100) : 0}%` }} /></div></div>
                    <span className="fin-num">{formatBRL(c.total)}</span>
                  </div>
                ))}
              </div>
              <details><summary>Por mês</summary>
                <div className="rows">{acum.porMes.map((m) => <div className="fin-cat" key={m.mes}><span className="grow">{m.nome}</span><span className="fin-num">{formatBRL(m.total)}</span></div>)}</div>
              </details>
              <p className="muted small">Pergunte por voz: &quot;quanto gastei com mercado este ano?&quot;</p>
            </>
          )}
      </Panel>
    </>
  );
}

// ---------------------------------------------------------------------------------------------------------------------
/** Painel de resumo do Financeiro (tema JARVIS): contas pagas, gasto do dia a dia no ano, gasto × teto. Só dados lançados. */
function FinPainel({ ano, mes, versao, resumo, onTetos }: { ano: number; mes: number; versao: unknown; resumo: ResumoMensal; onTetos: () => void }) {
  const [tetos, setTetos] = useState<TetoSt[] | null>(null);
  const [acum, setAcum] = useState<Acum | null>(null);
  useEffect(() => {
    let vivo = true;
    void Promise.all([api(`/api/finance/tetos?ano=${ano}&mes=${mes}`), api(`/api/finance/ano?ano=${ano}`)]).then(([t, a]) => {
      if (!vivo) return;
      setTetos(t.ok ? ((t.json.tetos as TetoSt[]) ?? []) : []);
      setAcum(a.ok ? (a.json as unknown as Acum) : null);
    });
    return () => { vivo = false; };
  }, [ano, mes, versao]);
  const pagas = pctDe(resumo.contas.qtdPagas, resumo.contas.qtd);
  const meses = (acum?.porMes ?? []).map((m) => ({ label: m.nome.slice(0, 3), value: m.total }));
  const destaque = meses.findIndex((_, i) => (acum?.porMes[i]?.mes ?? 0) === mes);
  const topo = [...(tetos ?? [])].sort((a, b) => b.pct - a.pct).slice(0, 4);
  const acima = (tetos ?? []).filter((t) => t.nivel !== "ok").length;
  const fala = acum === null && tetos === null ? "" : falaFinancas({ mes: MESES[mes - 1].toLowerCase(), ano, contas: { qtd: resumo.contas.qtd, pagas: resumo.contas.qtdPagas, aberto: formatBRLRound(resumo.contas.aberto) },
    anoTotal: acum && acum.qtd > 0 ? formatBRLRound(acum.total) : null, media: acum && acum.qtd > 0 ? formatBRLRound(acum.total / Math.max(1, acum.ateMes)) : null, tetos: (tetos ?? []).map((t) => ({ categoria: t.categoria, pct: t.pct })) });
  return (
    <section className="pnl" id="painel" aria-labelledby="painel-fin" data-falar={fala}>
      <PainelHead id="painel-fin" title={`Resumo de ${MESES[mes - 1]}`} dica="Diga: “mostra meu resumo de finanças”" fala={fala} />
      <div className="pnl-grid">
        <div className="hud-frame pnl-box">
          <KpiRow label="Indicadores do mês">
            <Kpi label="Dia a dia no ano" value={acum ? formatBRLRound(acum.total) : "–"} sub={acum && acum.qtd > 0 ? `média ${formatBRLRound(acum.total / Math.max(1, acum.ateMes))}/mês` : "nenhum gasto lançado"}>
              {acum && acum.qtd > 0 && <Spark values={acum.porMes.map((m) => m.total)} label={`Tendência do dia a dia em ${ano}`} />}
            </Kpi>
            <Kpi label="Tetos" value={tetos === null ? "–" : tetos.length === 0 ? "0" : `${acima}/${tetos.length}`} sub={tetos && tetos.length ? "acima de 80%" : "nenhum teto definido"} tone={acima > 0 ? "hot" : undefined} />
          </KpiRow>
          <div className="pnl-ring-row">
            <Ring pct={pagas} label="Contas pagas" sub={resumo.contas.qtd ? `${resumo.contas.qtdPagas} de ${resumo.contas.qtd}` : "nenhuma conta"} tone={pagas === 100 ? "ok" : undefined} />
            <p className="muted small">{resumo.contas.qtd ? `${formatBRL(resumo.contas.aberto)} em aberto de ${formatBRL(resumo.contas.total)}.` : "Cadastre suas contas para ver quanto falta pagar."}</p>
          </div>
        </div>
        <div className="hud-frame pnl-box">
          <h3 className="pnl-sub">Gasto do dia a dia por mês · {ano}</h3>
          {acum && acum.qtd > 0 ? <Bars data={meses} label={`Gasto do dia a dia por mês em ${ano}`} fmt={formatBRLRound} destaque={destaque >= 0 ? destaque : undefined} />
            : <p className="muted small">{acum ? `Nenhum gasto do dia a dia lançado em ${ano}.` : "Carregando…"}</p>}
        </div>
        <div className="hud-frame pnl-box">
          <h3 className="pnl-sub">Gasto × teto</h3>
          {topo.length > 0 ? <div className="stack">{topo.map((t) => <Meter key={t.id} label={t.categoria} value={t.gasto} max={t.valor} fmt={formatBRLRound} />)}</div>
            : <p className="muted small">{tetos === null ? "Carregando…" : <>Sem tetos. Diga “põe um teto de 800 para mercado” ou <button className="link-btn" onClick={onTetos}>defina aqui</button>.</>}</p>}
        </div>
      </div>
    </section>
  );
}
