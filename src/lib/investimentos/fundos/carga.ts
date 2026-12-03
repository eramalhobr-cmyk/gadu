// Servidor: sugestões dos fundos da pessoa (aplicar mais, manter ou resgatar), a partir das cotas já guardadas pelo agendador.
// Nenhuma chamada à CVM aqui: só o CDI (Banco Central) e o Ibovespa (Yahoo), com cache.
import type { SessionDb } from "../../core/types.ts";
import type { Sugestao } from "../sugestoes.ts";
import { avaliarFundo, referenciaDe, type AvaliacaoFundo } from "./analise.ts";
import { carregarFundos } from "./db.ts";
import type { FundoComCotas } from "./fundos.ts";
import { carregarReferencias } from "./referencias.ts";

export const FONTE_FUNDOS = "CVM (informe diário)";
export type FundoAnalisado = Omit<FundoComCotas, "cotas"> & { cota: number | null; avaliacao: AvaliacaoFundo; ontem: AvaliacaoFundo["sinal"] | null; referencia: string; grafico: number[] };

export async function analisarFundos(fundos: readonly FundoComCotas[], consultar: typeof fetch = fetch): Promise<FundoAnalisado[]> {
  if (!fundos.length) return [];
  const refs = await carregarReferencias(fundos.map((f) => f.classe), consultar);
  return fundos.map((f) => {
    const ref = refs[referenciaDe(f.classe)] ?? null;
    const av = avaliarFundo(f.cotas, f.classe, ref);
    const ontem = f.cotas.length > 1 ? avaliarFundo(f.cotas.slice(0, -1), f.classe, ref).sinal : "sem_dados";
    const ano = f.cotas.slice(-253);
    const passo = Math.max(1, Math.ceil(ano.length / 60));
    const { cotas, ...resto } = f;
    return {
      ...resto, cota: cotas.at(-1)?.[1] ?? null, avaliacao: av, ontem: ontem === "sem_dados" ? null : ontem, referencia: ref?.nome ?? `${referenciaDe(f.classe)} (indisponível)`,
      grafico: ano.filter((_, i) => (ano.length - 1 - i) % passo === 0).map((p) => Math.round(p[1] * 1e6) / 1e6),
    };
  });
}

export function sugestaoDeFundo(f: FundoAnalisado): Sugestao {
  const av = f.avaliacao;
  const motivos = f.cotas_ate ? av.motivos.slice(0, 3) : ["Histórico em carga: as cotas da CVM chegam em alguns minutos."];
  return {
    tipo: "fundo", id: f.cnpj, nome: f.nome, acao: f.cotas_ate ? av.sinal : "sem_dados", ontem: f.ontem,
    mudou: f.ontem !== null && av.sinal !== "sem_dados" && f.ontem !== av.sinal,
    confianca: av.confianca, motivos, horario: f.cotas_ate ? `${f.cotas_ate}T21:00:00-03:00` : new Date(0).toISOString(), fonte: FONTE_FUNDOS,
  };
}

/** Fundos da pessoa já analisados, ou null se a tabela não existir ou a leitura falhar. */
export async function carregarSugestoesFundos(db: SessionDb, userId: string, opts: { consultar?: typeof fetch; bloqueado?: (t: string) => boolean } = {}): Promise<{ fundos: FundoAnalisado[]; itens: Sugestao[] } | null> {
  const todos = await carregarFundos(db, userId, true);
  if (!todos) return null;
  const bloq = opts.bloqueado ?? (() => false);
  const fundos = await analisarFundos(todos.filter((f) => !bloq(f.nome) && !bloq(f.cnpj)), opts.consultar);
  return { fundos, itens: fundos.map(sugestaoDeFundo) };
}
