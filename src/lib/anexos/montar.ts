// Linhas do extrato → propostas de gasto: categoria (regras da pessoa → pistas → "a confirmar"), meio e duplicados.
// Puro: os gastos já lançados e as regras chegam prontos.
import { comMarca } from "../finance/a-confirmar.ts";
import { aplicarRegra, type Regra } from "../finance/regras.ts";
import { categoriaDoExtrato, marcarDuplicados, meioDoExtrato, type LinhaExtrato } from "./extrato.ts";
import type { Meio } from "../finance/types.ts";

export type LinhaProposta = LinhaExtrato & { categoria: string; meio: Meio; duplicado: boolean; lancar: boolean };
export type ExtratoProposto = { linhas: LinhaProposta[]; saidas: number; entradas: number; duplicados: number; totalSaidas: number };

export function montarExtrato(linhas: LinhaExtrato[], cartao: boolean, existentes: { ano: number; mes: number; dia: number; valor: number }[], regras: readonly Regra[]): ExtratoProposto {
  const marcadas = marcarDuplicados(linhas, existentes).map((l) => {
    const cat = categoriaDoExtrato(l.descricao);
    const base = { categoria: cat ?? "Outros", descricao: cat ? l.descricao : comMarca(l.descricao) };
    const r = aplicarRegra(base, regras, l.descricao);
    return { ...l, descricao: r.descricao, categoria: r.categoria, meio: meioDoExtrato(l.descricao, cartao), lancar: l.sentido === "saida" && !l.duplicado };
  });
  const saidas = marcadas.filter((l) => l.sentido === "saida");
  return {
    linhas: marcadas,
    saidas: saidas.length,
    entradas: marcadas.length - saidas.length,
    duplicados: saidas.filter((l) => l.duplicado).length,
    totalSaidas: Math.round(saidas.reduce((s, l) => s + l.valor * 100, 0)) / 100,
  };
}
