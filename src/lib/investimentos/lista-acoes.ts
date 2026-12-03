// "Tudo por voz" para Minha lista (Investimentos): validação da proposta do modelo, regra do prompt, cartão e pergunta falada.
// Puro: sem banco nem rede. A resolução (achar o papel e conferir a lista da pessoa) fica em lista-resolver.ts.
// Mantido fora de acoes.ts/chat-actions.ts para as outras frentes mexerem nesses arquivos sem conflito.
import type { ActionView } from "../chat-actions.ts";
import { LISTA_MAX } from "./lista.ts";
import type { Mercado } from "./universo.ts";

export type AcaoInvestLista = { tipo: "invest_lista_adicionar" | "invest_lista_remover"; busca: string };
export type ChatActionInvestLista =
  | { kind: "invest_lista_adicionar"; ticker: string; nome: string; mercado: Mercado }
  | { kind: "invest_lista_remover"; id: string; ticker: string; nome: string; mercado: Mercado };

export const TIPOS_INVEST_LISTA = ["invest_lista_adicionar", "invest_lista_remover"] as const;

/** Valida a proposta: só um texto curto de busca (código ou nome). Aceita "ticker" ou "nome" no lugar de "busca". */
export function validAcaoInvestLista(o: Record<string, unknown>): AcaoInvestLista | null {
  if (o.tipo !== "invest_lista_adicionar" && o.tipo !== "invest_lista_remover") return null;
  const v = [o.busca, o.ticker, o.nome].find((x) => typeof x === "string" && x.trim());
  const busca = typeof v === "string" ? v.replace(/\0/g, "").trim().replace(/\s+/g, " ").slice(0, 60) : "";
  return busca.length >= 2 ? { tipo: o.tipo, busca } : null;
}

export const REGRA_INVEST_LISTA = `{"tipo":"invest_lista_adicionar","busca":"PETR4 ou nome da empresa"} ("acompanha a Nvidia", "adiciona PETR4 na minha lista", "inclui a Vale nas minhas ações", "quero seguir a Ambev": inclui o papel em Minha lista, na tela Investimentos; uma ação por papel; o app confere o código no provedor de cotações; máximo de ${LISTA_MAX}) e {"tipo":"invest_lista_remover","busca":"código ou nome"} ("tira a Renner da lista", "exclui a Petrobras das minhas ações", "remove a NVDA", "para de acompanhar a AMD"). Para "o que tem na minha lista?", responda com o bloco "Minha lista de ações", sem ação. Não confunda com a Lista de compras.`;

const MERCADO_NOME: Record<Mercado, string> = { B3: "B3", EUA: "Bolsa dos EUA" };

export function describeInvestLista(a: ChatActionInvestLista): ActionView {
  const add = a.kind === "invest_lista_adicionar";
  return {
    icon: "coin",
    proposed: add ? "Papel para acompanhar" : "Papel para tirar da lista",
    done: add ? "Incluído na sua lista" : "Tirado da sua lista",
    undone: "Descartado",
    title: `${a.ticker} · ${a.nome}`,
    detail: `Minha lista · ${MERCADO_NOME[a.mercado]}`,
    confirm: add ? "Incluir" : "Tirar",
    busy: "Salvando…",
    applied: false,
    open: { label: "Ver Investimentos", view: "investimentos" },
  };
}

export const perguntaInvestLista = (a: ChatActionInvestLista) => a.kind === "invest_lista_adicionar"
  ? `Incluo ${a.nome}, ${a.ticker}, na sua lista de ações?`
  : `Tiro ${a.nome}, ${a.ticker}, da sua lista de ações?`;
