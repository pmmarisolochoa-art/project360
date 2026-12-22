-- ══════════════════════════════════════════════════════════════════════════
--  073 — Dirección: solo los clientes de Ikigai, con TODO en lectura
--  (decisión de la founder, 22-dic-2026; actualiza R-12).
--
--  ANTES: Dirección (es_direccion) leía clientes, tareas, reuniones, ROPRE y
--  equipo de TODOS los clientes de su agencia — también Alejo Luengas, la
--  Marca Personal de la founder y Project360, que no son de Ikigai. Y no leía
--  dinero (ventas, finanzas) ni contenido: los módulos le salían vacíos.
--
--  AHORA:
--   1. Alcance: solo clientes marcados con clients.visible_direccion = true
--      (Ikigai Agencia, David Guerrero, Andrea Torres). Para sumar o quitar un
--      cliente basta cambiar esa casilla; no hay que tocar policies.
--   2. Lectura de TODO en esos clientes: ventas, finanzas, contenido,
--      proyección, programas, embudos y métricas de anuncios.
--   3. Sigue sin escribir nada (solo SELECT) y sin ver lo privado de otros
--      (las policies de tareas/reuniones mantienen puede_ver_fila).
--
--  Idempotente.
-- ══════════════════════════════════════════════════════════════════════════

alter table public.clients add column if not exists visible_direccion boolean not null default false;
comment on column public.clients.visible_direccion is
  'Si Dirección (team_members.es_direccion) de la agencia puede leer este cliente. Decisión 22-dic-2026: solo clientes de Ikigai.';

update public.clients set visible_direccion = true
 where name in ('Ikigai Agencia', 'David Guerrero', 'Andrea Torres') and not visible_direccion;

-- El alcance vive en UNA función: todas las policies de Dirección la usan.
create or replace function public.direccion_ve_cliente(target_client uuid)
returns boolean
language sql
stable
security definer
set search_path = public
as $$
  select exists (
    select 1
    from public.team_members tm
    join public.clients c_mio      on c_mio.id = tm.client_id
    join public.clients c_objetivo on c_objetivo.agency_id = c_mio.agency_id
    where tm.user_id = auth.uid()
      and tm.es_direccion = true
      and c_objetivo.id = target_client
      and c_objetivo.visible_direccion = true
  );
$$;

-- Lectura de los módulos que Dirección no veía (solo SELECT).
do $$
declare
  t record;
begin
  for t in
    select * from (values
      ('leads',                'direccion_ve_cliente(client_id)'),
      ('finanzas_mensual',     'direccion_ve_cliente(client_id)'),
      ('content_pieces',       'direccion_ve_cliente(client_id)'),
      ('content_hooks',        'direccion_ve_cliente(client_id)'),
      ('projections',          'direccion_ve_cliente(client_id)'),
      ('programs',             'direccion_ve_cliente(client_id)'),
      ('funnels',              'direccion_ve_cliente(client_id)'),
      ('ad_metrics_snapshots', 'direccion_ve_cliente(client_id)'),
      ('lead_events',          'exists (select 1 from public.leads l where l.id = lead_events.lead_id and public.direccion_ve_cliente(l.client_id))'),
      ('content_piece_metrics','exists (select 1 from public.content_pieces cp where cp.id = content_piece_metrics.content_piece_id and public.direccion_ve_cliente(cp.client_id))'),
      ('funnel_phases',        'exists (select 1 from public.funnels f where f.id = funnel_phases.funnel_id and public.direccion_ve_cliente(f.client_id))')
    ) as v(tabla, condicion)
  loop
    execute format('drop policy if exists %I on public.%I', t.tabla || '_direccion_read', t.tabla);
    execute format('create policy %I on public.%I for select using (%s)', t.tabla || '_direccion_read', t.tabla, t.condicion);
  end loop;
end $$;
