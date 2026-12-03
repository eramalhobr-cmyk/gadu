"use client";
// Abas da Dieta: Remédio (doses, rodízio, curva, estoque), Comida (foto, texto, favoritos), Corpo (peso, medidas, fotos)
// e Como me sinto (sintomas e atividade). Tudo grava pelas rotas /api/dieta com a sessão da pessoa.
import { MSG } from "@/lib/errors";
import { useMemo, useRef, useState, type FormEvent } from "react";
import {
  curvaNivel, diaSP, estoqueInfo, faixaImc, imc, metaProteina, minutosSemana, pesoAtual, pesos, progressoPeso, proximoLocal,
  refeicaoPorHora, ritmoSemanal, sintomasPorDiaDaDose, somaDias, totaisDoDia, usoDosLocais,
} from "@/lib/dieta/calculos";
import { apagarRegistro, avisarDieta, mudarRefeicao, registrar, type Resultado } from "@/lib/dieta/cliente";
import type { EstimativaRefeicao } from "@/lib/dieta/foto-ia";
import { reduzirFoto } from "@/lib/dieta/imagem";
import {
  ANGULO_NOME, ANGULOS, ATIVIDADE_NOME, ATIVIDADES, INTENSIDADE_NOME, LOCAIS, LOCAL_NOME, REFEICAO_NOME, REFEICOES, SINTOMA_NOME, SINTOMAS,
  type Angulo, type Atividade, type Foto, type Local, type Refeicao, type RefeicaoReg, type Sintoma, type TipoRegistro,
} from "@/lib/dieta/tipos";
import { showNotice } from "@/lib/undo";
import { Bars, Ring } from "./charts";
import type { AbaProps } from "./DietaPage";
import { EmptyState, Field, Panel } from "./kit";
import styles from "./DietaPage.module.css";

/** "92,5" ou "92.5" → 92.5; vazio ou inválido → null. */
export function numero(v: string): number | null {
  const t = v.trim().replace(/\s/g, "").replace(",", ".");
  if (!t) return null;
  const x = Number(t);
  return Number.isFinite(x) ? x : null;
}
const n1 = (v: number, c = 1) => v.toLocaleString("pt-BR", { maximumFractionDigits: c });
const ddmm = (d: string) => `${d.slice(8, 10)}/${d.slice(5, 7)}`;
const quando = (iso: string) => new Date(iso).toLocaleString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit", hour: "2-digit", minute: "2-digit" });
const real = (v: number) => v.toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
/** datetime-local (horário de Brasília) → ISO com fuso. Vazio → undefined (= agora). */
const isoSP = (v: string) => (v ? `${v}:00-03:00` : undefined);
const desfazer = (tipo: TipoRegistro, res: Resultado) => (res.id ? () => apagarRegistro(tipo, res.id!) : undefined);

async function apagarComDesfazer(feito: AbaProps["feito"], tipo: TipoRegistro, item: { id: string } & Record<string, unknown>, texto: string) {
  const { id, url: _u, ...dados } = item;
  const res = await apagarRegistro(tipo, id);
  feito(res, texto, () => registrar(tipo, Object.fromEntries(Object.entries(dados).filter(([, v]) => v !== null && v !== undefined))));
}

/** Linha simples em SVG (peso, curva do remédio). Nome acessível com os números. */
function Linha({ pontos, alvo, marcaX, rotulo, fmt }: { pontos: { x: string; y: number }[]; alvo?: number | null; marcaX?: string; rotulo: string; fmt: (v: number) => string }) {
  if (pontos.length < 2) return null;
  const W = 320, H = 140, P = 24;
  const ys = pontos.map((p) => p.y).concat(alvo ? [alvo] : []);
  const min = Math.min(...ys), max = Math.max(...ys);
  const span = max - min || 1;
  const x = (i: number) => P + (i * (W - 2 * P)) / (pontos.length - 1);
  const y = (v: number) => H - P - ((v - min) / span) * (H - 2 * P);
  const d = pontos.map((p, i) => `${i ? "L" : "M"}${x(i).toFixed(1)},${y(p.y).toFixed(1)}`).join(" ");
  const iMarca = marcaX ? pontos.findIndex((p) => p.x === marcaX) : -1;
  return (
    <svg className={styles.grafico} viewBox={`0 0 ${W} ${H}`} role="img" aria-label={`${rotulo}: de ${fmt(pontos[0].y)} em ${ddmm(pontos[0].x)} a ${fmt(pontos[pontos.length - 1].y)} em ${ddmm(pontos[pontos.length - 1].x)}`}>
      <line className={styles.eixo} x1={P} y1={H - P} x2={W - P} y2={H - P} />
      {alvo ? <line className={styles.alvo} x1={P} x2={W - P} y1={y(alvo)} y2={y(alvo)} /> : null}
      {iMarca >= 0 && <line className={styles.hoje} x1={x(iMarca)} x2={x(iMarca)} y1={P / 2} y2={H - P} />}
      <path className={styles.serie} d={d} />
      <text x={P} y={H - 6}>{ddmm(pontos[0].x)}</text>
      <text x={W - P} y={H - 6} textAnchor="end">{ddmm(pontos[pontos.length - 1].x)}</text>
      <text x={P} y={12}>{fmt(max)}</text>
      <text x={P} y={H - P - 4}>{fmt(min)}</text>
    </svg>
  );
}

// ----- Remédio -------------------------------------------------------------------------------------------------
export function AbaDoses({ r, agora, feito }: AbaProps) {
  const p = r.perfil!;
  const sugerido = proximoLocal(r.doses);
  const uso = usoDosLocais(r.doses);
  const [local, setLocal] = useState<Local>(sugerido);
  const [dose, setDose] = useState(p.dose_mg ? String(p.dose_mg).replace(".", ",") : "");
  const [hora, setHora] = useState("");
  const [obs, setObs] = useState("");
  const [compra, setCompra] = useState({ doses: "4", preco: "", mg: "" });
  const curva = curvaNivel(p, r.doses, agora);
  const est = estoqueInfo(p, r.estoque, r.doses, agora);
  const oral = p.via === "oral";

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const mg = numero(dose);
    if (!mg) { showNotice("Informe a dose em mg."); return; }
    const res = await registrar("doses", { dose_mg: mg, local: oral ? null : local, ...(hora ? { aplicada_em: isoSP(hora) } : {}), ...(obs.trim() ? { observacao: obs.trim() } : {}) });
    if (feito(res, "Dose registrada.", desfazer("doses", res))) { setHora(""); setObs(""); }
  }
  async function salvarCompra(e: FormEvent) {
    e.preventDefault();
    const doses = numero(compra.doses);
    if (!doses) return;
    const res = await registrar("estoque", { doses: Math.round(doses), preco: numero(compra.preco), dose_mg: numero(compra.mg) });
    if (feito(res, "Compra registrada.", desfazer("estoque", res))) setCompra({ doses: "4", preco: "", mg: "" });
  }
  return (
    <div className={styles.grade}>
      <Panel title="Registrar dose" icon="check">
        <form className={styles.form} onSubmit={salvar}>
          <div className={styles.form2}>
            <Field label="Dose (mg)"><input inputMode="decimal" value={dose} onChange={(e) => setDose(e.target.value)} /></Field>
            <Field label="Quando (vazio = agora)"><input type="datetime-local" value={hora} onChange={(e) => setHora(e.target.value)} /></Field>
          </div>
          {!oral && (
            <fieldset className={styles.limpo}>
              <legend>Local da aplicação</legend>
              <div className={styles.corpo}>
                {LOCAIS.map((l) => {
                  const u = uso.get(l);
                  return (
                    <button key={l} type="button" aria-pressed={local === l} className={l === sugerido ? styles.sugerido : undefined} onClick={() => setLocal(l)}>
                      {LOCAL_NOME[l]}
                      <small>{l === sugerido ? "Sugerido agora" : u ? `Última: ${ddmm(diaSP(u.ultimo))}` : "Ainda não usado"}</small>
                    </button>
                  );
                })}
              </div>
            </fieldset>
          )}
          <Field label="Observação (opcional)"><input value={obs} maxLength={200} onChange={(e) => setObs(e.target.value)} /></Field>
          <button className="btn btn-pri">Registrar dose</button>
        </form>
      </Panel>
      <Panel title="Remédio no corpo (estimativa)" icon="target">
        {curva ? (
          <>
            <p>Agora: cerca de <b>{n1(curva.agora, 1)} mg</b>. Meia-vida de uns {n1(curva.meiaVida, 1)} dias.</p>
            <Linha pontos={curva.pontos.map((x) => ({ x: x.dia, y: x.nivel }))} marcaX={diaSP(agora)} rotulo="Remédio estimado no corpo" fmt={(v) => `${n1(v, 1)} mg`} />
            <p className={`${styles.mut} ${styles.pequeno}`}>Desenho calculado pela meia-vida da bula. Não é exame. A linha laranja é hoje; à direita, a próxima semana sem nova dose.</p>
          </>
        ) : <EmptyState title="Sem curva ainda" text={p.remedio === "outro" ? "Para outro remédio, o GaDu não estima a curva." : "Registre a primeira dose."} />}
      </Panel>
      <Panel title="Estoque" icon="coin">
        {est ? (
          <ul className={styles.lista}>
            <li><span>Doses restantes</span><b>{est.restante}</b></li>
            {est.acabaEm && <li><span>Acaba por volta de</span><b>{ddmm(est.acabaEm)}</b></li>}
            {est.custoMes !== null && <li><span>Custo médio por mês</span><b>{real(est.custoMes)}</b></li>}
            <li><span>Gasto registrado</span><b>{real(est.custoTotal)}</b></li>
          </ul>
        ) : <p className={styles.mut}>Registre a compra para o GaDu avisar quando repor.</p>}
        {est?.repor && <p className={styles.aviso} role="status">Hora de repor o remédio.</p>}
        <form className={styles.form} onSubmit={salvarCompra}>
          <div className={styles.form2}>
            <Field label="Doses compradas"><input inputMode="numeric" value={compra.doses} onChange={(e) => setCompra({ ...compra, doses: e.target.value })} /></Field>
            <Field label="Preço (R$, opcional)"><input inputMode="decimal" value={compra.preco} onChange={(e) => setCompra({ ...compra, preco: e.target.value })} /></Field>
            <Field label="Dose (mg, opcional)"><input inputMode="decimal" value={compra.mg} onChange={(e) => setCompra({ ...compra, mg: e.target.value })} /></Field>
          </div>
          <button className="btn">Registrar compra</button>
        </form>
      </Panel>
      <Panel title="Doses registradas" icon="calendar">
        {r.doses.length ? (
          <ul className={styles.lista}>
            {r.doses.slice(0, 20).map((d) => (
              <li key={d.id}>
                <div><b>{n1(Number(d.dose_mg), 2)} mg</b> · {quando(d.aplicada_em)}{d.local ? <div className={styles.mut}>{LOCAL_NOME[d.local]}</div> : null}</div>
                <button className="btn" aria-label={`Apagar dose de ${quando(d.aplicada_em)}`} onClick={() => void apagarComDesfazer(feito, "doses", d, "Dose apagada.")}>Apagar</button>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="Nenhuma dose ainda" phrase="Apliquei 2,5 mg na barriga" />}
        {r.estoque.length > 0 && (
          <>
            <h3>Compras</h3>
            <ul className={styles.lista}>
              {r.estoque.slice(0, 10).map((e) => (
                <li key={e.id}>
                  <div>{ddmm(e.comprado_em)} · {e.doses} doses{e.preco ? ` · ${real(Number(e.preco))}` : ""}</div>
                  <button className="btn" aria-label={`Apagar compra de ${ddmm(e.comprado_em)}`} onClick={() => void apagarComDesfazer(feito, "estoque", e, "Compra apagada.")}>Apagar</button>
                </li>
              ))}
            </ul>
          </>
        )}
      </Panel>
    </div>
  );
}

// ----- Comida ---------------------------------------------------------------------------------------------------
type Rascunho = { descricao: string; refeicao: Refeicao; calorias: string; proteina: string; carbo: string; gordura: string; fibra: string; origem: "foto" | "texto" | "favorito" | "manual" };
const vazio = (agora: number): Rascunho => ({ descricao: "", refeicao: refeicaoPorHora(agora), calorias: "", proteina: "", carbo: "", gordura: "", fibra: "", origem: "texto" });
const deEstimativa = (e: EstimativaRefeicao, agora: number): Rascunho => ({
  descricao: e.descricao, refeicao: e.refeicao ?? refeicaoPorHora(agora), calorias: String(e.calorias), proteina: n1(e.proteina_g), carbo: n1(e.carbo_g), gordura: n1(e.gordura_g), fibra: n1(e.fibra_g), origem: "foto",
});

export function AbaComida({ r, agora, fotoIa, feito }: AbaProps) {
  const [ras, setRas] = useState<Rascunho>(() => vazio(agora));
  const [previa, setPrevia] = useState<string | null>(null);
  const [estimando, setEstimando] = useState(false);
  const [confianca, setConfianca] = useState<string | null>(null);
  const [dica, setDica] = useState("");
  const [favorito, setFavorito] = useState(false);
  const arquivo = useRef<HTMLInputElement>(null);
  const foto = useRef<Blob | null>(null);
  const hoje = diaSP(agora);
  const t = totaisDoDia(r.refeicoes, r.agua, hoje);
  const mp = metaProteina(r.perfil, r.medidas);
  const favoritos = useMemo(() => {
    const vistos = new Set<string>();
    return r.refeicoes.filter((x) => x.favorito && !vistos.has(x.descricao.toLowerCase()) && vistos.add(x.descricao.toLowerCase())).slice(0, 12);
  }, [r.refeicoes]);
  const dias = useMemo(() => Array.from({ length: 7 }, (_, i) => somaDias(hoje, i - 6)), [hoje]);
  const set = (k: keyof Rascunho) => (e: { target: { value: string } }) => setRas((x) => ({ ...x, [k]: e.target.value }));

  async function escolherFoto(f: File | undefined) {
    if (!f) return;
    try {
      const b = await reduzirFoto(f);
      foto.current = b;
      setPrevia(URL.createObjectURL(b));
      setConfianca(null);
    } catch {
      showNotice("Não consegui abrir essa foto. Tente outra.");
    }
  }
  async function estimar() {
    if (!foto.current || estimando) return;
    setEstimando(true);
    try {
      const fd = new FormData();
      fd.append("foto", foto.current, "prato.jpg");
      if (dica.trim()) fd.append("dica", dica.trim());
      const res = await fetch("/api/dieta/foto-refeicao", { method: "POST", body: fd });
      const j = (await res.json().catch(() => ({}))) as { estimativa?: EstimativaRefeicao; message?: string };
      if (!res.ok || !j.estimativa) { showNotice(j.message ?? "Não consegui estimar agora. Escreva o que comeu."); return; }
      setRas(deEstimativa(j.estimativa, agora));
      setConfianca(j.estimativa.confianca);
    } catch {
      showNotice(MSG.offlineDo);
    } finally {
      setEstimando(false);
    }
  }
  function limpar() {
    setRas(vazio(Date.now()));
    setPrevia(null);
    setConfianca(null);
    setDica("");
    setFavorito(false);
    foto.current = null;
    if (arquivo.current) arquivo.current.value = "";
  }
  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!ras.descricao.trim()) { showNotice("Escreva o que comeu."); return; }
    const res = await registrar("refeicoes", {
      descricao: ras.descricao.trim().slice(0, 200), refeicao: ras.refeicao, origem: ras.origem, favorito,
      calorias: numero(ras.calorias) === null ? null : Math.round(numero(ras.calorias)!), proteina_g: numero(ras.proteina), carbo_g: numero(ras.carbo), gordura_g: numero(ras.gordura), fibra_g: numero(ras.fibra),
    });
    if (feito(res, "Refeição registrada.", desfazer("refeicoes", res))) limpar();
  }
  async function repetir(f: RefeicaoReg) {
    const res = await registrar("refeicoes", { descricao: f.descricao, refeicao: refeicaoPorHora(Date.now()), origem: "favorito", calorias: f.calorias, proteina_g: f.proteina_g, carbo_g: f.carbo_g, gordura_g: f.gordura_g, fibra_g: f.fibra_g });
    feito(res, `${f.descricao} registrado.`, desfazer("refeicoes", res));
  }
  async function alternarFavorito(f: RefeicaoReg) {
    const res = await mudarRefeicao(f.id, { favorito: !f.favorito });
    feito(res, f.favorito ? "Tirado dos favoritos." : "Salvo nos favoritos.");
  }
  const deHoje = r.refeicoes.filter((x) => diaSP(x.comido_em) === hoje);
  const anteriores = r.refeicoes.filter((x) => diaSP(x.comido_em) !== hoje && diaSP(x.comido_em) >= dias[0]);

  return (
    <div className={styles.grade}>
      <Panel title="Registrar refeição" icon="plus">
        <form className={styles.form} onSubmit={salvar}>
          {fotoIa && (
            <div className={styles.form}>
              <input ref={arquivo} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void escolherFoto(e.target.files?.[0])} />
              <div className={styles.linha}>
                <button type="button" className="btn btn-pri" onClick={() => arquivo.current?.click()}>{previa ? "Trocar foto" : "Foto do prato"}</button>
                {previa && <button type="button" className="btn" disabled={estimando} onClick={() => void estimar()}>{estimando ? "Estimando…" : "Estimar pela foto"}</button>}
              </div>
              {previa && (
                <>
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={previa} alt="Foto do prato" className={styles.previa} />
                  <Field label="Dica para a estimativa (opcional)"><input value={dica} maxLength={200} onChange={(e) => setDica(e.target.value)} placeholder="Ex.: 150 g de frango, arroz integral" /></Field>
                  <p className={`${styles.mut} ${styles.pequeno}`}>A foto não fica guardada. Usa o seu orçamento de IA.</p>
                </>
              )}
              {confianca && <p className={styles.aviso} role="status">Estimativa com confiança {confianca === "alta" ? "alta" : confianca === "media" ? "média" : "baixa"}. Confira e ajuste antes de salvar.</p>}
            </div>
          )}
          <Field label="O que você comeu"><input value={ras.descricao} maxLength={200} onChange={set("descricao")} placeholder="Ex.: arroz, feijão e frango grelhado" /></Field>
          <div className={styles.chips} role="group" aria-label="Refeição">
            {REFEICOES.map((x) => <button key={x} type="button" className={styles.chip} aria-pressed={ras.refeicao === x} onClick={() => setRas({ ...ras, refeicao: x })}>{REFEICAO_NOME[x]}</button>)}
          </div>
          <div className={styles.form2}>
            <Field label="Proteína (g)"><input inputMode="decimal" value={ras.proteina} onChange={set("proteina")} /></Field>
            <Field label="Calorias"><input inputMode="numeric" value={ras.calorias} onChange={set("calorias")} /></Field>
            <Field label="Fibra (g)"><input inputMode="decimal" value={ras.fibra} onChange={set("fibra")} /></Field>
            <Field label="Carboidrato (g)"><input inputMode="decimal" value={ras.carbo} onChange={set("carbo")} /></Field>
            <Field label="Gordura (g)"><input inputMode="decimal" value={ras.gordura} onChange={set("gordura")} /></Field>
          </div>
          <label className={styles.linha}><input type="checkbox" checked={favorito} onChange={(e) => setFavorito(e.target.checked)} /> Salvar nos favoritos</label>
          <div className={styles.linha}>
            <button className="btn btn-pri">Salvar refeição</button>
            {(previa || ras.descricao) && <button type="button" className="btn" onClick={limpar}>Limpar</button>}
          </div>
          <p className={`${styles.mut} ${styles.pequeno}`}>Pela conversa, o GaDu estima os números: diga <q>Jantei uma omelete de 3 ovos com salada</q>.</p>
        </form>
      </Panel>
      <Panel title="Hoje" icon="target">
        <p><b>{n1(t.proteina, 0)} g</b> de proteína{mp ? ` de ${mp} g` : ""} · <b>{n1(t.fibra, 0)} g</b> de fibra · <b>{t.calorias}</b> kcal</p>
        {favoritos.length > 0 && (
          <>
            <h3>Favoritos</h3>
            <div className={styles.chips}>{favoritos.map((f) => <button key={f.id} type="button" className={styles.chip} onClick={() => void repetir(f)}>+ {f.descricao}</button>)}</div>
          </>
        )}
        {deHoje.length ? (
          <ul className={styles.lista}>
            {deHoje.map((x) => <ItemRefeicao key={x.id} x={x} onFav={() => void alternarFavorito(x)} onApagar={() => void apagarComDesfazer(feito, "refeicoes", x, "Refeição apagada.")} />)}
          </ul>
        ) : <EmptyState title="Nada registrado hoje" phrase="Almocei arroz, feijão e frango" />}
      </Panel>
      <Panel title="Proteína nos últimos 7 dias" icon="target">
        <Bars data={dias.map((d) => ({ label: ddmm(d), value: totaisDoDia(r.refeicoes, [], d).proteina }))} label="Proteína por dia" fmt={(v) => `${n1(v, 0)} g`} />
      </Panel>
      {anteriores.length > 0 && (
        <Panel title="Dias anteriores" icon="calendar">
          <ul className={styles.lista}>
            {anteriores.slice(0, 30).map((x) => <ItemRefeicao key={x.id} x={x} onFav={() => void alternarFavorito(x)} onApagar={() => void apagarComDesfazer(feito, "refeicoes", x, "Refeição apagada.")} />)}
          </ul>
        </Panel>
      )}
    </div>
  );
}
function ItemRefeicao({ x, onFav, onApagar }: { x: RefeicaoReg; onFav: () => void; onApagar: () => void }) {
  return (
    <li>
      <div>
        <b>{REFEICAO_NOME[x.refeicao]}</b> · {x.descricao}
        <div className={`${styles.mut} ${styles.pequeno}`}>{quando(x.comido_em)}{x.proteina_g !== null ? ` · ${n1(Number(x.proteina_g), 0)} g prot.` : ""}{x.calorias !== null ? ` · ${x.calorias} kcal` : ""}{x.origem === "foto" ? " · pela foto" : ""}</div>
      </div>
      <div className={styles.linha}>
        <button className="btn" aria-pressed={x.favorito} aria-label={x.favorito ? `Tirar ${x.descricao} dos favoritos` : `Salvar ${x.descricao} nos favoritos`} onClick={onFav}>{x.favorito ? "Favorito" : "Favoritar"}</button>
        <button className="btn" aria-label={`Apagar ${x.descricao}`} onClick={onApagar}>Apagar</button>
      </div>
    </li>
  );
}

// ----- Corpo ----------------------------------------------------------------------------------------------------
export function AbaCorpo({ r, agora, feito }: AbaProps) {
  const p = r.perfil!;
  const [m, setM] = useState({ peso: "", cintura: "", quadril: "", peito: "", braco: "", coxa: "", dia: "" });
  const [mais, setMais] = useState(false);
  const [angulo, setAngulo] = useState<Angulo>("frente");
  const [enviando, setEnviando] = useState(false);
  const arquivo = useRef<HTMLInputElement>(null);
  const hoje = diaSP(agora);
  const prog = progressoPeso(p, r.medidas);
  const atual = pesoAtual(r.medidas);
  const v = imc(atual, p.altura_cm);
  const ritmo = ritmoSemanal(r.medidas, hoje);
  const serie = pesos(r.medidas).slice(-60);
  const set = (k: keyof typeof m) => (e: { target: { value: string } }) => setM((x) => ({ ...x, [k]: e.target.value }));

  async function salvar(e: FormEvent) {
    e.preventDefault();
    const dados = { peso_kg: numero(m.peso), cintura_cm: numero(m.cintura), quadril_cm: numero(m.quadril), peito_cm: numero(m.peito), braco_cm: numero(m.braco), coxa_cm: numero(m.coxa) };
    if (Object.values(dados).every((x) => x === null)) { showNotice("Informe ao menos uma medida."); return; }
    const res = await registrar("medidas", { ...Object.fromEntries(Object.entries(dados).filter(([, x]) => x !== null)), ...(m.dia ? { medido_em: m.dia } : {}) });
    if (feito(res, "Medida registrada.", desfazer("medidas", res))) setM({ peso: "", cintura: "", quadril: "", peito: "", braco: "", coxa: "", dia: "" });
  }
  async function enviarFoto(f: File | undefined) {
    if (!f || enviando) return;
    setEnviando(true);
    try {
      const b = await reduzirFoto(f, 1440, 0.85);
      const fd = new FormData();
      fd.append("foto", b, "foto.jpg");
      fd.append("angulo", angulo);
      const res = await fetch("/api/dieta/fotos", { method: "POST", body: fd });
      const j = (await res.json().catch(() => ({}))) as { message?: string };
      if (!res.ok) showNotice(j.message ?? "Não consegui guardar a foto.");
      else { showNotice("Foto guardada."); avisarDieta(); }
    } catch {
      showNotice("Não consegui enviar a foto. Tente de novo.");
    } finally {
      setEnviando(false);
      if (arquivo.current) arquivo.current.value = "";
    }
  }
  async function apagarFoto(f: Foto) {
    if (!window.confirm("Apagar esta foto? Isso não tem volta.")) return;
    const res = await fetch(`/api/dieta/fotos/${encodeURIComponent(f.id)}`, { method: "DELETE" }).catch(() => null);
    if (res?.ok) { showNotice("Foto apagada."); avisarDieta(); } else showNotice("Não consegui apagar a foto.");
  }
  const fotos = [...r.fotos].sort((a, b) => a.tirada_em.localeCompare(b.tirada_em));
  const doAngulo = fotos.filter((f) => f.angulo === angulo && f.url);
  const primeira = doAngulo[0], ultima = doAngulo[doAngulo.length - 1];

  return (
    <div className={styles.grade}>
      <Panel title="Peso e medidas" icon="plus">
        <form className={styles.form} onSubmit={salvar}>
          <div className={styles.form2}>
            <Field label="Peso (kg)"><input inputMode="decimal" value={m.peso} onChange={set("peso")} placeholder={atual ? n1(atual) : "Ex.: 88,4"} /></Field>
            <Field label="Dia (vazio = hoje)"><input type="date" value={m.dia} max={hoje} onChange={set("dia")} /></Field>
          </div>
          {mais ? (
            <div className={styles.form2}>
              <Field label="Cintura (cm)"><input inputMode="decimal" value={m.cintura} onChange={set("cintura")} /></Field>
              <Field label="Quadril (cm)"><input inputMode="decimal" value={m.quadril} onChange={set("quadril")} /></Field>
              <Field label="Peito (cm)"><input inputMode="decimal" value={m.peito} onChange={set("peito")} /></Field>
              <Field label="Braço (cm)"><input inputMode="decimal" value={m.braco} onChange={set("braco")} /></Field>
              <Field label="Coxa (cm)"><input inputMode="decimal" value={m.coxa} onChange={set("coxa")} /></Field>
            </div>
          ) : <button type="button" className="btn" onClick={() => setMais(true)}>Medidas do corpo</button>}
          <button className="btn btn-pri">Registrar</button>
        </form>
      </Panel>
      <Panel title="Evolução" icon="target">
        {prog ? (
          <>
            <div className={styles.linha}>
              {prog.pctMeta !== null && <Ring pct={prog.pctMeta} label="Até o peso-alvo" sub={`Faltam ${n1(prog.faltam ?? 0)} kg`} size={76} />}
              <ul className={`${styles.lista} ${styles.cresce}`}>
                <li><span>Agora</span><b>{n1(prog.atual)} kg</b></li>
                <li><span>Início</span><b>{n1(prog.inicial)} kg</b></li>
                <li><span>Diferença</span><b>{prog.perdido >= 0 ? `-${n1(prog.perdido)} kg (${n1(prog.pct)}%)` : `+${n1(-prog.perdido)} kg`}</b></li>
                {ritmo !== null && <li><span>Ritmo</span><b>{n1(ritmo)} kg por semana</b></li>}
                {v && <li><span>IMC</span><b>{n1(v)} · {faixaImc(v)}</b></li>}
              </ul>
            </div>
            <Linha pontos={serie.map((x) => ({ x: x.dia, y: x.kg }))} alvo={p.peso_meta_kg} rotulo="Peso" fmt={(x) => `${n1(x)} kg`} />
          </>
        ) : <EmptyState title="Sem peso ainda" phrase="Pesei 88,4 hoje" />}
      </Panel>
      <Panel title="Fotos de antes e depois" icon="user">
        <div className={styles.chips} role="group" aria-label="Ângulo">
          {ANGULOS.map((a) => <button key={a} type="button" className={styles.chip} aria-pressed={angulo === a} onClick={() => setAngulo(a)}>{ANGULO_NOME[a]}</button>)}
        </div>
        <input ref={arquivo} type="file" accept="image/*" capture="environment" hidden onChange={(e) => void enviarFoto(e.target.files?.[0])} />
        <div className={`${styles.linha} ${styles.acima}`}>
          <button className="btn btn-pri" disabled={enviando} onClick={() => arquivo.current?.click()}>{enviando ? "Enviando…" : "Tirar ou escolher foto"}</button>
        </div>
        <p className={`${styles.mut} ${styles.pequeno}`}>As fotos ficam numa pasta privada. Só você vê.</p>
        {primeira && ultima && primeira.id !== ultima.id && (
          <div className={styles.compara}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <figure><img src={primeira.url!} alt={`Antes, ${ddmm(primeira.tirada_em)}`} /><figcaption className={styles.mut}>Antes · {ddmm(primeira.tirada_em)}</figcaption></figure>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <figure><img src={ultima.url!} alt={`Depois, ${ddmm(ultima.tirada_em)}`} /><figcaption className={styles.mut}>Depois · {ddmm(ultima.tirada_em)}</figcaption></figure>
          </div>
        )}
        {fotos.length > 0 && (
          <div className={`${styles.fotos} ${styles.acima}`}>
            {[...fotos].reverse().map((f) => (
              <figure key={f.id}>
                {/* eslint-disable-next-line @next/next/no-img-element */}
                {f.url ? <img src={f.url} alt={`${ANGULO_NOME[f.angulo]}, ${ddmm(f.tirada_em)}`} loading="lazy" /> : <div className={styles.mut}>Foto indisponível</div>}
                <figcaption><span>{ddmm(f.tirada_em)} · {ANGULO_NOME[f.angulo]}</span><button className="btn" aria-label={`Apagar foto de ${ddmm(f.tirada_em)}`} onClick={() => void apagarFoto(f)}>Apagar</button></figcaption>
              </figure>
            ))}
          </div>
        )}
      </Panel>
      <Panel title="Histórico" icon="calendar">
        {r.medidas.length ? (
          <ul className={styles.lista}>
            {r.medidas.slice(0, 30).map((x) => (
              <li key={x.id}>
                <div><b>{ddmm(x.medido_em)}</b> · {[x.peso_kg ? `${n1(Number(x.peso_kg))} kg` : "", x.cintura_cm ? `cintura ${n1(Number(x.cintura_cm))}` : "", x.quadril_cm ? `quadril ${n1(Number(x.quadril_cm))}` : "", x.peito_cm ? `peito ${n1(Number(x.peito_cm))}` : "", x.braco_cm ? `braço ${n1(Number(x.braco_cm))}` : "", x.coxa_cm ? `coxa ${n1(Number(x.coxa_cm))}` : ""].filter(Boolean).join(" · ")}</div>
                <button className="btn" aria-label={`Apagar medida de ${ddmm(x.medido_em)}`} onClick={() => void apagarComDesfazer(feito, "medidas", x, "Medida apagada.")}>Apagar</button>
              </li>
            ))}
          </ul>
        ) : <p className={styles.mut}>Nenhuma medida ainda.</p>}
      </Panel>
    </div>
  );
}

// ----- Como me sinto (sintomas e atividade) ---------------------------------------------------------------------
const COMUNS: Sintoma[] = ["nausea", "prisao_ventre", "diarreia", "azia", "cansaco", "falta_apetite", "dor_cabeca", "vomito"];
export function AbaSintomas({ r, agora, feito }: AbaProps) {
  const [sintoma, setSintoma] = useState<Sintoma | null>(null);
  const [intensidade, setIntensidade] = useState<1 | 2 | 3>(1);
  const [obs, setObs] = useState("");
  const [ativ, setAtiv] = useState<{ tipo: Atividade; minutos: string; intensidade: 1 | 2 | 3 }>({ tipo: "caminhada", minutos: "30", intensidade: 2 });
  const porDia = sintomasPorDiaDaDose(r.sintomas, r.doses);
  const recentes = r.sintomas.filter((s) => diaSP(s.sentido_em) >= somaDias(diaSP(agora), -13));
  const min = minutosSemana(r.atividades, agora);

  async function salvarSintoma(e: FormEvent) {
    e.preventDefault();
    if (!sintoma) { showNotice("Escolha o sintoma."); return; }
    const res = await registrar("sintomas", { sintoma, intensidade, ...(obs.trim() ? { observacao: obs.trim() } : {}) });
    if (feito(res, intensidade === 3 ? "Registrado. Se não passar, procure seu médico." : "Sintoma registrado.", desfazer("sintomas", res))) { setSintoma(null); setIntensidade(1); setObs(""); }
  }
  async function salvarAtividade(e: FormEvent) {
    e.preventDefault();
    const minutos = numero(ativ.minutos);
    if (!minutos) return;
    const res = await registrar("atividades", { tipo: ativ.tipo, minutos: Math.round(minutos), intensidade: ativ.intensidade });
    feito(res, "Atividade registrada.", desfazer("atividades", res));
  }
  return (
    <div className={styles.grade}>
      <Panel title="Como você está?" icon="heart">
        <form className={styles.form} onSubmit={salvarSintoma}>
          <div className={styles.chips} role="group" aria-label="Sintoma">
            {[...COMUNS, ...SINTOMAS.filter((s) => !COMUNS.includes(s))].map((s) => <button key={s} type="button" className={styles.chip} aria-pressed={sintoma === s} onClick={() => setSintoma(s)}>{SINTOMA_NOME[s]}</button>)}
          </div>
          <div className={styles.chips} role="group" aria-label="Intensidade">
            {([1, 2, 3] as const).map((i) => <button key={i} type="button" className={styles.chip} aria-pressed={intensidade === i} onClick={() => setIntensidade(i)}>{INTENSIDADE_NOME[i]}</button>)}
          </div>
          <Field label="Observação (opcional)"><input value={obs} maxLength={200} onChange={(e) => setObs(e.target.value)} /></Field>
          <button className="btn btn-pri" disabled={!sintoma}>Registrar</button>
        </form>
      </Panel>
      <Panel title="Depois da dose" icon="target">
        {porDia.some((x) => x > 0) ? (
          <>
            <Bars data={porDia.map((v, i) => ({ label: i === 0 ? "Dia" : `+${i}`, value: v }))} label="Sintomas por dia depois da dose" fmt={(v) => String(v)} destaque={porDia.indexOf(Math.max(...porDia))} />
            <p className={`${styles.mut} ${styles.pequeno}`}>Quantos sintomas aparecem em cada dia depois da aplicação. Mostre ao seu médico.</p>
          </>
        ) : <p className={styles.mut}>Registre sintomas e doses para ver em que dia eles aparecem.</p>}
      </Panel>
      <Panel title="Últimos 14 dias" icon="calendar">
        {recentes.length ? (
          <ul className={styles.lista}>
            {recentes.map((s) => (
              <li key={s.id}>
                <div><b>{SINTOMA_NOME[s.sintoma]}</b> · {INTENSIDADE_NOME[s.intensidade]}<div className={`${styles.mut} ${styles.pequeno}`}>{quando(s.sentido_em)}{s.observacao ? ` · ${s.observacao}` : ""}</div></div>
                <button className="btn" aria-label={`Apagar ${SINTOMA_NOME[s.sintoma]}`} onClick={() => void apagarComDesfazer(feito, "sintomas", s, "Sintoma apagado.")}>Apagar</button>
              </li>
            ))}
          </ul>
        ) : <EmptyState title="Nenhum sintoma registrado" phrase="Estou um pouco enjoado" />}
      </Panel>
      <Panel title="Atividade" icon="plus">
        <p><b>{min} min</b> nos últimos 7 dias.</p>
        <form className={styles.form} onSubmit={salvarAtividade}>
          <div className={styles.form2}>
            <Field label="Atividade"><select value={ativ.tipo} onChange={(e) => setAtiv({ ...ativ, tipo: e.target.value as Atividade })}>{ATIVIDADES.map((a) => <option key={a} value={a}>{ATIVIDADE_NOME[a]}</option>)}</select></Field>
            <Field label="Minutos"><input inputMode="numeric" value={ativ.minutos} onChange={(e) => setAtiv({ ...ativ, minutos: e.target.value })} /></Field>
            <Field label="Intensidade"><select value={ativ.intensidade} onChange={(e) => setAtiv({ ...ativ, intensidade: Number(e.target.value) as 1 | 2 | 3 })}>{([1, 2, 3] as const).map((i) => <option key={i} value={i}>{INTENSIDADE_NOME[i]}</option>)}</select></Field>
          </div>
          <button className="btn">Registrar atividade</button>
        </form>
        {r.atividades.length > 0 && (
          <ul className={styles.lista}>
            {r.atividades.slice(0, 10).map((a) => (
              <li key={a.id}>
                <div>{ATIVIDADE_NOME[a.tipo]} · {a.minutos} min<div className={`${styles.mut} ${styles.pequeno}`}>{quando(a.feito_em)}</div></div>
                <button className="btn" aria-label={`Apagar ${ATIVIDADE_NOME[a.tipo]}`} onClick={() => void apagarComDesfazer(feito, "atividades", a, "Atividade apagada.")}>Apagar</button>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
