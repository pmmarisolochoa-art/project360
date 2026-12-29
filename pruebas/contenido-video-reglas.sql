-- Reglas de la 077 con datos (lo corre pruebas/contenido-video-sql.sh).
-- Dos agencias, una dueña cada una, una pieza con video entregado por la API.
\set ON_ERROR_STOP 1
insert into public.users (id, email, name, role) values
  ('aaaaaaaa-0000-4000-8000-000000000001', 'duena@a.test', 'Dueña A', 'owner'),
  ('bbbbbbbb-0000-4000-8000-000000000002', 'duena@b.test', 'Dueña B', 'owner');
insert into public.agencies (id, name, owner_id) values
  ('aaaaaaaa-1111-4000-8000-000000000001', 'Agencia A', 'aaaaaaaa-0000-4000-8000-000000000001'),
  ('bbbbbbbb-1111-4000-8000-000000000002', 'Agencia B', 'bbbbbbbb-0000-4000-8000-000000000002');
insert into public.clients (id, agency_id, name, industry, business_type, primary_color, status, project_type) values
  ('aaaaaaaa-2222-4000-8000-000000000001', 'aaaaaaaa-1111-4000-8000-000000000001', 'Marca A', 'x', 'x', '#000', 'active', 'personal_brand');
insert into public.content_pieces (id, client_id, title, platform, format, status, approval, external_id) values
  ('aaaaaaaa-3333-4000-8000-000000000001', 'aaaaaaaa-2222-4000-8000-000000000001', 'R03', 'instagram', 'reel', 'not_started', 'pending', 'R03');

create temp table r (n serial, msg text);
create or replace function pg_temp.ok(cond boolean, msg text) returns void language plpgsql as $$
begin insert into r(msg) values (case when cond then '✅ ' else '❌ ' end || msg); end $$;
create or replace function pg_temp.falla(sql text, esperado text) returns boolean language plpgsql as $$
begin execute sql; return false; exception when others then return sqlerrm like '%' || esperado || '%'; end $$;

-- 1. Entregar por la API (otra agencia no puede)
select pg_temp.ok(pg_temp.falla($$select public.api_contenido_entregar_video('bbbbbbbb-1111-4000-8000-000000000002','aaaaaaaa-2222-4000-8000-000000000001','R03','https://x/v.mp4','cap', now()+interval '1 day')$$, 'cliente_no_encontrado'),
  'otra agencia no puede entregar video a esta pieza');
select public.api_contenido_entregar_video('aaaaaaaa-1111-4000-8000-000000000001','aaaaaaaa-2222-4000-8000-000000000001','R03','https://x/v1.mp4','caption 1', now()+interval '1 day', 'https://x/p1.jpg');
select pg_temp.ok((select status='review' and approval='pending' and media_url='https://x/v1.mp4' and publish_at is not null from content_pieces where external_id='R03'),
  'entregar deja la pieza en revisión, pendiente, con video y hora propuesta');
select pg_temp.ok((select cover_url='https://x/p1.jpg' from content_pieces where external_id='R03'),
  'entregar guarda la portada');

-- 2. Solo la dueña de ESA agencia aprueba
select set_config('prueba.uid', 'bbbbbbbb-0000-4000-8000-000000000002', false);
select pg_temp.ok(pg_temp.falla($$select public.contenido_aprobar_programar('aaaaaaaa-3333-4000-8000-000000000001')$$, 'solo_la_duena_aprueba'),
  'la dueña de otra agencia no puede aprobar');
select set_config('prueba.uid', '', false);
select pg_temp.ok(pg_temp.falla($$select public.contenido_aprobar_programar('aaaaaaaa-3333-4000-8000-000000000001')$$, 'solo_la_duena_aprueba'),
  'sin sesión (como la API) no se puede aprobar');
select pg_temp.ok(not has_function_privilege('anon', 'public.contenido_aprobar_programar(uuid, timestamptz)', 'execute'),
  'un visitante anónimo no tiene permiso de aprobar');
select pg_temp.ok(not has_function_privilege('authenticated', 'public.api_contenido_entregar_video(uuid, uuid, text, text, text, timestamptz, text)', 'execute'),
  'desde la app no se llama la función de la API (solo el servidor)');

-- 3. Hora vencida: no se programa
select set_config('prueba.uid', 'aaaaaaaa-0000-4000-8000-000000000001', false);
select pg_temp.ok(pg_temp.falla($$select public.contenido_aprobar_programar('aaaaaaaa-3333-4000-8000-000000000001', now() - interval '1 hour')$$, 'hora_vencida'),
  'aprobar con una hora que ya pasó → hora_vencida');
select pg_temp.ok(pg_temp.falla($$select public.contenido_aprobar_programar('aaaaaaaa-3333-4000-8000-000000000001', now() + interval '2 minutes')$$, 'hora_vencida'),
  'aprobar con menos de 5 minutos de margen → hora_vencida');
select pg_temp.ok((select status='review' and approval='pending' from content_pieces where external_id='R03'),
  'tras el rechazo por hora la pieza sigue pendiente y sin programar');

-- 4. La dueña aprueba → programada
select public.contenido_aprobar_programar('aaaaaaaa-3333-4000-8000-000000000001');
select pg_temp.ok((select status='scheduled' and approval='approved' and approval_date is not null from content_pieces where external_id='R03'),
  'la dueña aprueba → programada y aprobada');

-- 5. Cambiar caption o video después de aprobar → vuelve a pendiente
update content_pieces set caption = 'caption 2' where external_id='R03';
select pg_temp.ok((select status='review' and approval='pending' from content_pieces where external_id='R03'),
  'cambiar el caption de una pieza aprobada la devuelve a pendiente y la desprograma');
select public.contenido_aprobar_programar('aaaaaaaa-3333-4000-8000-000000000001');
update content_pieces set media_urls = '["https://x/v2.mp4"]'::jsonb where external_id='R03';
select pg_temp.ok((select status='review' and approval='pending' from content_pieces where external_id='R03'),
  'cambiar el video de una pieza aprobada la devuelve a pendiente');
select public.contenido_aprobar_programar('aaaaaaaa-3333-4000-8000-000000000001');
select public.api_contenido_entregar_video('aaaaaaaa-1111-4000-8000-000000000001','aaaaaaaa-2222-4000-8000-000000000001','R03','https://x/v3.mp4','caption 3', now()+interval '1 day');
select pg_temp.ok((select status='review' and approval='pending' from content_pieces where external_id='R03'),
  're-entregar por la API una pieza aprobada la devuelve a pendiente');

update content_pieces set cover_url = 'https://x/p2.jpg' where external_id='R03';
select pg_temp.ok((select status='review' and approval='pending' from content_pieces where external_id='R03'),
  'cambiar la portada de una pieza aprobada la devuelve a pendiente');
select public.contenido_aprobar_programar('aaaaaaaa-3333-4000-8000-000000000001');
select public.api_contenido_entregar_video('aaaaaaaa-1111-4000-8000-000000000001','aaaaaaaa-2222-4000-8000-000000000001','R03','https://x/v3.mp4','caption 3', now()+interval '1 day');
select pg_temp.ok((select cover_url is null and approval='pending' from content_pieces where external_id='R03'),
  're-entregar sin portada borra la anterior (no queda una portada de otro video) y pide aprobar de nuevo');

-- 6. Cambios que NO son video/caption/portada no la desaprueban
select public.contenido_aprobar_programar('aaaaaaaa-3333-4000-8000-000000000001');
update content_pieces set publish_error = 'x', ig_container_id = 'c1' where external_id='R03';
select pg_temp.ok((select status='scheduled' and approval='approved' from content_pieces where external_id='R03'),
  'lo que escribe el publicador (contenedor, error) no la desaprueba');

-- 7. Publicada: no se toca
update content_pieces set ig_media_id = '123', status = 'published' where external_id='R03';
select pg_temp.ok(pg_temp.falla($$select public.api_contenido_entregar_video('aaaaaaaa-1111-4000-8000-000000000001','aaaaaaaa-2222-4000-8000-000000000001','R03','https://x/v4.mp4','c', now()+interval '1 day')$$, 'pieza_ya_publicada'),
  'a una pieza publicada no se le cambia el video');

select msg from r order by n;
