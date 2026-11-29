// Design System, etapa 2 (UX-5): sem estilo inline estático, sem regra repetida em v2.css
// e sem declaração morta entre globals.css e v2.css (a que sempre perde para o mesmo seletor mais adiante).
import { test } from "node:test";
import assert from "node:assert/strict";
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

const root = process.cwd();
const read = (p: string) => readFileSync(join(root, p), "utf8");

// Fica de fora: a grade da Agenda (posições calculadas a cada hora).
const LIBERADOS = new Set(["AgendaView.tsx"]);
const LIMITE_POR_ARQUIVO = 10; // estilos inline (mesmo dinâmicos) por arquivo
const MAX_REPETIDO = 2; // o mesmo estilo dinâmico repetido mais que isso vira componente ou classe

/** Arquivos .tsx de uma pasta, com subpastas. */
function tsx(dir: string): string[] {
  return readdirSync(join(root, dir)).flatMap((f) => {
    const p = `${dir}/${f}`;
    if (statSync(join(root, p)).isDirectory()) return tsx(p);
    return f.endsWith(".tsx") ? [p] : [];
  });
}
const ARQUIVOS = [...tsx("src/components"), ...tsx("src/app")].filter((p) => !p.includes("/studio3d/") && !LIBERADOS.has(p.split("/").pop()!));

test("componentes e páginas só usam style={{…}} para valores dinâmicos (variável --c, medidas calculadas)", () => {
  for (const f of ARQUIVOS) {
    for (const m of read(f).matchAll(/style=\{\{([^}]*)\}\}/g)) {
      const body = m[1];
      const dinamico = body.includes("--") || body.includes("`") || body.includes("?");
      assert.ok(dinamico, `${f}: estilo inline estático (${body.trim()}); use uma classe de v2-pages.css`);
    }
  }
});

test("estilos inline não se multiplicam: no máximo 10 por arquivo e sem o mesmo estilo repetido", () => {
  for (const f of ARQUIVOS) {
    const corpos = [...read(f).matchAll(/style=\{\{([^}]*)\}\}/g)].map((m) => m[1].replace(/\s+/g, " ").trim());
    assert.ok(corpos.length <= LIMITE_POR_ARQUIVO, `${f}: ${corpos.length} estilos inline (limite ${LIMITE_POR_ARQUIVO}); mova para classes`);
    const conta = new Map<string, number>();
    for (const c of corpos) conta.set(c, (conta.get(c) ?? 0) + 1);
    for (const [c, n] of conta) {
      if (c.startsWith('["--c" as string]')) continue; // a cor de cada item (--c) é a forma certa de passar a cor
      assert.ok(n <= MAX_REPETIDO, `${f}: o estilo { ${c} } aparece ${n} vezes; crie uma classe ou um componente`);
    }
  }
});

test("v2.css não repete o mesmo seletor no nível de cima (junte as regras)", () => {
  const lines = read("src/app/v2.css").split("\n");
  let depth = 0;
  const seen = new Map<string, number>();
  const nested = new Set<string>();
  const top: [string, number][] = [];
  lines.forEach((l, i) => {
    const m = l.match(/^(\.[^{]+?)\s*\{.*\}\s*$/);
    if (depth === 0 && m) top.push([m[1].trim(), i + 1]);
    if (depth > 0) for (const p of l.matchAll(/(\.[^{}]+?)\s*\{/g)) nested.add(p[1].trim());
    depth = Math.max(0, depth + (l.match(/\{/g)?.length ?? 0) - (l.match(/\}/g)?.length ?? 0));
  });
  const repetidos: string[] = [];
  for (const [sel, n] of top) {
    if (nested.has(sel) || sel === ".sheet") continue; // também aparece dentro de @media: a ordem da cascata importa
    if (seen.has(sel)) repetidos.push(`${sel} (linhas ${seen.get(sel)} e ${n})`);
    else seen.set(sel, n);
  }
  assert.deepEqual(repetidos, []);
});

// ---------- Declarações mortas entre os CSS globais (na ordem do layout) ----------
type Decl = { prop: string; important: boolean };
type Regra = { file: string; line: number; ctx: string; sels: string[]; decls: Decl[] };

/** Divide no separador fora de parênteses. */
function dividir(s: string, sep: string): string[] {
  const out: string[] = [];
  let depth = 0, cur = "";
  for (const ch of s) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === sep && depth === 0) { out.push(cur); cur = ""; } else cur += ch;
  }
  out.push(cur);
  return out.map((x) => x.trim()).filter(Boolean);
}

/** Regras de um CSS com o contexto (@media…) de cada uma. Sem aninhamento de CSS, como no projeto. */
function regras(file: string): Regra[] {
  const css = read(file).replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "));
  const out: Regra[] = [];
  const pilha: { prelude: string; line: number }[] = [];
  let buf = "", line = 1, inicio = 1;
  for (const ch of css) {
    if (ch === "\n") line++;
    if (ch === "{") { pilha.push({ prelude: buf.trim(), line: inicio }); buf = ""; continue; }
    if (ch === "}") {
      const r = pilha.pop();
      const ctx = pilha.map((p) => p.prelude.replace(/\s+/g, " ")).join(" | ");
      if (r && !r.prelude.startsWith("@") && !/keyframes/.test(ctx)) {
        const decls = dividir(buf, ";").map((d) => ({ prop: d.slice(0, d.indexOf(":")).trim().toLowerCase(), important: /!important/.test(d) })).filter((d) => d.prop);
        out.push({ file, line: r.line, ctx, sels: dividir(r.prelude, ",").map((s) => s.replace(/\s+/g, " ").replace(/\s*([>+~])\s*/g, "$1")), decls });
      }
      buf = "";
      continue;
    }
    if (!buf.trim() && ch.trim()) inicio = line;
    buf += ch;
  }
  return out;
}

const ATALHOS: Record<string, RegExp> = {
  padding: /^padding-(top|right|bottom|left)$/, margin: /^margin-(top|right|bottom|left)$/, inset: /^(top|right|bottom|left)$/,
  background: /^background-/, border: /^border-((top|right|bottom|left)-)?(width|style|color)$|^border-(top|right|bottom|left)$/,
  "border-radius": /^border-(top|bottom)-(left|right)-radius$/, font: /^(font-(style|variant|weight|stretch|size|family)|line-height)$/,
  flex: /^flex-(grow|shrink|basis)$/, gap: /^(row|column)-gap$/, overflow: /^overflow-(x|y)$/, transition: /^transition-/, animation: /^animation-/,
};
const cobre = (depois: string, antes: string) => depois === antes || (ATALHOS[depois]?.test(antes) ?? false);

/** Declarações de `alvo` que sempre perdem para o mesmo seletor, no mesmo contexto, mais adiante na cascata. */
function mortas(alvo: string, depois: string[]): string[] {
  const proprias = regras(alvo);
  const seguintes = depois.flatMap(regras);
  const achados: string[] = [];
  proprias.forEach((r, i) => {
    const adiante = [...proprias.slice(i + 1), ...seguintes].filter((o) => o.ctx === r.ctx);
    for (const d of r.decls) {
      if (r.sels.includes(".sheet") && d.prop === "padding") continue; // o e2e mobile lê a área segura no texto da regra
      const perde = r.sels.every((s) => adiante.some((o) => o.sels.includes(s) && o.decls.some((x) => cobre(x.prop, d.prop) && (x.important || !d.important))));
      if (perde) achados.push(`${alvo}:${r.line} ${r.sels.join(", ")} { ${d.prop} }`);
    }
  });
  return achados;
}

test("globals.css e v2.css sem declaração que sempre perde para o mesmo seletor mais adiante (junte as regras)", () => {
  const ordem = ["src/app/globals.css", "src/app/v2.css", "src/app/v2-pages.css", "src/app/ux.css"];
  assert.deepEqual(mortas(ordem[0], ordem.slice(1)), []);
  assert.deepEqual(mortas(ordem[1], ordem.slice(2)), []);
});

test("o leitor de CSS do teste acha uma declaração morta de exemplo", () => {
  // Garante que o teste acima não passa por não enxergar nada.
  const r = regras("src/app/v2.css");
  assert.ok(r.length > 200, "leu as regras de v2.css");
  assert.ok(r.some((x) => x.ctx.startsWith("@media") && x.sels.includes(".assist")), "enxerga regras dentro de @media");
  assert.ok(cobre("padding", "padding-left") && cobre("font", "line-height") && !cobre("padding-left", "padding"));
});
