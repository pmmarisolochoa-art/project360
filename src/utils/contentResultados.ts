import type { ContentMetricSnapshot } from '@/types/content';
import type { Lead } from '@/types/lead';
import { totalCobradoLead } from '@/utils/ventas';

/**
 * Resultados de una pieza (no cantidad) — misma lógica que ContentMetricsPanel,
 * extraída para reusarla también en la vista de tarjetas por pieza (Piezas).
 *
 * - DM: TODO lo que ManyChat capturó con la palabra clave de esta pieza.
 * - Leads calificados: de esos, los que avanzaron más allá de "nuevo" sin
 *   descartarse — un filtro intencionalmente más estricto que "DM".
 * - Ventas / Facturado: leads en etapa 'ganado' atribuidos a esta pieza.
 * - Calidad: promedio de lead.score de los leads atribuidos (si alguno trae).
 * - ROAS: facturado / pauta invertida (del último snapshot de frame 0 con adSpend).
 */
export interface ResultadosPieza {
  dmCount: number;
  leadsCalificados: number;
  ventas: number;
  facturado: number;
  scorePromedio: number | null;
  calidadLabel: 'Alta' | 'Media' | 'Baja' | null;
  roas: number | null;
  /** Última lectura disponible (cualquier frame) — para alcance/impresiones/etc. */
  ultimoSnapshot: ContentMetricSnapshot | null;
}

export function resultadosDePieza(
  contentPieceId: string,
  allSnapshots: ContentMetricSnapshot[],
  allLeads: Lead[],
): ResultadosPieza {
  const snapshots = allSnapshots
    .filter((m) => m.contentPieceId === contentPieceId)
    .sort((a, b) => a.capturedAt.localeCompare(b.capturedAt));
  const leadsAtribuidos = allLeads.filter((l) => l.originContentPieceId === contentPieceId);

  const dmCount = leadsAtribuidos.length;
  const leadsCalificados = leadsAtribuidos.filter((l) => l.etapa !== 'nuevo' && l.etapa !== 'no_calificado');
  const ventas = leadsAtribuidos.filter((l) => l.etapa === 'ganado');
  const facturado = ventas.reduce((sum, l) => sum + totalCobradoLead(l), 0);
  const conScore = leadsAtribuidos.filter((l) => typeof l.score === 'number');
  const scorePromedio = conScore.length > 0
    ? Math.round(conScore.reduce((sum, l) => sum + (l.score ?? 0), 0) / conScore.length)
    : null;
  const calidadLabel: ResultadosPieza['calidadLabel'] =
    scorePromedio === null ? null : scorePromedio >= 70 ? 'Alta' : scorePromedio >= 40 ? 'Media' : 'Baja';

  const adSpend = [...snapshots].reverse().find((s) => s.frameIndex === 0 && s.adSpend)?.adSpend;
  const roas = adSpend && adSpend > 0 ? facturado / adSpend : null;

  const ultimoSnapshot = snapshots.length > 0 ? snapshots[snapshots.length - 1] : null;

  return { dmCount, leadsCalificados: leadsCalificados.length, ventas: ventas.length, facturado, scorePromedio, calidadLabel, roas, ultimoSnapshot };
}

/** Suma de alcance entre todos los frames de la última lectura de cada frame. */
export function alcanceTotalPieza(contentPieceId: string, allSnapshots: ContentMetricSnapshot[]): number {
  const porFrame = new Map<number, ContentMetricSnapshot>();
  for (const s of allSnapshots) {
    if (s.contentPieceId !== contentPieceId) continue;
    const previo = porFrame.get(s.frameIndex);
    if (!previo || s.capturedAt > previo.capturedAt) porFrame.set(s.frameIndex, s);
  }
  let total = 0;
  for (const s of porFrame.values()) total += s.reach ?? 0;
  return total;
}
