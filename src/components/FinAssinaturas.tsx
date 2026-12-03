"use client";

import { useEffect, useState } from "react";
import type { ResumoAssinaturas } from "@/lib/finance/assinaturas";
import { formatBRL } from "@/lib/finance/money";
import { EmptyState, Panel } from "./kit";
import { Icon } from "./ui";

const juntar = (xs: string[]) => (xs.length <= 1 ? xs.join("") : `${xs.slice(0, -1).join(", ")} e ${xs[xs.length - 1]}`);

/** Assinaturas e aumentos escondidos (contas fixas + dia a dia dos últimos 6 meses). Recarrega quando o mês muda de versão. */
export function FinAssinaturas({ versao }: { versao: unknown }) {
  const [a, setA] = useState<ResumoAssinaturas | null>(null);
  const [erro, setErro] = useState(false);
  useEffect(() => {
    const c = new AbortController();
    fetch("/api/finance/assinaturas", { cache: "no-store", signal: c.signal })
      .then((r) => (r.ok ? r.json() : Promise.reject(new Error(String(r.status)))))
      .then((j: { assinaturas: ResumoAssinaturas }) => { setA(j.assinaturas); setErro(false); })
      .catch(() => { if (!c.signal.aborted) setErro(true); });
    return () => c.abort();
  }, [versao]);

  if (erro && !a) return null; // painel extra: se falhar, não atrapalha a tela de contas
  return (
    <Panel title="Assinaturas" icon="history" id="fin-assinaturas">
      {!a ? <p className="muted">Procurando assinaturas…</p> : a.itens.length === 0 ? (
        <EmptyState icon="history" title="Nenhuma assinatura encontrada" text="Ponha Netflix, Spotify e parecidos no grupo Assinaturas, ou lance como gasto. O GaDu avisa quando o preço subir." phrase="Quanto gasto com assinaturas?" />
      ) : (
        <>
          <p><b className="fin-num">{formatBRL(a.totalMensal)}</b> por mês · <span className="fin-num">{formatBRL(a.totalAno)}</span> por ano</p>
          {a.aumentos.map((x) => (
            <p key={x.id} className="fin-warn" role="note"><Icon name="bell" size={16} />{x.nome} subiu de {formatBRL(x.aumento!.de)} para {formatBRL(x.aumento!.para)} (+{x.aumento!.pct}%).</p>
          ))}
          {a.repetidos.map((r) => (
            <p key={r.tipo} className="fin-warn" role="note"><Icon name="spark" size={16} />Você paga {r.nomes.length} serviços de {r.rotulo}: {juntar(r.nomes)} ({formatBRL(r.total)} por mês juntos).</p>
          ))}
          <div className="rows">
            {a.itens.map((x) => (
              <div className="fin-cat" key={x.id}>
                <div className="grow"><span>{x.nome}</span><div className="muted small">{x.origem === "conta" ? "Conta fixa" : `No dia a dia, ${x.meses} ${x.meses === 1 ? "mês" : "meses"}`}</div></div>
                <span className="fin-num">{formatBRL(x.valor)}</span>
              </div>
            ))}
          </div>
          <p className="muted small">Lido das contas e dos gastos dos últimos 6 meses. Diga: “quanto gasto com assinaturas?”</p>
        </>
      )}
    </Panel>
  );
}
