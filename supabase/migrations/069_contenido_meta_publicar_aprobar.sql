-- Módulo Contenido — entrega final (20-dic-2026).
--
-- (1) Vínculo pieza ↔ publicación real de Instagram (ig_media_id, permalink):
--     de ahí salen las métricas automáticas (source='meta_api') y el estado
--     "publicada" cuando se publica desde la app.
-- (2) Publicar/programar desde la app: publish_at (hora programada),
--     publish_error (último fallo, visible — nunca se reintenta en silencio),
--     media_urls (carrusel: lista ordenada de archivos públicos).
-- (3) Aprobación del cliente por enlace: approval_token (secreto del enlace),
--     client_feedback (lo que escribe el cliente). La página pública NO lee
--     la base directo: pasa por api/contenido/aprobacion.ts con service role.
-- (4) Banco de hooks por cliente (content_hooks) y estructura de guion
--     (hook / cuerpo / cta) en la pieza.
-- (5) duplicated_from: una pieza duplicada recuerda su original.
-- Todo es aditivo (add column if not exists / create … if not exists).

alter table public.content_pieces
  add column if not exists ig_media_id text,
  add column if not exists permalink text,
  add column if not exists media_urls jsonb,
  add column if not exists hook text,
  add column if not exists body text,
  add column if not exists cta_text text,
  add column if not exists duplicated_from uuid references public.content_pieces(id) on delete set null,
  add column if not exists approval_token uuid,
  add column if not exists client_feedback text,
  add column if not exists publish_at timestamptz,
  add column if not exists publish_error text,
  add column if not exists published_via text,
  add column if not exists ig_container_id text;

do $$ begin
  alter table public.content_pieces
    add constraint content_pieces_published_via_chk check (published_via is null or published_via in ('app', 'manual'));
exception when duplicate_object then null; end $$;

create unique index if not exists uq_content_pieces_approval_token
  on public.content_pieces(approval_token) where approval_token is not null;
create unique index if not exists uq_content_pieces_client_ig_media
  on public.content_pieces(client_id, ig_media_id) where ig_media_id is not null;
create index if not exists idx_content_pieces_publish_at
  on public.content_pieces(publish_at) where publish_at is not null and status = 'scheduled';

-- Una lectura de la API por pieza y día basta (serie de tiempo diaria).
alter table public.content_piece_metrics add column if not exists captured_day date;
create unique index if not exists uq_content_metrics_api_day
  on public.content_piece_metrics(content_piece_id, frame_index, captured_day)
  where source = 'meta_api';

alter table public.meta_instagram_connections
  add column if not exists last_sync_at timestamptz,
  add column if not exists last_sync_error text;

-- Banco de hooks por cliente
create table if not exists public.content_hooks (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null references public.clients(id) on delete cascade,
  text text not null,
  category text,
  notes text,
  created_by text,
  created_at timestamptz not null default now()
);
create index if not exists idx_content_hooks_client on public.content_hooks(client_id);
alter table public.content_hooks enable row level security;

drop policy if exists content_hooks_owner on public.content_hooks;
create policy content_hooks_owner on public.content_hooks for all
  using (exists (select 1 from public.clients c join public.agencies a on a.id = c.agency_id
                 where c.id = content_hooks.client_id and a.owner_id = auth.uid()))
  with check (exists (select 1 from public.clients c join public.agencies a on a.id = c.agency_id
                 where c.id = content_hooks.client_id and a.owner_id = auth.uid()));
alter policy content_hooks_owner on public.content_hooks to authenticated;

drop policy if exists content_hooks_member_read on public.content_hooks;
create policy content_hooks_member_read on public.content_hooks for select
  using (public.is_client_member(client_id));
alter policy content_hooks_member_read on public.content_hooks to authenticated;

drop policy if exists content_hooks_editor_write on public.content_hooks;
create policy content_hooks_editor_write on public.content_hooks for insert
  with check (public.is_client_editor(client_id));
alter policy content_hooks_editor_write on public.content_hooks to authenticated;

drop policy if exists content_hooks_editor_update on public.content_hooks;
create policy content_hooks_editor_update on public.content_hooks for update
  using (public.is_client_editor(client_id)) with check (public.is_client_editor(client_id));
alter policy content_hooks_editor_update on public.content_hooks to authenticated;

drop policy if exists content_hooks_editor_delete on public.content_hooks;
create policy content_hooks_editor_delete on public.content_hooks for delete
  using (public.is_client_editor(client_id));
alter policy content_hooks_editor_delete on public.content_hooks to authenticated;

grant select, insert, update, delete on public.content_hooks to authenticated;
