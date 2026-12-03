-- Investimentos · "Meus fundos": fundos que cada pessoa acompanha, com as cotas diárias públicas da CVM (pedido do Eduardo, 03/12/2026).
-- Migração ADITIVA: cria UMA tabela nova. Nenhuma tabela existente muda. Sem função, trigger nem objeto no schema private.
-- Nenhum dado é semeado: a lista de fundos começa vazia para todo mundo.
--
--   invest_fundos  uma linha por fundo da pessoa: CNPJ da classe (só números), nome e classificação vindos do cadastro
--                  público da CVM, e o histórico de cotas (cotas, até ~14 meses) que o agendador preenche com o
--                  informe diário da CVM (dados abertos, sem chave, sem custo).
--
-- Quem grava as cotas é só o servidor (agendador, chave de serviço). A pessoa insere apenas CNPJ, nome e classe (grant por coluna)
-- e não tem UPDATE: não consegue forjar o histórico nem a data da atualização.
-- O limite de 20 fundos por pessoa fica na rota (/api/investimentos/fundos), que também confere o CNPJ no cadastro da CVM.
-- O app funciona antes da migração: sem a tabela, as rotas respondem 503 "indisponivel" e a tela esconde a aba.
-- Acesso: só a própria pessoa (user_id da sessão), RLS ligado, nada para anon. S-05: quem está bloqueado não insere nem altera.
--
-- Rollback (apaga só os fundos acompanhados; nada mais depende dela):
--   drop table public.invest_fundos;
-- ou, sem apagar dados: INVESTIMENTOS_FUNDOS_ENABLED=0 na Vercel.

create table public.invest_fundos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  cnpj text not null check (cnpj ~ '^[0-9]{14}$'),
  nome text not null check (nome = btrim(nome) and char_length(nome) between 1 and 160),
  classe text not null default 'outro' check (classe in ('renda_fixa', 'acoes', 'multimercado', 'cambial', 'outro')),
  -- [[data "AAAA-MM-DD", cota, patrimônio, captação líquida do dia, cotistas], ...] em ordem crescente; até 64 KB.
  cotas jsonb not null default '[]'::jsonb check (jsonb_typeof(cotas) = 'array' and pg_column_size(cotas) <= 65536),
  cotas_ate date,
  -- Primeiro mês já conferido no informe diário (com ou sem dado): o histórico antigo é buscado aos poucos até cobrir 14 meses.
  historico_desde date,
  atualizado_em timestamptz,
  created_at timestamptz not null default now(),
  constraint invest_fundos_cnpj_por_pessoa unique (user_id, cnpj)
);

alter table public.invest_fundos enable row level security;

revoke all on public.invest_fundos from public, anon, authenticated;
grant select, delete on public.invest_fundos to authenticated;
grant insert (user_id, cnpj, nome, classe) on public.invest_fundos to authenticated;

create policy invest_fundos_select on public.invest_fundos for select to authenticated using (user_id = (select auth.uid()));
create policy invest_fundos_insert on public.invest_fundos for insert to authenticated with check (user_id = (select auth.uid()));
create policy invest_fundos_delete on public.invest_fundos for delete to authenticated using (user_id = (select auth.uid()));

-- S-05: conta bloqueada não insere nem altera (políticas restritivas no padrão das outras tabelas; apagar continua permitido).
create policy invest_fundos_ativo_insert on public.invest_fundos as restrictive for insert to authenticated with check ((select public.can_write()));
create policy invest_fundos_ativo_update on public.invest_fundos as restrictive for update to authenticated using ((select public.can_write())) with check ((select public.can_write()));
