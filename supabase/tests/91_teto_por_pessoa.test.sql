-- Teto por pessoa (migração 20261130120001): só o servidor lê e muda; a reserva respeita o teto próprio.
-- Dados sintéticos, Postgres local descartável.
\set ON_ERROR_STOP on
\set QUIET on

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000e9101', 'teto1@teste.local'),
  ('00000000-0000-0000-0000-0000000e9102', 'teto2@teste.local');
insert into public.members (user_id, role, access) values
  ('00000000-0000-0000-0000-0000000e9101', 'member', 'active'),
  ('00000000-0000-0000-0000-0000000e9102', 'member', 'active')
  on conflict (user_id) do update set access = excluded.access;

-- Guarda a política atual para devolver no fim (outros testes dependem dela).
create temp table teto_pol_antes as select * from private.budget_policy;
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

-- Executa como o papel dado; erro vira 'ERRO:<sqlstate>'.
create function pg_temp.try_as(r text, q text) returns text language plpgsql as $$
declare v text;
begin
  execute format('set local role %I', r);
  execute q into v;
  reset role;
  return coalesce(v, 'ok');
exception when others then
  reset role;
  return 'ERRO:' || sqlstate;
end $$;

\set U '00000000-0000-0000-0000-0000000e9101'
\set V '00000000-0000-0000-0000-0000000e9102'

-- Permissões: só o servidor.
select pg_temp.check(not has_function_privilege('authenticated', 'public.server_budget_limits(uuid[])', 'EXECUTE')
  and not has_function_privilege('anon', 'public.server_budget_limits(uuid[])', 'EXECUTE')
  and not has_function_privilege('public', 'public.server_budget_limits(uuid[])', 'EXECUTE')
  and has_function_privilege('service_role', 'public.server_budget_limits(uuid[])', 'EXECUTE'),
  'server_budget_limits: só o service_role executa');
select pg_temp.check(not has_function_privilege('authenticated', 'public.server_set_user_budget(uuid, numeric)', 'EXECUTE')
  and not has_function_privilege('anon', 'public.server_set_user_budget(uuid, numeric)', 'EXECUTE')
  and not has_function_privilege('public', 'public.server_set_user_budget(uuid, numeric)', 'EXECUTE')
  and has_function_privilege('service_role', 'public.server_set_user_budget(uuid, numeric)', 'EXECUTE'),
  'server_set_user_budget: só o service_role executa');
select pg_temp.check(pg_temp.try_as('authenticated', format($q$select public.server_set_user_budget(%L, 999)::text$q$, :'U')) = 'ERRO:42501',
  'pessoa logada não muda o próprio teto (permission denied)');
select pg_temp.check(pg_temp.try_as('authenticated', format($q$select count(*)::text from public.server_budget_limits(array[%L]::uuid[])$q$, :'U')) = 'ERRO:42501',
  'pessoa logada não lê tetos');

-- Leitura do padrão.
select pg_temp.check(pg_temp.svc(format($q$select jsonb_agg(to_jsonb(t)) from public.server_budget_limits(array[%L, %L]::uuid[]) t$q$, :'U', :'V'))
  @> '[{"monthly_limit_usd": 5.00, "custom": false}]'
  and jsonb_array_length(pg_temp.svc(format($q$select jsonb_agg(to_jsonb(t)) from public.server_budget_limits(array[%L, %L]::uuid[]) t$q$, :'U', :'V'))) = 2,
  'sem teto próprio: as duas pessoas leem o padrão da política');
select pg_temp.check(pg_temp.svc($q$select coalesce(jsonb_agg(to_jsonb(t)), '[]') from public.server_budget_limits(array[]::uuid[]) t$q$) = '[]', 'lista vazia devolve nada');

-- Teto próprio (arredonda para 2 casas) só para U.
select pg_temp.svc(format($q$select to_jsonb(public.server_set_user_budget(%L, 0.014)::text)$q$, :'U'));
select pg_temp.check((select monthly_limit_usd from private.user_budget where user_id = :'U') = 0.01, 'teto próprio gravado com 2 casas');
select pg_temp.check((pg_temp.svc(format($q$select to_jsonb(t) from public.server_budget_limits(array[%L]::uuid[]) t$q$, :'U')) ->> 'custom')::boolean
  and (pg_temp.svc(format($q$select to_jsonb(t) from public.server_budget_limits(array[%L]::uuid[]) t$q$, :'U')) ->> 'monthly_limit_usd')::numeric = 0.01,
  'leitura mostra o teto próprio');
select pg_temp.check(not (pg_temp.svc(format($q$select to_jsonb(t) from public.server_budget_limits(array[%L]::uuid[]) t$q$, :'V')) ->> 'custom')::boolean,
  'a outra pessoa continua no padrão');

-- A reserva respeita o teto próprio: 0.01 aceita a reserva mínima, 0.02 de estimativa já não cabe.
select pg_temp.check(not (pg_temp.svc(format($q$select public.server_reserve_ai_budget(%L, 'chat', 0.02)$q$, :'U')) ->> 'allowed')::boolean
  and (pg_temp.svc(format($q$select public.server_reserve_ai_budget(%L, 'chat', 0.02)$q$, :'U')) ->> 'limit')::numeric = 0.01,
  'reserva bloqueada pelo teto próprio (menor que o padrão)');
select pg_temp.check((pg_temp.svc(format($q$select public.server_reserve_ai_budget(%L, 'chat', 0.02)$q$, :'V')) ->> 'allowed')::boolean,
  'outra pessoa reserva normalmente pelo padrão');

-- Teto próprio maior que o padrão também vale (e o upsert troca o valor).
update private.budget_policy set monthly_limit_usd = 0.005;
select pg_temp.svc(format($q$select to_jsonb(public.server_set_user_budget(%L, 3)::text)$q$, :'U'));
select pg_temp.check((select count(*) = 1 and min(monthly_limit_usd) = 3 from private.user_budget where user_id = :'U'), 'mudar de novo troca o valor (uma linha só)');
select pg_temp.check((pg_temp.svc(format($q$select public.server_reserve_ai_budget(%L, 'chat', 0.02)$q$, :'U')) ->> 'allowed')::boolean,
  'reserva aceita pelo teto próprio maior que o padrão');

-- null volta ao padrão.
select pg_temp.svc(format($q$select to_jsonb(public.server_set_user_budget(%L, null)::text)$q$, :'U'));
select pg_temp.check(not exists (select 1 from private.user_budget where user_id = :'U'), 'null apaga o teto próprio');
select pg_temp.check(not (pg_temp.svc(format($q$select public.server_reserve_ai_budget(%L, 'chat', 0.02)$q$, :'U')) ->> 'allowed')::boolean,
  'sem teto próprio, a reserva volta a seguir o padrão');
update private.budget_policy set monthly_limit_usd = 5.00;

-- Fora do intervalo.
select pg_temp.check(pg_temp.try_as('service_role', format($q$select public.server_set_user_budget(%L, -1)::text$q$, :'U')) = 'ERRO:22023', 'teto negativo recusado');
select pg_temp.check(pg_temp.try_as('service_role', format($q$select public.server_set_user_budget(%L, 1000.01)::text$q$, :'U')) = 'ERRO:22023', 'teto acima de 1000 recusado');
select pg_temp.check(pg_temp.try_as('service_role', format($q$select public.server_set_user_budget(%L, 'NaN')::text$q$, :'U')) = 'ERRO:22023', 'NaN recusado');
select pg_temp.check(pg_temp.try_as('service_role', $q$select public.server_set_user_budget(null, 1)::text$q$) = 'ERRO:22023', 'pessoa obrigatória');
select pg_temp.check(not exists (select 1 from private.user_budget where user_id = :'U'), 'valores recusados não gravam nada');
select pg_temp.svc(format($q$select to_jsonb(public.server_set_user_budget(%L, 1000)::text)$q$, :'U'));
select pg_temp.svc(format($q$select to_jsonb(public.server_set_user_budget(%L, 0)::text)$q$, :'V'));
select pg_temp.check((select count(*) from private.user_budget where user_id in (:'U', :'V')) = 2, 'limites 0 e 1000 aceitos');

-- Limpa: os testes de concorrência do teto global somam o gasto de todas as pessoas.
delete from private.user_budget where user_id in (:'U', :'V');
delete from public.usage_events where user_id in (:'U', :'V');
delete from public.ai_reservations where user_id in (:'U', :'V');
update private.budget_policy p set monthly_limit_usd = a.monthly_limit_usd, min_reserve_usd = a.min_reserve_usd,
  max_reserve_usd = a.max_reserve_usd, global_monthly_limit_usd = a.global_monthly_limit_usd from teto_pol_antes a;
