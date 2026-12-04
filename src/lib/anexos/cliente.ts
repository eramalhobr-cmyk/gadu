// Navegador: envia o arquivo para /api/anexos/ler. Foto é reduzida antes (menos dados e sem metadados, como a localização).
import { reduzirFoto } from "../dieta/imagem.ts";
import type { ExtratoProposto } from "./montar.ts";

export type AnexoLido = {
  nome: string;
  tipo: "texto" | "pdf" | "imagem";
  via: "local" | "ia";
  resumo: string | null;
  texto: string;
  omitidas: number;
  extrato: ExtratoProposto | null;
};

export const ACEITA_ANEXO = "image/*,application/pdf,.pdf,.csv,.ofx,.txt,.md,text/plain,text/csv";
const MAX = 4_000_000;

export async function lerAnexo(f: File, pergunta?: string): Promise<{ ok: true; anexo: AnexoLido } | { ok: false; message: string }> {
  let envio: Blob = f;
  let nome = f.name || "arquivo";
  if (f.type.startsWith("image/") && f.type !== "image/gif") {
    try {
      envio = await reduzirFoto(f, 1600, 0.85);
      nome = nome.replace(/\.(heic|heif|png|webp|jpe?g)$/i, "") + ".jpg";
    } catch {
      return { ok: false, message: "Não consegui abrir essa foto. Tente uma captura de tela ou outro formato." };
    }
  }
  if (envio.size > MAX) return { ok: false, message: "Arquivo grande demais. O limite é 4 MB." };
  const fd = new FormData();
  fd.append("arquivo", envio, nome);
  if (pergunta?.trim()) fd.append("pergunta", pergunta.trim().slice(0, 300));
  try {
    const r = await fetch("/api/anexos/ler", { method: "POST", body: fd });
    if (r.status === 401) return { ok: false, message: "Sua sessão expirou. Entre de novo." };
    const j = (await r.json().catch(() => ({}))) as Partial<AnexoLido> & { message?: string };
    if (!r.ok) return { ok: false, message: j.message ?? "Não consegui ler o arquivo agora. Tente de novo." };
    return { ok: true, anexo: j as AnexoLido };
  } catch {
    return { ok: false, message: "Sem conexão. Tente de novo." };
  }
}

/** Uma linha para o chip: "extrato.pdf · 12 lançamentos". */
export function rotuloAnexo(a: AnexoLido): string {
  if (a.extrato) return `${a.extrato.saidas} ${a.extrato.saidas === 1 ? "gasto" : "gastos"} no extrato`;
  if (a.via === "ia") return "lido com IA";
  return a.tipo === "pdf" ? "PDF lido" : a.tipo === "imagem" ? "foto" : "texto lido";
}
