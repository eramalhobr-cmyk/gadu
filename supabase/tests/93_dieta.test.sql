-- Dieta, migração 20261202120001. Dados fictícios.
-- Testa: RLS e grants das 9 tabelas, checks principais, pasta própria das fotos, S-05, cascata e o tipo 'vision' no orçamento.
begin;
insert into auth.users (id, email) values
  ('00000000-0000-4000-8000-00000000da01', 'dieta-a@teste.local'),
  ('00000000-0000-4000-8000-00000000db01', 'dieta-b@teste.local');

insert into public.dieta_perfil (user_id, remedio, dose_mg, dia_semana) values
  ('00000000-0000-4000-8000-00000000da01', 'tirzepatida', 2.5, 1),
  ('00000000-0000-4000-8000-00000000db01', 'semaglutida', 0.25, 3);
insert into public.dieta_doses (user_id, dose_mg, local) values
  ('00000000-0000-4000-8000-00000000da01', 2.5, 'abdomen_esq'),
  ('00000000-0000-4000-8000-00000000db01', 0.25, 'coxa_dir');
insert into public.dieta_refeicoes (user_id, refeicao, descricao, proteina_g) values
  ('00000000-0000-4000-8000-00000000da01', 'almoco', 'Frango com salada', 35),
  ('00000000-0000-4000-8000-00000000db01', 'jantar', 'Omelete', 18);

do $$
declare t text;
begin
  foreach t in array array['dieta_perfil', 'dieta_doses', 'dieta_estoque', 'dieta_medidas', 'dieta_fotos', 'dieta_refeicoes', 'dieta_agua', 'dieta_sintomas', 'dieta_atividades'] loop
    if not (select relrowsecurity from pg_class where oid = ('public.' || t)::regclass) then raise exception 'FALHOU: RLS desligado em %', t; end if;
    if has_table_privilege('anon', 'public.' || t, 'SELECT') or has_table_privilege('anon', 'public.' || t, 'INSERT') then raise exception 'FALHOU: anon tem acesso a %', t; end if;
    if (select count(*) from pg_policies where tablename = t and permissive = 'RESTRICTIVE') <> 2 then raise exception 'FALHOU: faltam as restritivas do S-05 em %', t; end if;
    if (select count(*) from pg_policies where tablename = t and permissive = 'PERMISSIVE') <> 4 then raise exception 'FALHOU: % deveria ter 4 políticas permissivas', t; end if;
    if exists (select 1 from pg_policies where tablename = t and permissive = 'PERMISSIVE'
               and coalesce(qual, '') not like '%auth.uid()%' and coalesce(with_check, '') not like '%auth.uid()%') then
      raise exception 'FALHOU: política sem auth.uid() em %', t;
    end if;
  end loop;
  raise notice 'ok - dieta: 9 tabelas com RLS, grants mínimos e S-05';
end $$;

-- Checks
do $$
declare u uuid := '00000000-0000-4000-8000-00000000da01';
begin
  begin insert into public.dieta_doses (user_id, dose_mg) values (u, 0); raise exception 'FALHOU: dose zero'; exception when check_violation then null; end;
  begin insert into public.dieta_doses (user_id, dose_mg, local) values (u, 5, 'nadega'); raise exception 'FALHOU: local inválido'; exception when check_violation then null; end;
  begin insert into public.dieta_medidas (user_id) values (u); raise exception 'FALHOU: medida vazia'; exception when check_violation then null; end;
  begin insert into public.dieta_medidas (user_id, peso_kg) values (u, 5); raise exception 'FALHOU: peso absurdo'; exception when check_violation then null; end;
  begin insert into public.dieta_agua (user_id, ml) values (u, 0); raise exception 'FALHOU: água zero'; exception when check_violation then null; end;
  begin insert into public.dieta_sintomas (user_id, sintoma, intensidade) values (u, 'nausea', 4); raise exception 'FALHOU: intensidade 4'; exception when check_violation then null; end;
  begin insert into public.dieta_refeicoes (user_id, refeicao, descricao) values (u, 'brunch', 'x'); raise exception 'FALHOU: refeição inválida'; exception when check_violation then null; end;
  begin insert into public.dieta_refeicoes (user_id, refeicao, descricao) values (u, 'cafe', ' x'); raise exception 'FALHOU: descrição com espaço'; exception when check_violation then null; end;
  begin insert into public.dieta_perfil (user_id, remedio) values ('00000000-0000-4000-8000-00000000da01', 'outro'); raise exception 'FALHOU: perfil repetido'; exception when unique_violation then null; end;
  -- Foto: o caminho precisa ficar na pasta da própria pessoa
  begin
    insert into public.dieta_fotos (user_id, caminho) values (u, '00000000-0000-4000-8000-00000000db01/00000000-0000-4000-8000-000000000001.jpg');
    raise exception 'FALHOU: foto fora da pasta própria';
  exception when check_violation then null;
  end;
  begin insert into public.dieta_fotos (user_id, caminho) values (u, u || '/../x.jpg'); raise exception 'FALHOU: caminho com ..'; exception when check_violation then null; end;
  raise notice 'ok - dieta: checks de valores e pasta própria das fotos';
end $$;

set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000da01', true);
do $$
declare n int;
begin
  if (select count(*) from public.dieta_perfil) <> 1 then raise exception 'FALHOU: A só lê o próprio perfil'; end if;
  if (select count(*) from public.dieta_doses) <> 1 then raise exception 'FALHOU: A só lê as próprias doses'; end if;
  if (select count(*) from public.dieta_refeicoes) <> 1 then raise exception 'FALHOU: A só lê as próprias refeições'; end if;
  update public.dieta_refeicoes set proteina_g = 1 where user_id = '00000000-0000-4000-8000-00000000db01';
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: A alterou refeição de B'; end if;
  begin
    insert into public.dieta_agua (user_id, ml) values ('00000000-0000-4000-8000-00000000db01', 200);
    raise exception 'FALHOU: A gravou água para B';
  exception when insufficient_privilege then null;
  end;
  begin
    update public.dieta_doses set user_id = '00000000-0000-4000-8000-00000000db01';
    raise exception 'FALHOU: A passou a dose para B';
  exception when insufficient_privilege then null;
  end;
  insert into public.dieta_agua (ml) values (300);
  if (select user_id from public.dieta_agua) <> '00000000-0000-4000-8000-00000000da01' then raise exception 'FALHOU: user_id padrão'; end if;
  raise notice 'ok - dieta: isolamento entre pessoas e dono padrão';
end $$;
reset role;

-- S-05: bloqueada não grava, mas lê e apaga o que é dela
insert into public.members (user_id, access) values ('00000000-0000-4000-8000-00000000da01', 'blocked');
set local role authenticated;
select set_config('request.jwt.claim.sub', '00000000-0000-4000-8000-00000000da01', true);
do $$
declare n int;
begin
  begin insert into public.dieta_agua (ml) values (100); raise exception 'FALHOU: bloqueada gravou água'; exception when insufficient_privilege then null; end;
  update public.dieta_perfil set dose_mg = 5;
  get diagnostics n = row_count;
  if n <> 0 then raise exception 'FALHOU: bloqueada mudou o perfil'; end if;
  if (select count(*) from public.dieta_doses) <> 1 then raise exception 'FALHOU: bloqueada deveria ler as próprias doses'; end if;
  delete from public.dieta_doses;
  get diagnostics n = row_count;
  if n <> 1 then raise exception 'FALHOU: bloqueada precisa poder apagar os próprios dados'; end if;
  raise notice 'ok - dieta: S-05 (bloqueada não grava, lê e apaga)';
end $$;
reset role;

-- Orçamento: 'vision' aceito; tipo desconhecido recusado
do $$
declare r jsonb;
begin
  r := public.server_reserve_ai_budget('00000000-0000-4000-8000-00000000db01', 'vision', 0.01);
  if (r ->> 'allowed') is distinct from 'true' then raise exception 'FALHOU: vision deveria reservar (%)', r; end if;
  r := public.server_reserve_ai_budget('00000000-0000-4000-8000-00000000db01', 'foto', 0.01);
  if (r ->> 'reason') is distinct from 'invalid' then raise exception 'FALHOU: tipo desconhecido deveria ser recusado (%)', r; end if;
  if has_function_privilege('authenticated', 'public.server_reserve_ai_budget(uuid, text, numeric)', 'EXECUTE') then raise exception 'FALHOU: authenticated executa a reserva'; end if;
  raise notice 'ok - dieta: orçamento aceita vision só pelo servidor';
end $$;

-- Cascata: apagar a pessoa apaga a Dieta dela
delete from auth.users where id = '00000000-0000-4000-8000-00000000da01';
do $$ begin
  if (select count(*) from public.dieta_perfil where user_id = '00000000-0000-4000-8000-00000000da01') <> 0 then raise exception 'FALHOU: cascata perfil'; end if;
  if (select count(*) from public.dieta_refeicoes where user_id = '00000000-0000-4000-8000-00000000da01') <> 0 then raise exception 'FALHOU: cascata refeições'; end if;
  if (select count(*) from public.dieta_doses where user_id = '00000000-0000-4000-8000-00000000db01') <> 1 then raise exception 'FALHOU: dados de B mexidos'; end if;
end $$;
rollback;
\echo 'Dieta: testes SQL passaram'
