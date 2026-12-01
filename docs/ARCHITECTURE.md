# Arquitetura

Atualizado em 13/11/2026. Estado real da `main` (`c6bbb30`). O que ainda está em PR aparece marcado.

```
Celular / computador (PWA instalável, offline com rascunho)
  │  HTTPS
  ▼
Vercel · projeto gadu-agent · região iad1 · funções sem estado (Next.js 16, App Router)
  ├─ src/proxy.ts ......... sessão, CSP com nonce, bloqueio de rotas
  ├─ /  ................... home pública;  /app ... app (Hoje, Conversa, Projetos, Agentes, Perfil)
  ├─ /api/chat ............ privacidade → limites (fail closed) → cota → contexto → roteador → streaming → grava
  ├─ /api/cron/tick ....... Vercel Cron a cada minuto: lembretes, briefing, revisão da noite, indexação
  ├─ /api/google/* ........ OAuth com PKCE, só leitura (agenda e Gmail); /api/calendar cria eventos com confirmação
  ├─ /api/finance/* ....... Finanças (branch): resumo, itens, gastos, config; sessão obrigatória, cliente da sessão (RLS), `FINANCE_ENABLED=0` desliga
  ├─ /api/search .......... busca por significado (pgvector), com reserva 'embed' no orçamento
  ├─ /api/admin, /api/invite  convites e admin (sem acesso a conteúdo)
  └─ /api/health .......... saúde
  │
  ├──► Supabase · sa-east-1 · Postgres 17 + Auth · RLS em todas as tabelas públicas
  │      schema private (fora da API): quota_policy, user_quota (+ budget_policy, user_budget no PR #6)
  └──► Vercel AI Gateway (token OIDC automático): Claude → Gemini (contingência); embeddings
```

## Fluxo do chat (`src/app/api/chat/route.ts`)
1. Login obrigatório (401 sem sessão) e validação do corpo com zod.
2. Regra de privacidade (`src/lib/privacy.ts`): dado sensível não é enviado nem gravado.
3. Limites, todos **fail closed** (`src/lib/chat-budget-guard.ts`). Se o valor não puder ser lido, a IA não é chamada e nada é gravado.
   - Gasto por motor (`month_spend_by_provider`): motor acima do limite fica de fora desta resposta.
   - Teto mensal por **reserva** só pelo servidor (`server_reserve_ai_budget`), liquidada pelo custo real (`server_settle_ai_budget`) ou liberada (`server_release_ai_budget`), com o id da sessão e o cliente com a chave secreta (`src/lib/ai-budget.ts`). Sem caminho de transição: função ausente ou erro bloqueia.
4. Cota diária (`consume_daily_quota()`), a última verificação: mensagem bloqueada antes não gasta cota. Sem contingência: se a função falhar, o chat bloqueia (a antiga `consume_quota` foi removida).
5. Conversa, memórias aprovadas, busca por significado e Google quando o assunto pede.
6. Roteador de motores (`src/lib/llm/router.ts`) com streaming NDJSON.
7. Gravação do consumo (`usage_events`) só pelo servidor, na liquidação. Se a resposta for cortada depois de sair texto, liquida por estimativa (entrada + caracteres ÷ 4, limitada ao reservado); se nada saiu, libera a reserva. Resumo em segundo plano.

## Banco
Tabelas públicas, todas com `user_id` e RLS:
- `profiles`, `conversations`, `messages`, `memories`;
- `usage_daily`, `usage_events`;
- `google_connections`, `push_subscriptions`, `reminders`, `daily_briefings`, `daily_pushes`;
- `projects`, `agents`, `tasks`;
- `members`, `invites`, `search_index`;
- Finanças (branch `feat/financas-base`, migração `20261122190001`, **ainda não aplicada**): `fin_itens`, `fin_item_meses`, `fin_gastos`, `fin_config`. Modelo normalizado, vínculos por chave composta `(id, user_id)`, só `authenticated`, sem função nem trigger. Detalhe em `docs/FEATURE-FINANCAS.md`.

Migrações versionadas em `supabase/migrations/AAAAMMDDHHMMSS_nome.sql`, nunca editadas depois de aplicadas. O registro no Supabase usa a hora da aplicação, por isso o número não bate com o nome do arquivo. Testes de banco locais: `npm run test:db`, um Postgres temporário com imitação mínima do Supabase, testes SQL e de concorrência; nunca conecta no remoto.

## Decisões técnicas
- **Sem estado no servidor.** Todo estado fica no Postgres; a Vercel escala horizontalmente.
- **Isolamento por pessoa no banco.** RLS com `(select auth.uid()) = user_id`. Funções `security definer` com `search_path = ''` e permissões mínimas (`anon` sem acesso).
- **Limites no servidor, nunca no cliente.** O limite diário fica em `private.quota_policy`; o app não envia limite ao banco. Atomicidade com `INSERT … ON CONFLICT … WHERE` (cota) e advisory locks (orçamento, no PR #6). ADRs: `docs/adr/0001-cota-diaria-atomica.md`; `0002` no PR #6.
- **Fail closed em custo.** Sem conseguir validar limites, não há chamada paga.
- **Migrações em duas etapas** quando trocam algo em uso: cria o novo, publica o app, remove o antigo.
- **Adaptadores de modelo.** `src/lib/llm/*`: um provedor novo é um arquivo novo. Independência de provedor de IA.
- **Streaming de ponta a ponta** e **cache de prompt** (parte estável em cache, memória e data em bloco separado).
- **Voz no aparelho.** Reconhecimento e síntese do navegador, sem custo. A voz paga futura não muda o servidor de conversa.
- **Áudio pago pelo AI Gateway (24/11/2026).** Transcrição e voz natural, quando entrarem, passam pelo Vercel AI Gateway (mesma autenticação e registros do chat), com orçamento e cota no servidor como o chat. Escolha do modelo pelo piloto: [PILOTO_VOZ_GATEWAY.md](PILOTO_VOZ_GATEWAY.md).
- **Transcrição na nuvem (24/11/2026).** Opcional por pessoa (Ajustes), modelo por configuração (`TRANSCRIBE_MODELS`, padrão Microsoft com OpenAI de reserva), áudio em WAV, nunca guardado. Trocar de modelo não afeta memória nem dados. Se a nuvem falhar, o microfone do aparelho volta.
- **Memória com aprovação.** O modelo propõe; só o que a pessoa aprova volta ao contexto.
- **Busca por significado nas conversas (30/11/2026, aprovada pelo Eduardo).** O índice `search_index` (pgvector, `openai/text-embedding-3-small`, 1536 dimensões, HNSW) cobre memórias aprovadas, resumos de conversas, tarefas, projetos e, agora, **mensagens**: da pessoa, a mensagem inteira (a partir de 12 caracteres); do GaDu, só os primeiros 500 caracteres. Dado sensível (`isSensitive`) e termos bloqueados em Ajustes nunca entram nem voltam. A indexação é do agendador (`/api/cron/tick`), em lote: até 20 mensagens por pessoa e 40 por rodada, em ordem, com cursor por pessoa (`private.search_cursor`); o backfill do histórico é esse mesmo lote. Todo embedding entra no orçamento como tipo `embed`: indexação e pesquisa na tela **reservam antes** (sem reserva, não chamam a IA); a pesquisa dentro do chat só registra o consumo, porque a resposta já passou pela reserva do chat. Na conversa, perguntas de lembrança ("o que eu falei sobre…", "quando combinei…", "qual era o nome do…") buscam também nas mensagens e o GaDu cita a origem (data e conversa ou memória), só leitura; sem embeddings, cai na busca por palavras. A busca usa o cliente da sessão e `busca_significado` (`security invoker`, RLS e filtro por `auth.uid()`). Na Memória, o campo "Buscar por assunto" agrupa os resultados por tipo, com link para a conversa ou a memória. Migração `20261130150001_busca_significado.sql`; interruptor `BUSCA_SIGNIFICADO_ENABLED=0` volta ao comportamento anterior. Código: `src/lib/busca-significado.ts` (regras) e `src/lib/busca-significado-servidor.ts`.

## Decisões de produto vigentes (oficiais, 13/11/2026)
1. A grafia do produto é **GaDu**.
2. O logo original aprovado e o avatar holográfico animado são preservados.
3. Experiências desktop e mobile modernas e responsivas: mobile first, com desktop próprio, não apenas ampliado.
4. O assistente universal permite voz e texto em qualquer módulo.
5. A inteligência conecta informações de diferentes funcionalidades, respeitando contexto e permissões. Hoje: só o rótulo de módulo e tela (`src/lib/assistant-context.ts`), escopo sempre pessoal. Etapa futura (Core Contextual, planejada): [CORE_CONTEXTUAL.md](CORE_CONTEXTUAL.md), com tipos em `src/lib/core-context.ts`.
6. O Agent Office suporta múltiplos usuários, organizações e clientes, com isolamento rigoroso.
7. O Agent Office Studio prioriza aplicações web, sites e PWAs, sem desenvolvimento nativo Android/iOS nesta fase.
8. O roadmap distingue claramente funcionalidades atuais e futuras.
9. Modelo de trabalho: GaDu Fast Track (`docs/FAST_TRACK.md`).
10. Módulos e status vêm de uma fonte única (`src/lib/modules.ts`): Disponível, Beta (parcial), Em desenvolvimento, Planejado. Nenhuma tela mostra dado inventado para módulo que não existe.
11. Visão oficial ampliada (14/11/2026): **Metas & Conquistas** e **Casa Inteligente (GaDu Casa)** fazem parte do produto, hoje como planejados. Áreas: Produtividade pessoal, Vida pessoal, Agentes e criação, Plataforma (`AREAS` em `modules.ts`). Especificações: `docs/METAS_CONQUISTAS.md`, `docs/CASA_INTELIGENTE.md`, `docs/INTEGRACOES_SAUDE.md`.
12. Navegação: no celular, barra de baixo para o frequente, tela Módulos para explorar e menu da conta pela esquerda; no computador, menu lateral por área e recolhível. Assistente em três estados com uma única conversa.

## Finanças (branch `feat/financas-base`, não publicada)
- Cálculos em funções puras (`src/lib/finance/*`): resumo do mês (centavos inteiros, sem dupla contagem de cartão e crédito), vínculos, previsão até o próximo recebimento, validação de lançamento.
- Leitura e escrita sempre com o cliente da **sessão** (RLS); `user_id` vem da sessão e o do corpo é descartado. Nenhuma rota de finanças chama IA nem usa a chave secreta.
- Assistente: a fonte `finance` do Core responde perguntas por intenção simples (sem IA extra); lançar gasto é **proposta** que a pessoa confirma, gravada por `POST /api/finance/gastos`. Perguntas e lançamentos passam pelo fluxo normal do chat (limites → reserva → cota → IA → liquidação, fail closed).
- Interruptores de servidor, ligados por padrão: `FINANCE_ENABLED=0` (tela, rotas, fonte do Core e proposta de gasto) e `CORE_MVP=0` (só a fonte do Core).

## Metas (branch `feat/metas-base`, não publicada)
- Tabelas `goals`, `goal_progress`, `goal_milestones`, `goal_tasks` (migração `20261122210001`, não aplicada), mesmo desenho de Finanças: RLS por `user_id`, só `authenticated`, vínculos por chave composta. Valor atual calculado dos registros; sem registro, "sem dados".
- `/api/goals/*` com a sessão (RLS); fonte `goals` do Core e atualização por proposta com confirmação; `GOALS_ENABLED=0` desliga tudo, `CORE_MVP=0` desliga a fonte e as propostas. Detalhe em `docs/METAS_CONQUISTAS.md`.

## Resiliência e contingência
| Falha | O que acontece |
|---|---|
| Motor principal fora | O roteador tenta o próximo: Gateway Claude → Gemini |
| Limites ilegíveis (banco ou rede) | Chat bloqueia com aviso; nada é gravado (fail closed) |
| Cota do dia esgotada | Aviso com o limite real; volta à meia-noite de Brasília |
| Rede cai antes da resposta | O app tenta de novo uma vez; se falhar, a mensagem volta para o rascunho |
| Sem internet | O PWA abre a tela offline; o rascunho fica no aparelho |
| Deploy com problema | Promover o deploy anterior na Vercel (rollback instantâneo) |

## Escala e pontos de atenção
- Pronto para várias pessoas: convites no banco, índices por `user_id`, limites por pessoa (`private.user_quota`; `private.user_budget` no PR #6).
- App em `iad1` e banco em `sa-east-1`: cada consulta cruza o continente. Avaliar mover as funções para `gru1`.
- O próximo gargalo previsível é a cota de IA por conta; resolve-se com tetos por pessoa (PR #6) e um teto global.
