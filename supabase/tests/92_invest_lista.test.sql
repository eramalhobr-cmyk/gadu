-- Minha lista (Investimentos), migração 20261130130001. Dados fictícios.
-- Testa: isolamento entre pessoas, formato do código, mercado gerado, nome, repetição, grants, S-05 e cascata.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-000000009a01', 'invest-a@teste.local'),
  ('00000000-0000-4000-8000-000000009b01', 'invest-b@teste.local');

insert into public.invest_lista (id, user_id, ticker, nome) values
  ('00000000-0000-4000-8000-000000009a11', '00000000-0000-4000-8000-000000009a01', 'PETR4', 'Petrobras'),
  ('00000000-0000-4000-8000-000000009b11', '00000000-0000-4000-8000-000000009b01', 'NVDA', 'Nvidia');

do $$
begin
  if (select mercado from public.invest_lista where id = '00000000-0000-4000-8000-000000009a11') <> 'B3' then raise exception 'FALHOU: PETR4 deveria ser B3'; end if;
  if (select mercado from public.invest_lista where id = '00000000-0000-4000-8000-000000009b11') <> 'EUA' then raise exception 'FALHOU: NVDA deveria ser EUA'; end if;
  if has_table_privilege('anon', 'public.invest_lista', 'SELECT') or has_table_privilege('anon', 'public.invest_lista', 'INSERT') then raise exception 'FALHOU: anon tem acesso'; end if;
  if has_table_privilege('authenticated', 'public.invest_lista', 'UPDATE') then raise exception 'FALHOU: authenticated não deveria ter UPDATE'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.invest_lista'::regclass) then raise exception 'FALHOU: RLS desligado'; end if;
  if (select count(*) from pg_policies where tablename = 'invest_lista' and permissive = 'RESTRICTIVE') <> 2 then raise exception 'FALHOU: faltam as políticas restritivas do S-05'; end if;
  if exists (select 1 from pg_policies where tablename = 'invest_lista' and qual not like '%auth.uid()%' and permissive = 'PERMISSIVE' and cmd <> 'INSERT') then raise exception 'FALHOU: política sem auth.uid()'; end if;
  raise notice 'ok - invest_lista: mercado gerado, grants mínimos, RLS e S-05';
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009a01', true);

do $$
declare n int;
begin
  if (select count(*) from public.invest_lista) <> 1 then raise exception 'FALHOU: A só pode ler a própria lista'; end if;

  delete from public.invest_lista where id = '00000000-0000-4000-8000-000000009b11';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: A apagou papel de B'; end if;

  begin
    update public.invest_lista set nome = 'x' where id = '00000000-0000-4000-8000-000000009a11';
    raise exception 'FALHOU: UPDATE deveria ser recusado';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.invest_lista (user_id, ticker, nome) values ('00000000-0000-4000-8000-000000009b01', 'VALE3', 'Vale');
    raise exception 'FALHOU: A criou papel para B';
  exception when insufficient_privilege then null;
  end;

  begin
    insert into public.invest_lista (ticker, nome) values ('PETR4', 'Petrobras');
    raise exception 'FALHOU: aceitou papel repetido';
  exception when unique_violation then null;
  end;

  -- user_id padrão = auth.uid()
  insert into public.invest_lista (ticker, nome) values ('BRK-B', 'Berkshire Hathaway');
  if (select user_id from public.invest_lista where ticker = 'BRK-B') <> '00000000-0000-4000-8000-000000009a01' then raise exception 'FALHOU: user_id padrão'; end if;
  -- B pode ter o mesmo papel que A
  if (select count(*) from public.invest_lista where ticker = 'NVDA') <> 0 then raise exception 'FALHOU: A vê NVDA de B'; end if;
  insert into public.invest_lista (ticker, nome) values ('NVDA', 'Nvidia');
  insert into public.invest_lista (ticker, nome) values ('BPAC11', 'BTG Pactual');

  delete from public.invest_lista where ticker = 'BRK-B';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FALHOU: A não apaga o próprio papel'; end if;
  raise notice 'ok - invest_lista: isolamento entre pessoas, repetição e padrão do dono';
end $$;

-- Checks de formato e de nome
do $$
declare t text; nomes text[] := array[' Nome', 'Nome ', ''];
begin
  foreach t in array array['petr4', 'PETRO4', 'PETR444', '^BVSP', 'PETR4.SA', 'ABCDEF', 'A1', 'BRK-', 'X Y', ''] loop
    begin
      insert into public.invest_lista (ticker, nome) values (t, 'Teste');
      raise exception 'FALHOU: aceitou o código %', t;
    exception when check_violation then null;
    end;
  end loop;
  foreach t in array nomes || repeat('a', 81) loop
    begin
      insert into public.invest_lista (ticker, nome) values ('ITUB4', t);
      raise exception 'FALHOU: aceitou o nome "%"', t;
    exception when check_violation then null;
    end;
  end loop;
  raise notice 'ok - invest_lista: checks de código e de nome';
end $$;

reset role;
set local role anon;
do $$
begin
  begin
    perform 1 from public.invest_lista;
    raise exception 'FALHOU: anon leu a lista';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- S-05: bloqueada não insere, mas lê e apaga o que é dela
insert into public.members (user_id, access) values ('00000000-0000-4000-8000-000000009a01', 'blocked');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-000000009a01', true);
do $$
declare n int;
begin
  begin
    insert into public.invest_lista (ticker, nome) values ('WEGE3', 'WEG');
    raise exception 'FALHOU: bloqueada incluiu papel';
  exception when insufficient_privilege then null;
  end;
  if (select count(*) from public.invest_lista) <> 3 then raise exception 'FALHOU: bloqueada deveria ler os próprios 3 papéis'; end if;
  delete from public.invest_lista where ticker = 'NVDA';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FALHOU: bloqueada precisa poder apagar os próprios dados'; end if;
  raise notice 'ok - invest_lista: S-05 (bloqueada não inclui, lê e apaga)';
end $$;
reset role;

-- Cascata: apagar a pessoa apaga a lista dela
delete from auth.users where id = '00000000-0000-4000-8000-000000009a01';
do $$ begin
  if (select count(*) from public.invest_lista where user_id = '00000000-0000-4000-8000-000000009a01') <> 0 then raise exception 'FALHOU: cascata'; end if;
  if (select count(*) from public.invest_lista where user_id = '00000000-0000-4000-8000-000000009b01') <> 1 then raise exception 'FALHOU: lista de B mexida'; end if;
end $$;
rollback;
\echo 'Minha lista (Investimentos): testes SQL passaram'
