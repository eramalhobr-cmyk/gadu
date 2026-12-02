import assert from "node:assert/strict";
import { test } from "node:test";
import { agrupar, blocoBusca, buscaSignificadoEnabled, custoEmbed, dataCurta, dividirTokens, filtrarHits, origem, palavrasChave, pedeLembranca, textoParaIndexar, tokensEstimados, type Hit } from "./busca-significado.ts";

test("interruptor: ligado por padrão, desliga com 0/false/off/não", () => {
  assert.equal(buscaSignificadoEnabled({}), true);
  assert.equal(buscaSignificadoEnabled({ BUSCA_SIGNIFICADO_ENABLED: "1" }), true);
  for (const v of ["0", "false", "OFF", "não", " no "]) assert.equal(buscaSignificadoEnabled({ BUSCA_SIGNIFICADO_ENABLED: v }), false, v);
});

test("pergunta de lembrança: reconhece as formas comuns", () => {
  for (const m of [
    "o que eu falei sobre a escola do menino?",
    "O que eu te disse do médico?",
    "quando combinei a reunião com o pedreiro?",
    "qual era o nome do restaurante?",
    "Qual era o nome daquele livro?",
    "você lembra o que eu contei da viagem?",
    "lembra do que conversamos ontem?",
    "a gente já falou sobre isso?",
    "o que a gente combinou para o sábado?",
    "eu comentei algo sobre a escola?",
  ]) assert.equal(pedeLembranca(m), true, m);
});

test("pergunta de lembrança: não confunde com pedidos comuns", () => {
  for (const m of ["me lembra de pagar a conta amanhã", "quanto gastei no mercado?", "o que tenho hoje?", "cria uma tarefa para ligar no médico", "bom dia"]) {
    assert.equal(pedeLembranca(m), false, m);
  }
});

test("origem: data em Brasília e quem falou", () => {
  assert.equal(dataCurta("2026-11-13T01:00:00Z"), "12/11/2026", "22h de Brasília ainda é o dia 12");
  assert.equal(dataCurta(null), "");
  assert.equal(dataCurta("lixo"), "");
  const base = { ref_id: 1, content: "x", similarity: 0.9 };
  assert.equal(origem({ ...base, kind: "message", role: "user", source_at: "2026-11-12T15:00:00Z" }), "conversa de 12/11/2026 (você disse)");
  assert.equal(origem({ ...base, kind: "message", role: "assistant", source_at: "2026-11-12T15:00:00Z" }), "conversa de 12/11/2026 (o GaDu respondeu)");
  assert.equal(origem({ ...base, kind: "memory" }), "memória");
  assert.equal(origem({ ...base, kind: "conversation", source_at: "2026-10-01T15:00:00Z" }), "resumo da conversa de 01/10/2026");
});

test("filtro: dado sensível e termos bloqueados nunca voltam", () => {
  const hits = [{ content: "meu cpf é 529.982.247-25" }, { content: "fala da Empresa X" }, { content: "reunião da escola" }, { content: "" }];
  assert.deepEqual(filtrarHits(hits, ["empresa x"]).map((h) => h.content), ["reunião da escola"]);
});

const h = (over: Partial<Hit>): Hit => ({ kind: "message", ref_id: 1, content: "Você: reunião da escola na quinta", similarity: 0.7, conversation_id: 3, role: "user", source_at: "2026-11-12T15:00:00Z", ...over });

test("bloco de lembrança: numera, cita a origem e é só leitura", () => {
  const b = blocoBusca([h({}), h({ ref_id: 2, kind: "memory", content: "[Família] escola perto do parque", similarity: 0.5, conversation_id: null, source_at: null })], { lembranca: true, blocked: [] });
  assert.match(b, /\[L1\] \(conversa de 12\/11\/2026 \(você disse\)\) Você: reunião da escola/);
  assert.match(b, /\[L2\] \(memória\) \[Família\]/);
  assert.match(b, /cite a origem/);
  assert.match(b, /só leitura/);
});

test("bloco de lembrança: abaixo do limiar ou só da conversa atual vira aviso de não achou", () => {
  assert.match(blocoBusca([h({ similarity: 0.2 })], { lembranca: true, blocked: [] }), /não achei nada parecido/);
  assert.match(blocoBusca([h({ conversation_id: 3 })], { lembranca: true, blocked: [], conversaAtual: 3 }), /não achei nada parecido/);
});

test("bloco comum: limiar mais alto e vazio quando não há nada", () => {
  assert.equal(blocoBusca([h({ similarity: 0.35 })], { lembranca: false, blocked: [] }), "");
  assert.match(blocoBusca([h({ similarity: 0.5 })], { lembranca: false, blocked: [] }), /Itens relacionados encontrados por significado/);
  assert.equal(blocoBusca([], { lembranca: false, blocked: [] }), "");
});

test("agrupar: na ordem dos grupos, sem grupos vazios", () => {
  const g = agrupar([{ kind: "task" }, { kind: "memory" }, { kind: "message" }, { kind: "memory" }]);
  assert.deepEqual(g.map((x) => [x.titulo, x.itens.length]), [["Memórias", 2], ["Nas conversas", 1], ["Tarefas", 1]]);
});

test("indexar mensagem: da pessoa inteira; do GaDu só o começo; pula curto, sensível, bloqueado e '(sem resposta)'", () => {
  assert.equal(textoParaIndexar({ role: "user", content: "  combinei   a reunião da escola  " }, []), "Você: combinei a reunião da escola");
  assert.equal(textoParaIndexar({ role: "user", content: "oi" }, []), null);
  assert.equal(textoParaIndexar({ role: "user", content: "meu cpf é 529.982.247-25" }, []), null);
  assert.equal(textoParaIndexar({ role: "user", content: "projeto da Empresa X vai bem" }, ["empresa x"]), null);
  assert.equal(textoParaIndexar({ role: "assistant", content: "(sem resposta)" }, []), null);
  const longa = textoParaIndexar({ role: "assistant", content: "a".repeat(900) }, [])!;
  assert.ok(longa.startsWith("GaDu: ") && longa.length === 6 + 500 + 1);
  assert.equal(textoParaIndexar({ role: "system", content: "qualquer coisa longa" }, []), null);
});

test("custo: estimativa conservadora, preço do modelo e divisão por pessoa", () => {
  assert.equal(tokensEstimados(["abc"]), 1);
  assert.equal(tokensEstimados(["a".repeat(300)]), 100);
  assert.equal(custoEmbed(1_000_000), 0.02);
  assert.equal(custoEmbed(-5), 0);
  const d = dividirTokens(100, new Map([["a", 300], ["b", 100]]));
  assert.equal(d.get("a"), 75);
  assert.equal(d.get("b"), 25);
});

test("palavras-chave da contingência por texto: tira as palavras da pergunta e mantém acentos", () => {
  assert.equal(palavrasChave("o que eu falei sobre a escola do médico?"), "escola or médico");
  assert.equal(palavrasChave("o que eu falei?"), "");
});
