// "A confirmar" (fase Conversa, §2 e §4.2 da especificação): um gasto cuja categoria é dúvida entra em "Outros" com a marca
// "(a confirmar)" no fim da descrição. Sem coluna nova: a marca vive na descrição, como a especificação manda, e some quando a
// pessoa confirma (pela tela ou pela conversa). O gasto conta nos totais desde o lançamento; só a classificação fica pendente.
export const MARCA_A_CONFIRMAR = "(a confirmar)";
const RE = /\s*\(a confirmar\)\s*$/i;
const MAX_DESCRICAO = 200;

export const ehAConfirmar = (descricao: string | null | undefined): boolean => RE.test(descricao ?? "");

/** Descrição sem a marca (o que a pessoa vê depois de confirmar). */
export const semMarca = (descricao: string | null | undefined): string => (descricao ?? "").replace(RE, "").trim();

/** Descrição com a marca no fim, cabendo nos 200 caracteres do banco. */
export function comMarca(descricao: string | null | undefined): string {
  const base = semMarca(descricao).slice(0, MAX_DESCRICAO - MARCA_A_CONFIRMAR.length - 1).trim();
  return base ? `${base} ${MARCA_A_CONFIRMAR}` : MARCA_A_CONFIRMAR;
}

/** Os gastos ainda a confirmar, do mais recente para o mais antigo. */
export function pendentesAConfirmar<T extends { descricao: string; ano: number; mes: number; dia: number }>(gastos: T[]): T[] {
  const k = (g: T) => g.ano * 10_000 + g.mes * 100 + g.dia;
  return gastos.filter((g) => ehAConfirmar(g.descricao)).sort((a, b) => k(b) - k(a));
}
