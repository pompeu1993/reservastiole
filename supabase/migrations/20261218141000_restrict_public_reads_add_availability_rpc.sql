-- Blindagem de privacidade: clientes públicos (anon) não podem ler a tabela de agendamentos
-- nem consultar quantidades, nomes, telefones ou observações de outros grupos.
-- Toda verificação de disponibilidade ocorre internamente via função em schema privado (não exposto),
-- retornando apenas status categórico e horários livres sugeridos (ZERO dados privilegiados).

-- 1. Remove permissão de SELECT na tabela bruta para visitantes públicos (anon)
drop policy if exists "Permitir leitura de agendamentos" on public.agendamentos;
revoke select on table public.agendamentos from anon;

-- Mantém apenas INSERT controlado para novas solicitações (usando Prefer: return=minimal)
grant insert on table public.agendamentos to anon, authenticated;
grant usage, select on sequence public.agendamentos_id_seq to anon, authenticated;

-- Equipe autenticada continua com leitura via RLS
drop policy if exists "Equipe autenticada pode ler agendamentos" on public.agendamentos;
create policy "Equipe autenticada pode ler agendamentos"
  on public.agendamentos
  for select
  to authenticated
  using (true);

-- 2. Schema privado (não exposto na Data API) para o cálculo interno de disponibilidade
create schema if not exists private;
revoke all on schema private from public;
grant usage on schema private to anon, authenticated;

create or replace function private.calcular_disponibilidade(
  p_data date,
  p_horario_min integer default null,
  p_pessoas integer default 0
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_capacidade_total constant integer := 250;
  v_limite_pico constant integer := 160;
  v_pico_inicio constant integer := 720;   -- 12:00
  v_pico_fim constant integer := 840;      -- 14:00
  v_limite_chegada constant integer := 920; -- 15:20

  v_pessoas integer := greatest(0, coalesce(p_pessoas, 0));
  v_dow integer := extract(dow from p_data)::integer;
  v_day_names text[] := array[
    'domingo', 'segunda-feira', 'terça-feira',
    'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'
  ];
  v_is_weekend boolean := (v_dow = 0 or v_dow = 6);
  v_is_2027_plus boolean := (extract(year from p_data)::integer >= 2027);

  v_candidates integer[] := array[660, 690, 720, 750, 780, 810, 840, 855, 870, 900, 920];
  v_cand integer;
  v_cand_occ integer;
  v_cand_in_peak boolean;
  v_cand_limit integer;
  v_cand_label text;
  v_horarios_livres text[] := array[]::text[];
  v_horarios_fora_pico text[] := array[]::text[];

  v_req_occ integer := 0;
  v_req_in_peak boolean := false;
  v_req_proj integer := 0;
  v_req_label text;
  v_result jsonb;
begin
  foreach v_cand in array v_candidates loop
    select coalesce(sum(coalesce(a.pagantes_pax, 0)), 0)::integer
      into v_cand_occ
      from public.agendamentos a
     where a.data_evento = p_data
       and not a.cancelado
       and a.horario_inicio_min is not null
       and a.horario_inicio_min < (v_cand + 60)
       and v_cand < coalesce(a.horario_fim_min, least(1440, a.horario_inicio_min + 60));

    v_cand_in_peak := (v_cand >= v_pico_inicio and v_cand <= v_pico_fim);
    v_cand_limit := case when v_cand_in_peak then v_limite_pico else v_capacidade_total end;

    if (v_cand_occ + v_pessoas) <= v_cand_limit
       and (not v_cand_in_peak or v_cand_occ < 120) then
      v_cand_label := lpad((v_cand / 60)::text, 2, '0') || ':' || lpad((v_cand % 60)::text, 2, '0');
      v_horarios_livres := array_append(v_horarios_livres, v_cand_label);
      if not v_cand_in_peak then
        v_horarios_fora_pico := array_append(v_horarios_fora_pico, v_cand_label);
      end if;
    end if;
  end loop;

  v_result := jsonb_build_object(
    'ok', true,
    'data', to_char(p_data, 'DD/MM/YYYY'),
    'dia_semana', v_day_names[v_dow + 1],
    'fim_de_semana', v_is_weekend,
    'ano_2027_ou_posterior', v_is_2027_plus,
    'horarios_sugeridos', to_jsonb(v_horarios_livres),
    'horarios_fora_pico', to_jsonb(v_horarios_fora_pico)
  );

  if p_horario_min is not null then
    if p_horario_min < 0 or p_horario_min > 1439 then
      return v_result || jsonb_build_object('horario_valido', false);
    end if;

    v_req_label := lpad((p_horario_min / 60)::text, 2, '0') || ':' || lpad((p_horario_min % 60)::text, 2, '0');

    if p_horario_min > v_limite_chegada then
      return v_result || jsonb_build_object(
        'horario_valido', true,
        'horario_solicitado', v_req_label,
        'disponivel', false,
        'bloqueio_horario_limite', true,
        'nivel', 'apos_limite'
      );
    end if;

    select coalesce(sum(coalesce(a.pagantes_pax, 0)), 0)::integer
      into v_req_occ
      from public.agendamentos a
     where a.data_evento = p_data
       and not a.cancelado
       and a.horario_inicio_min is not null
       and a.horario_inicio_min < (p_horario_min + 60)
       and p_horario_min < coalesce(a.horario_fim_min, least(1440, a.horario_inicio_min + 60));

    v_req_in_peak := (p_horario_min >= v_pico_inicio and p_horario_min <= v_pico_fim);
    v_req_proj := v_req_occ + v_pessoas;

    if v_req_proj > v_capacidade_total then
      v_result := v_result || jsonb_build_object(
        'horario_valido', true,
        'horario_solicitado', v_req_label,
        'faixa_pico', v_req_in_peak,
        'disponivel', false,
        'alta_ocupacao_pico', v_req_in_peak,
        'nivel', 'lotado'
      );
    elsif v_req_in_peak and (v_req_occ >= 120 or v_req_proj > v_limite_pico) then
      v_result := v_result || jsonb_build_object(
        'horario_valido', true,
        'horario_solicitado', v_req_label,
        'faixa_pico', true,
        'disponivel', false,
        'alta_ocupacao_pico', true,
        'nivel', 'contencao_pico'
      );
    else
      v_result := v_result || jsonb_build_object(
        'horario_valido', true,
        'horario_solicitado', v_req_label,
        'faixa_pico', v_req_in_peak,
        'disponivel', true,
        'alta_ocupacao_pico', false,
        'nivel', case when v_req_in_peak then 'disponivel_pico_atencao' else 'disponivel' end
      );
    end if;
  end if;

  return v_result;
end;
$$;

revoke all on function private.calcular_disponibilidade(date, integer, integer) from public;
grant execute on function private.calcular_disponibilidade(date, integer, integer) to anon, authenticated;

-- 3. Wrapper RPC público com SECURITY INVOKER (apenas encaminha para o cálculo sem expor dados)
create or replace function public.verificar_disponibilidade(
  p_data date,
  p_horario_min integer default null,
  p_pessoas integer default 0
)
returns jsonb
language sql
stable
security invoker
set search_path = ''
as $$
  select private.calcular_disponibilidade(p_data, p_horario_min, p_pessoas);
$$;

revoke all on function public.verificar_disponibilidade(date, integer, integer) from public;
grant execute on function public.verificar_disponibilidade(date, integer, integer) to anon, authenticated;

notify pgrst, 'reload schema';
