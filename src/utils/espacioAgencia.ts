/**
 * Casilla "Este es el Espacio de Agencia" del Perfil (auditoría 18-dic-2026 [3]).
 *
 * El espacio de agencia es UNO por agencia. La casilla, un solo clic y sin
 * confirmar, marcó por error a un cliente real tres veces (Ikigai 15-sep,
 * Alejo Luengas 02-oct y 17-dic): el cliente desaparece de la rejilla y sus
 * reuniones pasan a contarse como internas. Regla:
 *  · si este cliente YA es el espacio → se muestra, para poder desmarcarlo
 *    (si no, el próximo error solo se arreglaría desde la base);
 *  · si OTRO cliente ya es el espacio → no se puede marcar; se dice cuál es;
 *  · si no hay ninguno → se puede marcar, pidiendo confirmación.
 */
export type EstadoCasillaAgencia =
  | { modo: 'desmarcar' }
  | { modo: 'bloqueada'; espacio: string }
  | { modo: 'marcar' };

export function estadoCasillaAgencia(
  cliente: { id: string; isAgency?: boolean },
  clientes: Array<{ id: string; isAgency?: boolean; name: string }>,
): EstadoCasillaAgencia {
  if (cliente.isAgency) return { modo: 'desmarcar' };
  const otro = clientes.find((c) => c.isAgency && c.id !== cliente.id);
  if (otro) return { modo: 'bloqueada', espacio: otro.name };
  return { modo: 'marcar' };
}

export function confirmacionMarcarAgencia(nombre: string): string {
  return (
    `¿Marcar "${nombre}" como el Espacio de Agencia?\n\n` +
    'Dejará de contarse como cliente: sale de la lista de Clientes y del Dashboard, ' +
    'y todas sus reuniones pasan a contarse como internas. Solo puede haber uno por agencia.'
  );
}
