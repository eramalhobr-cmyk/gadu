-- Finanças, fase Conversa: registro (migração 20261127120001_fin_log). Isolamento, privilégios, imutabilidade, CHECKs,
-- vínculo com item só da própria pessoa e S-05 (bloqueada não insere, mas lê e apaga). Dados sintéticos, Postgres local descartável.
\set ON_ERROR_STOP on
\set QUIET on

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000f7a01', 'log-a@teste.local'),
  ('00000000-0000-0000-0000-0000000f7b01', 'log-b@teste.local'),
  ('00000000-0000-0000-0000-0000000f7c01', 'log-bloq@teste.local');
insert into public.members (user_id, role, access) values ('00000000-0000-0000-0000-0000000f7c01', 'member', 'blocked');
\set A '00000000-0000-0000-0000-0000000f7a01'
\set B '00000000-0000-0000-0000-0000000f7b01'
\set C '00000000-0000-0000-0000-0000000f7c01'

create function pg_temp.check(ok boolean, msg text) returns void language plpgsql as $$
begin
  if not coalesce(ok, false) then raise exception 'FALHOU: %', msg; end if;
  raise notice 'ok - %', msg;
end $$;

-- Executa como papel/pessoa. Linhas afetadas ou 'ERRO:<sqlstate>'.
create function pg_temp.exec_as(role_name text, uid text, cmd text) returns text language plpgsql as $$
declare n int;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid, ''), true);
  execute format('set local role %I', role_name);
  begin
    execute cmd; get diagnostics n = row_count;
  exception when others then
    execute 'reset role';
    return 'ERRO:' || sqlstate;
  end;
  execute 'reset role';
  return n::text;
end $$;

create function pg_temp.count_as(role_name text, uid text, q text) returns bigint language plpgsql as $$
declare n bigint;
begin
  perform set_config('request.jwt.claim.sub', coalesce(uid, ''), true);
  execute format('set local role %I', role_name);
  begin
    execute 'select count(*) from (' || q || ') x' into n;
  exception when insufficient_privilege then n := 0;
  end;
  execute 'reset role';
  return n;
end $$;

-- Um item de A e um de B (como administrador).
create temp table itens (who text primary key, id uuid);
insert into public.fin_itens (user_id, tipo, nome) values (:'A', 'despesa', 'Luz sintética'), (:'B', 'despesa', 'Água sintética');
insert into itens select user_id::text, id from public.fin_itens where user_id in (:'A', :'B');
grant select on itens to authenticated;

-- ===== Catálogo =============================================================================================
select pg_temp.check((select relrowsecurity from pg_class where oid = 'public.fin_log'::regclass), 'fin_log com RLS ligado');
select pg_temp.check(not exists (select 1 from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
  where has_table_privilege('anon', 'public.fin_log', p) or has_table_privilege('public', 'public.fin_log', p)), 'anon e PUBLIC sem privilégio em fin_log');
select pg_temp.check(has_table_privilege('authenticated', 'public.fin_log', 'SELECT') and has_table_privilege('authenticated', 'public.fin_log', 'INSERT')
  and has_table_privilege('authenticated', 'public.fin_log', 'DELETE'), 'authenticated: select, insert e delete');
select pg_temp.check(not has_table_privilege('authenticated', 'public.fin_log', 'UPDATE') and not has_table_privilege('authenticated', 'public.fin_log', 'TRUNCATE'),
  'authenticated sem UPDATE (registro imutável) e sem TRUNCATE');
select pg_temp.check((select count(*) from pg_policies where tablename = 'fin_log' and permissive = 'RESTRICTIVE' and cmd = 'INSERT') = 1, 'S-05: uma política restritiva de insert');
select pg_temp.check(not exists (select 1 from pg_policies where tablename = 'fin_log' and qual is not null and qual not like '%auth.uid()%' and permissive = 'PERMISSIVE'), 'políticas permissivas usam auth.uid()');

-- ===== Gravação e isolamento ================================================================================
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', format($q$insert into public.fin_log (origem, acao, frase, item_id, ano, mes) values ('conversa', 'conta_paga', 'Luz marcada como paga', %L, 2026, 11)$q$, (select id from itens where who = :'A'))) = '1', 'A grava no próprio registro, com o próprio item');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_log (acao, frase) values ('gasto_mudado', 'Gasto confirmado')$q$) = '1', 'origem padrão: tela');
select pg_temp.check((select origem from public.fin_log where user_id = :'A' and acao = 'gasto_mudado') = 'tela', 'origem sem valor vira tela');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', format($q$insert into public.fin_log (acao, frase, item_id) values ('conta_paga', 'x', %L)$q$, (select id from itens where who = :'B'))) like 'ERRO:23503', 'A não aponta para o item de B (chave composta)');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', format($q$insert into public.fin_log (user_id, acao, frase) values (%L, 'conta_paga', 'x')$q$, :'B')) like 'ERRO:42501', 'A não grava no registro de B');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_log (acao, frase) values ('apagar_tudo', 'x')$q$) like 'ERRO:23514', 'ação fora da lista é recusada');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_log (origem, acao, frase) values ('modelo', 'conta_paga', 'x')$q$) like 'ERRO:23514', 'origem fora da lista é recusada');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_log (acao, frase) values ('conta_paga', '   ')$q$) like 'ERRO:23514', 'frase vazia é recusada');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_log (acao, frase, mes) values ('conta_paga', 'x', 13)$q$) like 'ERRO:23514', 'mês 13 é recusado');
select pg_temp.check(pg_temp.count_as('authenticated', :'A', 'select 1 from public.fin_log') = 2, 'A lê as próprias 2 linhas');
select pg_temp.check(pg_temp.count_as('authenticated', :'B', 'select 1 from public.fin_log') = 0, 'B não lê o registro de A');
select pg_temp.check(pg_temp.count_as('anon', null, 'select 1 from public.fin_log') = 0, 'sem login não lê nada');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$update public.fin_log set frase = 'outra'$q$) like 'ERRO:42501', 'nem a dona altera o registro');
select pg_temp.check(pg_temp.exec_as('authenticated', :'B', format($q$delete from public.fin_log where user_id = %L$q$, :'A')) = '0', 'B não apaga o registro de A');

-- ===== S-05: bloqueada não insere, mas lê e apaga o que é dela ==============================================
insert into public.fin_log (user_id, acao, frase) values (:'C', 'conta_paga', 'antiga');
select pg_temp.check(pg_temp.exec_as('authenticated', :'C', $q$insert into public.fin_log (acao, frase) values ('conta_paga', 'nova')$q$) like 'ERRO:42501', 'S-05: bloqueada não insere');
select pg_temp.check(pg_temp.count_as('authenticated', :'C', 'select 1 from public.fin_log') = 1, 'S-05: bloqueada lê o próprio registro');
select pg_temp.check(pg_temp.exec_as('authenticated', :'C', 'delete from public.fin_log where user_id = auth.uid()') = '1', 'S-05: bloqueada apaga o próprio registro');

-- ===== Cascatas ============================================================================================
delete from public.fin_itens where id = (select id from itens where who = :'A');
select pg_temp.check((select count(*) from public.fin_log where user_id = :'A' and acao = 'conta_paga' and item_id is null) = 1, 'apagar o item solta o vínculo e mantém o registro');
delete from auth.users where id = :'A';
select pg_temp.check((select count(*) from public.fin_log where user_id = :'A') = 0, 'apagar a pessoa apaga o registro dela');

\echo 'fin_log: todos os testes SQL passaram'
