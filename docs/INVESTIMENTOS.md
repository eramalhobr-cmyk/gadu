# Investimentos · acompanhamento e pesquisa

## Primeira entrega

A tela Investimentos mostra LREN3 (Lojas Renner), CEAB3 (C&A) e VIVA3 (Vivara), com cotação, variação no dia e variação de preço em 21, 63 e 252 pregões. Os dados vêm da brapi e incluem horário de referência. Precisa de `BRAPI_TOKEN` no servidor. Se a janela solicitada exceder o plano, o servidor reduz de 2 anos para 1 ano, 3 meses e, por fim, consulta só a cotação. Janelas sem pregões suficientes seguem como “Sem dados”. Ausência de dado aparece na tela. O comando “abre investimentos” abre a tela.

A página identifica se os fechamentos estão ajustados pelo provedor, mostra a maior queda de pico a vale em 63 pregões e indica janelas incompletas. **Comparar com o GaDu** ou o mesmo pedido por voz gera uma leitura sob demanda com o orçamento do chat. A IA só recebe símbolos próprios, data e números validados da brapi. Cotações com mais de sete dias são excluídas da comparação. O chat descarta metadados de ação da pesquisa, mesmo se o modelo os retornar. Nenhum SDK ou código de OpenBB ou Qlib foi incorporado.

## Conectar a brapi em produção

1. Use a chave disponível no [dashboard da brapi](https://brapi.dev/dashboard).
2. Abra o projeto [gadu-agent na Vercel](https://vercel.com/eramalhobr-4914s-projects/gadu-agent/settings/environment-variables), adicione a variável `BRAPI_TOKEN` em **Production** e selecione **Sensitive** se disponível. Mantenha o valor só no painel, sem prefixo `NEXT_PUBLIC_`.
3. Faça redeploy do deployment de produção. A variável só entra em deploys novos. [Guia da Vercel](https://vercel.com/docs/environment-variables/managing-environment-variables)
4. Com login, abra **Hoje** e **Investimentos**. Confira LREN3, CEAB3 e VIVA3, o sinal da variação e o horário de atualização. Cotação indisponível com a fonte configurada indica que o servidor não recebeu uma cotação válida. Consulte no dashboard da brapi a cobertura dos ativos e os limites do plano. [Limites da brapi](https://brapi.dev/pricing)

A tela Hoje mostra a variação diária dos papéis e o horário de cada cotação. A comparação de 21, 63 e 252 pregões fica em Investimentos.

## Próxima fase da pesquisa diária

1. Confirmar universo e fonte. Inicialmente, a lista de acompanhamento fica separada de uma seleção mais ampla de ações líquidas. Cobrir cotações e eventos da B3 e fatos relevantes e demonstrações da CVM ou do RI. Para um IPO, confirmar empresa, ticker e mercado antes de buscar dados. Mostrar histórico insuficiente nas janelas longas quando for o caso.
2. Calcular candidatos fora do modelo. Curto prazo usa volume, volatilidade e movimento relativo ao benchmark. Médio prazo acrescenta revisões e resultados trimestrais. Longo prazo inclui crescimento, geração de caixa, dívida, valuation e risco. Cada tese registra data, fonte, cenário alternativo e o que invalidaria a leitura.
3. Validar o histórico por janelas móveis fora da amostra. Incluir custos, liquidez, deslistagens, eventos corporativos e comparação com índice. Evitar usar informação que não existia na data de análise. Registrar desempenho e perdas máximas, inclusive quando a abordagem não superar a referência.
4. Depois de validar a cobertura e o custo, programar a nota diária por IA a partir dos fatos calculados, com referências e dados faltantes. Apresentar teses de pesquisa e cenários de entrada, com incerteza, sem enviar ordem. Configurar agendamento e teto de uso em uma entrega própria.

## Fase "Sinais" (Claude Code, 27/11/2026)

Pedido do Eduardo: olhar projetos no GitHub que sugerem compra e venda a partir de dados, curvas e algoritmos, e aplicar o método às principais ações de IA e do Brasil. Nenhum código ou SDK desses projetos foi copiado ou instalado; só o método.

**Universo fixo no servidor** (`src/lib/investimentos/universo.ts`):
- Acompanhados: LREN3, CEAB3, VIVA3.
- IA (EUA): NVDA, MSFT, GOOGL, META, AMD, AVGO, TSM, AMZN.
- Brasil: PETR4, VALE3, ITUB4, BBAS3, WEGE3, EMBR3, BPAC11, SBSP3, ITSA4, PRIO3.
- Referências: Ibovespa (`^BVSP`) para a B3 e S&P 500 pelo SPY para os EUA.

**Fontes** (`series.ts`): Yahoo Finance chart API (`query1.finance.yahoo.com/v8/finance/chart/{símbolo}?range=2y&interval=1d`, sem chave; B3 com sufixo `.SA`), com fechamento ajustado quando vier. Se o Yahoo falhar num papel da B3 e houver `BRAPI_TOKEN`, a brapi entra como reserva. Tudo validado com zod (símbolo conferido), prazo de 8 s por chamada, sem redirecionamento, cache de 15 min (`next.revalidate = 900`). O provedor recebe só o símbolo público da lista do servidor; nenhum dado da pessoa sai.

**Motor de sinais** (`sinais.ts`, puro e testado). Inspirado em virattt/ai-hedge-fund e TauricResearch/TradingAgents: analistas votam e um gestor consolida.
- Indicadores: SMA 50/200, EMA 21, RSI 14 (Wilder), MACD 12/26/9, retorno em 3/6/12 meses (63/126/252 pregões), força relativa contra o índice nos mesmos dias, volatilidade anual (desvio dos retornos log × raiz de 252) e queda máxima em 1 ano.
- Analistas (nota de -1 a +1): **Tendência** (preço × SMA200, SMA50 × SMA200, inclinação da SMA200 em 20 pregões); **Momento** (tanh dos retornos de 3/6/12 meses, MACD × linha de sinal, RSI acima de 75 ou abaixo de 25); **Força relativa** (excesso de retorno de 3 e 6 meses contra o índice); **Risco** (faixas de volatilidade e distância da máxima de 1 ano).
- Consolidado: média ponderada (Tendência 35%, Momento 25%, Força 25%, Risco 15%). Nota ≥ 0,25 = Compra; ≤ -0,25 = Venda; entre as duas = Manter. Confiança combina a força da nota e a concordância dos analistas, com teto de 85%. Até 3 motivos curtos em pt-BR, dos analistas de maior peso na nota.
- A avaliação só olha os últimos 300 pregões, igual ao vivo e no teste.
- **Sem dados fundamentais**: não há fonte grátis confiável de balanços. Não existe nota de valuation e a tela diz isso.

**Backtest walk-forward** (`backtest.ts`). Método inspirado em microsoft/qlib e AI4Finance/FinRL. A decisão de cada dia usa só os pregões até aquele dia e vale para o dia seguinte; Compra entra, Venda sai, Manter mantém. Custo de 0,1% por troca (e na entrada de comprar e segurar). Começa depois de 1 ano de aquecimento (cerca de 1 ano testado com 2 anos de dados). Mostra retorno da regra, de comprar e segurar e do índice, queda máxima, % de acerto por operação, nº de trocas e **avisa quando a regra perde de comprar e segurar**. Um teste prova que mudar os preços depois do dia k não muda nenhuma decisão até k.

**API**: `GET /api/investimentos/sinais?grupo=acompanhados|ia|brasil` ou `?ticker=NVDA` (só papéis do universo). Sessão e acesso (401), zod (400), interruptor `INVESTIMENTOS_SINAIS_ENABLED` ligado por padrão (`=0` → 404 e tira o bloco da conversa). A rota `/api/investimentos` (brapi) continua igual.

**Tela**: abas Acompanhados, IA (EUA) e Brasil; cartão por ação com preço, sinal (cor, símbolo e texto), confiança, motivos, mini gráfico SVG (preço do último ano e SMA200 tracejada) e o resultado do teste. Aviso fixo: “Estudo automático com dados públicos. Não é recomendação de investimento.” A variação por pregões da brapi e “Comparar com o GaDu” ficam em Acompanhados.

**Conversa e voz** (`chat-sinais.ts`): “como está a Nvidia?”, “o que comprar de IA?”, “sinal da Petrobras” levam ao GaDu um bloco só com os números calculados (sinal, confiança, notas, retornos, RSI, volatilidade, queda, backtest). Sem preço-alvo, sem ordens, sem valuation. Nomes ambíguos (Meta, Vale, Itaú, Amazon, Google, Sabesp…) só contam com uma palavra de mercado (ação, papel, sinal, bolsa, cotação), para não confundir a tela Metas, “vale a pena” ou compras numa loja. Respeita a permissão `financas` do agente. Dados com mais de 7 dias são descartados.

**Limites conhecidos**
- Sinais técnicos de preço, sem balanços, notícias, liquidez ou eventos corporativos além do ajuste do provedor.
- O teste cobre só cerca de 1 ano e um conjunto pequeno de papéis escolhidos hoje (viés de sobrevivência). Resultado passado não garante resultado futuro.
- O Yahoo não tem contrato nem SLA e pode limitar pedidos de servidores em nuvem; na B3 a brapi cobre a falha se houver token. Nos EUA, o papel aparece como “sem dados agora”.
- Cada aba faz até 11 chamadas ao provedor (com cache de 15 min).

## Fase "Minha lista" (Claude Code, 30/11/2026)

Aprovado pelo Eduardo em 30/11/2026: cada pessoa monta a própria lista de ações, pela tela e pela conversa.

**Banco** (`supabase/migrations/20261130130001_invest_lista.sql`, aditiva, **aplicar só com aprovação**): tabela `invest_lista` (id, `user_id` default `auth.uid()` com cascata, `ticker` com check de formato, `mercado` GERADO pelo formato do código, `nome` de 1 a 80 caracteres, `created_at`, único por pessoa e código). RLS com `(select auth.uid())`, grants `select, insert, delete` para `authenticated` (sem UPDATE: trocar = tirar e incluir), nada para `anon`, S-05 com `invest_lista_ativo_insert/_update`. Teste em `supabase/tests/92_invest_lista.test.sql`; contagens ajustadas em `30_isolamento` e `85_s05` (57 restritivas de acesso, 59 no total). Rollback: `drop table public.invest_lista;` ou `INVESTIMENTOS_LISTA_ENABLED=0`.

**Formato do código**: B3 = 4 letras e 1 ou 2 números (PETR4, BPAC11, NVDC34); EUA = 1 a 5 letras, com classe opcional (NVDA, BRK-B). Índices (`^BVSP`) e cripto ficam de fora. Limite de **30 papéis** por pessoa, na rota (as leituras também param em 30).

**Semente**: a lista começa vazia para todo mundo. Os três Acompanhados (LREN3, CEAB3, VIVA3) não são copiados no banco (não impõe a escolha de uma pessoa às outras nem mexe em dados de produção); a lista vazia oferece o botão “Começar com LREN3, CEAB3, VIVA3”, um toque. A aba Acompanhados continua igual.

**Rotas** (sessão + acesso 401, zod 400, interruptor `INVESTIMENTOS_LISTA_ENABLED` ligado por padrão, `=0` → 404):
- `GET /api/investimentos/lista`: só os itens da sessão. Sem a tabela: 503 `{"error":"indisponivel"}` e a tela esconde a aba.
- `POST /api/investimentos/lista` `{ticker}`: formato, repetido (409), limite (409) e confirmação no provedor (422 se não achar) antes de gravar. O nome vem do provedor, limpo (só letras, números e pontuação simples).
- `DELETE /api/investimentos/lista/{id}`: só o item da sessão (404 para o de outra pessoa).
- `GET /api/investimentos/lista/buscar?q=`: universo fixo (sem rede) → código confirmado → busca por nome do Yahoo (`v1/finance/search`), só ações e ETFs da B3 (`.SA`) e das bolsas dos EUA (sem balcão).
- `GET /api/investimentos/sinais?grupo=lista` e `?ticker=` de papel que está na lista da pessoa: o mesmo motor de sinais e backtest.

**Provedor** (`lista-provedor.ts`): gráfico do Yahoo com `range=5d` para conferir símbolo, tipo (EQUITY/ETF) e moeda; na B3, brapi como reserva com `BRAPI_TOKEN`. Prazo de 8 s, sem redirecionamento, cache de 15 min. Sai só o código público; na busca por nome, sai só o texto digitado na busca.

**Tela**: aba “Minha lista” — primeira e aberta quando tem papéis; vazia, fica no fim. Busca por código ou nome, Incluir por toque, Tirar com Desfazer, contador “N de 30”, e os cartões de sinal dos papéis da lista. Alvos de 44 px.

**Conversa e voz** (§8.1 do AGENTS): ações `invest_lista_adicionar` e `invest_lista_remover` (`{"busca": "código ou nome"}`), com cartão, confirmação falada e Desfazer. Exemplos: “acompanha a Nvidia”, “adiciona PETR4 na minha lista”, “tira a Renner da lista”. “O que tem na minha lista?” leva ao contexto o bloco “Minha lista de ações” (sem ação). “Como está minha lista?” leva os papéis da lista (até 10) ao bloco de sinais. Pedido de mudar a lista não leva o bloco de sinais (que proíbe propor ações). A resolução acha só itens da sessão, respeita termos bloqueados (papel com termo bloqueado não vai ao modelo nem vira cartão), a permissão `financas` do agente e o interruptor (desligado: a tabela nem é lida). Não confunde com a Lista de compras.

**Arquivos**: `src/lib/investimentos/lista*.ts`, `src/app/api/investimentos/lista/*`, `src/components/InvestListaPainel.tsx`. Ligações mínimas em `acoes.ts`, `acoes-resolver.ts`, `chat-actions.ts`, `ActionCard.tsx`, `agentes/ferramentas.ts`, `api/chat/route.ts`, `api/investimentos/sinais/route.ts` e `InvestimentosPage.tsx`.

**Testes**: `src/lib/investimentos/lista.test.ts` (unitário), `test/invest-lista.integration.test.ts` (rotas e `/api/chat`), e2e em `e2e/auth.e2e.cjs` (“Investimentos: Minha lista…”) e `supabase/tests/92_invest_lista.test.sql`.

## Fase "Sugestões de hoje" (Claude Code, 03/12/2026)

Pedido do Eduardo: sugestão diária de comprar, vender ou manter. Só sugestão: ele aplica no Itaú; o GaDu não envia ordem, não compra, não vende e não move dinheiro.

**O que faz** (`sugestoes.ts`, puro e testado; `sugestoes-carga.ts`, servidor):
- Para cada papel da Minha lista (com a lista vazia ou indisponível, os Acompanhados), o motor de sinais dá Comprar, Manter ou Vender, com até 3 motivos e a confiança.
- **O que mudou desde ontem:** o mesmo motor roda sem o último pregão (`sinalOntem` em `analise.ts`). Nada é gravado; o cálculo é refeito a cada pedido, com o cache de 15 min do provedor.
- Ordem: primeiro o que mudou, depois vender, comprar, manter e sem sugestão; dentro de cada grupo, maior confiança.
- Dado com mais de 7 dias (ação) ou 10 dias (fundo) não vira sugestão e aparece como "sem dados atuais".

**Rota**: `GET /api/investimentos/sugestoes` (interruptor `INVESTIMENTOS_SINAIS_ENABLED`, 404; sessão, 401; parâmetros, 400). Só lê a lista da própria sessão. Só o código público sai para o provedor.

**Tela**: painel "Sugestões de hoje" no topo de Investimentos (selo com cor, símbolo e texto; a frase do que mudou; motivo; fonte e data) e cartão "Investimentos hoje" no Hoje (só quando a pessoa tem papéis na lista). Aviso fixo: "Você decide e aplica no seu banco: o GaDu não compra, não vende e não move dinheiro."

**Conversa e voz**: "quais as sugestões de hoje para minhas ações?", "o que faço com meus investimentos?", "devo vender alguma ação?". Precisa de uma palavra de investimento (ação, carteira, fundo, bolsa, minha lista) para não confundir com "sugestão de presente" ou a Lista de compras. O bloco leva só os números calculados, sem papel com termo bloqueado, e substitui o bloco de sinais. Respeita a permissão `financas` do agente.

**Custo**: nenhum novo. A nota diária escrita pela IA (debate de analistas no método do TradingAgents) fica para depois do ok de custo do Eduardo.

## Fase "Meus fundos" (Claude Code, 03/12/2026 · publicado #160)

Fundos de investimento, inclusive os do Itaú, com sugestão diária de aplicar mais, manter ou resgatar. Só sugestão, como nas ações.

**Dados**: arquivos abertos da CVM, sem chave e sem custo. O cadastro (`registro_fundo_classe.zip`) dá nome, classe e situação; só entram classes FIF "Em Funcionamento Normal". O informe diário (`inf_diario_fi_AAAAMM.zip`) dá cota, patrimônio, captação, resgate e cotistas. Referência: CDI do Banco Central (SGS 12) e, para fundos de ações, o Ibovespa. O leitor dos ZIPs é próprio (`fundos/cvm.ts`): só o host da CVM, sem redirecionamento, teto de 40 MB por arquivo e 45 s. Nada da pessoa vai à CVM: o GaDu baixa o arquivo do mês inteiro e filtra aqui.

**Banco**: tabela `invest_fundos` (migração `20261203120001_invest_fundos.sql`), um fundo por CNPJ por pessoa, até 20. RLS com `(select auth.uid())`. A pessoa só insere CNPJ, nome e classe, e o servidor confere tudo no cadastro da CVM (nome e classe vêm de lá, nunca do pedido). Sem UPDATE para a pessoa: as cotas só são gravadas pelo agendador.

**Agendador**: `/api/cron/fundos` a cada 10 minutos, com `CRON_SECRET`. Em cada rodada baixa até 3 meses (cada mês uma vez para todos), do mais novo ao mais antigo, até completar 14 meses de histórico; depois só o mês corrente. Pula pessoas bloqueadas.

**Análise** (`fundos/analise.ts`), quatro analistas que votam: Desempenho contra a referência em 3, 6 e 12 meses (40%), Consistência, meses acima da referência (25%), Risco, maior queda contra o limite da classe (20%), e Fluxo, captação líquida e cotistas (15%). Acima de 0,25 sugere aplicar mais; abaixo de -0,25, resgatar. Com menos de 63 cotas, "sem dados". Cota com mais de 10 dias também vira "sem dados".

**Tela e voz**: aba "Meus fundos" em Investimentos (buscar por nome ou CNPJ, Acompanhar, Tirar com Desfazer, mini gráfico da cota), fundos nas Sugestões de hoje e no cartão do Hoje. Voz: "acompanha o fundo Itaú Privilège DI", "tira o fundo Verde", com cartão de confirmação (`invest_fundo_adicionar`, `invest_fundo_remover`). Fundo com termo bloqueado não aparece nem na busca.

**Limites**: a análise é da classe do fundo (não da subclasse); não considera taxa de administração, imposto nem come-cotas; a cota da CVM chega com um ou dois dias de atraso. Interruptor `INVESTIMENTOS_FUNDOS_ENABLED=0`. Sem a migração, as rotas respondem "indisponível" e a aba some.

## Fase "Nota do dia" (Claude Code, 03/12/2026 · publicado #161)

Aprovada pelo Eduardo com custo (versão com debate). Método inspirado no TradingAgents (analistas que debatem e um gestor que decide), sem código copiado.

**Como funciona**: o agendador `/api/cron/invest-nota` roda nos dias úteis entre 6h e 8h50 (Brasília), a cada 15 minutos, e escreve uma nota por pessoa por dia. Entra só quem tem ações na Minha lista ou fundos (não os Acompanhados genéricos), sem termo bloqueado. Os números são as Sugestões de hoje (até 25 itens com dados recentes). Quatro analistas em paralelo, cada um com até 70 palavras: Técnico (tendência e momento), Risco (quedas e concentração), Renda fixa e fundos (contra CDI e Ibovespa) e Cético (por que os sinais podem errar). O gestor junta tudo em até 110 palavras. Com menos de 2 analistas, ou sem nada atual para comentar, não há nota.

**Segurança**: os prompts proíbem inventar preço, notícia ou previsão e mandar comprar ou vender "agora"; nomes e motivos entram limpos (sem quebras, colchetes ou crases) e marcados como dados, não instruções. A nota é só texto: não cria ação no app. A tabela `invest_notas` é só leitura para a pessoa (RLS); quem escreve é o agendador.

**Custo**: cada nota reserva US$ 0,03 no orçamento de IA e liquida pelo custo real (5 chamadas curtas no modelo barato, tipo `summary`). Sem orçamento, não há nota. Liga/desliga por pessoa em Ajustes › Notificações e briefing › "Nota diária de investimentos (IA)" (ligada por padrão; desligada, o agendador nem lê cotações e não gasta). Para todos: `INVESTIMENTOS_NOTA_ENABLED=0`.

**Onde aparece**: topo das Sugestões de hoje em Investimentos ("Nota do dia" e "Como cada analista viu") e no "Começar o dia" da conversa, em uma frase.

## Referências avaliadas

- [Microsoft Qlib](https://github.com/microsoft/qlib), cerca de 50,5 mil estrelas na consulta de 25/11/2026. Plataforma MIT para experimentos e backtest quantitativo. Candidata a um processo de pesquisa separado depois da obtenção de séries ajustadas da B3.
- [OpenBB](https://github.com/OpenBB-finance/OpenBB), cerca de 75,7 mil estrelas na consulta. Camada de integração de fontes com extensões. Conferir licença, cobertura e termos de cada fornecedor antes de aproveitar componentes ou distribuir dados.
- [virattt/ai-hedge-fund](https://github.com/virattt/ai-hedge-fund) e [TauricResearch/TradingAgents](https://github.com/TauricResearch/TradingAgents): analistas que votam e um gestor que consolida (método usado nos sinais). [AI4Finance/FinRL](https://github.com/AI4Finance-Foundation/FinRL): validação fora da amostra e custos. Todos se declaram ferramentas de pesquisa, sem garantia de lucro.
- [brapi](https://brapi.dev/docs/acoes) e [B3](https://sistemaswebb3-listados.b3.com.br/), fontes para cotações e identificação dos ativos. Popularidade no GitHub não mede cobertura brasileira ou qualidade de um sinal.
