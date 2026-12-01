import type { Check, CheckId, Report } from "./checks.ts";

// Veredito único de imprimibilidade, a partir das checagens da malha. Funções puras.
// Três resultados: "Pode imprimir", "Atenção" e "Não checado". O que não foi conferido NUNCA vira aprovado:
// sem relatório, com render velho ou com qualquer checagem "nao_checado", o resultado é "Não checado".

export type Resultado = "pode" | "atencao" | "nao_checado";
export type Veredito = { resultado: Resultado; rotulo: string; motivos: string[]; fala: string };

export const ROTULO: Record<Resultado, string> = { pode: "Pode imprimir", atencao: "Atenção", nao_checado: "Não checado" };

/** Motivo curto (pt-BR) de cada checagem que falhou. */
const MOTIVO: Record<CheckId, string> = {
  tamanho: "Passa do tamanho da mesa da A1.",
  malha: "A malha não está fechada.",
  partes: "Tem parte solta ou separada.",
  medidas: "Uma medida não bate com os controles.",
  base: "Pouca base apoiada na mesa.",
  parede: "Tem parede mais fina que 1,2 mm.",
  folga: "Tem furo ou vão menor que 0,4 mm.",
  ponte: "Tem ponte longa sem apoio.",
  balanco: "Tem parte no ar que pode pedir suporte.",
};

/** Nome curto da checagem, para "Não deu para checar …". */
const NOME: Record<CheckId, string> = {
  tamanho: "o tamanho", malha: "a malha", partes: "as partes", medidas: "as medidas", base: "a base",
  parede: "as paredes", folga: "os furos e vãos", ponte: "as pontes", balanco: "os balanços",
};

const motivo = (c: Check) => (c.id === "partes" && c.status === "aviso" ? "São 2 corpos separados (confira se é de propósito)." : MOTIVO[c.id]);

/**
 * `report`: o relatório da malha ATUAL. Passe null enquanto a peça monta, se o render falhou ou se os controles mudaram
 * depois da conferência: aí o veredito é "Não checado".
 */
export function veredito(report: Report | null): Veredito {
  if (!report || report.checks.length === 0) {
    const motivos = ["A peça ainda não foi montada e conferida."];
    return { resultado: "nao_checado", rotulo: ROTULO.nao_checado, motivos, fala: `${ROTULO.nao_checado}. ${motivos[0]}` };
  }
  const erros = report.checks.filter((c) => c.status === "erro");
  const avisos = report.checks.filter((c) => c.status === "aviso");
  const pendentes = report.checks.filter((c) => c.status === "nao_checado");
  const naoDeu = pendentes.length ? [`Não deu para checar ${juntar(pendentes.map((c) => NOME[c.id]))}.`] : [];
  if (erros.length || avisos.length) {
    const motivos = [...erros, ...avisos].map(motivo).concat(naoDeu);
    return { resultado: "atencao", rotulo: ROTULO.atencao, motivos, fala: `${ROTULO.atencao}. ${motivos.join(" ")}` };
  }
  if (pendentes.length) {
    const motivos = [...naoDeu, "Confira no Bambu Studio antes de imprimir."];
    return { resultado: "nao_checado", rotulo: ROTULO.nao_checado, motivos, fala: `${ROTULO.nao_checado}. ${motivos.join(" ")}` };
  }
  const motivos = ["Cabe na mesa, malha fechada, um corpo só e base plana.", "Paredes, furos e pontes conferidos por estimativa."];
  return { resultado: "pode", rotulo: ROTULO.pode, motivos, fala: `${ROTULO.pode}. ${motivos.join(" ")} O Bambu Studio dá a palavra final.` };
}

function juntar(itens: string[]): string {
  if (itens.length <= 1) return itens.join("");
  return `${itens.slice(0, -1).join(", ")} e ${itens[itens.length - 1]}`;
}
