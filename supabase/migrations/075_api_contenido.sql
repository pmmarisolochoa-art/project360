-- ══════════════════════════════════════════════════════════════════════════
--  075 — API pública: entrega de contenido (27-dic-2026).
--
--  Para que la Content Manager (Lyra, tarea `lyra-sabado`) entregue cada
--  sábado las piezas de dos semanas sin pasar por el navegador: guion, caption,
--  fecha de grabación (sáb/dom), de edición (lun/mar) y de publicación.
--
--  Mismo patrón que tareas (033) y leads (049): funciones `security definer`
--  que reciben el `agencia_id` de la API key y aíslan DENTRO de la base.
--
--  LÍMITE DURO, a propósito: por la API una pieza entra SIEMPRE como
--  "Sin empezar" y aprobación "pendiente". La API no aprueba, no programa y no
--  publica — eso sigue siendo de una persona en la app.
--
--  Aditiva e idempotente.
-- ══════════════════════════════════════════════════════════════════════════

-- ── 1. Idempotencia por external_id ────────────────────────────────────────
alter table public.content_pieces add column if not exists external_id text;
create unique index if not exists content_pieces_external_id_idx
  on public.content_pieces (client_id, external_id)
  where external_id is not null;

-- ── 2. Scopes nuevos, TAMBIÉN en el CHECK de api_keys (trampa de la 043) ───
alter table public.api_keys drop constraint if exists api_keys_scopes_validos;
alter table public.api_keys add constraint api_keys_scopes_validos
  check (scopes <@ array[
    'read:tasks', 'write:tasks',
    'read:meetings', 'write:meetings',
    'read:clients', 'read:team', 'read:ropre', 'read:deliverables',
    'write:leads',
    'read:content', 'write:content'
  ]::text[]);

-- ── 3. api_contenido_crear ─────────────────────────────────────────────────
create or replace function public.api_contenido_crear(
  p_agencia        uuid,
  p_client_id      uuid,
  p_titulo         text,
  p_formato        text,
  p_guion          text default null,
  p_caption        text default null,
  p_publish_date   timestamptz default null,
  p_recording_date timestamptz default null,
  p_editing_date   timestamptz default null,
  p_notas          text default null,
  p_external_id    text default null
)
returns table (id uuid, creada boolean)
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
begin
  if not exists (
    select 1 from public.clients c where c.id = p_client_id and c.agency_id = p_agencia
  ) then
    raise exception 'cliente_no_encontrado' using errcode = 'P0002';
  end if;

  if p_external_id is not null then
    select cp.id into v_id from public.content_pieces cp
     where cp.client_id = p_client_id and cp.external_id = p_external_id
     limit 1;
    if v_id is not null then
      return query select v_id, false;
      return;
    end if;
  end if;

  insert into public.content_pieces (
    client_id, title, platform, format, script, caption, copy_text,
    publish_date, recording_date, editing_date, production_notes,
    status, approval, external_id, created_by
  ) values (
    p_client_id, p_titulo, 'instagram', p_formato,
    nullif(p_guion, ''), nullif(p_caption, ''), coalesce(p_caption, ''),
    p_publish_date, p_recording_date, p_editing_date, nullif(p_notas, ''),
    'not_started', 'pending', p_external_id, 'API'
  )
  returning content_pieces.id into v_id;

  return query select v_id, true;
end;
$$;

comment on function public.api_contenido_crear is
  'API v1: crea una pieza de contenido SIEMPRE en not_started/pending. Idempotente por (client_id, external_id).';

-- ── 4. api_contenido_listar ────────────────────────────────────────────────
create or replace function public.api_contenido_listar(
  p_agencia   uuid,
  p_client_id uuid default null,
  p_desde     timestamptz default null,
  p_hasta     timestamptz default null,
  p_limite    integer default 50,
  p_offset    integer default 0
)
returns table (
  id uuid, client_id uuid, cliente text, titulo text, formato text,
  estado text, aprobacion text, fecha_publicacion timestamptz,
  fecha_grabacion timestamptz, fecha_edicion timestamptz,
  external_id text, creada_en timestamptz
)
language sql
stable
security definer
set search_path = public
as $$
  select cp.id, cp.client_id, c.name, cp.title, cp.format,
         cp.status, cp.approval, cp.publish_date,
         cp.recording_date, cp.editing_date,
         cp.external_id, cp.created_at
  from public.content_pieces cp
  join public.clients c on c.id = cp.client_id
  where c.agency_id = p_agencia
    and (p_client_id is null or cp.client_id = p_client_id)
    and (p_desde is null or cp.publish_date >= p_desde)
    and (p_hasta is null or cp.publish_date <= p_hasta)
  order by cp.publish_date asc nulls last, cp.id asc
  limit  greatest(1, least(coalesce(p_limite, 50), 200))
  offset greatest(0, coalesce(p_offset, 0));
$$;

comment on function public.api_contenido_listar is
  'API v1: piezas de contenido de UNA agencia (sin guion ni caption: para verificar la entrega).';

revoke all on function public.api_contenido_crear(uuid, uuid, text, text, text, text, timestamptz, timestamptz, timestamptz, text, text) from public, anon, authenticated;
grant execute on function public.api_contenido_crear(uuid, uuid, text, text, text, text, timestamptz, timestamptz, timestamptz, text, text) to service_role;
revoke all on function public.api_contenido_listar(uuid, uuid, timestamptz, timestamptz, integer, integer) from public, anon, authenticated;
grant execute on function public.api_contenido_listar(uuid, uuid, timestamptz, timestamptz, integer, integer) to service_role;
