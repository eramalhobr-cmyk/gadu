// Interruptor de emergência dos sinais de Investimentos (servidor). LIGADO por padrão;
// INVESTIMENTOS_SINAIS_ENABLED=0 desliga /api/investimentos/sinais (404) e o bloco de sinais da conversa.
// Mesmo desenho de FINANCE_ENABLED e GOALS_ENABLED.
export function sinaisEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.INVESTIMENTOS_SINAIS_ENABLED ?? "").trim().toLowerCase();
  return !["0", "false", "off", "no", "nao", "não"].includes(v);
}

// Interruptor de "Minha lista" (lista própria de ações por pessoa, tabela invest_lista). LIGADO por padrão;
// INVESTIMENTOS_LISTA_ENABLED=0 desliga /api/investimentos/lista* (404), a aba na tela e as ações da conversa.
export function listaEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.INVESTIMENTOS_LISTA_ENABLED ?? "").trim().toLowerCase();
  return !["0", "false", "off", "no", "nao", "não"].includes(v);
}

// Interruptor de "Meus fundos" (fundos da CVM por pessoa, tabela invest_fundos). LIGADO por padrão;
// INVESTIMENTOS_FUNDOS_ENABLED=0 desliga /api/investimentos/fundos* (404), o agendador dos fundos, a aba e as ações da conversa.
export function fundosEnabled(env: Record<string, string | undefined> = process.env): boolean {
  const v = (env.INVESTIMENTOS_FUNDOS_ENABLED ?? "").trim().toLowerCase();
  return !["0", "false", "off", "no", "nao", "não"].includes(v);
}
