-- 071 — Medición de hooks y CTA (20-dic-2026).
-- skip_rate: % de cuentas que saltaron el reel en los primeros 3 s
--   (métrica `reels_skip_rate` de Meta). Puntaje del hook = 100 − skip_rate.
-- hook_tipo: patrón del hook (pregunta, contraintuitivo, dolor…) para ver
--   qué PATRÓN funciona y no solo qué frase.
-- hook_fuente: de dónde salió el texto del hook. Solo cuenta en el ranking
--   lo que es el hook real (transcripción, guion o confirmado a mano).
alter table content_piece_metrics add column if not exists skip_rate numeric;
alter table content_pieces add column if not exists hook_tipo text;
alter table content_pieces add column if not exists hook_fuente text
  check (hook_fuente is null or hook_fuente in ('transcripcion','drive','guion','caption','manual'));
