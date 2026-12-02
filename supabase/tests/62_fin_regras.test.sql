-- Finanças, fase Conversa: regras de classificação (migração 20261130140001_fin_regras). Isolamento, privilégios, CHECKs do
-- termo normalizado, um termo por pessoa e S-05 (bloqueada não insere nem altera, mas lê e apaga). Dados sintéticos, Postgres local descartável.
\set ON_ERROR_STOP on
\set QUIET on

insert into auth.users (id, email) values
  ('00000000-0000-0000-0000-0000000f8a01', 'regra-a@teste.local'),
  ('00000000-0000-0000-0000-0000000f8b01', 'regra-b@teste.local'),
  ('00000000-0000-0000-0000-0000000f8c01', 'regra-bloq@teste.local');
insert into public.members (user_id, role, access) values ('00000000-0000-0000-0000-0000000f8c01', 'member', 'blocked');
\set A '00000000-0000-0000-0000-0000000f8a01'
\set B '00000000-0000-0000-0000-0000000f8b01'
\set C '00000000-0000-0000-0000-0000000f8c01'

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

-- ===== Catálogo =============================================================================================
select pg_temp.check((select relrowsecurity from pg_class where oid = 'public.fin_regras'::regclass), 'fin_regras com RLS ligado');
select pg_temp.check(not exists (select 1 from unnest(array['SELECT', 'INSERT', 'UPDATE', 'DELETE', 'TRUNCATE', 'REFERENCES', 'TRIGGER']) p
  where has_table_privilege('anon', 'public.fin_regras', p) or has_table_privilege('public', 'public.fin_regras', p)), 'anon e PUBLIC sem privilégio em fin_regras');
select pg_temp.check(has_table_privilege('authenticated', 'public.fin_regras', 'SELECT') and has_table_privilege('authenticated', 'public.fin_regras', 'INSERT')
  and has_table_privilege('authenticated', 'public.fin_regras', 'UPDATE') and has_table_privilege('authenticated', 'public.fin_regras', 'DELETE'), 'authenticated: select, insert, update e delete');
select pg_temp.check(not exists (select 1 from unnest(array['TRUNCATE', 'REFERENCES', 'TRIGGER']) p where has_table_privilege('authenticated', 'public.fin_regras', p)),
  'authenticated sem TRUNCATE, REFERENCES e TRIGGER');
select pg_temp.check((select count(*) from pg_policies where tablename = 'fin_regras' and permissive = 'PERMISSIVE') = 4, 'quatro políticas permissivas (select, insert, update, delete)');
select pg_temp.check((select count(*) from pg_policies where tablename = 'fin_regras' and permissive = 'RESTRICTIVE' and cmd in ('INSERT', 'UPDATE')) = 2
  and not exists (select 1 from pg_policies where tablename = 'fin_regras' and permissive = 'RESTRICTIVE' and cmd = 'DELETE'), 'S-05: restritivas de insert e update, nenhuma de delete');
select pg_temp.check(not exists (select 1 from pg_policies where tablename = 'fin_regras' and permissive = 'PERMISSIVE' and (roles <> '{authenticated}'
  or coalesce(qual, with_check) not like '%SELECT auth.uid()%')), 'políticas só para authenticated e com (select auth.uid())');
select pg_temp.check(not exists (select 1 from pg_trigger t where t.tgrelid = 'public.fin_regras'::regclass and not t.tgisinternal), 'nenhuma trigger em fin_regras');

-- ===== Gravação, CHECKs e isolamento ========================================================================
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_regras (termo, categoria) values ('uber', 'Transporte')$q$) = '1', 'A grava a própria regra (user_id padrão = sessão)');
select pg_temp.check((select user_id::text from public.fin_regras where termo = 'uber') = :'A', 'user_id vem de auth.uid()');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_regras (termo, categoria) values ('uber eats', 'Restaurantes')$q$) = '1', 'termo com espaço único é aceito');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_regras (termo, categoria) values ('uber', 'Lazer')$q$) like 'ERRO:23505', 'um termo por pessoa (unique)');
select pg_temp.check(pg_temp.exec_as('authenticated', :'B', $q$insert into public.fin_regras (termo, categoria) values ('uber', 'Lazer')$q$) = '1', 'B pode ter o mesmo termo (unique é por pessoa)');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', format($q$insert into public.fin_regras (user_id, termo, categoria) values (%L, 'ifood', 'Restaurantes')$q$, :'B')) like 'ERRO:42501', 'A não grava regra em nome de B');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_regras (termo, categoria) values ('Uber', 'Transporte')$q$) like 'ERRO:23514', 'termo com maiúscula é recusado');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_regras (termo, categoria) values ('padaria são joão', 'Mercado')$q$) like 'ERRO:23514', 'termo com acento é recusado');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_regras (termo, categoria) values (' uber', 'Mercado')$q$) like 'ERRO:23514', 'termo com espaço nas pontas é recusado');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_regras (termo, categoria) values ('uber  x', 'Mercado')$q$) like 'ERRO:23514', 'termo com espaço duplo é recusado');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_regras (termo, categoria) values ('.*', 'Mercado')$q$) like 'ERRO:23514', 'regex/pontuação é recusada');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_regras (termo, categoria) values ('a', 'Mercado')$q$) like 'ERRO:23514', 'termo de 1 letra é recusado');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', format($q$insert into public.fin_regras (termo, categoria) values (%L, 'Mercado')$q$, repeat('a', 41))) like 'ERRO:23514', 'termo acima de 40 é recusado');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$insert into public.fin_regras (termo, categoria) values ('feira', '   ')$q$) like 'ERRO:23514', 'categoria vazia é recusada');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', format($q$insert into public.fin_regras (termo, categoria) values ('feira', %L)$q$, repeat('x', 41))) like 'ERRO:23514', 'categoria acima de 40 é recusada');
select pg_temp.check(pg_temp.count_as('authenticated', :'A', 'select 1 from public.fin_regras') = 2, 'A lê as próprias 2 regras');
select pg_temp.check(pg_temp.count_as('authenticated', :'B', 'select 1 from public.fin_regras') = 1, 'B lê só a própria regra');
select pg_temp.check(pg_temp.count_as('anon', null, 'select 1 from public.fin_regras') = 0, 'sem login não lê nada');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$update public.fin_regras set categoria = 'Carro' where termo = 'uber'$q$) = '1', 'A muda a categoria da própria regra');
select pg_temp.check(pg_temp.exec_as('authenticated', :'B', format($q$update public.fin_regras set categoria = 'Lazer' where user_id = %L$q$, :'A')) = '0', 'B não altera regra de A');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', format($q$update public.fin_regras set user_id = %L where termo = 'uber'$q$, :'B')) like 'ERRO:%', 'A não passa a própria regra para B');
select pg_temp.check(pg_temp.exec_as('authenticated', :'B', format($q$delete from public.fin_regras where user_id = %L$q$, :'A')) = '0', 'B não apaga regra de A');
select pg_temp.check((select count(*) from public.fin_regras where user_id = :'A') = 2 and (select categoria from public.fin_regras where user_id = :'A' and termo = 'uber') = 'Carro', 'regras de A intactas depois das tentativas de B');
select pg_temp.check(pg_temp.exec_as('authenticated', :'A', $q$delete from public.fin_regras where termo = 'uber eats'$q$) = '1', 'A apaga a própria regra');

-- ===== S-05: bloqueada não insere nem altera, mas lê e apaga o que é dela ===================================
insert into public.fin_regras (user_id, termo, categoria) values (:'C', 'posto', 'Combustível');
select pg_temp.check(pg_temp.exec_as('authenticated', :'C', $q$insert into public.fin_regras (termo, categoria) values ('ifood', 'Restaurantes')$q$) like 'ERRO:42501', 'S-05: bloqueada não insere');
select pg_temp.exec_as('authenticated', :'C', $q$update public.fin_regras set categoria = 'Carro'$q$);
select pg_temp.check((select categoria from public.fin_regras where user_id = :'C') = 'Combustível', 'S-05: bloqueada não altera');
select pg_temp.check(pg_temp.count_as('authenticated', :'C', 'select 1 from public.fin_regras') = 1, 'S-05: bloqueada lê a própria regra');
select pg_temp.check(pg_temp.exec_as('authenticated', :'C', 'delete from public.fin_regras where user_id = auth.uid()') = '1', 'S-05: bloqueada apaga a própria regra');

-- ===== Cascata =============================================================================================
delete from auth.users where id = :'A';
select pg_temp.check((select count(*) from public.fin_regras where user_id = :'A') = 0, 'apagar a pessoa apaga as regras dela');
select pg_temp.check((select count(*) from public.fin_regras where user_id = :'B') = 1, 'as regras de B continuam');

\echo 'fin_regras: todos os testes SQL passaram'
