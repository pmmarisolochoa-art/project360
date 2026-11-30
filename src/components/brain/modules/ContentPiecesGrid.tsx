import { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import type { ContentPiece, ContentFormat } from '@/types/content';
import { FORMAT_LABEL, PLATFORM_META } from '@/types/content';
import { useContentMetricsStore } from '@/store/useContentMetricsStore';
import { useLeadsStore } from '@/store/useLeadsStore';
import { resultadosDePieza, alcanceTotalPieza } from '@/utils/contentResultados';
import { withAlpha } from '@/utils/colorGenerator';

type Orden = 'recientes' | 'mas_dm' | 'mas_eficaces' | 'mas_alcance';
const ORDEN_LABEL: Record<Orden, string> = {
  recientes: 'Recientes',
  mas_dm: 'Más DM',
  mas_eficaces: 'Más eficaces',
  mas_alcance: 'Más alcance',
};

const FORMATOS_FILTRO: { value: ContentFormat | ''; label: string }[] = [
  { value: '', label: 'Todos' },
  { value: 'reel', label: 'Reels' },
  { value: 'story', label: 'Historias' },
  { value: 'carousel', label: 'Carruseles' },
];

/**
 * Grilla de piezas publicadas con sus resultados reales — complementa el
 * agregado mensual de "Resultados": aquí se ve CUÁL pieza específica
 * funcionó, no solo el total del mes (founder, 30-nov-2026).
 *
 * "Más eficaces" = leads calificados por cada 1.000 de alcance, no el total
 * absoluto — así una pieza chica que convirtió bien no queda enterrada
 * debajo de una con mucho alcance pero sin resultado.
 */
export function ContentPiecesGrid({
  pieces, accent, onOpen,
}: {
  pieces: ContentPiece[];
  accent: string;
  onOpen: (piece: ContentPiece) => void;
}) {
  const [formato, setFormato] = useState<ContentFormat | ''>('');
  const [orden, setOrden] = useState<Orden>('recientes');

  const allSnapshots = useContentMetricsStore((s) => s.snapshots);
  const allLeads = useLeadsStore((s) => s.leads);

  const publicadas = useMemo(() => pieces.filter((p) => p.status === 'published'), [pieces]);
  const conGuion = publicadas.filter((p) => p.script?.trim() || p.caption?.trim()).length;
  const sinGuion = publicadas.length - conGuion;

  const filas = useMemo(() => {
    const base = formato ? publicadas.filter((p) => p.format === formato) : publicadas;
    const conDatos = base.map((piece) => {
      const resultados = resultadosDePieza(piece.id, allSnapshots, allLeads);
      const alcance = alcanceTotalPieza(piece.id, allSnapshots);
      const eficacia = alcance > 0 ? (resultados.leadsCalificados / alcance) * 1000 : 0;
      return { piece, resultados, alcance, eficacia };
    });
    const ordenar = {
      recientes: (a: typeof conDatos[number], b: typeof conDatos[number]) =>
        (b.piece.publishDate ?? '').localeCompare(a.piece.publishDate ?? ''),
      mas_dm: (a: typeof conDatos[number], b: typeof conDatos[number]) => b.resultados.dmCount - a.resultados.dmCount,
      mas_eficaces: (a: typeof conDatos[number], b: typeof conDatos[number]) => b.eficacia - a.eficacia,
      mas_alcance: (a: typeof conDatos[number], b: typeof conDatos[number]) => b.alcance - a.alcance,
    }[orden];
    return [...conDatos].sort(ordenar);
  }, [publicadas, formato, orden, allSnapshots, allLeads]);

  return (
    <div className="space-y-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="inline-flex rounded-[10px] border border-border-default bg-bg-surface p-1">
          {FORMATOS_FILTRO.map((f) => (
            <button
              key={f.value}
              onClick={() => setFormato(f.value)}
              className="text-[12px] font-semibold rounded-[7px] px-3 py-1.5 transition-colors"
              style={formato === f.value ? { background: withAlpha(accent, 0.16), color: accent } : { color: 'var(--text-secondary)' }}
            >
              {f.label}
            </button>
          ))}
        </div>
        <div className="inline-flex rounded-[10px] border border-border-default bg-bg-surface p-1">
          {(Object.keys(ORDEN_LABEL) as Orden[]).map((o) => (
            <button
              key={o}
              onClick={() => setOrden(o)}
              className="text-[12px] font-semibold rounded-[7px] px-3 py-1.5 transition-colors"
              style={orden === o ? { background: withAlpha(accent, 0.16), color: accent } : { color: 'var(--text-secondary)' }}
            >
              {ORDEN_LABEL[o]}
            </button>
          ))}
        </div>
      </div>

      <div className="text-sm text-text-secondary">
        <strong className="text-text-primary">{publicadas.length} piezas</strong>
        {' · '}{conGuion} con guion, {sinGuion} publicadas sin guion
      </div>

      {filas.length === 0 ? (
        <div className="text-center text-text-muted text-sm py-12">Ninguna pieza publicada todavía{formato ? ` en ${FORMAT_LABEL[formato]}` : ''}.</div>
      ) : (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
          {filas.map(({ piece, resultados, alcance }) => (
            <PiezaCard key={piece.id} piece={piece} resultados={resultados} alcance={alcance} accent={accent} onOpen={() => onOpen(piece)} />
          ))}
        </div>
      )}
    </div>
  );
}

function PiezaCard({
  piece, resultados, alcance, accent, onOpen,
}: {
  piece: ContentPiece;
  resultados: ReturnType<typeof resultadosDePieza>;
  alcance: number;
  accent: string;
  onOpen: () => void;
}) {
  const snap = resultados.ultimoSnapshot;
  return (
    <button
      onClick={onOpen}
      className="text-left rounded-[12px] border border-border-default bg-bg-surface overflow-hidden hover:border-border-strong transition-colors flex flex-col"
    >
      <div className="h-28 bg-bg-base/60 flex items-center justify-between px-3 py-2">
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-bg-elevated text-text-secondary">
          {PLATFORM_META[piece.platform].emoji} EN {piece.platform === 'instagram' ? 'IG' : piece.platform.toUpperCase()}
        </span>
        <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full" style={{ background: withAlpha('#10B981', 0.18), color: '#34D399' }}>
          PUBLICADO
        </span>
      </div>
      <div className="px-3 py-2 border-b border-border-subtle">
        <div className="text-sm font-semibold text-text-primary truncate">{piece.title || 'Sin título'}</div>
        <div className="text-[11px] text-text-muted">{FORMAT_LABEL[piece.format]}</div>
      </div>
      <div className="px-3 py-2.5 grid grid-cols-2 gap-x-3 gap-y-1.5 text-[11px] flex-1">
        <Metrica label="Alcance" value={alcance.toLocaleString('es-CO')} />
        <Metrica label="Views" value={(snap?.impressions ?? 0).toLocaleString('es-CO')} />
        <Metrica label="Me gusta" value={String(snap?.likes ?? 0)} />
        <Metrica label="Comentarios" value={String(snap?.comments ?? 0)} />
        <Metrica label="DM" value={String(resultados.dmCount)} accent={resultados.dmCount > 0 ? accent : undefined} />
        <Metrica label="Calidad" value={resultados.calidadLabel ? `${resultados.calidadLabel} · ${resultados.scorePromedio}` : '—'} />
        <Metrica label="Leads" value={String(resultados.leadsCalificados)} />
        <Metrica label="Ventas" value={String(resultados.ventas)} accent={resultados.ventas > 0 ? '#34D399' : undefined} />
        <Metrica label="Facturado" value={resultados.facturado > 0 ? `$${resultados.facturado.toLocaleString('es-CO')}` : '—'} accent={resultados.facturado > 0 ? '#34D399' : undefined} />
        <Metrica label="ROAS" value={resultados.roas !== null ? `${resultados.roas.toFixed(1)}x` : '—'} />
      </div>
      <div className="px-3 py-2 border-t border-border-subtle text-[10px] text-text-muted">
        {piece.publishDate ? format(parseISO(piece.publishDate), "d MMM yyyy", { locale: es }) : '—'}
      </div>
    </button>
  );
}

function Metrica({ label, value, accent }: { label: string; value: string; accent?: string }) {
  return (
    <div>
      <div className="text-text-muted">{label}</div>
      <div className="font-semibold" style={accent ? { color: accent } : { color: 'var(--text-primary)' }}>{value}</div>
    </div>
  );
}
