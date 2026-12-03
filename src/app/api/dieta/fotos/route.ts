import { numeros } from "@/lib/dieta/db";
import { FotoMeta } from "@/lib/dieta/esquemas";
import { COLS, TABELA, type Foto } from "@/lib/dieta/tipos";
import { assinar, BUCKET } from "../_fotos";
import { dietaGuard, falha, resposta } from "../_guard";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const MAX = 3 * 1024 * 1024;
const ehJpeg = (b: Uint8Array) => b.length > 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff;

// Foto de antes e depois: o app reduz e manda um JPEG; o arquivo vai para a pasta da própria pessoa no bucket privado.
export async function POST(request: Request) {
  const g = await dietaGuard();
  if ("res" in g) return g.res;
  if (Number(request.headers.get("content-length") ?? "0") > MAX + 20_000) return resposta({ error: "grande", message: "Foto grande demais." }, 413);
  const form = await request.formData().catch(() => null);
  const arquivo = form?.get("foto");
  const meta = FotoMeta.safeParse({ tirada_em: form?.get("tirada_em") || undefined, angulo: form?.get("angulo") || undefined });
  if (!(arquivo instanceof Blob) || !meta.success) return resposta({ error: "invalid", message: "Foto inválida." }, 400);
  if (arquivo.size > MAX) return resposta({ error: "grande", message: "Foto grande demais." }, 413);
  const bytes = new Uint8Array(await arquivo.arrayBuffer());
  if (!ehJpeg(bytes)) return resposta({ error: "invalid", message: "Use uma foto JPEG." }, 400);
  const db = g.a.supabase;
  const uid = g.a.user.id;
  const perfil = await db.from("dieta_perfil").select("user_id").eq("user_id", uid).maybeSingle();
  if (perfil.error) return falha(perfil.error);
  if (!perfil.data) return resposta({ error: "sem_perfil", message: "Ligue a Dieta primeiro." }, 409);
  const caminho = `${uid}/${crypto.randomUUID()}.jpg`;
  const up = await db.storage.from(BUCKET).upload(caminho, bytes, { contentType: "image/jpeg", upsert: false }).catch(() => ({ error: { message: "storage" } }));
  if (up.error) return resposta({ error: "falha", message: "Não consegui guardar a foto. Tente de novo." }, 503);
  const { data, error } = await db.from(TABELA.fotos).insert({ ...meta.data, caminho, user_id: uid }).select(COLS.fotos).single();
  if (error || !data) {
    await db.storage.from(BUCKET).remove([caminho]).catch(() => null);
    return falha(error);
  }
  const [foto] = await assinar(db, [numeros(data as unknown as Foto)]);
  return resposta({ item: foto }, 201);
}
