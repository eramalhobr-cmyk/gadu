// Servidor: escreve a nota diária de cada pessoa que acompanha ações (Minha lista) ou fundos. Chamado só pelo agendador
// /api/cron/invest-nota com o cliente da chave secreta; toda leitura e gravação é filtrada pelo user_id da pessoa.
// Custo: reserva no orçamento de IA antes do debate e liquida pelo custo real depois (tipo "summary", tarefa de bastidor).
import type { SessionDb } from "../../core/types.ts";
import { blockedTerm, isSensitive } from "../../privacy.ts";
import { spNow } from "../../briefing.ts";
import { carregarSugestoesAcoes } from "../sugestoes-carga.ts";
import { carregarSugestoesFundos } from "../fundos/carga.ts";
import type { Sugestao } from "../sugestoes.ts";
import { dadosDaNota, debater, notaLigada, type Completar, type Uso } from "./debate.ts";

/** Reserva por nota: 5 chamadas curtas no modelo barato custam bem menos; a sobra volta na liquidação. */
export const RESERVA_NOTA_USD = 0.03;

type Reserva = { ok: true; id: string } | { ok: false };
export type Orcamento = {
  reservar: (userId: string, usd: number) => Promise<Reserva>;
  liquidar: (userId: string, reservaId: string, uso: Uso) => Promise<unknown>;
  liberar: (userId: string, reservaId: string) => Promise<unknown>;
};
export type OpcoesNotas = {
  completar: Completar;
  orcamento: Orcamento;
  agora?: number;
  /** Instante limite (Date.now()) para começar uma pessoa nova. */
  prazo?: number;
  bloqueados?: Set<string>;
  fundos?: boolean;
  brapiToken?: string;
  consultar?: typeof fetch;
  /** Testes: troca a leitura das sugestões da pessoa. */
  sugestoes?: (userId: string) => Promise<Sugestao[]>;
};
export type ResultadoNotas = { dia: string; fimDeSemana?: true; pessoas: number; desligadas: number; escritas: number; semDados: number; semOrcamento: number; falhas: number; custo: number };

const ausente = (e: { code?: string; message?: string } | null) => Boolean(e && (e.code === "PGRST205" || e.code === "42P01" || /invest_notas/.test(e.message ?? "")));

/** Dia útil em Brasília? (sábado e domingo não têm pregão nem cota nova). */
export function diaUtil(agora: number): boolean {
  const d = new Date(agora - 3 * 3_600_000).getUTCDay();
  return d !== 0 && d !== 6;
}

async function idsCom(db: SessionDb, tabela: string): Promise<string[]> {
  const { data, error } = await db.from(tabela).select("user_id").limit(5000);
  if (error) return [];
  return [...new Set(((data ?? []) as { user_id: string }[]).map((r) => r.user_id))];
}

/** Sugestões de hoje da pessoa: só a Minha lista (não os Acompanhados genéricos) e os fundos dela, sem termo bloqueado. */
export async function sugestoesDaPessoa(db: SessionDb, userId: string, o: Pick<OpcoesNotas, "fundos" | "brapiToken" | "consultar">): Promise<Sugestao[]> {
  const { data: perfil } = await db.from("profiles").select("settings").eq("id", userId).maybeSingle();
  const lista = (perfil as { settings?: { blocked?: unknown } } | null)?.settings?.blocked;
  const blocked = Array.isArray(lista) ? lista.filter((t): t is string => typeof t === "string") : [];
  const bloqueado = (t: string) => isSensitive(t) || Boolean(blockedTerm(t, blocked));
  const [acoes, fundos] = await Promise.all([
    carregarSugestoesAcoes(db, userId, { lista: true, brapiToken: o.brapiToken, consultar: o.consultar, bloqueado }).catch(() => null),
    o.fundos ? carregarSugestoesFundos(db, userId, { bloqueado, consultar: o.consultar }).catch(() => null) : null,
  ]);
  return [...(acoes?.base === "lista" ? acoes.itens : []), ...(fundos?.itens ?? [])];
}

export async function gerarNotas(db: SessionDb, o: OpcoesNotas): Promise<ResultadoNotas> {
  const agora = o.agora ?? Date.now();
  const { day } = spNow(agora);
  const r: ResultadoNotas = { dia: day, pessoas: 0, desligadas: 0, escritas: 0, semDados: 0, semOrcamento: 0, falhas: 0, custo: 0 };
  if (!diaUtil(agora)) return { ...r, fimDeSemana: true };
  const { data: feitas, error } = await db.from("invest_notas").select("user_id").eq("dia", day).limit(5000);
  if (ausente(error)) throw new Error("notas indisponíveis");
  if (error) throw new Error("leitura das notas falhou");
  const prontos = new Set(((feitas ?? []) as { user_id: string }[]).map((x) => x.user_id));
  const candidatos = [...new Set([...(await idsCom(db, "invest_lista")), ...(o.fundos ? await idsCom(db, "invest_fundos") : [])])]
    .filter((id) => !prontos.has(id) && !o.bloqueados?.has(id));
  for (const userId of candidatos) {
    if (o.prazo && Date.now() > o.prazo) break;
    r.pessoas++;
    // Desligada em Ajustes: nenhuma leitura de cotação e nenhum custo. Perfil ilegível também não gera nota (sem gasto às cegas).
    const { data: perfil, error: ePerfil } = await db.from("profiles").select("settings").eq("id", userId).maybeSingle();
    if (ePerfil || !notaLigada((perfil as { settings?: unknown } | null)?.settings)) { r.desligadas++; continue; }
    const itens = await (o.sugestoes ? o.sugestoes(userId) : sugestoesDaPessoa(db, userId, o)).catch(() => []);
    // Sem nada atual para comentar: nenhuma reserva e nenhuma chamada à IA (custo zero).
    if (!dadosDaNota(itens, agora)) { r.semDados++; continue; }
    const reserva = await o.orcamento.reservar(userId, RESERVA_NOTA_USD);
    if (!reserva.ok) { r.semOrcamento++; continue; }
    const { nota, uso, motivo } = await debater(itens, agora, o.completar).catch(() => ({ nota: null, uso: { chamadas: 0 } as Uso, motivo: "erro" }));
    if (uso.chamadas > 0) { await o.orcamento.liquidar(userId, reserva.id, uso); r.custo += uso.cost; }
    else await o.orcamento.liberar(userId, reserva.id);
    if (!nota) { if (motivo === "sem_dados") r.semDados++; else r.falhas++; continue; }
    const { error: e } = await db.from("invest_notas").insert({
      user_id: userId, dia: day, texto: nota.texto, analistas: nota.analistas, itens: nota.itens, custo_usd: Math.round(nota.uso.cost * 1e6) / 1e6,
    });
    if (e && e.code !== "23505") r.falhas++;
    else if (!e) r.escritas++;
  }
  r.custo = Math.round(r.custo * 1e6) / 1e6;
  return r;
}

/** Nota mais recente da pessoa (até 3 dias), pelo cliente da SESSÃO e filtrada por user_id. undefined = tabela ausente.
 *  Com a nota desligada em Ajustes, devolve null (nada aparece na tela nem na conversa). */
export async function carregarNota(db: SessionDb, userId: string, agora = Date.now()): Promise<{ dia: string; texto: string; analistas: { id: string; nome: string; texto: string }[]; criada: string } | null | undefined> {
  const { data: perfil } = await db.from("profiles").select("settings").eq("id", userId).maybeSingle();
  if (!notaLigada((perfil as { settings?: unknown } | null)?.settings)) return null;
  const desde = spNow(agora - 3 * 86_400_000).day;
  const { data, error } = await db.from("invest_notas").select("dia, texto, analistas, created_at").eq("user_id", userId).gte("dia", desde).order("dia", { ascending: false }).limit(1);
  if (ausente(error)) return undefined;
  if (error) return null;
  const row = (data ?? [])[0] as { dia: string; texto: string; analistas: unknown; created_at: string } | undefined;
  if (!row) return null;
  const analistas = Array.isArray(row.analistas)
    ? row.analistas.filter((a): a is { id: string; nome: string; texto: string } => Boolean(a) && typeof a.nome === "string" && typeof a.texto === "string").slice(0, 6)
    : [];
  return { dia: row.dia, texto: row.texto, analistas, criada: row.created_at };
}
