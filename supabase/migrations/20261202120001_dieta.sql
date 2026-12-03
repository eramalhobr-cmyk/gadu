-- Dieta (acompanhamento de quem usa remédio GLP-1, como tirzepatida ou semaglutida). Aprovado pelo Eduardo em 02/12/2026.
-- Migração ADITIVA: cria 9 tabelas novas, um bucket privado de fotos e acrescenta o tipo 'vision' ao orçamento de IA.
-- Nenhuma tabela existente perde coluna ou dado. Nada é semeado: a Dieta começa vazia e só existe para quem liga
-- (a linha em dieta_perfil é o "liguei a Dieta"; sem ela, a tela mostra só o começo).
--
--   dieta_perfil      uma linha por pessoa: remédio, dose atual, dia e hora do lembrete, altura e metas do dia.
--   dieta_doses       cada aplicação (ou comprimido): quando, quantos mg e o local (rodízio).
--   dieta_estoque     compras de canetas ou caixas: quantas doses vieram e quanto custou (reposição e custo).
--   dieta_medidas     peso e medidas do corpo por dia.
--   dieta_fotos       fotos de antes e depois (o arquivo fica no bucket privado dieta-fotos, pasta = id da pessoa).
--   dieta_refeicoes   o que a pessoa comeu, com calorias, proteína, carboidrato, gordura e fibra (estimados ou digitados).
--   dieta_agua        cada copo ou garrafa, em ml.
--   dieta_sintomas    efeitos colaterais com intensidade (1 leve, 2 moderado, 3 forte).
--   dieta_atividades  exercício registrado à mão (Health Connect e Apple Health ficam para depois).
--
-- Dado de saúde é sensível (LGPD): só a própria pessoa lê e grava (user_id da sessão, RLS ligado, nada para anon).
-- S-05: conta bloqueada não insere nem altera (apagar continua permitido, como nas outras tabelas).
-- Interruptor sem deploy: DIETA_ENABLED=0 na Vercel esconde a tela e desliga as rotas, o bloco do chat e as ações.
--
-- Rollback (apaga só a Dieta; nada mais depende dela):
--   drop table public.dieta_atividades, public.dieta_sintomas, public.dieta_agua, public.dieta_refeicoes,
--     public.dieta_fotos, public.dieta_medidas, public.dieta_estoque, public.dieta_doses, public.dieta_perfil;
--   delete from storage.objects where bucket_id = 'dieta-fotos'; delete from storage.buckets where id = 'dieta-fotos';
--   e reaplicar a função server_reserve_ai_budget da migração 20261130150001 (sem 'vision').

-- ---------------------------------------------------------------------------------------------------------
-- 1. Tabelas
-- ---------------------------------------------------------------------------------------------------------
create table public.dieta_perfil (
  user_id uuid primary key default auth.uid() references auth.users (id) on delete cascade,
  remedio text not null check (remedio in ('tirzepatida', 'semaglutida', 'liraglutida', 'outro')),
  nome_comercial text check (nome_comercial is null or (nome_comercial = btrim(nome_comercial) and char_length(nome_comercial) between 1 and 40)),
  manipulado boolean not null default false,
  via text not null default 'injecao' check (via in ('injecao', 'oral')),
  frequencia text not null default 'semanal' check (frequencia in ('semanal', 'diaria')),
  dose_mg numeric(5,2) check (dose_mg is null or (dose_mg > 0 and dose_mg <= 100)),
  dia_semana smallint check (dia_semana is null or dia_semana between 0 and 6),
  hora_lembrete time,
  lembrete_ativo boolean not null default true,
  inicio date,
  altura_cm numeric(5,1) check (altura_cm is null or altura_cm between 90 and 250),
  peso_inicial_kg numeric(5,1) check (peso_inicial_kg is null or peso_inicial_kg between 25 and 400),
  peso_meta_kg numeric(5,1) check (peso_meta_kg is null or peso_meta_kg between 25 and 400),
  proteina_g_kg numeric(3,1) not null default 1.2 check (proteina_g_kg between 0.5 and 3),
  agua_ml_meta integer not null default 2000 check (agua_ml_meta between 500 and 6000),
  fibra_g_meta integer not null default 25 check (fibra_g_meta between 5 and 80),
  calorias_meta integer check (calorias_meta is null or calorias_meta between 600 and 6000),
  medico text check (medico is null or (medico = btrim(medico) and char_length(medico) between 1 and 80)),
  ultimo_lembrete date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.dieta_doses (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  aplicada_em timestamptz not null default now(),
  dose_mg numeric(5,2) not null check (dose_mg > 0 and dose_mg <= 100),
  local text check (local is null or local in ('abdomen_esq', 'abdomen_dir', 'coxa_esq', 'coxa_dir', 'braco_esq', 'braco_dir')),
  observacao text check (observacao is null or char_length(observacao) <= 200),
  created_at timestamptz not null default now()
);
create index dieta_doses_user_data on public.dieta_doses (user_id, aplicada_em desc);

create table public.dieta_estoque (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  comprado_em date not null default current_date,
  doses integer not null check (doses between 1 and 60),
  dose_mg numeric(5,2) check (dose_mg is null or (dose_mg > 0 and dose_mg <= 100)),
  preco numeric(10,2) check (preco is null or (preco >= 0 and preco <= 100000)),
  descricao text check (descricao is null or (descricao = btrim(descricao) and char_length(descricao) between 1 and 60)),
  created_at timestamptz not null default now()
);
create index dieta_estoque_user_data on public.dieta_estoque (user_id, comprado_em desc);

create table public.dieta_medidas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  medido_em date not null default current_date,
  peso_kg numeric(5,1) check (peso_kg is null or peso_kg between 25 and 400),
  cintura_cm numeric(5,1) check (cintura_cm is null or cintura_cm between 30 and 250),
  quadril_cm numeric(5,1) check (quadril_cm is null or quadril_cm between 30 and 250),
  peito_cm numeric(5,1) check (peito_cm is null or peito_cm between 30 and 250),
  braco_cm numeric(5,1) check (braco_cm is null or braco_cm between 10 and 100),
  coxa_cm numeric(5,1) check (coxa_cm is null or coxa_cm between 20 and 150),
  created_at timestamptz not null default now(),
  constraint dieta_medidas_algum_valor check (num_nonnulls(peso_kg, cintura_cm, quadril_cm, peito_cm, braco_cm, coxa_cm) > 0)
);
create index dieta_medidas_user_data on public.dieta_medidas (user_id, medido_em desc);

create table public.dieta_fotos (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  tirada_em date not null default current_date,
  angulo text not null default 'frente' check (angulo in ('frente', 'lado', 'costas')),
  caminho text not null check (caminho ~ '^[0-9a-f-]{36}/[0-9a-f-]{36}\.jpg$'),
  created_at timestamptz not null default now(),
  -- O arquivo mora na pasta da própria pessoa: o caminho sempre começa pelo user_id.
  constraint dieta_fotos_pasta_propria check (split_part(caminho, '/', 1) = user_id::text),
  constraint dieta_fotos_caminho_unico unique (caminho)
);
create index dieta_fotos_user_data on public.dieta_fotos (user_id, tirada_em desc);

create table public.dieta_refeicoes (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  comido_em timestamptz not null default now(),
  refeicao text not null check (refeicao in ('cafe', 'almoco', 'lanche', 'jantar', 'ceia')),
  descricao text not null check (descricao = btrim(descricao) and char_length(descricao) between 1 and 200),
  calorias integer check (calorias is null or calorias between 0 and 5000),
  proteina_g numeric(5,1) check (proteina_g is null or proteina_g between 0 and 400),
  carbo_g numeric(5,1) check (carbo_g is null or carbo_g between 0 and 800),
  gordura_g numeric(5,1) check (gordura_g is null or gordura_g between 0 and 400),
  fibra_g numeric(5,1) check (fibra_g is null or fibra_g between 0 and 150),
  origem text not null default 'manual' check (origem in ('foto', 'texto', 'voz', 'favorito', 'manual')),
  favorito boolean not null default false,
  created_at timestamptz not null default now()
);
create index dieta_refeicoes_user_data on public.dieta_refeicoes (user_id, comido_em desc);

create table public.dieta_agua (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  bebido_em timestamptz not null default now(),
  ml integer not null check (ml between 10 and 3000),
  created_at timestamptz not null default now()
);
create index dieta_agua_user_data on public.dieta_agua (user_id, bebido_em desc);

create table public.dieta_sintomas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  sentido_em timestamptz not null default now(),
  sintoma text not null check (sintoma in ('nausea', 'vomito', 'diarreia', 'prisao_ventre', 'azia', 'dor_abdominal', 'cansaco', 'dor_cabeca', 'tontura', 'falta_apetite', 'reacao_local', 'outro')),
  intensidade smallint not null default 1 check (intensidade between 1 and 3),
  observacao text check (observacao is null or char_length(observacao) <= 200),
  created_at timestamptz not null default now()
);
create index dieta_sintomas_user_data on public.dieta_sintomas (user_id, sentido_em desc);

create table public.dieta_atividades (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null default auth.uid() references auth.users (id) on delete cascade,
  feito_em timestamptz not null default now(),
  tipo text not null check (tipo in ('caminhada', 'corrida', 'musculacao', 'bicicleta', 'natacao', 'danca', 'outro')),
  minutos integer not null check (minutos between 1 and 600),
  intensidade smallint not null default 2 check (intensidade between 1 and 3),
  observacao text check (observacao is null or char_length(observacao) <= 200),
  created_at timestamptz not null default now()
);
create index dieta_atividades_user_data on public.dieta_atividades (user_id, feito_em desc);

-- ---------------------------------------------------------------------------------------------------------
-- 2. Acesso: só a própria pessoa. RLS com (select auth.uid()); S-05 com can_write() (restritivas de insert e update).
-- ---------------------------------------------------------------------------------------------------------
do $$
declare t text;
begin
  foreach t in array array['dieta_perfil', 'dieta_doses', 'dieta_estoque', 'dieta_medidas', 'dieta_fotos', 'dieta_refeicoes', 'dieta_agua', 'dieta_sintomas', 'dieta_atividades'] loop
    execute format('alter table public.%I enable row level security', t);
    execute format('revoke all on public.%I from public, anon, authenticated', t);
    execute format('grant select, insert, update, delete on public.%I to authenticated', t);
    execute format('create policy %I on public.%I for select to authenticated using (user_id = (select auth.uid()))', t || '_select', t);
    execute format('create policy %I on public.%I for insert to authenticated with check (user_id = (select auth.uid()))', t || '_insert', t);
    execute format('create policy %I on public.%I for update to authenticated using (user_id = (select auth.uid())) with check (user_id = (select auth.uid()))', t || '_update', t);
    execute format('create policy %I on public.%I for delete to authenticated using (user_id = (select auth.uid()))', t || '_delete', t);
    execute format('create policy %I on public.%I as restrictive for insert to authenticated with check ((select public.can_write()))', t || '_ativo_insert', t);
    execute format('create policy %I on public.%I as restrictive for update to authenticated using ((select public.can_write())) with check ((select public.can_write()))', t || '_ativo_update', t);
  end loop;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 3. Fotos: bucket PRIVADO (sem link público). Cada pessoa só lê, envia e apaga na própria pasta ({user_id}/...).
-- O app abre as fotos por link assinado de curta duração. Em bancos sem o Storage (teste local), esta parte é pulada.
-- ---------------------------------------------------------------------------------------------------------
do $$
begin
  if to_regclass('storage.buckets') is null or to_regclass('storage.objects') is null then
    raise notice 'Storage ausente: bucket dieta-fotos não criado (banco de teste)';
    return;
  end if;
  insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
  values ('dieta-fotos', 'dieta-fotos', false, 3145728, array['image/jpeg'])
  on conflict (id) do update set public = false, file_size_limit = 3145728, allowed_mime_types = array['image/jpeg'];

  execute $p$create policy dieta_fotos_obj_select on storage.objects for select to authenticated
    using (bucket_id = 'dieta-fotos' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
  execute $p$create policy dieta_fotos_obj_insert on storage.objects for insert to authenticated
    with check (bucket_id = 'dieta-fotos' and (storage.foldername(name))[1] = (select auth.uid())::text and (select public.can_write()))$p$;
  execute $p$create policy dieta_fotos_obj_delete on storage.objects for delete to authenticated
    using (bucket_id = 'dieta-fotos' and (storage.foldername(name))[1] = (select auth.uid())::text)$p$;
end $$;

-- ---------------------------------------------------------------------------------------------------------
-- 4. Orçamento de IA: tipo 'vision' (estimar a refeição pela foto do prato)
-- ---------------------------------------------------------------------------------------------------------
alter table public.usage_events drop constraint if exists usage_events_kind_check;
alter table public.usage_events add constraint usage_events_kind_check check (kind in ('chat', 'summary', 'import', 'transcribe', 'speech', 'embed', 'vision'));

alter table public.ai_reservations drop constraint if exists ai_reservations_kind_check;
alter table public.ai_reservations add constraint ai_reservations_kind_check check (kind in ('chat', 'summary', 'import', 'transcribe', 'speech', 'embed', 'vision'));

-- Mesma função da migração 20261130150001 (corpo idêntico), com 'vision' na lista de tipos.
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
  if p_kind is null or p_kind not in ('chat', 'summary', 'import', 'transcribe', 'speech', 'embed', 'vision') then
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
