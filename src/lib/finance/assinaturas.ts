// Assinaturas e aumentos escondidos, a partir do que já está no Financeiro. Sem IA, sem tabela nova.
//  - Contas fixas: grupo "Assinaturas" ou nome de um serviço conhecido (Netflix, Spotify, iCloud…).
//  - Dia a dia: um serviço conhecido na descrição, ou a mesma descrição com valor parecido em 3 meses ou mais.
//  - Aumento: o valor do último mês ficou acima do mês anterior em que apareceu (mais de 2% e mais de R$ 1).
//  - Repetidos: dois ou mais serviços do mesmo tipo (música, nuvem…); vídeo só a partir de três.
import type { Gasto, Item, ItemMes, YM } from "./types.ts";

export type TipoServico = "video" | "musica" | "nuvem" | "ia" | "academia" | "jogos" | "leitura" | "delivery" | "escritorio" | "outro";

export const TIPO_LABEL: Record<TipoServico, string> = {
  video: "vídeo", musica: "música", nuvem: "armazenamento na nuvem", ia: "inteligência artificial", academia: "academia",
  jogos: "jogos", leitura: "leitura", delivery: "entrega e transporte", escritorio: "programas de escritório", outro: "outros",
};

type Servico = { chave: string; nome: string; tipo: TipoServico; re: RegExp };

/** Serviços conhecidos. A ordem importa: o mais específico primeiro (YouTube Music antes de YouTube). */
export const SERVICOS: readonly Servico[] = [
  { chave: "netflix", nome: "Netflix", tipo: "video", re: /\bnetflix\b/ },
  { chave: "primevideo", nome: "Prime Video", tipo: "video", re: /\bprime ?video\b|\bamazon prime\b|\bprime amazon\b/ },
  { chave: "disney", nome: "Disney+", tipo: "video", re: /\bdisney\b/ },
  { chave: "max", nome: "Max", tipo: "video", re: /\bhbo\b/ },
  { chave: "globoplay", nome: "Globoplay", tipo: "video", re: /\bgloboplay\b/ },
  { chave: "paramount", nome: "Paramount+", tipo: "video", re: /\bparamount\b/ },
  { chave: "appletv", nome: "Apple TV+", tipo: "video", re: /\bapple ?tv\b/ },
  { chave: "crunchyroll", nome: "Crunchyroll", tipo: "video", re: /\bcrunchyroll\b/ },
  { chave: "youtubemusic", nome: "YouTube Music", tipo: "musica", re: /\byoutube music\b/ },
  { chave: "youtube", nome: "YouTube Premium", tipo: "video", re: /\byoutube\b/ },
  { chave: "spotify", nome: "Spotify", tipo: "musica", re: /\bspotify\b/ },
  { chave: "deezer", nome: "Deezer", tipo: "musica", re: /\bdeezer\b/ },
  { chave: "applemusic", nome: "Apple Music", tipo: "musica", re: /\bapple music\b/ },
  { chave: "amazonmusic", nome: "Amazon Music", tipo: "musica", re: /\bamazon music\b/ },
  { chave: "tidal", nome: "Tidal", tipo: "musica", re: /\btidal\b/ },
  { chave: "icloud", nome: "iCloud", tipo: "nuvem", re: /\bicloud\b/ },
  { chave: "googleone", nome: "Google One", tipo: "nuvem", re: /\bgoogle ?one\b/ },
  { chave: "dropbox", nome: "Dropbox", tipo: "nuvem", re: /\bdropbox\b/ },
  { chave: "m365", nome: "Microsoft 365", tipo: "escritorio", re: /\bmicrosoft ?365\b|\boffice ?365\b/ },
  { chave: "chatgpt", nome: "ChatGPT", tipo: "ia", re: /\bchat ?gpt\b|\bopenai\b/ },
  { chave: "claude", nome: "Claude", tipo: "ia", re: /\bclaude (ai|pro|max)\b|\banthropic\b/ },
  { chave: "gemini", nome: "Gemini", tipo: "ia", re: /\bgemini (advanced|pro|ultra)\b|\bgoogle gemini\b/ },
  { chave: "smartfit", nome: "Smart Fit", tipo: "academia", re: /\bsmart ?fit\b/ },
  { chave: "wellhub", nome: "Wellhub", tipo: "academia", re: /\bwellhub\b|\bgympass\b/ },
  { chave: "totalpass", nome: "TotalPass", tipo: "academia", re: /\btotal ?pass\b/ },
  { chave: "gamepass", nome: "Xbox Game Pass", tipo: "jogos", re: /\bgame ?pass\b/ },
  { chave: "psplus", nome: "PlayStation Plus", tipo: "jogos", re: /\bplaystation plus\b|\bps ?plus\b/ },
  { chave: "nintendo", nome: "Nintendo Switch Online", tipo: "jogos", re: /\bnintendo (switch )?online\b/ },
  { chave: "kindle", nome: "Kindle Unlimited", tipo: "leitura", re: /\bkindle unlimited\b/ },
  { chave: "audible", nome: "Audible", tipo: "leitura", re: /\baudible\b/ },
  { chave: "ifood", nome: "iFood Clube", tipo: "delivery", re: /\bifood ?clube\b|\bclube ifood\b/ },
  { chave: "uberone", nome: "Uber One", tipo: "delivery", re: /\buber ?one\b/ },
  { chave: "duolingo", nome: "Duolingo", tipo: "outro", re: /\bduolingo\b/ },
  { chave: "canva", nome: "Canva", tipo: "outro", re: /\bcanva\b/ },
  { chave: "adobe", nome: "Adobe", tipo: "outro", re: /\badobe\b/ },
];

/** Categorias do dia a dia que repetem todo mês sem ser assinatura (mercado, combustível…): não entram pela repetição. */
const NAO_ASSINATURA = new Set(["mercado", "restaurantes", "combustivel", "transporte", "farmacia e saude", "loteria", "presentes", "vestuario", "carro"]);

export const norm = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/[^a-z0-9+ ]/g, " ").replace(/\s+/g, " ").trim();

export function servicoDe(texto: string): Servico | null {
  const t = norm(texto);
  return t ? SERVICOS.find((s) => s.re.test(t)) ?? null : null;
}

export type Assinatura = {
  id: string;
  nome: string;
  origem: "conta" | "gasto";
  /** Valor por mês (o do último mês em que apareceu). */
  valor: number;
  /** Mês do último valor (AAAA-MM). */
  ultimoMes: string;
  tipo: TipoServico | null;
  /** Em quantos meses apareceu na janela. */
  meses: number;
  aumento: { de: number; para: number; pct: number; mes: string } | null;
};

export type ResumoAssinaturas = {
  itens: Assinatura[];
  totalMensal: number;
  totalAno: number;
  aumentos: Assinatura[];
  repetidos: { tipo: TipoServico; rotulo: string; nomes: string[]; total: number }[];
};

const idx = (ym: YM) => ym.ano * 12 + (ym.mes - 1);
const ymStr = (i: number) => `${Math.floor(i / 12)}-${String((i % 12) + 1).padStart(2, "0")}`;
const cents = (v: number) => Math.round(v * 100);
const reais = (c: number) => c / 100;
/** Janela de leitura: o mês atual e os 5 anteriores. */
export const JANELA_MESES = 6;

function aumentoEntre(serie: { i: number; c: number }[]): Assinatura["aumento"] {
  if (serie.length < 2) return null;
  const [ant, ult] = serie.slice(-2);
  const diff = ult.c - ant.c;
  if (diff <= 100 || diff * 50 <= ant.c) return null; // mais de R$ 1 e mais de 2%
  return { de: reais(ant.c), para: reais(ult.c), pct: Math.round((diff / ant.c) * 100), mes: ymStr(ult.i) };
}

const mediana = (xs: number[]) => { const s = [...xs].sort((a, b) => a - b); const m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };

export function detectarAssinaturas(input: { itens: Item[]; meses: ItemMes[]; gastos: Gasto[]; hoje: YM }): ResumoAssinaturas {
  const fim = idx(input.hoje);
  const ini = fim - (JANELA_MESES - 1);
  const dentro = (i: number) => i >= ini && i <= fim;
  const out: Assinatura[] = [];
  const vistos = new Set<string>();

  // 1) Contas fixas (despesas que não são a fatura de um cartão com outras contas dentro).
  const cartoes = new Set(input.itens.map((i) => i.cartao_id).filter(Boolean) as string[]);
  for (const it of input.itens) {
    if (it.tipo !== "despesa" || cartoes.has(it.id)) continue;
    const sv = servicoDe(it.nome);
    if (!sv && norm(it.grupo) !== "assinaturas") continue;
    const serie = input.meses.filter((m) => m.item_id === it.id && dentro(idx(m))).map((m) => ({ i: idx(m), c: cents(m.valor) })).sort((a, b) => a.i - b.i);
    if (!serie.length) continue;
    const ult = serie[serie.length - 1];
    if (sv) vistos.add(sv.chave);
    out.push({ id: `conta:${it.id}`, nome: it.nome, origem: "conta", valor: reais(ult.c), ultimoMes: ymStr(ult.i), tipo: sv?.tipo ?? null, meses: serie.length, aumento: aumentoEntre(serie) });
  }

  // 2) Dia a dia: agrupa por serviço conhecido ou pela descrição normalizada.
  type Grupo = { chave: string; nome: string; tipo: TipoServico | null; conhecido: boolean; porMes: Map<number, number[]>; categoria: string };
  const grupos = new Map<string, Grupo>();
  for (const g of input.gastos) {
    const i = idx(g);
    if (!dentro(i)) continue;
    const sv = servicoDe(g.descricao) ?? servicoDe(g.categoria === "Outros" ? "" : g.categoria);
    const desc = norm(g.descricao).replace(/\b(assinatura|mensalidade|plano|mensal|pagamento|pix|debito|credito)\b/g, "").replace(/\d+/g, "").replace(/\s+/g, " ").trim();
    const chave = sv ? sv.chave : desc.length >= 3 ? `d:${desc}` : null;
    if (!chave) continue;
    let gr = grupos.get(chave);
    if (!gr) { gr = { chave, nome: sv?.nome ?? (g.descricao.trim().slice(0, 60) || g.categoria), tipo: sv?.tipo ?? null, conhecido: Boolean(sv), porMes: new Map(), categoria: norm(g.categoria) }; grupos.set(chave, gr); }
    gr.porMes.set(i, [...(gr.porMes.get(i) ?? []), cents(g.valor)]);
  }
  for (const gr of grupos.values()) {
    if (gr.conhecido && vistos.has(gr.chave)) continue; // já está como conta fixa
    const meses = [...gr.porMes.keys()].sort((a, b) => a - b);
    if (!gr.conhecido) {
      if (meses.length < 3 || NAO_ASSINATURA.has(gr.categoria)) continue;
      // Uma cobrança por mês, com valor parecido (até 25% da mediana).
      if ([...gr.porMes.values()].some((v) => v.length > 1)) continue;
      const vals = meses.map((m) => gr.porMes.get(m)![0]);
      const md = mediana(vals);
      if (vals.some((v) => Math.abs(v - md) > md * 0.25)) continue;
    }
    const serie = meses.map((m) => ({ i: m, c: gr.porMes.get(m)!.reduce((s, v) => s + v, 0), n: gr.porMes.get(m)!.length }));
    const ult = serie[serie.length - 1];
    // Aumento só quando os dois meses têm uma cobrança só (duas compras no mesmo mês não são aumento).
    const ultimos = serie.slice(-2);
    const aumento = ultimos.every((s) => s.n === 1) ? aumentoEntre(ultimos) : null;
    out.push({ id: `gasto:${gr.chave}`, nome: gr.nome, origem: "gasto", valor: reais(ult.c), ultimoMes: ymStr(ult.i), tipo: gr.tipo, meses: serie.length, aumento });
  }

  // Ativas: apareceram no mês atual ou no anterior (uma assinatura cancelada some sozinha).
  const ativas = out.filter((a) => { const [y, m] = a.ultimoMes.split("-").map(Number); return fim - idx({ ano: y, mes: m }) <= 1; })
    .sort((a, b) => b.valor - a.valor || a.nome.localeCompare(b.nome));
  const totalC = ativas.reduce((s, a) => s + cents(a.valor), 0);
  const porTipo = new Map<TipoServico, Assinatura[]>();
  for (const a of ativas) if (a.tipo && a.tipo !== "outro") porTipo.set(a.tipo, [...(porTipo.get(a.tipo) ?? []), a]);
  const repetidos = [...porTipo.entries()]
    .filter(([t, xs]) => xs.length >= (t === "video" ? 3 : 2))
    .map(([tipo, xs]) => ({ tipo, rotulo: TIPO_LABEL[tipo], nomes: xs.map((x) => x.nome), total: reais(xs.reduce((s, x) => s + cents(x.valor), 0)) }));
  return {
    itens: ativas,
    totalMensal: reais(totalC),
    totalAno: reais(totalC * 12),
    aumentos: ativas.filter((a) => a.aumento),
    repetidos,
  };
}
