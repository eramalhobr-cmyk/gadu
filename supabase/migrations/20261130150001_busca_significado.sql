-- Busca por significado nas conversas (aprovada pelo Eduardo em 30/11/2026). Só ADICIONA:
--  1. tipo 'embed' no orçamento de IA (indexação e pesquisa passam a ser reservadas e liquidadas como o chat);
--  2. tipo 'message' no índice public.search_index (mensagens das conversas, além de memórias, resumos, tarefas e projetos);
--  3. cursor por pessoa (private.search_cursor) para indexar as mensagens em lote, em ordem, sem reler o que já passou;
--  4. funções do agendador (só service_role) e a busca da pessoa com a origem (data e conversa), security invoker.
-- Não altera registros existentes. As funções antigas (search_similar, index_backlog, index_prune) continuam iguais.
--
-- Rollback (nesta ordem; apaga só o que esta migração criou):
--   delete from public.search_index where kind = 'message';
--   drop function if exists public.busca_significado(extensions.vector, integer, text[]);
--   drop function if exists public.index_prune_messages();
--   drop function if exists public.index_messages_advance(uuid, bigint);
--   drop function if exists public.index_backlog_messages(integer, integer);
--   drop table if exists private.search_cursor;
--   drop index if exists public.messages_user_id_id_idx;
--   alter table public.search_index drop constraint search_index_kind_check;
--   alter table public.search_index add constraint search_index_kind_check check (kind in ('memory', 'conversation', 'task', 'project'));
--   (o tipo 'embed' pode ficar: sem uso, não muda nada; para tirar, apague antes os usage_events/ai_reservations com kind 'embed'
--    e reaplique o corpo de 20261125090001_orcamento_fala.sql.)
-- Interruptor sem deploy: BUSCA_SIGNIFICADO_ENABLED=0 volta o app ao comportamento anterior (nada aqui é chamado).

-- ---------------------------------------------------------------------------------------------------------
-- 1. Orçamento: tipo 'embed'
-- ---------------------------------------------------------------------------------------------------------
alter table public.usage_events drop constraint if exists usage_events_kind_check;
alter table public.usage_events add constraint usage_events_kind_check check (kind in ('chat', 'summary', 'import', 'transcribe', 'speech', 'embed'));

alter table public.ai_reservations drop constraint if exists ai_reservations_kind_check;
alter table public.ai_reservations add constraint ai_reservations_kind_check check (kind in ('chat', 'summary', 'import', 'transcribe', 'speech', 'embed'));

-- Mesma função da migração 20261125090001 (corpo idêntico), com 'embed' na lista de tipos.
create or replace function public.server_reserve_ai_budget(p_user uuid, p_kind text, p_estimate_usd numeric)
returns jsonb
language plpgsql volatile security definer set search_path = ''
as $$
declare
  pol private.budget_policy%rowtype;
  lim numeric;
  est numeric;
  spent numeric;
  held numeric;
  gspent numeric;
  gheld numeric;
  rid uuid;
begin
  if p_user is null then
    return jsonb_build_object('allowed', false, 'reason', 'auth');
  end if;
  if private.is_blocked(p_user) then
    return jsonb_build_object('allowed', false, 'reason', 'blocked');
  end if;
  if p_kind is null or p_kind not in ('chat', 'summary', 'import', 'transcribe', 'speech', 'embed') then
    return jsonb_build_object('allowed', false, 'reason', 'invalid');
  end if;
  select * into pol from private.budget_policy where id;
  if not found then
    return jsonb_build_object('allowed', false, 'reason', 'monthly', 'spent', 0, 'reserved', 0, 'limit', 0);
  end if;

  est := least(greatest(coalesce(p_estimate_usd, pol.max_reserve_usd), pol.min_reserve_usd), pol.max_reserve_usd);
  if p_estimate_usd is not null and (p_estimate_usd <> p_estimate_usd) then est := pol.max_reserve_usd; end if; -- NaN

  -- Mesma ordem de travas da versão antiga (global, depois a da pessoa): sem deadlock entre as duas.
  if pol.global_monthly_limit_usd is not null then
    perform pg_advisory_xact_lock(hashtextextended('gadu:budget:global', 0));
  end if;
  perform pg_advisory_xact_lock(hashtextextended('gadu:budget:' || p_user::text, 0));

  lim := coalesce((select b.monthly_limit_usd from private.user_budget b where b.user_id = p_user), pol.monthly_limit_usd);
  select coalesce(sum(u.cost_usd), 0) into spent from public.usage_events u where u.user_id = p_user and u.created_at >= private.month_start();
  select coalesce(sum(r.amount_usd), 0) into held from public.ai_reservations r where r.user_id = p_user and r.status = 'reserved' and r.expires_at > now();

  if lim <= 0 or spent + held + est > lim then
    return jsonb_build_object('allowed', false, 'reason', 'monthly', 'spent', spent, 'reserved', held, 'limit', lim);
  end if;

  if pol.global_monthly_limit_usd is not null then
    select coalesce(sum(u.cost_usd), 0) into gspent from public.usage_events u where u.created_at >= private.month_start();
    select coalesce(sum(r.amount_usd), 0) into gheld from public.ai_reservations r where r.status = 'reserved' and r.expires_at > now();
    if gspent + gheld + est > pol.global_monthly_limit_usd then
      return jsonb_build_object('allowed', false, 'reason', 'global', 'spent', spent, 'reserved', held, 'limit', lim);
    end if;
  end if;

  insert into public.ai_reservations (user_id, kind, amount_usd, expires_at)
  values (p_user, p_kind, est, now() + make_interval(secs => pol.reservation_ttl_seconds))
  returning id into rid;

  return jsonb_build_object('allowed', true, 'reservation_id', rid, 'amount', est, 'spent', spent, 'reserved', held + est, 'limit', lim);
end;
$$;
revoke execute on function public.server_reserve_ai_budget(uuid, text, numeric) from public, anon, authenticated;
grant execute on function public.server_reserve_ai_budget(uuid, text, numeric) to service_role;

-- ---------------------------------------------------------------------------------------------------------
-- 2. Índice: mensagens das conversas
-- ---------------------------------------------------------------------------------------------------------
-- A tabela continua só de leitura para a pessoa (policy search_index_select_own); quem grava é o agendador.
alter table public.search_index drop constraint if exists search_index_kind_check;
alter table public.search_index add constraint search_index_kind_check check (kind in ('memory', 'conversation', 'task', 'project', 'message'));

-- Fila por pessoa em ordem de id (o cursor avança; nada é relido).
create index if not exists messages_user_id_id_idx on public.messages (user_id, id);

-- ---------------------------------------------------------------------------------------------------------
-- 3. Cursor da indexação de mensagens (schema private: fora da API; só as funções abaixo leem e gravam)
-- ---------------------------------------------------------------------------------------------------------
create table private.search_cursor (
  user_id uuid primary key references auth.users (id) on delete cascade,
  last_message_id bigint not null default 0 check (last_message_id >= 0),
  updated_at timestamptz not null default now()
);
alter table private.search_cursor enable row level security;
revoke all on private.search_cursor from public, anon, authenticated;

-- ---------------------------------------------------------------------------------------------------------
-- 4. Funções do agendador (só a chave secreta executa)
-- ---------------------------------------------------------------------------------------------------------
-- Próximas mensagens a indexar: até p_per_user por pessoa ativa (uma pessoa com muito histórico ou sem orçamento
-- não ocupa a fila das outras), no máximo p_lim no total. O texto vai cortado; o app decide o que indexa
-- (dado sensível e termos bloqueados ficam de fora) e avança o cursor.
create function public.index_backlog_messages(p_lim int default 40, p_per_user int default 20)
returns table (user_id uuid, ref_id bigint, conversation_id bigint, role text, content text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select m.user_id, m.id, m.conversation_id, m.role, left(m.content, 2000), m.created_at
    from auth.users u
    left join private.search_cursor c on c.user_id = u.id
    cross join lateral (
      select x.user_id, x.id, x.conversation_id, x.role, x.content, x.created_at
        from public.messages x
       where x.user_id = u.id and x.id > coalesce(c.last_message_id, 0)
       order by x.id
       limit least(greatest(p_per_user, 1), 100)
    ) m
   where not private.is_blocked(u.id)
   order by m.user_id, m.id
   limit least(greatest(p_lim, 1), 400);
$$;
revoke execute on function public.index_backlog_messages(int, int) from public, anon, authenticated;
grant execute on function public.index_backlog_messages(int, int) to service_role;

-- Avança o cursor da pessoa (nunca volta).
create function public.index_messages_advance(p_user uuid, p_last bigint)
returns void
language sql volatile security definer set search_path = ''
as $$
  insert into private.search_cursor as c (user_id, last_message_id, updated_at)
  values (p_user, greatest(coalesce(p_last, 0), 0), now())
  on conflict (user_id) do update
    set last_message_id = greatest(c.last_message_id, excluded.last_message_id), updated_at = now();
$$;
revoke execute on function public.index_messages_advance(uuid, bigint) from public, anon, authenticated;
grant execute on function public.index_messages_advance(uuid, bigint) to service_role;

-- Remove do índice as mensagens apagadas (conversa apagada leva as mensagens junto).
create function public.index_prune_messages()
returns integer
language sql volatile security definer set search_path = ''
as $$
  with gone as (
    delete from public.search_index s
     where s.kind = 'message'
       and not exists (select 1 from public.messages m where m.id = s.ref_id and m.user_id = s.user_id)
    returning 1
  )
  select count(*)::int from gone;
$$;
revoke execute on function public.index_prune_messages() from public, anon, authenticated;
grant execute on function public.index_prune_messages() to service_role;

-- ---------------------------------------------------------------------------------------------------------
-- 5. Busca da própria pessoa, com a origem (data, conversa e quem falou)
-- ---------------------------------------------------------------------------------------------------------
-- security invoker: a RLS de search_index, messages, conversations, memories, tasks e projects vale, e o filtro por
-- auth.uid() fica explícito também. Item cuja origem sumiu (apagado antes da limpeza) ou memória que deixou de estar
-- aprovada não aparece.
create function public.busca_significado(query_embedding extensions.vector(1536), match_count int default 10, kinds text[] default null)
returns table (kind text, ref_id bigint, content text, similarity double precision, conversation_id bigint, role text, source_at timestamptz)
language sql stable security invoker set search_path = ''
as $$
  with hits as (
    select s.kind, s.ref_id, s.content, 1 - (s.embedding operator(extensions.<=>) query_embedding) as similarity
      from public.search_index s
     where s.user_id = (select auth.uid()) and (kinds is null or s.kind = any (kinds))
     order by s.embedding operator(extensions.<=>) query_embedding
     limit least(greatest(match_count, 1), 30)
  )
  select h.kind, h.ref_id, h.content, h.similarity,
         case h.kind when 'message' then m.conversation_id when 'conversation' then c.id end,
         m.role,
         coalesce(m.created_at, c.updated_at, me.updated_at, t.updated_at, p.updated_at)
    from hits h
    left join public.messages m on h.kind = 'message' and m.id = h.ref_id and m.user_id = (select auth.uid())
    left join public.conversations c on h.kind = 'conversation' and c.id = h.ref_id and c.user_id = (select auth.uid())
    left join public.memories me on h.kind = 'memory' and me.id = h.ref_id and me.user_id = (select auth.uid()) and me.status = 'approved'
    left join public.tasks t on h.kind = 'task' and t.id = h.ref_id and t.user_id = (select auth.uid())
    left join public.projects p on h.kind = 'project' and p.id = h.ref_id and p.user_id = (select auth.uid())
   where coalesce(m.id, c.id, me.id, t.id, p.id) is not null
   order by h.similarity desc;
$$;
revoke execute on function public.busca_significado(extensions.vector, integer, text[]) from public, anon;
grant execute on function public.busca_significado(extensions.vector, integer, text[]) to authenticated, service_role;
