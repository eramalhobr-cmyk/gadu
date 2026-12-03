import assert from "node:assert/strict";
import { test } from "node:test";
import { crc16, lerNumeroBoleto, lerPix, lerTexto, nomeSugerido, vencimentoDoFator } from "./boleto.ts";

// Exemplos fictícios montados com uma implementação independente (Python) das regras da Febraban e do BR Code.
const HOJE = Date.UTC(2026, 11, 3);
const COD = "34192165600000123451234567890123456789012345";
const LINHA = "34191234546789012345767890123457216560000012345";
const LINHA_BANCO = "34191.23454 67890.123457 67890.123457 2 16560000012345";
const CONV_COD = "83690000000899001232026121500000000000000000";
const CONV_LINHA = "836900000008899001232029612150000000000000000000";
const PIX = "00020126400014br.gov.bcb.pix0118pessoa@exemplo.com520400005303986540550.005802BR5911MARIA SILVA6009SAO PAULO62070503***630459FE";

test("fator de vencimento: ciclo novo desde 22/02/2025 e ciclo antigo", () => {
  assert.equal(vencimentoDoFator(1000, HOJE), "2025-02-22");
  assert.equal(vencimentoDoFator(1656, HOJE), "2026-12-10");
  assert.equal(vencimentoDoFator(9999, Date.UTC(2025, 0, 1)), "2025-02-21");
  assert.equal(vencimentoDoFator(0, HOJE), null);
});

test("boleto: código de barras e linha digitável dão o mesmo valor e vencimento", () => {
  const a = lerNumeroBoleto(COD, HOJE);
  const b = lerNumeroBoleto(LINHA, HOJE);
  assert.deepEqual(a, { tipo: "boleto", codigo: COD, valor: 123.45, vencimento: "2026-12-10", banco: "341" });
  assert.deepEqual(b, a);
});

test("boleto: um dígito trocado é recusado (campo ou DV geral)", () => {
  assert.equal(lerNumeroBoleto(LINHA.replace(/^3419/, "3418"), HOJE), null);
  assert.equal(lerNumeroBoleto(COD.slice(0, 20) + "9" + COD.slice(21), HOJE), null);
  assert.equal(lerNumeroBoleto("123", HOJE), null);
});

test("convênio (conta de consumo): valor efetivo, sem vencimento", () => {
  const a = lerNumeroBoleto(CONV_COD, HOJE);
  assert.deepEqual(a, { tipo: "convenio", codigo: CONV_COD, valor: 89.9, vencimento: null, banco: null });
  assert.deepEqual(lerNumeroBoleto(CONV_LINHA, HOJE), a);
  assert.equal(lerNumeroBoleto(CONV_LINHA.slice(0, 5) + "1" + CONV_LINHA.slice(6), HOJE), null);
  assert.equal(nomeSugerido(a!), "Energia ou gás");
});

test("texto livre: acha a linha com pontos e espaços no meio de uma mensagem", () => {
  const r = lerTexto(`Segue o boleto do condomínio:\n${LINHA_BANCO}\nObrigado!`, HOJE);
  assert.equal(r?.tipo, "boleto");
  assert.equal(r?.valor, 123.45);
  assert.equal(lerTexto("Bom dia, tudo bem? 12 34", HOJE), null);
});

test("Pix copia e cola: CRC conferido, valor e nome", () => {
  assert.equal(crc16("123456789"), "29B1");
  assert.deepEqual(lerPix(PIX), { tipo: "pix", valor: 50, nome: "MARIA SILVA", cidade: "SAO PAULO" });
  assert.deepEqual(lerTexto(`paga esse: ${PIX}`, HOJE), { tipo: "pix", valor: 50, nome: "MARIA SILVA", cidade: "SAO PAULO" });
  assert.equal(lerPix(PIX.replace("50.00", "90.00")), null, "valor alterado quebra o CRC");
  assert.equal(nomeSugerido(lerPix(PIX)!), "Pix MARIA SILVA");
});
