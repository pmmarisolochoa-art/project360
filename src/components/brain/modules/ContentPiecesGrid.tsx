import { useMemo, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import type { ContentPiece, ContentFormat } from '@/types/content';
import { FORMAT_LABEL, PLATFORM_META } from '@/types/content';
import { useContentMetricsStore } from '@/store/useContentMetricsStore';
import { useLeadsStore } from '@/store/useLeadsStore';
import { resultadosDePieza, alcanceTotalPieza } from '@/utils/contentResultados';
import { withAlpha } from '@/utils/colorGenerator';
import { ExternalLink, ImageOff, Play, X } from 'lucide-react';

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
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 items-start">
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
    <div className="rounded-[12px] border border-border-default bg-bg-surface overflow-hidden hover:border-border-strong transition-colors flex flex-col">
      <PiezaMedia piece={piece} />
      <button onClick={onOpen} className="text-left flex flex-col flex-1">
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
    </div>
  );
}

const ES_VIDEO = /\.(mp4|mov|m4v|webm)(\?|$)/i;

/**
 * Miniatura de la pieza y su video, que se reproduce dentro de la misma
 * tarjeta (founder, 20-dic-2026). Orden de fuentes:
 *  1. Archivo de Instagram (igMediaUrl) → <video> nativo.
 *  2. Video sin archivo (Meta no lo entrega en reels con música con
 *     derechos) → se abre en Instagram. Su reproductor embebido tampoco los
 *     reproduce aquí: muestra "Watch on Instagram" (medido el 20-dic-2026),
 *     así que se dice la verdad en vez de mostrar un reproductor que no
 *     reproduce. Carruseles e imágenes → embebido de Instagram.
 *  3. Pieza sin Instagram con archivo final subido a la app (mediaUrls).
 * Los enlaces de Instagram caducan en días; la sincronización los renueva.
 */
function PiezaMedia({ piece }: { piece: ContentPiece }) {
  const [reproduciendo, setReproduciendo] = useState(false);
  const [rota, setRota] = useState(false);

  const subido = piece.mediaUrls?.[0];
  const video = piece.igMediaUrl ?? (subido && ES_VIDEO.test(subido) ? subido : undefined);
  const miniatura = piece.igThumbnailUrl ?? (subido && !ES_VIDEO.test(subido) ? subido : undefined);
  const esVideo = piece.igMediaType ? piece.igMediaType === 'VIDEO' : Boolean(video) || ['reel', 'video', 'short', 'story'].includes(piece.format);
  // El embebido solo sirve para lo que no es video (carrusel / imagen).
  const embed = piece.permalink && !esVideo ? `${piece.permalink.replace(/\/?$/, '/')}embed/` : undefined;
  // Una historia solo existe en Instagram 24 h: después no hay a dónde enviar.
  const esHistoria = piece.format === 'story';
  const historiaViva = esHistoria && !!piece.publishDate && Date.now() - new Date(piece.publishDate).getTime() < 24 * 3600 * 1000;
  const soloEnInstagram = esVideo && !video && Boolean(piece.permalink) && (!esHistoria || historiaViva);
  const historiaExpirada = esHistoria && !historiaViva && !video;
  const puedeReproducir = Boolean(video || embed);

  const badges = (
    <div className="absolute top-0 inset-x-0 flex items-center justify-between px-3 py-2 pointer-events-none">
      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-black/55 text-white backdrop-blur-sm">
        {PLATFORM_META[piece.platform].emoji} EN {piece.platform === 'instagram' ? 'IG' : piece.platform.toUpperCase()}
      </span>
      <span className="text-[10px] font-semibold px-2 py-0.5 rounded-full backdrop-blur-sm" style={{ background: withAlpha('#10B981', 0.35), color: '#ECFDF5' }}>
        PUBLICADO
      </span>
    </div>
  );

  if (reproduciendo) {
    return (
      <div className="relative aspect-[9/16] bg-black">
        {video ? (
          <video
            src={video}
            poster={miniatura}
            controls
            autoPlay
            playsInline
            className="absolute inset-0 h-full w-full object-contain"
            onError={() => setRota(true)}
          />
        ) : null}
        {video && rota ? (
          <div className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black text-white text-center px-6">
            <span className="text-[12px]">El enlace del video venció. Se renueva solo en la próxima actualización.</span>
            {piece.permalink ? (
              <a href={piece.permalink} target="_blank" rel="noopener noreferrer" className="text-[11px] font-semibold underline">Verlo en Instagram</a>
            ) : null}
          </div>
        ) : null}
        {!video && embed ? (
          <iframe
            src={embed}
            title={piece.title || 'Publicación de Instagram'}
            className="absolute inset-0 h-full w-full border-0 bg-white"
            allow="autoplay; encrypted-media; picture-in-picture"
            allowFullScreen
            loading="lazy"
          />
        ) : null}
        <button
          onClick={() => { setReproduciendo(false); setRota(false); }}
          aria-label="Cerrar video"
          className="absolute top-2 right-2 z-10 h-7 w-7 rounded-full bg-black/60 text-white flex items-center justify-center hover:bg-black/80"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  return (
    <div className="relative aspect-[4/5] bg-bg-base/60 overflow-hidden group">
      {miniatura && !rota ? (
        <img
          src={miniatura}
          alt={piece.title || 'Miniatura'}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="absolute inset-0 h-full w-full object-cover"
          onError={() => setRota(true)}
        />
      ) : (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-text-muted px-4 text-center">
          <ImageOff className="h-6 w-6" />
          <span className="text-[11px]">
            {piece.igMediaId ? 'La vista previa se renueva en la próxima actualización' : 'Sin archivo todavía'}
          </span>
        </div>
      )}
      {badges}
      {soloEnInstagram ? (
        <a
          href={piece.permalink}
          target="_blank"
          rel="noopener noreferrer"
          title="Meta no permite reproducir este reel fuera de Instagram (tiene música con derechos)"
          className="absolute inset-0 flex flex-col items-center justify-center gap-2 bg-black/0 group-hover:bg-black/20 transition-colors"
        >
          <span className="h-12 w-12 rounded-full bg-black/55 text-white flex items-center justify-center backdrop-blur-sm group-hover:scale-105 transition-transform">
            <Play className="h-5 w-5 ml-0.5" fill="currentColor" />
          </span>
          <span className="text-[10px] font-semibold px-2 py-1 rounded-full bg-black/60 text-white backdrop-blur-sm text-center leading-tight">
            {esHistoria ? <>Ver historia en Instagram<br />(disponible 24 h)</> : <>Se ve en Instagram<br />(música con derechos)</>}
          </span>
        </a>
      ) : null}
      {historiaExpirada ? (
        <span className="absolute bottom-2 left-2 text-[10px] font-semibold px-2 py-1 rounded-full bg-black/60 text-white backdrop-blur-sm">
          Historia ya expirada en Instagram
        </span>
      ) : null}
      {puedeReproducir ? (
        <button
          onClick={() => setReproduciendo(true)}
          aria-label={esVideo ? 'Reproducir video' : 'Ver publicación'}
          className="absolute inset-0 flex items-center justify-center bg-black/0 group-hover:bg-black/20 transition-colors"
        >
          <span className="h-12 w-12 rounded-full bg-black/55 text-white flex items-center justify-center backdrop-blur-sm group-hover:scale-105 transition-transform">
            {esVideo ? <Play className="h-5 w-5 ml-0.5" fill="currentColor" /> : <ExternalLink className="h-5 w-5" />}
          </span>
        </button>
      ) : null}
      {piece.permalink && !soloEnInstagram && !historiaExpirada ? (
        <a
          href={piece.permalink}
          target="_blank"
          rel="noopener noreferrer"
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-2 right-2 text-[10px] font-semibold px-2 py-1 rounded-full bg-black/55 text-white backdrop-blur-sm hover:bg-black/75"
        >
          Abrir en Instagram
        </a>
      ) : null}
    </div>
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
