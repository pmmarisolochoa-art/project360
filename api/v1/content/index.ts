/**
 * /api/v1/content
 *
 *   GET  → lista piezas de contenido de la agencia de la key   (read:content)
 *   POST → crea una pieza                                       (write:content)
 *
 * Existe para la entrega semanal de la Content Manager (27-dic-2026): cada
 * sábado carga dos semanas de piezas con guion, caption y las fechas de
 * grabación, edición y publicación.
 *
 * Límite duro: una pieza creada aquí entra SIEMPRE "Sin empezar" con
 * aprobación "pendiente" (lo fija la función de la base, migración 075). La
 * API no aprueba, no programa y no publica.
 *
 * Como tareas y leads, no toca `content_pieces` directo: llama a
 * `api_contenido_crear` / `api_contenido_listar`, que aíslan por agencia dentro
 * de la base.
 */

import { proteger, exito, error, errorInterno, CODIGOS, type Contexto } from '../_lib/auth';
import { crearContenido, filtrosContenido, mensajeDeError } from '../_lib/esquemas';

export const config = { runtime: 'edge' };

async function listar(ctx: Contexto): Promise<Response> {
  const parsed = filtrosContenido.safeParse(Object.fromEntries(ctx.params));
  if (!parsed.success) {
    return error(CODIGOS.DATOS_INVALIDOS, mensajeDeError(parsed.error), 400);
  }
  const f = parsed.data;
  const { data, error: e } = await ctx.admin.rpc('api_contenido_listar', {
    p_agencia: ctx.agenciaId,
    p_client_id: f.client_id ?? null,
    p_desde: f.desde ?? null,
    p_hasta: f.hasta ?? null,
    p_limite: f.limite,
    p_offset: f.offset,
  });
  if (e) return errorInterno('GET /content', e);
  const filas = (data ?? []) as unknown[];
  return exito({
    piezas: filas,
    paginacion: { limite: f.limite, offset: f.offset, hay_mas: filas.length === f.limite },
  });
}

async function crear(ctx: Contexto): Promise<Response> {
  const parsed = crearContenido.safeParse(ctx.body ?? {});
  if (!parsed.success) {
    return error(CODIGOS.DATOS_INVALIDOS, mensajeDeError(parsed.error), 400);
  }
  const p = parsed.data;
  const { data, error: e } = await ctx.admin.rpc('api_contenido_crear', {
    p_agencia: ctx.agenciaId,
    p_client_id: p.client_id,
    p_titulo: p.titulo,
    p_formato: p.formato,
    p_guion: p.guion ?? null,
    p_caption: p.caption ?? null,
    p_publish_date: p.fecha_publicacion ?? null,
    p_recording_date: p.fecha_grabacion ?? null,
    p_editing_date: p.fecha_edicion ?? null,
    p_notas: p.notas_produccion ?? null,
    p_external_id: p.external_id ?? null,
  });
  if (e) {
    if (e.message?.includes('cliente_no_encontrado')) {
      return error(
        CODIGOS.NO_ENCONTRADO,
        'No existe un cliente con ese client_id, o no pertenece a esta cuenta.',
        400,
      );
    }
    return errorInterno('POST /content', e);
  }
  const fila = (Array.isArray(data) ? data[0] : data) as { id: string; creada: boolean } | undefined;
  if (!fila?.id) return errorInterno('POST /content', new Error('La base no devolvió la pieza.'));
  // 201 si se creó; 200 si ya existía con ese external_id (reenvío idempotente).
  return exito({ pieza: { id: fila.id, ya_existia: !fila.creada } }, fila.creada ? 201 : 200);
}

export default proteger({
  GET: { scope: 'read:content', ejecutar: listar },
  POST: { scope: 'write:content', ejecutar: crear },
});
