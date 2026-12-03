// "Tudo por voz" para Meus fundos: validação da proposta do modelo, regra do prompt, cartão e pergunta falada. Puro.
import type { ActionView } from "../../chat-actions.ts";
import { formatarCnpj, FUNDOS_MAX } from "./fundos.ts";

export type AcaoInvestFundo = { tipo: "invest_fundo_adicionar" | "invest_fundo_remover"; busca: string };
export type ChatActionInvestFundo =
  | { kind: "invest_fundo_adicionar"; cnpj: string; nome: string }
  | { kind: "invest_fundo_remover"; id: string; cnpj: string; nome: string };

export function validAcaoInvestFundo(o: Record<string, unknown>): AcaoInvestFundo | null {
  if (o.tipo !== "invest_fundo_adicionar" && o.tipo !== "invest_fundo_remover") return null;
  const v = [o.busca, o.cnpj, o.nome].find((x) => typeof x === "string" && x.trim());
  const busca = typeof v === "string" ? v.replace(/\0/g, "").trim().replace(/\s+/g, " ").slice(0, 80) : "";
  return busca.length >= 2 ? { tipo: o.tipo, busca } : null;
}

export const REGRA_INVEST_FUNDO = `{"tipo":"invest_fundo_adicionar","busca":"nome do fundo ou CNPJ"} ("acompanha o fundo Itaú Privilège DI", "adiciona o fundo de CNPJ 00.000.000/0001-00", "quero seguir o Verde": inclui um fundo de investimento em Meus fundos, na tela Investimentos; o app confere no cadastro público da CVM e, se houver mais de um com esse nome, pede o CNPJ; máximo de ${FUNDOS_MAX}) e {"tipo":"invest_fundo_remover","busca":"nome ou CNPJ"} ("tira o fundo Itaú DI", "para de acompanhar o fundo Verde"). Fundo não é ação: para ações use invest_lista_*. O GaDu só acompanha e sugere; nunca aplica nem resgata.`;

export function describeInvestFundo(a: ChatActionInvestFundo): ActionView {
  const add = a.kind === "invest_fundo_adicionar";
  return {
    icon: "coin",
    proposed: add ? "Fundo para acompanhar" : "Fundo para tirar da lista",
    done: add ? "Incluído nos seus fundos" : "Tirado dos seus fundos",
    undone: "Descartado",
    title: a.nome,
    detail: `Meus fundos · CNPJ ${formatarCnpj(a.cnpj)}`,
    confirm: add ? "Incluir" : "Tirar",
    busy: "Salvando…",
    applied: false,
    open: { label: "Ver Investimentos", view: "investimentos" },
  };
}

export const perguntaInvestFundo = (a: ChatActionInvestFundo) => a.kind === "invest_fundo_adicionar"
  ? `Incluo o fundo ${a.nome} nos seus fundos?`
  : `Tiro o fundo ${a.nome} dos seus fundos?`;
