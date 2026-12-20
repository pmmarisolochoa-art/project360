import type { ContentMetricSnapshot, ContentPiece, CtaType, HookTipo } from '@/types/content';
import { HOOK_FUENTE_REAL } from '@/types/content';

/**
 * Medición de hooks y CTA (20-dic-2026).
 *
 * HOOK — "¿se quedó la gente?": puntaje = 100 − % que saltó el reel en los
 * primeros 3 s (Meta `reels_skip_rate`). Solo reels, y solo si el texto del
 * hook es el REAL (transcripción, Drive, guion o manual): un hook sacado del
 * caption puede no ser lo que se dijo en el video y mediría otra cosa.
 *
 * CTA — "¿hizo lo que se le pidió?": acciones por cada 1.000 de alcance,
 * contando la acción que ESE llamado pide (pedir guardar se mide con
 * guardados, pedir comentar con comentarios + DM…). Así un CTA de "guarda"
 * no queda mal parado por tener pocos comentarios.
 */

/** Alcance mínimo para entrar al ranking: con menos, un par de acciones mueven el número. */
export const ALCANCE_MINIMO = 50;

type Accion = 'comentarios_dm' | 'guardados' | 'compartidos' | 'seguidores' | 'visitas_perfil';

export const ACCION_DE_CTA: Record<CtaType, Accion | null> = {
  comment_info: 'comentarios_dm',
  dm_keyword: 'comentarios_dm',
  tag_friend: 'comentarios_dm', // se etiqueta en comentarios
  save: 'guardados',
  share: 'compartidos',
  subscribe: 'seguidores',
  lead_magnet: 'visitas_perfil',
  click_link: 'visitas_perfil',
  buy_now: 'visitas_perfil',
  webinar: 'visitas_perfil',
  book_call: 'visitas_perfil',
  no_cta: null,
};

export const ACCION_LABEL: Record<Accion, string> = {
  comentarios_dm: 'comentarios + DM',
  guardados: 'guardados',
  compartidos: 'compartidos',
  seguidores: 'seguidores nuevos',
  visitas_perfil: 'visitas al perfil',
};

export interface MedicionPieza {
  piece: ContentPiece;
  alcance: number;
  /** null si no es reel, no hay tasa de salto o el hook no es el real. */
  hookScore: number | null;
  skipRate: number | null;
  avgWatch: number | null;
  /** Acciones por 1.000 de alcance según lo que pide el CTA; null si no aplica o Meta no da el dato. */
  ctaScore: number | null;
  ctaAccion: Accion | null;
  /** Motivo legible cuando un puntaje no se puede calcular. */
  hookMotivo?: string;
  ctaMotivo?: string;
}

function ultimoFrame0(pieceId: string, snaps: ContentMetricSnapshot[]): ContentMetricSnapshot | null {
  let ult: ContentMetricSnapshot | null = null;
  for (const s of snaps) {
    if (s.contentPieceId !== pieceId || s.frameIndex !== 0) continue;
    if (!ult || s.capturedAt > ult.capturedAt) ult = s;
  }
  return ult;
}

export function medirPieza(piece: ContentPiece, snaps: ContentMetricSnapshot[], dmCount: number): MedicionPieza {
  const s = ultimoFrame0(piece.id, snaps);
  const alcance = s?.reach ?? 0;
  const out: MedicionPieza = {
    piece, alcance, hookScore: null, skipRate: s?.skipRate ?? null, avgWatch: s?.avgWatchTimeSeconds ?? null,
    ctaScore: null, ctaAccion: null,
  };

  const hookReal = !!piece.hook?.trim() && !!piece.hookFuente && HOOK_FUENTE_REAL.includes(piece.hookFuente);
  if (piece.format !== 'reel') out.hookMotivo = 'Solo se mide en reels';
  else if (out.skipRate == null) out.hookMotivo = 'Meta aún no da la tasa de salto';
  else if (!hookReal) out.hookMotivo = piece.hook?.trim() ? 'Hook sin confirmar (sacado del caption)' : 'Sin voz al inicio';
  else if (alcance < ALCANCE_MINIMO) out.hookMotivo = `Menos de ${ALCANCE_MINIMO} de alcance`;
  else out.hookScore = Math.round((100 - out.skipRate) * 10) / 10;

  const accion = piece.ctaType ? ACCION_DE_CTA[piece.ctaType] : null;
  out.ctaAccion = accion;
  if (!accion) out.ctaMotivo = 'Sin llamado a la acción';
  else if (alcance < ALCANCE_MINIMO) out.ctaMotivo = `Menos de ${ALCANCE_MINIMO} de alcance`;
  else {
    const n =
      accion === 'comentarios_dm' ? (s?.comments ?? 0) + dmCount
      : accion === 'guardados' ? s?.saves
      : accion === 'compartidos' ? s?.shares
      : accion === 'seguidores' ? s?.follows
      : s?.profileVisits;
    if (n == null) out.ctaMotivo = 'Meta no da este dato para este formato';
    else out.ctaScore = Math.round((n / alcance) * 1000 * 10) / 10;
  }
  return out;
}

export interface PromedioGrupo<K extends string> { clave: K; n: number; promedio: number }

/** Promedio por grupo, de mayor a menor. Grupos con 1 sola pieza se marcan aparte en la UI. */
export function promedioPor<K extends string>(
  items: MedicionPieza[], clave: (m: MedicionPieza) => K | null | undefined, valor: (m: MedicionPieza) => number | null,
): PromedioGrupo<K>[] {
  const acc = new Map<K, number[]>();
  for (const m of items) {
    const k = clave(m); const v = valor(m);
    if (!k || v == null) continue;
    acc.set(k, [...(acc.get(k) ?? []), v]);
  }
  return [...acc.entries()]
    .map(([k, vs]) => ({ clave: k, n: vs.length, promedio: Math.round((vs.reduce((a, b) => a + b, 0) / vs.length) * 10) / 10 }))
    .sort((a, b) => b.promedio - a.promedio);
}

export type { HookTipo };
