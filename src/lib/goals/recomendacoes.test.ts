import assert from "node:assert/strict";
import { test } from "node:test";
import { montarMeta } from "./calc.ts";
import {
  ADIAR_PADRAO_DIAS, dataPrevista, diaBrasilia, proximoPasso, recomendar, recomendarMeta, ritmoAtual, somarDias, ultimoMovimento, type DadosMeta,
} from "./recomendacoes.ts";
import type { Goal, Marco, Registro, TarefaVinculada } from "./types.ts";

const HOJE = "2026-11-30";
const goal = (o: Partial<Goal> = {}): Goal => ({
  id: "g1", titulo: "Correr 100 km", descricao: null, categoria: "saude", categoria_nome: null, medicao: "numerica", unidade: "km", agregacao: "soma",
  valor_inicial: 0, valor_alvo: 100, inicio: "2026-09-01", prazo: "2026-12-31", status: "ativa", concluida_em: null, ...o,
});
let seq = 0;
const reg = (valor: number, data: string, goal_id = "g1"): Registro => ({ id: `r${seq++}`, goal_id, valor, data, origem: "manual", nota: null, created_at: `${data}T12:00:00Z` });
const marco = (titulo: string, ordem: number, concluido_em: string | null = null, data_alvo: string | null = null): Marco => ({ id: `m${ordem}`, goal_id: "g1", titulo, data_alvo, ordem, concluido_em });
const tarefa = (task_id: number, status: TarefaVinculada["status"], o: Partial<TarefaVinculada> = {}): TarefaVinculada => ({ goal_id: "g1", task_id, title: `Tarefa ${task_id}`, status, due_date: null, ...o });
const dados = (g: Goal, registros: Registro[] = [], marcos: Marco[] = [], tarefas: TarefaVinculada[] = [], hoje = HOJE): DadosMeta => ({ meta: montarMeta(g, registros, marcos, tarefas, hoje), registros, marcos, tarefas });

test("datas: somarDias atravessa mês e ano; diaBrasilia usa o fuso de Brasília (UTC-3)", () => {
  assert.equal(somarDias("2026-11-30", 1), "2026-12-01");
  assert.equal(somarDias("2026-12-31", 1), "2027-01-01");
  assert.equal(somarDias("2026-03-01", -1), "2026-02-28");
  assert.equal(diaBrasilia("2026-12-01T02:30:00Z"), "2026-11-30", "02:30 UTC ainda é dia 30 em Brasília");
  assert.equal(diaBrasilia("2026-12-01T03:00:00Z"), "2026-12-01");
  assert.equal(diaBrasilia("lixo"), null);
});

test("ritmo atual (soma): soma das últimas 4 semanas por semana; registros antigos e futuros ficam fora", () => {
  const d = dados(goal(), [reg(30, "2026-10-01"), reg(2, "2026-11-03"), reg(2, "2026-11-10"), reg(2, "2026-11-28"), reg(50, "2026-12-05")]);
  const r = ritmoAtual(d, HOJE)!;
  assert.equal(r.de, "2026-11-03");
  assert.equal(r.dias, 28);
  assert.equal(r.itens, 3);
  assert.equal(r.porSemana, 1.5);
});

test("ritmo atual: meta com menos de 7 dias não tem ritmo (não engana); meta recente usa a janela desde o início", () => {
  assert.equal(ritmoAtual(dados(goal({ inicio: "2026-11-27" }), [reg(5, "2026-11-28")]), HOJE), null);
  const r = ritmoAtual(dados(goal({ inicio: "2026-11-17" }), [reg(7, "2026-11-20")]), HOJE)!;
  assert.deepEqual([r.de, r.dias, r.porSemana], ["2026-11-17", 14, 3.5]);
});

test("ritmo atual (última medida, meta que diminui): avanço no sentido da meta", () => {
  const g = goal({ titulo: "Peso", unidade: "kg", agregacao: "ultimo", valor_inicial: 82, valor_alvo: 75, inicio: "2026-08-01" });
  const r = ritmoAtual(dados(g, [reg(81, "2026-10-20"), reg(80, "2026-11-15"), reg(79, "2026-11-29")]), HOJE)!;
  assert.equal(r.porSemana, 0.5, "81 → 79 em 4 semanas = 0,5 kg por semana a menos");
  const piorou = ritmoAtual(dados(g, [reg(80, "2026-10-20"), reg(81, "2026-11-29")]), HOJE)!;
  assert.ok(piorou.porSemana < 0);
});

test("ritmo atual: marcos pela data de conclusão; tarefas sem data de conclusão não medem", () => {
  const g = goal({ medicao: "marcos", unidade: null, valor_alvo: null });
  const r = ritmoAtual(dados(g, [], [marco("A", 0, "2026-11-10T15:00:00Z"), marco("B", 1, "2026-09-10T15:00:00Z"), marco("C", 2)]), HOJE)!;
  assert.equal(r.itens, 1);
  const t = goal({ medicao: "tarefas", unidade: null, valor_alvo: null });
  assert.equal(ritmoAtual(dados(t, [], [], [tarefa(1, "done")]), HOJE), null);
  assert.equal(ritmoAtual(dados(t, [], [], [tarefa(1, "done", { done_at: "2026-11-20T10:00:00Z" }), tarefa(2, "open")]), HOJE)!.itens, 1);
});

test("atrasada: cita o ritmo necessário (projeção) e o ritmo atual, com números e datas de origem", () => {
  // 0 → 100 km de 01/09 a 31/12; fez 20 km (6 nas últimas 4 semanas). Esperado ~74%, feito 20%.
  const d = dados(goal(), [reg(14, "2026-09-15"), reg(2, "2026-11-03"), reg(2, "2026-11-10"), reg(2, "2026-11-28")]);
  const r = recomendarMeta(d, HOJE)!;
  assert.equal(r.tipo, "atrasada");
  assert.match(r.texto, /Para chegar a 100 km até 31\/12\/2026, precisa de cerca de 18,06 km por semana \(projeção\); nas últimas 4 semanas fez cerca de 1,5 km por semana\./);
  assert.match(r.fonte, /3 registros de 03\/11 a 30\/11 · último em 28\/11\/2026 · prazo 31\/12\/2026 · hoje 30\/11\/2026/);
  assert.deepEqual(r.acao, { tipo: "registrar", rotulo: "Registrar progresso", rotuloValor: "Quanto você fez (km)" });
  assert.ok(!r.texto.includes("Correr 100 km"), "o texto não repete o título");
});

test("atrasada sem nenhum avanço na janela diz 'não avançou', nunca inventa ritmo", () => {
  const r = recomendarMeta(dados(goal(), [reg(5, "2026-09-10")]), HOJE)!;
  assert.equal(r.tipo, "atrasada");
  assert.match(r.texto, /nas últimas 4 semanas não avançou/);
});

test("vencida: sugere adiar para a data prevista no ritmo atual (projeção); sem ritmo, 30 dias marcados como padrão", () => {
  const g = goal({ prazo: "2026-11-20", valor_alvo: 30 });
  const d = dados(g, [reg(20, "2026-09-10"), reg(2, "2026-11-05"), reg(2, "2026-11-25")]);
  const r = recomendarMeta(d, HOJE)!;
  assert.equal(r.tipo, "vencida");
  assert.match(r.texto, /O prazo venceu em 20\/11\/2026 \(há 10 dias\), com 24 km de 30 km\./);
  assert.match(r.texto, /Projeção: no ritmo atual \(1 km por semana\), chega a 30 km por volta de 11\/01\/2027\./);
  assert.deepEqual(r.acao, { tipo: "adiar", rotulo: "Adiar prazo", prazoSugerido: "2027-01-11", base: "ritmo_atual", prazoAtual: "2026-11-20" });

  const parada = recomendarMeta(dados(g, [reg(10, "2026-09-10")]), HOJE)!;
  assert.equal(parada.acao.tipo, "adiar");
  assert.deepEqual(parada.acao, { tipo: "adiar", rotulo: "Adiar prazo", prazoSugerido: somarDias(HOJE, ADIAR_PADRAO_DIAS), base: "padrao", prazoAtual: "2026-11-20" });
  assert.ok(!parada.texto.includes("Projeção"), "sem ritmo, não projeta data");
});

test("dataPrevista: ritmo zero ou longe demais não vira previsão", () => {
  const d = dados(goal(), [reg(1, "2026-11-20")]);
  assert.equal(dataPrevista(d.meta, { porSemana: 0, dias: 28, de: "2026-11-03", ate: HOJE, itens: 0 }, HOJE), null);
  assert.equal(dataPrevista(d.meta, { porSemana: 0.01, dias: 28, de: "2026-11-03", ate: HOJE, itens: 1 }, HOJE), null);
  assert.equal(dataPrevista(d.meta, null, HOJE), null);
});

test("atingida: pede para concluir (com o número e a data do último registro)", () => {
  const r = recomendarMeta(dados(goal({ valor_alvo: 10 }), [reg(10, "2026-11-29")]), HOJE)!;
  assert.equal(r.tipo, "atingida");
  assert.match(r.texto, /Você chegou ao alvo: 10 km de 10 km \(último registro em 29\/11\/2026\)/);
  assert.equal(r.acao.tipo, "concluir");
});

test("concluída há até 7 dias: celebra; mais antiga, não", () => {
  const g = goal({ status: "concluida", concluida_em: "2026-11-27T18:00:00Z", valor_alvo: 10 });
  const r = recomendarMeta(dados(g, [reg(10, "2026-11-27")]), HOJE)!;
  assert.equal(r.tipo, "concluida");
  assert.match(r.texto, /Meta concluída em 27\/11\/2026: 10 km de 10 km/);
  assert.equal(recomendarMeta(dados(goal({ status: "concluida", concluida_em: "2026-11-01T18:00:00Z" })), HOJE), null);
  assert.equal(recomendarMeta(dados(goal({ status: "pausada", prazo: "2026-11-01" })), HOJE), null, "pausada não cobra");
  assert.equal(recomendarMeta(dados(goal({ status: "arquivada" })), HOJE), null);
});

test("prazo próximo (no ritmo): quanto falta e em quantos dias", () => {
  const g = goal({ inicio: "2026-11-01", prazo: "2026-12-04", valor_alvo: 10 });
  const r = recomendarMeta(dados(g, [reg(9, "2026-11-29")]), HOJE)!;
  assert.equal(r.tipo, "prazo_proximo");
  assert.match(r.texto, /O prazo é em 4 dias \(04\/12\/2026\): faltam 1 km para 10 km\./);
});

test("parada: sem registro há X dias (meta sem prazo); sem registro nenhum conta desde o início", () => {
  const g = goal({ prazo: null });
  const r = recomendarMeta(dados(g, [reg(3, "2026-11-01")]), HOJE)!;
  assert.equal(r.tipo, "parada");
  assert.match(r.texto, /Sem registro há 29 dias \(o último foi em 01\/11\/2026\)\./);
  const nunca = recomendarMeta(dados(goal({ prazo: null, inicio: "2026-11-10" })), HOJE)!;
  assert.match(nunca.texto, /Nenhum registro desde o início, em 10\/11\/2026 \(há 20 dias\)\./);
  assert.equal(recomendarMeta(dados(goal({ prazo: null }), [reg(3, "2026-11-25")]), HOJE), null, "registro recente e sem prazo: nada a cobrar");
});

test("destravar: marcos e tarefas pendentes que destravam a meta", () => {
  const g = goal({ medicao: "marcos", unidade: null, valor_alvo: null, prazo: null });
  const ms = [marco("Inscrição", 0, "2026-11-25T12:00:00Z"), marco("Estudar módulo 2", 2, null, "2026-12-10"), marco("Prova", 1, null, null)];
  assert.equal(proximoPasso(dados(g, [], ms), HOJE)!.texto, "Próximo marco: “Estudar módulo 2”, previsto para 10/12/2026.");
  const r = recomendarMeta(dados(g, [], ms), HOJE)!;
  assert.equal(r.tipo, "destravar");
  assert.match(r.texto, /1 de 3 marcos/);
  assert.equal(r.acao.tipo, "abrir");

  const t = goal({ medicao: "tarefas", unidade: null, valor_alvo: null, prazo: null });
  const ts = [tarefa(1, "open", { due_date: "2026-12-20" }), tarefa(2, "open", { due_date: "2026-11-28" }), tarefa(3, "done", { done_at: "2026-11-29T12:00:00Z" })];
  const rt = recomendarMeta(dados(t, [], [], ts), HOJE)!;
  assert.match(rt.texto, /2 tarefas abertas ligadas à meta; a mais urgente: “Tarefa 2”, venceu em 28\/11\/2026\./);
  assert.ok(rt.urgencia > r.urgencia, "tarefa vencida pesa mais");
});

test("ultimoMovimento junta registros, marcos e tarefas concluídas", () => {
  const d = dados(goal(), [reg(1, "2026-11-01")], [marco("x", 0, "2026-11-20T12:00:00Z")], [tarefa(1, "done", { done_at: "2026-11-10T12:00:00Z" })]);
  assert.equal(ultimoMovimento(d), "2026-11-20");
  assert.equal(ultimoMovimento(dados(goal())), null);
});

test("recomendar: no máximo 3, uma por meta, mais urgente primeiro; sem metas, lista vazia", () => {
  assert.deepEqual(recomendar([], HOJE), []);
  const lista = [
    dados(goal({ id: "a", titulo: "Parada", prazo: null }), [reg(1, "2026-10-01", "a")]),
    dados(goal({ id: "b", titulo: "Vencida", prazo: "2026-11-01" }), [reg(1, "2026-10-01", "b")]),
    dados(goal({ id: "c", titulo: "Batida", valor_alvo: 5 }), [reg(5, "2026-11-29", "c")]),
    dados(goal({ id: "d", titulo: "Atrasada" }), [reg(5, "2026-11-20", "d")]),
    dados(goal({ id: "e", titulo: "Tranquila", prazo: null }), [reg(1, "2026-11-29", "e")]),
  ];
  const r = recomendar(lista, HOJE);
  assert.deepEqual(r.map((x) => [x.titulo, x.tipo]), [["Vencida", "vencida"], ["Atrasada", "atrasada"], ["Batida", "atingida"]]);
  assert.equal(new Set(r.map((x) => x.goalId)).size, r.length);
  assert.equal(recomendar(lista, HOJE, 5).length, 4, "a tranquila não pede nada");
  for (const x of r) assert.match(x.fonte, /hoje 30\/11\/2026/, "toda recomendação cita a data de origem");
});
