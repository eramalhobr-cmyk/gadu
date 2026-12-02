import assert from "node:assert/strict";
import { test } from "node:test";
import { acharNaLista, acharNoUniverso, ativosDaListaNaMensagem, blocoLista, falaDaLista, LISTA_MAX, mercadoDoTicker, nomeSeguro, normalizarTicker, pedeMudarLista, type ItemLista } from "./lista.ts";
import { lerBuscaYahoo, lerMetaYahoo, textoBusca, validarTicker } from "./lista-provedor.ts";
import { describeInvestLista, perguntaInvestLista, validAcaoInvestLista } from "./lista-acoes.ts";
import { resolverInvestLista } from "./lista-resolver.ts";
import { juntarAtivos } from "./lista-chat.ts";
import { tabelaAusente } from "./lista-db.ts";
import { parseAcoes, acoesRules } from "../acoes.ts";
import { actionQuestion, describe as describeAction } from "../chat-actions.ts";
import { acoesPermitidas } from "../agentes/ferramentas.ts";

test("código: normaliza, aceita B3 e EUA e recusa o resto", () => {
  assert.equal(normalizarTicker(" petr4.sa "), "PETR4");
  assert.equal(normalizarTicker("bpac11"), "BPAC11");
  assert.equal(normalizarTicker("brk.b"), "BRK-B");
  assert.equal(normalizarTicker("NVDA"), "NVDA");
  for (const v of ["^BVSP", "PETRO4", "ABCDEF", "", "A1", "../x", "PETR444", 7, null]) assert.equal(normalizarTicker(v), null, String(v));
  assert.equal(mercadoDoTicker("PETR4"), "B3");
  assert.equal(mercadoDoTicker("NVDC34"), "B3");
  assert.equal(mercadoDoTicker("BRK-B"), "EUA");
});

test("nome do provedor fica seguro e curto", () => {
  assert.equal(nomeSeguro("Ambev S.A. <script>", "ABEV3"), "Ambev S.A. script");
  assert.equal(nomeSeguro("", "ABEV3"), "ABEV3");
  assert.equal(nomeSeguro("x".repeat(200), "T").length, 80);
});

test("universo: acha por código e por nome, sem adivinhar", () => {
  assert.equal(acharNoUniverso("a Nvidia")?.ticker, "NVDA");
  assert.equal(acharNoUniverso("Renner")?.ticker, "LREN3");
  assert.equal(acharNoUniverso("petr4")?.ticker, "PETR4");
  assert.equal(acharNoUniverso("Ambev"), null);
});

const L = (ticker: string, nome: string, id = ticker): ItemLista => ({ id, ticker, nome, mercado: mercadoDoTicker(ticker) });
const lista = [L("LREN3", "Lojas Renner"), L("ABEV3", "Ambev S.A."), L("NVDA", "Nvidia")];

test("acha na lista da pessoa por código, apelido do universo ou nome", () => {
  assert.equal(acharNaLista(lista, "a Renner")?.ticker, "LREN3");
  assert.equal(acharNaLista(lista, "abev3")?.ticker, "ABEV3");
  assert.equal(acharNaLista(lista, "Ambev")?.ticker, "ABEV3");
  assert.equal(acharNaLista(lista, "Petrobras"), null);
});

test("detectores da conversa: lista de ações x lista de compras", () => {
  assert.ok(falaDaLista("o que tem na minha lista?"));
  assert.ok(!falaDaLista("o que tem na minha lista de compras?"));
  assert.ok(pedeMudarLista("acompanha a Nvidia"));
  assert.ok(pedeMudarLista("adiciona PETR4 na minha lista"));
  assert.ok(pedeMudarLista("tira a Renner da lista"));
  assert.ok(!pedeMudarLista("o que tem na minha lista?"));
  assert.ok(!pedeMudarLista("tira o leite da lista de compras"));
  assert.deepEqual(ativosDaListaNaMensagem("como está minha lista?", lista).map((a) => a.ticker), ["LREN3", "ABEV3", "NVDA"]);
  assert.deepEqual(ativosDaListaNaMensagem("e a ABEV3?", lista).map((a) => a.ticker), ["ABEV3"]);
  assert.deepEqual(ativosDaListaNaMensagem("acompanha a ABEV3", lista), [], "pedido de mudança não puxa sinais");
});

test("bloco da lista: conteúdo, vazio e indisponível", () => {
  assert.match(blocoLista(lista), new RegExp(`3 de ${LISTA_MAX}: LREN3 \\(Lojas Renner, B3\\); ABEV3`));
  assert.match(blocoLista([]), /vazia/);
  assert.match(blocoLista(null), /indisponível/);
  assert.match(blocoLista([]), /não é a Lista de compras/);
});

test("juntar papéis do universo com os da lista, sem repetir", () => {
  assert.equal(juntarAtivos(null, []), null);
  assert.deepEqual(juntarAtivos([{ ticker: "NVDA", nome: "Nvidia", mercado: "EUA" }], lista)?.map((a) => a.ticker), ["NVDA", "LREN3", "ABEV3"]);
});

test("tabela ausente é reconhecida (falha segura)", () => {
  assert.ok(tabelaAusente({ code: "42P01" }));
  assert.ok(tabelaAusente({ code: "PGRST205", message: "Could not find the table 'public.invest_lista' in the schema cache" }));
  assert.ok(!tabelaAusente({ code: "23505" }));
  assert.ok(!tabelaAusente(null));
});

const chart = (symbol: string, extra: Record<string, unknown> = {}) => ({ chart: { result: [{ meta: { symbol, currency: symbol.endsWith(".SA") ? "BRL" : "USD", instrumentType: "EQUITY", longName: "Ambev S.A.", regularMarketPrice: 13.2, ...extra } }] } });

test("provedor: confere símbolo, tipo e moeda", () => {
  assert.deepEqual(lerMetaYahoo(chart("ABEV3.SA"), "ABEV3"), { ticker: "ABEV3", mercado: "B3", nome: "Ambev S.A." });
  assert.equal(lerMetaYahoo(chart("ABEV3.SA"), "ABEV4"), null, "símbolo diferente");
  assert.equal(lerMetaYahoo(chart("ABEV3.SA", { instrumentType: "CRYPTOCURRENCY" }), "ABEV3"), null);
  assert.equal(lerMetaYahoo(chart("ABEV3.SA", { currency: "USD" }), "ABEV3"), null);
  assert.equal(lerMetaYahoo(chart("NVDA", { longName: "NVIDIA Corporation" }), "NVDA")?.nome, "Nvidia", "nome do universo vence");
  assert.equal(lerMetaYahoo({ chart: { result: null } }, "NVDA"), null);
});

test("busca do Yahoo: só ações e ETFs da B3 e das bolsas dos EUA", () => {
  const r = lerBuscaYahoo({ quotes: [
    { symbol: "ABEV3.SA", shortname: "AMBEV S/A ON", quoteType: "EQUITY", exchange: "SAO" },
    { symbol: "ABEV", shortname: "Ambev ADR", quoteType: "EQUITY", exchange: "NYQ" },
    { symbol: "ABEV.XX", quoteType: "EQUITY", exchange: "PNK" },
    { symbol: "BTC-USD", quoteType: "CRYPTOCURRENCY" },
    { symbol: "ABEVQ", quoteType: "EQUITY", exchange: "PNK" },
  ] });
  assert.deepEqual(r.map((a) => `${a.ticker}/${a.mercado}`), ["ABEV3/B3", "ABEV/EUA"]);
  assert.equal(textoBusca("  Am<b>ev  "), "Am b ev");
  assert.equal(textoBusca("x"), null);
});

test("validarTicker: só o código vai ao provedor; B3 cai para a brapi com token", async () => {
  const pedidos: string[] = [];
  const consultar = (async (u: string) => {
    pedidos.push(u);
    if (u.includes("yahoo")) return new Response("x", { status: 500 });
    return Response.json({ results: [{ symbol: "ABEV3", longName: "Ambev S.A.", regularMarketPrice: 13 }] });
  }) as typeof fetch;
  assert.deepEqual(await validarTicker("abev3", { consultar, brapiToken: "tok" }), { ticker: "ABEV3", mercado: "B3", nome: "Ambev S.A." });
  assert.equal(await validarTicker("ZZZZ", { consultar, brapiToken: "tok" }), null, "EUA sem reserva");
  assert.equal(await validarTicker("^BVSP", { consultar }), null);
  assert.ok(pedidos.every((u) => /ABEV3|ZZZZ/.test(u)));
});

test("ação da conversa: validação, regra, cartão, pergunta e permissão do agente", () => {
  assert.deepEqual(validAcaoInvestLista({ tipo: "invest_lista_adicionar", busca: "  Nvidia " }), { tipo: "invest_lista_adicionar", busca: "Nvidia" });
  assert.deepEqual(validAcaoInvestLista({ tipo: "invest_lista_remover", ticker: "LREN3" }), { tipo: "invest_lista_remover", busca: "LREN3" });
  assert.equal(validAcaoInvestLista({ tipo: "invest_lista_adicionar", busca: "x" }), null);
  assert.deepEqual(parseAcoes([{ tipo: "invest_lista_adicionar", busca: "PETR4" }, { tipo: "invest_lista_adicionar" }]), [{ tipo: "invest_lista_adicionar", busca: "PETR4" }]);
  assert.match(acoesRules(), /invest_lista_adicionar/);
  const add = { kind: "invest_lista_adicionar" as const, ticker: "NVDA", nome: "Nvidia", mercado: "EUA" as const };
  const rem = { kind: "invest_lista_remover" as const, id: "x", ticker: "LREN3", nome: "Lojas Renner", mercado: "B3" as const };
  assert.equal(describeAction(add).confirm, "Incluir");
  assert.equal(describeAction(add).open?.view, "investimentos");
  assert.equal(describeInvestLista(rem).confirm, "Tirar");
  assert.equal(actionQuestion(add), "Incluo Nvidia, NVDA, na sua lista de ações?");
  assert.equal(perguntaInvestLista(rem), "Tiro Lojas Renner, LREN3, da sua lista de ações?");
  const ag = { id: 1, nome: "A", teto: null, ferramentas: ["acoes" as const] };
  assert.deepEqual(acoesPermitidas(ag, [{ tipo: "invest_lista_adicionar" as const, busca: "NVDA" }]), [], "sem Finanças, o agente não propõe");
});

/** Banco falso: só devolve as linhas do user_id filtrado. */
function fakeDb(rows: (ItemLista & { user_id: string })[], erro = false) {
  const lidos: string[] = [];
  return {
    lidos,
    db: { from: (t: string) => {
      lidos.push(t);
      let uid = "";
      const q = { select: () => q, eq: (c: string, v: string) => { if (c === "user_id") uid = v; return q; }, order: () => q,
        limit: async () => (erro ? { data: null, error: { code: "42P01" } } : { data: rows.filter((r) => r.user_id === uid), error: null }) };
      return q;
    } },
  };
}

test("resolver: só itens da pessoa, repetido, limite, bloqueado, desligado e busca no provedor", async () => {
  const A = "a", B = "b";
  const rows = [{ ...L("LREN3", "Lojas Renner", "1"), user_id: A }, { ...L("WEGE3", "WEG", "2"), user_id: B }];
  const { db } = fakeDb(rows);
  const buscar = async (q: string) => (q === "Ambev" ? { ticker: "ABEV3", nome: "Ambev S.A.", mercado: "B3" as const } : null);
  const r = await resolverInvestLista(db, A, [
    { tipo: "invest_lista_adicionar", busca: "a Nvidia" },
    { tipo: "invest_lista_adicionar", busca: "Ambev" },
    { tipo: "invest_lista_adicionar", busca: "Renner" },
    { tipo: "invest_lista_remover", busca: "WEG" },
    { tipo: "invest_lista_remover", busca: "a Renner" },
    { tipo: "invest_lista_adicionar", busca: "Acme" },
  ], { ligado: true, blocked: (t) => /acme/i.test(t), buscar });
  assert.deepEqual(r.actions, [
    { kind: "invest_lista_adicionar", ticker: "NVDA", nome: "Nvidia", mercado: "EUA" },
    { kind: "invest_lista_adicionar", ticker: "ABEV3", nome: "Ambev S.A.", mercado: "B3" },
    { kind: "invest_lista_remover", id: "1", ticker: "LREN3", nome: "Lojas Renner", mercado: "B3" },
  ]);
  assert.deepEqual(r.misses, ["LREN3 já está na sua lista.", "\"WEG\" não está na sua lista de ações."]);

  const cheia = Array.from({ length: LISTA_MAX }, (_, i) => ({ ...L(`AAA${String.fromCharCode(65 + (i % 26))}${i < 26 ? "" : "B"}`.slice(0, 5), "x", String(i)), user_id: A }));
  const r2 = await resolverInvestLista(fakeDb(cheia).db, A, [{ tipo: "invest_lista_adicionar", busca: "NVDA" }], { ligado: true, blocked: () => false });
  assert.deepEqual(r2.actions, []);
  assert.match(r2.misses[0], /já tem 30/);

  const desl = fakeDb(rows);
  assert.deepEqual(await resolverInvestLista(desl.db, A, [{ tipo: "invest_lista_adicionar", busca: "NVDA" }], { ligado: false, blocked: () => false }), { actions: [], misses: [] });
  assert.deepEqual(desl.lidos, [], "desligado: a tabela nem é lida");

  const semTabela = await resolverInvestLista(fakeDb([], true).db, A, [{ tipo: "invest_lista_adicionar", busca: "NVDA" }], { ligado: true, blocked: () => false });
  assert.deepEqual(semTabela.actions, []);
  assert.match(semTabela.misses[0], /não está disponível/);
});
