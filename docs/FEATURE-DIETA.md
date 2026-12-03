# Dieta · acompanhamento para quem usa remédio GLP-1

Estado em 03/12/2026: **publicada** (Claude Code, PR #157, merge `7c3172e`; migração aplicada e conferida em produção). Interruptores: `DIETA_ENABLED` (ligada por padrão) e `DIETA_FOTO_IA_ENABLED` (estimativa pela foto do prato, ligada por padrão; usa o orçamento de IA).

**Nome:** o Eduardo ainda não escolheu entre "Dieta" e "Corpo". Usamos "Dieta". Para trocar: `src/lib/modules.ts` (nome do módulo e `DESTINO_NOME` em `src/lib/acoes.ts`), títulos em `DietaPage.tsx` e `DietaHojeCard.tsx`, e os textos de ajuda. O id interno (`dieta`) e as tabelas (`dieta_*`) podem ficar.

## Origem e limites
Inspirada no que é público sobre apps de acompanhamento de tirzepatida/semaglutida (descrições de loja e listas de recursos). **Nenhum código, API privada, texto ou marca de outro app foi usado.** Nada foi descompilado ou extraído. Todo o código e os textos são nossos.

O GaDu **não orienta dose**. Só registra, lembra e estima. O prompt proíbe sugerir mudar, pular ou dobrar dose. Sintoma forte gera aviso para procurar o médico.

## O que faz
| Recurso | Tela | Pela conversa |
|---|---|---|
| Ligar a Dieta (remédio, dose, dia, lembrete, altura, peso inicial e alvo) | Começo e aba Tratamento | `dieta_perfil` (com `remedio` na primeira vez) |
| Dose: registro, rodízio de 6 locais com sugestão, próxima dose, atrasada | Aba Remédio | `dieta_dose` (dose e local opcionais: vêm do perfil e do rodízio) |
| Curva estimada do remédio no corpo (meia-vida pública: tirzepatida 5 d, semaglutida 7 d, liraglutida 0,54 d) | Aba Remédio | no bloco da conversa, como estimativa |
| Estoque: compras, doses restantes, quando acaba, custo por mês, aviso de repor | Aba Remédio | `dieta_estoque` |
| Refeições: texto, favoritos, foto do prato com estimativa (a foto não é guardada) | Aba Comida | `dieta_refeicao` (o modelo estima por porções típicas brasileiras; o cartão mostra que é estimativa) |
| Metas do dia: proteína (g/kg), água, fibra, calorias opcionais | Aba Hoje e cartão na tela Hoje | perguntas respondidas com o bloco DIETA |
| Peso e medidas (cintura, quadril, peito, braço, coxa), IMC, ritmo semanal, gráfico com alvo | Aba Corpo | `dieta_medida` |
| Peso em Metas: botão cria a meta "Chegar a X kg" e cada peso atualiza o progresso | Aba Tratamento | — |
| Fotos de antes e depois (pasta privada, links assinados de 1 h) | Aba Corpo | — (foto só pela tela) |
| Sintomas (12) com intensidade, contagem por dia depois da dose, alerta | Aba Como me sinto | `dieta_sintoma` |
| Atividade manual (minutos por semana) | Aba Como me sinto | `dieta_atividade` |
| Sequências e conquistas | Aba Hoje | — |
| Lembrete de dose por push no horário escolhido | — (cron) | `dieta_perfil` com `hora_lembrete` |
| Relatório em PDF para o médico (período escolhido, até 400 dias) | Aba Tratamento | — |
| Exportar tudo (JSON), desligar, apagar tudo | Aba Tratamento | `dieta_apagar` apaga o último registro de um tipo |

Health Connect (Android) e Apple Health (iOS) ficam para uma conversa à parte (decisão do Eduardo). Atividade é manual por enquanto. Ver [INTEGRACOES_SAUDE.md](INTEGRACOES_SAUDE.md).

## Dados
Migração `supabase/migrations/20261202120001_dieta.sql`:
- 9 tabelas com `user_id`: `dieta_perfil`, `dieta_doses`, `dieta_estoque`, `dieta_medidas`, `dieta_fotos`, `dieta_refeicoes`, `dieta_agua`, `dieta_sintomas`, `dieta_atividades`. RLS com `(select auth.uid())`, políticas restritivas S-05 (`can_write()`), grants só para `authenticated`.
- Bucket privado `dieta-fotos` (3 MB, só JPEG), caminho `{user_id}/{uuid}.jpg`, políticas por pasta.
- Orçamento de IA: tipo `vision` em `usage_events`, `ai_reservations` e `server_reserve_ai_budget`.
- Testes: `supabase/tests/93_dieta.test.sql`, `30_isolamento` e `85_s05` (77 restritivas; 79 depois do rollback).

## Código
- Regras puras: `src/lib/dieta/calculos.ts`, `acoes.ts` (validação da voz e regra do prompt), `contexto.ts` (bloco da conversa), `relatorio.ts`, `pdf.ts` (PDF escrito à mão, sem dependência).
- Servidor: `src/lib/dieta/db.ts`, `resolver.ts`, `foto-ia.ts`; rotas em `src/app/api/dieta/` (todas com `dietaGuard`, zod e filtro por `user_id`).
- Tela: `src/components/DietaPage.tsx`, `DietaAbas.tsx`, `DietaHojeCard.tsx`.
- Lembrete: `dietaLembretes` em `src/app/api/cron/tick/route.ts` (uma vez por dia, reservado com `ultimo_lembrete` antes de enviar).
- Testes: `src/lib/dieta/dieta.test.ts` e `test/dieta.integration.test.ts`.
