// Sugestão para fundo (puro, sem rede): aplicar mais, manter ou resgatar, a partir da cota diária da CVM e de uma referência
// (CDI para renda fixa, multimercado e cambial; Ibovespa para ações). Mesmo desenho dos sinais das ações: "analistas" dão nota
// de -1 a +1 e a média ponderada decide. Estudo automático com dados públicos; não é recomendação.
import type { SinalId } from "../sinais.ts";
import type { Classe, Ponto } from "./cvm.ts";

/** Rende a referência entre duas datas (AAAA-MM-DD), em fração (0,01 = 1%). null = sem dado. */
export type Referencia = { nome: string; retorno: (de: string, ate: string) => number | null };
export type AnalistaFundo = { id: "desempenho" | "consistencia" | "risco" | "fluxo"; nome: string; nota: number | null; frases: string[] };
export type AvaliacaoFundo = {
  sinal: SinalId; nota: number | null; confianca: number; motivos: string[]; analistas: AnalistaFundo[];
  numeros: { ret1m: number | null; ret3m: number | null; ret6m: number | null; ret12m: number | null; ref6m: number | null; ref12m: number | null; quedaMaxima: number | null; volatilidade: number | null; fluxo3m: number | null; cotistas3m: number | null };
};

export const PESOS_FUNDO = { desempenho: 0.4, consistencia: 0.25, risco: 0.2, fluxo: 0.15 } as const;
export const LIMIAR_FUNDO = 0.25;
export const MIN_PONTOS = 63;
const M1 = 21, M3 = 63, M6 = 126, M12 = 252;
// Quanto de diferença para a referência pesa "muito" em cada classe, e as faixas de queda aceitável.
const ESCALA: Record<Classe, number> = { renda_fixa: 0.01, multimercado: 0.03, cambial: 0.08, acoes: 0.08, outro: 0.03 };
const QUEDA: Record<Classe, [number, number]> = { renda_fixa: [-0.005, -0.02], multimercado: [-0.03, -0.1], cambial: [-0.1, -0.2], acoes: [-0.15, -0.3], outro: [-0.03, -0.1] };

const clamp = (v: number) => Math.max(-1, Math.min(1, v));
const pct = (v: number) => `${(Math.abs(v) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })}%`;
const pp = (v: number) => `${(Math.abs(v) * 100).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} p.p.`;

export const referenciaDe = (c: Classe) => (c === "acoes" ? "Ibovespa" : "CDI");

export function avaliarFundo(pontos: readonly Ponto[], classe: Classe, ref: Referencia | null): AvaliacaoFundo {
  const p = pontos.slice(-300);
  const c = p.map((x) => x[1]);
  const n = c.length;
  const ret = (k: number) => (n > k ? c[n - 1] / c[n - 1 - k] - 1 : null);
  const refRet = (k: number) => (ref && n > k ? ref.retorno(p[n - 1 - k][0], p[n - 1][0]) : null);
  const ano = c.slice(-M12 - 1);
  let pico = -Infinity, queda = 0;
  for (const v of ano) { pico = Math.max(pico, v); queda = Math.min(queda, v / pico - 1); }
  const logs = ano.slice(1).map((v, i) => Math.log(v / ano[i]));
  const media = logs.reduce((s, x) => s + x, 0) / (logs.length || 1);
  const vol = logs.length > 20 ? Math.sqrt(logs.reduce((s, x) => s + (x - media) ** 2, 0) / (logs.length - 1)) * Math.sqrt(252) : null;
  const plAtual = p[n - 1]?.[2] ?? 0;
  const fluxo = n > M3 && plAtual > 0 ? p.slice(-M3).reduce((s, x) => s + x[3], 0) / plAtual : null;
  const cot0 = n > M3 ? p[n - 1 - M3][4] : 0;
  const cotistas = cot0 > 0 ? p[n - 1][4] / cot0 - 1 : null;
  const numeros = { ret1m: ret(M1), ret3m: ret(M3), ret6m: ret(M6), ret12m: ret(M12), ref6m: refRet(M6), ref12m: refRet(M12), quedaMaxima: ano.length > 1 ? queda : null, volatilidade: vol, fluxo3m: fluxo, cotistas3m: cotistas };

  const nomeRef = ref?.nome ?? referenciaDe(classe);
  // Desempenho: quanto ganhou ou perdeu da referência em 3, 6 e 12 meses.
  const excessos = ([[M3, "3 meses"], [M6, "6 meses"], [M12, "12 meses"]] as const)
    .map(([k, rot]) => { const r = ret(k), b = refRet(k); return r === null || b === null ? null : { ex: r - b, rot }; })
    .filter((x): x is { ex: number; rot: "3 meses" | "6 meses" | "12 meses" } => x !== null);
  const desempenho: AnalistaFundo = excessos.length
    ? (() => {
      const nota = clamp(excessos.reduce((s, x) => s + Math.tanh(x.ex / ESCALA[classe]), 0) / excessos.length);
      const maior = excessos[excessos.length - 1];
      return { id: "desempenho", nome: "Desempenho", nota, frases: [maior.ex >= 0 ? `Rendeu ${pp(maior.ex)} acima do ${nomeRef} em ${maior.rot}.` : `Rendeu ${pp(maior.ex)} abaixo do ${nomeRef} em ${maior.rot}.`] };
    })()
    : { id: "desempenho", nome: "Desempenho", nota: null, frases: [`Sem comparação com o ${nomeRef}.`] };

  // Consistência: em quantos meses (janelas de 21 dias úteis) do último ano bateu a referência.
  let ganhou = 0, meses = 0;
  if (ref) for (let fim = n - 1; fim - M1 >= Math.max(0, n - 1 - M12); fim -= M1) {
    const b = ref.retorno(p[fim - M1][0], p[fim][0]);
    if (b === null) continue;
    meses++;
    if (c[fim] / c[fim - M1] - 1 > b) ganhou++;
  }
  const consistencia: AnalistaFundo = meses >= 3
    ? { id: "consistencia", nome: "Consistência", nota: clamp((ganhou / meses - 0.5) * 2), frases: [`Bateu o ${nomeRef} em ${ganhou} de ${meses} meses.`] }
    : { id: "consistencia", nome: "Consistência", nota: null, frases: ["Poucos meses para medir a consistência."] };

  // Risco: maior queda do último ano, com faixas por classe.
  const [boa, ruim] = QUEDA[classe];
  const risco: AnalistaFundo = numeros.quedaMaxima === null || n < M3
    ? { id: "risco", nome: "Risco", nota: null, frases: ["Histórico curto para medir o risco."] }
    : { id: "risco", nome: "Risco", nota: queda > boa ? 0.3 : queda > ruim ? 0 : -0.6, frases: [queda > boa ? `Queda máxima pequena no ano: ${pct(queda)}.` : queda > ruim ? `Queda máxima de ${pct(queda)} no ano, normal para a classe.` : `Queda máxima alta no ano: ${pct(queda)}.`] };

  // Fluxo: dinheiro entrando ou saindo do fundo nos últimos 3 meses (termômetro, peso menor).
  const fluxoA: AnalistaFundo = fluxo === null
    ? { id: "fluxo", nome: "Fluxo", nota: null, frases: ["Sem dados de captação."] }
    : { id: "fluxo", nome: "Fluxo", nota: clamp(0.8 * Math.tanh(fluxo / 0.15)), frases: [fluxo >= 0 ? `Entrou dinheiro em 3 meses: ${pct(fluxo)} do patrimônio.` : `Saiu dinheiro em 3 meses: ${pct(fluxo)} do patrimônio.`] };

  const analistas = [desempenho, consistencia, risco, fluxoA];
  const validos = analistas.filter((a) => a.nota !== null);
  if (n < MIN_PONTOS || desempenho.nota === null || validos.length < 2) {
    return { sinal: "sem_dados", nota: null, confianca: 0, analistas, motivos: [n < MIN_PONTOS ? "Histórico curto: menos de 3 meses de cotas." : `Sem comparação com o ${nomeRef}: sem sugestão.`], numeros };
  }
  const pesoTotal = validos.reduce((s, a) => s + PESOS_FUNDO[a.id], 0);
  const nota = clamp(validos.reduce((s, a) => s + PESOS_FUNDO[a.id] * a.nota!, 0) / pesoTotal);
  const sinal: SinalId = nota >= LIMIAR_FUNDO ? "compra" : nota <= -LIMIAR_FUNDO ? "venda" : "manter";
  const concordam = validos.filter((a) => (sinal === "compra" ? a.nota! > 0.1 : sinal === "venda" ? a.nota! < -0.1 : Math.abs(a.nota!) <= 0.35)).length;
  const magnitude = sinal === "manter" ? 1 - Math.abs(nota) / LIMIAR_FUNDO : Math.min(1, Math.abs(nota) / 0.7);
  const confianca = Math.round(Math.min(85, 100 * (0.5 * magnitude + 0.5 * (concordam / validos.length)) * (validos.length / analistas.length)));
  const motivos = [...validos].sort((a, b) => Math.abs(PESOS_FUNDO[b.id] * b.nota!) - Math.abs(PESOS_FUNDO[a.id] * a.nota!)).slice(0, 3).map((a) => a.frases[0]);
  return { sinal, nota: Math.round(nota * 100) / 100, confianca, analistas, motivos, numeros };
}

// ---- Referências --------------------------------------------------------------------------------------------------------

/** CDI diário do Banco Central (série 12, % ao dia): rende de `de` (exclusive) até `ate` (inclusive). */
export function referenciaCdi(taxas: readonly [string, number][]): Referencia {
  const ord = [...taxas].sort((a, b) => a[0].localeCompare(b[0]));
  const acum: number[] = [];
  let f = 1;
  for (const [, t] of ord) { f *= 1 + t / 100; acum.push(f); }
  const ultimoAte = (d: string) => { let lo = 0, hi = ord.length - 1, r = -1; while (lo <= hi) { const m = (lo + hi) >> 1; if (ord[m][0] <= d) { r = m; lo = m + 1; } else hi = m - 1; } return r; };
  return {
    nome: "CDI",
    retorno: (de, ate) => {
      if (!ord.length || de < ord[0][0] || ate > addDias(ord[ord.length - 1][0], 7)) return null;
      const a = ultimoAte(de), b = ultimoAte(ate);
      if (b < 0) return null;
      return acum[b] / (a < 0 ? 1 : acum[a]) - 1;
    },
  };
}

/** Índice de preços (ex.: Ibovespa) com datas em segundos: fechamento do último pregão até cada data. */
export function referenciaIndice(nome: string, datas: readonly number[], fechamentos: readonly number[]): Referencia {
  const dias = datas.map((t) => new Date(t * 1000).toISOString().slice(0, 10));
  const ultimoAte = (d: string) => { let r = -1; for (let i = 0; i < dias.length && dias[i] <= d; i++) r = i; return r; };
  return {
    nome,
    retorno: (de, ate) => {
      if (!dias.length || de < dias[0] || ate > addDias(dias[dias.length - 1], 7)) return null;
      const a = ultimoAte(de), b = ultimoAte(ate);
      return a < 0 || b < 0 ? null : fechamentos[b] / fechamentos[a] - 1;
    },
  };
}

export function addDias(d: string, n: number): string {
  const t = Date.parse(`${d}T12:00:00Z`) + n * 86_400_000;
  return new Date(t).toISOString().slice(0, 10);
}
