"use client";
// Financeiro → "Importar extrato": PDF do banco, CSV ou OFX (sem IA). Foto e PDF escaneado só com a leitura por IA ligada.
import { useEffect, useRef, useState } from "react";
import { lerAnexo, type AnexoLido } from "@/lib/anexos/cliente";
import { ExtratoCard } from "./ExtratoCard";
import { Panel } from "./kit";

export function ImportarExtrato({ inicial, onFechar, onFeito }: { inicial?: Blob | null; onFechar: () => void; onFeito: (texto: string) => void }) {
  const [busy, setBusy] = useState(false);
  const [aviso, setAviso] = useState<string | null>(null);
  const [lido, setLido] = useState<AnexoLido | null>(null);
  const feito = useRef(false);

  async function ler(f: File) {
    setBusy(true);
    setAviso(null);
    const r = await lerAnexo(f);
    setBusy(false);
    if (!r.ok) return setAviso(r.message);
    if (!r.anexo.extrato || r.anexo.extrato.saidas === 0) return setAviso("Não achei gastos nesse arquivo. Para perguntar sobre ele, anexe na conversa com o GaDu (o clipe ao lado do microfone).");
    setLido(r.anexo);
  }

  // Veio do Compartilhar do celular (PDF): lê na hora, uma vez.
  useEffect(() => {
    if (!inicial || feito.current) return;
    feito.current = true;
    void ler(inicial instanceof File ? inicial : new File([inicial], "extrato.pdf", { type: inicial.type || "application/pdf" }));
  }, [inicial]);

  return (
    <Panel title="Importar extrato" icon="coin" id="importar-extrato" action={<button className="btn btn-sm" onClick={onFechar}>Fechar</button>}>
      {lido?.extrato ? (
        <ExtratoCard nome={lido.nome} extrato={lido.extrato} onFeito={onFeito} />
      ) : (
        <div className="stack">
          <p>Mande o extrato da conta ou a fatura do cartão. O GaDu mostra os gastos, avisa o que já foi lançado e você escolhe o que entra.</p>
          <div className="form-actions">
            <label className={`btn btn-pri${busy ? " busy" : ""}`} aria-disabled={busy || undefined}>
              {busy ? "Lendo…" : "Escolher arquivo"}
              <input className="sr" type="file" accept="application/pdf,.pdf,.csv,.ofx,.txt,text/csv,text/plain,image/*" disabled={busy}
                onChange={(e) => { const f = e.target.files?.[0]; if (f) void ler(f); e.target.value = ""; }} />
            </label>
          </div>
          <p className="muted small">Funciona sem IA com o PDF que o banco gera, CSV ou OFX (no app do banco, procure "Exportar extrato"). O arquivo não fica guardado.</p>
        </div>
      )}
      {aviso && <p className="fin-warn" role="status">{aviso}</p>}
    </Panel>
  );
}
