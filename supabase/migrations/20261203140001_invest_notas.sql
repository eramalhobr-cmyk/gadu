-- Investimentos · nota diária por IA (pedido e ok de custo do Eduardo, 03/12/2026: versão com debate de analistas).
-- Migração ADITIVA: cria UMA tabela nova. Nenhuma tabela existente muda. Sem função, trigger nem objeto no schema private.
--
--   invest_notas  uma nota por pessoa por dia útil: o texto final do "gestor" e o que cada analista disse (analistas),
--                 escritos pelo agendador /api/cron/invest-nota a partir das sugestões de hoje (ações e fundos da pessoa).
--
-- Quem grava é só o servidor (agendador, chave de serviço), depois de reservar e liquidar o custo no orçamento de IA.
-- A pessoa só lê e apaga as próprias notas: sem INSERT e sem UPDATE para authenticated (não consegue forjar uma nota).
-- Como não há escrita pela pessoa, não há políticas S-05 (nada a bloquear); apagar continua permitido.
-- O app funciona antes da migração: sem a tabela, a rota responde 503 "indisponivel" e a tela não mostra a nota.
--
-- Rollback (apaga só as notas; nada mais depende dela):
--   drop table public.invest_notas;
-- ou, sem apagar dados: INVESTIMENTOS_NOTA_ENABLED=0 na Vercel (para também o custo).

create table public.invest_notas (
  id uuid primary key default gen_random_uuid(),
  user_id uuid not null references auth.users (id) on delete cascade,
  dia date not null,
  texto text not null check (char_length(texto) between 1 and 1500),
  -- [{"id": "tecnico", "nome": "Técnico", "texto": "..."}, ...]; até 16 KB.
  analistas jsonb not null default '[]'::jsonb check (jsonb_typeof(analistas) = 'array' and pg_column_size(analistas) <= 16384),
  itens int not null default 0 check (itens between 0 and 100),
  custo_usd numeric(10, 6) not null default 0 check (custo_usd >= 0),
  created_at timestamptz not null default now(),
  constraint invest_notas_dia_por_pessoa unique (user_id, dia)
);

alter table public.invest_notas enable row level security;

revoke all on public.invest_notas from public, anon, authenticated;
grant select, delete on public.invest_notas to authenticated;

create policy invest_notas_select on public.invest_notas for select to authenticated using (user_id = (select auth.uid()));
create policy invest_notas_delete on public.invest_notas for delete to authenticated using (user_id = (select auth.uid()));
