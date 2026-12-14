-- Fase 2 de la conexión con Meta (orgánico) — "Conectar Instagram" por cliente.
-- Founder, 14-dic-2026. Mismo patrón que `meta_lead_pages` (migración 051):
-- el token de acceso NUNCA pasa por RLS expuesto al navegador — esta tabla
-- tiene RLS activado y CERO policies a propósito, así que solo la service
-- role (usada en los endpoints de api/meta/) puede leerla o escribirla.

create table if not exists public.meta_instagram_connections (
  id uuid primary key default gen_random_uuid(),
  client_id uuid not null unique references public.clients(id) on delete cascade,
  ig_business_id text not null,
  ig_username text,
  access_token text not null,
  token_expires_at timestamptz,
  connected_by uuid,
  connected_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_meta_instagram_connections_client on public.meta_instagram_connections(client_id);

alter table public.meta_instagram_connections enable row level security;
-- A propósito: NINGUNA policy. Solo accesible vía service role key.
