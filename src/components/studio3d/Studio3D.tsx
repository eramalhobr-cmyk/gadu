"use client";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { analyze, partesConectadas, type Report } from "@/lib/3d/checks";
import { PEDIDO_MAX, TRIANGULOS_MAX } from "@/lib/3d/limits";
import { boundingBox, parseStl, placeOnBed, triangleCount, type Mesh } from "@/lib/3d/mesh";
import { applyParams, defaultValues, parseParams, type Param, type ParamValues } from "@/lib/3d/params";
import { encodeBinaryStl } from "@/lib/3d/stl";
import { build3mf } from "@/lib/3d/threemf";
import { ScadRenderer } from "@/lib/3d/worker-client";
import { Icon } from "../ui";
import { PageHeader, Panel } from "../kit";
import { Viewer3D, type Captura } from "./Viewer3D";
import { IMAGEM_DATAURL_MAX } from "@/lib/3d/render-imagem";
import "./studio3d.css";
import { AJUSTE_3D_KEY, CRIAR_3D_KEY, lerAjuste, lerCriacao } from "@/lib/3d/ajuste-voz";
import { mensagemQualidade, problemasQualidade, type Geometria } from "@/lib/3d/qualidade";
import { veredito } from "@/lib/3d/veredito";
import { canSpeak, Speaker } from "@/lib/speech";

type Modo = "novo" | "refinar" | "corrigir";
type RenderState = { state: "idle" | "busy" | "ok" | "erro"; error?: string; log?: string };

const EXEMPLOS = ["Um suporte de celular com 70 mm de largura", "Uma caixa com tampa, 100 × 60 × 40 mm", "Um gancho de parede para chaves"];
const STATUS_ICON = { ok: "check", aviso: "bell", erro: "x", nao_checado: "history" } as const;
const STATUS_TEXT = { ok: "Ok", aviso: "Atenção", erro: "Problema", nao_checado: "Não checado" } as const;
const VEREDITO_ICON = { pode: "check", atencao: "bell", nao_checado: "history" } as const;

/** Caixa da peça inteira e de cada corpo, para conferir contra o pedido e o cabeçalho do código. */
function geometria(m: Mesh): Geometria | null {
  const b = boundingBox(m);
  if (!b) return null;
  return { size: b.size, corpos: partesConectadas(m).map((q) => [q.max[0] - q.min[0], q.max[1] - q.min[1], q.max[2] - q.min[2]] as [number, number, number]) };
}

/** Fala com a voz do aparelho, respeitando Ajustes (voz desligada = só escrito). */
function falar(texto: string) {
  if (!canSpeak()) return;
  try {
    const p = JSON.parse(localStorage.getItem("gadu.prefs") || "{}") as { voice?: unknown; voiceURI?: unknown; rate?: unknown };
    if (p.voice === false) return;
    const sp = new Speaker();
    const rate = Number(p.rate);
    sp.prefs = { voiceURI: typeof p.voiceURI === "string" ? p.voiceURI : "", rate: Number.isFinite(rate) && rate >= 0.7 && rate <= 1.6 ? rate : 1 };
    sp.announce(texto);
  } catch { /* sem voz: o veredito continua escrito na tela */ }
}

const f = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 2 });

function httpMessage(status: number, body: unknown): string {
  const m = body && typeof body === "object" && typeof (body as { message?: unknown }).message === "string" ? (body as { message: string }).message : "";
  if (m) return m;
  if (status === 401) return "Sua sessão expirou. Entre de novo para continuar.";
  if (status === 404) return "O 3D Studio está desligado no momento.";
  if (status === 0) return "Não consegui falar com o servidor. Confira a internet.";
  // Sem mensagem do GaDu: a resposta veio da Vercel (função cortada por tempo ou caída).
  if (status === 504) return "O servidor passou do tempo limite esperando a IA. Tente de novo; se repetir, peça uma peça mais simples ou em partes.";
  if (status >= 500) return `O servidor falhou ao gerar a peça (erro ${status}). Tente de novo em instantes.`;
  return `Não consegui gerar a peça agora (erro ${status}). Tente de novo em instantes.`;
}

function download(bytes: Uint8Array, name: string, type: string) {
  const url = URL.createObjectURL(new Blob([bytes as BlobPart], { type }));
  const a = document.createElement("a");
  a.href = url; a.download = name;
  document.body.appendChild(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 2000);
}

type PecaResumo = { id: string; titulo: string; pedido: string; updated_at: string };
type Versao = { id: string; modo: Modo; pedido: string | null; scad: string; created_at: string };
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const jpost = (url: string, body: unknown, method = "POST") => fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });

const MODO_ROTULO: Record<Modo, string> = { novo: "Primeira versão", refinar: "Ajuste", corrigir: "Correção" };

/** Leva a prévia da peça para a vista. `sempre`: abrir peça salva (a lista fica acima); senão só se ela estiver fora da parte de cima da tela. */
function mostrarPeca(sempre: boolean) {
  window.setTimeout(() => {
    const el = document.getElementById("s3d-peca");
    if (!el) return;
    const r = el.getBoundingClientRect();
    if (sempre || r.top < 0 || r.top > window.innerHeight * 0.5) el.scrollIntoView({ block: "start", behavior: window.matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
  }, sempre ? 150 : 80);
}

const slug = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "").slice(0, 40) || "peca";

/** abrir: "ultima" ou o id de uma peça salva (vem de /app/3d?peca=…, por exemplo pela conversa). */
export function Studio3D({ abrir }: { abrir?: string } = {}) {
  const [pedido, setPedido] = useState("");
  const [ajuste, setAjuste] = useState("");
  const [ultimoPedido, setUltimoPedido] = useState("");
  const [gerando, setGerando] = useState(false);
  const [erroIA, setErroIA] = useState("");
  const [scad, setScad] = useState("");
  const [anteriores, setAnteriores] = useState<string[]>([]);
  const [values, setValues] = useState<ParamValues>({});
  const [render, setRender] = useState<RenderState>({ state: "idle" });
  const [mesh, setMesh] = useState<Mesh | null>(null);
  const [report, setReport] = useState<Report | null>(null);
  const [copiado, setCopiado] = useState(false);
  const [pecaId, setPecaId] = useState<string | null>(null);
  const [pecas, setPecas] = useState<PecaResumo[] | null>(null);
  const [aviso, setAviso] = useState("");
  const [versoes, setVersoes] = useState<Versao[]>([]);
  const [abrindo, setAbrindo] = useState<string | null>(null);
  // Correção automática de qualidade: no máximo UMA por pedido. `pendente` = peça nova/ajustada ainda não conferida.
  const [analisado, setAnalisado] = useState("");
  const pendente = useRef<{ pecaId: string; scad: string; pedido: string; zAntes: number | null; modo: Modo } | null>(null);
  // Veredito falado uma vez quando a peça veio pela conversa (abrir, criar ou ajustar), depois da conferência.
  const falarVeredito = useRef(Boolean(abrir));
  const iaEmCurso = useRef(false);
  const [bambuDica, setBambuDica] = useState(false);
  const valoresSalvos = useRef("{}");
  const rolarAoAbrir = useRef(false);
  const captura = useRef<Captura | null>(null);
  const params = useMemo(() => parseParams(scad), [scad]);
  const renderer = useRef<ScadRenderer | null>(null);
  const seq = useRef(0);

  // Renderiza no worker quando o código ou um controle muda. Não chama a IA.
  useEffect(() => {
    if (!scad) return;
    const mine = ++seq.current;
    setRender((s) => ({ ...s, state: "busy" }));
    const t = setTimeout(async () => {
      renderer.current ??= new ScadRenderer();
      const r = await renderer.current.render(applyParams(scad, values));
      if (mine !== seq.current) return;
      if (r.ok) {
        try {
          const m = placeOnBed(parseStl(r.stl));
          if (triangleCount(m) > TRIANGULOS_MAX) throw new Error("A peça ficou detalhada demais para o celular.");
          setMesh(m);
          setReport(analyze(m, params, values));
          setAnalisado(scad);
          setRender({ state: "ok" });
        } catch (e) {
          setRender({ state: "erro", error: e instanceof Error ? e.message : "Não consegui ler a peça.", log: "" });
        }
      } else if (r.reason !== "cancelled") {
        setRender({ state: "erro", error: r.error, log: r.log });
      }
    }, 200);
    return () => clearTimeout(t);
  }, [scad, values, params]);

  useEffect(() => () => { renderer.current?.dispose(); renderer.current = null; seq.current++; }, []);

  const carregarLista = useCallback(async () => {
    try {
      const r = await fetch("/api/3d/pecas", { cache: "no-store" });
      const j = r.ok ? await r.json() as { pecas?: PecaResumo[] } : null;
      const lista = Array.isArray(j?.pecas) ? j.pecas : [];
      setPecas(lista);
      return lista;
    } catch { setPecas([]); return []; }
  }, []);

  const abrirPeca = useCallback(async (id: string) => {
    setAviso(""); setAbrindo(id);
    try {
      const r = await fetch(`/api/3d/pecas/${encodeURIComponent(id)}`, { cache: "no-store" });
      const j = r.ok ? await r.json() as { peca?: { id: string; pedido: string; valores?: ParamValues }; versoes?: Versao[] } : null;
      const v = j?.versoes ?? [];
      if (!j?.peca || !v.length) { setAviso(r.status === 404 ? "Não achei essa peça. Ela pode ter sido apagada." : "Não consegui abrir a peça agora."); return; }
      const atual = v[0]!.scad;
      const salvos = j.peca.valores && typeof j.peca.valores === "object" ? j.peca.valores : {};
      const vals = { ...defaultValues(parseParams(atual)), ...salvos };
      valoresSalvos.current = JSON.stringify(vals);
      setPecaId(j.peca.id); setUltimoPedido(j.peca.pedido); setScad(atual); setValues(vals);
      setAnteriores(v.slice(1).map((x) => x.scad).reverse());
      setVersoes(v);
      pendente.current = null;
      rolarAoAbrir.current = true;
      setMesh(null); setReport(null); setRender({ state: "busy" }); setErroIA("");
    } catch { setAviso("Não consegui abrir a peça agora."); } finally { setAbrindo(null); }
  }, []);

  /** Recarrega o histórico de versões da peça (depois de salvar uma). */
  const carregarVersoes = useCallback(async (id: string) => {
    try {
      const r = await fetch(`/api/3d/pecas/${encodeURIComponent(id)}`, { cache: "no-store" });
      const j = r.ok ? await r.json() as { versoes?: Versao[] } : null;
      if (Array.isArray(j?.versoes)) setVersoes(j.versoes);
    } catch { /* o histórico é só para ver; a peça já está salva */ }
  }, []);

  // Lista das peças salvas; abre a pedida pela URL ("ultima" = a mais recente).
  useEffect(() => {
    let vivo = true;
    void carregarLista().then((lista) => {
      if (!vivo || !abrir) return;
      const id = abrir === "ultima" ? lista[0]?.id : abrir;
      if (id) void abrirPeca(id); else setAviso("Você ainda não tem peças salvas.");
    });
    return () => { vivo = false; };
  }, [abrir, carregarLista, abrirPeca]);

  // A prévia só existe depois do React pintar o SCAD carregado; rolar no mesmo instante do setState perdia o alvo no celular.
  useEffect(() => {
    if (!rolarAoAbrir.current || !scad) return;
    rolarAoAbrir.current = false;
    mostrarPeca(true);
  }, [scad, pecaId]);

  // As medidas dos controles ficam salvas na peça (sem IA), um pouco depois da última mexida.
  useEffect(() => {
    if (!pecaId) return;
    const json = JSON.stringify(values);
    if (json === valoresSalvos.current) return;
    const t = setTimeout(() => {
      void jpost(`/api/3d/pecas/${pecaId}`, { valores: values }, "PATCH").then((r) => { if (r.ok) valoresSalvos.current = json; }).catch(() => {});
    }, 1500);
    return () => clearTimeout(t);
  }, [values, pecaId]);

  /** Salva o código que a IA devolveu: peça nova no "novo", versão nova no ajuste e na correção. */
  const salvar = useCallback(async (modo: Modo, texto: string, codigo: string, id: string | null) => {
    try {
      if (modo === "novo" || !id) {
        const r = await jpost("/api/3d/pecas", { pedido: texto, scad: codigo });
        const j = r.ok ? await r.json() as { peca?: { id: string } } : null;
        if (!j?.peca?.id) { setAviso("A peça não foi salva. Baixe o arquivo para não perder."); return null; }
        setPecaId(j.peca.id);
        id = j.peca.id;
      } else {
        const r = await jpost(`/api/3d/pecas/${id}/versoes`, { modo, pedido: texto, scad: codigo });
        if (!r.ok) { setAviso("Esta versão não foi salva. Baixe o arquivo para não perder."); return null; }
      }
      void carregarLista();
      void carregarVersoes(id);
      return id;
    } catch {
      setAviso("A peça não foi salva. Confira a internet.");
      return null;
    }
  }, [carregarLista, carregarVersoes]);

  const apagarPeca = async (p: PecaResumo) => {
    if (!window.confirm(`Apagar "${p.titulo}" e todas as versões?`)) return;
    const r = await fetch(`/api/3d/pecas/${p.id}`, { method: "DELETE" }).catch(() => null);
    if (!r?.ok) { setAviso("Não consegui apagar agora."); return; }
    if (p.id === pecaId) novaPeca();
    void carregarLista();
  };

  function novaPeca() {
    setPecaId(null); setScad(""); setAnteriores([]); setVersoes([]); pendente.current = null; setValues({}); setMesh(null); setReport(null); setUltimoPedido(""); setRender({ state: "idle" }); setAviso("");
    // Peça nova começa do zero: sem o pedido e o ajuste da anterior na caixa de texto.
    setPedido(""); setAjuste(""); setErroIA("");
    valoresSalvos.current = "{}";
  }

  // Ajuste pedido pela conversa (cartão confirmado): roda uma vez, quando a peça certa terminou de abrir.
  const ajusteVoz = useRef<string | null>(null);
  useEffect(() => {
    if (!abrir || abrir === "ultima") return;
    try {
      ajusteVoz.current = lerAjuste(sessionStorage.getItem(AJUSTE_3D_KEY), abrir);
      sessionStorage.removeItem(AJUSTE_3D_KEY);
    } catch { ajusteVoz.current = null; }
  }, [abrir]);

  /** `auto`: correção de qualidade pedida pelo próprio Studio (no máximo uma por pedido, sem laço). */
  const pedirIA = useCallback(async (modo: Modo, texto: string, auto?: { erro: string }) => {
    iaEmCurso.current = true;
    setGerando(true); setErroIA("");
    // A medida de Z de antes só vale para "N mm mais alto" se os controles estavam nos valores do código (o ajuste da IA os reinicia).
    const zAntes = modo === "refinar" && mesh && JSON.stringify(values) === JSON.stringify(defaultValues(params)) ? boundingBox(mesh)?.size[2] ?? null : null;
    // 3D-1b: no ajuste, o render atual vai junto (a IA vê a forma). Sem render pronto ou sem WebGL, vai só o código.
    const img = modo === "refinar" && render.state === "ok" ? captura.current?.() ?? null : null;
    const imagem = img && img.length <= IMAGEM_DATAURL_MAX ? img : null;
    try {
      const res = await fetch("/api/3d/generate", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ modo, pedido: texto, ...(modo !== "novo" ? { scad } : {}), ...(imagem ? { imagem } : {}), ...(modo === "corrigir" ? { erro: auto ? auto.erro : `${render.error ?? ""}\n${render.log ?? ""}`.trim().slice(0, 1500), ...(auto ? { causa: "qualidade" } : {}) } : {}) }),
      });
      const body = await res.json().catch(() => null);
      if (!res.ok || !body || typeof body.scad !== "string") { setErroIA(httpMessage(res.status, body)); return; }
      if (scad) setAnteriores((a) => [...a.slice(-9), scad]);
      setScad(body.scad);
      const vals = defaultValues(parseParams(body.scad));
      valoresSalvos.current = JSON.stringify(vals);
      setValues(vals);
      setRender({ state: "busy" });
      if (modo === "novo") setPecaId(null);
      const persistencia = salvar(modo, texto, body.scad, modo === "novo" ? null : pecaId);
      if (modo === "novo") { setUltimoPedido(texto); setMesh(null); setReport(null); }
      setAjuste("");
      // Aguarda salvar antes de corrigir: o retry deve acrescentar uma versão à peça, mesmo se a malha montar primeiro.
      pendente.current = null;
      // A peça nova/ajustada fica à vista (a página não pode ficar parada lá embaixo, longe da prévia).
      mostrarPeca(false);
      const salvo = await persistencia;
      if (salvo && modo !== "corrigir") pendente.current = { pecaId: salvo, scad: body.scad, pedido: texto, zAntes, modo };
    } catch {
      setErroIA(httpMessage(0, null));
    } finally {
      iaEmCurso.current = false;
      setGerando(false);
    }
  }, [scad, render.state, render.error, render.log, salvar, pecaId, mesh, values, params]);

  // Peça nova pedida pela conversa (cartão confirmado): com o Studio vazio, gera uma vez pelo fluxo normal.
  const criacaoLida = useRef(false);
  useEffect(() => {
    if (abrir || criacaoLida.current) return;
    criacaoLida.current = true;
    let texto: string | null = null;
    try { texto = lerCriacao(sessionStorage.getItem(CRIAR_3D_KEY)); sessionStorage.removeItem(CRIAR_3D_KEY); } catch { texto = null; }
    if (!texto) return;
    setPedido(texto);
    falarVeredito.current = true;
    void pedirIA("novo", texto);
  }, [abrir, pedirIA]);

  useEffect(() => {
    const texto = ajusteVoz.current;
    // Espera o render da peça aberta ficar pronto, para o ajuste por voz também levar a imagem (3D-1b); se o render falhar, vai só o código.
    if (!texto || !scad || pecaId !== abrir || gerando || !((render.state === "ok" && mesh) || render.state === "erro")) return;
    ajusteVoz.current = null;
    setAjuste(texto);
    falarVeredito.current = true;
    void pedirIA("refinar", texto);
  }, [scad, pecaId, abrir, gerando, pedirIA, render.state, mesh]);

  // Conferência de qualidade depois que a peça da IA montou: UMA correção automática (partes soltas, parede fina, medida que não bate, "N mm mais alto" errado).
  useEffect(() => {
    const p = pendente.current;
    if (!p || p.pecaId !== pecaId || gerando || render.state !== "ok" || !mesh || !report || analisado !== p.scad || scad !== p.scad) return;
    pendente.current = null;
    // Conferência da caixa e dos corpos contra o pedido (e, na peça nova, contra o cabeçalho "// medidas:" do código).
    const problemas = problemasQualidade({ report, pedido: p.pedido, zAntes: p.zAntes, zDepois: boundingBox(mesh)?.size[2] ?? null, geometria: geometria(mesh), scad: p.modo === "novo" ? p.scad : undefined });
    if (!problemas.length) return;
    setAviso("Conferi a peça e achei um problema. Pedi uma correção à IA, uma vez só.");
    void pedirIA("corrigir", p.pedido, { erro: mensagemQualidade(problemas) });
  }, [gerando, render.state, mesh, report, analisado, scad, pecaId, pedirIA]);

  // Veredito atual: só vale para a malha montada com o código e os controles de agora; senão, "Não checado".
  const atual = render.state === "ok" && report && analisado === scad ? report : null;
  const vered = useMemo(() => veredito(atual), [atual]);

  useEffect(() => {
    if (!falarVeredito.current || !atual || gerando || iaEmCurso.current || pendente.current) return;
    falarVeredito.current = false;
    falar(vered.fala);
  }, [atual, gerando, vered]);

  const voltar = () => {
    const prev = anteriores[anteriores.length - 1];
    if (!prev) return;
    setAnteriores((a) => a.slice(0, -1));
    setScad(prev); setValues(defaultValues(parseParams(prev)));
  };

  const box = mesh ? boundingBox(mesh) : null;
  const nome = slug(ultimoPedido || "peca");
  const copiar = async () => {
    try { await navigator.clipboard.writeText(applyParams(scad, values)); setCopiado(true); setTimeout(() => setCopiado(false), 2000); } catch { /* sem permissão: a pessoa seleciona o texto */ }
  };

  return (
    <div className="wrap s3d">
      <PageHeader eyebrow="Beta" title="3D" text="Descreva a peça e o GaDu monta o modelo para imprimir na Bambu Lab A1. Os ajustes de medida não gastam IA." />

      <Panel title="O que você quer imprimir?" icon="cube">
        <form className="s3d-ask" onSubmit={(e) => { e.preventDefault(); if (pedido.trim() && !gerando) void pedirIA("novo", pedido.trim()); }}>
          <label className="fld">
            <span>Descreva a peça, com as medidas em milímetros</span>
            <textarea className="field" rows={3} maxLength={PEDIDO_MAX} value={pedido} onChange={(e) => setPedido(e.target.value)} placeholder="Um suporte de celular com 70 mm de largura" />
          </label>
          <div className="s3d-ex" aria-label="Exemplos">
            {EXEMPLOS.map((x) => <button key={x} type="button" className="chip" onClick={() => setPedido(x)}>{x}</button>)}
          </div>
          <button className="btn btn-pri" type="submit" disabled={gerando || !pedido.trim()}>{gerando && !scad ? "Gerando…" : "Gerar peça"}</button>
        </form>
        {erroIA && <p className="s3d-err" role="alert">{erroIA}</p>}
        {aviso && <p className="s3d-err" role="status">{aviso}</p>}
      </Panel>

      {pecas && pecas.length > 0 && (
        <Panel title="Suas peças" icon="folder" action={scad ? <button className="btn btn-sm" type="button" onClick={novaPeca}>Nova peça</button> : undefined}>
          <ul className="s3d-pecas">
            {pecas.map((p) => (
              <li key={p.id} className={p.id === pecaId ? "on" : undefined}>
                <div><b>{p.titulo}</b><span className="muted small">{quando(p.updated_at)}{p.id === pecaId ? " · aberta" : ""}</span></div>
                <div className="s3d-row">
                  <button className="btn btn-sm" type="button" disabled={p.id === pecaId || abrindo !== null} aria-label={`Abrir ${p.titulo}`} onClick={() => void abrirPeca(p.id)}>{abrindo === p.id ? "Abrindo…" : "Abrir"}</button>
                  <button className="btn btn-sm" type="button" aria-label={`Apagar ${p.titulo}`} onClick={() => void apagarPeca(p)}>Apagar</button>
                </div>
              </li>
            ))}
          </ul>
          <p className="muted small">Cada peça guarda as últimas 30 versões e as medidas dos controles.</p>
        </Panel>
      )}

      {scad && (
        <>
          <div className="s3d-grid">
            <div className="s3d-main" id="s3d-peca">
              <Panel title="Peça" icon="cube" action={<span className="pill s3d-state" role="status">{render.state === "busy" ? "Montando…" : render.state === "ok" ? "Pronta" : render.state === "erro" ? "Com erro" : ""}</span>}>
                <Viewer3D positions={mesh?.positions ?? null} box={box} captura={captura} />
                {render.state === "erro" && (
                  <div className="s3d-fail" role="alert">
                    <b>Não consegui montar a peça.</b>
                    <p>{render.error}</p>
                    {render.log && <details><summary>Detalhes técnicos</summary><pre>{render.log}</pre></details>}
                    <button className="btn btn-sm" disabled={gerando} onClick={() => void pedirIA("corrigir", ultimoPedido || "Corrija o código")}>{gerando ? "Corrigindo…" : "Pedir correção à IA"}</button>
                  </div>
                )}
              </Panel>

              {pecaId && (
                <Panel title="Pedido e versões" icon="folder">
                  {ultimoPedido && <p id="s3d-pedido" className="s3d-pedido"><span className="muted small">Pedido</span><br />{ultimoPedido}</p>}
                  {versoes.length > 0 && (
                    <details id="s3d-versoes" open>
                      <summary>Versões ({versoes.length})</summary>
                      <ol className="s3d-versoes">
                        {versoes.map((v, i) => (
                          <li key={v.id} className={i === 0 ? "on" : undefined}>
                            <b>{MODO_ROTULO[v.modo] ?? "Versão"}{i === 0 ? " · atual" : ""}</b>
                            <span className="muted small">{quando(v.created_at)}</span>
                            {v.pedido && <span className="s3d-vped">{v.pedido}</span>}
                          </li>
                        ))}
                      </ol>
                    </details>
                  )}
                </Panel>
              )}

              <Panel title="Baixar" icon="folder">
                <div id="s3d-veredito" className={`s3d-vered ${vered.resultado}`} role="status" aria-live="polite">
                  <span className="s3d-ci" aria-hidden="true"><Icon name={VEREDITO_ICON[vered.resultado]} size={16} /></span>
                  <div>
                    <b>{vered.rotulo}</b>
                    <ul>{vered.motivos.map((m) => <li key={m}>{m}</li>)}</ul>
                  </div>
                  <button className="btn btn-sm" type="button" onClick={() => falar(vered.fala)} aria-label="Ouvir o veredito">Ouvir</button>
                </div>
                <div className="s3d-dl">
                  <button className="btn btn-pri" disabled={!mesh || render.state === "busy"} onClick={() => mesh && download(encodeBinaryStl(mesh, "GaDu 3D"), `${nome}.stl`, "model/stl")}>Baixar STL</button>
                  <button className="btn" disabled={!mesh || render.state === "busy"} onClick={() => mesh && download(build3mf(mesh, ultimoPedido || "Peça GaDu"), `${nome}.3mf`, "model/3mf")}>Baixar 3MF</button>
                  <button className="btn" disabled={!mesh || render.state === "busy"} aria-describedby="s3d-bambu-note" onClick={() => { if (mesh) { download(build3mf(mesh, ultimoPedido || "Peça GaDu"), `${nome}.3mf`, "model/3mf"); setBambuDica(true); } }}>Abrir no Bambu Studio</button>
                </div>
                <p id="s3d-bambu-note" className="muted small" role={bambuDica ? "status" : undefined}>{bambuDica ? "Baixei o 3MF. No computador, abra o arquivo com o Bambu Studio (dois cliques ou arraste para a janela) e escolha A1, bico 0,4 e PLA." : "O botão baixa o 3MF; o Bambu Studio não abre sozinho. Lá, escolha A1, bico 0,4 e PLA."}</p>
              </Panel>
            </div>

            <div className="s3d-side">
              {params.length > 0 && (
                <Panel title="Ajustes da peça" icon="gear">
                  <p className="muted small">Mexa nos controles para ver a peça mudar. Não usa IA.</p>
                  <div className="s3d-params">
                    {params.map((p) => <ParamControl key={p.name} p={p} value={values[p.name] ?? p.value} onChange={(v) => setValues((s) => ({ ...s, [p.name]: v }))} />)}
                  </div>
                </Panel>
              )}

              <Panel title="Pronta para a A1?" icon="check">
                {!report ? <p className="muted small">As verificações aparecem quando a peça estiver montada.</p> : (
                  <ul className="s3d-checks">
                    {report.checks.map((c) => (
                      <li key={c.id} className={`s3d-check ${c.status}`}>
                        <span className="s3d-ci" aria-hidden="true"><Icon name={STATUS_ICON[c.status]} size={16} /></span>
                        <div>
                          <b>{c.titulo} <span className="sr">: {STATUS_TEXT[c.status]}</span></b>
                          <p>{c.mensagem}</p>
                          {c.sugestao && c.status !== "ok" && <p className="s3d-fix">O que fazer: {c.sugestao}</p>}
                        </div>
                      </li>
                    ))}
                  </ul>
                )}
              </Panel>

              <Panel title="Pedir uma mudança" icon="chat">
                <form className="s3d-ask" onSubmit={(e) => { e.preventDefault(); if (ajuste.trim() && !gerando) void pedirIA("refinar", ajuste.trim()); }}>
                  <label className="fld">
                    <span>O que mudar?</span>
                    <input className="field" maxLength={PEDIDO_MAX} value={ajuste} onChange={(e) => setAjuste(e.target.value)} placeholder="2 mm mais alto, com bordas arredondadas" />
                  </label>
                  <div className="s3d-row">
                    <button className="btn btn-pri" type="submit" disabled={gerando || !ajuste.trim()}>{gerando ? "Ajustando…" : "Ajustar"}</button>
                    <button className="btn" type="button" disabled={gerando || anteriores.length === 0} onClick={voltar}>Voltar uma versão</button>
                  </div>
                </form>
              </Panel>
            </div>
          </div>

          <Panel title="Código OpenSCAD" icon="code" action={<button className="btn btn-sm" onClick={copiar}>{copiado ? "Copiado" : "Copiar"}</button>}>
            <details>
              <summary>Ver o código</summary>
              <pre className="s3d-code" tabIndex={0}>{applyParams(scad, values)}</pre>
            </details>
            <p className="muted small">O código roda só no seu aparelho, num espaço isolado. Motor: OpenSCAD (GPL), <a href="/vendor/openscad/README.md">licença e código-fonte</a>.</p>
          </Panel>
        </>
      )}
    </div>
  );
}

function ParamControl({ p, value, onChange }: { p: Param; value: number | boolean | string; onChange: (v: number | boolean | string) => void }) {
  const id = `s3d-p-${p.name}`;
  if (p.kind === "bool") return (
    <label className="s3d-p s3d-p-bool" htmlFor={id}><input id={id} type="checkbox" checked={value === true} onChange={(e) => onChange(e.target.checked)} /><span>{p.label}</span></label>
  );
  if (p.kind === "choice") return (
    <label className="s3d-p fld" htmlFor={id}><span>{p.label}</span>
      <select id={id} className="field" value={String(value)} onChange={(e) => onChange(typeof p.options[0] === "number" ? Number(e.target.value) : e.target.value)}>
        {p.options.map((o) => <option key={String(o)} value={String(o)}>{String(o)}</option>)}
      </select>
    </label>
  );
  return (
    <div className="s3d-p">
      <label htmlFor={id}><span>{p.label}</span><output htmlFor={id}>{f(Number(value))}</output></label>
      <input id={id} type="range" min={p.min} max={p.max} step={p.step} value={Number(value)} onChange={(e) => onChange(Number(e.target.value))} />
    </div>
  );
}
