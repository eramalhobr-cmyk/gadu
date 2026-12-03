// Dicas curtas, escritas pelo GaDu (texto próprio), mostradas na hora certa. Educação geral: nunca orientam dose.
import type { Resumo } from "./tipos.ts";
import { diaSP, metaProteina, minutosSP, proximaDose, totaisDoDia } from "./calculos.ts";

export type Dica = { id: string; texto: string };

export const DICAS_GERAIS: Dica[] = [
  { id: "proteina_primeiro", texto: "Comece o prato pela proteína. Ela ajuda a manter os músculos enquanto o peso cai." },
  { id: "porcao_pequena", texto: "Com menos fome, porções menores e mais vezes ao dia costumam cair melhor." },
  { id: "devagar", texto: "Coma devagar e pare ao sentir que está satisfeito. Comer rápido piora o enjoo." },
  { id: "gordura", texto: "Frituras e comidas muito gordurosas tendem a piorar enjoo e azia." },
  { id: "fibra", texto: "Fibra de verduras, legumes, frutas e grãos ajuda o intestino. Aumente aos poucos, com água." },
  { id: "forca", texto: "Exercício de força duas ou três vezes por semana ajuda a preservar a massa muscular." },
  { id: "rodizio", texto: "Trocar o local da aplicação a cada dose evita irritação na pele." },
  { id: "pesar", texto: "Pese-se no mesmo horário, de preferência de manhã, para comparar melhor." },
  { id: "consulta", texto: "Leve o relatório da Dieta para a consulta. Ele ajuda o médico a ver a sua evolução." },
];

/** A dica mais útil agora (pelo que a pessoa registrou hoje); senão, uma das gerais, trocando a cada dia. */
export function dicaDoMomento(r: Resumo, agora: number): Dica {
  const hoje = diaSP(agora);
  const t = totaisDoDia(r.refeicoes, r.agua, hoje);
  const min = minutosSP(agora);
  const prox = proximaDose(r.perfil, r.doses, agora);
  const mp = metaProteina(r.perfil, r.medidas);
  if (prox?.hoje && !prox.jaTomouHoje) return { id: "dia_dose", texto: "Hoje é dia de dose. Beba bastante água e prefira refeições leves." };
  if (mp && min >= 15 * 60 && t.proteina < mp * 0.5) return { id: "proteina_baixa", texto: `Faltam ${Math.round(mp - t.proteina)} g de proteína hoje. Ovos, frango, peixe, iogurte e queijo ajudam.` };
  if (r.perfil && min >= 14 * 60 && t.agua < r.perfil.agua_ml_meta * 0.4) return { id: "agua_baixa", texto: "A água está baixa hoje. Deixe uma garrafa por perto e beba aos goles." };
  const n = Math.floor(Date.parse(`${hoje}T12:00:00Z`) / 86_400_000);
  return DICAS_GERAIS[n % DICAS_GERAIS.length];
}
