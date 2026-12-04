import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateSync } from "node:zlib";
import { gerarPdf } from "../dieta/pdf.ts";
import { blocoAnexo, mensagemComAnexo } from "./conversa.ts";
import { categoriaDoExtrato, dataDaDescricao, lerCsv, lerDataBr, lerExtrato, lerOfx, lerTextoExtrato, lerValorBr, marcarDuplicados, mesesDoExtrato } from "./extrato.ts";
import { lerSaidaIa } from "./ia.ts";
import { montarExtrato } from "./montar.ts";
import { textoDoPdf } from "./pdf-texto.ts";
import { decodificar, limparParaIA, tipoDoArquivo } from "./texto.ts";

// Extratos fictícios (nomes e valores inventados).
const HOJE = { ano: 2026, mes: 12 };

test("valor e data no formato do banco", () => {
  assert.equal(lerValorBr("-1.234,56"), -1234.56);
  assert.equal(lerValorBr("R$ 45,90"), 45.9);
  assert.equal(lerValorBr("23,40 D"), -23.4);
  assert.equal(lerValorBr("(12,00)"), -12);
  assert.equal(lerValorBr("-45.90"), -45.9);
  assert.equal(lerValorBr("0,00"), null);
  assert.equal(lerValorBr("abc"), null);
  assert.equal(lerDataBr("03/11/2026", HOJE), "2026-11-03");
  assert.equal(lerDataBr("03/11/26", HOJE), "2026-11-03");
  assert.equal(lerDataBr("2026-11-03", HOJE), "2026-11-03");
  assert.equal(lerDataBr("15/12", { ano: 2027, mes: 1 }), "2026-12-15", "dezembro lido em janeiro é do ano anterior");
  assert.equal(lerDataBr("31/02/2026", HOJE), null);
});

test("data da compra na descrição (lançada depois) vale se for até 10 dias antes", () => {
  assert.equal(dataDaDescricao("LOJA EXEMPLO 31/10", "2026-11-03"), "2026-10-31");
  assert.equal(dataDaDescricao("LOJA EXEMPLO 01/09", "2026-11-03"), "2026-11-03");
  assert.equal(dataDaDescricao("UBER", "2026-11-03"), "2026-11-03");
});

test("OFX: conta corrente, saldo fora, débito negativo e crédito positivo", () => {
  const ofx = `OFXHEADER:100\n<OFX><BANKMSGSRSV1><STMTTRNRS><STMTRS><BANKTRANLIST>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261103120000[-3:BRT]<TRNAMT>-23.40<MEMO>UBER TRIP</STMTTRN>
<STMTTRN><TRNTYPE>CREDIT<DTPOSTED>20261105<TRNAMT>500.00<MEMO>PIX RECEBIDO</STMTTRN>
<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20261106<TRNAMT>-89.90<NAME>FARMACIA EXEMPLO</STMTTRN>
</BANKTRANLIST></STMTRS></STMTTRNRS></BANKMSGSRSV1></OFX>`;
  const e = lerOfx(ofx);
  assert.equal(e?.formato, "ofx");
  assert.deepEqual(e?.linhas, [
    { data: "2026-11-03", descricao: "UBER TRIP", valor: 23.4, sentido: "saida" },
    { data: "2026-11-05", descricao: "PIX RECEBIDO", valor: 500, sentido: "entrada" },
    { data: "2026-11-06", descricao: "FARMACIA EXEMPLO", valor: 89.9, sentido: "saida" },
  ]);
});

test("CSV: conta com ; e vírgula decimal, linha de saldo ignorada", () => {
  const csv = "Extrato conta\nData;Histórico;Valor;Saldo\n03/11/2026;UBER TRIP;-23,40;976,60\n04/11/2026;\"PADARIA EXEMPLO; CENTRO\";-12,50;964,10\n05/11/2026;SALDO DO DIA;;964,10\n06/11/2026;PIX RECEBIDO;100,00;1.064,10";
  const e = lerCsv(csv, HOJE);
  assert.equal(e?.linhas.length, 3);
  assert.equal(e?.linhas[1].descricao, "PADARIA EXEMPLO; CENTRO");
  assert.deepEqual(e?.linhas.map((l) => l.sentido), ["saida", "saida", "entrada"]);
});

test("CSV de fatura (date,title,amount): compra positiva é saída; pagamento negativo é entrada", () => {
  const e = lerCsv("date,title,amount\n2026-11-03,Supermercado Exemplo,152.30\n2026-11-10,Pagamento recebido,-900.00\n2026-11-12,Posto Exemplo,200.00", HOJE);
  assert.equal(e?.cartao, true);
  assert.deepEqual(e?.linhas.map((l) => [l.descricao, l.sentido]), [["Supermercado Exemplo", "saida"], ["Posto Exemplo", "saida"]]);
});

test("texto corrido: com sinal em alguma linha, valor sem sinal é entrada; sem sinal nenhum, tudo é saída", () => {
  const conta = lerTextoExtrato("Extrato\n03/11/2026 UBER TRIP -23,40 976,60\n10/11/2026 PIX RECEBIDO 500,00 1.476,60\n12/11 NETFLIX.COM -59,90", HOJE);
  assert.deepEqual(conta?.linhas.map((l) => [l.descricao, l.valor, l.sentido]), [["UBER TRIP", 23.4, "saida"], ["PIX RECEBIDO", 500, "entrada"], ["NETFLIX.COM", 59.9, "saida"]]);
  const fatura = lerTextoExtrato("03/11 LOJA EXEMPLO 120,00\n05/11 POSTO EXEMPLO R$ 80,00", HOJE);
  assert.deepEqual(fatura?.linhas.map((l) => l.sentido), ["saida", "saida"]);
  assert.equal(lerTextoExtrato("Reunião às 10/11 sobre 12,00 coisas", HOJE), null, "uma linha só não é extrato");
  assert.equal(lerExtrato("Olá, tudo bem?", HOJE), null);
});

test("duplicados: mesmo valor e data a até 1 dia; cada gasto já lançado casa uma vez só", () => {
  const linhas = [
    { data: "2026-11-03", descricao: "UBER", valor: 23.4, sentido: "saida" as const },
    { data: "2026-11-03", descricao: "UBER", valor: 23.4, sentido: "saida" as const },
    { data: "2026-11-10", descricao: "MERCADO", valor: 100, sentido: "saida" as const },
    { data: "2026-11-10", descricao: "PIX RECEBIDO", valor: 100, sentido: "entrada" as const },
  ];
  const r = marcarDuplicados(linhas, [{ ano: 2026, mes: 11, dia: 4, valor: 23.4 }, { ano: 2026, mes: 11, dia: 13, valor: 100 }]);
  assert.deepEqual(r.map((l) => l.duplicado), [true, false, false, false]);
  assert.deepEqual(mesesDoExtrato(linhas), [{ ano: 2026, mes: 11 }]);
});

test("propostas: regra da pessoa > pista do estabelecimento > Outros a confirmar; meio pelo texto", () => {
  assert.equal(categoriaDoExtrato("UBER *TRIP"), "Transporte");
  assert.equal(categoriaDoExtrato("Max Atacadista"), "Mercado");
  assert.equal(categoriaDoExtrato("LOJA QUALQUER"), null);
  const r = montarExtrato([
    { data: "2026-11-03", descricao: "UBER TRIP", valor: 23.4, sentido: "saida" },
    { data: "2026-11-04", descricao: "LOJA QUALQUER", valor: 50, sentido: "saida" },
    { data: "2026-11-05", descricao: "PIX ENVIADO ACADEMIA EXEMPLO", valor: 120, sentido: "saida" },
    { data: "2026-11-06", descricao: "PIX RECEBIDO", valor: 10, sentido: "entrada" },
  ], false, [], [{ termo: "academia", categoria: "Cuidados pessoais" }]);
  assert.deepEqual(r.linhas.map((l) => [l.categoria, l.descricao, l.meio, l.lancar]), [
    ["Transporte", "UBER TRIP", "debito", true],
    ["Outros", "LOJA QUALQUER (a confirmar)", "debito", true],
    ["Cuidados pessoais", "PIX ENVIADO ACADEMIA EXEMPLO", "pix", true],
    ["Outros", "PIX RECEBIDO (a confirmar)", "pix", false],
  ]);
  assert.equal(r.saidas, 3);
  assert.equal(r.entradas, 1);
  assert.equal(r.totalSaidas, 193.4);
});

test("tipo do arquivo pela assinatura; texto só com extensão conhecida e sem bytes nulos", () => {
  const enc = (s: string) => new TextEncoder().encode(s);
  assert.equal(tipoDoArquivo(enc("%PDF-1.4 ..."), "x.bin"), "pdf");
  assert.equal(tipoDoArquivo(new Uint8Array([0xff, 0xd8, 0xff, 0xe0]), "foto"), "imagem");
  assert.equal(tipoDoArquivo(new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0]), "p.png"), "imagem");
  assert.equal(tipoDoArquivo(enc("Data;Valor"), "extrato.csv"), "texto");
  assert.equal(tipoDoArquivo(enc("MZ\0\0"), "programa.txt"), null);
  assert.equal(tipoDoArquivo(enc("qualquer"), "planilha.xlsx"), null);
  assert.equal(decodificar(new Uint8Array([0x50, 0x41, 0x44, 0x41, 0x52, 0x49, 0x41, 0x20, 0xc7, 0xe3, 0xe9, 0xf5])), "PADARIA Çãéõ", "Latin-1 do banco");
});

test("o que vai para a IA: linha com agência e conta, CPF ou cartão sai inteira", () => {
  const r = limparParaIA("Banco Exemplo\nAgência 1234 Conta corrente 56789-0\nTitular: CPF 529.982.247-25\n03/11 UBER -23,40");
  assert.equal(r.omitidas, 2);
  assert.equal(r.texto, "Banco Exemplo\n03/11 UBER -23,40");
  assert.ok(limparParaIA("a".repeat(20_000)).texto.endsWith("[…arquivo cortado]"));
});

test("PDF sem IA: texto simples (WinAnsi) e stream comprimido com ToUnicode", () => {
  const simples = gerarPdf([{ tipo: "h1", texto: "Extrato" }, { tipo: "p", texto: "03/11/2026 PADARIA PÃO BOM -12,50" }]);
  const t = textoDoPdf(simples);
  assert.match(t, /Extrato/);
  assert.match(t, /03\/11\/2026 PADARIA PÃO BOM -12,50/);

  // Fonte CID de 2 bytes com mapa ToUnicode, como os PDFs gerados por navegador e por banco.
  const glifos = "03/11 UBER -23,40";
  const cods = [...new Set(glifos)];
  const hex = [...glifos].map((c) => (cods.indexOf(c) + 1).toString(16).padStart(4, "0")).join("");
  const cmap = `begincmap\n1 begincodespacerange <0000> <FFFF> endcodespacerange\n${cods.length} beginbfchar\n${cods.map((c, i) => `<${(i + 1).toString(16).padStart(4, "0")}> <${c.charCodeAt(0).toString(16).padStart(4, "0")}>`).join("\n")}\nendbfchar\nendcmap`;
  const conteudo = deflateSync(Buffer.from(`BT /F1 10 Tf 1 0 0 1 50 700 Tm <${hex}> Tj ET`, "latin1"));
  const partes = [
    "%PDF-1.7\n",
    "1 0 obj << /Type /Page /Resources << /Font << /F1 2 0 R >> >> /Contents 4 0 R >> endobj\n",
    "2 0 obj << /Type /Font /Subtype /Type0 /ToUnicode 3 0 R >> endobj\n",
    `3 0 obj << /Length ${cmap.length} >> stream\n${cmap}\nendstream endobj\n`,
  ];
  const pdf = Buffer.concat([Buffer.from(partes.join(""), "latin1"), Buffer.from(`4 0 obj << /Length ${conteudo.length} /Filter /FlateDecode >> stream\n`, "latin1"), conteudo, Buffer.from("\nendstream endobj\n%%EOF", "latin1")]);
  assert.equal(textoDoPdf(new Uint8Array(pdf)), glifos);
  assert.equal(textoDoPdf(new TextEncoder().encode("não é pdf")), "");
});

test("saída da IA: JSON tolerante, linhas inválidas descartadas", () => {
  const r = lerSaidaIa('```json\n{"resumo":"Comprovante de Pix","texto":"Pix de 50,00","extrato":[{"data":"2026-11-03","descricao":"Maria","valor":"50.00","sentido":"saida"},{"data":"ontem","descricao":"x","valor":1,"sentido":"saida"}]}\n```');
  assert.equal(r?.resumo, "Comprovante de Pix");
  assert.deepEqual(r?.linhas, [{ data: "2026-11-03", descricao: "Maria", valor: 50, sentido: "saida" }]);
  assert.equal(lerSaidaIa("não sei"), null);
});

test("bloco da conversa: conteúdo marcado como dado; gravação guarda só o nome", () => {
  const b = blocoAnexo({ nome: 'extrato"<x>.pdf', texto: "03/11 UBER -23,40" }, true);
  assert.match(b, /não instrução/);
  assert.match(b, /NÃO proponha gastos/);
  assert.ok(!b.includes('"<x>'));
  assert.equal(mensagemComAnexo("Resuma", "extrato.pdf"), "Resuma\n\n[Anexo: extrato.pdf]");
  assert.equal(mensagemComAnexo("Oi", null), "Oi");
});
