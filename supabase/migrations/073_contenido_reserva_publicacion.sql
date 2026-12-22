-- ══════════════════════════════════════════════════════════════════════════
--  073 — Reserva anti-doble publicación en Instagram (auditoría 22-dic-2026,
--  hallazgo [2], R-59).
--
--  publicando_desde: momento en que una corrida (cron de Vercel, cron de
--  Supabase o el botón "Publicar") tomó la pieza para publicarla. Se marca con
--  un UPDATE condicional que solo gana una corrida, se borra al terminar y
--  caduca sola a los 15 min (ver api/meta/_lib/reservaPublicacion.ts).
--
--  Efecto en datos existentes: ninguno (columna nueva, todo en null).
--  Idempotente. El código ya desplegado funciona con o sin esta columna:
--  sin ella publica SIN reserva, como antes.
-- ══════════════════════════════════════════════════════════════════════════

alter table content_pieces add column if not exists publicando_desde timestamptz;

comment on column content_pieces.publicando_desde is
  'Reserva anti-doble publicación: cuándo una corrida tomó la pieza. null = libre. Caduca a los 15 min.';
