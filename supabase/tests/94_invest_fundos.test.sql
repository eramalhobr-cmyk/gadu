-- Meus fundos (Investimentos), migração 20261203120001. Dados fictícios.
-- Testa: isolamento entre pessoas, CNPJ, nome, classe, cotas só pelo servidor (grant por coluna, sem UPDATE), S-05 e cascata.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000fa01', 'fundos-a@teste.local'),
  ('00000000-0000-4000-8000-00000000fb01', 'fundos-b@teste.local');

insert into public.invest_fundos (id, user_id, cnpj, nome, classe, cotas) values
  ('00000000-0000-4000-8000-00000000fa11', '00000000-0000-4000-8000-00000000fa01', '11111111000111', 'FUNDO SINTETICO RENDA FIXA', 'renda_fixa', '[["2026-12-01", 1.5, 1000, 0, 10]]'),
  ('00000000-0000-4000-8000-00000000fb11', '00000000-0000-4000-8000-00000000fb01', '22222222000122', 'FUNDO SINTETICO ACOES', 'acoes', '[]');

do $$
begin
  if has_table_privilege('anon', 'public.invest_fundos', 'SELECT') or has_table_privilege('anon', 'public.invest_fundos', 'INSERT') then raise exception 'FALHOU: anon tem acesso'; end if;
  if has_table_privilege('authenticated', 'public.invest_fundos', 'UPDATE') then raise exception 'FALHOU: authenticated não deveria ter UPDATE'; end if;
  if has_column_privilege('authenticated', 'public.invest_fundos', 'cotas', 'INSERT') then raise exception 'FALHOU: authenticated não pode inserir cotas'; end if;
  if has_column_privilege('authenticated', 'public.invest_fundos', 'atualizado_em', 'INSERT') then raise exception 'FALHOU: authenticated não pode inserir atualizado_em'; end if;
  if not has_column_privilege('authenticated', 'public.invest_fundos', 'cnpj', 'INSERT') then raise exception 'FALHOU: authenticated precisa inserir o CNPJ'; end if;
  if not (select relrowsecurity from pg_class where oid = 'public.invest_fundos'::regclass) then raise exception 'FALHOU: RLS desligado'; end if;
  if (select count(*) from pg_policies where tablename = 'invest_fundos' and permissive = 'RESTRICTIVE') <> 2 then raise exception 'FALHOU: faltam as políticas restritivas do S-05'; end if;
  if exists (select 1 from pg_policies where tablename = 'invest_fundos' and qual not like '%auth.uid()%' and permissive = 'PERMISSIVE' and cmd <> 'INSERT') then raise exception 'FALHOU: política sem auth.uid()'; end if;
  raise notice 'ok - invest_fundos: grants mínimos, RLS e S-05';
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fa01', true);

do $$
declare n int;
begin
  if (select count(*) from public.invest_fundos) <> 1 then raise exception 'FALHOU: A só pode ler os próprios fundos'; end if;
  delete from public.invest_fundos where id = '00000000-0000-4000-8000-00000000fb11';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: A apagou fundo de B'; end if;
  begin
    update public.invest_fundos set cotas = '[]' where id = '00000000-0000-4000-8000-00000000fa11';
    raise exception 'FALHOU: UPDATE deveria ser recusado';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.invest_fundos (cnpj, nome, cotas) values ('33333333000133', 'FUNDO X', '[["2026-12-01", 99, 1, 0, 1]]');
    raise exception 'FALHOU: aceitou cotas vindas da pessoa';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.invest_fundos (user_id, cnpj, nome) values ('00000000-0000-4000-8000-00000000fb01', '33333333000133', 'FUNDO X');
    raise exception 'FALHOU: A criou fundo para B';
  exception when insufficient_privilege then null;
  end;
  begin
    insert into public.invest_fundos (cnpj, nome) values ('11111111000111', 'REPETIDO');
    raise exception 'FALHOU: aceitou fundo repetido';
  exception when unique_violation then null;
  end;
  insert into public.invest_fundos (cnpj, nome, classe) values ('22222222000122', 'FUNDO SINTETICO ACOES', 'acoes');
  if (select user_id from public.invest_fundos where cnpj = '22222222000122') <> '00000000-0000-4000-8000-00000000fa01' then raise exception 'FALHOU: user_id padrão'; end if;
  if (select cotas from public.invest_fundos where cnpj = '22222222000122') <> '[]'::jsonb then raise exception 'FALHOU: cotas padrão'; end if;
  raise notice 'ok - invest_fundos: isolamento, cotas só pelo servidor, repetição e dono padrão';
end $$;

do $$
declare t text;
begin
  foreach t in array array['1111111100011', '111111110001111', '11.111.111/0001-11', 'abcdefghijklmn', ''] loop
    begin
      insert into public.invest_fundos (cnpj, nome) values (t, 'Teste');
      raise exception 'FALHOU: aceitou o CNPJ %', t;
    exception when check_violation then null;
    end;
  end loop;
  foreach t in array array[' Nome', 'Nome ', '', repeat('a', 161)] loop
    begin
      insert into public.invest_fundos (cnpj, nome) values ('44444444000144', t);
      raise exception 'FALHOU: aceitou o nome "%"', t;
    exception when check_violation then null;
    end;
  end loop;
  begin
    insert into public.invest_fundos (cnpj, nome, classe) values ('44444444000144', 'Teste', 'cripto');
    raise exception 'FALHOU: aceitou classe inválida';
  exception when check_violation then null;
  end;
  raise notice 'ok - invest_fundos: checks de CNPJ, nome e classe';
end $$;
reset role;

-- O servidor (service_role) grava as cotas; histórico que não é lista é recusado.
set local role service_role;
do $$ begin
  update public.invest_fundos set cotas = '[["2026-12-02", 1.6, 1000, 0, 10]]', cotas_ate = '2026-12-02', atualizado_em = now() where id = '00000000-0000-4000-8000-00000000fa11';
  begin
    update public.invest_fundos set cotas = '{"x": 1}' where id = '00000000-0000-4000-8000-00000000fa11';
    raise exception 'FALHOU: aceitou cotas fora de lista';
  exception when check_violation then null;
  end;
  raise notice 'ok - invest_fundos: servidor grava as cotas';
end $$;
reset role;

set local role anon;
do $$ begin
  begin
    perform 1 from public.invest_fundos;
    raise exception 'FALHOU: anon leu os fundos';
  exception when insufficient_privilege then null;
  end;
end $$;
reset role;

-- S-05: bloqueada não insere, mas lê e apaga o que é dela
insert into public.members (user_id, access) values ('00000000-0000-4000-8000-00000000fa01', 'blocked');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000fa01', true);
do $$
declare n int;
begin
  begin
    insert into public.invest_fundos (cnpj, nome) values ('55555555000155', 'FUNDO Y');
    raise exception 'FALHOU: bloqueada incluiu fundo';
  exception when insufficient_privilege then null;
  end;
  if (select count(*) from public.invest_fundos) <> 2 then raise exception 'FALHOU: bloqueada deveria ler os próprios 2 fundos'; end if;
  delete from public.invest_fundos where cnpj = '22222222000122';
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FALHOU: bloqueada precisa poder apagar os próprios dados'; end if;
  raise notice 'ok - invest_fundos: S-05 (bloqueada não inclui, lê e apaga)';
end $$;
reset role;

delete from auth.users where id = '00000000-0000-4000-8000-00000000fa01';
do $$ begin
  if (select count(*) from public.invest_fundos where user_id = '00000000-0000-4000-8000-00000000fa01') <> 0 then raise exception 'FALHOU: cascata'; end if;
  if (select count(*) from public.invest_fundos where user_id = '00000000-0000-4000-8000-00000000fb01') <> 1 then raise exception 'FALHOU: fundos de B mexidos'; end if;
end $$;
rollback;
\echo 'Meus fundos (Investimentos): testes SQL passaram'
