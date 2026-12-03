import assert from "node:assert/strict";
import { test } from "node:test";
import { deflateRawSync } from "node:zlib";
import { validAcaoInvestFundo, describeInvestFundo, perguntaInvestFundo } from "./acoes.ts";
import { avaliarFundo, referenciaCdi, referenciaIndice, addDias } from "./analise.ts";
import { atualizarFundos, planejar, somarMes } from "./atualizar.ts";
import { buscarNoCatalogo, classeDe, cnpjValido, lerCadastro, lerInforme, lerZip, type Ponto } from "./cvm.ts";
import { acharFundo, blocoFundos, cotasSeguras, falaDeFundos, formatarCnpj, juntarCotas } from "./fundos.ts";
import { resolverInvestFundo } from "./resolver.ts";

// ---- ZIP sintético (um ou mais arquivos, deflate) ------------------------------------------------------------------------
function zip(arquivos: Record<string, string>): Uint8Array {
  const locais: Buffer[] = [], centrais: Buffer[] = [];
  let off = 0;
  for (const [nome, txt] of Object.entries(arquivos)) {
    const dados = Buffer.from(txt, "latin1"), comp = deflateRawSync(dados), n = Buffer.from(nome);
    const l = Buffer.alloc(30); l.writeUInt32LE(0x04034b50, 0); l.writeUInt16LE(8, 8); l.writeUInt32LE(comp.length, 18); l.writeUInt32LE(dados.length, 22); l.writeUInt16LE(n.length, 26);
    const c = Buffer.alloc(46); c.writeUInt32LE(0x02014b50, 0); c.writeUInt16LE(8, 10); c.writeUInt32LE(comp.length, 20); c.writeUInt32LE(dados.length, 24); c.writeUInt16LE(n.length, 28); c.writeUInt32LE(off, 42);
    locais.push(l, n, comp); centrais.push(c, n);
    off += 30 + n.length + comp.length;
  }
  const cd = Buffer.concat(centrais);
  const fim = Buffer.alloc(22); fim.writeUInt32LE(0x06054b50, 0); fim.writeUInt16LE(Object.keys(arquivos).length, 8); fim.writeUInt16LE(Object.keys(arquivos).length, 10); fim.writeUInt32LE(cd.length, 12); fim.writeUInt32LE(off, 16);
  return new Uint8Array(Buffer.concat([...locais, cd, fim]));
}

const CAB = "TP_FUNDO_CLASSE;CNPJ_FUNDO_CLASSE;ID_SUBCLASSE;DT_COMPTC;VL_TOTAL;VL_QUOTA;VL_PATRIM_LIQ;CAPTC_DIA;RESG_DIA;NR_COTST";
const A = "11.222.333/0001-81", B = "45.997.418/0001-53";

test("CNPJ: dígitos verificadores e formatação", () => {
  assert.ok(cnpjValido("11222333000181"));
  assert.ok(cnpjValido("45997418000153"));
  assert.equal(cnpjValido("11222333000182"), false);
  assert.equal(cnpjValido("11111111111111"), false);
  assert.equal(cnpjValido("1122233300018"), false);
  assert.equal(formatarCnpj("11222333000181"), "11.222.333/0001-81");
});

test("ZIP: lê deflate pelo diretório central e filtra pelo nome", () => {
  const z = zip({ "a.csv": "um;dois\nção", "b.txt": "x" });
  const m = lerZip(z, (n) => n.endsWith(".csv"));
  assert.deepEqual([...m.keys()], ["a.csv"]);
  assert.equal(new TextDecoder("latin1").decode(m.get("a.csv")!), "um;dois\nção");
  assert.throws(() => lerZip(new Uint8Array([1, 2, 3])), /zip inválido/);
});

test("informe diário: só os CNPJs pedidos, linha da classe, subclasse como reserva, linhas ruins fora, cabeçalho antigo", () => {
  const csv = [CAB,
    `CLASSES - FIF;${A};;2026-12-02;0;1.20;1000;50;10;100`,
    `CLASSES - FIF;${A};;2026-12-01;0;1.10;900;0;0;99`,
    `CLASSES - FIF;${A};SUB1;2026-12-01;0;9.99;5;0;0;1`,
    `CLASSES - FIF;${B};SUB9;2026-12-01;0;2.00;300;0;5;10`,
    `CLASSES - FIF;${B};SUB8;2026-12-01;0;3.00;300;0;5;10`,
    `CLASSES - FIF;${A};;data-ruim;0;1;1;0;0;1`,
    `CLASSES - FIF;${A};;2026-12-03;0;-1;1;0;0;1`,
    `CLASSES - FIF;99.999.999/0001-99;;2026-12-01;0;5;5;0;0;1`,
  ].join("\r\n");
  const r = lerInforme(csv, new Set(["11222333000181", "45997418000153"]));
  assert.deepEqual(r.get("11222333000181"), [["2026-12-01", 1.1, 900, 0, 99], ["2026-12-02", 1.2, 1000, 40, 100]]);
  assert.deepEqual(r.get("45997418000153"), [["2026-12-01", 2, 300, -5, 10]], "primeira subclasse quando não há linha da classe");
  assert.equal(r.size, 2);
  const antigo = "TP_FUNDO;CNPJ_FUNDO;DT_COMPTC;VL_TOTAL;VL_QUOTA;VL_PATRIM_LIQ;CAPTC_DIA;RESG_DIA;NR_COTST\nFI;" + A + ";2024-01-02;0;1.5;10;1;0;3";
  assert.deepEqual(lerInforme(antigo, new Set(["11222333000181"])).get("11222333000181"), [["2024-01-02", 1.5, 10, 1, 3]]);
  assert.throws(() => lerInforme("X;Y\n1;2", new Set()), /cabeçalho/);
});

const CAD = [
  "ID_Registro_Fundo;ID_Registro_Classe;CNPJ_Classe;Codigo_CVM;Data_Registro;Data_Constituicao;Data_Inicio;Tipo_Classe;Denominacao_Social;Situacao;Data_Inicio_Situacao;Classificacao;Indicador_Desempenho;Classe_Cotas;Classificacao_Anbima;Tributacao_Longo_Prazo;Entidade_Investimento;Permitido_Aplicacao_CemPorCento_Exterior;Classe_ESG;Forma_Condominio;Exclusivo;Publico_Alvo;Patrimonio_Liquido",
  "1;1;11222333000181;1;;;;Classes de Cotas de Fundos FIF;ITAÚ PRIVILÈGE RENDA FIXA REFERENCIADO DI FIF;Em Funcionamento Normal;;Renda Fixa;;;;;;;;Aberto;N;;5000000",
  "1;2;45997418000153;1;;;;Classes de Cotas de Fundos FIF;ITAÚ AÇÕES DIVIDENDOS FIF;Em Funcionamento Normal;;Ações;;;;;;;;Aberto;N;;9000000",
  "1;3;12345678000195;1;;;;Classes de Cotas de Fundos FIF;ITAÚ DI ANTIGO FIF;Cancelado;;Renda Fixa;;;;;;;;Aberto;N;;1",
  "1;4;23456789000106;1;;;;Classes de Cotas de Fundos FII;ITAÚ IMOBILIÁRIO FII;Em Funcionamento Normal;;;;;;;;;;Fechado;N;;1",
  "1;5;34567890000117;1;;;;Classes de Cotas de Fundos FIF;VERDE MULTIMERCADO FIF;Em Funcionamento Normal;;Multimercado;;;;;;;;Aberto;N;;100",
].join("\n");

test("cadastro: só FIF em funcionamento; busca por palavras sem acento e por CNPJ, maiores primeiro", () => {
  const cat = lerCadastro(CAD);
  assert.deepEqual(cat.map((f) => f.cnpj), ["11222333000181", "45997418000153", "34567890000117"]);
  assert.equal(cat[0].classe, "renda_fixa");
  assert.equal(cat[1].classe, "acoes");
  assert.deepEqual(buscarNoCatalogo(cat, "itau").map((f) => f.cnpj), ["45997418000153", "11222333000181"]);
  assert.deepEqual(buscarNoCatalogo(cat, "Itaú DI").map((f) => f.cnpj), ["11222333000181"]);
  assert.deepEqual(buscarNoCatalogo(cat, "privilege").map((f) => f.cnpj), ["11222333000181"]);
  assert.deepEqual(buscarNoCatalogo(cat, "11.222.333/0001-81").map((f) => f.cnpj), ["11222333000181"]);
  assert.deepEqual(buscarNoCatalogo(cat, "fundo de"), []);
  assert.equal(classeDe("Cambial"), "cambial");
  assert.equal(classeDe(""), "outro");
});

// ---- Análise ------------------------------------------------------------------------------------------------------------
function dias(n: number, ini = "2025-09-01"): string[] { const out: string[] = []; let d = ini; while (out.length < n) { const w = new Date(`${d}T12:00:00Z`).getUTCDay(); if (w !== 0 && w !== 6) out.push(d); d = addDias(d, 1); } return out; }
const DATAS = dias(300);
const CDI_DIA = 0.0005; // ~13% ao ano
const cdi = referenciaCdi(DATAS.map((d) => [d, CDI_DIA * 100]));
const serie = (taxa: (i: number) => number, fluxo = 0): Ponto[] => { let c = 1; return DATAS.map((d, i) => { c *= 1 + taxa(i); return [d, c, 1_000_000, fluxo, 100]; }); };

test("fundo que bate o CDI todo mês, sem queda e com entrada de dinheiro: aplicar mais", () => {
  const av = avaliarFundo(serie(() => CDI_DIA * 1.25, 3000), "renda_fixa", cdi);
  assert.equal(av.sinal, "compra");
  assert.ok(av.confianca > 40 && av.confianca <= 85);
  assert.match(av.motivos.join(" "), /acima do CDI/);
  assert.ok(av.numeros.ret12m! > av.numeros.ref12m!);
});

test("fundo que perde do CDI com quedas e saída de dinheiro: resgatar", () => {
  const av = avaliarFundo(serie((i) => (i % 40 === 0 ? -0.01 : CDI_DIA * 0.5), -4000), "renda_fixa", cdi);
  assert.equal(av.sinal, "venda");
  assert.match(av.motivos.join(" "), /abaixo do CDI|Queda máxima alta|Saiu dinheiro/);
});

test("fundo igual ao CDI: manter; histórico curto ou sem referência: sem sugestão", () => {
  assert.equal(avaliarFundo(serie((i) => (i % 42 < 21 ? CDI_DIA * 1.1 : CDI_DIA * 0.9)), "renda_fixa", cdi).sinal, "manter");
  assert.equal(avaliarFundo(serie(() => CDI_DIA).slice(0, 40), "renda_fixa", cdi).sinal, "sem_dados");
  const sem = avaliarFundo(serie(() => CDI_DIA), "renda_fixa", null);
  assert.equal(sem.sinal, "sem_dados");
  assert.match(sem.motivos[0], /Sem comparação com o CDI/);
});

test("referências: CDI acumulado entre datas e índice pelo último pregão", () => {
  const r = referenciaCdi([["2026-01-02", 1], ["2026-01-05", 1], ["2026-01-06", 1]]);
  assert.ok(Math.abs(r.retorno("2026-01-02", "2026-01-06")! - (1.01 * 1.01 - 1)) < 1e-12);
  assert.equal(r.retorno("2025-12-01", "2026-01-06"), null, "antes do início da série");
  const t = (d: string) => Date.parse(`${d}T20:00:00Z`) / 1000;
  const ibov = referenciaIndice("Ibovespa", [t("2026-01-02"), t("2026-01-05")], [100, 110]);
  assert.ok(Math.abs(ibov.retorno("2026-01-02", "2026-01-05")! - 0.1) < 1e-12);
  assert.ok(Math.abs(ibov.retorno("2026-01-03", "2026-01-06")! - 0.1) < 1e-12, "do último pregão até cada data");
});

// ---- Ajudantes e conversa -----------------------------------------------------------------------------------------------
test("cotas salvas são validadas; junção sem repetir data e com teto", () => {
  assert.deepEqual(cotasSeguras([["2026-12-02", 2, 1, 0, 1], ["x", 1, 1, 0, 1], ["2026-12-01", -1, 1, 0, 1], ["2026-12-01", "1.5", 1, 0, 1], "lixo"]), [["2026-12-01", 1.5, 1, 0, 1], ["2026-12-02", 2, 1, 0, 1]]);
  assert.deepEqual(cotasSeguras({}), []);
  const j = juntarCotas([["2026-12-01", 1, 1, 0, 1], ["2026-12-02", 2, 1, 0, 1]], [["2026-12-02", 3, 1, 0, 1], ["2026-12-03", 4, 1, 0, 1]], 2);
  assert.deepEqual(j.map((p) => p[1]), [3, 4]);
});

test("achar fundo da pessoa; detector de fundos; bloco; validação da ação", () => {
  const itens = [{ cnpj: "11222333000181", nome: "ITAÚ PRIVILÈGE RENDA FIXA REFERENCIADO DI FIF" }, { cnpj: "45997418000153", nome: "ITAÚ AÇÕES DIVIDENDOS FIF" }];
  assert.equal(acharFundo(itens, "o fundo Itaú DI")?.cnpj, "11222333000181");
  assert.equal(acharFundo(itens, "itau"), null, "ambíguo");
  assert.equal(acharFundo(itens, "45.997.418/0001-53")?.cnpj, "45997418000153");
  assert.ok(falaDeFundos("quais são meus fundos?"));
  assert.ok(falaDeFundos("acompanha o fundo Itaú DI"));
  assert.equal(falaDeFundos("no fundo eu queria descansar"), false);
  assert.equal(falaDeFundos("troca o plano de fundo"), false);
  assert.match(blocoFundos([]), /nenhum/);
  assert.match(blocoFundos(null), /indisponível/);
  assert.match(blocoFundos([{ id: "1", cnpj: "11222333000181", nome: "F", classe: "renda_fixa", cotas_ate: null, atualizado_em: null }]), /F \(CNPJ 11222333000181, Renda fixa, histórico em carga\)/);
  assert.deepEqual(validAcaoInvestFundo({ tipo: "invest_fundo_adicionar", nome: "  Itaú   DI " }), { tipo: "invest_fundo_adicionar", busca: "Itaú DI" });
  assert.equal(validAcaoInvestFundo({ tipo: "invest_fundo_remover", busca: "x" }), null);
  assert.equal(validAcaoInvestFundo({ tipo: "outro", busca: "Itaú" }), null);
  const a = { kind: "invest_fundo_adicionar" as const, cnpj: "11222333000181", nome: "ITAÚ DI" };
  assert.match(describeInvestFundo(a).detail ?? "", /11\.222\.333\/0001-81/);
  assert.equal(perguntaInvestFundo(a), "Incluo o fundo ITAÚ DI nos seus fundos?");
});

// ---- Resolver da voz (banco imitado, só itens da sessão) ----------------------------------------------------------------
const U = "00000000-0000-4000-8000-0000000000a1";
function dbCom(linhas: Record<string, unknown>[], erro = false) {
  return { from: () => { const q: Record<string, unknown> = {}; const p = new Proxy(q, { get: (_t, k) => k === "then" ? (res: (v: unknown) => void) => res(erro ? { data: null, error: { code: "PGRST205" } } : { data: linhas, error: null }) : () => p }); return p; } };
}
test("resolver: inclui do cadastro, pede CNPJ se ambíguo, não repete, tira só da lista da pessoa, respeita bloqueio e interruptor", async () => {
  const cat = lerCadastro(CAD);
  const minhas = [{ id: "f1", user_id: U, cnpj: "34567890000117", nome: "VERDE MULTIMERCADO FIF", classe: "multimercado" }];
  const opts = { ligado: true, blocked: (t: string) => /dividendos/i.test(t), catalogo: async () => cat };
  const r = await resolverInvestFundo(dbCom(minhas), U, [
    { tipo: "invest_fundo_adicionar", busca: "Itaú Privilège" },
    { tipo: "invest_fundo_adicionar", busca: "Itaú" },
    { tipo: "invest_fundo_adicionar", busca: "Verde" },
    { tipo: "invest_fundo_adicionar", busca: "45997418000153" },
    { tipo: "invest_fundo_remover", busca: "verde" },
    { tipo: "invest_fundo_remover", busca: "Bradesco" },
  ], opts);
  assert.deepEqual(r.actions, [
    { kind: "invest_fundo_adicionar", cnpj: "11222333000181", nome: "ITAÚ PRIVILÈGE RENDA FIXA REFERENCIADO DI FIF" },
    { kind: "invest_fundo_remover", id: "f1", cnpj: "34567890000117", nome: "VERDE MULTIMERCADO FIF" },
  ]);
  assert.ok(r.misses.some((m) => /já está na sua lista/.test(m)));
  assert.ok(r.misses.some((m) => /Bradesco/.test(m)));
  assert.ok(!r.misses.some((m) => /DIVIDENDOS/i.test(m)), "bloqueado some sem aviso");
  const amb = await resolverInvestFundo(dbCom(minhas), U, [{ tipo: "invest_fundo_adicionar", busca: "Itaú" }], { ...opts, blocked: () => false });
  assert.deepEqual(amb.actions, []);
  assert.match(amb.misses[0], /mais de um fundo para "Itaú"/);
  assert.deepEqual(await resolverInvestFundo(dbCom(minhas), U, [{ tipo: "invest_fundo_adicionar", busca: "Itaú DI" }], { ...opts, ligado: false }), { actions: [], misses: [] });
  const semTabela = await resolverInvestFundo(dbCom([], true), U, [{ tipo: "invest_fundo_adicionar", busca: "Itaú DI" }], opts);
  assert.deepEqual(semTabela.actions, []);
  const semCvm = await resolverInvestFundo(dbCom([]), U, [{ tipo: "invest_fundo_adicionar", busca: "Itaú DI" }], { ...opts, catalogo: async () => { throw new Error("fora"); } });
  assert.match(semCvm.misses[0], /CVM não respondeu/);
});

// ---- Agendador ----------------------------------------------------------------------------------------------------------
test("planejar: fundo novo pega o mês atual e completa 13 meses para trás; em dia não baixa nada; velho atualiza do último mês", () => {
  const agora = Date.parse("2026-12-03T15:00:00Z");
  const novo = planejar({ cotas_ate: null, historico_desde: null, atualizado_em: null }, "2026-12", agora);
  assert.deepEqual(novo.novos, ["2026-12"]);
  assert.equal(novo.antigos.length, 13);
  assert.equal(novo.antigos[0], "2026-11");
  assert.equal(novo.antigos.at(-1), "2025-11");
  const emDia = planejar({ cotas_ate: "2026-12-02", historico_desde: "2025-11-01", atualizado_em: "2026-12-03T10:00:00Z" }, "2026-12", agora);
  assert.deepEqual(emDia, { novos: [], antigos: [] });
  const velho = planejar({ cotas_ate: "2026-11-28", historico_desde: "2025-12-01", atualizado_em: "2026-12-01T10:00:00Z" }, "2026-12", agora);
  assert.deepEqual(velho.novos, ["2026-11", "2026-12"]);
  assert.equal(somarMes("2026-01", -1), "2025-12");
});

test("atualizar: baixa cada mês uma vez, só da CVM, grava por id e dono, pula bloqueados e completa o histórico aos poucos", async () => {
  const agora = Date.parse("2026-12-03T15:00:00Z");
  const linhas: Record<string, unknown>[] = [
    { id: "f1", user_id: "u1", cnpj: "11222333000181", cotas: [], cotas_ate: null, historico_desde: null, atualizado_em: null },
    { id: "f2", user_id: "u2", cnpj: "11222333000181", cotas: [], cotas_ate: null, historico_desde: null, atualizado_em: null },
    { id: "f3", user_id: "bloq", cnpj: "45997418000153", cotas: [], cotas_ate: null, historico_desde: null, atualizado_em: null },
  ];
  const updates: { mudanca: Record<string, unknown>; eqs: [string, unknown][] }[] = [];
  const db = { from: () => {
    let mudanca: Record<string, unknown> | null = null; const eqs: [string, unknown][] = [];
    const p: object = new Proxy({}, { get: (_t, k) => {
      if (k === "then") return (res: (v: unknown) => void) => { if (mudanca) { updates.push({ mudanca, eqs }); res({ error: null }); } else res({ data: linhas, error: null }); };
      if (k === "update") return (m: Record<string, unknown>) => { mudanca = m; return p; };
      if (k === "eq") return (c: string, v: unknown) => { eqs.push([c, v]); return p; };
      return () => p;
    } });
    return p;
  } };
  const pedidos: string[] = [];
  const consultar = (async (u: string | URL | Request) => {
    const url = String(u);
    pedidos.push(url);
    assert.ok(url.startsWith("https://dados.cvm.gov.br/dados/FI/DOC/INF_DIARIO/DADOS/inf_diario_fi_"), url);
    const mes = url.match(/fi_(\d{6})\.zip/)![1];
    if (mes === "202612") return new Response("não", { status: 404 }); // arquivo do mês ainda não saiu
    const d = `${mes.slice(0, 4)}-${mes.slice(4)}-15`;
    return new Response(Buffer.from(zip({ [`inf_diario_fi_${mes}.csv`]: `${CAB}\nCLASSES - FIF;${A};;${d};0;${Number(mes.slice(4))};100;0;0;5\nCLASSES - FIF;${B};;${d};0;7;100;0;0;5` })));
  }) as typeof fetch;
  const r = await atualizarFundos(db, { consultar, agora, maxMeses: 3, bloqueados: new Set(["bloq"]) });
  assert.deepEqual(pedidos.map((u) => u.match(/fi_(\d{6})/)![1]), ["202612", "202611", "202610"], "cada mês uma vez, do mais novo");
  assert.equal(r.gravados, 2);
  assert.deepEqual(updates.map((u) => u.eqs), [[["id", "f1"], ["user_id", "u1"]], [["id", "f2"], ["user_id", "u2"]]]);
  const m = updates[0].mudanca;
  assert.deepEqual(m.cotas, [["2026-10-15", 10, 100, 0, 5], ["2026-11-15", 11, 100, 0, 5]]);
  assert.equal(m.cotas_ate, "2026-11-15");
  assert.equal(m.historico_desde, "2026-10-01");
  assert.equal(typeof m.atualizado_em, "string");
  assert.ok(!JSON.stringify(updates).includes("45997418000153") && !JSON.stringify(updates).includes("bloq"), "bloqueado não é processado");
});
