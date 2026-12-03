import { falaNaturalEnabled } from "./voz/fala-config.ts";
// Servidor: transforma as ações propostas pelo modelo (src/lib/acoes.ts) em cartões, resolvendo os nomes para ids
// SÓ entre os itens da própria pessoa (cliente da SESSÃO + filtro por user_id, além da RLS). Nada é gravado aqui.
import { nomeCategoria } from "./finance/tetos.ts";
import { insights, type InTask } from "./insights.ts";
import { ACEITAR, pendentes, type Resposta } from "./percepcoes.ts";
import { spNow } from "./briefing.ts";
import { ITEM_COLS, nomeChave, type ItemCompra } from "./lista-compras/types.ts";
import { comigoNo, sabadoDe, type AjusteFilhos, type ConfigFilhos } from "./filhos/agenda.ts";
import { carregarAgenda } from "./filhos/carregar.ts";
import type { AcaoProposta } from "./acoes.ts";
import { DESTINO_NOME, matchByName, norm } from "./acoes.ts";
import { AREAS } from "./meta.ts";
import type { AgenteMudancas, ChatAction, GastoMudancas, TarefaMudancas } from "./chat-actions.ts";
import { FERRAMENTAS, ferramentasDe } from "./agentes/ferramentas.ts";
import type { CalEvent } from "./google-format.ts";
import type { SessionDb } from "./core/types.ts";
import { hojeSP, isoDia } from "./finance/datas.ts";
import { calcularSalario } from "./finance/salario.ts";
import { GASTO_COLS, ITEM_COLS as ITEM_COLS_FIN, MES_COLS, loadMes, toGasto, toItem, toItemMes } from "./finance/load.ts";
import { proporFixos, ultimoValor, type FixoProposto } from "./finance/fixos.ts";
import { nomeMes } from "./finance/mes-texto.ts";
import { pendentesAConfirmar, semMarca } from "./finance/a-confirmar.ts";
import { MAX_REGRAS, rotuloRegra, sugestaoRegra, type Regra } from "./finance/regras.ts";
import type { Gasto } from "./finance/types.ts";
import type { Agregacao, Medicao } from "./goals/types.ts";
import { planejarAgenda } from "./goals/agenda.ts";
import { resolverInvestLista } from "./investimentos/lista-resolver.ts";
import { resolverInvestFundo } from "./investimentos/fundos/resolver.ts";
import type { FundoCatalogo } from "./investimentos/fundos/cvm.ts";
import type { AtivoLista } from "./investimentos/lista.ts";
import { resolverDieta } from "./dieta/resolver.ts";
import { TIPOS_DIETA, type AcaoDieta } from "./dieta/acoes.ts";

type GoalRow = { id: string; titulo: string; medicao: Medicao; unidade: string | null; agregacao: Agregacao; status: string; valor_alvo?: number | string | null; prazo?: string | null };
/** Agenda do Google (só no servidor, com o token da própria pessoa); ausente nos testes que não usam agenda. */
export type CalendarLookup = (from: Date, to: Date) => Promise<CalEvent[]>;
/** E-mails não lidos da própria pessoa (token só no servidor), para as percepções. */
export type InboxLookup = () => Promise<{ from: string; subject: string; snippet: string; date: string; important: boolean }[]>;
type Opts = { /** FINANCE_REGRAS_ENABLED: regras de classificação (fin_regras). */ regras?: boolean; /** Minha lista (Investimentos): interruptor e busca do papel no provedor. */ investLista?: boolean; /** DIETA_ENABLED. */ dieta?: boolean; buscarAtivo?: (q: string) => Promise<AtivoLista | null>; /** Meus fundos: interruptor e cadastro da CVM. */ investFundos?: boolean; catalogoFundos?: () => Promise<FundoCatalogo[]>; listaCompras?: boolean; agendaFilhos?: boolean; goals: boolean; finance: boolean; modeling3d?: boolean; calendar?: CalendarLookup; inbox?: InboxLookup; now?: number; blocked?: (text: string) => boolean };

/** Área do agente: só as da lista de Agentes (como na tela); outra coisa vira nulo. */
function areaDe(v: string | null): string | null {
  if (!v) return null;
  return AREAS.find((x) => norm(x) === norm(v)) ?? null;
}

/** Ações resolvidas e avisos do que não deu para achar (o app mostra, sem inventar). */
export async function resolveAcoes(db: SessionDb, userId: string, acoes: AcaoProposta[], opts: Opts): Promise<{ actions: ChatAction[]; misses: string[] }> {
  const actions: ChatAction[] = [];
  const misses: string[] = [];
  const now = opts.now ?? Date.now();
  const blocked = opts.blocked ?? (() => false);
  const cache: { goals?: GoalRow[]; tasks?: { id: number; title: string }[]; reminders?: { id: number; text: string; due_at: string }[]; closed?: { id: number; title: string }[]; agents?: { id: number; name: string; area: string; instructions: string; active: boolean }[]; projects?: { id: number; name: string; goal?: string | null }[]; snoozable?: { id: number; text: string; due_at: string }[]; memorias?: { id: number; content: string; status: string }[]; gastos?: Gasto[]; eventos?: CalEvent[] } = {};

  const goals = async () => {
    if (!cache.goals) {
      const r = await db.from("goals").select("id, titulo, medicao, unidade, agregacao, status, valor_alvo, prazo").eq("user_id", userId).in("status", ["ativa", "pausada"]).limit(200);
      cache.goals = r.error ? [] : (r.data as GoalRow[]);
    }
    return cache.goals;
  };
  const tasks = async () => {
    if (!cache.tasks) {
      const r = await db.from("tasks").select("id, title").eq("user_id", userId).eq("status", "open").limit(500);
      cache.tasks = r.error ? [] : (r.data as { id: number; title: string }[]);
    }
    return cache.tasks;
  };
  const reminders = async () => {
    if (!cache.reminders) {
      const r = await db.from("reminders").select("id, text, due_at").eq("user_id", userId).eq("status", "pending").limit(200);
      cache.reminders = r.error ? [] : (r.data as { id: number; text: string; due_at: string }[]);
    }
    return cache.reminders;
  };
  // Tarefas já feitas ou canceladas (para reabrir) e lembretes pendentes ou já avisados (para adiar).
  const closedTasks = async () => {
    if (!cache.closed) {
      const r = await db.from("tasks").select("id, title").eq("user_id", userId).in("status", ["done", "cancelled"]).order("updated_at", { ascending: false }).limit(200);
      cache.closed = r.error ? [] : (r.data as { id: number; title: string }[]);
    }
    return cache.closed;
  };
  const agents = async () => {
    if (!cache.agents) {
      const r = await db.from("agents").select("id, name, area, instructions, active, ferramentas, teto_mensal_usd").eq("user_id", userId).limit(100);
      cache.agents = r.error ? [] : (r.data as { id: number; name: string; area: string; instructions: string; active: boolean }[]);
    }
    return cache.agents;
  };
  const projects = async () => {
    if (!cache.projects) {
      const r = await db.from("projects").select("id, name, goal").eq("user_id", userId).in("status", ["active", "paused"]).limit(100);
      cache.projects = r.error ? [] : (r.data as { id: number; name: string; goal?: string | null }[]);
    }
    return cache.projects;
  };
  const snoozable = async () => {
    if (!cache.snoozable) {
      const r = await db.from("reminders").select("id, text, due_at").eq("user_id", userId).in("status", ["pending", "sent"]).order("due_at", { ascending: false }).limit(200);
      cache.snoozable = r.error ? [] : (r.data as { id: number; text: string; due_at: string }[]);
    }
    return cache.snoozable;
  };
  // Gastos já lançados (os 300 mais recentes) e eventos da agenda de ontem a 45 dias à frente.
  const gastos = async () => {
    if (!cache.gastos) {
      const r = await db.from("fin_gastos").select(GASTO_COLS).eq("user_id", userId).order("ano", { ascending: false }).order("mes", { ascending: false }).order("dia", { ascending: false }).limit(300);
      cache.gastos = r.error ? [] : (r.data as Record<string, unknown>[]).map(toGasto);
    }
    return cache.gastos;
  };
  // Regras de classificação da pessoa. null = desligadas ou ilegíveis (tabela ainda não criada): nada é proposto nem sugerido.
  let regrasCache: Regra[] | null | undefined;
  const regras = async (): Promise<Regra[] | null> => {
    if (regrasCache !== undefined) return regrasCache;
    if (!opts.regras) return (regrasCache = null);
    const r = await db.from("fin_regras").select("id, termo, categoria").eq("user_id", userId).limit(MAX_REGRAS);
    regrasCache = r.error || !Array.isArray(r.data) ? null : (r.data as Regra[]);
    return regrasCache;
  };
  /** "Sempre classificar 'X' como Y?" depois de confirmar ou corrigir a categoria (só com as regras ligadas e legíveis). */
  const sugerir = async (descricao: string, categoria: string) => {
    const lista = await regras();
    const s = lista ? sugestaoRegra(lista, descricao, categoria) : null;
    return s && !blocked(s.termo) && !blocked(s.categoria) ? { sugestaoRegra: s } : {};
  };
  const eventos = async () => {
    if (!cache.eventos) {
      if (!opts.calendar) throw new Error("sem agenda");
      cache.eventos = (await opts.calendar(new Date(now - 86_400_000), new Date(now + 45 * 86_400_000))).filter((e) => e.id && !e.declined);
    }
    return cache.eventos;
  };
  const noEventos = () => misses.push("Não consegui abrir sua agenda do Google agora. Confira a conexão em Configurações.");
  /** Acha UM gasto: o valor e a data (se ditos) filtram; o nome casa com a descrição ou a categoria. Ambíguo: pede mais detalhe. */
  const findGasto = async (nome: string, valor: number | null, data: string | null): Promise<Gasto | null> => {
    const iso = (g: Gasto) => isoDia({ ano: g.ano, mes: g.mes, dia: g.dia });
    const cand = (await gastos()).filter((g) => (valor === null || Math.abs(g.valor - valor) < 0.005) && (!data || iso(g) === data));
    const label = (x: Gasto) => `${x.descricao} ${x.categoria}`;
    // Apagar ou mudar gasto é sério: se o nome cabe em mais de um gasto, não escolhe (pede valor ou dia).
    const q = norm(nome);
    const varios = q ? cand.filter((x) => norm(label(x)).includes(q)).length > 1 : false;
    const g = varios ? null : nome ? matchByName(cand, label, nome) : cand.length === 1 ? cand[0] : null;
    if (!g) misses.push(cand.length > 1 || (nome && !cand.length) ? (cand.length > 1 ? "Achei mais de um gasto assim. Diga o valor e o dia." : `Não achei o gasto "${nome}".`) : "Não achei esse gasto. Diga o nome, o valor ou o dia.");
    return g;
  };
  // Fase Conversa: cadastro e valores do ano do mês-alvo e do anterior (para o último valor de cada conta fixa).
  const contasAno = async (ano: number) => {
    const [it, ms] = await Promise.all([
      db.from("fin_itens").select(ITEM_COLS_FIN).eq("user_id", userId).limit(1000),
      db.from("fin_item_meses").select(MES_COLS).eq("user_id", userId).in("ano", [ano - 1, ano]).limit(10000),
    ]);
    if (it.error || ms.error) throw new Error("fin_leitura");
    return { itens: ((it.data ?? []) as Record<string, unknown>[]).map(toItem), meses: ((ms.data ?? []) as Record<string, unknown>[]).map(toItemMes) };
  };
  const contasDoMes = async () => {
    const hoje = hojeSP(now);
    const d = await loadMes(db, userId, hoje.ano, hoje.mes);
    const doMes = new Map(d.meses.filter((m) => m.ano === hoje.ano && m.mes === hoje.mes).map((m) => [m.item_id, m]));
    return { hoje, doMes, contas: d.itens.filter((i) => i.tipo === "despesa" && doMes.has(i.id)) };
  };
  // Memórias da pessoa (pendentes e aprovadas): aprovar só acha pendentes; recusar, só pendentes; esquecer, só aprovadas.
  const memorias = async (status: "pending" | "approved") => {
    if (!cache.memorias) {
      const r = await db.from("memories").select("id, content, status").eq("user_id", userId).order("created_at", { ascending: false }).limit(400);
      cache.memorias = r.error ? [] : (r.data as { id: number; content: string; status: string }[]);
    }
    return cache.memorias.filter((m) => m.status === status);
  };
  const findGoal = async (nome: string) => {
    const g = matchByName(await goals(), (x) => x.titulo, nome);
    if (!g) misses.push(`Não achei a meta "${nome}". Diga o nome como está em Metas.`);
    return g;
  };

  let agenda: { config: ConfigFilhos | null; ajustes: AjusteFilhos[] } | null = null;
  const agendaFilhos = async () => (agenda ??= await carregarAgenda(db, userId).catch(() => ({ config: null, ajustes: [] })));
  // Configuração proposta no MESMO pedido: as trocas seguintes já são calculadas sobre ela.
  let configNova: ConfigFilhos | null = null;
  const trocasNoPedido = acoes.filter((x) => x.tipo === "filhos_troca").length;

  // Minha lista (Investimentos): resolvida à parte (src/lib/investimentos/lista-resolver.ts), só entre os itens da pessoa.
  const invest = await resolverInvestLista(db, userId, acoes.filter((a): a is Extract<AcaoProposta, { tipo: "invest_lista_adicionar" | "invest_lista_remover" }> => a.tipo === "invest_lista_adicionar" || a.tipo === "invest_lista_remover"), { ligado: !!opts.investLista, blocked, buscar: opts.buscarAtivo })
    .catch(() => ({ actions: [], misses: ["Não consegui preparar uma das ações agora. Tente de novo."] }));
  actions.push(...invest.actions);
  misses.push(...invest.misses);
  // Meus fundos (Investimentos): src/lib/investimentos/fundos/resolver.ts, só entre os fundos da pessoa.
  const fundos = await resolverInvestFundo(db, userId, acoes.filter((a): a is Extract<AcaoProposta, { tipo: "invest_fundo_adicionar" | "invest_fundo_remover" }> => a.tipo === "invest_fundo_adicionar" || a.tipo === "invest_fundo_remover"), { ligado: !!opts.investFundos, blocked, catalogo: opts.catalogoFundos })
    .catch(() => ({ actions: [], misses: ["Não consegui preparar uma das ações agora. Tente de novo."] }));
  actions.push(...fundos.actions);
  misses.push(...fundos.misses);
  // Dieta: resolvida à parte (src/lib/dieta/resolver.ts), só com os dados da própria pessoa.
  const dieta = await resolverDieta(db, userId, acoes.filter((a): a is AcaoDieta => (TIPOS_DIETA as readonly string[]).includes(a.tipo)), { ligado: !!opts.dieta, blocked, now })
    .catch(() => ({ actions: [], misses: ["Não consegui preparar o registro da Dieta agora. Tente de novo."] }));
  actions.push(...dieta.actions);
  misses.push(...dieta.misses);
  for (const a of acoes) {
    try {
      switch (a.tipo) {
        case "filhos_configurar": {
          if (!opts.agendaFilhos) break;
          const { config } = await agendaFilhos();
          const nova: ConfigFilhos = { ancora: sabadoDe(a.data), inicio: a.inicio ?? config?.inicio ?? "sexta", fim: a.fim ?? config?.fim ?? "domingo", feriadoSegue: a.feriado_segue ?? config?.feriadoSegue ?? true };
          if (config && config.inicio === nova.inicio && config.fim === nova.fim && config.feriadoSegue === nova.feriadoSegue && comigoNo(nova.ancora, config, []).comigo) {
            misses.push("A Agenda de filhos já está assim. Nada para mudar.");
            break;
          }
          configNova = nova;
          // O cartão da configuração vem antes das trocas (elas dependem dele).
          actions.unshift({ kind: "filhos_config", ...nova, anterior: config });
          break;
        }
        case "filhos_mudanca_remover": {
          if (!opts.agendaFilhos) break;
          const { ajustes } = await agendaFilhos();
          const sabado = sabadoDe(a.data);
          const rec = ajustes.find((x) => x.tipo === "recorrencia" && x.data === sabado);
          if (rec) actions.push({ kind: "filhos_mudanca_remover", id: rec.id, sabado, comigo: rec.comigo });
          else misses.push("Não há mudança de alternância começando nesse fim de semana.");
          break;
        }
        case "filhos_troca": case "filhos_troca_desfazer": case "filhos_mudar": {
          if (!opts.agendaFilhos) break;
          const carregada = await agendaFilhos();
          const config = configNova ?? carregada.config;
          // Com referência nova no mesmo pedido, as trocas antigas não valem para o cálculo (a troca guardada continua valendo no app).
          const ajustes = configNova ? carregada.ajustes.filter((x) => x.tipo === "troca") : carregada.ajustes;
          if (!config) { misses.push("Primeiro preciso saber um fim de semana em que as crianças ficam com você. Me diga qual é, que eu configuro."); break; }
          const sabado = sabadoDe(a.data);
          const atual = comigoNo(sabado, config, ajustes);
          if (a.tipo === "filhos_mudar") { actions.push({ kind: "filhos_mudar", sabado, comigo: a.comigo }); break; }
          const troca = ajustes.find((x) => x.tipo === "troca" && x.data === sabado);
          if (a.tipo === "filhos_troca_desfazer") {
            if (troca) actions.push({ kind: "filhos_troca_remover", id: troca.id, sabado, comigo: troca.comigo });
            else misses.push("Esse fim de semana não tem troca; já está no combinado.");
            break;
          }
          const alvo = a.comigo ?? !atual.comigo;
          // Num pedido com vários fins de semana, os que já estão certos ficam quietos (sem cartão e sem aviso).
          if (alvo === atual.comigo && atual.origem !== "troca") { if (trocasNoPedido <= 1) misses.push(`Esse fim de semana já está ${alvo ? "com você" : "com o outro responsável"}.`); break; }
          if (alvo === atual.comigo) break;
          actions.push({ kind: "filhos_troca", sabado, comigo: alvo });
          break;
        }
        case "lista_compra_adicionar":
          if (opts.listaCompras && !blocked(a.nome)) actions.push({ kind: "lista_compra_adicionar", nome: a.nome });
          break;
        case "lista_compra_marcar": case "lista_compra_reabrir": case "lista_compra_remover": {
          if (!opts.listaCompras || blocked(a.nome)) break;
          const { data, error } = await db.from("lista_compras_itens").select(ITEM_COLS).eq("user_id", userId)
            .eq("nome_chave", nomeChave(a.nome)).maybeSingle();
          const item = data as ItemCompra | null;
          if (error || !item || blocked(item.nome)) {
            misses.push("Não achei esse item. Diga o nome como aparece na Lista de compras.");
            break;
          }
          if (a.tipo === "lista_compra_remover") actions.push({ kind: "lista_compra_remover", id: item.id, nome: item.nome });
          else if (item.comprado === (a.tipo === "lista_compra_marcar")) misses.push(item.comprado ? "Esse item já está comprado." : "Esse item já está pendente.");
          else actions.push({ kind: "lista_compra_status", id: item.id, nome: item.nome, comprado: a.tipo === "lista_compra_marcar" });
          break;
        }
        case "meta_criar":
          if (!opts.goals) break;
          if (blocked(a.titulo)) break;
          actions.push({ kind: "meta_nova", titulo: a.titulo, medicao: a.medicao, unidade: a.unidade, alvo: a.alvo, inicial: a.inicial, prazo: a.prazo, categoria: a.categoria, marcos: a.marcos });
          break;
        case "meta_registrar": case "meta_concluir": {
          if (!opts.goals) break;
          const g = await findGoal(a.meta);
          if (!g) break;
          if (a.tipo === "meta_registrar") {
            if (g.medicao !== "numerica" && g.medicao !== "percentual") { misses.push(`A meta "${g.titulo}" é medida por ${g.medicao === "marcos" ? "marcos" : "tarefas"}: conclua um marco ou uma tarefa dela.`); break; }
            if (g.medicao === "percentual" && a.valor > 100) break;
            actions.push({ kind: "meta", d: { goalId: g.id, titulo: g.titulo, unidade: g.medicao === "percentual" ? "%" : g.unidade, acao: "registrar", valor: a.valor, data: a.data ?? isoDia(hojeSP(now)), agregacao: g.agregacao } });
          } else {
            actions.push({ kind: "meta", d: { goalId: g.id, titulo: g.titulo, unidade: g.unidade, acao: "concluir", valor: null, data: null, agregacao: g.agregacao } });
          }
          break;
        }
        case "meta_pausar": case "meta_retomar": case "meta_arquivar": {
          if (!opts.goals) break;
          const g = await findGoal(a.meta);
          if (!g) break;
          const para = a.tipo === "meta_pausar" ? "pausada" : a.tipo === "meta_retomar" ? "ativa" : "arquivada";
          if (para === "pausada" && g.status === "pausada") { misses.push(`A meta "${g.titulo}" já está pausada.`); break; }
          if (para === "ativa" && g.status !== "pausada") { misses.push(`A meta "${g.titulo}" não está pausada.`); break; }
          actions.push({ kind: "meta_status", goalId: g.id, titulo: g.titulo, para });
          break;
        }
        case "meta_editar": {
          if (!opts.goals || (a.titulo && blocked(a.titulo))) break;
          const g = await findGoal(a.meta);
          if (!g) break;
          const mudancas: { titulo?: string; alvo?: number; prazo?: string } = {};
          if (a.titulo && a.titulo !== g.titulo) mudancas.titulo = a.titulo;
          if (a.alvo !== null) {
            if (g.medicao !== "numerica") { misses.push(`A meta "${g.titulo}" não tem alvo em número.`); break; }
            if (g.valor_alvo == null || Number(g.valor_alvo) !== a.alvo) mudancas.alvo = a.alvo;
          }
          if (a.prazo && a.prazo !== g.prazo) mudancas.prazo = a.prazo;
          if (!Object.keys(mudancas).length) { misses.push(`A meta "${g.titulo}" já está assim. Nada para mudar.`); break; }
          actions.push({ kind: "meta_editar", goalId: g.id, titulo: g.titulo, unidade: g.unidade, mudancas });
          break;
        }
        case "projeto_editar": case "projeto_arquivar": {
          if (a.tipo === "projeto_editar" && ((a.nome && blocked(a.nome)) || (a.objetivo && blocked(a.objetivo)))) break;
          const p = matchByName(await projects(), (x) => x.name, a.projeto);
          if (!p) { misses.push(`Não achei o projeto "${a.projeto}". Diga o nome como está em Projetos.`); break; }
          if (a.tipo === "projeto_arquivar") { actions.push({ kind: "projeto_arquivar", id: p.id, nome: p.name }); break; }
          const mudancas: { nome?: string; objetivo?: string } = {};
          if (a.nome && a.nome !== p.name) mudancas.nome = a.nome;
          if (a.objetivo !== null && a.objetivo !== (p.goal ?? "")) mudancas.objetivo = a.objetivo;
          if (!Object.keys(mudancas).length) { misses.push(`O projeto "${p.name}" já está assim. Nada para mudar.`); break; }
          actions.push({ kind: "projeto_editar", id: p.id, nome: p.name, mudancas });
          break;
        }
        case "meta_marco": {
          if (!opts.goals || blocked(a.titulo)) break;
          const g = await findGoal(a.meta);
          if (g) actions.push({ kind: "marco", goalId: g.id, meta: g.titulo, titulo: a.titulo, data: a.data });
          break;
        }
        case "meta_marco_concluir": {
          if (!opts.goals) break;
          const g = await findGoal(a.meta);
          if (!g) break;
          const r = await db.from("goal_milestones").select("id, titulo, concluido_em").eq("user_id", userId).eq("goal_id", g.id).limit(100);
          const abertos = r.error ? [] : (r.data as { id: string; titulo: string; concluido_em: string | null }[]).filter((m) => !m.concluido_em);
          const m = matchByName(abertos, (x) => x.titulo, a.marco);
          if (m) actions.push({ kind: "marco_ok", goalId: g.id, marcoId: m.id, meta: g.titulo, titulo: m.titulo });
          else misses.push(`Não achei o marco "${a.marco}" em aberto na meta "${g.titulo}".`);
          break;
        }
        case "meta_tarefa": {
          if (!opts.goals || blocked(a.tarefa)) break;
          const g = await findGoal(a.meta);
          if (g) actions.push({ kind: "meta_tarefa", goalId: g.id, meta: g.titulo, titulo: a.tarefa, prazo: a.prazo });
          break;
        }
        case "meta_projeto": {
          if (!opts.goals || blocked(a.projeto)) break;
          const g = await findGoal(a.meta);
          if (!g) break;
          const p = matchByName(await projects(), (x) => x.name, a.projeto);
          if (!p) { misses.push(`Não achei o projeto "${a.projeto}". Diga o nome como está em Projetos.`); break; }
          // Vínculos da própria pessoa (leitura da sessão). Se a tabela não responder, não escolhe por ela: avisa.
          const r = await db.from("goal_projects").select("goal_id, project_id").eq("user_id", userId).eq("goal_id", g.id).eq("project_id", p.id).limit(1);
          if (r.error) { misses.push("Não consegui conferir os projetos da meta agora. Tente de novo."); break; }
          const ligado = (r.data ?? []).length > 0;
          if (a.desligar && !ligado) { misses.push(`A meta "${g.titulo}" não está ligada ao projeto "${p.name}".`); break; }
          if (!a.desligar && ligado) { misses.push(`A meta "${g.titulo}" já está ligada ao projeto "${p.name}".`); break; }
          actions.push({ kind: "meta_projeto", goalId: g.id, projectId: p.id, meta: g.titulo, projeto: p.name, desligar: a.desligar });
          break;
        }
        case "meta_agenda": {
          if (!opts.goals) break;
          const g = await findGoal(a.meta);
          if (!g) break;
          // O título da meta vai para o evento no Google: termo bloqueado não sai do app.
          if (blocked(g.titulo)) break;
          let lista: CalEvent[];
          try { lista = await eventos(); } catch { noEventos(); break; }
          const plano = planejarAgenda({ now, vezes: a.vezes, semanas: a.semanas, periodo: a.periodo, duracaoMin: a.duracaoMin, ocupados: lista });
          if (!plano.blocos.length) { misses.push(`Não achei horário livre para a meta "${g.titulo}" nesse período nas próximas semanas.`); break; }
          actions.push({ kind: "meta_agenda", goalId: g.id, meta: g.titulo, blocos: plano.blocos, pulados: plano.pulados, faltaram: plano.faltaram });
          break;
        }
        case "tarefa_concluir": case "tarefa_adiar": {
          const t = matchByName(await tasks(), (x) => x.title, a.tarefa);
          if (!t) { misses.push(`Não achei a tarefa "${a.tarefa}" entre as abertas.`); break; }
          actions.push(a.tipo === "tarefa_concluir" ? { kind: "tarefa_ok", id: t.id, titulo: t.title } : { kind: "tarefa_adiar", id: t.id, titulo: t.title, prazo: a.prazo });
          break;
        }
        case "tarefa_cancelar": {
          const t = matchByName(await tasks(), (x) => x.title, a.tarefa);
          if (t) actions.push({ kind: "tarefa_cancelar", id: t.id, titulo: t.title });
          else misses.push(`Não achei a tarefa "${a.tarefa}" entre as abertas.`);
          break;
        }
        case "tarefa_reabrir": {
          const t = matchByName(await closedTasks(), (x) => x.title, a.tarefa);
          if (t) actions.push({ kind: "tarefa_reabrir", id: t.id, titulo: t.title });
          else misses.push(`Não achei a tarefa "${a.tarefa}" entre as feitas ou canceladas.`);
          break;
        }
        case "tarefa_editar": {
          if (a.titulo && blocked(a.titulo)) break;
          const t = matchByName(await tasks(), (x) => x.title, a.tarefa);
          if (!t) { misses.push(`Não achei a tarefa "${a.tarefa}" entre as abertas.`); break; }
          const mudancas: TarefaMudancas = {};
          if (a.titulo) mudancas.titulo = a.titulo;
          if (a.prioridade) mudancas.prioridade = a.prioridade;
          if (a.prazo) mudancas.prazo = a.prazo;
          if (a.projeto) {
            const p = matchByName(await projects(), (x) => x.name, a.projeto);
            if (!p) { misses.push(`Não achei o projeto "${a.projeto}". Diga o nome como está em Projetos.`); break; }
            mudancas.projetoId = p.id;
            mudancas.projeto = p.name;
          }
          actions.push({ kind: "tarefa_editar", id: t.id, titulo: t.title, mudancas });
          break;
        }
        case "lembrete_adiar": {
          const r = matchByName(await snoozable(), (x) => x.text, a.lembrete);
          if (r) actions.push({ kind: "lembrete_adiar", id: r.id, text: r.text, dueAt: r.due_at, novoDueAt: a.quando });
          else misses.push(`Não achei o lembrete "${a.lembrete}".`);
          break;
        }
        case "lembrete_cancelar": {
          const r = matchByName(await reminders(), (x) => x.text, a.lembrete);
          if (r) actions.push({ kind: "lembrete_off", id: r.id, text: r.text, dueAt: r.due_at });
          else misses.push(`Não achei o lembrete "${a.lembrete}" entre os pendentes.`);
          break;
        }
        // Concluir vale para o pendente e para o já avisado (o aviso saiu, mas a pessoa ainda não fez).
        case "lembrete_concluir": {
          const r = matchByName(await snoozable(), (x) => x.text, a.lembrete);
          if (r) actions.push({ kind: "lembrete_ok", id: r.id, text: r.text, dueAt: r.due_at });
          else misses.push(`Não achei o lembrete "${a.lembrete}".`);
          break;
        }
        case "conta_valor": {
          if (!opts.finance) break;
          const { hoje, doMes, contas } = await contasDoMes();
          const c = matchByName(contas, (x) => x.nome, a.conta);
          if (!c) { misses.push(`Não achei a conta "${a.conta}" neste mês. Confira o nome em Financeiro.`); break; }
          const m = doMes.get(c.id)!;
          if (Math.abs(m.valor - a.valor) < 0.005) { misses.push(`A conta "${c.nome}" já está com esse valor neste mês.`); break; }
          actions.push({ kind: "conta_valor", itemId: c.id, nome: c.nome, antes: m.valor, valor: a.valor, escopo: a.escopo, ano: hoje.ano, mes: hoje.mes });
          break;
        }
        case "conta_paga": case "conta_desmarcar": {
          // Fase Conversa: o mês dito ("de novembro") ou o atual. Procura primeiro entre as contas com valor no mês, depois entre todas.
          if (!opts.finance) break;
          const hoje = hojeSP(now);
          const alvo = a.mes && a.ano ? { ano: a.ano, mes: a.mes } : { ano: hoje.ano, mes: hoje.mes };
          const atual = alvo.ano === hoje.ano && alvo.mes === hoje.mes;
          const noMes = atual ? "neste mês" : `em ${nomeMes(alvo)}`;
          const { itens, meses } = await contasAno(alvo.ano);
          const despesas = itens.filter((i) => i.tipo === "despesa");
          const doMes = new Map(meses.filter((m) => m.ano === alvo.ano && m.mes === alvo.mes).map((m) => [m.item_id, m]));
          const c = matchByName(despesas.filter((i) => doMes.has(i.id)), (x) => x.nome, a.conta) ?? matchByName(despesas, (x) => x.nome, a.conta);
          const auto = a.tipo === "conta_paga" && a.auto === true;
          if (!c) {
            // Reconhecido por regra e sem valor dito: pode ser só conversa ("paguei o almoço"); não avisa.
            if (!(auto && a.valor === undefined)) misses.push(`Não achei a conta "${a.conta}" ${noMes}. Confira o nome em Financeiro.${auto ? " Se foi um gasto do dia a dia, diga: gastei, o valor e onde." : ""}`);
            break;
          }
          const m = doMes.get(c.id);
          if (a.tipo === "conta_desmarcar") {
            if (!m || !m.pago) { misses.push(`A conta "${c.nome}" já está em aberto ${noMes}.`); break; }
            actions.push({ kind: "conta_desmarcar", itemId: c.id, nome: c.nome, valor: m.valor, ano: alvo.ano, mes: alvo.mes });
            break;
          }
          if (m?.pago) { misses.push(`A conta "${c.nome}" já está marcada como paga ${noMes}.`); break; }
          if (m) {
            const muda = a.valor !== undefined && Math.abs(a.valor - m.valor) >= 0.005;
            actions.push({ kind: "conta_paga", itemId: c.id, nome: c.nome, valor: muda ? a.valor! : m.valor, ano: alvo.ano, mes: alvo.mes, ...(muda ? { antes: m.valor } : {}) });
            break;
          }
          // Sem valor no mês: usa o valor dito ou o último dos meses anteriores (lança já pago).
          const valor = a.valor ?? ultimoValor(meses, c.id, alvo)?.valor ?? null;
          if (valor === null) { misses.push(`A conta "${c.nome}" não tem valor ${noMes}. Diga quanto pagou: "paguei a ${c.nome.toLowerCase()} de 120".`); break; }
          actions.push({ kind: "conta_paga", itemId: c.id, nome: c.nome, valor, ano: alvo.ano, mes: alvo.mes, antes: null });
          break;
        }
        case "conta_lancar_fixos": {
          if (!opts.finance) break;
          const hoje = hojeSP(now);
          const alvo = a.mes && a.ano ? { ano: a.ano, mes: a.mes } : { ano: hoje.ano, mes: hoje.mes };
          const { itens, meses } = await contasAno(alvo.ano);
          const p = proporFixos(itens, meses, alvo);
          // "só a luz e a internet" / "menos a faxina": filtra pelos nomes, só entre as propostas (contas da própria pessoa).
          // Termo bloqueado ou dado sensível no nome: fica de fora (a pessoa lança pela tela).
          const bloqueadas = p.itens.filter((x) => blocked(x.nome)).length;
          let lista = p.itens.filter((x) => !blocked(x.nome));
          if (bloqueadas) misses.push(`${bloqueadas === 1 ? "Uma conta ficou" : `${bloqueadas} contas ficaram`} de fora pela regra de privacidade. Lance pela tela do Financeiro.`);
          if (a.itens?.length) lista = a.itens.map((n) => matchByName(lista, (x) => x.nome, n)).filter((x): x is FixoProposto => Boolean(x)).filter((x, i, arr) => arr.indexOf(x) === i);
          if (a.exceto?.length) { const fora = new Set(a.exceto.map((n) => matchByName(lista, (x) => x.nome, n)?.itemId).filter(Boolean)); lista = lista.filter((x) => !fora.has(x.itemId)); }
          if (!lista.length) {
            misses.push(p.jaLancados && !p.itens.length ? `As contas fixas de ${nomeMes(alvo)} já estão lançadas.` : `Não achei contas fixas com valor nos meses anteriores para lançar em ${nomeMes(alvo)}.`);
            break;
          }
          const item = (x: FixoProposto) => ({ itemId: x.itemId, nome: x.nome, valor: x.valor });
          if (a.separado) {
            for (const x of lista.slice(0, 5)) actions.push({ kind: "fixos_lancar", ano: alvo.ano, mes: alvo.mes, itens: [item(x)], jaLancados: 0 });
            if (lista.length > 5) misses.push(`Mostrei 5 de ${lista.length} contas. Depois de confirmar, peça de novo para ver as outras.`);
          } else actions.push({ kind: "fixos_lancar", ano: alvo.ano, mes: alvo.mes, itens: lista.map(item), jaLancados: p.jaLancados });
          break;
        }
        case "gasto_confirmar": {
          if (!opts.finance) break;
          const pend = pendentesAConfirmar(await gastos());
          if (!pend.length) { misses.push("Não há gasto a confirmar."); break; }
          const q = norm(a.gasto);
          const varios = q ? pend.filter((x) => norm(`${x.descricao} ${x.categoria}`).includes(q)).length > 1 : false;
          const g = varios ? null : a.gasto ? matchByName(pend, (x) => `${semMarca(x.descricao)} ${x.categoria}`, a.gasto) : pend.length === 1 ? pend[0] : null;
          if (!g) { misses.push(pend.length > 1 && !a.gasto ? `Há ${pend.length} gastos a confirmar. Diga qual (a descrição ou o valor).` : `Não achei o gasto "${a.gasto}" entre os a confirmar.`); break; }
          const categoria = a.categoria ?? g.categoria;
          actions.push({ kind: "gasto_confirmar", id: g.id, valor: g.valor, data: isoDia({ ano: g.ano, mes: g.mes, dia: g.dia }), descricao: semMarca(g.descricao), descricaoAntes: g.descricao, categoria, categoriaAntes: g.categoria, ...(await sugerir(g.descricao, categoria)) });
          break;
        }
        case "gasto_apagar": {
          if (!opts.finance) break;
          const g = await findGasto(a.gasto, a.valor, a.data);
          if (g) actions.push({ kind: "gasto_apagar", id: g.id, valor: g.valor, categoria: g.categoria, descricao: g.descricao, data: isoDia({ ano: g.ano, mes: g.mes, dia: g.dia }) });
          break;
        }
        case "gasto_editar": {
          if (!opts.finance) break;
          if (a.descricao && blocked(a.descricao)) break;
          const g = await findGasto(a.gasto, a.de_valor, a.de_data);
          if (!g) break;
          const mudancas: GastoMudancas = {};
          if (a.valor !== null && Math.abs(a.valor - g.valor) >= 0.005) mudancas.valor = a.valor;
          if (a.categoria && a.categoria !== g.categoria) mudancas.categoria = a.categoria;
          if (a.descricao !== null && a.descricao !== g.descricao) mudancas.descricao = a.descricao;
          if (a.meio && a.meio !== g.meio) mudancas.meio = a.meio;
          const atual = isoDia({ ano: g.ano, mes: g.mes, dia: g.dia });
          if (a.data && a.data !== atual) mudancas.data = a.data;
          if (!Object.keys(mudancas).length) { misses.push("O gasto já está assim. Nada para mudar."); break; }
          const sug = mudancas.categoria ? await sugerir(mudancas.descricao ?? g.descricao, mudancas.categoria) : {};
          actions.push({ kind: "gasto_editar", id: g.id, atual: { valor: g.valor, categoria: g.categoria, descricao: g.descricao, data: atual }, mudancas, ...sug });
          break;
        }
        case "evento_editar": case "evento_apagar": {
          if (a.tipo === "evento_editar" && a.titulo && blocked(a.titulo)) break;
          let lista: CalEvent[];
          try { lista = await eventos(); } catch { noEventos(); break; }
          const e = matchByName(lista, (x) => x.title, a.evento);
          if (!e || !e.id) { misses.push(`Não achei o evento "${a.evento}" nos próximos dias.`); break; }
          if (a.tipo === "evento_apagar") { actions.push({ kind: "evento_apagar", eventId: e.id, title: e.title, start: e.start, end: e.end }); break; }
          const mudancas: { title?: string; start?: string; end?: string; location?: string } = {};
          if (a.titulo && a.titulo !== e.title) mudancas.title = a.titulo;
          if (a.local && a.local !== e.where) mudancas.location = a.local;
          if (a.inicio || a.fim) {
            if (e.allDay) { misses.push(`O evento "${e.title}" dura o dia inteiro: mude o horário direto no Google Agenda.`); break; }
            const dur = Date.parse(e.end) - Date.parse(e.start);
            const start = a.inicio ?? e.start;
            const end = a.fim ?? new Date(Date.parse(start) + dur).toISOString();
            if (!(Date.parse(end) > Date.parse(start)) || Date.parse(end) - Date.parse(start) > 24 * 3_600_000) { misses.push("O fim do evento precisa ser depois do início, no máximo 24 horas."); break; }
            mudancas.start = new Date(start).toISOString();
            mudancas.end = new Date(end).toISOString();
          }
          if (!Object.keys(mudancas).length) { misses.push("O evento já está assim. Nada para mudar."); break; }
          actions.push({ kind: "evento_editar", eventId: e.id, title: e.title, start: e.start, end: e.end, mudancas });
          break;
        }
        case "memoria_aprovar": {
          const pend = await memorias("pending");
          if (a.todas) {
            if (!pend.length) { misses.push("Não há memórias pendentes para aprovar."); break; }
            actions.push({ kind: "memoria_aprovar", ids: pend.map((m) => m.id), texto: `${pend.length} ${pend.length === 1 ? "memória pendente" : "memórias pendentes"}` });
            break;
          }
          const m = matchByName(pend, (x) => x.content, a.memoria ?? "");
          if (m) actions.push({ kind: "memoria_aprovar", ids: [m.id], texto: m.content });
          else misses.push(`Não achei a memória pendente "${a.memoria}".`);
          break;
        }
        case "memoria_recusar": case "memoria_esquecer": {
          const lista = await memorias(a.tipo === "memoria_recusar" ? "pending" : "approved");
          const m = matchByName(lista, (x) => x.content, a.memoria);
          if (m) actions.push({ kind: a.tipo, id: m.id, texto: m.content });
          else misses.push(a.tipo === "memoria_recusar" ? `Não achei a memória pendente "${a.memoria}".` : `Não achei nada guardado sobre "${a.memoria}". Diga com outras palavras.`);
          break;
        }
        case "meta_registro_apagar": {
          if (!opts.goals) break;
          const g = await findGoal(a.meta);
          if (!g) break;
          const r = await db.from("goal_progress").select("id, valor, data").eq("user_id", userId).eq("goal_id", g.id).order("data", { ascending: false }).order("created_at", { ascending: false }).limit(60);
          const regs = (r.error || !Array.isArray(r.data) ? [] : r.data) as { id: string; valor: number; data: string }[];
          const reg = regs.find((x) => (a.valor === null || Number(x.valor) === a.valor) && (a.data === null || x.data === a.data));
          if (!reg) { misses.push(`Não achei esse registro na meta "${g.titulo}".`); break; }
          actions.push({ kind: "registro_apagar", goalId: g.id, registroId: reg.id, meta: g.titulo, valor: Number(reg.valor), unidade: g.unidade ?? null, data: reg.data });
          break;
        }
        case "conta_criar": {
          if (!opts.finance) break;
          if (blocked(`${a.nome} ${a.grupo ?? ""}`)) break;
          const hoje = hojeSP(now);
          actions.push({ kind: "conta_nova", contaTipo: a.contaTipo, nome: a.nome, grupo: a.grupo ?? (a.contaTipo === "receita" ? "Receitas" : "Geral"), valor: a.valor, dia: a.dia, escopo: a.todoMes ? "proximos" : "mes", ano: hoje.ano, mes: hoje.mes });
          break;
        }
        case "receita_principal": {
          if (!opts.finance) break;
          const r = await db.from("fin_itens").select("id, nome, tipo").eq("user_id", userId).eq("tipo", "receita").limit(100);
          const lista = (r.error || !Array.isArray(r.data) ? [] : r.data) as { id: string; nome: string }[];
          const it = matchByName(lista, (x) => x.nome, a.receita);
          if (!it) { misses.push(`Não achei a receita "${a.receita}" no Financeiro.`); break; }
          actions.push({ kind: "receita_principal", itemId: it.id, nome: it.nome });
          break;
        }
        case "peca3d_criar":
          if (!opts.modeling3d) { misses.push("O 3D Studio está desligado no momento."); break; }
          if (!blocked(a.pedido)) actions.push({ kind: "peca3d_criar", pedido: a.pedido });
          break;
        case "peca3d_abrir":
        case "peca3d_ajustar": {
          if (!opts.modeling3d) break;
          if (a.tipo === "peca3d_ajustar" && blocked(a.pedido)) break;
          const r = await db.from("pecas_3d").select("id, titulo, updated_at").eq("user_id", userId).order("updated_at", { ascending: false }).limit(50);
          const lista = (r.error || !Array.isArray(r.data) ? [] : r.data) as { id: string; titulo: string; updated_at: string }[];
          const p = a.busca ? matchByName(lista, (x) => x.titulo, a.busca) : lista[0];
          if (!p || blocked(p.titulo)) { misses.push(a.busca ? `Não achei a peça "${a.busca}" no 3D.` : "Você ainda não tem peças salvas no 3D."); break; }
          const quando = new Date(p.updated_at).toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
          if (a.tipo === "peca3d_ajustar") actions.push({ kind: "peca3d_ajustar", id: p.id, titulo: p.titulo.slice(0, 120), quando, pedido: a.pedido });
          else actions.push({ kind: "peca3d_abrir", id: p.id, titulo: p.titulo.slice(0, 120), quando });
          break;
        }
        case "percepcao": {
          // Recalcula as percepções de hoje no servidor (mesma regra da tela Hoje), só com dados da própria pessoa,
          // e tira as já respondidas: o modelo nunca escolhe o texto nem o horário.
          const sp = spNow(now);
          const fimDia = new Date(sp.start.getTime() + 86_400_000).toISOString();
          let evs: CalEvent[] | null = null;
          try { evs = (await eventos()).filter((e) => e.start < fimDia && e.end > sp.start.toISOString()); } catch { evs = null; }
          let mails: Awaited<ReturnType<InboxLookup>> | null = null;
          try { mails = opts.inbox ? (await opts.inbox()).filter((m) => !blocked(`${m.from} ${m.subject} ${m.snippet}`)) : null; } catch { mails = null; }
          const t = await db.from("tasks").select("title, due_date, priority").eq("user_id", userId).eq("status", "open").limit(200);
          const resp = await db.from("insight_respostas").select("tipo, decisao").eq("user_id", userId).eq("dia", sp.day);
          const lista = pendentes(insights({ events: evs, tasks: (t.error ? [] : t.data ?? []) as InTask[], mails, now, today: sp.day }), resp.error ? [] : ((resp.data ?? []) as Resposta[]));
          const ins = lista.find((x) => x.kind === a.percepcao);
          if (!ins) { misses.push("Não há esse aviso entre as percepções de hoje (ou você já respondeu)."); break; }
          const aceitar = ACEITAR[ins.kind];
          if (a.decisao === "aceitar" && !aceitar) { misses.push("Esse aviso só dá para ignorar."); break; }
          actions.push({ kind: "percepcao", tipo: ins.kind, decisao: a.decisao === "aceitar" ? "aceita" : "ignorada", texto: ins.text, rotulo: aceitar?.rotulo ?? null, ...(ins.ref ? { ref: ins.ref } : {}) });
          break;
        }
        case "teto_definir": {
          if (!opts.finance || blocked(a.categoria)) break;
          const categoria = nomeCategoria(a.categoria);
          const r = await db.from("fin_tetos").select("valor").eq("user_id", userId).eq("categoria", categoria).limit(1);
          const atual = !r.error && Array.isArray(r.data) && r.data[0] ? Number((r.data[0] as { valor: unknown }).valor) : null;
          if (a.valor === null && atual === null) { misses.push(`${categoria} não tem teto.`); break; }
          actions.push({ kind: "teto", categoria, valor: a.valor, anterior: atual });
          break;
        }
        case "regra_criar": case "regra_remover": {
          if (!opts.finance || !opts.regras) break;
          if (blocked(a.termo) || (a.tipo === "regra_criar" && blocked(a.categoria))) { misses.push("Esse termo está bloqueado pela regra de privacidade. Não guardei a regra."); break; }
          const lista = await regras();
          if (!lista) { misses.push("As regras de classificação não estão disponíveis agora."); break; }
          const atual = lista.find((r) => r.termo === a.termo) ?? null;
          if (a.tipo === "regra_remover") {
            if (!atual) { misses.push(`Não achei a regra de "${a.termo}".`); break; }
            actions.push({ kind: "regra", termo: atual.termo, categoria: atual.categoria, anterior: atual.categoria, remover: true });
            break;
          }
          const categoria = nomeCategoria(a.categoria);
          if (atual?.categoria === categoria) { misses.push(`A regra "${rotuloRegra(atual)}" já existe.`); break; }
          if (!atual && lista.length >= MAX_REGRAS) { misses.push(`Você chegou ao limite de ${MAX_REGRAS} regras. Remova uma no Financeiro para criar outra.`); break; }
          actions.push({ kind: "regra", termo: a.termo, categoria, anterior: atual?.categoria ?? null, remover: false });
          break;
        }
        case "nova_conversa":
          actions.push({ kind: "nova_conversa" });
          break;
        case "conversa_abrir": {
          // Só as conversas da própria pessoa: título e resumo pelo nome; se o nome não decide, a mais recente que casa na busca por texto.
          const r = await db.from("conversations").select("id, title, summary, updated_at").eq("user_id", userId).order("updated_at", { ascending: false }).limit(200);
          const lista = (r.error || !Array.isArray(r.data) ? [] : r.data) as { id: number; title: string | null; summary: string | null; updated_at: string }[];
          let c = matchByName(lista, (x) => x.title ?? "", a.busca) ?? matchByName(lista, (x) => `${x.title ?? ""} ${x.summary ?? ""}`, a.busca);
          if (!c) {
            const t = await db.from("conversations").select("id, title, summary, updated_at").eq("user_id", userId).textSearch("search", a.busca, { type: "websearch", config: "portuguese" }).order("updated_at", { ascending: false }).limit(1);
            c = (t.error || !Array.isArray(t.data) ? null : t.data[0]) ?? null;
          }
          if (!c || blocked(`${c.title ?? ""} ${c.summary ?? ""}`)) { misses.push(`Não achei uma conversa sobre "${a.busca}". Ela pode estar no Histórico.`); break; }
          const d = new Date(c.updated_at);
          const quando = d.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo", day: "2-digit", month: "2-digit" });
          actions.push({ kind: "conversa_abrir", id: c.id, titulo: (c.title || "Sem título").slice(0, 120), quando });
          break;
        }
        case "guia":
          actions.push({ kind: "guia" });
          break;
        case "navegar":
          // Telas desligadas pelo interruptor não abrem (o menu também esconde).
          if ((a.destino === "lista_compras" && !opts.listaCompras) || (a.destino === "filhos" && !opts.agendaFilhos) || (a.destino === "financeiro" && !opts.finance) || (a.destino === "metas" && !opts.goals)) { misses.push(`${DESTINO_NOME[a.destino]} está desligado no momento.`); break; }
          actions.push({ kind: "navegar", view: a.destino });
          break;
        case "agente_criar": {
          if (blocked(a.nome) || (a.instrucoes && blocked(a.instrucoes))) break;
          const area = areaDe(a.area);
          if (a.area && !area) misses.push(`A área "${a.area}" não existe; usei Pessoal.`);
          if ((await agents()).some((x) => norm(x.name) === norm(a.nome))) { misses.push(`Você já tem um agente chamado "${a.nome}". Para mudar, peça para editar.`); break; }
          actions.push({ kind: "agente_novo", nome: a.nome, area: area ?? "Pessoal", instrucoes: a.instrucoes ?? "" });
          break;
        }
        case "agente_apagar": {
          const ag = matchByName(await agents(), (x) => x.name, a.agente);
          if (!ag) { misses.push(`Não achei o agente "${a.agente}". Diga o nome como está em Agentes.`); break; }
          actions.push({ kind: "agente_apagar", id: ag.id, nome: ag.name });
          break;
        }
        case "termo_bloquear": case "termo_desbloquear": {
          const { data } = await db.from("profiles").select("settings").eq("id", userId).maybeSingle();
          const lista = Array.isArray((data as { settings?: { blocked?: unknown } } | null)?.settings?.blocked) ? ((data as { settings: { blocked: unknown[] } }).settings.blocked).map(String) : [];
          const atual = lista.find((x) => norm(x) === norm(a.termo));
          if (a.tipo === "termo_bloquear") {
            if (atual) misses.push(`"${atual}" já está bloqueado.`);
            else actions.push({ kind: "termo", termo: a.termo, bloquear: true });
          } else if (!atual) misses.push(`"${a.termo}" não está na lista de termos bloqueados.`);
          else actions.push({ kind: "termo", termo: atual, bloquear: false });
          break;
        }
        case "agente_editar": {
          if ((a.nome && blocked(a.nome)) || (a.instrucoes && blocked(a.instrucoes))) break;
          const ag = matchByName(await agents(), (x) => x.name, a.agente);
          if (!ag) { misses.push(`Não achei o agente "${a.agente}". Diga o nome como está em Agentes.`); break; }
          const mudancas: AgenteMudancas = {};
          let avisou = false;
          if (a.nome && a.nome !== ag.name) mudancas.nome = a.nome;
          if (a.area) {
            const area = areaDe(a.area);
            if (!area) { misses.push(`A área "${a.area}" não existe. As áreas são: ${AREAS.join(", ")}.`); avisou = true; }
            else if (area !== ag.area) mudancas.area = area;
          }
          if (a.instrucoes !== null && a.instrucoes !== ag.instructions) mudancas.instrucoes = a.instrucoes;
          if (a.ativo !== null && a.ativo !== ag.active) mudancas.ativo = a.ativo;
          if (a.liberar?.length || a.bloquear?.length) {
            const atuais = ferramentasDe((ag as { ferramentas?: unknown }).ferramentas);
            const novas = FERRAMENTAS.filter((f) => (atuais.includes(f) || a.liberar?.includes(f)) && !a.bloquear?.includes(f));
            if (novas.join() !== atuais.join()) mudancas.ferramentas = novas;
          }
          if (a.teto !== undefined) {
            const tetoAtual = (ag as { teto_mensal_usd?: number | string | null }).teto_mensal_usd;
            const atual = tetoAtual === null || tetoAtual === undefined ? null : Number(tetoAtual);
            const novo = a.teto === 0 ? null : a.teto;
            if (novo !== atual) mudancas.teto = novo;
          }
          if (!Object.keys(mudancas).length) { if (!avisou) misses.push(`O agente "${ag.name}" já está assim. Nada para mudar.`); break; }
          actions.push({ kind: "agente_editar", id: ag.id, nome: ag.name, mudancas });
          break;
        }
        case "projeto_criar":
          if (blocked(a.nome)) break;
          actions.push({ kind: "projeto", nome: a.nome, objetivo: a.objetivo });
          break;
        case "salario_simular": {
          // O cálculo é do servidor (nunca do modelo). Só informa; para salvar, o líquido vai para a RECEITA PRINCIPAL da própria
          // pessoa (Financeiro › Contas › Configurar), que já guarda o valor do mês. Sem receita principal, só mostra o cálculo.
          if (!opts.finance) break;
          const calc = calcularSalario(a.bruto, a.dependentes, { outrasDeducoes: a.outrasDeducoes, beneficios: a.beneficios });
          if (!calc) { misses.push("Não consegui calcular esse salário. Confira o valor, os dependentes e as deduções."); break; }
          if (!a.salvar) { actions.push({ kind: "salario", calc, salvar: null }); break; }
          const hoje = hojeSP(now);
          const d = await loadMes(db, userId, hoje.ano, hoje.mes);
          const alvo = d.itens.find((i) => i.tipo === "receita" && i.id === d.config.receita_principal_id);
          if (!alvo) {
            actions.push({ kind: "salario", calc, salvar: null });
            misses.push("Para salvar o salário do mês, escolha a receita principal em Financeiro › Contas › Configurar. Por enquanto, só mostrei o cálculo.");
            break;
          }
          const antes = d.meses.find((m) => m.item_id === alvo.id && m.ano === hoje.ano && m.mes === hoje.mes)?.valor ?? null;
          actions.push({ kind: "salario", calc, salvar: { itemId: alvo.id, nome: alvo.nome, antes, ano: hoje.ano, mes: hoje.mes } });
          break;
        }
        case "ajuste":
          if (a.ajuste.opcao === "voz_natural" && a.ajuste.valor && !falaNaturalEnabled()) {
            misses.push("A voz natural ainda está indisponível.");
            break;
          }
          actions.push({ kind: "ajuste", ajuste: a.ajuste });
          break;
      }
    } catch {
      misses.push("Não consegui preparar uma das ações agora. Tente de novo.");
    }
  }
  // Várias trocas de fim de semana num pedido viram UM cartão (uma confirmação só, também por voz).
  const trocas = actions.filter((x): x is Extract<ChatAction, { kind: "filhos_troca" }> => x.kind === "filhos_troca");
  if (trocas.length > 1) {
    const i = actions.findIndex((x) => x.kind === "filhos_troca");
    const itens = trocas.map((t) => ({ sabado: t.sabado, comigo: t.comigo })).sort((x, y) => x.sabado.localeCompare(y.sabado)).slice(0, 12);
    const resto = actions.filter((x) => x.kind !== "filhos_troca");
    resto.splice(Math.min(i, resto.length), 0, { kind: "filhos_trocas", itens });
    actions.length = 0;
    actions.push(...resto);
  }
  return { actions: actions.slice(0, 5), misses: [...new Set(misses)].slice(0, 3) };
}
