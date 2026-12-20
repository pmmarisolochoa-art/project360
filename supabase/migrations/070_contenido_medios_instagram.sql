-- 070 — Miniatura y video de las publicaciones de Instagram (20-dic-2026).
-- La founder pidió ver el video en la vista "Piezas". Los enlaces del CDN de
-- Instagram caducan (2-5 días, parámetro `oe`), así que no se guardan como
-- permanentes: la sincronización (diaria + al abrir Contenido + "Actualizar
-- ahora") los renueva. ig_media_url queda vacío cuando Meta no entrega el
-- archivo (reels con música con derechos): la app usa el reproductor embebido.
alter table content_pieces add column if not exists ig_thumbnail_url text;
alter table content_pieces add column if not exists ig_media_url text;
alter table content_pieces add column if not exists ig_media_type text;
alter table content_pieces add column if not exists ig_media_refreshed_at timestamptz;
