-- Teto mensal de IA por pessoa, editável pelo administrador (30/11/2026, aprovado pelo Eduardo).
-- Aditiva: só cria duas funções do servidor. private.user_budget (migração 20261113140001) já existe e já é
-- lida por server_reserve_ai_budget; nada muda nas tabelas nem nas funções de reserva.
-- Só o service_role (rotas de admin no servidor) executa; authenticated e anon não.
-- Rollback: drop function public.server_budget_limits(uuid[]); drop function public.server_set_user_budget(uuid, numeric);
-- (os tetos próprios gravados continuam em private.user_budget e seguem valendo na reserva).

-- Teto de cada pessoa pedida: o próprio, se houver; senão o padrão da política; sem política, 0.
create function public.server_budget_limits(p_users uuid[])
returns table (user_id uuid, monthly_limit_usd numeric, custom boolean)
language sql stable security definer set search_path = ''
as $$
  select u.id, coalesce(b.monthly_limit_usd, p.monthly_limit_usd, 0), b.user_id is not null
  from unnest(p_users) as u(id)
  left join private.budget_policy p on p.id
  left join private.user_budget b on b.user_id = u.id;
$$;
revoke execute on function public.server_budget_limits(uuid[]) from public, anon, authenticated;
grant execute on function public.server_budget_limits(uuid[]) to service_role;

-- Define o teto próprio (US$ 0 a 1000, 2 casas) ou, com null, apaga e a pessoa volta ao padrão.
create function public.server_set_user_budget(p_user uuid, p_limit numeric)
returns void
language plpgsql volatile security definer set search_path = ''
as $$
begin
  if p_user is null then
    raise exception 'pessoa obrigatória' using errcode = '22023';
  end if;
  if p_limit is null then
    delete from private.user_budget where user_id = p_user;
  elsif p_limit = 'NaN'::numeric or p_limit < 0 or p_limit > 1000 then
    raise exception 'teto fora do intervalo' using errcode = '22023';
  else
    insert into private.user_budget (user_id, monthly_limit_usd, updated_at)
    values (p_user, round(p_limit, 2), now())
    on conflict (user_id) do update set monthly_limit_usd = excluded.monthly_limit_usd, updated_at = now();
  end if;
end;
$$;
revoke execute on function public.server_set_user_budget(uuid, numeric) from public, anon, authenticated;
grant execute on function public.server_set_user_budget(uuid, numeric) to service_role;
