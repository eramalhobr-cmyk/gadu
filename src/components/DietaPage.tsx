"use client";
// Dieta: acompanhamento de quem usa remédio GLP-1. Celular primeiro; tudo também pela conversa ("apliquei 5 mg na coxa").
import { MSG } from "@/lib/errors";
import { useCallback, useEffect, useState, type FormEvent, type ReactNode } from "react";
import {
  alertaSintomas, conquistas, diaSP, estoqueInfo, faixaImc, imc, metaProteina, pesoAtual, progressoPeso, proximaDose, proximoLocal,
  sequencias, totaisDoDia,
} from "@/lib/dieta/calculos";
import { apagarTudo, criarMetaPeso, metaDePeso, registrar, salvarPerfil, tirarPerfil, type Resultado } from "@/lib/dieta/cliente";
import { dicaDoMomento } from "@/lib/dieta/dicas";
import type { PerfilPatch } from "@/lib/dieta/esquemas";
import {
  AVISO_ALERTA, AVISO_MEDICO, DIAS_SEMANA, DIETA_ATUALIZADA, LOCAL_NOME, REMEDIO_NOME, REMEDIOS,
  type Frequencia, type Perfil, type Remedio, type Resumo, type Via,
} from "@/lib/dieta/tipos";
import { showNotice, showUndo } from "@/lib/undo";
import { Ring } from "./charts";
import { AbaComida, AbaCorpo, AbaDoses, AbaSintomas, numero } from "./DietaAbas";
import { EmptyState, Field, ModuleScreen, Panel } from "./kit";
import styles from "./DietaPage.module.css";

type Aba = "hoje" | "doses" | "comida" | "corpo" | "sintomas" | "tratamento";
const ABAS: { id: Aba; nome: string }[] = [
  { id: "hoje", nome: "Hoje" }, { id: "doses", nome: "Remédio" }, { id: "comida", nome: "Comida" },
  { id: "corpo", nome: "Corpo" }, { id: "sintomas", nome: "Como me sinto" }, { id: "tratamento", nome: "Tratamento" },
];
const ABA_KEY = "gadu:dieta:aba";
const lerAba = (): Aba => { try { const v = localStorage.getItem(ABA_KEY); return ABAS.some((a) => a.id === v) ? (v as Aba) : "hoje"; } catch { return "hoje"; } };

export type Feito = (r: Resultado, texto: string, desfazer?: () => Promise<Resultado>) => boolean;
export type AbaProps = { r: Resumo; agora: number; fotoIa: boolean; feito: Feito };

const n1 = (v: number, c = 1) => v.toLocaleString("pt-BR", { maximumFractionDigits: c });
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const diaNome = (d: string) => DIAS_SEMANA[new Date(`${d}T12:00:00Z`).getUTCDay()];

/** `abrirDoses`: atalho "Tomei o remédio" do ícone do app; abre direto na aba Remédio. */
export function DietaPage({ abrirDoses, onAcao }: { abrirDoses?: boolean; onAcao?: () => void } = {}) {
  const [r, setR] = useState<Resumo | null>(null);
  const [agora, setAgora] = useState(() => Date.now());
  const [fotoIa, setFotoIa] = useState(false);
  const [estado, setEstado] = useState<"carregando" | "ok" | "erro" | "indisponivel">("carregando");
  const [aba, setAba] = useState<Aba>("hoje");
  const [revisao, setRevisao] = useState(0);

  useEffect(() => {
    if (abrirDoses) { setAba("doses"); onAcao?.(); } else setAba(lerAba());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  useEffect(() => {
    const atualizar = () => setRevisao((x) => x + 1);
    window.addEventListener(DIETA_ATUALIZADA, atualizar);
    return () => window.removeEventListener(DIETA_ATUALIZADA, atualizar);
  }, []);
  useEffect(() => {
    const c = new AbortController();
    void (async () => {
      try {
        const res = await fetch("/api/dieta", { cache: "no-store", signal: c.signal });
        if (res.status === 401) { window.location.href = "/login"; return; }
        if (res.status === 503) { const j = await res.json().catch(() => ({})); if ((j as { error?: string }).error === "indisponivel") { setEstado("indisponivel"); return; } }
        if (!res.ok) throw new Error("leitura");
        const j = (await res.json()) as { resumo: Resumo; fotoIa: boolean; agora: number };
        if (c.signal.aborted) return;
        setR(j.resumo);
        setFotoIa(j.fotoIa);
        setAgora(Date.now());
        setEstado("ok");
      } catch {
        if (!c.signal.aborted) setEstado((e) => (e === "ok" ? "ok" : "erro"));
      }
    })();
    return () => c.abort();
  }, [revisao]);

  const trocarAba = (a: Aba) => { setAba(a); try { localStorage.setItem(ABA_KEY, a); } catch { /* sem armazenamento */ } };
  const feito: Feito = useCallback((res, texto, desfazer) => {
    if (!res.ok) { showNotice(res.msg ?? MSG.save); return false; }
    if (desfazer) showUndo(texto, async () => { const x = await desfazer(); if (!x.ok) throw new Error(x.msg); });
    else showNotice(texto);
    return true;
  }, []);

  const fala = <>Diga <q>Apliquei 5 mg na coxa esquerda</q>, <q>Almocei arroz, feijão e frango</q> ou <q>Bebi meio litro de água</q>.</>;
  if (estado === "carregando") return <ModuleScreen title="Dieta" text={fala}><p role="status">Carregando a Dieta…</p></ModuleScreen>;
  if (estado === "indisponivel") return <ModuleScreen title="Dieta"><EmptyState title="A Dieta ainda não está disponível" text="Tente de novo mais tarde." /></ModuleScreen>;
  if (estado === "erro" || !r) {
    return (
      <ModuleScreen title="Dieta">
        <EmptyState title="Não consegui abrir a Dieta" action={<button className="btn" onClick={() => { setEstado("carregando"); setRevisao((x) => x + 1); }}>Tentar de novo</button>} />
      </ModuleScreen>
    );
  }
  if (!r.perfil) return <ModuleScreen title="Dieta" text={fala}><Comeco feito={feito} /></ModuleScreen>;

  const props: AbaProps = { r, agora, fotoIa, feito };
  return (
    <ModuleScreen title="Dieta" text={fala}>
      {alertaSintomas(r.sintomas, agora) && <div className={styles.alerta} role="alert"><b>Atenção.</b> {AVISO_ALERTA}</div>}
      <div className={styles.abas} role="tablist" aria-label="Partes da Dieta">
        {ABAS.map((a) => (
          <button key={a.id} type="button" role="tab" id={`dieta-aba-${a.id}`} aria-selected={aba === a.id} aria-controls="dieta-painel" className={styles.aba} onClick={() => trocarAba(a.id)}>{a.nome}</button>
        ))}
      </div>
      <div id="dieta-painel" role="tabpanel" aria-labelledby={`dieta-aba-${aba}`}>
        {aba === "hoje" && <AbaHoje {...props} irPara={trocarAba} />}
        {aba === "doses" && <AbaDoses {...props} />}
        {aba === "comida" && <AbaComida {...props} />}
        {aba === "corpo" && <AbaCorpo {...props} />}
        {aba === "sintomas" && <AbaSintomas {...props} />}
        {aba === "tratamento" && <AbaTratamento {...props} perfil={r.perfil} />}
      </div>
      <p className={`${styles.mut} ${styles.pequeno}`}>{AVISO_MEDICO}</p>
    </ModuleScreen>
  );
}

// ----- Começo (liga a Dieta) ----------------------------------------------------------------------------------
function Comeco({ feito }: { feito: Feito }) {
  const [remedio, setRemedio] = useState<Remedio | null>(null);
  const [nome, setNome] = useState("");
  const [manipulado, setManipulado] = useState(false);
  const [via, setVia] = useState<Via>("injecao");
  const [freq, setFreq] = useState<Frequencia>("semanal");
  const [dose, setDose] = useState("");
  const [dia, setDia] = useState<string>(String(new Date().getDay()));
  const [hora, setHora] = useState("09:00");
  const [peso, setPeso] = useState("");
  const [altura, setAltura] = useState("");
  const [meta, setMeta] = useState("");
  const [salvando, setSalvando] = useState(false);

  const escolher = (x: Remedio) => { setRemedio(x); if (x === "liraglutida") setFreq("diaria"); };
  async function ligar(e: FormEvent) {
    e.preventDefault();
    if (!remedio || salvando) return;
    setSalvando(true);
    const pesoN = numero(peso);
    const p: PerfilPatch = {
      remedio, nome_comercial: nome.trim() || null, manipulado, via, frequencia: freq,
      dose_mg: numero(dose), dia_semana: freq === "semanal" ? Number(dia) : null, hora_lembrete: hora || null, lembrete_ativo: Boolean(hora),
      altura_cm: numero(altura), peso_inicial_kg: pesoN, peso_meta_kg: numero(meta), inicio: diaSP(Date.now()),
    };
    const res = await salvarPerfil(p);
    if (res.ok && pesoN) await registrar("medidas", { peso_kg: pesoN });
    setSalvando(false);
    feito(res, "Dieta ligada.");
  }
  return (
    <>
      <Panel title="Ligar a Dieta" icon="heart">
        <p>Para quem usa remédio como tirzepatida ou semaglutida, inclusive manipulado. O GaDu lembra a dose, soma proteína e água e mostra a sua evolução.</p>
        <p className={styles.mut}>Seus dados de saúde ficam só na sua conta. Você pode exportar ou apagar tudo quando quiser.</p>
      </Panel>
      <Panel title="Seu tratamento" icon="check">
        <form className={styles.form} onSubmit={ligar}>
          <fieldset className={`${styles.form} ${styles.limpo}`}>
            <legend>Qual remédio você usa?</legend>
            <div className={styles.chips}>
              {REMEDIOS.map((x) => <button key={x} type="button" className={styles.chip} aria-pressed={remedio === x} onClick={() => escolher(x)}>{REMEDIO_NOME[x]}</button>)}
            </div>
          </fieldset>
          <div className={styles.form2}>
            <Field label="Nome na caixa (opcional)"><input value={nome} maxLength={40} onChange={(e) => setNome(e.target.value)} placeholder="Como está na caixa" /></Field>
            <Field label="Dose atual (mg)"><input inputMode="decimal" value={dose} onChange={(e) => setDose(e.target.value)} placeholder="Ex.: 2,5" /></Field>
          </div>
          <label className={styles.linha}><input type="checkbox" checked={manipulado} onChange={(e) => setManipulado(e.target.checked)} /> É manipulado</label>
          <div className={styles.chips} role="group" aria-label="Como você toma">
            <button type="button" className={styles.chip} aria-pressed={via === "injecao"} onClick={() => setVia("injecao")}>Injeção</button>
            <button type="button" className={styles.chip} aria-pressed={via === "oral"} onClick={() => { setVia("oral"); setFreq("diaria"); }}>Comprimido</button>
            <button type="button" className={styles.chip} aria-pressed={freq === "semanal"} onClick={() => setFreq("semanal")}>Uma vez por semana</button>
            <button type="button" className={styles.chip} aria-pressed={freq === "diaria"} onClick={() => setFreq("diaria")}>Todo dia</button>
          </div>
          <div className={styles.form2}>
            {freq === "semanal" && (
              <Field label="Dia da dose">
                <select value={dia} onChange={(e) => setDia(e.target.value)}>{DIAS_SEMANA.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
              </Field>
            )}
            <Field label="Hora do lembrete"><input type="time" value={hora} onChange={(e) => setHora(e.target.value)} /></Field>
            <Field label="Peso hoje (kg)"><input inputMode="decimal" value={peso} onChange={(e) => setPeso(e.target.value)} placeholder="Ex.: 92,5" /></Field>
            <Field label="Altura (cm)"><input inputMode="numeric" value={altura} onChange={(e) => setAltura(e.target.value)} placeholder="Ex.: 170" /></Field>
            <Field label="Peso-alvo (kg, opcional)"><input inputMode="decimal" value={meta} onChange={(e) => setMeta(e.target.value)} /></Field>
          </div>
          <button className="btn btn-pri" disabled={!remedio || salvando}>{salvando ? "Ligando…" : "Ligar a Dieta"}</button>
          <p className={`${styles.mut} ${styles.pequeno}`}>{AVISO_MEDICO}</p>
        </form>
      </Panel>
    </>
  );
}

// ----- Hoje ------------------------------------------------------------------------------------------------------
function AbaHoje({ r, agora, feito, irPara }: AbaProps & { irPara: (a: Aba) => void }) {
  const p = r.perfil!;
  const hoje = diaSP(agora);
  const t = totaisDoDia(r.refeicoes, r.agua, hoje);
  const mp = metaProteina(p, r.medidas);
  const prox = proximaDose(p, r.doses, agora);
  const local = proximoLocal(r.doses);
  const est = estoqueInfo(p, r.estoque, r.doses, agora);
  const seq = sequencias(r, agora);
  const dica = dicaDoMomento(r, agora);
  const pct = (v: number, m: number | null) => (m ? Math.min(100, Math.round((v / m) * 100)) : null);
  const [gravando, setGravando] = useState(false);

  async function dose() {
    if (!p.dose_mg || gravando) return;
    setGravando(true);
    const res = await registrar("doses", { dose_mg: p.dose_mg, local: p.via === "oral" ? null : local });
    setGravando(false);
    feito(res, "Dose registrada.", res.id ? () => import("@/lib/dieta/cliente").then((c) => c.apagarRegistro("doses", res.id!)) : undefined);
  }
  async function agua(ml: number) {
    const res = await registrar("agua", { ml });
    feito(res, `${ml} ml de água.`, res.id ? () => import("@/lib/dieta/cliente").then((c) => c.apagarRegistro("agua", res.id!)) : undefined);
  }
  const textoDose = !prox ? "Registre a primeira dose." : prox.atrasada ? `Atrasada desde ${diaNome(prox.dia)}, ${ddmm(prox.dia)}.` : prox.hoje ? (prox.jaTomouHoje ? "Dose de hoje registrada." : "Hoje é dia de dose.") : `${diaNome(prox.dia)}, ${ddmm(prox.dia)}. Em ${prox.diasAte} dia${prox.diasAte === 1 ? "" : "s"}.`;

  return (
    <div className={styles.grade}>
      <Panel title="Próxima dose" icon="bell">
        <p className={styles.grande}>{textoDose}</p>
        {p.via !== "oral" && <p className={styles.mut}>Local sugerido: {LOCAL_NOME[local]}.</p>}
        <div className={styles.linha}>
          {p.dose_mg && !(prox?.jaTomouHoje) && <button className="btn btn-pri" disabled={gravando} onClick={() => void dose()}>Registrar {n1(p.dose_mg, 2)} mg agora</button>}
          <button className="btn" onClick={() => irPara("doses")}>Outra dose ou local</button>
        </div>
        {est?.repor && <p className={styles.aviso} role="status">Restam {est.restante} dose{est.restante === 1 ? "" : "s"}. Hora de repor o remédio.</p>}
      </Panel>
      <Panel title="Metas de hoje" icon="target">
        <div className={styles.metas}>
          <Ring pct={pct(t.proteina, mp)} label="Proteína" sub={mp ? `${n1(t.proteina, 0)} de ${mp} g` : "Registre o peso"} size={72} />
          <Ring pct={pct(t.agua, p.agua_ml_meta)} label="Água" sub={`${n1(t.agua / 1000, 2)} de ${n1(p.agua_ml_meta / 1000, 2)} L`} size={72} />
          <Ring pct={pct(t.fibra, p.fibra_g_meta)} label="Fibra" sub={`${n1(t.fibra, 0)} de ${p.fibra_g_meta} g`} size={72} />
        </div>
        <p className={styles.mut}>{t.calorias} kcal{p.calorias_meta ? ` de ${p.calorias_meta}` : ""} em {t.refeicoes} refeiç{t.refeicoes === 1 ? "ão" : "ões"}.</p>
      </Panel>
      <Panel title="Água" icon="plus">
        <div className={styles.chips}>
          {[200, 300, 500].map((ml) => <button key={ml} type="button" className={styles.chip} onClick={() => void agua(ml)}>+ {ml} ml</button>)}
        </div>
      </Panel>
      <Panel title="Comida" icon="plus">
        <p>Tire foto do prato ou escreva o que comeu.</p>
        <div className={styles.linha}><button className="btn btn-pri" onClick={() => irPara("comida")}>Registrar refeição</button></div>
      </Panel>
      <Panel title="Dica" icon="book"><p>{dica.texto}</p></Panel>
      <Panel title="Sequências" icon="target">
        <ul className={styles.lista}>
          <li><span>Dias registrando</span><b>{seq.registro}</b></li>
          <li><span>Água na meta</span><b>{seq.agua}</b></li>
          <li><span>Proteína na meta</span><b>{seq.proteina}</b></li>
          {p.frequencia === "semanal" && <li><span>Semanas de dose em dia</span><b>{seq.doses}</b></li>}
        </ul>
      </Panel>
      <Panel title="Conquistas" icon="target" className={styles.largo}>
        <div className={styles.conquistas}>
          {conquistas(r, agora).map((c) => (
            <div key={c.id} className={styles.conquista} data-feito={c.feito}>
              <b>{c.titulo}</b>
              <div className={`${styles.mut} ${styles.pequeno}`}>{c.feito ? "Conquistada" : c.detalhe}</div>
            </div>
          ))}
        </div>
      </Panel>
    </div>
  );
}

// ----- Tratamento ------------------------------------------------------------------------------------------------
function Campo({ label, children }: { label: string; children: ReactNode }) { return <Field label={label}>{children}</Field>; }

function AbaTratamento({ r, agora, feito, perfil }: AbaProps & { perfil: Perfil }) {
  const [f, setF] = useState(() => ({
    remedio: perfil.remedio, nome: perfil.nome_comercial ?? "", manipulado: perfil.manipulado, via: perfil.via, freq: perfil.frequencia,
    dose: perfil.dose_mg ? String(perfil.dose_mg).replace(".", ",") : "", dia: perfil.dia_semana === null ? "" : String(perfil.dia_semana),
    hora: perfil.hora_lembrete ?? "", lembrete: perfil.lembrete_ativo, inicio: perfil.inicio ?? "", altura: perfil.altura_cm ? String(perfil.altura_cm) : "",
    pesoIni: perfil.peso_inicial_kg ? String(perfil.peso_inicial_kg).replace(".", ",") : "", meta: perfil.peso_meta_kg ? String(perfil.peso_meta_kg).replace(".", ",") : "",
    prot: String(perfil.proteina_g_kg).replace(".", ","), agua: String(perfil.agua_ml_meta), fibra: String(perfil.fibra_g_meta), cal: perfil.calorias_meta ? String(perfil.calorias_meta) : "",
    medico: perfil.medico ?? "",
  }));
  const [salvando, setSalvando] = useState(false);
  const [temMeta, setTemMeta] = useState<boolean | null>(null);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) => setF((x) => ({ ...x, [k]: e.target.value }));
  useEffect(() => { void metaDePeso().then((m) => setTemMeta(Boolean(m))); }, []);

  async function salvar(e: FormEvent) {
    e.preventDefault();
    setSalvando(true);
    const p: PerfilPatch = {
      remedio: f.remedio, nome_comercial: f.nome.trim() || null, manipulado: f.manipulado, via: f.via, frequencia: f.freq,
      dose_mg: numero(f.dose), dia_semana: f.freq === "semanal" && f.dia !== "" ? Number(f.dia) : null, hora_lembrete: f.hora || null, lembrete_ativo: f.lembrete,
      inicio: f.inicio || null, altura_cm: numero(f.altura), peso_inicial_kg: numero(f.pesoIni), peso_meta_kg: numero(f.meta),
      proteina_g_kg: numero(f.prot) ?? 1.2, agua_ml_meta: numero(f.agua) ?? 2000, fibra_g_meta: numero(f.fibra) ?? 25, calorias_meta: numero(f.cal), medico: f.medico.trim() || null,
    };
    const res = await salvarPerfil(p);
    setSalvando(false);
    feito(res, "Tratamento salvo.");
  }
  const prog = progressoPeso(perfil, r.medidas);
  const v = imc(pesoAtual(r.medidas), perfil.altura_cm);
  async function meta() {
    const inicial = prog?.atual ?? perfil.peso_inicial_kg;
    if (!inicial || !perfil.peso_meta_kg) { showNotice("Defina o peso-alvo e registre o peso antes."); return; }
    const res = await criarMetaPeso(inicial, perfil.peso_meta_kg);
    if (feito(res, "Meta criada em Metas. O peso da Dieta entra nela daqui em diante.")) setTemMeta(true);
  }
  async function desligar() {
    if (!window.confirm("Desligar a Dieta? Seus registros ficam guardados e voltam quando você ligar de novo.")) return;
    feito(await tirarPerfil(), "Dieta desligada.");
  }
  async function apagar() {
    if (!window.confirm("Apagar TODA a Dieta? Doses, refeições, peso, fotos e o tratamento somem para sempre.")) return;
    if (!window.confirm("Tem certeza? Isso não tem volta.")) return;
    feito(await apagarTudo(), "Dieta apagada.");
  }
  const hoje = diaSP(agora);
  const de = new Date(Date.parse(`${hoje}T12:00:00Z`) - 89 * 86_400_000).toISOString().slice(0, 10);

  return (
    <div className={styles.grade}>
      <Panel title="Seu tratamento" icon="gear">
        <form className={styles.form} onSubmit={salvar}>
          <div className={styles.form2}>
            <Campo label="Remédio">
              <select value={f.remedio} onChange={(e) => setF((x) => ({ ...x, remedio: e.target.value as Remedio }))}>{REMEDIOS.map((x) => <option key={x} value={x}>{REMEDIO_NOME[x]}</option>)}</select>
            </Campo>
            <Campo label="Nome na caixa"><input value={f.nome} maxLength={40} onChange={set("nome")} /></Campo>
            <Campo label="Dose atual (mg)"><input inputMode="decimal" value={f.dose} onChange={set("dose")} /></Campo>
            <Campo label="Como toma">
              <select value={f.via} onChange={(e) => setF((x) => ({ ...x, via: e.target.value as Via }))}><option value="injecao">Injeção</option><option value="oral">Comprimido</option></select>
            </Campo>
            <Campo label="Frequência">
              <select value={f.freq} onChange={(e) => setF((x) => ({ ...x, freq: e.target.value as Frequencia }))}><option value="semanal">Uma vez por semana</option><option value="diaria">Todo dia</option></select>
            </Campo>
            {f.freq === "semanal" && (
              <Campo label="Dia da dose">
                <select value={f.dia} onChange={set("dia")}><option value="">Sem dia fixo</option>{DIAS_SEMANA.map((d, i) => <option key={d} value={i}>{d}</option>)}</select>
              </Campo>
            )}
            <Campo label="Hora do lembrete"><input type="time" value={f.hora} onChange={set("hora")} /></Campo>
            <Campo label="Começou em"><input type="date" value={f.inicio} onChange={set("inicio")} /></Campo>
            <Campo label="Médico (opcional)"><input value={f.medico} maxLength={80} onChange={set("medico")} /></Campo>
          </div>
          <label className={styles.linha}><input type="checkbox" checked={f.manipulado} onChange={(e) => setF((x) => ({ ...x, manipulado: e.target.checked }))} /> É manipulado</label>
          <label className={styles.linha}><input type="checkbox" checked={f.lembrete} onChange={(e) => setF((x) => ({ ...x, lembrete: e.target.checked }))} /> Lembrete da dose no celular</label>
          <h3>Corpo e metas do dia</h3>
          <div className={styles.form2}>
            <Campo label="Altura (cm)"><input inputMode="numeric" value={f.altura} onChange={set("altura")} /></Campo>
            <Campo label="Peso inicial (kg)"><input inputMode="decimal" value={f.pesoIni} onChange={set("pesoIni")} /></Campo>
            <Campo label="Peso-alvo (kg)"><input inputMode="decimal" value={f.meta} onChange={set("meta")} /></Campo>
            <Campo label="Proteína (g por kg)"><input inputMode="decimal" value={f.prot} onChange={set("prot")} /></Campo>
            <Campo label="Água por dia (ml)"><input inputMode="numeric" value={f.agua} onChange={set("agua")} /></Campo>
            <Campo label="Fibra por dia (g)"><input inputMode="numeric" value={f.fibra} onChange={set("fibra")} /></Campo>
            <Campo label="Calorias por dia (opcional)"><input inputMode="numeric" value={f.cal} onChange={set("cal")} /></Campo>
          </div>
          <p className={`${styles.mut} ${styles.pequeno}`}>Combine as metas com o seu médico ou nutricionista. O padrão de proteína é 1,2 g por kg.</p>
          <button className="btn btn-pri" disabled={salvando}>{salvando ? "Salvando…" : "Salvar"}</button>
        </form>
      </Panel>
      <div className={styles.form}>
        <Panel title="Resumo" icon="target">
          <ul className={styles.lista}>
            <li><span>Peso atual</span><b>{prog ? `${n1(prog.atual)} kg` : "Sem registro"}</b></li>
            {prog && <li><span>Desde o início</span><b>{prog.perdido >= 0 ? `-${n1(prog.perdido)} kg (${n1(prog.pct)}%)` : `+${n1(-prog.perdido)} kg`}</b></li>}
            {v && <li><span>IMC</span><b>{n1(v)} · {faixaImc(v)}</b></li>}
          </ul>
          {temMeta === false && perfil.peso_meta_kg && <button className="btn" onClick={() => void meta()}>Acompanhar o peso em Metas</button>}
          {temMeta && <p className={styles.mut}>O peso também entra na sua meta de peso, em Metas.</p>}
        </Panel>
        <Panel title="Relatório para o médico" icon="book">
          <p>PDF com doses, peso, medidas, sintomas e alimentação dos últimos 90 dias.</p>
          <a className="btn btn-pri" href={`/api/dieta/relatorio?de=${de}&ate=${hoje}`} download>Baixar PDF</a>
        </Panel>
        <Panel title="Seus dados" icon="lock">
          <p className={styles.mut}>Só você vê. Nada da Dieta vai para relatórios de erro.</p>
          <div className={styles.linha}>
            <a className="btn" href="/api/dieta/exportar" download>Exportar tudo</a>
            <button className="btn" onClick={() => void desligar()}>Desligar a Dieta</button>
            <button className={`btn ${styles.perigo}`} onClick={() => void apagar()}>Apagar tudo</button>
          </div>
        </Panel>
      </div>
    </div>
  );
}
