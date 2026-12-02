import { NextResponse } from "next/server";
import { z } from "zod";
import { embed, embeddingsAvailable, toVector } from "@/lib/embeddings";
import { allowPaidSearch } from "@/lib/rate-limit";
import { buscaSignificadoEnabled, origem } from "@/lib/busca-significado";
import { pesquisar } from "@/lib/busca-significado-servidor";
import { signedIn } from "../google/_auth";

export const dynamic = "force-dynamic";

const Query = z.object({ q: z.string().trim().min(2).max(300) });
const NO_STORE = { "cache-control": "no-store" };

// Busca por significado: memórias, conversas (mensagens e resumos), tarefas e projetos da própria pessoa
// (cliente da sessão: RLS + filtro por auth.uid() na função). Sem resultado semântico, a tela segue com a busca por texto.
export async function GET(request: Request) {
  const a = await signedIn();
  if (!a) return NextResponse.json({ error: "unauthorized" }, { status: 401 });
  const p = Query.safeParse(Object.fromEntries(new URL(request.url).searchParams));
  if (!p.success) return NextResponse.json({ error: "invalid" }, { status: 400 });
  if (!embeddingsAvailable()) return NextResponse.json({ results: [], semantic: false });
  // Chamada paga: limite por pessoa, fail closed (a tela continua com a busca por texto).
  if (!(await allowPaidSearch(a.user.id))) return NextResponse.json({ results: [], semantic: false, limited: true }, { headers: NO_STORE });
  try {
    if (buscaSignificadoEnabled()) {
      // Termos bloqueados em Ajustes: o que tiver um deles não volta, mesmo que tenha sido indexado antes do bloqueio.
      const prof = await a.supabase.from("profiles").select("settings").eq("id", a.user.id).maybeSingle();
      const blocked: string[] = Array.isArray(prof.data?.settings?.blocked) ? prof.data.settings.blocked : [];
      // Reserva 'embed' no orçamento antes de chamar a IA; sem reserva (teto, falha ou migração ausente), só texto.
      const hits = await pesquisar(a.supabase, a.user.id, p.data.q, blocked);
      if (!hits) return NextResponse.json({ results: [], semantic: false }, { headers: NO_STORE });
      const results = hits.map((h) => ({ ...h, origin: origem(h) }));
      return NextResponse.json({ results, semantic: true }, { headers: NO_STORE });
    }
    // Interruptor desligado: comportamento anterior.
    const [v] = await embed([p.data.q]);
    const { data, error } = await a.supabase.rpc("search_similar", { query_embedding: toVector(v), match_count: 12 });
    if (error) throw error;
    const results = ((data ?? []) as { kind: string; ref_id: number; content: string; similarity: number }[]).filter((r) => r.similarity > 0.25);
    return NextResponse.json({ results, semantic: true }, { headers: NO_STORE });
  } catch (e) {
    console.error("busca falhou", e instanceof Error ? e.message.slice(0, 120) : "erro");
    return NextResponse.json({ results: [], semantic: false });
  }
}
