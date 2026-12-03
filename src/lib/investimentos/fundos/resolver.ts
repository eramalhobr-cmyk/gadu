// Servidor: resolve as ações de Meus fundos SÓ entre os itens da própria pessoa (cliente da sessão + user_id, além da RLS).
// Nada é gravado aqui: sai um cartão, e quem grava é a pessoa (toque ou "sim"), pela rota /api/investimentos/fundos.
import type { SessionDb } from "../../core/types.ts";
import type { AcaoInvestFundo, ChatActionInvestFundo } from "./acoes.ts";
import { buscarNoCatalogo, type FundoCatalogo } from "./cvm.ts";
import { carregarFundos } from "./db.ts";
import { acharFundo, FUNDOS_MAX } from "./fundos.ts";

export type OptsInvestFundo = { ligado: boolean; blocked: (t: string) => boolean; catalogo?: () => Promise<FundoCatalogo[]> };

export async function resolverInvestFundo(db: SessionDb, userId: string, acoes: AcaoInvestFundo[], opts: OptsInvestFundo): Promise<{ actions: ChatActionInvestFundo[]; misses: string[] }> {
  const actions: ChatActionInvestFundo[] = [];
  const misses: string[] = [];
  if (!opts.ligado || !acoes.length) return { actions, misses };
  const fundos = await carregarFundos(db, userId);
  if (!fundos) return { actions, misses: ["Os seus fundos não estão disponíveis agora."] };
  let tamanho = fundos.length;
  let cat: FundoCatalogo[] | null | undefined;
  for (const a of acoes) {
    if (opts.blocked(a.busca)) continue;
    if (a.tipo === "invest_fundo_remover") {
      const f = acharFundo(fundos, a.busca);
      if (!f) { misses.push(`Não achei "${a.busca}" entre os seus fundos. Diga o nome como aparece na lista ou o CNPJ.`); continue; }
      if (opts.blocked(f.nome) || actions.some((x) => x.cnpj === f.cnpj)) continue;
      actions.push({ kind: "invest_fundo_remover", id: f.id, cnpj: f.cnpj, nome: f.nome });
      tamanho--;
      continue;
    }
    if (cat === undefined) cat = opts.catalogo ? await opts.catalogo().catch(() => null) : null;
    if (!cat) { misses.push("O cadastro de fundos da CVM não respondeu agora. Tente de novo em alguns minutos."); continue; }
    const achados = buscarNoCatalogo(cat, a.busca, 8).filter((f) => !opts.blocked(f.nome)).slice(0, 5);
    if (!achados.length) { misses.push(`Não achei o fundo "${a.busca}" na CVM. Diga o CNPJ ou busque em Investimentos, na aba Fundos.`); continue; }
    if (achados.length > 1 && a.busca.replace(/\D/g, "").length !== 14) {
      misses.push(`Achei mais de um fundo para "${a.busca}": ${achados.slice(0, 3).map((f) => f.nome).join("; ")}. Diga o nome completo ou o CNPJ.`);
      continue;
    }
    const f = achados[0];
    if (fundos.some((i) => i.cnpj === f.cnpj) || actions.some((x) => x.cnpj === f.cnpj)) { misses.push(`O fundo ${f.nome} já está na sua lista.`); continue; }
    if (tamanho >= FUNDOS_MAX) { misses.push(`Você já acompanha ${FUNDOS_MAX} fundos. Tire um antes de incluir outro.`); continue; }
    actions.push({ kind: "invest_fundo_adicionar", cnpj: f.cnpj, nome: f.nome });
    tamanho++;
  }
  return { actions, misses };
}
