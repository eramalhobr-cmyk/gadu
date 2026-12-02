-- Busca por significado nas conversas (migração 20261130150001). Dados sintéticos, Postgres local descartável.
-- Cobre: tipo 'embed' no orçamento, índice de mensagens, fila por pessoa com cursor, busca só nos próprios itens
-- (com data e conversa), limpeza do que foi apagado e permissões (anon e authenticated fora do agendador).
\set ON_ERROR_STOP on
\set QUIET on

\set A '00000000-0000-0000-0000-0000000b5a01'
\set B '00000000-0000-0000-0000-0000000b5b01'
\set X '00000000-0000-0000-0000-0000000b5c01'

insert into auth.users (id, email) values (:'A', 'busca-a@teste.local'), (:'B', 'busca-b@teste.local'), (:'X', 'busca-x@teste.local');
insert into public.members (user_id, role, access) values (:'A', 'member', 'active'), (:'B', 'member', 'active'), (:'X', 'member', 'blocked')
  on conflict (user_id) do update set access = excluded.access;
update private.budget_policy set monthly_limit_usd = 5.00, min_reserve_usd = 0.01, max_reserve_usd = 1.00, global_monthly_limit_usd = null;

create function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FALHOU: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

create function pg_temp.svc(q text) returns jsonb language plpgsql as $$
declare r jsonb;
begin
  set local role service_role;
  execute q into r;
  reset role;
  return r;
end $$;

-- Executa como papel/pessoa; devolve o resultado em texto ou 'ERRO:<código>'.
create function pg_temp.as_text(role_name text, uid text, q text) returns text language plpgsql as $$
declare r text;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid, ''), true);
  execute format('set local role %I', role_name);
  begin
    execute q into r;
  exception when others then r := 'ERRO:' || sqlstate;
  end;
  execute 'reset role';
  return r;
end $$;

-- Vetor sintético: tudo 0.01 e uma coordenada marcada (parecidos entre si quando a coordenada é a mesma).
create function pg_temp.vec(pos int) returns extensions.vector language sql as $$
  select (array_fill(0.001::real, array[pos - 1]) || array[1.0::real] || array_fill(0.001::real, array[1536 - pos]))::extensions.vector
$$;

-- ---------------------------------------------------------------------------------------------------------
-- Orçamento: 'embed'
-- ---------------------------------------------------------------------------------------------------------
select pg_temp.svc(format($q$select public.server_reserve_ai_budget(%L, 'embed', 0.00001)$q$, :'A')) as res \gset
select pg_temp.check((:'res'::jsonb ->> 'allowed')::boolean, 'embed: reserva aceita');
select pg_temp.check((:'res'::jsonb ->> 'amount')::numeric = 0.01, 'embed: reserva respeita o mínimo da política');
select :'res'::jsonb ->> 'reservation_id' as rid \gset
select pg_temp.check((select kind from public.ai_reservations where id = :'rid') = 'embed', 'embed: reserva gravada com o tipo certo');
select pg_temp.check((pg_temp.svc(format($q$select public.server_settle_ai_budget(%L, %L, 'gateway', 'openai/text-embedding-3-small', 120, 0, 0.0000024)$q$, :'A', :'rid')) ->> 'ok')::boolean, 'embed: liquidação pelo custo real');
select pg_temp.check((select count(*) = 1 and min(kind) = 'embed' and min(input_tokens) = 120 from public.usage_events where user_id = :'A'), 'embed: consumo gravado com tipo, tokens e custo');
select pg_temp.check(pg_temp.svc(format($q$select public.server_reserve_ai_budget(%L, 'outro', 0.01)$q$, :'A')) ->> 'reason' = 'invalid', 'tipo desconhecido continua recusado');
select pg_temp.check(pg_temp.svc(format($q$select public.server_reserve_ai_budget(%L, 'speech', 0.002)$q$, :'A')) ->> 'allowed' = 'true', 'tipos antigos continuam aceitos (speech)');
update private.budget_policy set monthly_limit_usd = 0.005;
select pg_temp.check(not (pg_temp.svc(format($q$select public.server_reserve_ai_budget(%L, 'embed', 0.00001)$q$, :'A')) ->> 'allowed')::boolean, 'embed: bloqueado quando o teto do mês não comporta');
update private.budget_policy set monthly_limit_usd = 5.00;
select pg_temp.check(pg_temp.svc(format($q$select public.server_reserve_ai_budget(%L, 'embed', 0.00001)$q$, :'X')) ->> 'reason' = 'blocked', 'embed: pessoa bloqueada não reserva');
insert into public.usage_events (user_id, kind, provider, model, cost_usd) values (:'B', 'embed', 'gateway', 'x', 0);
select pg_temp.check(true, 'usage_events aceita kind embed');

-- ---------------------------------------------------------------------------------------------------------
-- Dados: conversas e mensagens de A, B e X (bloqueado)
-- ---------------------------------------------------------------------------------------------------------
insert into public.conversations (user_id, title) values (:'A', 'conversa sintética A'), (:'B', 'conversa sintética B'), (:'X', 'conversa sintética X');
select id as ca from public.conversations where user_id = :'A' \gset
select id as cb from public.conversations where user_id = :'B' \gset
insert into public.messages (conversation_id, user_id, role, content)
  select :'ca', :'A', case when i % 2 = 0 then 'assistant' else 'user' end, 'mensagem sintética A ' || i from generate_series(1, 30) i;
insert into public.messages (conversation_id, user_id, role, content) values (:'cb', :'B', 'user', 'mensagem sintética B');
insert into public.messages (conversation_id, user_id, role, content) select id, :'X', 'user', 'mensagem de quem está bloqueado' from public.conversations where user_id = :'X';

-- ---------------------------------------------------------------------------------------------------------
-- Fila do agendador
-- ---------------------------------------------------------------------------------------------------------
create temp table fila as select * from public.index_backlog_messages(400, 20) where user_id in (:'A', :'B', :'X');
select pg_temp.check((select count(*) from fila where user_id = :'A') = 20, 'fila: no máximo p_per_user por pessoa (quem tem muito histórico não ocupa tudo)');
select pg_temp.check((select count(*) from fila where user_id = :'B') = 1, 'fila: a outra pessoa também entra na mesma rodada');
select pg_temp.check((select count(*) from fila where user_id = :'X') = 0, 'fila: quem está bloqueado não é indexado');
select pg_temp.check((select bool_and(conversation_id = :'ca') from fila where user_id = :'A'), 'fila: traz a conversa de origem');
select pg_temp.check((select count(*) from public.index_backlog_messages(1, 20)) = 1, 'fila: respeita o limite total');

select max(ref_id) as amax from fila where user_id = :'A' \gset
set role service_role;
select public.index_messages_advance(:'A', :'amax') \g /dev/null
reset role;
select pg_temp.check((select count(*) from public.index_backlog_messages(400, 20) where user_id = :'A') = 10, 'cursor: depois de avançar, só vem o que falta');
set role service_role;
select public.index_messages_advance(:'A', 1) \g /dev/null
reset role;
select pg_temp.check((select last_message_id from private.search_cursor where user_id = :'A') = :'amax', 'cursor: nunca volta');

-- ---------------------------------------------------------------------------------------------------------
-- Índice e busca da própria pessoa
-- ---------------------------------------------------------------------------------------------------------
select min(id) as ma1 from public.messages where user_id = :'A' \gset
select id as mb1 from public.messages where user_id = :'B' \gset
insert into public.search_index (user_id, kind, ref_id, content, embedding) values
  (:'A', 'message', :'ma1', 'Você: reunião sintética na escola', pg_temp.vec(7)),
  (:'A', 'conversation', :'ca', 'conversa sintética A: resumo', pg_temp.vec(9)),
  (:'B', 'message', :'mb1', 'Você: assunto sintético de B', pg_temp.vec(7));

select pg_temp.as_text('authenticated', :'A', format($q$select json_agg(r order by r.similarity desc)::text from public.busca_significado(%L::extensions.vector, 10) r$q$, pg_temp.vec(7)::text)) as resa \gset
select pg_temp.check((:'resa'::jsonb -> 0 ->> 'kind') = 'message' and (:'resa'::jsonb -> 0 ->> 'ref_id')::bigint = :'ma1', 'busca: o mais parecido vem primeiro');
select pg_temp.check((:'resa'::jsonb -> 0 ->> 'conversation_id')::bigint = :'ca' and (:'resa'::jsonb -> 0 ->> 'role') = 'user' and (:'resa'::jsonb -> 0 ->> 'source_at') is not null, 'busca: traz a conversa, quem falou e a data');
select pg_temp.check((select bool_and((e ->> 'conversation_id')::bigint = :'ca') from jsonb_array_elements(:'resa'::jsonb) e), 'busca: resumo de conversa aponta para a própria conversa');
select pg_temp.check(jsonb_array_length(:'resa'::jsonb) = 2, 'busca: A só encontra os próprios itens');
select pg_temp.check(pg_temp.as_text('authenticated', :'B', format($q$select count(*)::text from public.busca_significado(%L::extensions.vector, 30)$q$, pg_temp.vec(7)::text)) = '1', 'busca: B só encontra o próprio item');
select pg_temp.check(pg_temp.as_text('authenticated', :'A', format($q$select count(*)::text from public.busca_significado(%L::extensions.vector, 10, array['conversation'])$q$, pg_temp.vec(7)::text)) = '1', 'busca: filtra por tipo');
select pg_temp.check(pg_temp.as_text('anon', null, format($q$select count(*)::text from public.busca_significado(%L::extensions.vector, 10)$q$, pg_temp.vec(7)::text)) = 'ERRO:42501', 'busca: fechada para anon');
select pg_temp.check(pg_temp.as_text('authenticated', :'A', format($q$select count(*)::text from public.search_similar(%L::extensions.vector, 20)$q$, pg_temp.vec(7)::text)) = '2', 'search_similar antiga continua funcionando (e vê mensagens)');

-- ---------------------------------------------------------------------------------------------------------
-- Permissões: a pessoa não grava no índice nem chama o agendador
-- ---------------------------------------------------------------------------------------------------------
select pg_temp.check(pg_temp.as_text('authenticated', :'A', format($q$insert into public.search_index (user_id, kind, ref_id, content, embedding) values (%L, 'message', 1, 'x', %L::extensions.vector) returning 'ok'$q$, :'A', pg_temp.vec(1)::text)) like 'ERRO:%', 'índice: pessoa não grava (só o agendador)');
select pg_temp.check(pg_temp.as_text('authenticated', :'A', $q$select count(*)::text from public.index_backlog_messages(10, 10)$q$) = 'ERRO:42501', 'agendador: fila fechada para authenticated');
select pg_temp.check(pg_temp.as_text('authenticated', :'A', format($q$select public.index_messages_advance(%L, 999999)::text$q$, :'A')) = 'ERRO:42501', 'agendador: cursor fechado para authenticated');
select pg_temp.check(pg_temp.as_text('authenticated', :'A', $q$select public.index_prune_messages()::text$q$) = 'ERRO:42501', 'agendador: limpeza fechada para authenticated');
select pg_temp.check(pg_temp.as_text('anon', null, $q$select count(*)::text from public.index_backlog_messages(10, 10)$q$) = 'ERRO:42501', 'agendador: fila fechada para anon');
select pg_temp.check(pg_temp.as_text('authenticated', :'A', $q$select count(*)::text from private.search_cursor$q$) = 'ERRO:42501', 'cursor: tabela privada fora do alcance da pessoa');
select pg_temp.check((select prosecdef from pg_proc where proname = 'busca_significado') = false, 'busca: security invoker (a RLS vale)');

-- ---------------------------------------------------------------------------------------------------------
-- Limpeza: mensagem apagada sai do índice; item apagado não aparece nem antes da limpeza
-- ---------------------------------------------------------------------------------------------------------
delete from public.conversations where id = :'cb';
select pg_temp.check(pg_temp.as_text('authenticated', :'B', format($q$select count(*)::text from public.busca_significado(%L::extensions.vector, 30)$q$, pg_temp.vec(7)::text)) = '0', 'busca: mensagem de conversa apagada não aparece (antes da limpeza)');
select pg_temp.check((pg_temp.svc($q$select to_jsonb(public.index_prune_messages())$q$))::int >= 1, 'limpeza: remove mensagens apagadas');
select pg_temp.check(not exists (select 1 from public.search_index where user_id = :'B' and kind = 'message'), 'limpeza: índice de B sem a mensagem apagada');

-- Limpa para não afetar os testes de concorrência do teto global.
delete from public.usage_events where user_id in (:'A', :'B', :'X');
delete from public.ai_reservations where user_id in (:'A', :'B', :'X');
delete from public.search_index where user_id in (:'A', :'B', :'X');
