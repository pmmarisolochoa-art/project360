/**
 * Regla ÚNICA de cómo cambia el estado de una pieza por la aprobación del
 * cliente (auditoría 21-dic-2026, hallazgo [3]: había dos copias — servidor y
 * navegador — y la del navegador retrocedía piezas programadas).
 *
 * Una pieza ya PROGRAMADA o PUBLICADA no se retrocede: mandar un enlace nuevo
 * o que el cliente responda solo cambia la aprobación, no el estado. Si no,
 * una pieza programada deja de publicarse en silencio (el cron solo publica
 * `status = 'scheduled'`).
 *
 * La usan `api/contenido/aprobacion.ts` (respuesta del cliente) y
 * `ContentPublicacionPanel.tsx` (botón "Nuevo enlace"). Sin dependencias: corre
 * en el navegador y en el Edge Runtime.
 */
export type EventoAprobacion = 'enlace_enviado' | 'aprobada' | 'cambios';

const ESTADO_POR_EVENTO: Record<EventoAprobacion, string> = {
  enlace_enviado: 'sent_to_client',
  aprobada: 'approved',
  cambios: 'rejected',
};

/** Estado nuevo de la pieza, o `null` si debe conservar el que tiene. */
export function estadoTrasAprobacion(estadoActual: string, evento: EventoAprobacion): string | null {
  if (estadoActual === 'scheduled' || estadoActual === 'published') return null;
  return ESTADO_POR_EVENTO[evento];
}
