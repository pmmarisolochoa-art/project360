-- ══════════════════════════════════════════════════════════════════════════
--  072 — Job de pg_cron de Contenido, ahora en el repo (auditoría 21-dic-2026,
--  hallazgo [3b], R-18).
--
--  Cada 10 min llama a /api/cron/contenido?modo=publicar: publica piezas
--  programadas, captura historias (que Meta borra a las 24 h) y clasifica hooks
--  y CTA. Hasta hoy el job vivía SOLO en la base, creado a mano, con el secreto
--  escrito en el comando. Si la base se reconstruía, todo eso dejaba de pasar
--  sin ningún error.
--
--  EL SECRETO NO ESTÁ AQUÍ: el job lo lee de Supabase Vault en cada corrida
--  (secreto 'contenido_cron_secret', el mismo valor que la variable
--  CONTENIDO_CRON_SECRET de Vercel). Se crea UNA vez, fuera del repo:
--    select vault.create_secret('<valor>', 'contenido_cron_secret',
--      'Header x-contenido-secret del cron de Contenido (pg_cron → Vercel)');
--  Para rotarlo: vault.update_secret(id, '<nuevo>') + cambiar la variable en
--  Vercel. No hace falta volver a correr esta migración.
--
--  Idempotente: quita el job si existe y lo vuelve a crear.
--  Si el secreto no está en Vault, FALLA con instrucciones en vez de crear un
--  job que respondería 401 cada 10 minutos en silencio.
-- ══════════════════════════════════════════════════════════════════════════

create extension if not exists pg_cron;
create extension if not exists pg_net;
create extension if not exists supabase_vault;

do $$
begin
  if not exists (select 1 from vault.secrets where name = 'contenido_cron_secret') then
    raise exception 'Falta el secreto contenido_cron_secret en Vault. Créalo primero (ver cabecera de 072_cron_contenido_vault.sql) y vuelve a correr esta migración.';
  end if;

  if exists (select 1 from cron.job where jobname = 'contenido-publicar') then
    perform cron.unschedule('contenido-publicar');
  end if;

  perform cron.schedule(
    'contenido-publicar',
    '*/10 * * * *',
    $cmd$
    select net.http_post(
      url := 'https://project360-pearl.vercel.app/api/cron/contenido?modo=publicar',
      headers := jsonb_build_object(
        'Content-Type', 'application/json',
        'x-contenido-secret', (select decrypted_secret from vault.decrypted_secrets where name = 'contenido_cron_secret')
      ),
      body := '{}'::jsonb,
      timeout_milliseconds := 60000
    );
    $cmd$
  );
end $$;
