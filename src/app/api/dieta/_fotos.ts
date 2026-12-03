import type { supabaseServer } from "@/lib/supabase/server";
import type { Foto } from "@/lib/dieta/tipos";

export const BUCKET = "dieta-fotos";

/** Links assinados (1 hora) para as fotos da própria pessoa. Sem o Storage, as fotos voltam sem link. */
export async function assinar(supabase: Awaited<ReturnType<typeof supabaseServer>>, fotos: Foto[]): Promise<Foto[]> {
  if (!fotos.length) return fotos;
  try {
    const { data } = await supabase.storage.from(BUCKET).createSignedUrls(fotos.map((f) => f.caminho), 3600);
    const url = new Map((data ?? []).map((d: { path: string | null; signedUrl: string | null }) => [d.path, d.signedUrl]));
    return fotos.map((f) => ({ ...f, url: url.get(f.caminho) ?? null }));
  } catch {
    return fotos.map((f) => ({ ...f, url: null }));
  }
}

