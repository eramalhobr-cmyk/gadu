// Extrato do banco → lançamentos, SEM IA: OFX, CSV e texto (o que sai de um PDF do banco ou de um "copiar" do app).
// Puro: não lê banco nem rede. Quem chama confere duplicados (marcarDuplicados) e a pessoa escolhe o que lançar.
// Especificação: docs/FEATURE-FINANCAS.md §6.2 (fluxo do extrato) e §7 (deduplicação).
import { categoriaConhecida } from "../finance/lancamento.ts";
import type { Meio } from "../finance/types.ts";

export type Sentido = "saida" | "entrada";
export type LinhaExtrato = { data: string; descricao: string; valor: number; sentido: Sentido };
export type Formato = "ofx" | "csv" | "texto";
export type Extrato = { formato: Formato; linhas: LinhaExtrato[]; cartao: boolean };

const MAX_LINHAS = 400;
const cents = (n: number) => Math.round(n * 100);
const pad = (n: number) => String(n).padStart(2, "0");
const sem = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "");
const limpa = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 120);

/** Linhas que não são lançamento: saldos, totais e cabeçalhos repetidos no meio do extrato. */
const NAO_LANCAMENTO = /\b(saldo|s\s?a\s?l\s?d\s?o|total|subtotal|limite|resumo|pagamento recebido|lancamentos futuros)\b/;

function dataValida(ano: number, mes: number, dia: number): string | null {
  if (ano < 2000 || ano > 2100 || mes < 1 || mes > 12 || dia < 1) return null;
  if (dia > new Date(Date.UTC(ano, mes, 0)).getUTCDate()) return null;
  return `${ano}-${pad(mes)}-${pad(dia)}`;
}

/** "03/11/2026", "03/11/26", "2026-11-03", "03/11" (ano do `hoje`, ou o anterior se cair no futuro). */
export function lerDataBr(s: string, hoje: { ano: number; mes: number }): string | null {
  let m = s.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return dataValida(+m[1], +m[2], +m[3]);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})(?:[/.-](\d{2,4}))?$/);
  if (!m) return null;
  const dia = +m[1], mes = +m[2];
  let ano = m[3] ? +m[3] : hoje.ano;
  if (m[3] && m[3].length === 2) ano += 2000;
  if (!m[3] && (mes > hoje.mes)) ano -= 1; // "15/12" lido em janeiro é do ano passado
  return dataValida(ano, mes, dia);
}

/** "1.234,56", "-45,90", "45.90", "R$ 12,00", "12,00 D", "(12,00)" → número com sinal (negativo = saída). */
export function lerValorBr(s: string): number | null {
  let t = s.trim().replace(/\s+/g, "");
  let neg = false;
  if (/^\(.*\)$/.test(t)) { neg = true; t = t.slice(1, -1); }
  if (/[dD]$/.test(t)) { neg = true; t = t.slice(0, -1); } else if (/[cC]$/.test(t)) t = t.slice(0, -1);
  if (t.endsWith("-")) { neg = true; t = t.slice(0, -1); }
  if (t.startsWith("-")) { neg = true; t = t.slice(1); } else if (t.startsWith("+")) t = t.slice(1);
  t = t.replace(/^r\$/i, "");
  if (t.startsWith("-")) { neg = true; t = t.slice(1); }
  if (!/^\d[\d.,]*$/.test(t)) return null;
  if (/,\d{1,2}$/.test(t)) t = t.replace(/\./g, "").replace(",", ".");
  else if (/\.\d{1,2}$/.test(t)) t = t.replace(/,/g, "");
  else t = t.replace(/[.,]/g, "");
  const n = Number(t);
  if (!Number.isFinite(n) || n === 0 || n > 10_000_000) return null;
  return neg ? -n : n;
}

/** Spec §7: compra "LOJA 31/10" lançada em 03/11 → usa a data da descrição, se for até 10 dias antes. */
export function dataDaDescricao(descricao: string, lancamento: string): string {
  const m = descricao.match(/\b(\d{2})\/(\d{2})\b(?!\/)/);
  if (!m) return lancamento;
  const [a, ml] = lancamento.split("-").map(Number);
  const mes = +m[2];
  const ano = mes > ml ? a - 1 : a;
  const d = dataValida(ano, mes, +m[1]);
  if (!d) return lancamento;
  const dif = (Date.parse(lancamento) - Date.parse(d)) / 86_400_000;
  return dif >= 0 && dif <= 10 ? d : lancamento;
}

function linha(data: string | null, descricao: string, valor: number | null, cartao = false): LinhaExtrato | null {
  const d = limpa(descricao);
  if (!data || valor === null || !d || NAO_LANCAMENTO.test(sem(d))) return null;
  // Fatura de cartão: compra vem positiva. Conta corrente: saída vem negativa.
  const sentido: Sentido = cartao ? (valor > 0 ? "saida" : "entrada") : valor < 0 ? "saida" : "entrada";
  return { data: dataDaDescricao(d, data), descricao: d, valor: Math.abs(Math.round(valor * 100) / 100), sentido };
}

/** OFX (SGML ou XML), o "exportar extrato" de quase todo banco. */
export function lerOfx(texto: string): Extrato | null {
  if (!/<OFX>/i.test(texto) || !/<STMTTRN>/i.test(texto)) return null;
  const cartao = /<CCSTMTRS>/i.test(texto);
  const tag = (bloco: string, nome: string) => bloco.match(new RegExp(`<${nome}>([^<\\r\\n]*)`, "i"))?.[1]?.trim() ?? "";
  const linhas: LinhaExtrato[] = [];
  for (const m of texto.matchAll(/<STMTTRN>([\s\S]*?)(?:<\/STMTTRN>|(?=<STMTTRN>)|<\/BANKTRANLIST>)/gi)) {
    const b = m[1];
    const dt = tag(b, "DTPOSTED").match(/^(\d{4})(\d{2})(\d{2})/);
    const valor = Number(tag(b, "TRNAMT").replace(",", "."));
    const desc = tag(b, "MEMO") || tag(b, "NAME");
    // OFX: o sinal é o do extrato também em cartão (compra negativa), então trata como conta.
    const l = linha(dt ? dataValida(+dt[1], +dt[2], +dt[3]) : null, desc, Number.isFinite(valor) && valor !== 0 ? valor : null);
    if (l) linhas.push(l);
    if (linhas.length >= MAX_LINHAS) break;
  }
  return linhas.length ? { formato: "ofx", linhas, cartao } : null;
}

function separar(l: string, sep: string): string[] {
  const out: string[] = [];
  let cur = "", q = false;
  for (const ch of l) {
    if (ch === '"') q = !q;
    else if (ch === sep && !q) { out.push(cur.trim()); cur = ""; }
    else cur += ch;
  }
  out.push(cur.trim());
  return out;
}

/** CSV com cabeçalho (data, descrição, valor; ou débito/crédito separados). Separador ; ou , ou tab. */
export function lerCsv(texto: string, hoje: { ano: number; mes: number }): Extrato | null {
  const ls = texto.split(/\r?\n/).filter((l) => l.trim());
  for (let h = 0; h < Math.min(ls.length, 15); h++) {
    const sep = [";", "\t", ","].find((s) => ls[h].includes(s));
    if (!sep) continue;
    const cab = separar(ls[h], sep).map(sem);
    const idx = (re: RegExp) => cab.findIndex((c) => re.test(c));
    const iData = idx(/^(data|date|dt)\b/);
    const iDesc = idx(/(descri|historico|lancamento|title|estabelecimento|memo|identifica)/);
    const iValor = idx(/^(valor|amount|value|quantia)/);
    const iDeb = idx(/^(debito|saida)/), iCred = idx(/^(credito|entrada)/);
    if (iData < 0 || iDesc < 0 || (iValor < 0 && iDeb < 0)) continue;
    // Fatura de cartão (ex.: "date,title,amount"): compra positiva.
    const cartao = cab.includes("title") && cab.includes("amount");
    const linhas: LinhaExtrato[] = [];
    for (const l of ls.slice(h + 1)) {
      const c = separar(l, sep);
      let v: number | null;
      if (iValor >= 0) v = lerValorBr(c[iValor] ?? "");
      else {
        const d = lerValorBr(c[iDeb] ?? ""), cr = iCred >= 0 ? lerValorBr(c[iCred] ?? "") : null;
        v = d ? -Math.abs(d) : cr ? Math.abs(cr) : null;
      }
      const x = linha(lerDataBr(c[iData] ?? "", hoje), c[iDesc] ?? "", v, cartao);
      if (x) linhas.push(x);
      if (linhas.length >= MAX_LINHAS) break;
    }
    return linhas.length ? { formato: "csv", linhas, cartao } : null;
  }
  return null;
}

const VALOR = String.raw`(?:R\$\s?)?\(?-?\s?\d{1,3}(?:\.\d{3})*,\d{2}\)?(?:\s?[DC-])?`;
const RE_LINHA = new RegExp(String.raw`^(\d{1,2}/\d{1,2}(?:/\d{2,4})?)\s+(.+?)\s+(${VALOR})(?:\s+${VALOR})?$`);

/** Texto corrido (PDF do banco, cópia do app): "03/11 UBER TRIP 23,40 D" ou "03/11/2026 PIX ENVIADO -50,00 1.234,56". */
export function lerTextoExtrato(texto: string, hoje: { ano: number; mes: number }): Extrato | null {
  const achadas = texto.split(/\r?\n/).map((b) => b.replace(/\s+/g, " ").trim().match(RE_LINHA)).filter((m): m is RegExpMatchArray => Boolean(m));
  // Com sinal ou D/C em alguma linha, valor sem marca é entrada. Sem marca nenhuma (fatura, lista de compras), tudo é saída.
  const marcado = (v: string) => /[-DC(]/.test(v.replace(/^R\$/, ""));
  const temMarca = achadas.some((m) => marcado(m[3]));
  const linhas: LinhaExtrato[] = [];
  for (const m of achadas) {
    let v = lerValorBr(m[3]);
    if (v !== null && !temMarca) v = -Math.abs(v);
    const x = linha(lerDataBr(m[1], hoje), m[2], v);
    if (x) linhas.push(x);
    if (linhas.length >= MAX_LINHAS) break;
  }
  return linhas.length >= 2 ? { formato: "texto", linhas, cartao: false } : null;
}

/** Tenta OFX, depois CSV, depois texto corrido. */
export function lerExtrato(texto: string, hoje: { ano: number; mes: number }): Extrato | null {
  return lerOfx(texto) ?? lerCsv(texto, hoje) ?? lerTextoExtrato(texto, hoje);
}

// Estabelecimentos comuns → categoria da lista padrão. As regras da pessoa (fin_regras) vêm antes, no servidor.
const PISTAS: [RegExp, string][] = [
  [/\b(uber|99 ?(app|pop|taxi)?|cabify|metro|sptrans|bilhete unico|onibus|estacionamento|sem parar|veloe|conectcar)\b/, "Transporte"],
  [/\b(ifood|rappi|restaurante|lanchonete|padaria|pizzaria|burger|mcdonald|bk |outback|starbucks|cafe)\b/, "Restaurantes"],
  [/\b(posto|shell|ipiranga|petrobras|br mania|combustivel|gasolina)\b/, "Combustível"],
  [/\b(drogasil|droga raia|raia|pague menos|drogaria|farmacia|panvel|laboratorio|clinica|hospital|unimed)\b/, "Farmácia e saúde"],
  [/\b(supermercado|mercado|atacad\w*|assai|carrefour|pao de acucar|extra|dia %|hortifruti|sacolao|oba)\b/, "Mercado"],
  [/\b(netflix|spotify|disney|hbo|max\.com|prime video|youtube|deezer|globoplay|cinema|ingresso)\b/, "Lazer"],
  [/\b(amazon|mercado ?livre|mercadolivre|shopee|magalu|magazine|americanas|aliexpress|shein)\b/, "Compras"],
  [/\b(renner|riachuelo|c&a|zara|centauro|netshoes)\b/, "Vestuário"],
  [/\b(loteria|lotofacil|mega ?sena)\b/, "Loteria"],
  [/\b(petz|cobasi|leroy|telhanorte|c&c|tok ?stok)\b/, "Casa"],
];

/** Categoria pelo nome do estabelecimento; sem pista conhecida → null (vira "Outros (a confirmar)"). */
export function categoriaDoExtrato(descricao: string): string | null {
  const d = ` ${sem(descricao)} `;
  for (const [re, cat] of PISTAS) if (re.test(d)) return categoriaConhecida(cat);
  return null;
}

export function meioDoExtrato(descricao: string, cartao: boolean): Meio {
  if (cartao) return "credito";
  return /\bpix\b/i.test(descricao) ? "pix" : "debito";
}

type GastoExistente = { ano: number; mes: number; dia: number; valor: number };

/** §7: mesmo valor exato e data a até 1 dia → provável duplicado (a pessoa decide; vem desmarcado). */
export function marcarDuplicados<L extends LinhaExtrato>(linhas: L[], existentes: GastoExistente[]): (L & { duplicado: boolean })[] {
  const dia = (iso: string) => Math.floor(Date.parse(iso) / 86_400_000);
  const usados = new Set<number>();
  const base = existentes.map((g) => ({ d: dia(`${g.ano}-${pad(g.mes)}-${pad(g.dia)}`), c: cents(g.valor) }));
  return linhas.map((l) => {
    if (l.sentido !== "saida") return { ...l, duplicado: false };
    const d = dia(l.data), c = cents(l.valor);
    const i = base.findIndex((g, k) => !usados.has(k) && g.c === c && Math.abs(g.d - d) <= 1);
    if (i >= 0) usados.add(i);
    return { ...l, duplicado: i >= 0 };
  });
}

/** Meses (ano, mês) que as linhas cobrem, para buscar os gastos já lançados. No máximo 13. */
export function mesesDoExtrato(linhas: LinhaExtrato[]): { ano: number; mes: number }[] {
  const set = new Set(linhas.map((l) => l.data.slice(0, 7)));
  return [...set].sort().slice(-13).map((k) => ({ ano: +k.slice(0, 4), mes: +k.slice(5, 7) }));
}
