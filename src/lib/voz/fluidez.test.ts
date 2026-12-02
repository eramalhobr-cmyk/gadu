// Fluidez da conversa por voz: fila da voz natural por frase, Speaker em modo natural e etapas da tela de escuta.
import { test } from "node:test";
import assert from "node:assert/strict";
import { FilaFalaNatural } from "./fila-fala.ts";
import { esperaEnvioMs, ESPERA_ENVIO_MS, etapaVoz, textoConfirmacao, textoEtapa } from "./fluxo-voz.ts";
import { parametrosSinal } from "./sinal-mic.ts";

const espera = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Síntese e tocador simulados com tempos (ms), registrando a linha do tempo. */
function simulador(o: { sintese?: number; duracao?: (t: string) => number; falhaEm?: string } = {}) {
  const t0 = Date.now();
  const log: string[] = [];
  const pedidos: string[] = [];
  const reserva: string[] = [];
  let primeiroAudio = -1;
  let acabou = 0;
  const fila = new FilaFalaNatural({
    sintetizar: async (texto, signal) => {
      pedidos.push(texto);
      await espera(o.sintese ?? 30);
      if (signal.aborted) throw new Error("abortado");
      if (o.falhaEm && texto.includes(o.falhaEm)) throw new Error("502");
      return new Blob([texto]);
    },
    tocar: async (audio, signal) => {
      const texto = await audio.text();
      if (primeiroAudio < 0) primeiroAudio = Date.now() - t0;
      log.push(texto);
      const fim = Date.now() + (o.duracao?.(texto) ?? 20);
      while (Date.now() < fim && !signal.aborted) await espera(5);
    },
    reserva: (t) => reserva.push(t),
    aoComecar: () => log.push("<começou>"),
    aoAcabar: () => { acabou++; },
  });
  return { fila, log, pedidos, reserva, get primeiroAudio() { return primeiroAudio; }, get acabou() { return acabou; } };
}

test("voz natural: toca os trechos em ordem, mesmo com sínteses em paralelo", async () => {
  const s = simulador({ sintese: 20 });
  s.fila.por("Primeira frase.");
  s.fila.por("Segunda frase.");
  s.fila.por("Terceira frase.");
  while (s.fila.ativa) await espera(5);
  assert.deepEqual(s.log, ["<começou>", "Primeira frase.", "Segunda frase.", "Terceira frase."]);
  assert.equal(s.acabou, 1);
  assert.deepEqual(s.reserva, []);
});

test("voz natural: no máximo 2 sínteses à frente (interromper não desperdiça muitas)", async () => {
  const s = simulador({ sintese: 40, duracao: () => 40 });
  for (let i = 1; i <= 5; i++) s.fila.por(`Frase ${i}.`);
  assert.equal(s.pedidos.length, 2, "só a que vai tocar e a próxima");
  while (s.fila.ativa) await espera(5);
  assert.equal(s.pedidos.length, 5);
});

test("voz natural: falha numa síntese manda aquele trecho e o resto para a voz do aparelho", async () => {
  const s = simulador({ falhaEm: "dois" });
  s.fila.por("Trecho um.");
  s.fila.por("Trecho dois.");
  s.fila.por("Trecho três.");
  while (s.fila.ativa) await espera(5);
  assert.deepEqual(s.log.filter((x) => x !== "<começou>"), ["Trecho um."]);
  assert.deepEqual(s.reserva, ["Trecho dois.", "Trecho três."]);
  assert.equal(s.fila.usandoReserva, true);
  s.fila.por("Trecho quatro.");
  assert.deepEqual(s.reserva.at(-1), "Trecho quatro.", "não volta a misturar as vozes na mesma resposta");
  s.fila.cancelar();
  assert.equal(s.fila.usandoReserva, false, "resposta nova tenta a voz natural de novo");
});

test("voz natural: cancelar (interromper) para o áudio e não avisa o fim depois", async () => {
  const s = simulador({ duracao: () => 200 });
  s.fila.por("Uma frase bem longa para tocar.");
  s.fila.por("Outra.");
  await espera(60);
  s.fila.cancelar();
  assert.equal(s.fila.ativa, false);
  await espera(250);
  assert.equal(s.acabou, 0);
  assert.deepEqual(s.log.filter((x) => x !== "<começou>"), ["Uma frase bem longa para tocar."]);
});

test("medição: a 1ª palavra sai depois da 1ª frase, não depois da resposta inteira", async () => {
  // Modelo de tempo (ms, escala 1:10): o texto chega a ~250 caracteres/s; síntese de um trecho = 60 (≈ 0,6 s).
  const frases = ["Claro, já vejo isso para você.", "Amanhã você tem duas reuniões de manhã.", "A primeira é às nove horas, com a equipe.", "Depois, às onze, a revisão do projeto.", "À tarde está livre."];
  const s = simulador({ sintese: 60 });
  const t0 = Date.now();
  for (const f of frases) {
    await espera(f.length); // ~1 ms por caractere (escala do texto chegando em streaming)
    s.fila.por(f);
  }
  const fimTexto = Date.now() - t0;
  while (s.fila.ativa) await espera(5);
  // Antes: esperava o texto inteiro, o pós-processamento do servidor e a síntese da resposta toda (≥ fimTexto + síntese).
  assert.ok(s.primeiroAudio < fimTexto, `1º áudio em ${s.primeiroAudio} ms; texto completo só em ${fimTexto} ms`);
});

test("etapas da conversa por voz: ouvindo → entendi → pensando → falando → confirmando → pronto", () => {
  assert.equal(etapaVoz({ listening: true, mode: "listening" }), "ouvindo");
  assert.equal(etapaVoz({ listening: false, transcrevendo: true, mode: "listening" }), "transcrevendo");
  assert.equal(etapaVoz({ listening: false, pendente: true, mode: "idle" }), "entendi");
  assert.equal(etapaVoz({ listening: false, mode: "thinking", busy: true }), "pensando");
  assert.equal(etapaVoz({ listening: false, mode: "speaking", busy: true }), "falando");
  assert.equal(etapaVoz({ listening: true, mode: "listening", confirmando: true }), "confirmando");
  assert.equal(etapaVoz({ listening: false, mode: "idle" }), "pronto");
});

test("microfone aberto só na etapa de ouvir; textos curtos e claros", () => {
  for (const e of ["transcrevendo", "entendi", "pensando", "falando", "confirmando", "pronto"] as const) assert.equal(textoEtapa(e).micAberto, false, e);
  assert.equal(textoEtapa("ouvindo").micAberto, true);
  assert.match(textoEtapa("falando").dica, /interromper/);
  assert.match(textoEtapa("falando", { continua: true }).dica, /volto a ouvir/);
  assert.equal(textoEtapa("pronto").titulo, "Não ouvi nada");
  assert.equal(textoEtapa("pronto", { ouviu: true }).titulo, "Sua vez");
});

test("envio da fala: na hora no modo conversa ou com envio automático; senão janela curta", () => {
  assert.equal(esperaEnvioMs({ handsFree: true, autoSend: false }), 0);
  assert.equal(esperaEnvioMs({ handsFree: false, autoSend: true }), 0);
  assert.equal(esperaEnvioMs({ handsFree: false, autoSend: false }), ESPERA_ENVIO_MS);
  assert.ok(ESPERA_ENVIO_MS <= 1500, "bem menos que os 3 s de antes");
});

test("confirmação: diz se espera voz (microfone aberto) ou toque", () => {
  assert.equal(textoConfirmacao("listening", true).micAberto, true);
  assert.match(textoConfirmacao("listening", true).titulo, /sim ou não/);
  assert.equal(textoConfirmacao("asking", false).micAberto, false);
  assert.match(textoConfirmacao("asking", false).dica, /abro o microfone/);
  assert.match(textoConfirmacao("asking", false, false).titulo, /Toque/);
  assert.equal(textoConfirmacao("working", true).micAberto, false);
});

test("sinal do microfone: baixo, curto; abrir sobe de tom e fechar desce", () => {
  const a = parametrosSinal("abrir"), f = parametrosSinal("fechar");
  assert.ok(a.para > a.de && f.para < f.de);
  for (const p of [a, f]) { assert.ok(p.volume <= 0.06); assert.ok(p.duracao <= 0.12); }
});
