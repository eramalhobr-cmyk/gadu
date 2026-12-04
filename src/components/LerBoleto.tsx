"use client";
// Ler boleto ou Pix: o que veio do "Compartilhar" do celular, um texto colado ou uma foto do código.
// Tudo é lido NO APARELHO, sem IA e sem enviar a imagem: só o resultado (nome, valor, vencimento) vai para o Financeiro.
import { useEffect, useId, useState } from "react";
import { lerNumeroBoleto, lerTexto, nomeSugerido, type Leitura } from "@/lib/finance/boleto";
import { formatBRL, parseValor } from "@/lib/finance/money";
import { MESES } from "@/lib/finance/types";
import { Field, Panel } from "./kit";

/** Onde o service worker guarda, por poucos segundos, o que chegou pelo Compartilhar (apagado assim que é lido). */
export const SHARE_CACHE = "gadu-compartilhar";

type Conta = { id: string; nome: string };
type Resp = { ok: boolean; json: Record<string, unknown> };
type Detector = { detect: (img: ImageBitmapSource) => Promise<{ rawValue: string; format: string }[]> };
type DetectorCtor = { new (o: { formats: string[] }): Detector; getSupportedFormats?: () => Promise<string[]> };

async function api(url: string, method: string, body: unknown): Promise<Resp> {
  const r = await fetch(url, { method, headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
  return { ok: r.ok, json: await r.json().catch(() => ({})) };
}

/** Lê o código de barras (ITF) ou o QR do Pix de uma imagem, com o leitor do próprio navegador (Android/Chrome). */
async function lerImagem(f: Blob): Promise<Leitura | null | "sem-leitor"> {
  const Ctor = (globalThis as unknown as { BarcodeDetector?: DetectorCtor }).BarcodeDetector;
  if (!Ctor) return "sem-leitor";
  const formatos = (await Ctor.getSupportedFormats?.().catch(() => [] as string[])) ?? [];
  const usar = ["itf", "qr_code"].filter((x) => !formatos.length || formatos.includes(x));
  if (!usar.length) return "sem-leitor";
  const bmp = await createImageBitmap(f);
  const achados = await new Ctor({ formats: usar }).detect(bmp).catch(() => []);
  for (const a of achados) {
    const r = a.format === "itf" ? lerNumeroBoleto(a.rawValue) : lerTexto(a.rawValue);
    if (r) return r;
  }
  return null;
}

/** Lê e APAGA o que o service worker guardou do Compartilhar. */
async function lerCompartilhado(): Promise<{ texto: string; arquivos: Blob[] }> {
  if (typeof caches === "undefined") return { texto: "", arquivos: [] };
  const c = await caches.open(SHARE_CACHE);
  const meta = await c.match("/compartilhar/meta").then((r) => r?.json()).catch(() => null) as { texto?: string; arquivos?: number } | null;
  const arquivos: Blob[] = [];
  for (let i = 0; i < Math.min(Number(meta?.arquivos ?? 0), 5); i++) {
    const r = await c.match(`/compartilhar/arquivo-${i}`);
    if (r) arquivos.push(await r.blob());
  }
  await caches.delete(SHARE_CACHE);
  return { texto: String(meta?.texto ?? ""), arquivos };
}

const MSG_NADA = "Não achei um boleto nem um Pix aqui. Cole a linha digitável (os números embaixo do código de barras) ou o Pix copia e cola.";

export function LerBoleto({ compartilhado, contas, onFechar, onFeito, onPdf }: { compartilhado: boolean; contas: Conta[]; onFechar: () => void; onFeito: (texto: string) => void; /** PDF (extrato ou boleto) vai para o leitor de extrato. */ onPdf?: (f: Blob) => void }) {
  const [texto, setTexto] = useState("");
  const [leitura, setLeitura] = useState<Leitura | null>(null);
  const [aviso, setAviso] = useState<string | null>(compartilhado ? "Lendo o que você compartilhou…" : null);
  const [nome, setNome] = useState("");
  const [valor, setValor] = useState("");
  const [venc, setVenc] = useState("");
  const [busy, setBusy] = useState(false);
  const listaId = useId();

  function mostrar(l: Leitura) {
    setLeitura(l);
    setAviso(null);
    setNome(nomeSugerido(l));
    setValor(l.valor ? l.valor.toFixed(2).replace(".", ",") : "");
    const hoje = new Date(Date.now() - 3 * 3_600_000).toISOString().slice(0, 10);
    setVenc(l.tipo !== "pix" && l.vencimento ? l.vencimento : hoje);
  }

  async function processar(t: string, arquivos: Blob[]) {
    const r = t ? lerTexto(t) : null;
    if (r) return mostrar(r);
    let semLeitor = false;
    for (const f of arquivos) {
      if (f.type === "application/pdf") {
        if (onPdf) { onPdf(f); return; }
        setAviso("PDF ainda não é lido sozinho. Abra o boleto, copie a linha digitável e cole aqui."); return;
      }
      if (!f.type.startsWith("image/")) continue;
      const x = await lerImagem(f).catch(() => null);
      if (x === "sem-leitor") { semLeitor = true; continue; }
      if (x) return mostrar(x);
    }
    setAviso(semLeitor ? "Este aparelho não lê código de barras em foto. Cole a linha digitável ou o Pix copia e cola." : MSG_NADA);
  }

  useEffect(() => {
    if (!compartilhado) return;
    void lerCompartilhado().then(({ texto: t, arquivos }) => {
      if (!t && !arquivos.length) { setAviso("Não chegou nada do Compartilhar. Cole o código aqui."); return; }
      if (t) setTexto(t.slice(0, 600));
      return processar(t, arquivos);
    }).catch(() => setAviso(MSG_NADA));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [compartilhado]);

  async function guardar(pago: boolean) {
    if (!leitura) return;
    const v = parseValor(valor);
    if (!v || v <= 0) { setAviso("Diga o valor."); return; }
    if (!/^\d{4}-\d{2}-\d{2}$/.test(venc)) { setAviso("Diga a data."); return; }
    const n = nome.trim().slice(0, 80) || nomeSugerido(leitura);
    const [ano, mes, dia] = venc.split("-").map(Number);
    setBusy(true);
    try {
      // Pix já pago vira gasto do dia a dia; o resto vira conta do mês do vencimento (paga ou a pagar).
      if (leitura.tipo === "pix" && pago) {
        const r = await api("/api/finance/gastos", "POST", { ano, mes, dia, valor: v, categoria: "Outros", descricao: n, meio: "pix", origem: "print" });
        if (!r.ok) throw new Error(String(r.json.message ?? ""));
        onFeito(`Gasto de ${formatBRL(v)} no Pix lançado em ${String(dia).padStart(2, "0")}/${String(mes).padStart(2, "0")}.`);
        return;
      }
      const existente = contas.find((c) => c.nome.trim().toLowerCase() === n.toLowerCase());
      let id = existente?.id;
      if (!id) {
        const r = await api("/api/finance/itens", "POST", { tipo: "despesa", nome: n, grupo: "Geral", dia, inicial: { ano, mes, valor: v, escopo: "mes" } });
        if (!r.ok) throw new Error(String(r.json.message ?? ""));
        id = String((r.json.item as { id?: string } | undefined)?.id ?? "");
      }
      if (existente || pago) {
        const r = await api(`/api/finance/itens/${id}/mes`, "PUT", { ano, mes, ...(existente ? { valor: v } : {}), ...(pago ? { pago: true } : {}), escopo: "mes" });
        if (!r.ok) throw new Error(String(r.json.message ?? ""));
      }
      onFeito(`${n}: ${formatBRL(v)} ${pago ? "marcada como paga" : `a pagar, vence ${String(dia).padStart(2, "0")}/${String(mes).padStart(2, "0")}`} em ${MESES[mes - 1]}.`);
    } catch (e) {
      setAviso((e as Error).message || "Não consegui guardar agora. Tente de novo.");
    } finally {
      setBusy(false);
    }
  }

  const rotulo = leitura?.tipo === "pix" ? "Pix" : leitura?.tipo === "convenio" ? "Conta de consumo ou tributo" : "Boleto";
  return (
    <Panel title="Ler boleto ou Pix" icon="coin" id="ler-boleto" action={<button className="btn btn-sm" onClick={onFechar}>Fechar</button>}>
      {!leitura ? (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void processar(texto, []); }}>
          <Field label="Cole a linha digitável ou o Pix copia e cola">
            <textarea className="field" rows={3} value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="23790.00000 00000.000000 …" maxLength={1000} />
          </Field>
          <div className="form-actions">
            <button className="btn btn-pri" type="submit" disabled={!texto.trim()}>Ler</button>
            <label className="btn">Foto do código
              <input className="sr" type="file" accept="image/*" capture="environment" onChange={(e) => { const f = e.target.files?.[0]; if (f) void processar("", [f]); e.target.value = ""; }} />
            </label>
          </div>
          <p className="muted small">A leitura é feita no seu aparelho. A imagem não é enviada.</p>
        </form>
      ) : (
        <form className="stack" onSubmit={(e) => { e.preventDefault(); void guardar(false); }}>
          <p><b>{rotulo}</b>{leitura.tipo === "pix" && leitura.nome ? ` para ${leitura.nome}` : ""}{leitura.tipo === "boleto" && leitura.banco ? ` · banco ${leitura.banco}` : ""}</p>
          <Field label="De quê?"><input className="field" value={nome} onChange={(e) => setNome(e.target.value)} list={listaId} maxLength={80} /></Field>
          <datalist id={listaId}>{contas.map((c) => <option key={c.id} value={c.nome} />)}</datalist>
          <div className="two">
            <Field label="Valor (R$)"><input className="field fin-num" inputMode="decimal" value={valor} onChange={(e) => setValor(e.target.value)} placeholder="0,00" /></Field>
            <Field label={leitura.tipo === "pix" ? "Data" : "Vencimento"}><input className="field" type="date" value={venc} onChange={(e) => setVenc(e.target.value)} /></Field>
          </div>
          {leitura.tipo === "convenio" && <p className="muted small">Contas de luz, água e tributos não trazem o vencimento no código. Confira a data.</p>}
          {contas.some((c) => c.nome.trim().toLowerCase() === nome.trim().toLowerCase()) && <p className="muted small">Vai pôr este valor na conta “{nome.trim()}” que você já tem.</p>}
          <div className="form-actions">
            <button className="btn btn-pri" type="submit" disabled={busy}>Guardar para pagar</button>
            <button className="btn" type="button" disabled={busy} onClick={() => void guardar(true)}>Já paguei</button>
            <button className="btn btn-sm" type="button" onClick={() => { setLeitura(null); setAviso(null); }}>Ler outro</button>
          </div>
        </form>
      )}
      {aviso && <p className="fin-warn" role="status">{aviso}</p>}
    </Panel>
  );
}
