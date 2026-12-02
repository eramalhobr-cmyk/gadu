import type { Report } from "./checks.ts";
import { ERRO_MAX } from "./limits.ts";

// Qualidade depois da IA: funções puras que dizem se a peça montada merece UMA correção automática
// (partes soltas, malha aberta, parede fina, medida que não bate, "N mm mais alto" que não subiu N mm).
// O servidor nunca roda o OpenSCAD: quem mede é o navegador, que então pede a correção uma única vez.

/** Quanto o Z total deve mudar, se o pedido é simples ("2 mm mais alto", "deixa 3mm mais baixo"). Null = não é esse tipo de pedido. */
export function deltaAlturaPedido(pedido: string): number | null {
  const t = pedido.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, " ").replace(/\s+/g, " ");
  const n = "(\\d+(?:[.,]\\d+)?)\\s*(?:mm|milimetros?)";
  const num = (s: string) => Number(s.replace(",", "."));
  // "2 mm mais alto / mais baixa / mais grosso", "2 mm a mais de altura"
  let m = new RegExp(`${n}\\s*(?:de\\s+)?(?:a\\s+)?(mais|menos)\\s*(?:de\\s+)?(alt|baix|gros|fin|altura)`).exec(t);
  if (m) {
    const sinal = m[2] === "mais" ? (/^(alt|gros)/.test(m[3]) ? 1 : -1) : (/^(alt|gros)/.test(m[3]) ? -1 : 1);
    if (m[3] === "fin") return null;
    return sinal * num(m[1]);
  }
  // "aumenta a altura em 5 mm", "diminui a altura em 3 mm", "sobe 2 mm", "abaixa 2 mm"
  m = new RegExp(`(aument\\w*|suba?\\w*|eleva\\w*|diminu\\w*|reduz\\w*|abaix\\w*|baixa\\w*)\\s+(?:a\\s+)?(?:altura\\s+)?(?:em\\s+|uns\\s+)?${n}`).exec(t);
  if (m) return (/^(aument|sub|eleva)/.test(m[1]) ? 1 : -1) * num(m[2]);
  // "mais 2 mm de altura", "menos 3 mm de altura"
  m = new RegExp(`(mais|menos)\\s+${n}\\s+de\\s+(?:altura|espessura)`).exec(t);
  if (m) return (m[1] === "mais" ? 1 : -1) * num(m[2]);
  return null;
}

/** Tolerância no Z: um bico de 0,2 mm não enxerga menos que isso; peças grandes aceitam 5%. */
export const tolAltura = (delta: number) => Math.max(0.15, Math.abs(delta) * 0.05);

/** Mensagem se o Z total não mudou perto do pedido; null se está certo (ou se o pedido não é de altura). */
export function problemaAltura(pedido: string, zAntes: number, zDepois: number): string | null {
  const d = deltaAlturaPedido(pedido);
  if (d === null || !(zAntes > 0) || !(zDepois > 0)) return null;
  const real = zDepois - zAntes;
  if (Math.abs(real - d) <= tolAltura(d)) return null;
  const f = (x: number) => x.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
  return `O pedido era ${d > 0 ? "+" : "−"}${f(Math.abs(d))} mm na altura, mas o Z total da peça foi de ${f(zAntes)} para ${f(zDepois)} mm (${real >= 0 ? "+" : "−"}${f(Math.abs(real))} mm). Mude o parâmetro que rege a altura TOTAL (ou o comprimento do apoio inclinado, para o Z total subir exatamente ${f(Math.abs(d))} mm), não só um detalhe interno como aba, ranhura ou relevo. Z total desejado: ${f(zAntes + d)} mm.`;
}

/** O pedido pede paredes finas de propósito? Aí a parede < 1,2 mm não dispara correção. */
export const pedeParedeFina = (pedido: string) => /\b(fin[oa]s?|delgad[oa]s?|fininh[oa]s?|bem\s+fin)/i.test(pedido.normalize("NFD").replace(/[̀-ͯ]/g, "")) || /parede[^.]{0,20}\b0[.,][0-9]/i.test(pedido);

// --- Conferência contra o pedido (antes de usar a peça): caixa delimitadora e número de corpos ---
// Inspirada no método do text-to-cad (sem código dele): o que foi pedido em mm e o que o modelo declarou no
// cabeçalho são comparados com a malha real. Só frases claras contam; na dúvida, nada é cobrado.

const sem = (s: string) => s.toLowerCase().normalize("NFD").replace(/[̀-ͯ]/g, "").replace(/\s+/g, " ");
const numero = (s: string) => Number(s.replace(",", "."));
const N = "(\\d+(?:[.,]\\d+)?)";
const PALAVRA = "(largura|altura|profundidade|comprimento)";
/** Partes da peça: medida dita depois delas é da parte, não da peça inteira ("com uma aba de 10 mm de altura"). */
const SUBPARTE = /\b(?:com|e)\s+(?:um|uma|dois|duas|tres|quatro)\b|\b(?:furo|aba|ranhura|rasgo|pino|alca|texto|letra|nome|tampa|gancho|encaixe|ponta|base|haste|braco)s?\b/;
const POR_EXTENSO: Record<string, number> = { duas: 2, dois: 2, tres: 3, quatro: 4, cinco: 5, seis: 6 };

export type MedidasPedido = { triplo: [number, number, number] | null; eixos: Partial<Record<"largura" | "altura" | "profundidade" | "comprimento", number>>; corpos: number | null };

/** Medidas claras do pedido: "100 × 60 × 40 mm", "70 mm de largura", "altura de 40 mm" (só antes de citar uma parte) e corpos esperados. */
export function medidasDoPedido(pedido: string): MedidasPedido {
  const t = sem(pedido);
  const m3 = new RegExp(`${N}\\s*(?:mm)?\\s*[x×*]\\s*${N}\\s*(?:mm)?\\s*[x×*]\\s*${N}\\s*mm`).exec(t);
  const triplo = m3 ? [numero(m3[1]), numero(m3[2]), numero(m3[3])] as [number, number, number] : null;
  const corte = SUBPARTE.exec(t);
  const inicio = corte ? t.slice(0, corte.index) : t;
  const eixos: MedidasPedido["eixos"] = {};
  const vistos = new Map<string, number>();
  for (const m of inicio.matchAll(new RegExp(`${N}\\s*mm\\s+de\\s+${PALAVRA}|${PALAVRA}\\s+(?:de\\s+)?${N}\\s*mm`, "g"))) {
    const nome = (m[2] ?? m[3]) as keyof MedidasPedido["eixos"];
    vistos.set(nome, (vistos.get(nome) ?? 0) + 1);
    eixos[nome] = numero(m[1] ?? m[4]);
  }
  for (const [nome, n] of vistos) if (n > 1) delete eixos[nome as keyof MedidasPedido["eixos"]]; // duas medidas para o mesmo nome: ambíguo
  let corpos: number | null = null;
  const np = /\b(\d|duas|dois|tres|quatro|cinco|seis)\s+(?:pecas|partes)\b/.exec(t);
  if (np) corpos = POR_EXTENSO[np[1]] ?? Number(np[1]);
  else if (/\btampa\b/.test(t) && !/\bsem\s+tampa\b/.test(t) && !/\b(?:dobradica|articulad)/.test(t)) corpos = 2;
  return { triplo, eixos, corpos };
}

/** Cabeçalho que a IA escreve na 1ª linha: "// medidas: 100 x 60 x 40 mm; corpos: 2". */
export function cabecalhoDeclarado(scad: string): { triplo: [number, number, number] | null; corpos: number | null } {
  const linha = scad.split(/\r?\n/).find((l) => /^\s*\/\/\s*medidas\s*:/i.test(l));
  if (!linha) return { triplo: null, corpos: null };
  const m = new RegExp(`${N}\\s*[x×*]\\s*${N}\\s*[x×*]\\s*${N}`).exec(linha);
  const c = /corpos?\s*:\s*(\d+)/i.exec(linha);
  return { triplo: m ? [numero(m[1]), numero(m[2]), numero(m[3])] : null, corpos: c ? Number(c[1]) : null };
}

export type Geometria = { size: [number, number, number]; corpos: [number, number, number][] };
const tolMedida = (v: number) => Math.max(1.5, v * 0.04);
const f1 = (x: number) => x.toLocaleString("pt-BR", { maximumFractionDigits: 1 });
const fmt = (s: number[]) => s.map(f1).join(" × ");

/** As 3 medidas batem com a peça inteira ou com algum corpo, em qualquer ordem de eixos (a peça pode estar deitada). */
function tripleBate(triplo: [number, number, number], g: Geometria, tol = tolMedida): boolean {
  const alvo = [...triplo].sort((a, b) => a - b);
  return [g.size, ...g.corpos].some((s) => { const o = [...s].sort((a, b) => a - b); return o.every((v, i) => Math.abs(v - alvo[i]) <= tol(alvo[i])); });
}
/** O cabeçalho é a conta de cabeça do modelo: só cobra desvio grande (parte fora do lugar, translate errado). Teste real de 01/12: 90 declarado × 80 medido num porta-lápis bom. */
const tolCabecalho = (v: number) => Math.max(3, v * 0.15);

/** Problemas da malha contra o pedido e contra o cabeçalho declarado; lista vazia = bate (ou não havia o que conferir). */
export function conferirPedido(pedido: string, scad: string, g: Geometria): string[] {
  const out: string[] = [];
  const pd = medidasDoPedido(pedido);
  const dc = cabecalhoDeclarado(scad);
  const todos = [g.size, ...g.corpos];
  if (pd.triplo && !tripleBate(pd.triplo, g)) out.push(`O pedido era ${fmt(pd.triplo)} mm, mas a peça mede ${fmt(g.size)} mm${g.corpos.length > 1 ? ` (corpos: ${g.corpos.map(fmt).join("; ")} mm)` : ""}. As medidas pedidas são externas e têm de aparecer na peça.`);
  for (const [nome, v] of Object.entries(pd.eixos)) {
    const eixos = nome === "altura" ? [2] : [0, 1, 2];
    if (!todos.some((s) => eixos.some((e) => Math.abs(s[e] - v) <= tolMedida(v)))) out.push(`O pedido diz ${nome} de ${f1(v)} mm, mas a peça mede ${fmt(g.size)} mm${nome === "altura" ? " (altura = Z)" : ""}.`);
  }
  if (pd.corpos !== null && pd.corpos !== g.corpos.length) out.push(pd.corpos === 2 && /tampa/.test(sem(pedido)) ? `O pedido tem caixa e tampa (2 corpos lado a lado na mesa), mas a peça saiu com ${g.corpos.length} corpo(s).` : `O pedido é de ${pd.corpos} peças, mas a malha tem ${g.corpos.length} corpo(s).`);
  // O cabeçalho declarado só é cobrado se o pedido não deu as mesmas informações (o pedido manda).
  if (!pd.triplo && dc.triplo && !tripleBate(dc.triplo, g, tolCabecalho)) out.push(`O cabeçalho do código diz ${fmt(dc.triplo)} mm, mas a peça montada mede ${fmt(g.size)} mm. Confira translate, rotate e as medidas das partes.`);
  if (pd.corpos === null && dc.corpos !== null && dc.corpos !== g.corpos.length) out.push(`O cabeçalho do código diz ${dc.corpos} corpo(s), mas a malha tem ${g.corpos.length}. Una as partes com sobreposição de 0,1 a 0,2 mm.`);
  return out;
}

export type EntradaQualidade = { report: Report | null; pedido: string; zAntes?: number | null; zDepois?: number | null; scad?: string; geometria?: Geometria | null };

/** Problemas que justificam a correção automática; lista vazia = nada a fazer. */
export function problemasQualidade({ report, pedido, zAntes, zDepois, scad, geometria }: EntradaQualidade): string[] {
  const out: string[] = [];
  if (report) {
    for (const c of report.checks) {
      if (c.id === "partes" && c.status === "erro") out.push(`${c.mensagem} ${c.sugestao ?? ""}`.trim());
      else if (c.id === "malha" && c.status === "erro") out.push(`${c.mensagem} ${c.sugestao ?? ""}`.trim());
      else if (c.id === "tamanho" && c.status === "erro") out.push(`${c.mensagem} ${c.sugestao ?? ""}`.trim());
      else if (c.id === "medidas" && c.status === "aviso") out.push(`${c.mensagem} ${c.sugestao ?? ""}`.trim());
      else if (c.id === "folga" && c.status === "aviso") out.push(`${c.mensagem} ${c.sugestao ?? ""}`.trim());
      else if (c.id === "parede" && c.status === "aviso" && !pedeParedeFina(pedido)) out.push(`${c.mensagem} Parede, nervura, ponta de gancho, margem de furo e traço de texto em relevo precisam de pelo menos 1,2 mm (para texto: Liberation Sans:style=Bold, size 9 ou mais).`);
    }
  }
  if (typeof zAntes === "number" && typeof zDepois === "number") {
    const a = problemaAltura(pedido, zAntes, zDepois);
    if (a) out.push(a);
  }
  if (geometria) out.push(...conferirPedido(pedido, scad ?? "", geometria));
  return out;
}

/** Texto enviado à IA em modo "corrigir" (causa "qualidade"), cabendo no limite do campo. */
export function mensagemQualidade(problemas: string[]): string {
  return problemas.map((p, i) => `${i + 1}. ${p}`).join("\n").slice(0, ERRO_MAX);
}
