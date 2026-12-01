import { A1_VOLUME_MM, PAREDE_MIN_MM, PONTE_MAX_MM, VAO_MIN_MM } from "./limits.ts";
import { boundingBox, triangleCount, type Mesh } from "./mesh.ts";
import type { Param, ParamValues } from "./params.ts";

// Verificações de imprimibilidade para a Bambu Lab A1. Funções puras, sem DOM, testadas em unidade.
// Tamanho, malha fechada e base plana são medidas exatas da malha. A parede mínima é uma ESTIMATIVA
// (raios amostrados dentro da peça), e o balanço é só um aviso: nenhum dos dois substitui o fatiador.
// Vão estreito (furo ou folga < 0,4 mm) e ponte longa também são estimativas; quando não dá para medir com
// confiança, o status é "nao_checado" (nunca "ok"): o veredito não trata o que não foi conferido como aprovado.

export type Status = "ok" | "aviso" | "erro" | "nao_checado";
export type CheckId = "tamanho" | "malha" | "partes" | "medidas" | "base" | "parede" | "folga" | "ponte" | "balanco";
export type Check = { id: CheckId; titulo: string; status: Status; mensagem: string; sugestao?: string; estimativa?: boolean };
export type Report = { checks: Check[]; ok: boolean; avisos: number; erros: number };

const f1 = (n: number) => n.toLocaleString("pt-BR", { maximumFractionDigits: 1, minimumFractionDigits: 0 });

// --- Tamanho ---
export function checkSize(mesh: Mesh): Check {
  const box = boundingBox(mesh);
  const titulo = "Cabe na mesa da A1";
  if (!box) return { id: "tamanho", titulo, status: "erro", mensagem: "A peça está vazia." , sugestao: "Peça para o GaDu desenhar algo."};
  const [x, y, z] = box.size;
  const dims = `${f1(x)} × ${f1(y)} × ${f1(z)} mm`;
  const over = (["largura", "profundidade", "altura"] as const).map((n, i) => ({ n, v: box.size[i] })).filter((d) => d.v > A1_VOLUME_MM + 1e-6);
  if (over.length) return { id: "tamanho", titulo, status: "erro", mensagem: `A peça mede ${dims} e passa dos ${A1_VOLUME_MM} mm da A1 (${over.map((o) => o.n).join(", ")}).`, sugestao: "Diminua as medidas, ou divida a peça em partes." };
  return { id: "tamanho", titulo, status: "ok", mensagem: `${dims}. Cabe no volume de ${A1_VOLUME_MM} × ${A1_VOLUME_MM} × ${A1_VOLUME_MM} mm.` };
}

// --- Malha fechada (manifold) ---
const SNAP = 1e4; // vértices a menos de 0,0001 mm são o mesmo ponto
export type EdgeStats = { open: number; nonManifold: number; flipped: number; degenerate: number; edges: number };

export function edgeStats(mesh: Mesh): EdgeStats {
  const p = mesh.positions;
  const ids = new Map<string, number>();
  const id = (i: number) => {
    const k = `${Math.round(p[i] * SNAP)},${Math.round(p[i + 1] * SNAP)},${Math.round(p[i + 2] * SNAP)}`;
    let v = ids.get(k);
    if (v === undefined) { v = ids.size; ids.set(k, v); }
    return v;
  };
  // por aresta (menor,maior): quantas vezes aparece em cada sentido
  const edges = new Map<string, [number, number]>();
  let degenerate = 0;
  const n = triangleCount(mesh);
  for (let t = 0; t < n; t++) {
    const a = id(t * 9), b = id(t * 9 + 3), c = id(t * 9 + 6);
    if (a === b || b === c || a === c) { degenerate++; continue; }
    for (const [u, v] of [[a, b], [b, c], [c, a]] as const) {
      const lo = Math.min(u, v), hi = Math.max(u, v);
      const key = `${lo}_${hi}`;
      const e = edges.get(key) ?? [0, 0];
      e[u < v ? 0 : 1]++;
      edges.set(key, e);
    }
  }
  let open = 0, nonManifold = 0, flipped = 0;
  for (const [fw, bw] of edges.values()) {
    if (fw + bw === 1) open++;
    else if (fw + bw !== 2) nonManifold++;
    else if (fw === 2 || bw === 2) flipped++;
  }
  return { open, nonManifold, flipped, degenerate, edges: edges.size };
}

export function checkManifold(mesh: Mesh): Check {
  const titulo = "Malha fechada";
  if (triangleCount(mesh) === 0) return { id: "malha", titulo, status: "erro", mensagem: "Não há triângulos na peça." };
  const s = edgeStats(mesh);
  if (s.open === 0 && s.nonManifold === 0 && s.flipped === 0) return { id: "malha", titulo, status: "ok", mensagem: "Todas as arestas são compartilhadas por exatamente 2 faces." };
  const partes: string[] = [];
  if (s.open) partes.push(`${s.open} aresta(s) aberta(s)`);
  if (s.nonManifold) partes.push(`${s.nonManifold} aresta(s) com mais de 2 faces`);
  if (s.flipped) partes.push(`${s.flipped} aresta(s) com face invertida`);
  return { id: "malha", titulo, status: "erro", mensagem: `A malha não está fechada: ${partes.join(", ")}.`, sugestao: "Evite partes que só se tocam numa linha ou ponto e formas de espessura zero. Peça ao GaDu para unir as peças com uma pequena sobreposição." };
}

// --- Partes soltas (componentes conectados) ---
export type Parte = { min: [number, number, number]; max: [number, number, number]; triangulos: number };

/** Componentes conectados da malha (triângulos que compartilham vértices), cada um com a sua caixa delimitadora. */
export function partesConectadas(mesh: Mesh): Parte[] {
  const p = mesh.positions;
  const ids = new Map<string, number>();
  const pai: number[] = [];
  const raiz = (x: number): number => { while (pai[x] !== x) { pai[x] = pai[pai[x]]; x = pai[x]; } return x; };
  const id = (i: number) => {
    const k = `${Math.round(p[i] * SNAP)},${Math.round(p[i + 1] * SNAP)},${Math.round(p[i + 2] * SNAP)}`;
    let v = ids.get(k);
    if (v === undefined) { v = ids.size; ids.set(k, v); pai.push(v); }
    return v;
  };
  const n = triangleCount(mesh);
  const primeiro = new Int32Array(n);
  for (let t = 0; t < n; t++) {
    const a = id(t * 9), b = id(t * 9 + 3), c = id(t * 9 + 6);
    primeiro[t] = a;
    pai[raiz(b)] = raiz(a);
    pai[raiz(c)] = raiz(a);
  }
  const partes = new Map<number, Parte>();
  for (let t = 0; t < n; t++) {
    const r = raiz(primeiro[t]);
    let q = partes.get(r);
    if (!q) { q = { min: [Infinity, Infinity, Infinity], max: [-Infinity, -Infinity, -Infinity], triangulos: 0 }; partes.set(r, q); }
    q.triangulos++;
    for (let v = 0; v < 3; v++) for (let k = 0; k < 3; k++) {
      const x = p[t * 9 + v * 3 + k];
      if (x < q.min[k]) q.min[k] = x;
      if (x > q.max[k]) q.max[k] = x;
    }
  }
  return [...partes.values()];
}

/**
 * Uma peça só deve ser um corpo só. Dois corpos apoiados na mesa (caixa e tampa lado a lado) são aviso;
 * parte flutuando no ar ou mais de dois corpos são erro (reforço solto, peça que não se uniu).
 */
export function checkPartes(mesh: Mesh): Check {
  const titulo = "Peça em um corpo só";
  const box = boundingBox(mesh);
  if (!box) return { id: "partes", titulo, status: "erro", mensagem: "A peça está vazia." };
  const partes = partesConectadas(mesh);
  if (partes.length <= 1) return { id: "partes", titulo, status: "ok", mensagem: "Todas as partes estão unidas num corpo só." };
  const zmin = box.min[2];
  const noAr = partes.filter((q) => q.min[2] > zmin + 0.05).length;
  const sug = "Ponha todas as partes num union() e faça cada uma entrar 0,1 a 0,2 mm na outra. Só caixa e tampa podem ficar separadas, lado a lado na mesa.";
  if (noAr > 0) return { id: "partes", titulo, status: "erro", mensagem: `A peça tem ${partes.length} corpos separados e ${noAr} deles não encosta(m) na mesa (parte solta no ar).`, sugestao: sug };
  if (partes.length > 2) return { id: "partes", titulo, status: "erro", mensagem: `A peça tem ${partes.length} corpos separados.`, sugestao: sug };
  return { id: "partes", titulo, status: "aviso", mensagem: "A peça tem 2 corpos separados, apoiados na mesa (como caixa e tampa lado a lado). Tudo bem se for de propósito.", sugestao: "Se era para ser uma peça só, una as partes com uma pequena sobreposição." };
}

// --- Medidas dos parâmetros x medidas da malha ---
const ALTURA_PRINCIPAL = /^altura(_(total|externa|da_caixa|caixa|corpo|peca))?$/;
const LARGURA_PRINCIPAL = /^(largura|comprimento|profundidade)(_(total|externa))?$/;

/**
 * Um parâmetro de medida principal (altura, largura, comprimento, profundidade) precisa aparecer na malha:
 * altura = Z; as demais = algum eixo. Vale a peça inteira ou um dos corpos (caixa e tampa lado a lado).
 * Pega o controle que diz 40 enquanto a peça mede 28.
 */
export function checkMedidas(mesh: Mesh, params: Param[] = [], values: ParamValues = {}): Check {
  const titulo = "Medidas batem com os controles";
  const box = boundingBox(mesh);
  if (!box) return { id: "medidas", titulo, status: "ok", mensagem: "Sem peça para comparar." };
  const corpos = [{ size: box.size as number[] }, ...partesConectadas(mesh).map((q) => ({ size: [q.max[0] - q.min[0], q.max[1] - q.min[1], q.max[2] - q.min[2]] }))];
  const problemas: string[] = [];
  let comparados = 0;
  for (const p of params) {
    if (p.kind !== "number") continue;
    const alt = ALTURA_PRINCIPAL.test(p.name);
    if (!alt && !LARGURA_PRINCIPAL.test(p.name)) continue;
    const v = typeof values[p.name] === "number" ? (values[p.name] as number) : p.value;
    const tol = Math.max(1.5, v * 0.04);
    const eixos = alt ? [2] : [0, 1, 2];
    comparados++;
    if (corpos.some((c) => eixos.some((e) => Math.abs(c.size[e] - v) <= tol))) continue;
    problemas.push(alt ? `"${p.label || p.name}" está em ${f1(v)} mm, mas a altura (Z) da peça mede ${[...new Set(corpos.map((c) => f1(c.size[2])))].join(" ou ")} mm` : `"${p.label || p.name}" está em ${f1(v)} mm, mas nenhuma medida da peça (${f1(box.size[0])} × ${f1(box.size[1])} × ${f1(box.size[2])} mm) bate com isso`);
  }
  if (problemas.length) return { id: "medidas", titulo, status: "aviso", mensagem: `${problemas.join("; ")}.`, sugestao: "A medida pedida tem de aparecer na peça: ajuste o código para o controle e a peça concordarem." };
  return { id: "medidas", titulo, status: "ok", mensagem: comparados ? "Altura, largura, comprimento e profundidade dos controles aparecem na peça." : "Sem controle de medida principal para comparar." };
}

// --- Base plana ---
export const BASE_MIN_MM2 = 100; // 1 cm²
export const BASE_MIN_FRACAO = 0.1; // ou 10% da área da pegada (caixa X × Y)

export function contactArea(mesh: Mesh, tolMm = 0.01): number {
  const box = boundingBox(mesh);
  if (!box) return 0;
  const p = mesh.positions, zmin = box.min[2];
  let area = 0;
  for (let t = 0; t < triangleCount(mesh); t++) {
    const b = t * 9;
    if (Math.abs(p[b + 2] - zmin) > tolMm || Math.abs(p[b + 5] - zmin) > tolMm || Math.abs(p[b + 8] - zmin) > tolMm) continue;
    const cross = (p[b + 3] - p[b]) * (p[b + 7] - p[b + 1]) - (p[b + 4] - p[b + 1]) * (p[b + 6] - p[b]);
    // normal para baixo: o produto vetorial em z é negativo
    if (cross < 0) area += -cross / 2;
  }
  return area;
}

export function checkBase(mesh: Mesh): Check {
  const titulo = "Base plana";
  const box = boundingBox(mesh);
  if (!box) return { id: "base", titulo, status: "erro", mensagem: "A peça está vazia." };
  const area = contactArea(mesh);
  const footprint = box.size[0] * box.size[1];
  const minimo = Math.min(BASE_MIN_MM2, footprint * BASE_MIN_FRACAO);
  if (area >= minimo && area > 0) return { id: "base", titulo, status: "ok", mensagem: `Área de contato com a mesa: ${f1(area / 100)} cm².` };
  return { id: "base", titulo, status: "aviso", mensagem: area > 0 ? `A área de contato com a mesa é pequena (${f1(area / 100)} cm²).` : "Não há face plana embaixo da peça.", sugestao: "Deixe uma face plana no chão (z = 0), ou apoie a peça numa base mais larga. Sem base a peça pode soltar da mesa durante a impressão." };
}

// --- Parede mínima (estimativa) ---
type Tri = { ax: number; ay: number; az: number; e1x: number; e1y: number; e1z: number; e2x: number; e2y: number; e2z: number };

function rayHit(o: [number, number, number], d: [number, number, number], t: Tri): number | null {
  const px = d[1] * t.e2z - d[2] * t.e2y, py = d[2] * t.e2x - d[0] * t.e2z, pz = d[0] * t.e2y - d[1] * t.e2x;
  const det = t.e1x * px + t.e1y * py + t.e1z * pz;
  if (Math.abs(det) < 1e-12) return null;
  const inv = 1 / det;
  const sx = o[0] - t.ax, sy = o[1] - t.ay, sz = o[2] - t.az;
  const u = (sx * px + sy * py + sz * pz) * inv;
  if (u < 0 || u > 1) return null;
  const qx = sy * t.e1z - sz * t.e1y, qy = sz * t.e1x - sx * t.e1z, qz = sx * t.e1y - sy * t.e1x;
  const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
  if (v < 0 || u + v > 1) return null;
  const dist = (t.e2x * qx + t.e2y * qy + t.e2z * qz) * inv;
  return dist > 1e-4 ? dist : null;
}

/**
 * Espessura mínima ESTIMADA: de pontos amostrados nas faces, um raio entra na peça (contra a normal) e a distância
 * até a primeira face do outro lado é a espessura local. Pega o menor valor. Não vê paredes finas entre as amostras.
 * `maxSamples` limita o custo em malhas grandes. Devolve null se não houver como medir.
 */
function buildTris(mesh: Mesh): Tri[] {
  const n = triangleCount(mesh);
  const p = mesh.positions;
  const tris: Tri[] = new Array(n);
  for (let t = 0; t < n; t++) {
    const b = t * 9;
    tris[t] = { ax: p[b], ay: p[b + 1], az: p[b + 2], e1x: p[b + 3] - p[b], e1y: p[b + 4] - p[b + 1], e1z: p[b + 5] - p[b + 2], e2x: p[b + 6] - p[b], e2y: p[b + 7] - p[b + 1], e2z: p[b + 8] - p[b + 2] };
  }
  return tris;
}

/** Normal unitária do triângulo (para fora, pela ordem dos vértices) ou null se degenerado. */
function unitNormal(a: Tri): [number, number, number] | null {
  const nx = a.e1y * a.e2z - a.e1z * a.e2y, ny = a.e1z * a.e2x - a.e1x * a.e2z, nz = a.e1x * a.e2y - a.e1y * a.e2x;
  const len = Math.hypot(nx, ny, nz);
  return len < 1e-9 ? null : [nx / len, ny / len, nz / len];
}

/** Amostras por malha: até `maxSamples`, menos em malhas grandes (cada amostra testa todos os triângulos). */
const rayBudget = (n: number, maxSamples: number) => Math.max(40, Math.min(maxSamples, Math.floor(8_000_000 / n)));

export function estimateMinWall(mesh: Mesh, maxSamples = 400): number | null {
  const n = triangleCount(mesh);
  if (n === 0) return null;
  const tris = buildTris(mesh);
  const budget = rayBudget(n, maxSamples);
  const stride = Math.max(1, Math.floor(n / budget));
  let min = Infinity;
  for (let t = 0; t < n; t += stride) {
    const a = tris[t];
    const nx = a.e1y * a.e2z - a.e1z * a.e2y, ny = a.e1z * a.e2x - a.e1x * a.e2z, nz = a.e1x * a.e2y - a.e1y * a.e2x;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9) continue;
    const d: [number, number, number] = [-nx / len, -ny / len, -nz / len];
    // centro do triângulo, empurrado um pouco para dentro
    const o: [number, number, number] = [a.ax + (a.e1x + a.e2x) / 3 + d[0] * 1e-3, a.ay + (a.e1y + a.e2y) / 3 + d[1] * 1e-3, a.az + (a.e1z + a.e2z) / 3 + d[2] * 1e-3];
    let best = Infinity;
    for (let k = 0; k < n; k++) { if (k === t) continue; const h = rayHit(o, d, tris[k]); if (h !== null && h < best) best = h; }
    if (best < min) min = best + 1e-3;
  }
  return Number.isFinite(min) ? min : null;
}

const WALL_NAME = /(parede|espessura|wall|thick)/i;

/** Parâmetros declarados cujo nome indica parede/espessura e que estão abaixo do mínimo. */
export function declaredWallIssues(params: Param[], values: ParamValues): string[] {
  const out: string[] = [];
  for (const p of params) {
    if (p.kind !== "number" || !WALL_NAME.test(p.name)) continue;
    const v = values[p.name];
    const val = typeof v === "number" ? v : p.value;
    if (val < PAREDE_MIN_MM) out.push(`${p.label || p.name} está em ${f1(val)} mm`);
  }
  return out;
}

export function checkWall(mesh: Mesh, params: Param[] = [], values: ParamValues = {}): Check {
  const titulo = "Paredes de 1,2 mm ou mais";
  const decl = declaredWallIssues(params, values);
  const est = estimateMinWall(mesh);
  const sug = "Aumente a espessura da parede para pelo menos 1,2 mm (3 linhas do bico de 0,4 mm).";
  if (decl.length) return { id: "parede", titulo, status: "aviso", estimativa: true, mensagem: `Parede fina demais: ${decl.join("; ")}.`, sugestao: sug };
  if (est === null) return { id: "parede", titulo, status: "nao_checado", estimativa: true, mensagem: "Não consegui estimar a espessura das paredes.", sugestao: "Confira no Bambu Studio." };
  if (est < PAREDE_MIN_MM) return { id: "parede", titulo, status: "aviso", estimativa: true, mensagem: `Estimativa: há parede de cerca de ${f1(est)} mm, abaixo de ${f1(PAREDE_MIN_MM)} mm.`, sugestao: sug };
  return { id: "parede", titulo, status: "ok", estimativa: true, mensagem: `Estimativa: a parte mais fina mede cerca de ${f1(est)} mm. É uma estimativa por amostragem; o Bambu Studio mostra o resultado final.` };
}

// --- Vão estreito: furo, rasgo ou folga menor que 0,4 mm (estimativa) ---
/** Só paredes quase verticais: a folga em Z é feita pela altura de camada (0,2 mm), não pela largura da linha. */
const LATERAL_NZ = 0.3;
/** As duas faces do vão precisam ficar quase de frente uma para a outra (até ~18°): o fundo de um "V" não conta. */
const FRENTE_A_FRENTE = -0.95;

/**
 * Menor vão lateral ESTIMADO: de pontos em paredes quase verticais, um raio sai da peça (a favor da normal) e, se a
 * primeira face que ele acha está de frente para a de saída, a distância é a largura de um furo, rasgo ou folga.
 * Metade das amostras vai nos menores triângulos (furos pequenos têm triângulos pequenos), o resto é espalhado.
 * Devolve null se não achou nenhum vão (nenhuma face de frente no caminho).
 */
export function estimateMinGap(mesh: Mesh, maxSamples = 400): number | null {
  const n = triangleCount(mesh);
  if (n === 0) return null;
  const tris = buildTris(mesh);
  const normais = tris.map(unitNormal);
  const laterais: number[] = [];
  for (let t = 0; t < n; t++) { const nn = normais[t]; if (nn && Math.abs(nn[2]) < LATERAL_NZ) laterais.push(t); }
  if (!laterais.length) return null;
  const budget = rayBudget(n, maxSamples);
  const area = (t: number) => { const a = tris[t]; return Math.hypot(a.e1y * a.e2z - a.e1z * a.e2y, a.e1z * a.e2x - a.e1x * a.e2z, a.e1x * a.e2y - a.e1y * a.e2x); };
  const amostra = new Set<number>();
  if (laterais.length <= budget) laterais.forEach((t) => amostra.add(t));
  else {
    [...laterais].sort((a, b) => area(a) - area(b)).slice(0, Math.floor(budget / 2)).forEach((t) => amostra.add(t));
    const stride = Math.max(1, Math.floor(laterais.length / Math.ceil(budget / 2)));
    for (let i = 0; i < laterais.length; i += stride) amostra.add(laterais[i]);
  }
  let min = Infinity;
  for (const t of amostra) {
    const a = tris[t], d = normais[t]!;
    const o: [number, number, number] = [a.ax + (a.e1x + a.e2x) / 3 + d[0] * 1e-3, a.ay + (a.e1y + a.e2y) / 3 + d[1] * 1e-3, a.az + (a.e1z + a.e2z) / 3 + d[2] * 1e-3];
    let best = Infinity, alvo = -1;
    for (let k = 0; k < n; k++) { if (k === t) continue; const h = rayHit(o, d, tris[k]); if (h !== null && h < best) { best = h; alvo = k; } }
    if (alvo < 0) continue;
    const m = normais[alvo];
    if (!m || Math.abs(m[2]) >= LATERAL_NZ || d[0] * m[0] + d[1] * m[1] + d[2] * m[2] > FRENTE_A_FRENTE) continue;
    if (best + 1e-3 < min) min = best + 1e-3;
  }
  return Number.isFinite(min) ? min : null;
}

const FURO_NAME = /^(furo|diametro|diam|rasgo|fenda|ranhura|vao)(_|$)/i;

/** Parâmetros de furo/rasgo declarados abaixo de 0,4 mm (a folga de encaixe entre peças separadas não entra: 0,2 mm é normal). */
export function declaredGapIssues(params: Param[], values: ParamValues): string[] {
  const out: string[] = [];
  for (const p of params) {
    if (p.kind !== "number" || !FURO_NAME.test(p.name)) continue;
    const v = typeof values[p.name] === "number" ? (values[p.name] as number) : p.value;
    if (v > 0 && v < VAO_MIN_MM) out.push(`${p.label || p.name} está em ${f1(v)} mm`);
  }
  return out;
}

/** `fechada`: a malha passou na checagem de malha fechada. Sem isso os raios não são confiáveis: "não checado". */
export function checkFolga(mesh: Mesh, params: Param[] = [], values: ParamValues = {}, fechada = true): Check {
  const titulo = "Furos e vãos de 0,4 mm ou mais";
  const sug = "Deixe furo, rasgo e vão com pelo menos 0,4 mm (o bico é de 0,4 mm); peças que se movem impressas juntas precisam de 0,4 mm de folga. Folga de encaixe entre peças impressas separadas (tampa, pino) fica em 0,2 a 0,3 mm.";
  const decl = declaredGapIssues(params, values);
  if (decl.length) return { id: "folga", titulo, status: "aviso", estimativa: true, mensagem: `Furo ou vão estreito demais: ${decl.join("; ")}.`, sugestao: sug };
  if (!fechada) return { id: "folga", titulo, status: "nao_checado", estimativa: true, mensagem: "Com a malha aberta não dá para medir os vãos.", sugestao: "Corrija a malha primeiro." };
  const gap = estimateMinGap(mesh);
  if (gap !== null && gap < VAO_MIN_MM) return { id: "folga", titulo, status: "aviso", estimativa: true, mensagem: `Estimativa: há furo, rasgo ou vão de cerca de ${f1(gap)} mm. O bico de 0,4 mm fecha esse espaço.`, sugestao: sug };
  return { id: "folga", titulo, status: "ok", estimativa: true, mensagem: gap === null ? "Estimativa: não achei furo nem vão estreito." : `Estimativa: o vão mais estreito mede cerca de ${f1(gap)} mm.` };
}

// --- Ponte longa: teto plano no ar (estimativa conservadora) ---
/** Face virada para baixo e quase horizontal (até ~10°): o fatiador faz ponte sobre o vazio. */
const TETO_NZ = -0.985;

export type Ponte = { z: number; area: number; vao: number };

/**
 * Tetos planos no ar: faces viradas para baixo, acima da mesa, agrupadas por altura e por vizinhança.
 * O vão de cada teto é ESTIMADO por baixo: 2 × área ÷ perímetro (num retângulo a × b dá entre a/2 e a, num anel
 * dá a largura do anel). Assim só aparece ponte que é longa de verdade; teto curto ou em balanço fica de fora.
 */
export function pontes(mesh: Mesh): Ponte[] {
  const box = boundingBox(mesh);
  if (!box) return [];
  const p = mesh.positions, zmin = box.min[2];
  const ids = new Map<string, number>();
  const id = (i: number) => {
    const k = `${Math.round(p[i] * SNAP)},${Math.round(p[i + 1] * SNAP)},${Math.round(p[i + 2] * SNAP)}`;
    let v = ids.get(k);
    if (v === undefined) { v = ids.size; ids.set(k, v); }
    return v;
  };
  const tetos: { t: number; v: [number, number, number]; area: number; z: number }[] = [];
  for (let t = 0; t < triangleCount(mesh); t++) {
    const b = t * 9;
    const ux = p[b + 3] - p[b], uy = p[b + 4] - p[b + 1], uz = p[b + 5] - p[b + 2];
    const vx = p[b + 6] - p[b], vy = p[b + 7] - p[b + 1], vz = p[b + 8] - p[b + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-9 || nz / len > TETO_NZ) continue;
    const z = (p[b + 2] + p[b + 5] + p[b + 8]) / 3;
    if (z <= zmin + 0.3) continue; // apoiada na mesa (ou na primeira camada)
    tetos.push({ t, v: [id(b), id(b + 3), id(b + 6)], area: len / 2, z });
  }
  if (!tetos.length) return [];
  // agrupa por vizinhança (vértice em comum)
  const pai = tetos.map((_, i) => i);
  const raiz = (x: number): number => { while (pai[x] !== x) { pai[x] = pai[pai[x]]; x = pai[x]; } return x; };
  const porVertice = new Map<number, number>();
  tetos.forEach((q, i) => {
    for (const v of q.v) {
      const j = porVertice.get(v);
      if (j === undefined) porVertice.set(v, i);
      else pai[raiz(i)] = raiz(j);
    }
  });
  const grupos = new Map<number, number[]>();
  tetos.forEach((_, i) => { const r = raiz(i); const g = grupos.get(r) ?? []; g.push(i); grupos.set(r, g); });
  const out: Ponte[] = [];
  for (const g of grupos.values()) {
    // perímetro = arestas que aparecem uma vez só dentro do grupo
    const arestas = new Map<string, { n: number; len: number }>();
    let area = 0;
    for (const i of g) {
      const q = tetos[i];
      area += q.area;
      const b = q.t * 9;
      for (const [a, c] of [[0, 1], [1, 2], [2, 0]] as const) {
        const lo = Math.min(q.v[a], q.v[c]), hi = Math.max(q.v[a], q.v[c]);
        const k = `${lo}_${hi}`;
        const e = arestas.get(k);
        if (e) e.n++;
        else arestas.set(k, { n: 1, len: Math.hypot(p[b + a * 3] - p[b + c * 3], p[b + a * 3 + 1] - p[b + c * 3 + 1], p[b + a * 3 + 2] - p[b + c * 3 + 2]) });
      }
    }
    let perimetro = 0;
    for (const e of arestas.values()) if (e.n === 1) perimetro += e.len;
    if (perimetro > 0) out.push({ z: tetos[g[0]].z - zmin, area, vao: (2 * area) / perimetro });
  }
  return out.sort((a, b) => b.vao - a.vao);
}

export function checkPonte(mesh: Mesh): Check {
  const titulo = "Pontes curtas";
  if (!boundingBox(mesh)) return { id: "ponte", titulo, status: "nao_checado", mensagem: "Sem peça para conferir." };
  const maior = pontes(mesh)[0];
  if (maior && maior.vao >= PONTE_MAX_MM) return { id: "ponte", titulo, status: "aviso", estimativa: true, mensagem: `Estimativa: há um teto plano no ar, a ${f1(maior.z)} mm da mesa, com vão de pelo menos ${f1(maior.vao)} mm. Ponte acima de ${PONTE_MAX_MM} mm pode ceder.`, sugestao: "Troque o teto reto por chanfro de 45° ou arco, divida a peça, gire-a no fatiador ou ligue o suporte." };
  return { id: "ponte", titulo, status: "ok", estimativa: true, mensagem: maior ? `Estimativa: a maior ponte tem vão de cerca de ${f1(maior.vao)} mm.` : "Não há teto plano no ar." };
}

// --- Balanço (aviso) ---
export const OVERHANG_DEG = 45;

/** Fração da área das faces (fora da base) que inclinam mais de 45° para fora, a partir da vertical para baixo. */
export function overhangFraction(mesh: Mesh): number {
  const box = boundingBox(mesh);
  if (!box) return 0;
  const p = mesh.positions, zmin = box.min[2];
  const limit = -Math.cos((OVERHANG_DEG * Math.PI) / 180); // nz abaixo disso pede suporte
  let total = 0, over = 0;
  for (let t = 0; t < triangleCount(mesh); t++) {
    const b = t * 9;
    const ux = p[b + 3] - p[b], uy = p[b + 4] - p[b + 1], uz = p[b + 5] - p[b + 2];
    const vx = p[b + 6] - p[b], vy = p[b + 7] - p[b + 1], vz = p[b + 8] - p[b + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz);
    if (len < 1e-12) continue;
    const area = len / 2;
    total += area;
    const onBed = Math.max(Math.abs(p[b + 2] - zmin), Math.abs(p[b + 5] - zmin), Math.abs(p[b + 8] - zmin)) <= 0.01;
    if (!onBed && nz / len < limit) over += area;
  }
  return total > 0 ? over / total : 0;
}

export function checkOverhang(mesh: Mesh): Check {
  const titulo = "Balanços (suporte)";
  const frac = overhangFraction(mesh);
  if (frac < 0.03) return { id: "balanco", titulo, status: "ok", mensagem: "Quase nada passa de 45° no ar." };
  return { id: "balanco", titulo, status: "aviso", mensagem: `Cerca de ${Math.round(frac * 100)}% da superfície passa de ${OVERHANG_DEG}° e pode pedir suporte.`, sugestao: "Gire a peça no fatiador, use chanfros de 45° no lugar de beiras retas, ou aceite o suporte automático." };
}

export function analyze(mesh: Mesh, params: Param[] = [], values: ParamValues = {}): Report {
  const malha = checkManifold(mesh);
  const checks = [checkSize(mesh), malha, checkPartes(mesh), checkMedidas(mesh, params, values), checkBase(mesh), checkWall(mesh, params, values), checkFolga(mesh, params, values, malha.status === "ok"), checkPonte(mesh), checkOverhang(mesh)];
  const erros = checks.filter((c) => c.status === "erro").length;
  const avisos = checks.filter((c) => c.status === "aviso").length;
  return { checks, ok: erros === 0, avisos, erros };
}
