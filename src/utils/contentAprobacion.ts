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

/**
 * ¿Puede salir a Instagram? Solo con `approval = 'approved'` (auditoría
 * 30-dic-2026, hallazgo [3]). Es la misma condición del publicador automático
 * (`api/cron/contenido.ts`): el estado (`approved`/`scheduled`) no basta,
 * porque una pieza se puede arrastrar de columna sin pasar por la aprobación.
 * La usan "Publicar ahora" en el servidor (`api/meta/instagram.ts`) y en el
 * panel (`ContentPublicacionPanel.tsx`).
 */
export function piezaPublicable(pieza: { approval?: string | null }): boolean {
  return pieza.approval === 'approved';
}
