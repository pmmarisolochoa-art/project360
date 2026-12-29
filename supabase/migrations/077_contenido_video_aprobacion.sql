-- 077 — Video final por API + aprobación de la dueña antes de publicar (29-dic-2026).
-- (La 076 está reservada por la rama claude/contenido-hook, sin publicar.)
--
-- Flujo: el equipo (Lyra, por la API con write:content) entrega el video final,
-- el caption y la hora propuesta → la pieza queda en "review" con aprobación
-- "pending" y NO programada. La dueña de la agencia aprueba en la app y recién
-- ahí queda "scheduled"; el publicador (cada 10 min) solo saca piezas
-- programadas Y aprobadas.
--
-- Reglas que viven en la base (no en el navegador):
--   1. La API no aprueba ni programa: api_contenido_entregar_video siempre deja
--      review/pending y publish_at como hora PROPUESTA.
--   2. Solo la dueña aprueba (contenido_aprobar_programar). Si la hora ya pasó
--      (o faltan menos de 5 min) no se programa: hay que elegir otra.
--   3. Cambiar el video, la portada o el caption de una pieza aprobada y no publicada la
--      devuelve a pendiente y la desprograma (trigger contenido_reaprobar).

-- Portada del reel (cover_url de Meta): JPEG, máx. 8 MB, pública, 9:16
-- recomendada. Si se manda, Instagram la usa en vez de un cuadro del video.
alter table public.content_pieces add column if not exists cover_url text;

-- ── 1. Entregar video por la API ───────────────────────────────────────────
drop function if exists public.api_contenido_entregar_video(uuid, uuid, text, text, text, timestamptz);
create or replace function public.api_contenido_entregar_video(
  p_agencia     uuid,
  p_client_id   uuid,
  p_external_id text,
  p_media_url   text,
  p_caption     text,
  p_publish_at  timestamptz,
  p_cover_url   text default null
)
returns table (id uuid, titulo text, estado text, aprobacion text, publicar_en timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.content_pieces%rowtype;
begin
  if not exists (select 1 from public.clients c where c.id = p_client_id and c.agency_id = p_agencia) then
    raise exception 'cliente_no_encontrado' using errcode = 'P0002';
  end if;

  select * into v from public.content_pieces cp
   where cp.client_id = p_client_id and cp.external_id = p_external_id
   for update;
  if not found then
    raise exception 'pieza_no_encontrada' using errcode = 'P0002';
  end if;
  if v.ig_media_id is not null or v.status = 'published' then
    raise exception 'pieza_ya_publicada' using errcode = 'P0001';
  end if;
  if v.publicando_desde is not null and v.publicando_desde > now() - interval '15 minutes' then
    raise exception 'pieza_publicandose' using errcode = 'P0001';
  end if;

  update public.content_pieces cp set
    media_url      = p_media_url,
    media_urls     = jsonb_build_array(p_media_url),
    cover_url      = nullif(p_cover_url, ''),
    caption        = p_caption,
    copy_text      = p_caption,
    publish_at     = p_publish_at,
    publish_date   = p_publish_at,
    publish_error  = null,
    ig_container_id = null,
    status         = 'review',
    approval       = 'pending',
    approval_date  = null
  where cp.id = v.id;

  return query
    select cp.id, cp.title, cp.status, cp.approval, cp.publish_at
      from public.content_pieces cp where cp.id = v.id;
end;
$$;

comment on function public.api_contenido_entregar_video is
  'API v1: adjunta el video final, la portada (opcional), caption y hora propuesta. SIEMPRE deja la pieza en review/pending, sin programar.';

revoke all on function public.api_contenido_entregar_video(uuid, uuid, text, text, text, timestamptz, text) from public, anon, authenticated;
grant execute on function public.api_contenido_entregar_video(uuid, uuid, text, text, text, timestamptz, text) to service_role;

-- ── 2. Aprobar y programar (solo la dueña) ─────────────────────────────────
create or replace function public.contenido_aprobar_programar(
  p_pieza      uuid,
  p_publish_at timestamptz default null
)
returns table (id uuid, estado text, publicar_en timestamptz)
language plpgsql
security definer
set search_path = public
as $$
declare
  v public.content_pieces%rowtype;
  v_hora timestamptz;
begin
  select * into v from public.content_pieces cp where cp.id = p_pieza for update;
  if not found then
    raise exception 'pieza_no_encontrada' using errcode = 'P0002';
  end if;

  if not exists (
    select 1 from public.clients c join public.agencies a on a.id = c.agency_id
     where c.id = v.client_id and a.owner_id = auth.uid()
  ) then
    raise exception 'solo_la_duena_aprueba' using errcode = '42501';
  end if;

  if v.ig_media_id is not null or v.status = 'published' then
    raise exception 'pieza_ya_publicada' using errcode = 'P0001';
  end if;
  if coalesce(v.media_url, '') = '' and coalesce(jsonb_array_length(v.media_urls), 0) = 0 then
    raise exception 'pieza_sin_video' using errcode = 'P0001';
  end if;

  v_hora := coalesce(p_publish_at, v.publish_at);
  if v_hora is null then
    raise exception 'pieza_sin_hora' using errcode = 'P0001';
  end if;
  if v_hora < now() + interval '5 minutes' then
    raise exception 'hora_vencida' using errcode = 'P0001';
  end if;

  update public.content_pieces cp set
    approval      = 'approved',
    approval_date = now(),
    status        = 'scheduled',
    publish_at    = v_hora,
    publish_date  = v_hora,
    publish_error = null
  where cp.id = v.id;

  return query select v.id, 'scheduled'::text, v_hora;
end;
$$;

comment on function public.contenido_aprobar_programar is
  'La dueña aprueba una pieza con video y la deja programada. Rechaza una hora vencida (menos de 5 min de margen).';

revoke all on function public.contenido_aprobar_programar(uuid, timestamptz) from public, anon;
grant execute on function public.contenido_aprobar_programar(uuid, timestamptz) to authenticated;

-- ── 3. Cambiar video, portada o caption después de aprobar → vuelve a pendiente ─────
create or replace function public.contenido_reaprobar()
returns trigger
language plpgsql
as $$
begin
  if old.approval = 'approved'
     and new.approval = 'approved'
     and new.ig_media_id is null
     and coalesce(new.status, '') <> 'published'
     and (new.media_url  is distinct from old.media_url
       or new.media_urls is distinct from old.media_urls
       or new.caption    is distinct from old.caption
       or new.cover_url  is distinct from old.cover_url)
  then
    new.approval      := 'pending';
    new.approval_date := null;
    if new.status = 'scheduled' then
      new.status := 'review';
    end if;
  end if;
  return new;
end;
$$;

drop trigger if exists contenido_reaprobar on public.content_pieces;
create trigger contenido_reaprobar
  before update on public.content_pieces
  for each row execute function public.contenido_reaprobar();
