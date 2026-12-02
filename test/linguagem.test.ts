// UX-4 · linguagem simples: as telas principais não mostram selos técnicos (Beta, Planejado, Plataforma, Core, "via modelo").
import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { stripSourceTags } from "../src/lib/speech.ts";

const TELAS = ["TodayPage", "AttentionCard", "Assistant", "TasksPanel", "ProjectsPage", "MetasPage", "FinanceiroPage", "SettingsPage", "MemoryPage", "AgendaView", "AgentsPage", "AdminPage"];

test("telas principais não têm rótulo técnico no cabeçalho", () => {
  for (const nome of TELAS) {
    const src = readFileSync(new URL(`../src/components/${nome}.tsx`, import.meta.url), "utf8");
    assert.doesNotMatch(src, /eyebrow="(Beta|Planejado|Plataforma|Core|Pessoal|Agent Office)"/, `${nome}: eyebrow técnico`);
    assert.doesNotMatch(src, /via \$\{/, `${nome}: "via modelo" à vista`);
  }
});

test("a bolha da conversa mostra só GaDu e esconde as etiquetas [T1]/[M1]", () => {
  for (const nome of ["GaduApp", "Assistant"]) {
    const src = readFileSync(new URL(`../src/components/${nome}.tsx`, import.meta.url), "utf8");
    assert.match(src, /stripSourceTags\(m\.content\)/, `${nome}: etiquetas de origem à vista`);
    assert.doesNotMatch(src, /GaDu\{m\.via/, `${nome}: provedor na bolha`);
  }
  assert.equal(stripSourceTags("Você tem 2 tarefas [T1, T2]. Veja a reunião [A1]."), "Você tem 2 tarefas. Veja a reunião.");
});

test("tela Hoje: o que é secundário fica em “Mais opções”", () => {
  const src = readFileSync(new URL("../src/components/TodayPage.tsx", import.meta.url), "utf8");
  assert.match(src, /<details className="more-opts">/);
  assert.match(src, /Mais opções/);
});

// Textos da interface sem cara de texto feito por IA (regras adaptadas do unslop-ui, MIT, e do unslop de Damir Sokolovsky,
// CC BY 4.0; guias em docs/design/unslop-ui e docs/design/heydamir-unslop). Vale para todo .tsx de src/components e src/app.
// Comentários ficam de fora. Exceção precisa de motivo: acrescente o arquivo e o trecho em EXCECOES.
import { readdirSync, statSync } from "node:fs";
import { join } from "node:path";

function tsxDe(dir: string): string[] {
  const out: string[] = [];
  for (const n of readdirSync(dir)) {
    const f = join(dir, n);
    if (statSync(f).isDirectory()) out.push(...tsxDe(f));
    else if (f.endsWith(".tsx")) out.push(f);
  }
  return out;
}

function semComentarios(src: string): string {
  return src
    .replace(/\/\*[\s\S]*?\*\//g, (m) => m.replace(/[^\n]/g, " "))
    .replace(/\{\s*\/\*[\s\S]*?\*\/\s*\}/g, " ")
    .split("\n")
    .map((l) => l.replace(/(^|[^:"'`])\/\/.*$/, "$1"))
    .join("\n");
}

// "✓" marca um estado real (permissão concedida); não é enfeite.
const EXCECOES: { arquivo: string; trecho: string }[] = [{ arquivo: "SettingsPage.tsx", trecho: "✓ Pode criar eventos" }];

const REGRAS: { nome: string; re: RegExp }[] = [
  { nome: "ponto de exclamação no fim do texto", re: /\p{L}!\s*(?=<|["'`])/u },
  { nome: "seta → depois do texto", re: /→/ },
  { nome: "emoji ou símbolo decorativo", re: /[\p{Extended_Pictographic}✓✔✨]/u },
  { nome: "travessão (—) no meio da frase", re: /—(?!["'`])|(?<!["'`])—/ },
  { nome: "link sem destino (Clique aqui, Saiba mais, Leia mais)", re: /\b(clique aqui|saiba mais|leia mais)\b/i },
  { nome: "palavra de propaganda", re: /\b(incr[ií]ve(l|is)|revolucion[aá]ri[oa]s?|m[aá]gic[oa]s?|turbin(e|ar)|sem esfor[cç]o|potencializ\w*|fant[aá]stic[oa]s?|[oó]tima pergunta|ops!)/i },
];

test("textos da interface: sem exclamação, seta, emoji, travessão, link genérico ou propaganda", () => {
  const raiz = new URL("../src/", import.meta.url).pathname;
  const achados: string[] = [];
  for (const f of [...tsxDe(join(raiz, "components")), ...tsxDe(join(raiz, "app"))]) {
    const linhas = semComentarios(readFileSync(f, "utf8")).split("\n");
    linhas.forEach((linha, i) => {
      for (const r of REGRAS) {
        if (!r.re.test(linha)) continue;
        if (EXCECOES.some((e) => f.endsWith(e.arquivo) && linha.includes(e.trecho))) continue;
        achados.push(`${f.slice(raiz.length)}:${i + 1} ${r.nome}: ${linha.trim().slice(0, 120)}`);
      }
    });
  }
  assert.deepEqual(achados, []);
});
