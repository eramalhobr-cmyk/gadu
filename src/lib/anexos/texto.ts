// Anexos: tipo do arquivo, texto de arquivos simples e a limpeza do que pode ir para a IA da conversa.
// Puro (sem rede e sem banco).
import { isSensitive } from "../privacy.ts";

export const ANEXO_MAX_BYTES = 4_000_000; // abaixo do limite de 4,5 MB do corpo da requisição na Vercel
export const TEXTO_MAX = 12_000; // o que vai para a conversa (perto de 3 mil tokens)

export type TipoAnexo = "texto" | "pdf" | "imagem";

const EXT_TEXTO = /\.(txt|csv|ofx|qif|md|json|tsv|log)$/i;

/** Tipo pelo conteúdo (assinatura do arquivo), com o nome só para texto. Outro tipo → null. */
export function tipoDoArquivo(b: Uint8Array, nome: string): TipoAnexo | null {
  if (b.length >= 5 && b[0] === 0x25 && b[1] === 0x50 && b[2] === 0x44 && b[3] === 0x46) return "pdf"; // %PDF
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "imagem"; // JPEG
  if (b.length >= 8 && b[0] === 0x89 && b[1] === 0x50 && b[2] === 0x4e && b[3] === 0x47) return "imagem"; // PNG
  if (b.length >= 12 && b[0] === 0x52 && b[1] === 0x49 && b[2] === 0x46 && b[3] === 0x46 && b[8] === 0x57 && b[9] === 0x45) return "imagem"; // WEBP
  if (EXT_TEXTO.test(nome) && !b.subarray(0, 4096).includes(0)) return "texto";
  return null;
}

/** Tipo de mídia da imagem para o modelo. */
export function midiaDaImagem(b: Uint8Array): "image/jpeg" | "image/png" | "image/webp" {
  if (b[0] === 0x89) return "image/png";
  if (b[0] === 0x52) return "image/webp";
  return "image/jpeg";
}

/** UTF-8; se vier cheio de caracteres inválidos, é Latin-1 (comum em CSV e OFX de banco). */
export function decodificar(b: Uint8Array): string {
  const u = new TextDecoder("utf-8").decode(b);
  const ruins = (u.match(/�/g) ?? []).length;
  const t = ruins > 2 ? new TextDecoder("latin1").decode(b) : u;
  return t.replace(/^﻿/, "").replace(/\0/g, "");
}

/**
 * O que vai para a conversa: tira linha a linha o que a regra de privacidade barra (agência e conta, CPF, cartão, chave Pix…)
 * e corta no tamanho. A conversa confere de novo com isSensitive antes de enviar.
 */
export function limparParaIA(texto: string, max = TEXTO_MAX): { texto: string; omitidas: number } {
  let omitidas = 0;
  const out: string[] = [];
  for (const l of texto.split(/\r?\n/)) {
    if (isSensitive(l)) { omitidas++; continue; }
    out.push(l.replace(/[ \t]+/g, " ").trimEnd());
  }
  let t = out.join("\n").replace(/\n{3,}/g, "\n\n").trim();
  if (t.length > max) t = `${t.slice(0, max)}\n[…arquivo cortado]`;
  // Uma frase pode juntar dados de duas linhas: se ainda bater, manda só o aviso.
  if (isSensitive(t)) return { texto: "", omitidas: omitidas + 1 };
  return { texto: t, omitidas };
}

/** Nome do arquivo seguro para mostrar e para o prompt. */
export const nomeSeguro = (nome: string) => nome.replace(/[\0-\x1f<>]/g, "").trim().slice(0, 100) || "arquivo";
