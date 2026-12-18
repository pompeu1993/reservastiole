-- Tabela oficial de agendamentos e reservas — Restaurante Rancho do Tio Lé (Campos do Jordão, SP)
-- Migrada a partir da planilha Google Sheets (Contingência Agendamentos - Rancho do Tio Lé)

create table if not exists public.agendamentos (
  id bigint generated always as identity primary key,
  aba text not null,
  data_evento date not null,
  horario text not null default '?',
  horario_inicio_min integer,
  horario_fim_min integer,
  responsavel_grupo text not null,
  servico text not null default 'Almoço',
  pagantes_pax integer,
  criancas integer not null default 0,
  cortesias integer not null default 0,
  reembarque text not null default '?',
  forma_pagamento text,
  telefone_contato text,
  status text not null default 'Aguardando confirmação',
  cancelado boolean not null default false,
  observacoes text not null default '',
  origem text not null default 'whatsapp_ia',
  import_key text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  constraint agendamentos_responsavel_nonempty check (char_length(trim(responsavel_grupo)) > 0),
  constraint agendamentos_pagantes_nonneg check (pagantes_pax is null or pagantes_pax >= 0),
  constraint agendamentos_criancas_nonneg check (criancas >= 0),
  constraint agendamentos_cortesias_nonneg check (cortesias >= 0),
  constraint agendamentos_horario_inicio_range check (horario_inicio_min is null or (horario_inicio_min >= 0 and horario_inicio_min <= 1439)),
  constraint agendamentos_horario_fim_range check (horario_fim_min is null or (horario_fim_min >= 0 and horario_fim_min <= 1440)),
  constraint agendamentos_horario_interval_valid check (horario_inicio_min is null or horario_fim_min is null or horario_fim_min >= horario_inicio_min)
);

comment on table public.agendamentos is 'Agenda oficial de reservas e grupos do Restaurante Rancho do Tio Lé.';

-- Índices otimizados para consulta de disponibilidade por data/janela, filtro por aba e importação idempotente
create index if not exists agendamentos_data_ativo_idx
  on public.agendamentos (data_evento, horario_inicio_min)
  where not cancelado;

create index if not exists agendamentos_aba_data_idx
  on public.agendamentos (aba, data_evento);

create unique index if not exists agendamentos_import_key_uidx
  on public.agendamentos (import_key)
  where import_key is not null;

-- Trigger seguro (SECURITY INVOKER + search_path fixo) para manter updated_at
create or replace function public.set_agendamentos_updated_at()
returns trigger
language plpgsql
security invoker
set search_path = ''
as $$
begin
  new.updated_at := now();
  return new;
end;
$$;

drop trigger if exists trg_agendamentos_updated_at on public.agendamentos;
create trigger trg_agendamentos_updated_at
  before update on public.agendamentos
  for each row
  execute function public.set_agendamentos_updated_at();

-- Exposição explícita via Data API (PostgREST) apenas para leitura e inserção de novas solicitações
grant usage on schema public to anon, authenticated;
grant select, insert on table public.agendamentos to anon, authenticated;
grant usage, select on sequence public.agendamentos_id_seq to anon, authenticated;
revoke update, delete on table public.agendamentos from anon;

-- Row Level Security (RLS) obrigatório no schema public
alter table public.agendamentos enable row level security;

drop policy if exists "Permitir leitura de agendamentos" on public.agendamentos;
create policy "Permitir leitura de agendamentos"
  on public.agendamentos
  for select
  to anon, authenticated
  using (true);

drop policy if exists "Permitir insercao de novas solicitacoes" on public.agendamentos;
create policy "Permitir insercao de novas solicitacoes"
  on public.agendamentos
  for insert
  to anon, authenticated
  with check (
    origem = 'whatsapp_ia'
    and cancelado = false
    and char_length(trim(responsavel_grupo)) >= 2
    and status in (
      'Aguardando confirmação',
      'Aguardando cotação 2027',
      'Aguardando validação Café/Combo',
      'Aguardando reembarque',
      'Encaminhado gestão (exceção)',
      'Análise pico (sem garantia)'
    )
  );
