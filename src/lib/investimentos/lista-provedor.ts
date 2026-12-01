import { z } from "zod";
import { acharNoUniverso, mercadoDoTicker, nomeSeguro, normalizarTicker, type AtivoLista } from "./lista.ts";
import { simboloYahoo, UNIVERSO } from "./universo.ts";

/**
 * Confere um papel no provedor antes de ele entrar na lista (Yahoo Finance; na B3, brapi como reserva se houver token).
 * O provedor recebe só o código público (ou, na busca por nome, o texto digitado na busca). Nada da pessoa sai daqui.
 * Prazo de 8 s, sem redirecionamento e cache de 15 min, como em series.ts.
 */
const PRAZO_MS = 8000;
const REVALIDAR = 900;
const TIPOS_OK = new Set(["EQUITY", "ETF"]);
// Bolsas americanas aceitas na busca (sem balcão/OTC).
const BOLSAS_EUA = new Set(["NMS", "NGM", "NCM", "NYQ", "ASE", "PCX", "BTS", "NAS", "NYS"]);

type Consultar = typeof fetch;
export type OpcoesProvedor = { brapiToken?: string; consultar?: Consultar };

const meta = z.object({
  chart: z.object({
    result: z.array(z.object({
      meta: z.object({
        symbol: z.string().max(20),
        currency: z.string().max(8).nullish(),
        instrumentType: z.string().max(20).nullish(),
        longName: z.string().max(200).nullish(),
        shortName: z.string().max(200).nullish(),
        regularMarketPrice: z.number().finite().positive().nullish(),
      }),
    })).min(1).nullable(),
  }),
});

const pedir = (url: URL, consultar: Consultar, init: RequestInit = {}) => consultar(url.toString(), {
  ...init,
  // Agente genérico: o Yahoo recusa pedidos sem User-Agent. Nada identifica a pessoa.
  headers: { "User-Agent": "Mozilla/5.0", Accept: "application/json", ...(init.headers ?? {}) },
  redirect: "error",
  next: { revalidate: REVALIDAR },
  signal: AbortSignal.timeout(PRAZO_MS),
} as RequestInit);

/** Lê a resposta do gráfico do Yahoo: símbolo igual ao pedido, ação ou ETF, moeda coerente com o mercado. */
export function lerMetaYahoo(json: unknown, ticker: string): AtivoLista | null {
  const mercado = mercadoDoTicker(ticker);
  const simbolo = simboloYahoo({ ticker, mercado });
  const p = meta.safeParse(json);
  const m = p.success ? p.data.chart.result?.[0]?.meta : null;
  if (!m || m.symbol.toUpperCase() !== simbolo.toUpperCase() || !m.regularMarketPrice) return null;
  if (m.instrumentType && !TIPOS_OK.has(m.instrumentType.toUpperCase())) return null;
  if (m.currency && m.currency.toUpperCase() !== (mercado === "B3" ? "BRL" : "USD")) return null;
  const doUniverso = UNIVERSO.find((a) => a.ticker === ticker)?.nome;
  return { ticker, mercado, nome: doUniverso ?? nomeSeguro(m.longName ?? m.shortName, ticker) };
}

const brapi = z.object({ results: z.array(z.object({ symbol: z.string().max(20), longName: z.string().max(200).nullish(), shortName: z.string().max(200).nullish(), regularMarketPrice: z.number().finite().positive() })).min(1) });

/** Código → papel confirmado no provedor, ou null (código inexistente, fora do formato ou provedor fora do ar). */
export async function validarTicker(entrada: string, opts: OpcoesProvedor = {}): Promise<AtivoLista | null> {
  const ticker = normalizarTicker(entrada);
  if (!ticker) return null;
  const consultar = opts.consultar ?? fetch;
  const mercado = mercadoDoTicker(ticker);
  try {
    const url = new URL(`https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(simboloYahoo({ ticker, mercado }))}`);
    url.search = new URLSearchParams({ range: "5d", interval: "1d" }).toString();
    const r = await pedir(url, consultar);
    if (r.ok) {
      const a = lerMetaYahoo(await r.json(), ticker);
      if (a) return a;
    } else void r.body?.cancel().catch(() => {});
  } catch { /* cai para a reserva */ }
  if (mercado !== "B3" || !opts.brapiToken) return null;
  try {
    const url = new URL(`https://brapi.dev/api/quote/${encodeURIComponent(ticker)}`);
    const r = await pedir(url, consultar, { headers: { Authorization: `Bearer ${opts.brapiToken}` } });
    if (!r.ok) { void r.body?.cancel().catch(() => {}); return null; }
    const p = brapi.safeParse(await r.json());
    const x = p.success ? p.data.results[0] : null;
    if (!x || x.symbol.toUpperCase() !== ticker) return null;
    const doUniverso = UNIVERSO.find((a) => a.ticker === ticker)?.nome;
    return { ticker, mercado, nome: doUniverso ?? nomeSeguro(x.longName ?? x.shortName, ticker) };
  } catch {
    return null;
  }
}

const busca = z.object({
  quotes: z.array(z.object({
    symbol: z.string().max(20),
    shortname: z.string().max(200).nullish(),
    longname: z.string().max(200).nullish(),
    quoteType: z.string().max(20).nullish(),
    exchange: z.string().max(10).nullish(),
  }).passthrough()).max(50).default([]),
});

/** Candidatos da busca do Yahoo: só ações e ETFs da B3 (.SA) e das bolsas americanas, sem repetir. */
export function lerBuscaYahoo(json: unknown, max = 6): AtivoLista[] {
  const p = busca.safeParse(json);
  if (!p.success) return [];
  const out: AtivoLista[] = [];
  for (const q of p.data.quotes) {
    if (!TIPOS_OK.has((q.quoteType ?? "").toUpperCase())) continue;
    const s = q.symbol.toUpperCase();
    const b3 = s.endsWith(".SA");
    const ticker = normalizarTicker(s);
    if (!ticker || (b3 ? mercadoDoTicker(ticker) !== "B3" : mercadoDoTicker(ticker) !== "EUA" || !BOLSAS_EUA.has((q.exchange ?? "").toUpperCase()))) continue;
    if (out.some((o) => o.ticker === ticker)) continue;
    out.push({ ticker, mercado: mercadoDoTicker(ticker), nome: UNIVERSO.find((a) => a.ticker === ticker)?.nome ?? nomeSeguro(q.longname ?? q.shortname, ticker) });
    if (out.length >= max) break;
  }
  return out;
}

/** Texto da busca: letras, números, espaço e & . -, até 40 caracteres. */
export function textoBusca(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const s = v.normalize("NFC").replace(/[^\p{L}\p{N} &.\-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, 40).trim();
  return s.length >= 2 ? s : null;
}

/**
 * Busca por código ou nome. Ordem: universo fixo (sem rede) → código confirmado no provedor → busca por nome no Yahoo.
 * Os candidatos da busca por nome ainda são conferidos de novo (validarTicker) na hora de gravar.
 */
export async function buscarAtivos(q: string, opts: OpcoesProvedor = {}): Promise<AtivoLista[]> {
  const texto = textoBusca(q);
  if (!texto) return [];
  const local = acharNoUniverso(texto);
  const out: AtivoLista[] = local ? [local] : [];
  const tk = normalizarTicker(texto);
  if (tk && !local) {
    const v = await validarTicker(tk, opts);
    if (v) return [v];
  }
  try {
    const url = new URL("https://query1.finance.yahoo.com/v1/finance/search");
    url.search = new URLSearchParams({ q: texto, quotesCount: "10", newsCount: "0", listsCount: "0" }).toString();
    const r = await pedir(url, opts.consultar ?? fetch);
    if (r.ok) {
      for (const a of lerBuscaYahoo(await r.json())) if (!out.some((o) => o.ticker === a.ticker)) out.push(a);
    } else void r.body?.cancel().catch(() => {});
  } catch { /* fica com o que achou */ }
  return out.slice(0, 6);
}

/** Um papel só, para a conversa ("acompanha a Nvidia"): universo, código confirmado ou o primeiro da busca, confirmado no provedor. */
export async function resolverAtivo(q: string, opts: OpcoesProvedor = {}): Promise<AtivoLista | null> {
  const local = acharNoUniverso(q);
  if (local) return local;
  const [primeiro] = await buscarAtivos(q, opts);
  if (!primeiro) return null;
  return validarTicker(primeiro.ticker, opts);
}
