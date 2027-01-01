-- 078 · Finanzas: la dueña de la agencia lee y escribe las finanzas de sus clientes
--
-- POR QUÉ (auditoría 17-dic-2026, hallazgo [1], abierto diez informes seguidos).
-- La 065 copió de `leads` solo la mitad del patrón: las policies de miembros
-- (`is_client_member` / `is_client_editor`, que miran únicamente team_members).
-- Faltó la de la dueña, que `leads` (047, `leads_via_client`) y
-- `content_piece_metrics` (066) sí tienen. Resultado según el repo: la dueña
-- abre Finanzas de un cliente donde no figura como miembro y lo ve vacío, y si
-- escribe, la base lo rechaza.
--
-- Si en producción ya existe una policy de la dueña creada a mano con este
-- mismo nombre, el `drop ... if exists` la reemplaza por esta (misma regla).
-- Si existe con OTRO nombre, revisar antes de aplicar con:
--   select policyname, cmd, qual from pg_policies where tablename = 'finanzas_mensual';
-- y eliminarla aquí por su nombre, para no dejar dos policies que se suman (R-08).
--
-- Roles (R-54 propuesta): dueña: todo · dirección: lee (074) · miembro: lee si
-- es miembro, escribe si es editor (065). Esta migración no cambia nada de
-- dirección ni de miembros.

drop policy if exists "finanzas_mensual_via_client" on public.finanzas_mensual;
create policy "finanzas_mensual_via_client" on public.finanzas_mensual
  for all
  to authenticated
  using (exists (
    select 1 from public.clients c
    join public.agencies a on a.id = c.agency_id
    where c.id = finanzas_mensual.client_id and a.owner_id = auth.uid()
  ))
  with check (exists (
    select 1 from public.clients c
    join public.agencies a on a.id = c.agency_id
    where c.id = finanzas_mensual.client_id and a.owner_id = auth.uid()
  ));
