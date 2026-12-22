/**
 * Reserva anti-doble publicación (auditoría 22-dic-2026, hallazgo [2], R-59).
 *
 * Publicar en Instagram no se puede deshacer desde la app. Si el cron diario
 * de Vercel, el de cada 10 min de Supabase y/o una persona pulsando "Publicar"
 * llegan a la misma pieza a la vez, sin reserva las dos corridas crean su
 * contenedor y las dos llaman a media_publish: el cliente amanece con el post
 * duplicado.
 *
 * Cómo funciona: antes de tocar Meta, un UPDATE condicional marca
 * `publicando_desde = now()` SOLO si la pieza no está publicada y no hay otra
 * reserva viva. Postgres serializa dos UPDATE sobre la misma fila: el segundo
 * espera, vuelve a evaluar el WHERE con la fila ya marcada y no toca nada →
 * solo una corrida recibe la fila de vuelta.
 *
 * La reserva caduca sola a los 15 min (una función de Vercel muere a los 60 s),
 * así que si el proceso muere sin liberarla la pieza no queda trabada para
 * siempre. Se libera siempre al terminar (bien, procesando o con error).
 */
import type { SupabaseClient } from '@supabase/supabase-js';

export const RESERVA_MS = 15 * 60_000;

/** Otra corrida (o una persona) ya está publicando esta pieza. No es un fallo. */
export class PublicacionEnCurso extends Error {
  constructor() { super('Esta pieza ya se está publicando en este momento. Espera un minuto y recarga.'); }
}

/** La columna todavía no existe en la base (migración 073 sin correr). */
function faltaColumna(err: { code?: string; message?: string } | null): boolean {
  if (!err) return false;
  return err.code === 'PGRST204' || err.code === '42703' || /publicando_desde/.test(err.message ?? '');
}

export interface Reserva {
  /** ig_container_id leído en el mismo UPDATE: puede ser más nuevo que el del llamador. */
  igContainerId: string | null;
  /** false si la columna aún no existe y se siguió sin reserva (ver avisos). */
  reservada: boolean;
}

/**
 * Intenta reservar la pieza. Devuelve la reserva o lanza PublicacionEnCurso.
 * Si la columna `publicando_desde` aún no existe, sigue SIN reserva (igual que
 * antes de este cambio) en vez de bloquear todas las publicaciones.
 */
export async function reservarPieza(admin: SupabaseClient, piezaId: string, ahora = new Date()): Promise<Reserva> {
  const caducada = new Date(ahora.getTime() - RESERVA_MS).toISOString();
  const { data, error } = await admin.from('content_pieces')
    .update({ publicando_desde: ahora.toISOString() })
    .eq('id', piezaId)
    .is('ig_media_id', null)
    .or(`publicando_desde.is.null,publicando_desde.lt.${caducada}`)
    .select('id, ig_container_id');
  if (error) {
    if (faltaColumna(error)) {
      console.warn('[publicar] falta la columna publicando_desde (migración 073): se publica sin reserva');
      const { data: fila } = await admin.from('content_pieces').select('ig_container_id').eq('id', piezaId).maybeSingle();
      return { igContainerId: (fila?.ig_container_id as string | null) ?? null, reservada: false };
    }
    throw new Error(`No se pudo reservar la pieza para publicar: ${error.message}`);
  }
  if (!data || data.length !== 1) throw new PublicacionEnCurso();
  return { igContainerId: (data[0].ig_container_id as string | null) ?? null, reservada: true };
}

/** Suelta la reserva. Nunca lanza: si falla, la reserva caduca sola. */
export async function liberarPieza(admin: SupabaseClient, piezaId: string): Promise<void> {
  try {
    const { error } = await admin.from('content_pieces').update({ publicando_desde: null }).eq('id', piezaId);
    if (error) console.warn('[publicar] no se pudo liberar la reserva (caduca sola en 15 min):', error.message);
  } catch (e) {
    console.warn('[publicar] no se pudo liberar la reserva (caduca sola en 15 min):', e);
  }
}
