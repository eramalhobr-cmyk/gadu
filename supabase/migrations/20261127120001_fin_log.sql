-- Finanças, fase Conversa: registro (log) das mudanças nas contas e gastos (§3.1 "Registro" e §4.3 `log` da especificação).
-- Migração ADITIVA: cria UMA tabela nova. Nenhuma tabela existente muda. Sem função, trigger nem objeto no schema private.
--
--   fin_log  uma linha por mudança: quando (created_at), por onde (origem: tela ou conversa), o que (acao) e uma frase curta.
--            Imutável para o app: sem UPDATE. A pessoa pode apagar o próprio registro (DELETE), como no resto do S-05.
--
-- O app só escreve aqui com FINANCE_LOG_ENABLED=1 (DESLIGADO por padrão), para o código poder ir ao ar antes da migração.
-- Acesso: só a própria pessoa (user_id da sessão), RLS ligado, nada para anon. S-05: quem está bloqueado não insere.
-- O vínculo com o item é chave composta (item_id, user_id): impossível apontar para o item de outra pessoa.
--
-- Rollback (apaga só o registro):
--   drop table public.fin_log;

create table public.fin_log (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  origem text not null default 'tela' check (origem in ('tela', 'conversa')),
  acao text not null check (acao in ('conta_paga', 'conta_aberta', 'conta_valor', 'conta_lancada', 'conta_removida', 'gasto_mudado')),
  frase text not null check (char_length(btrim(frase)) between 1 and 200),
  item_id uuid,
  ano smallint check (ano between 2000 and 2100),
  mes smallint check (mes between 1 and 12),
  created_at timestamptz not null default now(),
  constraint fin_log_item_fk foreign key (item_id, user_id) references public.fin_itens (id, user_id) on delete set null (item_id)
);
create index fin_log_user_idx on public.fin_log (user_id, created_at desc);

alter table public.fin_log enable row level security;

revoke all on public.fin_log from public, anon, authenticated;
grant select, insert, delete on public.fin_log to authenticated;

create policy fin_log_select on public.fin_log for select to authenticated using ((select auth.uid()) = user_id);
create policy fin_log_insert on public.fin_log for insert to authenticated with check ((select auth.uid()) = user_id);
create policy fin_log_delete on public.fin_log for delete to authenticated using ((select auth.uid()) = user_id);

-- S-05: quem está bloqueado não insere (não há UPDATE para restringir).
create policy fin_log_ativo_insert on public.fin_log as restrictive for insert to authenticated with check ((select public.can_write()));
