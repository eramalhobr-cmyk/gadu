-- Nota diária de investimentos, migração 20261203140001. Dados fictícios.
-- Testa: só leitura e exclusão pela própria pessoa, nada de escrita pela pessoa, uma nota por dia e cascata.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000ea01', 'nota-a@teste.local'),
  ('00000000-0000-4000-8000-00000000eb01', 'nota-b@teste.local');

insert into public.invest_notas (id, user_id, dia, texto, itens) values
  ('00000000-0000-4000-8000-00000000ea11', '00000000-0000-4000-8000-00000000ea01', date '2026-12-03', 'nota sintética A', 2),
  ('00000000-0000-4000-8000-00000000eb11', '00000000-0000-4000-8000-00000000eb01', date '2026-12-03', 'nota sintética B', 1);

do $$
begin
  if has_table_privilege('anon', 'public.invest_notas', 'SELECT') then raise exception 'FALHOU: anon lê notas'; end if;
  if has_table_privilege('authenticated', 'public.invest_notas', 'INSERT') or has_table_privilege('authenticated', 'public.invest_notas', 'UPDATE') then raise exception 'FALHOU: authenticated não pode escrever notas'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.invest_notas'::regclass) then raise exception 'FALHOU: RLS desligado'; end if;
  if exists (select 1 from pg_policies where tablename = 'invest_notas' and qual not like '%auth.uid()%') then raise exception 'FALHOU: política sem auth.uid()'; end if;
  begin
    insert into public.invest_notas (user_id, dia, texto) values ('00000000-0000-4000-8000-00000000ea01', date '2026-12-03', 'repetida');
    raise exception 'FALHOU: aceitou duas notas no mesmo dia';
  exception when unique_violation then null;
  end;
  begin
    insert into public.invest_notas (user_id, dia, texto) values ('00000000-0000-4000-8000-00000000ea01', date '2026-12-04', '');
    raise exception 'FALHOU: aceitou nota vazia';
  exception when check_violation then null;
  end;
  raise notice 'ok - invest_notas: grants mínimos, RLS, uma por dia';
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000ea01', true);

do $$
declare n int;
begin
  if (select count(*) from public.invest_notas) <> 1 then raise exception 'FALHOU: A só pode ler as próprias notas'; end if;
  delete from public.invest_notas where id = '00000000-0000-4000-8000-00000000eb11';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: A apagou nota de B'; end if;
  begin
    insert into public.invest_notas (user_id, dia, texto) values ('00000000-0000-4000-8000-00000000ea01', date '2026-12-05', 'forjada');
    raise exception 'FALHOU: pessoa gravou nota';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.invest_notas set texto = 'x';
    raise exception 'FALHOU: pessoa alterou nota';
  exception when insufficient_privilege then null;
  end;
  delete from public.invest_notas where id = '00000000-0000-4000-8000-00000000ea11';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FALHOU: A não apagou a própria nota'; end if;
  raise notice 'ok - invest_notas: isolamento, sem escrita, exclusão própria';
end $$;

reset role;
delete from auth.users where id = '00000000-0000-4000-8000-00000000eb01';
do $$ begin
  if exists (select 1 from public.invest_notas where user_id = '00000000-0000-4000-8000-00000000eb01') then raise exception 'FALHOU: cascata'; end if;
  raise notice 'ok - invest_notas: cascata ao apagar a conta';
end $$;
rollback;
\echo 'Nota diária de investimentos: testes SQL passaram'
