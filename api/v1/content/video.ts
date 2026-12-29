/**
 * /api/v1/content/video   (POST, permiso write:content)
 *
 * El equipo entrega el VIDEO FINAL de una pieza ya creada, con su caption y la
 * hora propuesta de publicación. Dos pasos, porque un video de hasta 50 MB no
 * cabe en el cuerpo de una función (límite de Vercel: 4,5 MB):
 *
 *   1. { paso:'preparar', client_id, external_id, nombre_archivo, tamano_bytes, tipo,
 *        portada?: { tamano_bytes, tipo:'image/jpeg' } }
 *      → devuelve una dirección firmada para SUBIR el archivo directo al
 *        almacenamiento (PUT), válida 2 horas.
 *   2. { paso:'entregar', client_id, external_id, ruta, caption, publicar_en }
 *      → comprueba que el archivo existe y pesa ≤ 50 MB, y lo adjunta a la pieza.
 *
 * Límite duro (vive en la base, migración 077): la pieza queda SIEMPRE en
 * revisión, con aprobación pendiente y SIN programar. Solo la dueña aprueba en
 * la app; recién entonces el publicador (cada 10 min) la saca a la hora pedida.
 */

import { proteger, exito, error, errorInterno, CODIGOS, type Contexto } from '../_lib/auth';
import { prepararVideo, entregarVideo, mensajeDeError, VIDEO_MAX_BYTES, PORTADA_MAX_BYTES } from '../_lib/esquemas';

export const config = { runtime: 'edge' };

const BUCKET = 'client-assets';
const carpeta = (clientId: string, piezaId: string) => `contenido/${clientId}/${piezaId}/video`;
const carpetaPortada = (clientId: string, piezaId: string) => `contenido/${clientId}/${piezaId}/portada`;

/** Busca un archivo subido y devuelve su tamaño, o null si no está. */
async function tamanoSubido(ctx: Contexto, dir: string, nombre: string): Promise<number | null> {
  const { data, error: e } = await ctx.admin.storage.from(BUCKET).list(dir, { search: nombre, limit: 5 });
  if (e) throw e;
  const f = (data ?? []).find((x) => x.name === nombre);
  return f ? Number((f.metadata as { size?: number } | null)?.size ?? 0) : null;
}

/** La pieza existe, es de un cliente de ESTA agencia y no está publicada. */
async function buscarPieza(ctx: Contexto, clientId: string, externalId: string) {
  const { data, error: e } = await ctx.admin
    .from('content_pieces')
    .select('id, title, status, ig_media_id, clients!inner(agency_id)')
    .eq('client_id', clientId)
    .eq('external_id', externalId)
    .eq('clients.agency_id', ctx.agenciaId)
    .maybeSingle();
  if (e) throw e;
  return data as { id: string; title: string; status: string; ig_media_id: string | null } | null;
}

async function manejar(ctx: Contexto): Promise<Response> {
  const paso = (ctx.body as { paso?: unknown } | null)?.paso;

  if (paso === 'preparar') {
    const parsed = prepararVideo.safeParse(ctx.body ?? {});
    if (!parsed.success) return error(CODIGOS.DATOS_INVALIDOS, mensajeDeError(parsed.error), 400);
    const p = parsed.data;
    const pieza = await buscarPieza(ctx, p.client_id, p.external_id);
    if (!pieza) return error(CODIGOS.NO_ENCONTRADO, 'No hay una pieza con ese external_id en ese cliente.', 404);
    if (pieza.ig_media_id || pieza.status === 'published') {
      return error(CODIGOS.DATOS_INVALIDOS, 'La pieza ya está publicada: no se le puede cambiar el video.', 400);
    }
    const ext = p.tipo === 'video/quicktime' ? 'mov' : 'mp4';
    const ruta = `${carpeta(p.client_id, pieza.id)}/${Date.now()}.${ext}`;
    const { data, error: e } = await ctx.admin.storage.from(BUCKET).createSignedUploadUrl(ruta);
    if (e || !data) return errorInterno('POST /content/video preparar', e);
    let subidaPortada: Record<string, unknown> | null = null;
    if (p.portada) {
      const rutaP = `${carpetaPortada(p.client_id, pieza.id)}/${Date.now()}.jpg`;
      const { data: dp, error: ep } = await ctx.admin.storage.from(BUCKET).createSignedUploadUrl(rutaP);
      if (ep || !dp) return errorInterno('POST /content/video preparar portada', ep);
      subidaPortada = { metodo: 'PUT', url: dp.signedUrl, cabeceras: { 'Content-Type': 'image/jpeg' }, ruta: rutaP, vence_en_minutos: 120 };
    }
    return exito({
      subida: {
        metodo: 'PUT',
        url: data.signedUrl,
        cabeceras: { 'Content-Type': p.tipo },
        ruta,
        vence_en_minutos: 120,
      },
      subida_portada: subidaPortada,
      siguiente: 'Sube los archivos con PUT y luego llama { paso:"entregar", ruta, ruta_portada, caption, publicar_en }.',
    });
  }

  if (paso === 'entregar') {
    const parsed = entregarVideo.safeParse(ctx.body ?? {});
    if (!parsed.success) return error(CODIGOS.DATOS_INVALIDOS, mensajeDeError(parsed.error), 400);
    const p = parsed.data;
    const pieza = await buscarPieza(ctx, p.client_id, p.external_id);
    if (!pieza) return error(CODIGOS.NO_ENCONTRADO, 'No hay una pieza con ese external_id en ese cliente.', 404);

    // La ruta tiene que ser la que se preparó para ESTA pieza: si no, se podría
    // adjuntar un archivo de otro cliente u otra agencia.
    const dir = carpeta(p.client_id, pieza.id);
    if (!p.ruta.startsWith(`${dir}/`) || p.ruta.includes('..')) {
      return error(CODIGOS.DATOS_INVALIDOS, 'La ruta no corresponde a esta pieza. Usa la que devolvió el paso "preparar".', 400);
    }
    const tamano = await tamanoSubido(ctx, dir, p.ruta.slice(dir.length + 1));
    if (tamano === null) return error(CODIGOS.DATOS_INVALIDOS, 'El video no está subido todavía. Súbelo con PUT a la dirección del paso "preparar".', 400);
    if (tamano > VIDEO_MAX_BYTES) {
      await ctx.admin.storage.from(BUCKET).remove([p.ruta]);
      return error(CODIGOS.DATOS_INVALIDOS, 'El video pesa más de 50 MB: expórtalo más liviano.', 400);
    }

    let portada: string | null = null;
    if (p.ruta_portada) {
      const dirP = carpetaPortada(p.client_id, pieza.id);
      if (!p.ruta_portada.startsWith(`${dirP}/`) || p.ruta_portada.includes('..') || !p.ruta_portada.endsWith('.jpg')) {
        return error(CODIGOS.DATOS_INVALIDOS, 'La ruta de la portada no corresponde a esta pieza. Usa la que devolvió el paso "preparar".', 400);
      }
      const tP = await tamanoSubido(ctx, dirP, p.ruta_portada.slice(dirP.length + 1));
      if (tP === null) return error(CODIGOS.DATOS_INVALIDOS, 'La portada no está subida todavía.', 400);
      if (tP > PORTADA_MAX_BYTES) {
        await ctx.admin.storage.from(BUCKET).remove([p.ruta_portada]);
        return error(CODIGOS.DATOS_INVALIDOS, 'La portada pesa más de 8 MB (límite de Instagram).', 400);
      }
      portada = ctx.admin.storage.from(BUCKET).getPublicUrl(p.ruta_portada).data.publicUrl;
    }

    const url = ctx.admin.storage.from(BUCKET).getPublicUrl(p.ruta).data.publicUrl;
    const { data, error: e } = await ctx.admin.rpc('api_contenido_entregar_video', {
      p_agencia: ctx.agenciaId,
      p_client_id: p.client_id,
      p_external_id: p.external_id,
      p_media_url: url,
      p_caption: p.caption,
      p_publish_at: p.publicar_en,
      p_cover_url: portada,
    });
    if (e) {
      const m = e.message ?? '';
      if (m.includes('cliente_no_encontrado') || m.includes('pieza_no_encontrada')) {
        return error(CODIGOS.NO_ENCONTRADO, 'No hay una pieza con ese external_id en ese cliente.', 404);
      }
      if (m.includes('pieza_ya_publicada')) return error(CODIGOS.DATOS_INVALIDOS, 'La pieza ya está publicada.', 400);
      if (m.includes('pieza_publicandose')) return error(CODIGOS.DATOS_INVALIDOS, 'La pieza se está publicando en este momento.', 400);
      return errorInterno('POST /content/video entregar', e);
    }
    const fila = (Array.isArray(data) ? data[0] : data) as Record<string, unknown> | undefined;
    return exito({
      pieza: {
        id: fila?.id ?? pieza.id,
        titulo: fila?.titulo ?? pieza.title,
        estado: 'review',
        aprobacion: 'pending',
        publicar_en: p.publicar_en,
        video: url,
        portada,
      },
      aviso: portada
        ? 'Queda pendiente de aprobación. No se publica hasta que Marisol la apruebe en Project360.'
        : 'Queda pendiente de aprobación, SIN portada: Instagram usará el primer cuadro del video.',
    });
  }

  return error(CODIGOS.DATOS_INVALIDOS, 'Falta "paso": usa "preparar" y luego "entregar".', 400);
}

export default proteger({
  POST: { scope: 'write:content', ejecutar: manejar },
});
