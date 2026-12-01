// Metas · recomendações "O que fazer agora": tiradas SÓ dos dados reais da pessoa (registros, marcos, tarefas, prazo).
// Puro (sem banco, sem rede, sem IA, sem relógio global): quem lê os dados é load.ts; `hoje` é AAAA-MM-DD de Brasília.
// Regras (docs/METAS_CONQUISTAS.md): nada inventado; cada recomendação cita os números e a data de origem; ritmo
// necessário e data prevista são PROJEÇÃO e aparecem como tal; a ação só é sugerida, quem grava é a pessoa (com confirmação).
import { hojeSP, isoDia, lerData } from "../finance/datas.ts";
import { dataBR, diasEntre, progressoTexto } from "./calc.ts";
import { fmtNum } from "./numero.ts";
import type { Goal, Marco, MetaView, Registro, TarefaVinculada } from "./types.ts";

/** Uma meta com tudo o que a sustenta (já filtrado para ela). */
export type DadosMeta = { meta: MetaView; registros: Registro[]; marcos: Marco[]; tarefas: TarefaVinculada[] };

export type TipoRecomendacao = "vencida" | "atrasada" | "prazo_proximo" | "parada" | "atingida" | "destravar" | "concluida";

/** Ação direta sugerida. Todas usam rotas que já existem (/api/goals/*) e passam por um cartão de confirmação na tela. */
export type AcaoRecomendacao =
  | { tipo: "registrar"; rotulo: string; /** Rótulo do campo de valor no cartão ("Quanto você fez (km)"). */ rotuloValor: string }
  | { tipo: "concluir"; rotulo: string }
  | { tipo: "adiar"; rotulo: string; prazoSugerido: string; base: "ritmo_atual" | "padrao"; /** Prazo de hoje, para o Desfazer. */ prazoAtual: string }
  | { tipo: "abrir"; rotulo: string };

export type Recomendacao = {
  id: string;
  tipo: TipoRecomendacao;
  goalId: string;
  titulo: string;
  /** A frase, com os números. Não repete o título (a interface mostra o título; o Core pode omiti-lo por privacidade). */
  texto: string;
  /** De onde vêm os números: registros e datas. */
  fonte: string;
  /** Maior = mais urgente. Só ordena; não aparece na tela. */
  urgencia: number;
  acao: AcaoRecomendacao;
};

/** Ritmo atual medido nos registros (não projeção): quanto avançou por semana na janela. */
export type RitmoAtual = {
  porSemana: number;
  /** Dias da janela (de `de` até hoje, inclusive). */
  dias: number;
  de: string;
  ate: string;
  /** Quantos registros, marcos ou tarefas entraram na conta. */
  itens: number;
};

export const JANELA_DIAS = 28;
/** Janela mínima para medir ritmo: com menos de uma semana de meta, o número enganaria. */
export const JANELA_MIN_DIAS = 7;
export const PARADA_DIAS = 14;
export const PRAZO_PROXIMO_DIAS = 7;
export const CELEBRAR_DIAS = 7;
export const MAX_RECOMENDACOES = 3;
/** Adiar sem ritmo para projetar: 30 dias a partir de hoje (marcado como sugestão padrão, não como previsão). */
export const ADIAR_PADRAO_DIAS = 30;
/** Data prevista mais distante que isso não é sugerida como novo prazo (ritmo baixo demais para projetar com honestidade). */
export const ADIAR_MAX_DIAS = 730;

const r2 = (n: number) => Math.round(n * 100) / 100;
const s = (n: number, um: string, varios = `${um}s`) => (n === 1 ? um : varios);

/** AAAA-MM-DD + n dias. */
export function somarDias(iso: string, n: number): string {
  const d = lerData(iso);
  if (!d) return iso;
  const t = new Date(Date.UTC(d.ano, d.mes - 1, d.dia + n));
  return isoDia({ ano: t.getUTCFullYear(), mes: t.getUTCMonth() + 1, dia: t.getUTCDate() });
}
/** Dia de Brasília de um carimbo de data e hora (timestamptz). */
export const diaBrasilia = (ts: string): string | null => {
  const t = Date.parse(ts);
  return Number.isFinite(t) ? isoDia(hojeSP(t)) : null;
};
const dataCompleta = (iso: string) => `${dataBR(iso)}/${iso.slice(0, 4)}`;

/** Unidade para frases: "3 km", "3 pontos", "3 marcos". */
function qtd(g: Goal, n: number): string {
  if (g.medicao === "numerica") return g.unidade ? `${fmtNum(n)} ${g.unidade}` : fmtNum(n);
  if (g.medicao === "percentual") return `${fmtNum(n)} ${n === 1 ? "ponto" : "pontos"}`;
  const nome = g.medicao === "marcos" ? "marco" : "tarefa";
  return `${fmtNum(n)} ${s(n, nome)}`;
}
/** O alvo em palavras: "100 km", "100%", "os 5 marcos", "as 4 tarefas". */
function alvoTexto(m: MetaView): string {
  const g = m.goal, p = m.progresso;
  if (g.medicao === "numerica") return qtd(g, p.alvo);
  if (g.medicao === "percentual") return "100%";
  return g.medicao === "marcos" ? `${p.alvo === 1 ? "o" : `os ${p.alvo}`} ${s(p.alvo, "marco")}` : `${p.alvo === 1 ? "a" : `as ${p.alvo}`} ${s(p.alvo, "tarefa")}`;
}

/**
 * Ritmo atual: o que a pessoa fez nas últimas 4 semanas (ou desde o início da meta, se começou depois), por semana.
 * - soma: soma dos registros da janela;
 * - última medida (peso, percentual): a medida mais recente menos a que valia no começo da janela (no sentido da meta);
 * - marcos: marcos concluídos na janela; tarefas: tarefas concluídas na janela (só quando a data de conclusão é conhecida).
 * null quando a meta tem menos de uma semana ou não há como medir (tarefas sem data de conclusão).
 */
export function ritmoAtual(d: DadosMeta, hoje: string): RitmoAtual | null {
  const g = d.meta.goal;
  const corte = somarDias(hoje, -(JANELA_DIAS - 1));
  const de = g.inicio > corte ? g.inicio : corte;
  const dias = (diasEntre(de, hoje) ?? -1) + 1;
  if (dias < JANELA_MIN_DIAS) return null;
  const naJanela = (dia: string | null) => dia !== null && dia >= de && dia <= hoje;
  const porSemana = (n: number) => r2((n / dias) * 7);

  if (g.medicao === "marcos") {
    const feitos = d.marcos.filter((m) => m.concluido_em && naJanela(diaBrasilia(m.concluido_em)));
    return { porSemana: porSemana(feitos.length), dias, de, ate: hoje, itens: feitos.length };
  }
  if (g.medicao === "tarefas") {
    const vivas = d.tarefas.filter((t) => t.status !== "cancelled");
    if (vivas.some((t) => t.status === "done" && !t.done_at)) return null; // sem a data de conclusão não dá para medir
    const feitas = vivas.filter((t) => t.status === "done" && t.done_at && naJanela(diaBrasilia(t.done_at)));
    return { porSemana: porSemana(feitas.length), dias, de, ate: hoje, itens: feitas.length };
  }
  const regs = d.registros.filter((r) => r.data <= hoje);
  const janela = regs.filter((r) => naJanela(r.data));
  if (g.medicao === "numerica" && g.agregacao === "soma") {
    return { porSemana: porSemana(janela.reduce((t, r) => t + r.valor, 0)), dias, de, ate: hoje, itens: janela.length };
  }
  // Última medida vale: valor no fim (medida mais recente até hoje) menos o valor no começo da janela.
  const ordem = [...regs].sort((a, b) => (a.data < b.data ? -1 : a.data > b.data ? 1 : (a.created_at ?? "") < (b.created_at ?? "") ? -1 : 1));
  const valorEm = (dia: string, estrito: boolean) => {
    const antes = ordem.filter((r) => (estrito ? r.data < dia : r.data <= dia));
    return antes.length ? antes[antes.length - 1].valor : g.medicao === "percentual" ? 0 : g.valor_inicial;
  };
  const inicio = valorEm(de, true), fim = valorEm(hoje, false);
  const alvo = g.medicao === "percentual" ? 100 : g.valor_alvo ?? g.valor_inicial;
  const sentido = alvo >= (g.medicao === "percentual" ? 0 : g.valor_inicial) ? 1 : -1;
  return { porSemana: porSemana((fim - inicio) * sentido), dias, de, ate: hoje, itens: janela.length };
}

/** Data prevista para chegar ao alvo no ritmo atual (projeção). null sem ritmo positivo ou longe demais. */
export function dataPrevista(m: MetaView, atual: RitmoAtual | null, hoje: string): string | null {
  if (!atual || atual.porSemana <= 0 || m.progresso.restante <= 0) return null;
  const dias = Math.ceil(m.progresso.restante / (atual.porSemana / 7));
  return dias > ADIAR_MAX_DIAS ? null : somarDias(hoje, dias);
}

/** Último sinal de movimento: registro, marco concluído ou tarefa concluída (a data, AAAA-MM-DD), ou null. */
export function ultimoMovimento(d: DadosMeta): string | null {
  const datas = [
    ...d.registros.map((r) => r.data),
    ...d.marcos.flatMap((m) => (m.concluido_em ? [diaBrasilia(m.concluido_em)] : [])),
    ...d.tarefas.flatMap((t) => (t.status === "done" && t.done_at ? [diaBrasilia(t.done_at)] : [])),
  ].filter((x): x is string => Boolean(x));
  return datas.length ? datas.sort().at(-1)! : null;
}

/** O próximo item que destrava a meta: marco pendente (o de data mais próxima, depois a ordem) ou tarefa aberta. */
export function proximoPasso(d: DadosMeta, hoje: string): { texto: string; atrasado: boolean } | null {
  const g = d.meta.goal;
  if (g.medicao === "marcos") {
    const pend = d.marcos.filter((m) => !m.concluido_em)
      .sort((a, b) => (a.data_alvo ?? "9999") < (b.data_alvo ?? "9999") ? -1 : (a.data_alvo ?? "9999") > (b.data_alvo ?? "9999") ? 1 : a.ordem - b.ordem);
    const m = pend[0];
    if (!m) return null;
    const atrasado = m.data_alvo !== null && m.data_alvo < hoje;
    const quando = m.data_alvo ? (atrasado ? `, previsto para ${dataCompleta(m.data_alvo)} (já passou)` : `, previsto para ${dataCompleta(m.data_alvo)}`) : "";
    return { texto: `Próximo marco: “${m.titulo.slice(0, 80)}”${quando}.`, atrasado };
  }
  const abertas = d.tarefas.filter((t) => t.status === "open")
    .sort((a, b) => (a.due_date ?? "9999") < (b.due_date ?? "9999") ? -1 : (a.due_date ?? "9999") > (b.due_date ?? "9999") ? 1 : a.task_id - b.task_id);
  const t = abertas[0];
  if (!t) return null;
  const atrasado = t.due_date !== null && t.due_date < hoje;
  const quando = t.due_date ? (atrasado ? `, venceu em ${dataCompleta(t.due_date)}` : `, vence em ${dataCompleta(t.due_date)}`) : "";
  const total = abertas.length > 1 ? `${abertas.length} tarefas abertas ligadas à meta; a mais urgente: ` : "Tarefa aberta ligada à meta: ";
  return { texto: `${total}“${t.title.slice(0, 80)}”${quando}.`, atrasado };
}

function acaoAvancar(g: Goal): AcaoRecomendacao {
  const un = g.unidade ? ` (${g.unidade})` : "";
  const rotuloValor = g.medicao === "percentual" ? "Percentual atual (0 a 100)" : g.agregacao === "soma" ? `Quanto você fez${un}` : `Medida atual${un}`;
  return g.medicao === "numerica" || g.medicao === "percentual" ? { tipo: "registrar", rotulo: "Registrar progresso", rotuloValor } : { tipo: "abrir", rotulo: g.medicao === "marcos" ? "Ver marcos" : "Ver tarefas" };
}

function fonteRitmo(d: DadosMeta, atual: RitmoAtual | null, hoje: string): string {
  const g = d.meta.goal;
  const partes: string[] = [];
  if (atual) {
    const nome = g.medicao === "marcos" ? s(atual.itens, "marco concluído", "marcos concluídos") : g.medicao === "tarefas" ? s(atual.itens, "tarefa concluída", "tarefas concluídas") : s(atual.itens, "registro");
    partes.push(`${atual.itens} ${nome} de ${dataBR(atual.de)} a ${dataBR(atual.ate)}`);
  }
  const ult = ultimoMovimento(d);
  if (ult) partes.push(`último em ${dataCompleta(ult)}`);
  if (g.prazo) partes.push(`prazo ${dataCompleta(g.prazo)}`);
  partes.push(`hoje ${dataCompleta(hoje)}`);
  return partes.join(" · ");
}

/** "nas últimas 4 semanas fez 1,5 km por semana" / "desde o início (03/11) fez…" / "nas últimas 4 semanas não avançou". */
function frasePace(g: Goal, atual: RitmoAtual): string {
  const quando = atual.dias >= JANELA_DIAS ? "nas últimas 4 semanas" : `desde o início (${dataBR(atual.de)})`;
  if (atual.porSemana <= 0) return `${quando} não avançou`;
  return `${quando} fez cerca de ${qtd(g, atual.porSemana)} por semana`;
}

/** A recomendação mais urgente de UMA meta, ou null se ela não pede nada agora. */
export function recomendarMeta(d: DadosMeta, hoje: string): Recomendacao | null {
  const { goal: g, progresso: p, ritmo: r } = d.meta;
  const base = { goalId: g.id, titulo: g.titulo };
  const rec = (tipo: TipoRecomendacao, urgencia: number, texto: string, fonte: string, acao: AcaoRecomendacao): Recomendacao => ({ id: `${tipo}:${g.id}`, tipo, ...base, texto, fonte, urgencia: r2(urgencia), acao });

  if (g.status === "concluida") {
    const dia = g.concluida_em ? diaBrasilia(g.concluida_em) : null;
    const ha = dia ? diasEntre(dia, hoje) : null;
    if (dia === null || ha === null || ha < 0 || ha > CELEBRAR_DIAS) return null;
    return rec("concluida", 20, `Meta concluída em ${dataCompleta(dia)}: ${progressoTexto(d.meta)}. Vale comemorar.`, `Concluída em ${dataCompleta(dia)} · hoje ${dataCompleta(hoje)}`, { tipo: "abrir", rotulo: "Ver meta" });
  }
  if (g.status !== "ativa") return null;

  const atual = ritmoAtual(d, hoje);
  const passo = g.medicao === "marcos" || g.medicao === "tarefas" ? proximoPasso(d, hoje) : null;
  const comPasso = (t: string) => (passo ? `${t} ${passo.texto}` : t);

  if (r.situacao === "batida") {
    const ult = ultimoMovimento(d);
    return rec("atingida", 60, `Você chegou ao alvo: ${progressoTexto(d.meta)}${ult ? ` (último registro em ${dataCompleta(ult)})` : ""}. Falta só marcar como concluída.`,
      `${progressoTexto(d.meta)}${ult ? ` · último em ${dataCompleta(ult)}` : ""} · hoje ${dataCompleta(hoje)}`, { tipo: "concluir", rotulo: "Concluir meta" });
  }

  if (r.situacao === "vencida" && g.prazo) {
    const ha = -(r.diasRestantes ?? 0);
    const prevista = dataPrevista(d.meta, atual, hoje);
    let texto = `O prazo venceu em ${dataCompleta(g.prazo)} (há ${ha} ${s(ha, "dia")}), com ${p.semDados ? "nenhum registro" : progressoTexto(d.meta)}.`;
    if (atual && prevista) texto += ` Projeção: no ritmo atual (${qtd(g, atual.porSemana)} por semana), chega a ${alvoTexto(d.meta)} por volta de ${dataCompleta(prevista)}.`;
    const acao: AcaoRecomendacao = prevista
      ? { tipo: "adiar", rotulo: "Adiar prazo", prazoSugerido: prevista, base: "ritmo_atual", prazoAtual: g.prazo }
      : { tipo: "adiar", rotulo: "Adiar prazo", prazoSugerido: somarDias(hoje, ADIAR_PADRAO_DIAS), base: "padrao", prazoAtual: g.prazo };
    return rec("vencida", 100 + Math.min(ha, 30) / 10, comPasso(texto), fonteRitmo(d, atual, hoje), acao);
  }

  if (r.situacao === "atrasada" && g.prazo && r.porSemana !== null && r.diasRestantes !== null) {
    const dias = r.diasRestantes;
    const precisa = dias >= 7 ? `precisa de cerca de ${qtd(g, r.porSemana)} por semana` : `faltam ${qtd(g, p.restante)} em ${dias} ${s(dias, "dia")}`;
    let texto = `Para chegar a ${alvoTexto(d.meta)} até ${dataCompleta(g.prazo)}, ${precisa} (projeção)`;
    texto += atual ? `; ${frasePace(g, atual)}.` : `; a meta começou há menos de uma semana, ainda não dá para medir o ritmo.`;
    const deficit = (r.esperadoPct ?? 0) - p.pct;
    return rec("atrasada", 80 + Math.min(Math.max(deficit, 0), 50) / 5, comPasso(texto), fonteRitmo(d, atual, hoje), acaoAvancar(g));
  }

  if (r.diasRestantes !== null && r.diasRestantes >= 0 && r.diasRestantes <= PRAZO_PROXIMO_DIAS && (r.situacao === "no_ritmo" || r.situacao === "sem_dados") && g.prazo) {
    const dias = r.diasRestantes;
    const quando = dias === 0 ? "O prazo é hoje" : `O prazo é em ${dias} ${s(dias, "dia")} (${dataCompleta(g.prazo)})`;
    const texto = p.semDados ? `${quando} e ainda não há ${g.medicao === "marcos" ? "marcos" : g.medicao === "tarefas" ? "tarefas ligadas" : "registros"}.` : `${quando}: faltam ${qtd(g, p.restante)} para ${alvoTexto(d.meta)}.`;
    return rec("prazo_proximo", 70 + (PRAZO_PROXIMO_DIAS - dias), comPasso(texto), fonteRitmo(d, atual, hoje), acaoAvancar(g));
  }

  const ult = ultimoMovimento(d);
  const desde = ult ?? g.inicio;
  const parada = diasEntre(desde, hoje);
  if (parada !== null && parada >= PARADA_DIAS) {
    const nome = g.medicao === "marcos" ? "marco concluído" : g.medicao === "tarefas" ? "tarefa concluída" : "registro";
    const texto = ult ? `Sem ${nome} há ${parada} dias (o último foi em ${dataCompleta(ult)}).` : `Nenhum ${nome} desde o início, em ${dataCompleta(g.inicio)} (há ${parada} dias).`;
    return rec("parada", 50 + Math.min(parada, 60) / 6, comPasso(texto), fonteRitmo(d, atual, hoje), acaoAvancar(g));
  }

  if (passo) {
    const feitos = `${progressoTexto(d.meta)}.`;
    return rec("destravar", passo.atrasado ? 55 : 40, `${passo.texto} ${feitos}`, fonteRitmo(d, atual, hoje), { tipo: "abrir", rotulo: g.medicao === "marcos" ? "Ver marcos" : "Ver tarefas" });
  }
  return null;
}

/** "O que fazer agora": no máximo `max` recomendações (uma por meta), da mais urgente para a menos urgente. */
export function recomendar(dados: DadosMeta[], hoje: string, max = MAX_RECOMENDACOES): Recomendacao[] {
  const prazo = (x: Recomendacao) => dados.find((d) => d.meta.goal.id === x.goalId)?.meta.goal.prazo ?? "9999-12-31";
  return dados.flatMap((d) => {
    const r = recomendarMeta(d, hoje);
    return r ? [r] : [];
  })
    .sort((a, b) => b.urgencia - a.urgencia || (prazo(a) < prazo(b) ? -1 : prazo(a) > prazo(b) ? 1 : 0) || a.titulo.localeCompare(b.titulo, "pt-BR"))
    .slice(0, Math.max(0, max));
}
