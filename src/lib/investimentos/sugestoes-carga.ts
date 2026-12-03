// Servidor: monta as "Sugestões de hoje" com os papéis da própria pessoa (Minha lista) ou, com a lista vazia, os Acompanhados.
// Só símbolos públicos saem para o provedor de cotações. Nada é gravado: o cálculo é refeito a cada pedido (cache de 15 min no fetch).
import type { SessionDb } from "../core/types.ts";
import { carregarSinais } from "./analise.ts";
import { carregarLista } from "./lista-db.ts";
import { ordenarSugestoes, sugestaoDeAcao, type Sugestao } from "./sugestoes.ts";
import { ativosDoGrupo } from "./universo.ts";

export type SugestoesAcoes = { base: "lista" | "acompanhados"; itens: Sugestao[]; indisponiveis: string[] };
type Opts = { lista: boolean; brapiToken?: string; consultar?: typeof fetch; bloqueado?: (t: string) => boolean };

export async function carregarSugestoesAcoes(db: SessionDb, userId: string, opts: Opts): Promise<SugestoesAcoes> {
  const bloq = opts.bloqueado ?? (() => false);
  const lista = opts.lista ? await carregarLista(db, userId) : null;
  const daLista = (lista ?? []).filter((i) => !bloq(i.ticker) && !bloq(i.nome));
  const base = daLista.length ? "lista" : "acompanhados";
  const ativos = daLista.length ? daLista : ativosDoGrupo("acompanhados");
  const r = await carregarSinais(ativos, { brapiToken: opts.brapiToken, consultar: opts.consultar });
  return { base, itens: ordenarSugestoes(r.itens.map(sugestaoDeAcao)), indisponiveis: r.indisponiveis };
}
