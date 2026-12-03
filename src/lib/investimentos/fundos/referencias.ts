// Servidor: referências dos fundos. CDI diário do Banco Central (api.bcb.gov.br, série 12, sem chave) e Ibovespa (Yahoo).
// Só datas e o código público da série saem daqui. Prazo, sem redirecionamento, validação com zod e cache de 6 h.
import { z } from "zod";
import { carregarYahoo } from "../series.ts";
import { referenciaCdi, referenciaIndice, type Referencia } from "./analise.ts";
import type { Classe } from "./cvm.ts";

const Sgs = z.array(z.object({ data: z.string().regex(/^\d{2}\/\d{2}\/\d{4}$/), valor: z.string().regex(/^-?\d+(?:\.\d+)?$/) })).max(2000);
const br = (d: Date) => `${String(d.getUTCDate()).padStart(2, "0")}/${String(d.getUTCMonth() + 1).padStart(2, "0")}/${d.getUTCFullYear()}`;

export async function carregarCdi(consultar: typeof fetch = fetch, agora = Date.now()): Promise<Referencia | null> {
  try {
    const url = new URL("https://api.bcb.gov.br/dados/serie/bcdata.sgs.12/dados");
    url.search = new URLSearchParams({ formato: "json", dataInicial: br(new Date(agora - 450 * 86_400_000)), dataFinal: br(new Date(agora)) }).toString();
    const r = await consultar(url.toString(), { redirect: "error", headers: { Accept: "application/json" }, next: { revalidate: 21_600 }, signal: AbortSignal.timeout(10_000) } as RequestInit);
    if (!r.ok) { void r.body?.cancel().catch(() => {}); return null; }
    const p = Sgs.safeParse(await r.json());
    if (!p.success || p.data.length < 20) return null;
    const taxas = p.data.map((x) => [`${x.data.slice(6)}-${x.data.slice(3, 5)}-${x.data.slice(0, 2)}`, Number(x.valor)] as [string, number]).filter(([, v]) => v > -1 && v < 1);
    return referenciaCdi(taxas);
  } catch {
    return null;
  }
}

export async function carregarIbovespa(consultar: typeof fetch = fetch): Promise<Referencia | null> {
  const s = await carregarYahoo("^BVSP", consultar).catch(() => null);
  return s && s.datas.length > 60 ? referenciaIndice("Ibovespa", s.datas, s.fechamentos) : null;
}

/** Carrega só as referências que as classes pedem. */
export async function carregarReferencias(classes: Iterable<Classe>, consultar: typeof fetch = fetch): Promise<Partial<Record<"CDI" | "Ibovespa", Referencia | null>>> {
  const set = new Set(classes);
  const precisaIbov = set.has("acoes");
  const precisaCdi = [...set].some((c) => c !== "acoes");
  const [cdi, ibov] = await Promise.all([precisaCdi ? carregarCdi(consultar) : null, precisaIbov ? carregarIbovespa(consultar) : null]);
  return { CDI: cdi, Ibovespa: ibov };
}
