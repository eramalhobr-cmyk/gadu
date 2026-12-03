// Agendador dos fundos (servidor, chave de serviço): baixa o informe diário da CVM uma vez por mês de arquivo e grava as cotas
// de todos os fundos acompanhados. Fundo novo recebe 14 meses de histórico aos poucos (alguns meses por execução, do mais novo
// para o mais antigo). Fundo em dia é atualizado a cada 12 h. Só o CNPJ é público; nenhum dado da pessoa sai do servidor.
import { baixarZip, lerInforme, lerZip, urlInforme, type Ponto } from "./cvm.ts";
import { cotasSeguras, juntarCotas } from "./fundos.ts";

type Linha = { id: string; user_id: string; cnpj: string; cotas: unknown; cotas_ate: string | null; historico_desde: string | null; atualizado_em: string | null };
// eslint-disable-next-line @typescript-eslint/no-explicit-any
type AdminDb = { from: (t: string) => any };
export type Mes = string; // "AAAA-MM"

export const JANELA_MESES = 14;
const REFRESCAR_MS = 12 * 3_600_000;

export const mesDe = (d: string): Mes => d.slice(0, 7);
export function somarMes(m: Mes, n: number): Mes {
  const [a, b] = m.split("-").map(Number);
  const t = a * 12 + (b - 1) + n;
  return `${Math.floor(t / 12)}-${String((t % 12) + 1).padStart(2, "0")}`;
}
const mesesEntre = (de: Mes, ate: Mes): Mes[] => { const out: Mes[] = []; for (let m = de; m <= ate; m = somarMes(m, 1)) out.push(m); return out; };

/** O que cada fundo ainda precisa: meses novos (atualizar) e antigos (completar o histórico). Puro. */
export function planejar(f: Pick<Linha, "cotas_ate" | "historico_desde" | "atualizado_em">, mesAtual: Mes, agora: number): { novos: Mes[]; antigos: Mes[] } {
  const inicio = somarMes(mesAtual, -(JANELA_MESES - 1));
  const velho = !f.atualizado_em || agora - Date.parse(f.atualizado_em) >= REFRESCAR_MS;
  const desde = f.historico_desde ? mesDe(f.historico_desde) : null;
  const novos = !desde ? [mesAtual] : velho ? mesesEntre(f.cotas_ate ? (mesDe(f.cotas_ate) < inicio ? inicio : mesDe(f.cotas_ate)) : mesAtual, mesAtual) : [];
  const limite = desde ?? mesAtual;
  const antigos = limite > inicio ? mesesEntre(inicio, somarMes(limite, -1)).reverse() : [];
  return { novos, antigos };
}

export type ResultadoFundos = { fundos: number; meses: Mes[]; gravados: number; falhas: number };

export async function atualizarFundos(db: AdminDb, opts: { consultar?: typeof fetch; agora?: number; maxMeses?: number; bloqueados?: ReadonlySet<string> } = {}): Promise<ResultadoFundos> {
  const agora = opts.agora ?? Date.now();
  const maxMeses = opts.maxMeses ?? 3;
  const mesAtual = mesDe(new Date(agora - 3 * 3_600_000).toISOString()); // horário de Brasília
  const { data, error } = await db.from("invest_fundos").select("id, user_id, cnpj, cotas, cotas_ate, historico_desde, atualizado_em").limit(2000);
  if (error) throw new Error("fundos indisponíveis");
  const linhas = ((data ?? []) as Linha[]).filter((l) => !opts.bloqueados?.has(l.user_id) && /^\d{14}$/.test(l.cnpj));
  const planos = new Map(linhas.map((l) => [l.id, planejar(l, mesAtual, agora)]));
  // Meses a baixar: primeiro os novos (todo mundo em dia), depois os antigos, do mais recente ao mais velho.
  const pedidos = new Set<Mes>();
  for (const p of planos.values()) p.novos.forEach((m) => pedidos.add(m));
  const antigos = new Set<Mes>();
  for (const p of planos.values()) p.antigos.forEach((m) => antigos.add(m));
  const fila = [...[...pedidos].sort().reverse(), ...[...antigos].filter((m) => !pedidos.has(m)).sort().reverse()].slice(0, maxMeses);
  if (!fila.length) return { fundos: linhas.length, meses: [], gravados: 0, falhas: 0 };

  const feitos = new Set<Mes>();
  const pontos = new Map<string, Ponto[]>();
  let falhas = 0;
  for (const mes of fila) {
    const cnpjs = new Set(linhas.filter((l) => { const p = planos.get(l.id)!; return p.novos.includes(mes) || p.antigos.includes(mes); }).map((l) => l.cnpj));
    try {
      const zip = await baixarZip(urlInforme(Number(mes.slice(0, 4)), Number(mes.slice(5))), opts.consultar);
      if (zip) {
        for (const csv of lerZip(zip, (n) => n.endsWith(".csv")).values()) {
          for (const [cnpj, pts] of lerInforme(new TextDecoder("latin1").decode(csv), cnpjs)) pontos.set(cnpj, [...(pontos.get(cnpj) ?? []), ...pts]);
        }
      }
      feitos.add(mes); // arquivo que ainda não existe (início do mês) conta como conferido sem dados
    } catch {
      falhas++;
    }
  }

  let gravados = 0;
  for (const l of linhas) {
    const p = planos.get(l.id)!;
    const tocou = [...p.novos, ...p.antigos].some((m) => feitos.has(m));
    if (!tocou) continue;
    const cotas = juntarCotas(cotasSeguras(l.cotas), pontos.get(l.cnpj) ?? []);
    let desde: Mes | null = l.historico_desde ? mesDe(l.historico_desde) : feitos.has(mesAtual) ? mesAtual : null;
    while (desde && feitos.has(somarMes(desde, -1)) && somarMes(desde, -1) >= somarMes(mesAtual, -(JANELA_MESES - 1))) desde = somarMes(desde, -1);
    const emDia = p.novos.every((m) => feitos.has(m));
    const mudanca: Record<string, unknown> = { cotas, cotas_ate: cotas.at(-1)?.[0] ?? null, historico_desde: desde ? `${desde}-01` : null };
    if (emDia) mudanca.atualizado_em = new Date(agora).toISOString();
    const { error: e } = await db.from("invest_fundos").update(mudanca).eq("id", l.id).eq("user_id", l.user_id);
    if (e) falhas++; else gravados++;
  }
  return { fundos: linhas.length, meses: [...feitos], gravados, falhas };
}
