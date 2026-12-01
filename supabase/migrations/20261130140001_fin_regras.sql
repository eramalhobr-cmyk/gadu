-- Finanças, fase Conversa: regras de classificação (§6.3 da especificação). "Uber é sempre transporte", "tudo do iFood é
-- alimentação": o GaDu guarda o termo e a categoria e classifica sozinho os próximos gastos cuja descrição contém o termo.
-- Migração ADITIVA: cria UMA tabela nova. Nenhuma tabela existente muda. Sem função, trigger nem objeto no schema private.
--
--   fin_regras  uma linha por pessoa e termo: termo (já normalizado pelo app: minúsculas, sem acento, letras e números
--               separados por um espaço) e a categoria (mesmo formato de fin_gastos.categoria e fin_tetos.categoria).
--
-- O casamento é feito no servidor e na tela (src/lib/finance/regras.ts): termo contido na descrição, palavra inteira,
-- sem regex do usuário; vence o termo mais longo. Limite de 100 regras por pessoa, conferido na rota (sem trigger).
-- O app só lê e grava aqui com FINANCE_REGRAS_ENABLED ligado (padrão); sem a tabela, tudo funciona como antes.
-- Acesso: só a própria pessoa (user_id da sessão), RLS ligado, nada para anon. Segue o S-05 (20261123150001): quem está
-- bloqueado não insere nem altera (políticas restritivas com public.can_write()), mas lê e apaga as próprias regras.
--
-- Rollback (apaga só as regras):
--   drop table public.fin_regras;

create table public.fin_regras (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  termo text not null check (char_length(termo) between 2 and 40 and termo ~ '^[a-z0-9]+( [a-z0-9]+)*$'),
  categoria text not null check (char_length(btrim(categoria)) between 1 and 40),
  created_at timestamptz not null default now(),
  unique (user_id, termo)
);

alter table public.fin_regras enable row level security;

revoke all on public.fin_regras from public, anon, authenticated;
grant select, insert, update, delete on public.fin_regras to authenticated;

create policy fin_regras_select on public.fin_regras for select to authenticated using ((select auth.uid()) = user_id);
create policy fin_regras_insert on public.fin_regras for insert to authenticated with check ((select auth.uid()) = user_id);
create policy fin_regras_update on public.fin_regras for update to authenticated using ((select auth.uid()) = user_id) with check ((select auth.uid()) = user_id);
create policy fin_regras_delete on public.fin_regras for delete to authenticated using ((select auth.uid()) = user_id);

-- S-05: quem está bloqueado não insere nem altera.
create policy fin_regras_ativo_insert on public.fin_regras as restrictive for insert to authenticated with check ((select public.can_write()));
create policy fin_regras_ativo_update on public.fin_regras as restrictive for update to authenticated using ((select public.can_write())) with check ((select public.can_write()));
