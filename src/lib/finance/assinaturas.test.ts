import assert from "node:assert/strict";
import { test } from "node:test";
import { detectarAssinaturas, servicoDe } from "./assinaturas.ts";
import { gasto, item, mes } from "./fixtures.ts";

const hoje = { ano: 2026, mes: 12 };

test("serviços conhecidos pelo nome, sem confundir com mercado ou aparelho", () => {
  assert.equal(servicoDe("NETFLIX.COM")?.chave, "netflix");
  assert.equal(servicoDe("Assinatura Spotify Família")?.chave, "spotify");
  assert.equal(servicoDe("YouTube Music")?.chave, "youtubemusic");
  assert.equal(servicoDe("Max Atacadista"), null);
  assert.equal(servicoDe("Kindle Paperwhite"), null);
});

test("conta fixa: aumento de preço entre o mês anterior e o atual", () => {
  const r = detectarAssinaturas({
    itens: [item("nf", { nome: "Netflix", grupo: "Assinaturas" }), item("alu", { nome: "Aluguel", grupo: "Moradia" })],
    meses: [mes("nf", 44.9, { mes: 11 }), mes("nf", 59.9, { mes: 12 }), mes("alu", 2000, { mes: 12 })],
    gastos: [],
    hoje,
  });
  assert.deepEqual(r.itens.map((a) => a.nome), ["Netflix"], "aluguel não é assinatura");
  assert.deepEqual(r.aumentos[0].aumento, { de: 44.9, para: 59.9, pct: 33, mes: "2026-12" });
  assert.equal(r.totalMensal, 59.9);
  assert.equal(r.totalAno, 718.8);
});

test("grupo Assinaturas sem serviço conhecido também entra; variação pequena não é aumento", () => {
  const r = detectarAssinaturas({
    itens: [item("cl", { nome: "Clube do vinho", grupo: "Assinaturas" })],
    meses: [mes("cl", 100, { mes: 11 }), mes("cl", 101, { mes: 12 })],
    gastos: [],
    hoje,
  });
  assert.equal(r.itens.length, 1);
  assert.equal(r.aumentos.length, 0, "R$ 1 e 1% ficam abaixo do limite");
});

test("dia a dia: serviço conhecido entra; repetição sem nome só com 3 meses e valor parecido", () => {
  const g = [
    gasto("a", 21.9, { mes: 12, descricao: "Spotify", categoria: "Lazer" }),
    gasto("b", 19.9, { mes: 12, descricao: "Deezer", categoria: "Lazer" }),
    gasto("c1", 30, { mes: 10, descricao: "Clube do livro", categoria: "Outros" }),
    gasto("c2", 30, { mes: 11, descricao: "Clube do livro", categoria: "Outros" }),
    gasto("c3", 30, { mes: 12, descricao: "Clube do livro", categoria: "Outros" }),
    gasto("m1", 300, { mes: 10, descricao: "Supermercado" }),
    gasto("m2", 320, { mes: 11, descricao: "Supermercado" }),
    gasto("m3", 310, { mes: 12, descricao: "Supermercado" }),
    gasto("x1", 50, { mes: 11, descricao: "Loja de presentes", categoria: "Outros" }),
    gasto("x2", 50, { mes: 12, descricao: "Loja de presentes", categoria: "Outros" }),
  ];
  const r = detectarAssinaturas({ itens: [], meses: [], gastos: g, hoje });
  assert.deepEqual(r.itens.map((a) => a.nome).sort(), ["Clube do livro", "Deezer", "Spotify"]);
  assert.deepEqual(r.repetidos, [{ tipo: "musica", rotulo: "música", nomes: ["Spotify", "Deezer"], total: 41.8 }]);
});

test("serviço já lançado como conta não conta duas vezes; assinatura parada há 2 meses sai da lista", () => {
  const r = detectarAssinaturas({
    itens: [item("sp", { nome: "Spotify" })],
    meses: [mes("sp", 21.9, { mes: 12 })],
    gastos: [gasto("a", 21.9, { mes: 12, descricao: "Spotify" }), gasto("b", 34.9, { mes: 9, descricao: "Globoplay" })],
    hoje,
  });
  assert.deepEqual(r.itens.map((a) => `${a.origem}:${a.nome}`), ["conta:Spotify"]);
});

test("dois gastos do mesmo serviço no mês não viram aumento", () => {
  const r = detectarAssinaturas({
    itens: [], meses: [],
    gastos: [gasto("a", 20, { mes: 11, descricao: "Uber One" }), gasto("b", 20, { mes: 12, descricao: "Uber One" }), gasto("c", 20, { mes: 12, descricao: "Uber One" })],
    hoje,
  });
  assert.equal(r.aumentos.length, 0);
  assert.equal(r.itens[0].valor, 40);
});
