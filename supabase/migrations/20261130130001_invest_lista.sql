-- Investimentos · "Minha lista": ações que cada pessoa escolhe acompanhar (aprovado pelo Eduardo em 30/11/2026).
-- Migração ADITIVA: cria UMA tabela nova. Nenhuma tabela existente muda. Sem função, trigger nem objeto no schema private.
-- Nenhum dado é semeado: a lista começa vazia para todo mundo (a tela oferece começar com os Acompanhados num toque).
--
--   invest_lista  uma linha por papel da pessoa: código (ticker), nome confirmado no provedor e o mercado,
--                 GERADO pelo formato do código (B3 termina em número, como PETR4 e BPAC11; EUA só letras, como NVDA e BRK-B).
--
-- O limite de 30 papéis por pessoa fica na rota (/api/investimentos/lista), que também confere o código no provedor antes de gravar.
-- O app funciona antes da migração: sem a tabela, as rotas respondem 503 "indisponivel" e a tela esconde a aba.
-- Acesso: só a própria pessoa (user_id da sessão), RLS ligado, nada para anon. S-05: quem está bloqueado não insere nem altera
-- (apagar continua permitido, como nas outras tabelas). Não há UPDATE pelo app (trocar = tirar e incluir).
--
-- Rollback (apaga só a lista; nada mais depende dela):
--   drop table public.invest_lista;
-- ou, sem apagar dados: INVESTIMENTOS_LISTA_ENABLED=0 na Vercel.

create table public.invest_lista (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  ticker text not null check (ticker ~ '^([A-Z]{4}[0-9]{1,2}|[A-Z]{1,5}(-[A-Z])?)$'),
  mercado text generated always as (case when ticker ~ '[0-9]$' then 'B3' else 'EUA' end) stored,
  nome text not null check (nome = btrim(nome) and char_length(nome) between 1 and 80),
  created_at timestamptz not null default now(),
  constraint invest_lista_ticker_por_pessoa unique (user_id, ticker)
);

alter table public.invest_lista enable row level security;

revoke all on public.invest_lista from public, anon, authenticated;
grant select, insert, delete on public.invest_lista to authenticated;

create policy invest_lista_select on public.invest_lista for select to authenticated using (user_id = (select auth.uid()));
create policy invest_lista_insert on public.invest_lista for insert to authenticated with check (user_id = (select auth.uid()));
create policy invest_lista_delete on public.invest_lista for delete to authenticated using (user_id = (select auth.uid()));

-- S-05: conta bloqueada não insere nem altera (políticas restritivas no padrão das outras tabelas; apagar continua permitido).
create policy invest_lista_ativo_insert on public.invest_lista as restrictive for insert to authenticated with check ((select public.can_write()));
create policy invest_lista_ativo_update on public.invest_lista as restrictive for update to authenticated using ((select public.can_write())) with check ((select public.can_write()));
