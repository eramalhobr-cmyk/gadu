"use client";
// Extrato lido (sem IA, ou com IA se ligada) → a pessoa confere e lança os gastos no Financeiro.
// Provável duplicado (mesmo valor, data a até 1 dia) e entradas vêm desmarcados. Nada é gravado sem o toque em "Lançar".
import { useMemo, useState } from "react";
import type { ExtratoProposto, LinhaProposta } from "@/lib/anexos/montar";
import { formatBRL } from "@/lib/finance/money";
import { ehAConfirmar, semMarca } from "@/lib/finance/a-confirmar";
import { CATEGORIAS } from "@/lib/finance/types";

const dataCurta = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`;

export function ExtratoCard({ nome, extrato, onFeito }: { nome: string; extrato: ExtratoProposto; onFeito?: (texto: string) => void }) {
  const saidas = useMemo(() => extrato.linhas.map((l, i) => ({ ...l, i })).filter((l) => l.sentido === "saida"), [extrato]);
  const [marc, setMarc] = useState<Record<number, boolean>>(() => Object.fromEntries(saidas.map((l) => [l.i, l.lancar])));
  const [cat, setCat] = useState<Record<number, string>>(() => Object.fromEntries(saidas.map((l) => [l.i, l.categoria])));
  const [estado, setEstado] = useState<"aberto" | "enviando" | "feito">("aberto");
  const [aviso, setAviso] = useState<string | null>(null);
  const [todas, setTodas] = useState(false);
  const escolhidas = saidas.filter((l) => marc[l.i] && !(estado === "feito"));
  const total = Math.round(escolhidas.reduce((s, l) => s + l.valor * 100, 0)) / 100;
  const visiveis = todas ? saidas : saidas.slice(0, 8);

  async function lancar() {
    if (!escolhidas.length) return;
    setEstado("enviando");
    setAviso(null);
    let ok = 0;
    const falhas: LinhaProposta[] = [];
    for (const l of escolhidas) {
      const [ano, mes, dia] = l.data.split("-").map(Number);
      const r = await fetch("/api/finance/gastos", {
        method: "POST", headers: { "content-type": "application/json" },
        body: JSON.stringify({ ano, mes, dia, valor: l.valor, categoria: cat[l.i] ?? l.categoria, descricao: l.descricao, meio: l.meio, origem: "extrato" }),
      }).catch(() => null);
      if (r?.ok) { ok++; setMarc((m) => ({ ...m, [l.i]: false })); } else falhas.push(l);
    }
    const txt = `${ok} ${ok === 1 ? "gasto lançado" : "gastos lançados"} no Financeiro${falhas.length ? `. ${falhas.length} não entraram: tente de novo.` : "."}`;
    setEstado(falhas.length ? "aberto" : "feito");
    setAviso(txt);
    if (ok) { onFeito?.(txt); window.dispatchEvent(new Event("gadu:financeiro-mudou")); }
  }

  return (
    <div className="card extrato-card" aria-label={`Extrato ${nome}`}>
      <p className="extrato-top"><b>Extrato lido</b> · {nome}</p>
      <p className="muted small">
        {extrato.saidas} {extrato.saidas === 1 ? "saída" : "saídas"} ({formatBRL(extrato.totalSaidas)})
        {extrato.entradas > 0 && ` · ${extrato.entradas} ${extrato.entradas === 1 ? "entrada fica" : "entradas ficam"} de fora`}
        {extrato.duplicados > 0 && ` · ${extrato.duplicados} já ${extrato.duplicados === 1 ? "parece lançada" : "parecem lançadas"}`}
      </p>
      <ul className="extrato-lista">
        {visiveis.map((l) => (
          <li key={l.i} className={l.duplicado ? "dup" : undefined}>
            <label className="extrato-l">
              <input type="checkbox" checked={Boolean(marc[l.i])} disabled={estado !== "aberto"} onChange={(e) => setMarc((m) => ({ ...m, [l.i]: e.target.checked }))} />
              <span className="grow">
                <span className="t">{semMarca(l.descricao)}</span>
                <span className="s">{dataCurta(l.data)}{l.duplicado ? " · já lançado?" : ""}{ehAConfirmar(l.descricao) ? " · a confirmar" : ""}</span>
              </span>
              <span className="fin-num">{formatBRL(l.valor)}</span>
            </label>
            <select className="field extrato-cat" aria-label={`Categoria de ${semMarca(l.descricao)}`} value={cat[l.i]} disabled={estado !== "aberto"} onChange={(e) => setCat((c) => ({ ...c, [l.i]: e.target.value }))}>
              {CATEGORIAS.map((c) => <option key={c} value={c}>{c}</option>)}
            </select>
          </li>
        ))}
      </ul>
      {saidas.length > 8 && <button type="button" className="link-btn" onClick={() => setTodas(!todas)}>{todas ? "Mostrar menos" : `Ver as ${saidas.length} saídas`}</button>}
      {estado !== "feito" && (
        <div className="form-actions">
          <button type="button" className="btn btn-pri" disabled={estado !== "aberto" || !escolhidas.length} onClick={() => void lancar()}>
            {estado === "enviando" ? "Lançando…" : escolhidas.length ? `Lançar ${escolhidas.length} · ${formatBRL(total)}` : "Escolha o que lançar"}
          </button>
        </div>
      )}
      {aviso && <p className="muted small" role="status">{aviso}</p>}
      <p className="muted small">Sem categoria conhecida, o gasto entra em Outros “a confirmar”. O arquivo não fica guardado.</p>
    </div>
  );
}
