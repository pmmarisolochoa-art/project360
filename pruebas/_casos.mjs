/**
 * Casos de prueba de la API pública v1.
 *
 * Lo ejecuta `npm run test:api` (ver `pruebas/api-v1.mjs`, que compila los
 * endpoints con un Supabase falso antes de importarlos).
 *
 * QUÉ CUBRE Y QUÉ NO
 * Cubre TODO el middleware con los endpoints reales: autenticación, permisos,
 * rate limit, aislamiento, validación, fugas en errores, cabeceras y audit
 * log. Lo que NO cubre es el SQL de la migración 033 — las funciones
 * `security definer` solo se pueden probar contra una base real. Ahí el
 * aislamiento está verificado por lectura del código, no por ejecución.
 */

import { createHash } from 'node:crypto';
import { estado, reset } from './stub-supabase.mjs';
import tasks from './.build/tasks.js';
import tarea from './.build/tarea.js';
import cambiarEstado from './.build/estado.js';
import meetings from './.build/meetings.js';
import clients from './.build/clients.js';
import team from './.build/team.js';
import ropre from './.build/ropre.js';
import deliverables from './.build/deliverables.js';
import video from './.build/video.js';
import content from './.build/content.js';

process.env.VITE_SUPABASE_URL = 'https://falso.supabase.co';
process.env.SUPABASE_SERVICE_ROLE_KEY = 'service-key-falsa';

const AG_A = '11111111-1111-4111-8111-111111111111';
const KEY_OK = 'pk_live_' + 'aBcDeFgHjKmNpQrStUvWxYz23456789A';
const hash = (k) => createHash('sha256').update(k).digest('hex');

const keyBase = (over = {}) => ({
  id: 'key-1', agencia_id: AG_A, scopes: ['read:tasks', 'write:tasks', 'read:meetings', 'write:meetings'],
  rate_limit: 100, activa: true, expira_en: null, key_hash: hash(KEY_OK), ...over,
});

const pedir = (handler, { url = 'https://app.com/api/v1/tasks', metodo = 'GET', key = KEY_OK, body, headers = {} } = {}) =>
  handler(new Request(url, {
    method: metodo,
    headers: {
      ...(key ? { authorization: `Bearer ${key}` } : {}),
      'x-forwarded-proto': 'https',
      ...(body !== undefined ? { 'content-type': 'application/json' } : {}),
      ...headers,
    },
    ...(body !== undefined ? { body: typeof body === 'string' ? body : JSON.stringify(body) } : {}),
  }));

let fallos = 0, total = 0;
const ok = (cond, msg) => { total++; if (!cond) { console.log('  ❌', msg); fallos++; } else console.log('  ✅', msg); };
const seccion = (t) => console.log(`\n── ${t} ${'─'.repeat(Math.max(0, 58 - t.length))}`);

// ═══ AUTENTICACIÓN ═══
seccion('PASO 2-3: autenticación');
reset({ keys: [keyBase()] });
let r = await pedir(tasks, { key: null });
ok(r.status === 401, `sin key → 401 (fue ${r.status})`);
ok((await r.clone().json()).error.code === 'no_autenticado', 'código no_autenticado');

r = await pedir(tasks, { key: 'pk_live_' + 'x'.repeat(32) });
ok(r.status === 401, `key inexistente → 401 (fue ${r.status})`);
ok(estado.llamadasRpc.length === 0, 'NO se consultó ningún dato con key inválida');

r = await pedir(tasks, { key: 'basura' });
ok(r.status === 401, 'key con forma inválida → 401');

reset({ keys: [keyBase({ activa: false })] });
const revocada = await (await pedir(tasks)).json();
reset({ keys: [keyBase({ key_hash: 'otro' })] });
const inexistente = await (await pedir(tasks)).json();
ok(JSON.stringify(revocada) === JSON.stringify(inexistente),
   'key REVOCADA e INEXISTENTE dan respuesta idéntica (no se filtra cuál existió)');

reset({ keys: [keyBase({ expira_en: new Date(Date.now() - 1000).toISOString() })] });
r = await pedir(tasks);
ok(r.status === 401 && (await r.json()).error.code === 'key_expirada', 'key expirada → 401 key_expirada');

// ═══ PERMISOS ═══
seccion('PASO 4: permisos (scopes)');
reset({ keys: [keyBase({ scopes: ['read:tasks'] })] });
r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'X' } });
ok(r.status === 403, `key de solo lectura intentando CREAR → 403 (fue ${r.status})`);
ok(estado.llamadasRpc.length === 0, 'no llegó a tocar la base');
r = await pedir(tasks);
ok(r.status === 200, 'esa misma key SÍ puede listar → 200');

reset({ keys: [keyBase({ scopes: ['read:tasks'] })] });
r = await pedir(meetings, { url: 'https://app.com/api/v1/meetings' });
ok(r.status === 403, 'key sin read:meetings no ve la agenda → 403');

// ═══ RATE LIMIT ═══
seccion('PASO 5: rate limit');
reset({ keys: [keyBase({ rate_limit: 10 })], conteo: 10 });
r = await pedir(tasks);
ok(r.status === 429, `en el límite → 429 (fue ${r.status})`);
ok(r.headers.get('retry-after') === '60', 'incluye Retry-After: 60');
ok(estado.llamadasRpc.length === 0, 'no se sirvieron datos al pasarse del límite');
reset({ keys: [keyBase({ rate_limit: 10 })], conteo: 9 });
ok((await pedir(tasks)).status === 200, 'justo debajo del límite → 200');

// ═══ AISLAMIENTO ═══
seccion('PASO 6: aislamiento por agencia');
reset({ keys: [keyBase()] });
await pedir(tasks, { url: 'https://app.com/api/v1/tasks?client_id=99999999-9999-4999-8999-999999999999' });
const args = estado.llamadasRpc[0].args;
ok(estado.llamadasRpc[0].nombre === 'api_tareas_listar', 'usa la función SQL, no la tabla directa');
ok(args.p_agencia === AG_A, 'el agencia_id viaja SIEMPRE desde la key, no del request');

reset({ keys: [keyBase()] });
await pedir(tasks, { url: 'https://app.com/api/v1/tasks?agencia_id=' + '2'.repeat(8) + '-2222-4222-8222-222222222222' });
ok(estado.llamadasRpc[0].args.p_agencia === AG_A,
   'mandar agencia_id en la query NO cambia la agencia consultada');

reset({ keys: [keyBase()] });
r = await pedir(tarea, { url: 'https://app.com/api/v1/tasks/33333333-3333-4333-8333-333333333333' });
ok(r.status === 404, `tarea de otra agencia → 404, nunca 403 (fue ${r.status})`);

// ═══ VALIDACIÓN ═══
seccion('Validación de entrada');
reset({ keys: [keyBase()] });
r = await pedir(tasks, { metodo: 'POST', body: '{roto' });
ok(r.status === 400 && (await r.json()).error.code === 'datos_invalidos', 'JSON malformado → 400');

r = await pedir(tasks, { metodo: 'POST', body: { client_id: 'no-uuid', titulo: 'X' } });
ok(r.status === 400, 'client_id que no es uuid → 400');

r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'X', es_privada: true } });
ok(r.status === 400, 'campo desconocido (es_privada) → 400, no se ignora');
ok((await r.json()).error.message.includes('privada'), 'el mensaje dice cuál campo sobra');

r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: '' } });
ok(r.status === 400, 'título vacío → 400');

r = await pedir(cambiarEstado, { url: 'https://app.com/api/v1/tasks/33333333-3333-4333-8333-333333333333/status', metodo: 'PATCH', body: { estado: 'archivado' } });
ok(r.status === 400, 'estado inexistente → 400 (no llega al CHECK de Postgres)');
ok((await r.json()).error.message.includes('pending'), 'el error lista los estados válidos');

r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'x'.repeat(500) } });
ok(r.status === 400, 'título de 500 chars → 400 (límite 300)');

// ── Etiqueta: dejó de ser texto libre (25-ago) ──────────────────────────────
// Antes aceptaba 60 caracteres cualesquiera. Como el SLA se busca POR etiqueta,
// un "Ads " con mayúscula o con espacio entraba sin queja y esa tarea quedaba
// fuera de toda medición de tiempos, en silencio.
r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'X', etiqueta: 'Ads ' } });
ok(r.status === 400, 'etiqueta inventada → 400 (antes entraba como texto libre)');
ok((await r.json()).error.message.includes('deliverable'), 'el error lista las etiquetas válidas');

reset({ keys: [keyBase()] });
r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'X', etiqueta: 'ads' } });
ok(r.status === 201 || r.status === 200, `etiqueta válida en minúscula → aceptada (fue ${r.status})`);

// ── La fecha de entrega sale de NUESTRO SLA, no de un 7 inventado ───────────
// Sin `fecha_limite`, la base ponía `now() + 7 días` — un número que no respeta
// los tiempos acordados. Ahora la pone el SLA según la etiqueta.
const diasHasta = (iso) => Math.round((new Date(iso).getTime() - Date.now()) / 86400000);

reset({ keys: [keyBase()] });
await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'Preparar la reunión', etiqueta: 'meeting' } });
let sla = estado.llamadasRpc.find((l) => l.nombre === 'api_tarea_crear')?.args;
ok(diasHasta(sla?.p_fecha_limite) === 1, `sin fecha + etiqueta 'meeting' → SLA de 1 día (fueron ${diasHasta(sla?.p_fecha_limite)})`);

reset({ keys: [keyBase()] });
await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'Entregable ROPRE', etiqueta: 'ropre' } });
sla = estado.llamadasRpc.find((l) => l.nombre === 'api_tarea_crear')?.args;
ok(diasHasta(sla?.p_fecha_limite) === 5, `sin fecha + etiqueta 'ropre' → SLA de 5 días (fueron ${diasHasta(sla?.p_fecha_limite)})`);

reset({ keys: [keyBase()] });
await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'Sin etiqueta' } });
sla = estado.llamadasRpc.find((l) => l.nombre === 'api_tarea_crear')?.args;
ok(diasHasta(sla?.p_fecha_limite) === 3, `sin fecha ni etiqueta → SLA de 'other', 3 días (fueron ${diasHasta(sla?.p_fecha_limite)})`);
ok(sla?.p_fecha_limite !== null, 'ya nunca llega null: la base no vuelve a inventar 7 días');

// ── Anti-duplicados por título (25-ago) ────────────────────────────────────
// Vivía solo en el navegador. Con la app de Ikigai escribiendo tareas, allá no
// hay navegador nuestro: cada reintento o doble clic creaba una copia.
const abiertas = (filas) => ({ api_tareas_listar: { data: filas, error: null } });

reset({ keys: [keyBase()], rpcResp: abiertas([{ id: 'aaaaaaaa-1111-4111-8111-111111111111', titulo: 'Montar la prueba de carga', estado: 'pending' }]) });
r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'Montar la prueba de carga' } });
ok(r.status === 409, `título repetido → 409 (fue ${r.status})`);
const dup = await r.json();
ok(dup.error.code === 'ya_existe', 'código propio `ya_existe`, distinto de datos_invalidos');
ok(dup.error.message.includes('aaaaaaaa-1111'), 'el error dice CUÁL tarea ya existe');
ok(!estado.llamadasRpc.some((l) => l.nombre === 'api_tarea_crear'), 'no llegó a crear nada');

// La comparación es la MISMA que usa la interfaz: sin acentos, sin mayúsculas,
// sin puntuación. Si esto falla, los dos guardias se separaron.
reset({ keys: [keyBase()], rpcResp: abiertas([{ id: 'bbbbbbbb-1111-4111-8111-111111111111', titulo: 'Revisión de ADS', estado: 'in_progress' }]) });
r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: '  revision   de  ads!! ' } });
ok(r.status === 409, 'mismo título con acentos, mayúsculas y espacios distintos → también 409');

// Una tarea ya cerrada NO bloquea: el mismo trabajo puede repetirse en otro ciclo.
reset({ keys: [keyBase()], rpcResp: abiertas([{ id: 'cccccccc-1111-4111-8111-111111111111', titulo: 'Reporte semanal', estado: 'completed' }]) });
r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'Reporte semanal' } });
ok(r.status === 201 || r.status === 200, `si la existente está completada → sí se crea (fue ${r.status})`);

// Con external_id manda la idempotencia de la función SQL, no el texto.
reset({ keys: [keyBase()], rpcResp: abiertas([{ id: 'dddddddd-1111-4111-8111-111111111111', titulo: 'Daily', estado: 'pending' }]) });
r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'Daily', external_id: 'paralelo:xyz:daily' } });
ok(r.status === 201 || r.status === 200, 'con external_id el guard de título se salta: son dos compromisos distintos');
ok(!estado.llamadasRpc.some((l) => l.nombre === 'api_tareas_listar'), 'y ni siquiera consulta: se ahorra la vuelta');

reset({ keys: [keyBase()] });
const pactada = new Date(Date.now() + 30 * 86400000).toISOString();
await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'Con fecha propia', etiqueta: 'ads', fecha_limite: pactada } });
sla = estado.llamadasRpc.find((l) => l.nombre === 'api_tarea_crear')?.args;
ok(diasHasta(sla?.p_fecha_limite) === 30, 'si mandan fecha, manda la suya: el SLA no la pisa');

reset({ keys: [keyBase()] });

r = await pedir(tasks, { metodo: 'POST', headers: { 'content-length': String(200 * 1024) }, body: { client_id: AG_A, titulo: 'X' } });
ok(r.status === 413, 'body declarado >100KB → 413');

r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'A', descripcion: 'x'.repeat(120 * 1024) } });
ok(r.status === 413, 'body REAL >100KB → 413 aunque no lo declare');

// ═══ ERRORES ═══
seccion('Fugas de información en errores');
reset({ keys: [keyBase()], rpcResp: { api_tareas_listar: { data: null, error: { message: 'column tasks.secreto_interno does not exist', code: '42703', hint: 'perhaps you meant...' } } } });
r = await pedir(tasks);
const cuerpo = await r.text();
ok(r.status === 500, 'error de Postgres → 500');
ok(!cuerpo.includes('secreto_interno') && !cuerpo.includes('42703') && !cuerpo.includes('hint'),
   'el mensaje de Postgres NO viaja al cliente');

reset({ keys: [keyBase()] });
r = await pedir(cambiarEstado, { url: 'https://app.com/api/v1/tasks/33333333-3333-4333-8333-333333333333/status', metodo: 'PATCH', body: { estado: 'completed' } });
// la rpc devuelve data:[] por defecto → no hay error → 200
reset({ keys: [keyBase()], rpcResp: { api_tarea_estado: { data: null, error: { message: 'tarea_en_revision' } } } });
r = await pedir(cambiarEstado, { url: 'https://app.com/api/v1/tasks/33333333-3333-4333-8333-333333333333/status', metodo: 'PATCH', body: { estado: 'completed' } });
ok(r.status === 409, `tarea en revisión → 409 (fue ${r.status})`);

reset({ keys: [keyBase()], rpcResp: { api_tarea_crear: { data: null, error: { message: 'cliente_no_encontrado' } } } });
r = await pedir(tasks, { metodo: 'POST', body: { client_id: '44444444-4444-4444-8444-444444444444', titulo: 'Tarea de un proyecto que no existe acá' } });
ok(r.status === 400, `cliente inexistente → 400 claro (fue ${r.status})`);
ok((await r.json()).error.message.includes('client_id'), 'el mensaje explica qué revisar');

// ═══ CABECERAS Y CORS ═══
seccion('Cabeceras de seguridad y CORS');
reset({ keys: [keyBase()] });
r = await pedir(tasks);
for (const [h, v] of [['x-content-type-options','nosniff'],['x-frame-options','DENY'],['cache-control','no-store']])
  ok(r.headers.get(h) === v, `${h}: ${v}`);
ok(!!r.headers.get('strict-transport-security'), 'Strict-Transport-Security presente');
ok(r.headers.get('access-control-allow-origin') === null,
   'SIN Access-Control-Allow-Origin (el navegador no puede llamarla)');

r = await pedir(tasks, { metodo: 'OPTIONS' });
ok(r.status === 204 && r.headers.get('access-control-allow-origin') === null, 'preflight no autoriza ningún origen');

r = await pedir(tasks, { metodo: 'DELETE' });
ok(r.status === 405, `DELETE → 405 (la API no borra nada, fue ${r.status})`);
ok(r.headers.get('allow') === 'GET, POST', 'Allow lista solo GET y POST');

reset({ keys: [keyBase()] });
r = await pedir(tasks, { headers: { 'x-forwarded-proto': 'http' } });
ok(r.status === 400 && (await r.json()).error.code === 'https_requerido', 'HTTP plano → rechazado');

// ═══ AUDIT LOG ═══
seccion('Audit log');
reset({ keys: [keyBase()] });
await pedir(tasks);
await new Promise((r) => setTimeout(r, 10));
ok(estado.requests.length === 1, 'la llamada quedó registrada');
ok(estado.requests[0].status_code === 200 && estado.requests[0].endpoint === '/api/v1/tasks', 'registra endpoint y status');
ok(typeof estado.requests[0].response_time_ms === 'number', 'registra el tiempo de respuesta');

reset({ keys: [keyBase()] });
await pedir(tasks, { key: 'pk_live_' + 'z'.repeat(32) });
await new Promise((r) => setTimeout(r, 10));
ok(estado.requests.length === 1 && estado.requests[0].status_code === 401,
   'los intentos FALLIDOS también se registran (sirve para detectar ataques)');
ok(!JSON.stringify(estado.requests[0]).includes('zzzz'), 'la key intentada NO se guarda en el log');

// ═══ SANEAMIENTO (S5D) ═══
seccion('Saneamiento de entrada y de logs');
reset({ keys: [keyBase()] });
r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'Tarea\u0000 con byte nulo' } });
ok(r.status === 201 || r.status === 200, `título con byte nulo → aceptado, no 500 (fue ${r.status})`);
let arg = estado.llamadasRpc.find((l) => l.nombre === 'api_tarea_crear')?.args;
ok(arg && !arg.p_titulo.includes('\u0000'), 'el byte nulo se quitó antes de llegar a Postgres');

reset({ keys: [keyBase()] });
r = await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: '   \u0007\u001b   ' } });
ok(r.status === 400, 'título de solo caracteres invisibles → 400 (cuenta como vacío)');

reset({ keys: [keyBase()] });
await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: "'; DROP TABLE tasks; --" } });
arg = estado.llamadasRpc.find((l) => l.nombre === 'api_tarea_crear')?.args;
ok(arg?.p_titulo === "'; DROP TABLE tasks; --",
   'intento de inyección SQL viaja como parámetro, sin concatenar (se guarda como texto)');

reset({ keys: [keyBase()] });
await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'Normal', descripcion: 'x'.repeat(3000) } });
await new Promise((r) => setTimeout(r, 10));
let logueado = estado.requests[0]?.request_body;
ok(String(logueado.descripcion).length < 600, 'el audit log recorta valores largos');
ok(String(logueado.descripcion).includes('recortado'), 'y marca que fueron recortados');

reset({ keys: [keyBase()] });
await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'X', api_key: KEY_OK } });
await new Promise((r) => setTimeout(r, 10));
logueado = estado.requests[0]?.request_body;
ok(logueado.api_key === '[redactado]', 'un secreto mandado por error queda REDACTADO en el log');
ok(!JSON.stringify(estado.requests[0]).includes(KEY_OK.slice(8)), 'la llave no aparece en ninguna parte del log');

// ═══ ATRIBUCIÓN DEL LOG ═══
seccion('Atribución del audit log');
reset({ keys: [keyBase({ activa: false })] });
r = await pedir(tasks);
await new Promise((r) => setTimeout(r, 10));
ok(r.status === 401, 'llave revocada → 401');
ok(estado.requests[0]?.agencia_id === AG_A,
   'la llamada de una llave REVOCADA se atribuye a su agencia (si no, sería invisible en el panel)');
ok(estado.requests[0]?.api_key_id === 'key-1', 'y se sabe qué llave fue');

reset({ keys: [keyBase({ expira_en: new Date(Date.now() - 1000).toISOString() })] });
await pedir(tasks);
await new Promise((r) => setTimeout(r, 10));
ok(estado.requests[0]?.agencia_id === AG_A, 'igual con una llave EXPIRADA');

reset({ keys: [keyBase()] });
await pedir(tasks, { key: 'pk_live_' + 'q'.repeat(32) });
await new Promise((r) => setTimeout(r, 10));
ok(estado.requests[0]?.agencia_id === null,
   'una llave DESCONOCIDA queda sin agencia — no hay a quién atribuírsela (limitación conocida)');

// ═══ TODO CAMINO REGISTRA (regresión del 06-ago) ═══
seccion('Ningún camino se salta el registro');
// El 405 no se registraba: su `return` era el único sin llamada al log. Se
// descubrió en producción, no acá — de ahí esta prueba.
reset({ keys: [keyBase()] });
r = await pedir(tasks, { metodo: 'DELETE' });
ok(r.status === 405, 'DELETE → 405');
ok(estado.requests.length === 1, 'el 405 SÍ queda registrado (antes se perdía)');
ok(estado.requests[0]?.status_code === 405, 'y con su código correcto');

reset({ keys: [keyBase({ scopes: ['read:tasks'] })] });
await pedir(tasks, { metodo: 'POST', body: { client_id: AG_A, titulo: 'X' } });
ok(estado.requests.length === 1 && estado.requests[0].status_code === 403,
   'el 403 de permiso queda registrado (alimenta la alerta de ataque)');

reset({ keys: [keyBase()] });
await pedir(tasks, { headers: { 'x-forwarded-proto': 'http' } });
ok(estado.requests.length === 1, 'el rechazo por HTTP también se registra');

reset({ keys: [keyBase()], rpcResp: { api_tareas_listar: { data: null, error: { message: 'boom' } } } });
await pedir(tasks);
ok(estado.requests.length === 1 && estado.requests[0].status_code === 500,
   'un error interno también se registra');

// El registro se ESPERA: al volver de la llamada la fila ya tiene que estar.
// Antes se lanzaba sin esperar y Vercel mataba la escritura al responder, lo
// que además dejaba al rate limit contando de menos.
reset({ keys: [keyBase()] });
await pedir(tasks);
ok(estado.requests.length === 1,
   'la fila existe SIN esperar nada más (el registro se completó antes de responder)');

reset({ keys: [keyBase()] });
for (let i = 0; i < 12; i++) await pedir(tasks);
ok(estado.requests.length === 12, `12 llamadas → 12 filas, ninguna perdida (fueron ${estado.requests.length})`);

console.log(`\n${'═'.repeat(62)}`);
// ═══ PASO 2: las cuatro lecturas nuevas ═══
seccion('Lecturas nuevas: clientes, equipo, ROPRE y entregables');

const NUEVAS = [
  { nombre: 'clients',      h: clients,      url: '/clients',      scope: 'read:clients',      rpc: 'api_clientes_listar',    campo: 'clientes' },
  { nombre: 'team',         h: team,         url: '/team',         scope: 'read:team',         rpc: 'api_equipo_listar',      campo: 'equipo' },
  { nombre: 'ropre',        h: ropre,        url: '/ropre',        scope: 'read:ropre',        rpc: 'api_ropre_listar',       campo: 'items' },
  { nombre: 'deliverables', h: deliverables, url: '/deliverables', scope: 'read:deliverables', rpc: 'api_entregables_listar', campo: 'entregables' },
];

for (const ep of NUEVAS) {
  const u = `https://app.com/api/v1${ep.url}`;

  // Con su permiso: responde y usa LA FUNCIÓN SQL, no la tabla. El aislamiento
  // vive en la base, así que si alguna vez esto consultara la tabla directa,
  // la service key se saltaría RLS y se filtrarían otras agencias.
  reset({ keys: [keyBase({ scopes: [ep.scope] })] });
  let r = await pedir(ep.h, { url: u });
  ok(r.status === 200, `GET ${ep.url} con permiso → 200 (fue ${r.status})`);
  ok(estado.llamadasRpc[0]?.nombre === ep.rpc, `${ep.url} llama a ${ep.rpc}, no a la tabla`);
  ok(estado.llamadasRpc[0]?.args?.p_agencia === AG_A, `${ep.url} filtra por la agencia de la key`);
  const cuerpoEp = await r.json();
  ok(cuerpoEp.success === true && ep.campo in (cuerpoEp.data ?? {}),
     `${ep.url} devuelve data.${ep.campo}`);
  ok('paginacion' in (cuerpoEp.data ?? {}), `${ep.url} pagina como los demás`);

  // Sin su permiso: 403. Una llave de tareas NO abre el resto.
  reset({ keys: [keyBase({ scopes: ['read:tasks'] })] });
  r = await pedir(ep.h, { url: u });
  ok(r.status === 403, `GET ${ep.url} sin permiso → 403 (fue ${r.status})`);

  // Solo lectura: escribir no existe todavía (Paso 2).
  reset({ keys: [keyBase({ scopes: [ep.scope] })] });
  r = await pedir(ep.h, { url: u, metodo: 'POST', body: { x: 1 } });
  ok(r.status === 405, `POST ${ep.url} → 405: en el Paso 2 solo se lee (fue ${r.status})`);
}

// Los permisos nuevos existen en la lista canónica Y en el CHECK de la base
// (migración 043). Si se separan, emitir la llave falla con un error críptico.
reset({ keys: [keyBase({ scopes: ['read:clients'] })] });
ok((await pedir(clients, { url: 'https://app.com/api/v1/clients' })).status === 200,
   'un permiso nuevo es aceptado por el middleware');


// ═══ CONTENIDO: entrega semanal de la Content Manager (27-dic-2026) ═══
seccion('Contenido: crear y listar piezas');
{
  const U = 'https://app.com/api/v1/content';
  const CLI = '22222222-2222-4222-8222-222222222222';
  const base = { client_id: CLI, titulo: 'Las personas correctas', formato: 'reel', guion: 'Hook…', caption: 'No tienes que…',
    fecha_publicacion: '2026-12-29', fecha_grabacion: '2026-12-27', fecha_edicion: '2026-12-28', external_id: 'lyra-2026-12-28-P14' };

  reset({ keys: [keyBase({ scopes: ['write:content'] })] });
  estado.rpcResp.api_contenido_crear = { data: [{ id: 'p-1', creada: true }], error: null };
  let r = await pedir(content, { url: U, metodo: 'POST', body: base });
  ok(r.status === 201, `POST /content con permiso → 201 (fue ${r.status})`);
  const llamada = estado.llamadasRpc.find((l) => l.nombre === 'api_contenido_crear');
  ok(!!llamada, 'crea por la función SQL, no contra la tabla');
  ok(llamada?.args?.p_agencia === AG_A, 'usa la agencia de la key');
  ok(llamada?.args?.p_recording_date === '2026-12-27T17:00:00.000Z' && llamada?.args?.p_editing_date === '2026-12-28T17:00:00.000Z',
     'pasa fecha de grabación y de edición');
  ok(llamada?.args?.p_publish_date === '2026-12-29T17:00:00.000Z',
     `una fecha sin hora cae al mediodía de Bogotá, no a medianoche UTC (fue ${llamada?.args?.p_publish_date})`);
  ok(llamada?.args?.p_external_id === 'lyra-2026-12-28-P14', 'pasa el external_id (idempotencia)');
  ok(!('p_status' in (llamada?.args ?? {})) && !('p_approval' in (llamada?.args ?? {})),
     'NO manda estado ni aprobación: los fija la base');

  reset({ keys: [keyBase({ scopes: ['write:content'] })] });
  estado.rpcResp.api_contenido_crear = { data: [{ id: 'p-1', creada: false }], error: null };
  r = await pedir(content, { url: U, metodo: 'POST', body: base });
  const cuerpo = await r.json();
  ok(r.status === 200 && cuerpo.data?.pieza?.ya_existia === true, 'reenvío con el mismo external_id → 200 ya_existia (no duplica)');

  for (const extra of [{ status: 'approved' }, { approval: 'approved' }, { publish_at: '2026-12-29T10:00:00Z' }]) {
    reset({ keys: [keyBase({ scopes: ['write:content'] })] });
    r = await pedir(content, { url: U, metodo: 'POST', body: { ...base, ...extra } });
    ok(r.status === 400 && estado.llamadasRpc.length === 0,
       `mandar ${Object.keys(extra)[0]} → 400 y no crea nada (la API no aprueba ni programa)`);
  }

  reset({ keys: [keyBase({ scopes: ['write:content'] })] });
  r = await pedir(content, { url: U, metodo: 'POST', body: { ...base, formato: 'tiktok' } });
  ok(r.status === 400, 'formato inválido → 400');

  reset({ keys: [keyBase({ scopes: ['write:content'] })] });
  estado.rpcResp.api_contenido_crear = { data: null, error: { message: 'cliente_no_encontrado' } };
  r = await pedir(content, { url: U, metodo: 'POST', body: base });
  ok(r.status === 400 && (await r.json()).error.code === 'no_encontrado', 'cliente de otra agencia → 400 no_encontrado');

  reset({ keys: [keyBase({ scopes: ['read:content'] })] });
  r = await pedir(content, { url: U, metodo: 'POST', body: base });
  ok(r.status === 403, 'solo lectura NO puede crear → 403');

  reset({ keys: [keyBase({ scopes: ['read:content'] })] });
  r = await pedir(content, { url: `${U}?client_id=${CLI}&desde=2026-12-28` });
  ok(r.status === 200, `GET /content con permiso → 200 (fue ${r.status})`);
  ok(estado.llamadasRpc[0]?.nombre === 'api_contenido_listar' && estado.llamadasRpc[0]?.args?.p_agencia === AG_A,
     'lista por la función SQL y filtra por la agencia de la key');

  reset({ keys: [keyBase({ scopes: ['write:tasks'] })] });
  r = await pedir(content, { url: U, metodo: 'POST', body: base });
  ok(r.status === 403, 'una llave de tareas NO crea contenido → 403');
}

// ═══ CONTENIDO: video final por la API + aprobación (29-dic-2026) ═══
seccion('Contenido: entregar video final');
{
  const U = 'https://app.com/api/v1/content/video';
  const CLI = '33333333-3333-4333-8333-333333333333';
  const PIEZA = { id: 'pz-1', client_id: CLI, external_id: 'R03', agency_id: AG_A, status: 'not_started', ig_media_id: null, title: 'Escuchar o consejo (R03)' };
  const prep = { paso: 'preparar', client_id: CLI, external_id: 'R03', nombre_archivo: 'R03.mp4', tamano_bytes: 30 * 1048576, tipo: 'video/mp4' };
  const llave = () => reset({ keys: [keyBase({ scopes: ['write:content'] })], piezas: [{ ...PIEZA }] });

  llave();
  let r = await pedir(video, { url: U, metodo: 'POST', body: prep });
  let c = await r.json();
  ok(r.status === 200 && c.data?.subida?.metodo === 'PUT' && c.data.subida.ruta.startsWith(`contenido/${CLI}/pz-1/video/`),
     `preparar → dirección firmada para subir directo (fue ${r.status})`);
  const ruta = c.data?.subida?.ruta;

  llave();
  r = await pedir(video, { url: U, metodo: 'POST', body: { ...prep, tamano_bytes: 51 * 1048576 } });
  ok(r.status === 400 && estado.subidasFirmadas.length === 0, 'video de más de 50 MB → 400 y no se prepara la subida');

  llave();
  r = await pedir(video, { url: U, metodo: 'POST', body: { ...prep, tipo: 'image/jpeg' } });
  ok(r.status === 400, 'un archivo que no es MP4/MOV → 400');

  // Aislamiento: la misma pieza, pero de un cliente de OTRA agencia.
  reset({ keys: [keyBase({ scopes: ['write:content'] })], piezas: [{ ...PIEZA, agency_id: 'otra-agencia' }] });
  r = await pedir(video, { url: U, metodo: 'POST', body: prep });
  ok(r.status === 404 && estado.subidasFirmadas.length === 0, 'pieza de otra agencia → 404, no se prepara subida');

  const entregar = { paso: 'entregar', client_id: CLI, external_id: 'R03', ruta, caption: 'Hoy no necesito consejos.', publicar_en: '2026-12-30 19:00' };

  llave();
  r = await pedir(video, { url: U, metodo: 'POST', body: entregar });
  ok(r.status === 400 && estado.llamadasRpc.length === 0, 'entregar sin haber subido el archivo → 400');

  llave(); estado.archivos[ruta] = 30 * 1048576;
  estado.rpcResp.api_contenido_entregar_video = { data: [{ id: 'pz-1', titulo: PIEZA.title, estado: 'review', aprobacion: 'pending' }], error: null };
  r = await pedir(video, { url: U, metodo: 'POST', body: entregar });
  c = await r.json();
  const l = estado.llamadasRpc.find((x) => x.nombre === 'api_contenido_entregar_video');
  ok(r.status === 200 && c.data?.pieza?.aprobacion === 'pending' && c.data.pieza.estado === 'review',
     `entregar → queda en revisión y pendiente (fue ${r.status})`);
  ok(l?.args?.p_agencia === AG_A, 'entregar usa la agencia de la llave');
  ok(l?.args?.p_publish_at === '2026-12-31T00:00:00.000Z', `"2026-12-30 19:00" se entiende en hora de Bogotá (fue ${l?.args?.p_publish_at})`);
  ok(!Object.keys(l?.args ?? {}).some((k) => /approv|status|aprob|estado/.test(k)), 'la API no manda aprobación ni estado: no puede aprobar');

  for (const extra of [{ aprobado: true }, { approval: 'approved' }, { status: 'scheduled' }]) {
    llave(); estado.archivos[ruta] = 30 * 1048576;
    r = await pedir(video, { url: U, metodo: 'POST', body: { ...entregar, ...extra } });
    ok(r.status === 400 && estado.llamadasRpc.length === 0, `mandar ${Object.keys(extra)[0]} → 400 y no toca la pieza`);
  }

  llave(); estado.archivos[ruta] = 52 * 1048576;
  r = await pedir(video, { url: U, metodo: 'POST', body: entregar });
  ok(r.status === 400 && estado.borrados.includes(ruta) && estado.llamadasRpc.length === 0,
     'el archivo subido pesa más de 50 MB → 400, se borra y no se adjunta');

  llave(); estado.archivos[`contenido/${CLI}/otra-pieza/video/x.mp4`] = 1000;
  r = await pedir(video, { url: U, metodo: 'POST', body: { ...entregar, ruta: `contenido/${CLI}/otra-pieza/video/x.mp4` } });
  ok(r.status === 400 && estado.llamadasRpc.length === 0, 'una ruta de otra pieza → 400 (no se adjunta un archivo ajeno)');

  llave();
  r = await pedir(video, { url: U, metodo: 'POST', body: { ...entregar, publicar_en: '2026-12-30' } });
  ok(r.status === 400, 'publicar_en sin hora → 400');

  reset({ keys: [keyBase({ scopes: ['read:content'] })], piezas: [{ ...PIEZA }] });
  r = await pedir(video, { url: U, metodo: 'POST', body: prep });
  ok(r.status === 403, 'una llave de solo lectura no sube videos → 403');
  // ── Portada del reel (Meta: solo JPEG, máx. 8 MB) ──
  const dirP = `contenido/${CLI}/pz-1/portada`;
  llave();
  r = await pedir(video, { url: U, metodo: 'POST', body: { ...prep, portada: { tamano_bytes: 300000, tipo: 'image/jpeg' } } });
  c = await r.json();
  ok(r.status === 200 && c.data?.subida_portada?.ruta?.startsWith(`${dirP}/`) && c.data.subida_portada.ruta.endsWith('.jpg') && estado.subidasFirmadas.length === 2,
     'preparar con portada → da también dirección firmada para el JPG');
  llave();
  r = await pedir(video, { url: U, metodo: 'POST', body: prep });
  c = await r.json();
  ok(r.status === 200 && c.data?.subida_portada === null, 'preparar sin portada → subida_portada vacía (es opcional)');
  llave();
  r = await pedir(video, { url: U, metodo: 'POST', body: { ...prep, portada: { tamano_bytes: 300000, tipo: 'image/png' } } });
  ok(r.status === 400 && estado.subidasFirmadas.length === 0, 'portada PNG → 400 (Instagram solo acepta JPG; el script convierte)');
  llave();
  r = await pedir(video, { url: U, metodo: 'POST', body: { ...prep, portada: { tamano_bytes: 9 * 1048576, tipo: 'image/jpeg' } } });
  ok(r.status === 400 && estado.subidasFirmadas.length === 0, 'portada de más de 8 MB → 400');

  const rutaP = `${dirP}/1.jpg`;
  llave(); estado.archivos[ruta] = 30 * 1048576; estado.archivos[rutaP] = 300000;
  estado.rpcResp.api_contenido_entregar_video = { data: [{ id: 'pz-1', titulo: PIEZA.title, estado: 'review', aprobacion: 'pending' }], error: null };
  r = await pedir(video, { url: U, metodo: 'POST', body: { ...entregar, ruta_portada: rutaP } });
  c = await r.json();
  let lp = estado.llamadasRpc.find((x) => x.nombre === 'api_contenido_entregar_video');
  ok(r.status === 200 && typeof lp?.args?.p_cover_url === 'string' && lp.args.p_cover_url.endsWith(rutaP) && c.data?.pieza?.portada,
     'entregar con portada → guarda su dirección pública');

  llave(); estado.archivos[ruta] = 30 * 1048576;
  estado.rpcResp.api_contenido_entregar_video = { data: [{ id: 'pz-1', titulo: PIEZA.title, estado: 'review', aprobacion: 'pending' }], error: null };
  r = await pedir(video, { url: U, metodo: 'POST', body: entregar });
  c = await r.json();
  lp = estado.llamadasRpc.find((x) => x.nombre === 'api_contenido_entregar_video');
  ok(r.status === 200 && lp?.args?.p_cover_url === null && /SIN portada/.test(c.data?.aviso ?? ''), 'entregar sin portada → avisa que irá sin portada');

  llave(); estado.archivos[ruta] = 30 * 1048576;
  r = await pedir(video, { url: U, metodo: 'POST', body: { ...entregar, ruta_portada: rutaP } });
  ok(r.status === 400 && estado.llamadasRpc.length === 0, 'portada anunciada pero no subida → 400');

  llave(); estado.archivos[ruta] = 30 * 1048576; estado.archivos[rutaP] = 9 * 1048576;
  r = await pedir(video, { url: U, metodo: 'POST', body: { ...entregar, ruta_portada: rutaP } });
  ok(r.status === 400 && estado.borrados.includes(rutaP) && estado.llamadasRpc.length === 0, 'portada subida de más de 8 MB → 400 y se borra');

  llave(); estado.archivos[ruta] = 30 * 1048576; estado.archivos[`contenido/${CLI}/otra/portada/1.jpg`] = 1000;
  r = await pedir(video, { url: U, metodo: 'POST', body: { ...entregar, ruta_portada: `contenido/${CLI}/otra/portada/1.jpg` } });
  ok(r.status === 400 && estado.llamadasRpc.length === 0, 'portada de otra pieza → 400');
}

console.log(fallos === 0 ? `🟢 ${total}/${total} PASARON` : `🔴 ${fallos} de ${total} FALLARON`);
process.exit(fallos ? 1 : 0);
