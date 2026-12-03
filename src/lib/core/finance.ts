// Core · fonte `finance`: responde "quanto gastei", "quanto gastei com mercado", "como estão minhas contas" com os dados
// reais da pessoa, SEM chamada de IA extra. Mesmas regras do resto do Core:
//  - escopo só do user_id da sessão; leitura com o cliente da sessão (RLS), nunca a chave secreta;
//  - termos bloqueados e dado sensível não entram com conteúdo (só números, "(omitido pela regra de privacidade)");
//  - cada fato tem etiqueta [F1]… citável e a tela de origem (Financeiro).
import { hojeSP } from "../finance/datas.ts";
import { loadAssinaturas, loadMes } from "../finance/load.ts";
import { detectarAssinaturas } from "../finance/assinaturas.ts";
import { mesclarItens } from "../finance/month.ts";
import { formatBRL } from "../finance/money.ts";
import { previsaoRecebimento } from "../finance/previsao.ts";
import { resumoMensal } from "../finance/summary.ts";
import { MEIO_LABEL, MESES } from "../finance/types.ts";
import { GASTO_COLS, toGasto } from "../finance/load.ts";
import { acumuladoAno, statusTetos, type Teto } from "../finance/tetos.ts";
import { personalUserId, resolveScopes } from "./scopes.ts";
import { hidden } from "./privacy.ts";
import type { FinanceIntent } from "./plan.ts";
import { OMITTED, type AttentionFact, type SessionDb } from "./types.ts";

export type FinanceResult = { facts: AttentionFact[]; unavailable: string[]; mesLabel: string };

export const FINANCE_MAX_FACTS = 24;
export const FINANCE_MAX_CHARS = 4500;

const sem = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");

export async function collectFinance(input: { userId: string; db: SessionDb; blocked: string[]; intent: FinanceIntent; now?: Date }): Promise<FinanceResult> {
  const userId = personalUserId(resolveScopes({ userId: input.userId }));
  const hoje = hojeSP((input.now ?? new Date()).getTime());
  const mesLabel = `${MESES[hoje.mes - 1]} de ${hoje.ano}`;
  const d = await loadMes(input.db, userId, hoje.ano, hoje.mes); // erro de leitura lança: o chamador trata como indisponível
  const resumo = resumoMensal({ itens: d.itens, meses: d.meses, gastos: d.gastos, config: d.config, ano: hoje.ano, mes: hoje.mes });
  const itens = mesclarItens(d.itens, d.meses, hoje.ano, hoje.mes);
  const blocked = input.blocked;

  type F = Omit<AttentionFact, "tag">;
  const fact = (label: string, body: string, table: string, id: string, omitted = false): F => ({
    module: "financeiro", scope: "pessoal", source: { table, id }, kind: "financa", label, view: "financeiro", omitted, rank: 0, text: `${label}: ${body}`,
  });
  const nome = (t: string) => (hidden(t, blocked) ? null : t.slice(0, 80));

  const sumario = fact("Resumo do mês", `${mesLabel}. Receitas ${formatBRL(resumo.receitas)} (recebido ${formatBRL(resumo.recebido)}); despesas ${formatBRL(resumo.despesas)} `
    + `(contas ${formatBRL(resumo.contas.total)} + dia a dia ${formatBRL(resumo.diaADia.total)}); já pago ${formatBRL(resumo.pagoTotal)} (${resumo.pctPago}%); a pagar ${formatBRL(resumo.aPagar)}; `
    + `sobra prevista ${formatBRL(resumo.sobra)}.`, "fin_item_meses", `${hoje.ano}-${hoje.mes}`);

  const abertas = itens.filter((i) => i.tipo === "despesa" && i.mes && !i.mes.pago && !i.cartao_id);
  const contasLinha = fact("Contas", resumo.contas.qtd
    ? `${resumo.contas.qtd - resumo.contas.qtdPagas} em aberto somando ${formatBRL(resumo.contas.aberto)}; ${resumo.contas.qtdPagas} paga${resumo.contas.qtdPagas === 1 ? "" : "s"} (${formatBRL(resumo.contas.pago)}).`
    : "nenhuma conta lançada neste mês.", "fin_item_meses", `${hoje.ano}-${hoje.mes}:contas`);
  const abertasFatos = abertas
    .sort((a, b) => (a.dia ?? 99) - (b.dia ?? 99) || b.mes!.valor - a.mes!.valor)
    .slice(0, 8)
    .map((i) => {
      const n = nome(i.nome);
      const vence = i.dia ? `, vence dia ${i.dia}${i.dia_estimado ? " (estimado)" : ""}${i.dia < hoje.dia ? " (já passou)" : ""}` : "";
      return fact("Conta em aberto", `${n ?? OMITTED} ${formatBRL(i.mes!.valor)}${vence}`, "fin_itens", i.id, n === null);
    });

  const diaLinha = fact("Dia a dia", resumo.diaADia.qtd
    ? `${formatBRL(resumo.diaADia.total)} em ${resumo.diaADia.qtd} gasto${resumo.diaADia.qtd === 1 ? "" : "s"} neste mês.`
    : "nenhum gasto do dia a dia lançado neste mês.", "fin_gastos", `${hoje.ano}-${hoje.mes}`);
  const catFatos = resumo.diaADia.porCategoria.slice(0, 8).map((c, i) => {
    const n = nome(c.categoria);
    return fact("Categoria", `${n ?? OMITTED} ${formatBRL(c.total)} (${c.qtd} gasto${c.qtd === 1 ? "" : "s"})`, "fin_gastos", `${hoje.ano}-${hoje.mes}:categoria-${i + 1}`, n === null);
  });

  const out: F[] = [];
  const out0: F[] = [];
  const credito = resumo.credito.qtd
    ? [fact("Crédito", resumo.credito.naFatura
      ? `${formatBRL(resumo.credito.total)} em ${resumo.credito.qtd} gasto${resumo.credito.qtd === 1 ? "" : "s"} no crédito, já dentro da fatura do cartão (não soma duas vezes).`
      : `${formatBRL(resumo.credito.total)} em ${resumo.credito.qtd} gasto${resumo.credito.qtd === 1 ? "" : "s"} no crédito, somados ao mês (a fatura do cartão não está lançada).`, "fin_gastos", `${hoje.ano}-${hoje.mes}:credito`)]
    : [];

  // Tetos por categoria (só se a leitura der certo; sem tetos, nada muda). Situação do mês, determinística.
  const tetosR = await input.db.from("fin_tetos").select("id, categoria, valor").eq("user_id", userId).limit(100);
  const tetos: Teto[] = tetosR.error || !Array.isArray(tetosR.data) ? [] : (tetosR.data as Record<string, unknown>[]).map((r) => ({ id: String(r.id), categoria: String(r.categoria), valor: Number(r.valor) }));
  const st = statusTetos(tetos, d.gastos);
  const NIVEL = { ok: "dentro do teto", alerta: "passou de 80% do teto", estourou: "estourou o teto" } as const;
  const tetoFato = (s: (typeof st)[number]) => {
    const n = nome(s.categoria);
    return fact("Teto da categoria", `${n ?? OMITTED}: gastou ${formatBRL(s.gasto)} de ${formatBRL(s.valor)} em ${mesLabel} (${s.pct}%, ${NIVEL[s.nivel]}${s.nivel === "estourou" ? `, ${formatBRL(s.gasto - s.valor)} acima` : `, restam ${formatBRL(s.resta)}`}).`, "fin_tetos", s.id, n === null);
  };

  const { intent } = input;
  // Ano até hoje: soma no servidor, a partir dos gastos do ano (nunca pelo modelo).
  if (intent.ano) {
    const r = await input.db.from("fin_gastos").select(GASTO_COLS).eq("user_id", userId).eq("ano", hoje.ano).lte("mes", hoje.mes).limit(20000);
    if (r.error) throw new Error("fin_leitura");
    const gastosAno = ((r.data ?? []) as Record<string, unknown>[]).map(toGasto);
    const cat = intent.kind === "categoria" ? intent.categoria ?? null : null;
    const ac = acumuladoAno(gastosAno, hoje.ano, hoje.mes, cat);
    const rot = cat ? (hidden(cat, blocked) ? OMITTED : cat) : "dia a dia";
    out0.push(fact("Acumulado do ano", `${rot}: ${formatBRL(ac.total)} em ${ac.qtd} gasto${ac.qtd === 1 ? "" : "s"} de janeiro até ${MESES[hoje.mes - 1]} de ${hoje.ano} (contas fixas fora).`, "fin_gastos", `${hoje.ano}:acumulado`, cat !== null && hidden(cat, blocked)));
    const meses = ac.porMes.filter((m) => m.total > 0).map((m) => `${m.nome.slice(0, 3)} ${formatBRL(m.total)}`).join("; ");
    if (meses) out0.push(fact("Acumulado por mês", meses, "fin_gastos", `${hoje.ano}:acumulado-mes`));
    if (!cat) ac.porCategoria.slice(0, 6).forEach((c, i) => { const n = nome(c.categoria); out0.push(fact("Acumulado por categoria", `${n ?? OMITTED} ${formatBRL(c.total)} (${c.qtd})`, "fin_gastos", `${hoje.ano}:acumulado-cat-${i + 1}`, n === null)); });
  }
  if (intent.kind === "categoria") {
    const alvo = intent.categoria ? sem(intent.categoria) : sem(intent.termo ?? "");
    const doTermo = d.gastos.filter((g) => (intent.categoria ? sem(g.categoria) === alvo : sem(g.categoria).includes(alvo) || sem(g.descricao).includes(alvo)));
    const rotulo = intent.categoria ?? intent.termo ?? "";
    const ocultoRotulo = hidden(rotulo, blocked);
    if (doTermo.length) {
      const total = doTermo.reduce((s, g) => s + Math.round(g.valor * 100), 0) / 100;
      const cred = doTermo.filter((g) => g.meio === "credito").length;
      out.push(fact("Gasto na categoria", `${ocultoRotulo ? OMITTED : rotulo} somou ${formatBRL(total)} em ${doTermo.length} gasto${doTermo.length === 1 ? "" : "s"} em ${mesLabel}${cred && resumo.credito.naFatura ? ` (${cred} no crédito, que também está na fatura do cartão)` : ""}.`, "fin_gastos", `${hoje.ano}-${hoje.mes}:busca`, ocultoRotulo));
      for (const g of doTermo.slice(0, 6)) {
        const desc = g.descricao ? nome(g.descricao) : "";
        out.push(fact("Gasto", `dia ${String(g.dia).padStart(2, "0")}/${String(g.mes).padStart(2, "0")}, ${formatBRL(g.valor)}, ${MEIO_LABEL[g.meio]}${desc === null ? `, ${OMITTED}` : desc ? `, ${desc}` : ""}`, "fin_gastos", g.id, desc === null));
      }
    } else out.push(fact("Gasto na categoria", `nenhum gasto de ${ocultoRotulo ? OMITTED : rotulo} lançado em ${mesLabel}.`, "fin_gastos", `${hoje.ano}-${hoje.mes}:busca`, ocultoRotulo));
    out.push(sumario, diaLinha, ...catFatos, ...credito);
  } else if (intent.kind === "assinaturas") {
    const da = await loadAssinaturas(input.db, userId, hoje.ano, hoje.mes);
    const a = detectarAssinaturas({ ...da, hoje: { ano: hoje.ano, mes: hoje.mes } });
    out.push(fact("Assinaturas", a.itens.length
      ? `${a.itens.length} assinatura${a.itens.length === 1 ? "" : "s"} ativa${a.itens.length === 1 ? "" : "s"}, somando ${formatBRL(a.totalMensal)} por mês (${formatBRL(a.totalAno)} por ano). Lidas das contas fixas e do dia a dia dos últimos 6 meses.`
      : "nenhuma assinatura encontrada nas contas fixas nem no dia a dia dos últimos 6 meses. Sugira pôr as assinaturas no grupo Assinaturas, na aba Contas.", "fin_itens", "assinaturas"));
    for (const x of a.aumentos.slice(0, 4)) {
      const n = nome(x.nome);
      out.push(fact("Aumento de preço", `${n ?? OMITTED} passou de ${formatBRL(x.aumento!.de)} para ${formatBRL(x.aumento!.para)} (+${x.aumento!.pct}%).`, "fin_itens", `assinatura-aumento:${x.id}`, n === null));
    }
    for (const r of a.repetidos) {
      const ns = r.nomes.map(nome);
      out.push(fact("Serviços do mesmo tipo", `${r.nomes.length} de ${r.rotulo}: ${ns.some((x) => x === null) ? OMITTED : ns.join(", ")}, ${formatBRL(r.total)} por mês juntos.`, "fin_itens", `assinatura-repetido:${r.tipo}`, ns.some((x) => x === null)));
    }
    for (const x of a.itens.slice(0, 12)) {
      const n = nome(x.nome);
      out.push(fact("Assinatura", `${n ?? OMITTED} ${formatBRL(x.valor)} por mês (${x.origem === "conta" ? "conta fixa" : "dia a dia"})`, "fin_itens", `assinatura:${x.id}`, n === null));
    }
  } else if (intent.kind === "contas") {
    out.push(contasLinha, ...abertasFatos, sumario, ...credito);
  } else {
    out.push(sumario, diaLinha, ...catFatos, ...credito, contasLinha, ...abertasFatos.slice(0, 4));
  }
  // Tetos: a categoria perguntada; senão os que passaram de 80% (e os demais, até 4, numa pergunta geral).
  const tetosVer = intent.kind === "categoria" && intent.categoria ? st.filter((s) => sem(s.categoria) === sem(intent.categoria!)) : st.filter((s, i) => s.nivel !== "ok" || (intent.kind === "resumo" && i < 4));
  out.unshift(...tetosVer.slice(0, 6).map(tetoFato));
  out.unshift(...out0);
  for (const a of resumo.avisos) out.push(fact("Aviso", a, "fin_item_meses", `${hoje.ano}-${hoje.mes}:aviso`));
  if (intent.kind !== "categoria") {
    const p = previsaoRecebimento({ hoje, itens: d.itens, meses: d.meses, config: d.config });
    if (p.proximo) {
      out.push(fact("Próximo recebimento", `${p.proximo.rotulo}, dia ${p.proximo.data.slice(8, 10)}/${p.proximo.data.slice(5, 7)}, ${formatBRL(p.proximo.valor)}${p.proximo.estimado ? " (estimado)" : ""}; até lá vencem ${formatBRL(p.contasAteLa.total)} em contas.`, "fin_config", "previsao"));
    }
  }
  if (!d.itens.length && !d.gastos.length) {
    out.unshift(fact("Sem lançamentos", `a pessoa ainda não lançou contas nem gastos em ${mesLabel}. Diga isso e sugira lançar na tela Financeiro ou pela conversa ("gastei 45 no mercado no pix").`, "fin_gastos", "vazio"));
  }

  // Limites de volume: fatos em ordem de importância; corta pelo número e pelo tamanho do bloco.
  let facts: AttentionFact[] = out.slice(0, FINANCE_MAX_FACTS).map((f, i) => ({ ...f, tag: `F${i + 1}` }));
  while (facts.length > 1 && formatFinanceBlock({ facts, unavailable: [], mesLabel }).length > FINANCE_MAX_CHARS) facts = facts.slice(0, -1);
  return { facts, unavailable: [], mesLabel };
}

const HEADER = "Core do GaDu · Finanças do mês (dados reais da própria pessoa, lidos agora, só leitura; valores em reais):";
const RULES = [
  "Como responder:",
  "- Use SÓ os itens acima. Não invente valores, contas ou gastos, e não faça contas que dependam do que não está listado.",
  "- Cite a etiqueta entre colchetes ao mencionar um dado, por exemplo [F1], [F2].",
  "- Gastos no crédito já estão dentro da fatura do cartão: não some os dois.",
  "- Se algo estiver omitido por privacidade, diga que está omitido e não tente adivinhar.",
  "- Responda curto, direto ao que foi perguntado, com os números.",
];

export function formatFinanceBlock(r: FinanceResult): string {
  const lines = r.facts.map((f) => `[${f.tag}] ${f.text}`);
  return "\n\n" + [HEADER, lines.join("\n"), RULES.join("\n")].join("\n");
}

/** Instruções para o modelo propor o lançamento de um gasto (só quando a mensagem tem essa intenção). Não grava nada. */
export function financeProposalRules(todayIso: string): string {
  return "\n\nLançamento de gasto (Finanças): a pessoa quer registrar um gasto. Você NÃO grava: coloque no bloco de controle "
    + `"gastos":[{"valor":45.00,"categoria":"Mercado","descricao":"curta, sem dados sensíveis","meio":"pix","data":"AAAA-MM-DD"}] e diga em uma frase "Preparei o lançamento, confira e toque em Lançar". `
    + "Categorias: Mercado, Restaurantes, Combustível, Carro, Farmácia e saúde, Cuidados pessoais, Transporte, Casa, Filhos, Presentes, Vestuário, Lazer, Loteria, Trabalho, Compras, Outros (na dúvida, Outros). Se não der para saber a categoria (lugar desconhecido), use \"categoria\":\"Outros\" e \"duvida\":true: o gasto entra marcado como \"a confirmar\" e a pessoa confirma depois. "
    + "Na descricao, ponha o nome do lugar ou do serviço como a pessoa disse (ex.: Uber, iFood, padaria): as regras de classificação da pessoa usam esse nome. "
    + `Meio: debito, pix, credito ou reserva (sem indicação: debito). "data" só se a pessoa disser outro dia (hoje é ${todayIso}); sem data, omita. `
    + "Se faltar o valor, pergunte e deixe a lista vazia. Um item por gasto, no máximo 5.";
}
