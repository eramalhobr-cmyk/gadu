"use client";
import { MSG, actionFailed } from "@/lib/errors";
import type { ViewId } from "@/lib/modules";
import type { Theme } from "@/lib/theme";
import { applyTextSize, readTextSize, TEXT_SIZES, type TextSize } from "@/lib/text-size";
import { applyVisual, readVisual, VISUAIS, type Visual } from "@/lib/visual";
import { useCallback, useEffect, useState } from "react";
import { canSpeak, listVoices, voiceLabel, type Speaker } from "@/lib/speech";
import { DENIED_HELP, deviceLabel, permissionMessage, pushSupport, type PushSupport } from "@/lib/push-client";
import { supabaseBrowser } from "@/lib/supabase/client";
import { ConfirmCard } from "./ConfirmCard";
import { UsoDetalhado } from "./UsoDetalhado";

export type Prefs = { voice: boolean; handsFree: boolean; voiceURI: string; rate: number ; autoSend: boolean; shortVoice: boolean; cloudVoice: boolean; naturalVoice: boolean; micSound: boolean };
type Usage = {
  budgets: { anthropic: number; gateway: number };
  spent: { anthropic: number; gateway: number; gemini: number };
  total: number;
  monthlyBudget: number;
  reserved?: number;
  gateway: { balance: number; used: number } | null;
};

const usd = (n: number) => `US$ ${n.toLocaleString("pt-BR", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function Bar({ value, max }: { value: number; max: number }) {
  const pct = max > 0 ? Math.min(100, (value / max) * 100) : 100;
  return (
    <div className="bar" aria-hidden="true">
      <div style={{ width: `${pct}%`, background: pct >= 100 ? "var(--bad)" : pct > 80 ? "var(--hot)" : "var(--sig)" }} />
    </div>
  );
}

export function SettingsPage(props: {
  name: string;
  email: string;
  version: string;
  /** Parte da tela a mostrar primeiro (rola até ela): Perfil (conta), Integrações (conexões) ou o começo. */
  section: "perfil" | "integracoes" | "ajustes";
  theme: Theme;
  onTheme: (t: Theme) => void;
  admin: boolean;
  onOpen: (view: ViewId) => void;
  prefs: Prefs;
  setPrefs: (p: Prefs) => void;
  voiceOk: boolean;
  speaker: Speaker | null;
  naturalVoiceEnabled?: boolean;
  onNew: () => void;
  initialBlocked: string[];
  morningLink: string;
  onResetTips: () => void;
  /** Abre de novo o guia de primeiro uso (3 passos, falado). */
  onGuide: () => void;
}) {
  const [blocked, setBlocked] = useState<string[]>(props.initialBlocked);
  const [term, setTerm] = useState("");
  const [saved, setSaved] = useState("");
  const [pw, setPw] = useState("");
  const [pw2, setPw2] = useState("");
  const [pwMsg, setPwMsg] = useState("");
  const db = supabaseBrowser();
  useEffect(() => {
    const id = props.section === "perfil" ? "g-conta" : props.section === "integracoes" ? "g-conexoes" : null;
    if (!id) return;
    // Os cartões de cima carregam dados e crescem; rola de novo depois que assentam.
    const go = () => document.getElementById(id)?.scrollIntoView({ block: "start" });
    go();
    const t1 = setTimeout(go, 400), t2 = setTimeout(go, 1200);
    return () => { clearTimeout(t1); clearTimeout(t2); };
  }, [props.section]);

  async function savePassword(e: React.FormEvent) {
    e.preventDefault();
    if (pw.length < 10) return setPwMsg("Use pelo menos 10 caracteres.");
    if (pw !== pw2) return setPwMsg("As duas senhas não são iguais.");
    const { error } = await db.auth.updateUser({ password: pw });
    if (error) return setPwMsg(/weak|pwned|leaked/i.test(error.message) ? "Senha fraca ou já vazada na internet. Escolha outra." : actionFailed("salvar a senha"));
    setPw(""); setPw2("");
    setPwMsg("Senha salva. Da próxima vez, entre com e-mail e senha.");
  }

  async function saveBlocked(next: string[]) {
    setBlocked(next);
    const { data: auth } = await db.auth.getUser();
    if (!auth.user) return;
    const { data } = await db.from("profiles").select("settings").eq("id", auth.user.id).maybeSingle();
    const settings = { ...((data?.settings as object) ?? {}), blocked: next };
    const { error } = await db.from("profiles").update({ settings }).eq("id", auth.user.id);
    setSaved(error ? MSG.save : "Salvo.");
  }

  return (
    <main className="page" id="conteudo">
      <div className="wrap">
        {/* Um lugar só para a conta (UX-1): perfil, aparência, voz, conexões, custos, privacidade e ajuda na mesma tela.
            Endereços antigos (?tab=perfil, ?tab=integracoes) abrem esta tela já na parte certa. */}
        <section className="set-head">
          <span className="initial" aria-hidden="true">{(props.name || props.email || "G").trim().charAt(0).toUpperCase()}</span>
          <div className="grow1 minw0">
            <h1>Configurações</h1>
            <div className="muted ellipsis">{props.name ? `${props.name} · ` : ""}{props.email}</div>
            <details className="set-details"><summary>Detalhes</summary><span className="mono muted">GaDu {props.version}</span></details>
          </div>
          <form action="/auth/signout" method="post"><button className="btn btn-sm" type="submit">Sair</button></form>
        </section>
        <nav className="set-nav" aria-label="Seções das configurações">
          {GROUPS.map((g) => <a key={g.id} className="chip" href={`#${g.id}`}>{g.label}</a>)}
        </nav>

        <section className="set-group" id="g-aparencia" aria-labelledby="h-aparencia">
          <h2 id="h-aparencia">Aparência e voz</h2>
          <div className="set-cards">
            <section className="card">
              <h2>Tema</h2>
              <div className="theme-opts">
                {(["light", "dark"] as const).map((t) => (
                  <button key={t} className="theme-opt" aria-pressed={props.theme === t} onClick={() => props.onTheme(t)}>
                    <span className={`theme-swatch ${t}`} aria-hidden="true"><i /><i /></span>
                    <b>{t === "dark" ? "Escuro" : "Claro"}</b>
                    <span className="muted fs-sm">{t === "dark" ? "Melhor à noite. Diga: “muda para o tema escuro”." : "Padrão. Mais legível de dia. Diga: “muda para o tema claro”."}</span>
                  </button>
                ))}
              </div>
            </section>
            <VisualCard />
            <TextSizeCard />
            <VoiceCard {...props} />
          </div>
        </section>

        <section className="set-group" id="g-conexoes" aria-labelledby="h-conexoes">
          <h2 id="h-conexoes">Avisos e conexões</h2>
          <div className="set-cards">
      <NotificationsCard />
      <ConnectionsCard morningLink={props.morningLink} />
          </div>
        </section>

        <section className="set-group" id="g-custos" aria-labelledby="h-custos">
          <h2 id="h-custos">Uso de IA</h2>
          <div className="set-cards"><SpendCard /><UsoDetalhado /></div>
        </section>

        <section className="set-group" id="g-conta" aria-labelledby="h-conta">
          <h2 id="h-conta">Privacidade e conta</h2>
          <div className="set-cards">
      <section className="card">
        <h2>Termos bloqueados</h2>
        <p className="muted m0">Memórias com estes termos não podem ser aprovadas. Use para o nome da empresa e assuntos corporativos.</p>
        <div className="row">{blocked.length ? blocked.map((b) => <button key={b} className="chip" onClick={() => saveBlocked(blocked.filter((x) => x !== b))} aria-label={`Remover ${b}`}>{b} ×</button>) : <span className="muted">Nenhum termo ainda.</span>}</div>
        <div className="row nowrap">
          <label className="sr" htmlFor="term">Novo termo</label>
          <input id="term" className="field" value={term} maxLength={60} placeholder="Ex.: nome da empresa" onChange={(e) => setTerm(e.target.value)} />
          <button className="btn" disabled={!term.trim()} onClick={() => { void saveBlocked([...new Set([...blocked, term.trim()])]); setTerm(""); }}>Bloquear</button>
        </div>
        {saved && <span className="muted" role="status">{saved}</span>}
      </section>
      <section className="card">
        <h2>Senha</h2>
        <form onSubmit={savePassword} className="col-gap">
          <input type="text" autoComplete="username" value={props.email} readOnly hidden />
          <label className="sr" htmlFor="pw1">Nova senha</label>
          <input id="pw1" className="field" type="password" autoComplete="new-password" placeholder="Nova senha (mínimo 10 caracteres)" value={pw} onChange={(e) => setPw(e.target.value)} />
          <label className="sr" htmlFor="pw2">Repita a senha</label>
          <input id="pw2" className="field" type="password" autoComplete="new-password" placeholder="Repita a senha" value={pw2} onChange={(e) => setPw2(e.target.value)} />
          <div><button className="btn" type="submit" disabled={!pw || !pw2}>Salvar senha</button></div>
          {pwMsg && <span className="muted" role="status">{pwMsg}</span>}
        </form>
      </section>
          </div>
        </section>

        <section className="set-group" id="g-ajuda" aria-labelledby="h-ajuda">
          <h2 id="h-ajuda">Ajuda</h2>
          <div className="set-cards">
      <section className="card">
        <h2>Aprender a usar</h2>
        <button className="help-item primary" onClick={props.onGuide}><span className="grow1">Ver o guia de primeiro uso (3 passos, falado)</span><span aria-hidden="true">›</span></button>
        <a className="help-item no-ul" href="/app/guia"><span className="grow1">Guia passo a passo</span><span aria-hidden="true">›</span></a>
        <a className="help-item no-ul" href="/app/sobre"><span className="grow1">Como o GaDu funciona (arquitetura)</span><span aria-hidden="true">›</span></a>
        <button className="help-item" onClick={props.onResetTips}><span className="grow1">Rever as dicas de cada tela</span><span aria-hidden="true">›</span></button>
      </section>
            <section className="card">
              <h2>Atalhos</h2>
              <button className="help-item" onClick={props.onNew}><span className="grow1">Nova conversa</span><span aria-hidden="true">›</span></button>
              <button className="help-item" onClick={() => props.onOpen("memoria")}><span className="grow1">Revisar a memória</span><span aria-hidden="true">›</span></button>
              {props.admin && <button className="help-item" onClick={() => props.onOpen("admin")}><span className="grow1">Pessoas e convites</span><span aria-hidden="true">›</span></button>}
            </section>
          </div>
        </section>
      </div>
    </main>
  );
}

const GROUPS = [
  { id: "g-aparencia", label: "Aparência e voz" },
  { id: "g-conexoes", label: "Avisos e conexões" },
  { id: "g-custos", label: "Uso de IA" },
  { id: "g-conta", label: "Conta e privacidade" },
  { id: "g-ajuda", label: "Ajuda" },
];

function SpendCard() {
  const [u, setU] = useState<Usage | null>(null);
  const [err, setErr] = useState("");
  const [edit, setEdit] = useState<{ anthropic: string; gateway: string } | null>(null);
  const [msg, setMsg] = useState("");

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/usage", { cache: "no-store" });
      if (!r.ok) throw new Error();
      setU(await r.json());
      setErr("");
    } catch {
      setErr("Não consegui carregar o gasto.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save() {
    if (!edit) return;
    const parse = (s: string) => Number(s.replace(",", "."));
    const budgets = { anthropic: parse(edit.anthropic), gateway: parse(edit.gateway) };
    if (![budgets.anthropic, budgets.gateway].every((n) => Number.isFinite(n) && n >= 0 && n <= 1000)) return setMsg("Use valores entre 0 e 1000.");
    const r = await fetch("/api/usage", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ budgets }) });
    if (!r.ok) return setMsg(MSG.save);
    setEdit(null);
    setMsg("Limites salvos.");
    void load();
  }

  const rows = u
    ? [
        { id: "anthropic" as const, name: "Claude · Anthropic", hint: "O saldo não é informado pela Anthropic. O gasto é uma estimativa." },
        { id: "gateway" as const, name: "AI Gateway · Vercel", hint: u.gateway ? `Saldo real na Vercel: ${usd(u.gateway.balance)} (já usado: ${usd(u.gateway.used)}).` : "Saldo da Vercel indisponível agora." },
      ]
    : [];

  return (
    <section className="card">
      <h2>Gasto com IA neste mês</h2>
      {err && <div className="notice" role="alert">{err}</div>}
      {!u ? (
        !err && <p className="muted">Carregando…</p>
      ) : (
        <>
          <div className="fs-22 tnum">
            {usd(u.total)} <span className="muted fs-15">de {usd(u.monthlyBudget)} (teto do mês)</span>
          </div>
          <Bar value={u.total + (u.reserved ?? 0)} max={u.monthlyBudget} />
          <div className="muted fs-sm">
            Disponível: {usd(Math.max(0, u.monthlyBudget - u.total - (u.reserved ?? 0)))}
            {(u.reserved ?? 0) > 0 ? ` · ${usd(u.reserved ?? 0)} reservado para respostas em andamento` : ""}
          </div>
          {/* UX-8: motores e limites por fornecedor ficam recolhidos (assunto técnico). */}
          <details className="set-mais">
          <summary>Detalhes por motor de IA</summary>
          {rows.map((r) => {
            const spent = u.spent[r.id];
            const limit = u.budgets[r.id];
            return (
              <div className="item" key={r.id}>
                <div className="row between">
                  <span>{r.name}</span>
                  <span className="tnum">{usd(spent)} <span className="muted">/ {usd(limit)}</span></span>
                </div>
                <Bar value={spent} max={limit} />
                {spent >= limit && <div className="c-bad fs-sm">Limite atingido. O GaDu usa o outro motor até você aumentar.</div>}
                <div className="muted fs-sm">{r.hint}</div>
                {edit && (
                  <label className="row nowrap">
                    <span className="muted nw">Limite US$</span>
                    <input className="field" inputMode="decimal" value={edit[r.id]} onChange={(e) => setEdit({ ...edit, [r.id]: e.target.value })} aria-label={`Limite mensal ${r.name}`} />
                  </label>
                )}
              </div>
            );
          })}
          <div className="row">
            {edit ? (
              <>
                <button className="btn btn-pri" onClick={save}>Salvar limites</button>
                <button className="btn" onClick={() => { setEdit(null); setMsg(""); }}>Cancelar</button>
              </>
            ) : (
              <button className="btn" onClick={() => { setEdit({ anthropic: String(u.budgets.anthropic), gateway: String(u.budgets.gateway) }); setMsg(""); }}>Ajustar limites</button>
            )}
          </div>
          <p className="muted m0 fs-sm">Ao chegar no limite de um motor, o GaDu passa para o outro. Com os dois no limite, ele para até o próximo mês.</p>
          </details>
          {msg && <span className="muted" role="status">{msg}</span>}
        </>
      )}
    </section>
  );
}

function VoiceCard(props: { prefs: Prefs; setPrefs: (p: Prefs) => void; voiceOk: boolean; speaker: Speaker | null; naturalVoiceEnabled?: boolean }) {
  const [voices, setVoices] = useState<SpeechSynthesisVoice[]>([]);
  // Detectado só no aparelho: no servidor não há síntese de voz (evita diferença entre servidor e navegador).
  const [speakOk, setSpeakOk] = useState(false);
  useEffect(() => { setSpeakOk(canSpeak()); }, []);
  useEffect(() => {
    if (!canSpeak()) return;
    const upd = () => setVoices(listVoices());
    upd();
    window.speechSynthesis.addEventListener("voiceschanged", upd);
    return () => window.speechSynthesis.removeEventListener("voiceschanged", upd);
  }, []);
  const p = props.prefs;
  const set = (patch: Partial<Prefs>) => props.setPrefs({ ...p, ...patch });
  function test(patch: Partial<Prefs> = {}) {
    if (!props.speaker) return;
    props.speaker.prefs = { voiceURI: patch.voiceURI ?? p.voiceURI, rate: patch.rate ?? p.rate };
    props.speaker.test();
  }

  return (
    <section className="card">
      <h2>Voz</h2>
      <label className="switch"><span>GaDu responde falando</span><input type="checkbox" role="switch" className="sr" checked={p.voice} onChange={(e) => set({ voice: e.target.checked })} /><i className="tgl" aria-hidden="true" /></label>
      <label className="switch"><span>Enviar sozinho o que eu falar<small className="muted"> · desligado (padrão): o texto fica no campo para você revisar e enviar</small></span><input type="checkbox" role="switch" className="sr" checked={p.autoSend} onChange={(e) => set({ autoSend: e.target.checked })} /><i className="tgl" aria-hidden="true" /></label>
      <label className="switch"><span>Transcrição na nuvem<small className="muted"> · entende melhor com barulho e fala rápida. Usa o orçamento de IA (menos de 1 centavo de dólar por minuto). O áudio não é guardado</small></span><input type="checkbox" role="switch" className="sr" checked={p.cloudVoice} onChange={(e) => set({ cloudVoice: e.target.checked })} /><i className="tgl" aria-hidden="true" /></label>
      {props.naturalVoiceEnabled && <>
        <label className="switch"><span>Voz natural<small className="muted"> · começa a falar já na 1ª frase, pelo AI Gateway, e usa o orçamento de IA. Se falhar, usa a voz do aparelho.</small></span><input type="checkbox" role="switch" className="sr" checked={p.naturalVoice} onChange={(e) => set({ naturalVoice: e.target.checked, ...(e.target.checked ? { shortVoice: false } : {}) })} /><i className="tgl" aria-hidden="true" /></label>
        {p.naturalVoice && <button className="btn btn-sm" onClick={() => { void props.speaker?.announceNatural("Oi, esta é a voz natural do GaDu. Como posso ajudar?"); }}>Ouvir voz natural</button>}
      </>}
      <label className="switch"><span>Respostas faladas curtas<small className="muted"> · fala o resumo (cerca de 20 s) e o detalhe fica na tela; o briefing da manhã é sempre falado inteiro</small></span><input type="checkbox" role="switch" className="sr" checked={p.shortVoice} onChange={(e) => set({ shortVoice: e.target.checked })} /><i className="tgl" aria-hidden="true" /></label>
      <label className="switch"><span>Som ao abrir e fechar o microfone<small className="muted"> · um bipe baixo e uma vibração leve para saber quando o GaDu está ouvindo</small></span><input type="checkbox" role="switch" className="sr" checked={p.micSound} onChange={(e) => set({ micSound: e.target.checked })} /><i className="tgl" aria-hidden="true" /></label>
      <label className="switch"><span>Modo mãos-livres<small className="muted"> · volta a ouvir depois de responder e envia sozinho; só liga se você escolher</small></span><input type="checkbox" role="switch" className="sr" checked={p.handsFree} disabled={!props.voiceOk} onChange={(e) => set({ handsFree: e.target.checked })} /><i className="tgl" aria-hidden="true" /></label>
      {!props.voiceOk && <p className="muted m0">Este navegador não reconhece voz. No celular, use o Chrome (Android) ou o Safari (iPhone), ou o ditado do teclado.</p>}
      {speakOk && (
        <>
          <label htmlFor="voice" className="muted fs-sm">Voz do GaDu</label>
          <select id="voice" className="field" value={p.voiceURI} onChange={(e) => { set({ voiceURI: e.target.value }); test({ voiceURI: e.target.value }); }}>
            <option value="">Automática (a mais natural do aparelho)</option>
            {voices.map((v) => <option key={v.voiceURI} value={v.voiceURI}>{voiceLabel(v)}</option>)}
          </select>
          <label htmlFor="rate" className="row between fs-sm">
            <span className="muted">Velocidade</span><span className="tnum">{p.rate.toFixed(2).replace(".", ",")}×</span>
          </label>
          <input id="rate" type="range" min={0.7} max={1.6} step={0.05} value={p.rate} onChange={(e) => set({ rate: Number(e.target.value) })} onPointerUp={() => test()} onKeyUp={() => test()} />
          <div><button className="btn btn-sm" onClick={() => test()}>Ouvir exemplo</button></div>
          <p className="muted m0 fs-sm">
            Vozes marcadas como “natural” soam menos robóticas. Para ter mais: no iPhone, Ajustes › Acessibilidade › Conteúdo Falado › Vozes › Português (Brasil) e baixe uma voz “Aprimorada” ou “Premium”. No Android, instale as vozes do Google. No computador, o Edge tem as vozes “Online (Natural)”.
          </p>
        </>
      )}
    </section>
  );
}

type GStatus = { configured: boolean; connected: boolean; canWrite?: boolean; email: string | null };

function ConnectionsCard({ morningLink }: { morningLink: string }) {
  const [g, setG] = useState<GStatus | null>(null);
  const [err, setErr] = useState("");
  const [confirm, setConfirm] = useState(false);
  const [link, setLink] = useState(morningLink);
  const [msg, setMsg] = useState("");
  const db = supabaseBrowser();

  const load = useCallback(async () => {
    try {
      const r = await fetch("/api/google/status", { cache: "no-store" });
      if (!r.ok) throw new Error();
      setG(await r.json());
      setErr("");
    } catch {
      setErr("Não consegui ver o estado da conexão.");
    }
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function disconnect() {
    const r = await fetch("/api/google/disconnect", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: true }) });
    setConfirm(false);
    if (!r.ok) return setErr(actionFailed("desconectar"));
    void load();
  }

  async function saveLink() {
    const v = link.trim();
    if (v && !/^https:\/\/[^\s]{4,300}$/.test(v)) return setMsg("Cole um link que comece com https://");
    const { data: auth } = await db.auth.getUser();
    if (!auth.user) return;
    const { data } = await db.from("profiles").select("settings").eq("id", auth.user.id).maybeSingle();
    const settings = { ...((data?.settings as object) ?? {}), morningLink: v };
    const { error } = await db.from("profiles").update({ settings }).eq("id", auth.user.id);
    setMsg(error ? MSG.save : "Salvo. Vale a partir do próximo Começar o dia.");
  }

  return (
    <section className="card">
      <h2>Conexões</h2>
      {err && <div className="notice" role="alert">{err}</div>}
      <div className="item">
        <div className="row between">
          <span>Google · Agenda e Gmail</span>
          <span className={`mono ${g?.connected ? "c-sig" : "muted"}`}>{g === null ? "…" : g.connected ? "Conectado" : "Desconectado"}</span>
        </div>
        {g?.connected ? (
          <>
            <div className="muted fs-sm">{g.email ?? "Conta Google"}. O GaDu lê agenda e e-mails quando você pergunta. E-mail é só leitura.</div>
            {g.canWrite
              ? <div className="mono c-sig">✓ Pode criar eventos (sempre com sua confirmação)</div>
              : <div className="notice fs-sm">Para criar eventos pela voz, reconecte uma vez e marque a permissão de agenda. <a className="btn btn-sm mt-2"  href="/api/google/connect">Reconectar Google</a></div>}
            {confirm ? (
              <ConfirmCard danger icon="link" title="Desconectar o Google?" detail="O GaDu deixa de ver agenda e e-mails. Você pode conectar de novo." confirmLabel="Desconectar de vez" onConfirm={disconnect} onCancel={() => setConfirm(false)} />
            ) : (
              <div><button className="btn btn-sm" onClick={() => setConfirm(true)}>Desconectar</button></div>
            )}
          </>
        ) : g && !g.configured ? (
          <div className="muted fs-sm">Falta configurar as credenciais do Google no servidor. Siga o passo a passo que o GaDu passou.</div>
        ) : (
          <>
            <div className="muted fs-sm">Permite que o GaDu leia sua agenda e seus e-mails para responder e montar o briefing do dia. Ele não envia e-mails nem muda a agenda.</div>
            <div><a className="btn btn-pri" href="/api/google/connect">Conectar Google</a></div>
          </>
        )}
      </div>
      <div className="item">
        <label htmlFor="morning">Notícias do Começar o dia</label>
        <div className="muted fs-sm">Cole o link do Update Diário no Spotify (Compartilhar › Copiar link). Sem link, abro a busca do Spotify.</div>
        <div className="row nowrap">
          <input id="morning" className="field" inputMode="url" placeholder="https://open.spotify.com/show/…" value={link} maxLength={300} onChange={(e) => setLink(e.target.value)} />
          <button className="btn" onClick={saveLink}>Salvar</button>
        </div>
        {msg && <span className="muted" role="status">{msg}</span>}
      </div>
    </section>
  );
}

function b64ToBytes(b64: string): Uint8Array<ArrayBuffer> {
  const pad = "=".repeat((4 - (b64.length % 4)) % 4);
  const raw = atob((b64 + pad).replace(/-/g, "+").replace(/_/g, "/"));
  const out = new Uint8Array(new ArrayBuffer(raw.length));
  for (let i = 0; i < raw.length; i++) out[i] = raw.charCodeAt(i);
  return out;
}

function NotificationsCard() {
  const [support, setSupport] = useState<PushSupport | null>(null);
  const [perm, setPerm] = useState<NotificationPermission>("default");
  const [sub, setSub] = useState<PushSubscription | null>(null);
  const [briefing, setBriefing] = useState({ enabled: true, time: "07:00" });
  const [evening, setEvening] = useState({ enabled: false, time: "21:00" });
  const [investNota, setInvestNota] = useState(true);
  const [msg, setMsg] = useState("");
  const [working, setWorking] = useState(false);
  const db = supabaseBrowser();

  useEffect(() => {
    const standalone = window.matchMedia("(display-mode: standalone)").matches || (navigator as unknown as { standalone?: boolean }).standalone === true;
    const sup = pushSupport({ ua: navigator.userAgent, standalone, hasServiceWorker: "serviceWorker" in navigator, hasPushManager: "PushManager" in window, hasNotification: typeof Notification !== "undefined" });
    setSupport(sup);
    if (sup !== "ok") return;
    setPerm(Notification.permission);
    navigator.serviceWorker.ready.then((r) => r.pushManager.getSubscription()).then(setSub).catch(() => setSub(null));
  }, []);

  useEffect(() => {
    (async () => {
      const { data: auth } = await db.auth.getUser();
      if (!auth.user) return;
      const { data } = await db.from("profiles").select("settings").eq("id", auth.user.id).maybeSingle();
      const b = (data?.settings as { briefing?: { enabled?: unknown; time?: unknown } } | null)?.briefing;
      if (b) setBriefing({ enabled: b.enabled !== false, time: typeof b.time === "string" && /^\d{2}:\d{2}$/.test(b.time) ? b.time : "07:00" });
      const ev = (data?.settings as { evening?: { enabled?: unknown; time?: unknown } } | null)?.evening;
      if (ev) setEvening({ enabled: ev.enabled === true, time: typeof ev.time === "string" && /^\d{2}:\d{2}$/.test(ev.time) ? ev.time : "21:00" });
      setInvestNota((data?.settings as { investNota?: { enabled?: unknown } } | null)?.investNota?.enabled !== false);
    })();
  }, [db]);

  async function saveBriefing(next: { enabled: boolean; time: string }) {
    setBriefing(next);
    const { data: auth } = await db.auth.getUser();
    if (!auth.user) return;
    const { data } = await db.from("profiles").select("settings").eq("id", auth.user.id).maybeSingle();
    const settings = { ...((data?.settings as object) ?? {}), briefing: next };
    const { error } = await db.from("profiles").update({ settings }).eq("id", auth.user.id);
    setMsg(error ? MSG.save : next.enabled ? `Briefing todo dia às ${next.time}.` : "Briefing desligado.");
  }

  async function saveEvening(next: { enabled: boolean; time: string }) {
    setEvening(next);
    const { data: auth } = await db.auth.getUser();
    if (!auth.user) return;
    const { data } = await db.from("profiles").select("settings").eq("id", auth.user.id).maybeSingle();
    const settings = { ...((data?.settings as object) ?? {}), evening: next };
    const { error } = await db.from("profiles").update({ settings }).eq("id", auth.user.id);
    setMsg(error ? MSG.save : next.enabled ? `Revisão todo dia às ${next.time}.` : "Revisão da noite desligada.");
  }

  async function saveInvestNota(enabled: boolean) {
    setInvestNota(enabled);
    const { data: auth } = await db.auth.getUser();
    if (!auth.user) return;
    const { data } = await db.from("profiles").select("settings").eq("id", auth.user.id).maybeSingle();
    const settings = { ...((data?.settings as object) ?? {}), investNota: { enabled } };
    const { error } = await db.from("profiles").update({ settings }).eq("id", auth.user.id);
    setMsg(error ? MSG.save : enabled ? "Nota diária de investimentos ligada." : "Nota diária de investimentos desligada. Sem custo de IA para ela.");
  }

  async function enable() {
    setWorking(true);
    setMsg("");
    try {
      const p = await Notification.requestPermission();
      setPerm(p);
      if (p !== "granted") return setMsg(permissionMessage(p) ?? "");
      const key = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY;
      if (!key) return setMsg("Notificações ainda não configuradas no servidor.");
      const reg = await navigator.serviceWorker.ready;
      const s = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }));
      const j = s.toJSON();
      const device = deviceLabel(navigator.userAgent);
      const r = await fetch("/api/push", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: j.endpoint, keys: j.keys, device }) });
      if (!r.ok) return setMsg(actionFailed("salvar a inscrição"));
      setSub(s);
      if (!briefing.enabled) await saveBriefing({ ...briefing, enabled: true });
      else await saveBriefing(briefing);
      setMsg("Notificações ligadas neste aparelho.");
    } catch {
      setMsg("Não consegui ligar as notificações neste aparelho.");
    } finally {
      setWorking(false);
    }
  }

  async function disable() {
    if (!sub) return;
    await fetch("/api/push", { method: "DELETE", headers: { "content-type": "application/json" }, body: JSON.stringify({ endpoint: sub.endpoint }) });
    await sub.unsubscribe().catch(() => {});
    setSub(null);
    setMsg("Notificações desligadas neste aparelho.");
  }

  async function test() {
    const r = await fetch("/api/push/test", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ confirm: true }) });
    const j = await r.json().catch(() => ({}));
    setMsg(j.sent ? "Teste enviado. Deve chegar em segundos." : "Nenhum aparelho recebeu. Ligue as notificações de novo.");
  }

  return (
    <section className="card">
      <h2>Notificações e briefing</h2>
      {support === "install" && (
        <p className="muted m0">No iPhone, as notificações só funcionam com o GaDu instalado: no Safari, toque em Compartilhar › Adicionar à Tela de Início e abra o GaDu por lá.</p>
      )}
      {support === "ios-old" && <p className="muted m0">Para receber notificações no iPhone é preciso o iOS 16.4 ou mais novo. Atualize o sistema e abra o GaDu pela tela de início.</p>}
      {support === "no" && <p className="muted m0">Este navegador não recebe notificações. No Android, use o Chrome.</p>}
      {support === "ok" && perm === "denied" && <p className="muted m0"  role="status">{DENIED_HELP}</p>}
      {support === "ok" && perm !== "denied" && (
        sub && perm === "granted" ? (
          <div className="row">
            <span className="mono c-sig">Ligadas neste aparelho</span>
            <button className="btn btn-sm" onClick={test}>Enviar teste</button>
            <button className="link-btn" onClick={disable}>Desligar</button>
          </div>
        ) : (
          <>
            <p className="muted m0">Receba os lembretes e o briefing da manhã no celular.</p>
            <div><button className="btn btn-pri" disabled={working} onClick={enable}>{working ? "Ligando…" : "Ligar notificações"}</button></div>
          </>
        )
      )}
      <label className="switch"><span>Briefing da manhã</span><input type="checkbox" role="switch" className="sr" checked={briefing.enabled} onChange={(e) => saveBriefing({ ...briefing, enabled: e.target.checked })} /><i className="tgl" aria-hidden="true" /></label>
      {briefing.enabled && (
        <label className="row between nowrap">
          <span className="muted">Horário</span>
          <input className="field field-time" type="time" value={briefing.time} onChange={(e) => /^\d{2}:\d{2}$/.test(e.target.value) && saveBriefing({ ...briefing, time: e.target.value })} />
        </label>
      )}
      <p className="muted m0 fs-sm">Todo dia, no horário escolhido, chega um resumo da agenda, dos e-mails e um alerta (conflito, atraso). Toque nele para o GaDu começar o dia com você.</p>
      <label className="switch"><span>Revisão da noite</span><input type="checkbox" role="switch" className="sr" checked={evening.enabled} onChange={(e) => saveEvening({ ...evening, enabled: e.target.checked })} /><i className="tgl" aria-hidden="true" /></label>
      {evening.enabled && (
        <label className="row between nowrap">
          <span className="muted">Horário</span>
          <input className="field field-time" type="time" value={evening.time} onChange={(e) => /^\d{2}:\d{2}$/.test(e.target.value) && saveEvening({ ...evening, time: e.target.value })} />
        </label>
      )}
      <label className="switch"><span>Nota diária de investimentos (IA)</span><input type="checkbox" role="switch" className="sr" checked={investNota} onChange={(e) => saveInvestNota(e.target.checked)} /><i className="tgl" aria-hidden="true" /></label>
      <p className="muted m0 fs-sm">Nos dias úteis, quatro analistas de IA comentam as suas ações e fundos e um gestor resume. Entra no briefing e em Investimentos. Tem custo de IA (pequeno); desligue quando quiser.</p>
      {msg && <span className="muted" role="status">{msg}</span>}
    </section>
  );
}

/** Visual novo ou clássico: vale na hora e fica guardado neste aparelho (cookie). */
function VisualCard() {
  const [v, setV] = useState<Visual>("novo");
  useEffect(() => { setV(readVisual()); }, []);
  function pick(x: Visual) {
    applyVisual(x);
    setV(x);
  }
  return (
    <section className="card" id="visual">
      <h2>Visual</h2>
      <div className="text-opts vis-opts" role="group" aria-label="Visual do app">
        {VISUAIS.map((o) => (
          <button key={o.id} className="text-opt" aria-pressed={v === o.id} onClick={() => pick(o.id)}>
            <b>{o.label}</b>
          </button>
        ))}
      </div>
      <p className="text-sample">{VISUAIS.find((o) => o.id === v)?.hint} Vale para todas as telas deste aparelho.</p>
    </section>
  );
}

/** Tamanho do texto (UX-3): vale na hora, em todas as telas, e fica guardado neste aparelho. */
function TextSizeCard() {
  const [size, setSize] = useState<TextSize>("100");
  useEffect(() => { setSize(readTextSize()); }, []);
  function pick(t: TextSize) {
    applyTextSize(t);
    setSize(t);
  }
  return (
    <section className="card" id="texto">
      <h2>Tamanho do texto</h2>
      <div className="text-opts" role="group" aria-label="Tamanho do texto">
        {TEXT_SIZES.map((t) => (
          <button key={t.id} className="text-opt" aria-pressed={size === t.id} onClick={() => pick(t.id)}>
            <span className="aa" aria-hidden="true" style={{ fontSize: `${Math.round(18 * Number(t.id) / 100)}px` }}>Aa</span>
            <b>{t.label}</b>
          </button>
        ))}
      </div>
      <p className="text-sample">{TEXT_SIZES.find((t) => t.id === size)?.hint} Vale para todas as telas deste aparelho.</p>
    </section>
  );
}
