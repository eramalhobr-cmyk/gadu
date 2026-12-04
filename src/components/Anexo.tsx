"use client";
// Anexar arquivo na conversa: o botão de clipe e o chip do arquivo que vai junto com a mensagem.
import { ACEITA_ANEXO, rotuloAnexo, type AnexoLido } from "@/lib/anexos/cliente";
import { Icon } from "./ui";

export function AnexoBotao({ busy, onArquivo, className = "round" }: { busy: boolean; onArquivo: (f: File) => void; className?: string }) {
  return (
    <label className={`${className} anexo-btn${busy ? " busy" : ""}`} title="Anexar foto, PDF ou extrato" aria-disabled={busy || undefined}>
      <Icon name="clip" />
      <span className="sr">{busy ? "Lendo o arquivo…" : "Anexar arquivo"}</span>
      <input className="sr" type="file" accept={ACEITA_ANEXO} disabled={busy}
        onChange={(e) => { const f = e.target.files?.[0]; if (f) onArquivo(f); e.target.value = ""; }} />
    </label>
  );
}

export function AnexoChip({ anexo, busy, onTirar }: { anexo: AnexoLido | null; busy: boolean; onTirar: () => void }) {
  if (!anexo && !busy) return null;
  return (
    <div className="anexo-chip" role="status">
      <Icon name="clip" size={16} />
      {busy || !anexo ? <span>Lendo o arquivo…</span> : (
        <>
          <span className="grow"><b>{anexo.nome}</b> · {rotuloAnexo(anexo)}{anexo.omitidas > 0 ? " · dados bancários ocultos" : ""}</span>
          <button type="button" className="link-btn" onClick={onTirar} aria-label={`Tirar o arquivo ${anexo.nome}`}><Icon name="x" size={16} /></button>
        </>
      )}
    </div>
  );
}
