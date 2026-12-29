import { useEffect, useRef, useState } from 'react';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import {
  Link2, Copy, RefreshCw, Upload, X, Instagram, Send, CalendarClock, ExternalLink, AlertTriangle, Unlink, Loader2,
} from 'lucide-react';
import type { ContentPiece, ContentStatus } from '@/types/content';
import { estadoTrasAprobacion } from '@/utils/contentAprobacion';
import { useContentStore } from '@/store/useContentStore';
import { useContentMetricsStore } from '@/store/useContentMetricsStore';
import { ContentMetricsRepo, getContentPiece } from '@/services/repositories';
import { InstagramApi, estadoInstagram, subirArchivoPieza, type MediaIG } from '@/services/instagramApi';
import { toast } from '@/store/useToastStore';
import { withAlpha } from '@/utils/colorGenerator';
import { genId } from '@/utils/id';

/**
 * Lo que pasa con una pieza YA GUARDADA fuera del equipo (20-dic-2026):
 *  1. Archivo final (lo que se publica) — se sube al almacenamiento público
 *     porque Instagram exige un enlace directo (no Drive).
 *  2. Aprobación del cliente por enlace, sin que el cliente tenga cuenta.
 *  3. Instagram: vincular con la publicación real (métricas automáticas),
 *     publicar ya o programar. Un fallo se muestra y no se reintenta solo.
 *
 * `onChange` mantiene sincronizado el borrador del cajón: sin eso, al pulsar
 * "Guardar" el borrador viejo pisaría lo que acaba de cambiar aquí.
 */
export function ContentPublicacionPanel({
  piece, accent, readOnly, onChange, persistir,
}: {
  piece: ContentPiece;
  accent: string;
  readOnly: boolean;
  onChange: (patch: Partial<ContentPiece>) => void;
  /** Guarda lo escrito en el cajón antes de publicar (el servidor publica lo que está en la base). */
  persistir: () => Promise<void>;
}) {
  const update = useContentStore((s) => s.update);
  const replaceLocal = useContentStore((s) => s.replaceLocal);
  const replaceMetrics = useContentMetricsStore((s) => s.replaceForPieces);
  const [ig, setIg] = useState<{ connected: boolean; username: string | null } | null>(null);
  const [ocupado, setOcupado] = useState<string | null>(null);
  const [media, setMedia] = useState<MediaIG[] | null>(null);
  const [programarEn, setProgramarEn] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const esInstagram = piece.platform === 'instagram';
  const archivos = piece.mediaUrls ?? [];
  const aprobada = piece.approval === 'approved' || piece.status === 'approved' || piece.status === 'scheduled';
  const publicada = !!piece.igMediaId;

  useEffect(() => {
    if (!esInstagram) return;
    let vivo = true;
    estadoInstagram(piece.clientId).then((e) => { if (vivo) setIg(e); }).catch(() => { if (vivo) setIg({ connected: false, username: null }); });
    return () => { vivo = false; };
  }, [esInstagram, piece.clientId]);

  const cambiar = (patch: Partial<ContentPiece>) => {
    update(piece.id, patch);
    onChange(patch);
  };

  /** Relee la pieza y sus métricas tras una acción del servidor. */
  const refrescar = async () => {
    const fresca = await getContentPiece(piece.id);
    if (fresca) {
      replaceLocal(fresca);
      onChange({
        igMediaId: fresca.igMediaId, permalink: fresca.permalink, status: fresca.status, publishDate: fresca.publishDate,
        publishError: fresca.publishError, publishedVia: fresca.publishedVia, publishAt: fresca.publishAt,
      });
    }
    replaceMetrics([piece.id], await ContentMetricsRepo.listByPiece(piece.id));
  };

  const accion = async (nombre: string, fn: () => Promise<void>) => {
    setOcupado(nombre);
    try { await fn(); } catch (e) { toast.error((e as Error).message); await refrescar().catch(() => undefined); }
    finally { setOcupado(null); }
  };

  // ── Archivo final ──
  const subir = (files: FileList | null) => {
    if (!files?.length) return;
    void accion('subir', async () => {
      const urls: string[] = [];
      for (const f of Array.from(files)) urls.push(await subirArchivoPieza(piece.clientId, piece.id, f));
      const siguientes = piece.format === 'carousel' ? [...archivos, ...urls].slice(0, 10) : [urls[urls.length - 1]];
      cambiar({ mediaUrls: siguientes });
      toast.success(urls.length > 1 ? `${urls.length} archivos subidos` : 'Archivo subido');
    });
    if (fileRef.current) fileRef.current.value = '';
  };
  const quitarArchivo = (url: string) => cambiar({ mediaUrls: archivos.filter((u) => u !== url) });

  // ── Aprobación por enlace ──
  const enlace = piece.approvalToken ? `${window.location.origin}/client-portal/aprobar/${piece.approvalToken}` : '';
  const crearEnlace = () => {
    const token = genId();
    // Una pieza programada o publicada conserva su estado (si no, el cron no la
    // publica y nadie se entera). Misma regla que el servidor: contentAprobacion.ts.
    const estado = estadoTrasAprobacion(piece.status, 'enlace_enviado') as ContentStatus | null;
    cambiar({ approvalToken: token, approval: 'pending', clientFeedback: '', ...(estado ? { status: estado } : {}) });
    const url = `${window.location.origin}/client-portal/aprobar/${token}`;
    void navigator.clipboard.writeText(url).then(() => toast.success('Enlace creado y copiado. Mándaselo al cliente.'));
  };

  // ── Instagram ──
  const abrirVincular = () => void accion('media', async () => { setMedia((await InstagramApi.media(piece.clientId)).media); });
  const vincular = (m: MediaIG) => void accion('vincular', async () => {
    const r = await InstagramApi.vincular(piece.id, m.id);
    setMedia(null);
    await refrescar();
    if (r.errores?.length) toast.error(`Vinculada, pero no se leyeron las métricas: ${r.errores[0]}`);
    else toast.success('Vinculada. Las métricas ya llegaron y se actualizarán solas cada día.');
  });
  const desvincular = () => void accion('desvincular', async () => { await InstagramApi.desvincular(piece.id); await refrescar(); toast.success('Desvinculada'); });
  const actualizar = () => void accion('sync', async () => {
    const r = await InstagramApi.sincronizar(piece.clientId, piece.id);
    await refrescar();
    if (r.errores.length) toast.error(r.errores[0]); else toast.success('Métricas actualizadas desde Instagram');
  });

  const listoParaPublicar = (): string | null => {
    if (!ig?.connected) return 'Conecta Instagram de este cliente primero (pestaña Resultados).';
    if (!aprobada) return 'La pieza debe estar aprobada.';
    if (!archivos.length) return 'Sube el archivo final.';
    if (piece.format === 'carousel' && archivos.length < 2) return 'Un carrusel necesita al menos 2 archivos.';
    return null;
  };
  const publicar = () => {
    const falta = listoParaPublicar();
    if (falta) { toast.error(falta); return; }
    if (!window.confirm(`¿Publicar "${piece.title}" en @${ig?.username ?? 'Instagram'} ahora? Queda público de inmediato.`)) return;
    void accion('publicar', async () => {
      await persistir();
      const r = await InstagramApi.publicar(piece.id);
      await refrescar();
      if (r.estado === 'publicada') toast.success('¡Publicada en Instagram!');
      else toast.success('Instagram sigue procesando el video. Se publicará solo en los próximos minutos.');
    });
  };
  const programar = () => {
    const falta = listoParaPublicar();
    if (falta) { toast.error(falta); return; }
    if (!programarEn) { toast.error('Elige fecha y hora.'); return; }
    const cuando = new Date(programarEn);
    if (cuando.getTime() < Date.now() + 5 * 60 * 1000) { toast.error('Programa al menos 5 minutos en el futuro.'); return; }
    void accion('programar', async () => {
      await persistir();
      // Programar es aprobar: el publicador solo saca piezas con approval 'approved'.
      cambiar({ status: 'scheduled', approval: 'approved', approvalDate: new Date().toISOString(), publishAt: cuando.toISOString(), publishDate: cuando.toISOString(), publishError: '' });
      toast.success(`Programada para ${format(cuando, "EEE d 'de' MMM, h:mm a", { locale: es })}`);
    });
  };
  const cancelarProgramacion = () => cambiar({ status: 'approved', publishAt: undefined });

  const boton = (activo: boolean) => ({
    color: accent, borderColor: withAlpha(accent, 0.4), background: withAlpha(accent, activo ? 0.14 : 0.06),
  });

  return (
    <div className="space-y-4">
      {/* Archivo final */}
      <div className="rounded-[10px] border border-border-subtle bg-bg-base/30 p-3 space-y-2">
        <div className="flex items-center justify-between">
          <div className="text-xs font-medium text-text-secondary">
            Archivo final {piece.format === 'carousel' ? '(carrusel: hasta 10, en orden)' : ''}
          </div>
          {!readOnly && (
            <>
              <input ref={fileRef} type="file" className="hidden" multiple={piece.format === 'carousel'}
                accept="image/jpeg,image/png,video/mp4,video/quicktime" onChange={(e) => subir(e.target.files)} />
              <button onClick={() => fileRef.current?.click()} disabled={!!ocupado}
                className="text-[11px] inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 hover:brightness-125 disabled:opacity-50" style={boton(false)}>
                {ocupado === 'subir' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Upload className="h-3 w-3" />} Subir archivo
              </button>
            </>
          )}
        </div>
        {archivos.length === 0 ? (
          <div className="text-[11px] text-text-muted">Sin archivo. Para publicar desde la app sube aquí el video o imagen final (máx. 50 MB).</div>
        ) : (
          <div className="flex flex-wrap gap-2">
            {archivos.map((u, i) => (
              <div key={u} className="relative h-20 w-16 rounded-md overflow-hidden border border-border-subtle bg-bg-elevated">
                {/\.(mp4|mov|m4v)(\?|$)/i.test(u)
                  ? <video src={u} className="h-full w-full object-cover" muted />
                  : <img src={u} alt="" className="h-full w-full object-cover" />}
                <span className="absolute bottom-0 left-0 text-[9px] px-1 bg-black/60 text-white">{i + 1}</span>
                {!readOnly && (
                  <button onClick={() => quitarArchivo(u)} className="absolute top-0.5 right-0.5 rounded bg-black/60 text-white p-0.5" title="Quitar">
                    <X className="h-3 w-3" />
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </div>

      {/* Aprobación del cliente */}
      <div className="rounded-[10px] border border-border-subtle bg-bg-base/30 p-3 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="text-xs font-medium text-text-secondary">Aprobación del cliente</div>
          {!readOnly && (
            <button onClick={crearEnlace} className="text-[11px] inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 hover:brightness-125" style={boton(false)}>
              <Link2 className="h-3 w-3" /> {piece.approvalToken ? 'Nuevo enlace' : 'Crear enlace de aprobación'}
            </button>
          )}
        </div>
        {piece.approvalToken ? (
          <>
            <div className="flex items-center gap-1.5">
              <input readOnly value={enlace} className="flex-1 min-w-0 rounded-md border border-border-subtle bg-bg-surface px-2 py-1 text-[11px] text-text-secondary" />
              <button onClick={() => void navigator.clipboard.writeText(enlace).then(() => toast.success('Enlace copiado'))}
                className="rounded-md border border-border-subtle px-2 py-1 text-text-secondary hover:bg-bg-elevated" title="Copiar enlace">
                <Copy className="h-3 w-3" />
              </button>
            </div>
            <div className="text-[11px]">
              {piece.approval === 'approved' && <span className="text-status-success">✅ El cliente aprobó{piece.approvalDate ? ` el ${format(parseISO(piece.approvalDate), "d 'de' MMM", { locale: es })}` : ''}.</span>}
              {piece.approval === 'rejected' && <span className="text-status-danger">✏️ El cliente pidió cambios.</span>}
              {piece.approval === 'pending' && <span className="text-text-muted">Esperando respuesta del cliente.</span>}
            </div>
            {piece.clientFeedback && (
              <div className="text-[12px] rounded-md bg-bg-surface border border-border-subtle px-2 py-1.5 text-text-primary whitespace-pre-wrap">
                “{piece.clientFeedback}”
              </div>
            )}
          </>
        ) : (
          <div className="text-[11px] text-text-muted">El cliente ve la pieza en un enlace y aprueba o pide cambios, sin crear cuenta.</div>
        )}
      </div>

      {/* Instagram */}
      {esInstagram && (
        <div className="rounded-[10px] border border-border-subtle bg-bg-base/30 p-3 space-y-2.5">
          <div className="flex items-center gap-2 text-xs font-medium text-text-secondary">
            <Instagram className="h-3.5 w-3.5" /> Instagram {ig?.username ? `· @${ig.username}` : ''}
          </div>

          {ig && !ig.connected && (
            <div className="text-[11px] text-text-muted">Este cliente aún no conecta Instagram. Hazlo con “Conectar Instagram” en la pestaña Resultados.</div>
          )}

          {piece.publishError && (
            <div className="flex items-start gap-2 rounded-md px-2 py-1.5 text-[11px]" style={{ background: withAlpha('#EF4444', 0.12), color: '#F87171' }}>
              <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-0.5" />
              <div><strong>No se publicó:</strong> {piece.publishError} <span className="text-text-muted">No se reintenta sola: corrige y vuelve a publicar o programar.</span></div>
            </div>
          )}

          {ig?.connected && publicada && (
            <div className="space-y-2">
              <div className="flex items-center gap-2 text-[12px]">
                <span className="text-status-success">● Publicada{piece.publishedVia === 'app' ? ' desde Project360' : ''}</span>
                {piece.permalink && (
                  <a href={piece.permalink} target="_blank" rel="noreferrer" className="inline-flex items-center gap-1 underline text-text-secondary">
                    Ver en Instagram <ExternalLink className="h-3 w-3" />
                  </a>
                )}
              </div>
              <div className="flex flex-wrap gap-2">
                <button onClick={actualizar} disabled={!!ocupado} className="text-[11px] inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 hover:brightness-125 disabled:opacity-50" style={boton(false)}>
                  {ocupado === 'sync' ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />} Actualizar métricas
                </button>
                {!readOnly && (
                  <button onClick={desvincular} disabled={!!ocupado} className="text-[11px] inline-flex items-center gap-1.5 rounded-md border border-border-subtle px-2.5 py-1 text-text-muted hover:bg-bg-elevated disabled:opacity-50">
                    <Unlink className="h-3 w-3" /> Desvincular
                  </button>
                )}
              </div>
              <div className="text-[10px] text-text-muted">Las métricas llegan solas cada mañana. Meta no da retención por tramo ni por imagen del carrusel.</div>
            </div>
          )}

          {ig?.connected && !publicada && !readOnly && (
            <div className="space-y-2.5">
              {piece.status === 'scheduled' && piece.publishAt ? (
                <div className="flex items-center justify-between gap-2 rounded-md bg-bg-surface border border-border-subtle px-2 py-1.5 text-[12px]">
                  <span><CalendarClock className="inline h-3.5 w-3.5 mr-1" />Programada: {format(parseISO(piece.publishAt), "EEE d 'de' MMM, h:mm a", { locale: es })}</span>
                  <button onClick={cancelarProgramacion} className="text-[11px] text-text-muted underline">Cancelar</button>
                </div>
              ) : (
                <div className="flex flex-wrap items-center gap-2">
                  <button onClick={publicar} disabled={!!ocupado} className="text-[11px] inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 font-semibold hover:brightness-125 disabled:opacity-50" style={boton(true)}>
                    {ocupado === 'publicar' ? <Loader2 className="h-3 w-3 animate-spin" /> : <Send className="h-3 w-3" />} Publicar ahora
                  </button>
                  <input type="datetime-local" value={programarEn} onChange={(e) => setProgramarEn(e.target.value)}
                    className="rounded-md border border-border-subtle bg-bg-surface px-2 py-1 text-[11px]" />
                  <button onClick={programar} disabled={!!ocupado} className="text-[11px] inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1 hover:brightness-125 disabled:opacity-50" style={boton(false)}>
                    <CalendarClock className="h-3 w-3" /> Programar
                  </button>
                </div>
              )}
              {listoParaPublicar() && <div className="text-[10px] text-text-muted">Para publicar: {listoParaPublicar()}</div>}
              {/* La API de Instagram publica el archivo tal cual: no puede agregar
                  música de la biblioteca de Instagram (27-dic-2026). Un reel que
                  dependa de una canción de tendencia se publica desde la app de
                  Instagram, o con la música ya incrustada en el video. */}
              {(piece.format === 'reel' || piece.format === 'video' || piece.format === 'story') && (
                <div className="flex items-start gap-1.5 rounded-md border border-status-warning/30 bg-status-warning/[0.08] px-2 py-1.5 text-[11px] text-text-secondary">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 mt-px text-status-warning" />
                  <span>
                    El video debe llevar la <b>música ya incrustada</b>. Al publicar desde aquí, Instagram no deja agregar
                    música de su biblioteca. Si quieres una canción de Instagram, publica este reel desde la app de Instagram.
                  </span>
                </div>
              )}

              <div className="pt-1 border-t border-border-subtle">
                <button onClick={abrirVincular} disabled={!!ocupado} className="mt-2 text-[11px] inline-flex items-center gap-1.5 text-text-secondary underline disabled:opacity-50">
                  {ocupado === 'media' && <Loader2 className="h-3 w-3 animate-spin" />} ¿Ya la publicaste a mano? Vincúlala con su publicación
                </button>
              </div>
            </div>
          )}

          {media && (
            <div className="rounded-md border border-border-subtle bg-bg-surface p-2 space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-text-secondary">
                Elige la publicación de esta pieza
                <button onClick={() => setMedia(null)}><X className="h-3.5 w-3.5" /></button>
              </div>
              <div className="max-h-72 overflow-y-auto grid grid-cols-3 gap-1.5">
                {media.map((m) => (
                  <button key={m.id} disabled={!!m.pieza || !!ocupado} onClick={() => vincular(m)}
                    title={m.pieza ? `Ya vinculada a "${m.pieza.title}"` : (m.caption ?? '').slice(0, 120)}
                    className="relative text-left rounded-md overflow-hidden border border-border-subtle hover:border-text-secondary disabled:opacity-40">
                    {m.thumbnail ? <img src={m.thumbnail} alt="" className="h-24 w-full object-cover" /> : <div className="h-24 bg-bg-elevated" />}
                    <div className="px-1 py-0.5 text-[9px] text-text-muted">
                      {format(parseISO(m.timestamp), 'd MMM', { locale: es })} · {m.productType === 'REELS' ? 'Reel' : m.mediaType === 'CAROUSEL_ALBUM' ? 'Carrusel' : 'Post'}
                    </div>
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
