import { useMemo, useState } from 'react';
import { motion, AnimatePresence } from 'framer-motion';
import { X, Plus, Upload, Search, Trash2, Copy, ChevronDown } from 'lucide-react';
import { ImportarLeadsCSVModal } from './ImportarLeadsCSVModal';
import { LeadsDuplicadosModal } from './LeadsDuplicadosModal';
import { LeadsCSVLimpiarModal } from './LeadsCSVLimpiarModal';
import { detectarLeadsDuplicados } from '@/utils/leadDedup';
import { calcularContadoresSeguimiento, flagsDeSeguimiento, type SeguimientoFlag } from '@/utils/leadSeguimiento';
import { resumenVentas, totalCobradoLead, saldoPendienteLead, comisionLead, cuotasConEstado, parseFechaLocal } from '@/utils/ventas';
import { patchPlanCuotas } from '@/utils/planCuotas';
import type { Client } from '@/types/client';
import type { Lead, LeadEvent, LeadStage, LeadSource } from '@/types/lead';
import { LEAD_STAGES, LEAD_STAGE_LABELS, LEAD_SOURCES, LEAD_SOURCE_LABELS } from '@/types/lead';
import { useLeadsStore } from '@/store/useLeadsStore';
import { useTeamMembersStore } from '@/store/useTeamMembersStore';
import { useAuthStore, veGlobal } from '@/store/useAuthStore';
import { useClientMode } from '@/hooks/useClientMode';
import { Badge } from '@/components/ui/Badge';
import { toast } from '@/store/useToastStore';
import { cn } from '@/utils/cn';
import { withAlpha } from '@/utils/colorGenerator';

const SOURCE_TONE: Record<LeadSource, 'info' | 'success' | 'warning' | 'neutral'> = {
  meta_ads: 'info', reel: 'success', story: 'success', carrusel: 'success', perfil: 'warning', referido: 'warning', whatsapp: 'success', dm: 'success', otro: 'neutral',
};

const ASISTIO_OPTIONS = ['', 'Sí', 'No', 'Reprogramó'];
const RESULTADO_OPTIONS = ['', 'Cerró', 'Objeción de precio', 'Pidió tiempo para decidir', 'No calificó', 'No asistió', 'Reagendó', 'Otro'];

/**
 * Catálogo de productos — sugerencias de autocompletar (datalist), no un
 * enum cerrado: cualquier cliente puede escribir lo que venda, esto solo
 * ahorra tecleo para los programas más comunes. Al elegir uno exacto, rellena
 * el precio pactado solo.
 */
const PRODUCTOS_SUGERIDOS: Array<{ nombre: string; precio: number }> = [
  { nombre: 'Sprint 1:1', precio: 4997 },
  { nombre: 'RPM Method', precio: 3997 },
];

/**
 * Color del punto de "banda" en la tarjeta — banda es texto libre por cliente
 * (migración 050), así que solo se reconocen los nombres más comunes de un
 * semáforo de calificación; cualquier otro valor cae al gris neutro.
 */
const BANDA_COLOR: Record<string, string> = {
  verde: '#0CA30C', amarillo: '#D08A00', rojo: '#D03B3B', 'rojo-aviso': '#D03B3B', eliminado: '#D03B3B', parcial: '#8A8F98',
};
function normalizarBanda(b: string): string {
  return b.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim();
}

/**
 * Opciones manuales del semáforo — cualquier lead, no solo los que traen
 * calificación de un formulario externo (founder, 20-oct-2026: la banda solo
 * se veía en los leads de Meta Ads porque solo esos la traían importada; el
 * resto del equipo no tenía forma de ponerla a mano).
 */
const BANDA_OPCIONES: Array<{ value: 'verde' | 'amarillo' | 'rojo'; label: string }> = [
  { value: 'verde', label: '🟢 Verde' },
  { value: 'amarillo', label: '🟡 Amarillo' },
  { value: 'rojo', label: '🔴 Rojo' },
];
/** Centinela para "el valor que ya traía del formulario externo, distinto del semáforo estándar". */
const BANDA_EXTERNA = '__externo__';

const CUOTA_ESTADO_COLOR: Record<'pagada' | 'vencida' | 'pendiente', string> = {
  pagada: '#0CA30C', vencida: '#D03B3B', pendiente: '#D08A00',
};
const formatoCuotaFecha = (fecha: string) => parseFechaLocal(fecha).toLocaleDateString('es-CO', { day: 'numeric', month: 'short' });

type Period = 'hoy' | '7d' | '15d' | '30d' | '60d' | 'rango';
const PERIOD_LABELS: Record<Period, string> = {
  hoy: 'Hoy', '7d': '7 días', '15d': '15 días', '30d': '30 días', '60d': '60 días', rango: 'Rango',
};

function periodStart(period: Period): Date {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  if (period === 'hoy') return d;
  const days = period === '7d' ? 7 : period === '15d' ? 15 : period === '30d' ? 30 : 60;
  d.setDate(d.getDate() - days);
  return d;
}

/**
 * "YYYY-MM-DD" (de un <input type="date">) → medianoche LOCAL, no UTC.
 * `new Date('2026-10-07')` a secas interpreta UTC — en un huso detrás de
 * UTC (Miami, Colombia) eso corre el límite ~5h y mete leads del día
 * anterior como "de hoy", distinto de lo que cuenta "Hoy" arriba (que sí usa
 * hora local vía `setHours`). Mismo truco que ya usaba el límite "hasta".
 */
function fechaLocal(yyyyMmDd: string, finDelDia: boolean): Date {
  return new Date(`${yyyyMmDd}T${finDelDia ? '23:59:59' : '00:00:00'}`);
}

export function VentasModule({ client, readOnly = false }: { client: Client; readOnly?: boolean }) {
  const allLeads = useLeadsStore((s) => s.leads);
  const leads = useMemo(() => allLeads.filter((l) => l.clientId === client.id), [allLeads, client.id]);
  const addLead = useLeadsStore((s) => s.add);
  const updateLead = useLeadsStore((s) => s.update);
  const removeLead = useLeadsStore((s) => s.remove);
  const moveStage = useLeadsStore((s) => s.moveStage);
  const { isMember } = useClientMode(client.id);
  const authUser = useAuthStore((s) => s.user);
  const userRole = useAuthStore((s) => s.role);
  const clientAccess = useAuthStore((s) => s.clientAccess);
  const actor = { nombre: (isMember ? clientAccess?.nombre : undefined) ?? authUser?.email ?? 'Equipo' };
  const allMembers = useTeamMembersStore((s) => s.members);
  const allEvents = useLeadsStore((s) => s.events);
  /**
   * De dónde se importó cada lead — distinto de `fuente` (canal de
   * marketing: Meta Ads/Reel/etc). Se deriva del primer evento del "viaje
   * del lead" porque no hay un campo dedicado todavía (founder, 04-oct-2026:
   * necesitaba ver esto para poder limpiar los de CSV sin tocar los de API).
   */
  const origenImportPorLead = useMemo(() => {
    const m = new Map<string, 'csv'>();
    for (const e of allEvents) {
      if (e.nota === 'Importado desde CSV') m.set(e.leadId, 'csv');
    }
    return m;
  }, [allEvents]);
  const members = useMemo(() => allMembers.filter((m) => m.clientId === client.id), [allMembers, client.id]);
  const setters = useMemo(() => members.filter((m) => m.rol === 'setter'), [members]);
  const closers = useMemo(() => members.filter((m) => m.rol === 'closer'), [members]);

  const [tab, setTab] = useState<'pipeline' | 'kpis'>('pipeline');
  const [busqueda, setBusqueda] = useState('');
  const [period, setPeriod] = useState<Period>('30d');
  const [rangeStart, setRangeStart] = useState('');
  const [rangeEnd, setRangeEnd] = useState('');

  // Filtros del Pipeline (Kanban) — a propósito SEPARADOS del período de
  // arriba: ese acota KPIs/gráficas, estos acotan qué tarjetas se ven, y son
  // dos preguntas distintas ("¿cómo va el mes?" vs "¿qué tiene fulano hoy?").
  const [filtroSetter, setFiltroSetter] = useState('');
  const [filtroCloser, setFiltroCloser] = useState('');
  const [filtroFuente, setFiltroFuente] = useState<LeadSource | ''>('');
  /** Clic en una cajita de seguimiento (Sin contactar/Sin dueño/No-show/Sin
   * respuesta) filtra el Kanban a esos leads — no es una etapa nueva, es la
   * misma heurística que ya cuenta, ahora con forma de llegar a los leads
   * (founder, 21-oct-2026; las etapas del Kanban son fijas a propósito, ver
   * types/lead.ts). Clic de nuevo lo quita. */
  const [filtroSeguimiento, setFiltroSeguimiento] = useState<SeguimientoFlag | null>(null);
  // Qué fecha del lead usa el rango de abajo — creación (cuándo entró) o
  // cierre (cuándo se ganó/perdió, `closedAt`). Un lead sin cerrar no tiene
  // `closedAt`, así que filtrar por "Cierre" naturalmente solo muestra
  // ganados/perdidos en ese rango (founder, 07-oct-2026).
  const [filtroCampoFecha, setFiltroCampoFecha] = useState<'creado' | 'cierre'>('creado');
  const [filtroDesde, setFiltroDesde] = useState('');
  const [filtroHasta, setFiltroHasta] = useState('');

  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [cuotasAbierto, setCuotasAbierto] = useState(true);
  const [addOpen, setAddOpen] = useState(false);
  const [importOpen, setImportOpen] = useState(false);
  const [duplicadosOpen, setDuplicadosOpen] = useState(false);
  const [limpiarCSVOpen, setLimpiarCSVOpen] = useState(false);
  // Alerta automática: se recalcula cada vez que cambian los leads del
  // cliente, no solo al hacer click — así no hace falta acordarse de abrirla.
  const gruposDuplicados = useMemo(() => detectarLeadsDuplicados(allLeads, client.id), [allLeads, client.id]);
  const totalDuplicados = gruposDuplicados.reduce((n, g) => n + g.eliminar.length, 0);
  const [draggedId, setDraggedId] = useState<string | null>(null);
  const [dragOverStage, setDragOverStage] = useState<LeadStage | null>(null);
  /** Lead a punto de marcarse "Perdido" — pide el motivo antes de confirmar el movimiento. */
  const [lostPending, setLostPending] = useState<Lead | null>(null);

  const selected = leads.find((l) => l.id === selectedId) ?? null;
  const accent = client.primaryColor;

  // Búsqueda del Pipeline — filtra las tarjetas del Kanban sin tocar los
  // KPIs/gráficas, que siguen sobre el universo completo del período.
  const termino = busqueda.trim().toLowerCase();
  const hayFiltrosPipeline = !!(filtroSetter || filtroCloser || filtroFuente || filtroDesde || filtroHasta || filtroSeguimiento);

  // Usado por el filtro de seguimiento del Kanban (abajo) y por los
  // contadores (más abajo) — una sola fuente para ambos.
  const eventosDelCliente = useMemo(() => {
    const ids = new Set(leads.map((l) => l.id));
    return allEvents.filter((e) => ids.has(e.leadId));
  }, [allEvents, leads]);
  const eventosPorLead = useMemo(() => {
    const m = new Map<string, LeadEvent[]>();
    for (const e of eventosDelCliente) {
      const lista = m.get(e.leadId) ?? [];
      lista.push(e);
      m.set(e.leadId, lista);
    }
    return m;
  }, [eventosDelCliente]);

  const leadsKanban = useMemo(() => {
    let out = leads;
    if (termino) {
      out = out.filter((l) =>
        [l.nombre, l.telefono, l.email, l.perfilRol].some((v) => v?.toLowerCase().includes(termino)),
      );
    }
    if (filtroSetter) out = out.filter((l) => l.setterId === filtroSetter);
    if (filtroCloser) out = out.filter((l) => l.closerId === filtroCloser);
    if (filtroFuente) out = out.filter((l) => l.fuente === filtroFuente);
    if (filtroDesde || filtroHasta) {
      const campo = filtroCampoFecha === 'cierre' ? 'closedAt' : 'createdAt';
      if (filtroDesde) {
        const d = fechaLocal(filtroDesde, false);
        out = out.filter((l) => { const v = l[campo]; return !!v && new Date(v) >= d; });
      }
      if (filtroHasta) {
        const h = fechaLocal(filtroHasta, true);
        out = out.filter((l) => { const v = l[campo]; return !!v && new Date(v) <= h; });
      }
    }
    if (filtroSeguimiento) {
      const ahora = Date.now();
      out = out.filter((l) => flagsDeSeguimiento(l, eventosPorLead.get(l.id) ?? [], ahora, 5).has(filtroSeguimiento));
    }
    return out;
  }, [leads, termino, filtroSetter, filtroCloser, filtroFuente, filtroCampoFecha, filtroDesde, filtroHasta, filtroSeguimiento, eventosPorLead]);

  // El Pipeline (Kanban) siempre muestra el estado VIVO — el filtro de período
  // solo acota qué leads entran a los KPIs y las gráficas, no esconde tarjetas.
  const leadsPeriodo = useMemo(() => {
    if (period === 'rango') {
      if (!rangeStart && !rangeEnd) return leads;
      const start = rangeStart ? fechaLocal(rangeStart, false) : null;
      const end = rangeEnd ? fechaLocal(rangeEnd, true) : null;
      return leads.filter((l) => {
        const t = new Date(l.createdAt);
        return (!start || t >= start) && (!end || t <= end);
      });
    }
    const start = periodStart(period);
    return leads.filter((l) => new Date(l.createdAt) >= start);
  }, [leads, period, rangeStart, rangeEnd]);

  // ── Dashboard: embudo por etapa, leads por fuente (sobre el período) ──
  const porEtapa = LEAD_STAGES.map((etapa) => ({ etapa, n: leadsPeriodo.filter((l) => l.etapa === etapa).length }));
  const maxEtapa = Math.max(1, ...porEtapa.map((p) => p.n));
  const porFuente = LEAD_SOURCES
    .map((fuente) => ({ fuente, n: leadsPeriodo.filter((l) => l.fuente === fuente).length }))
    .filter((f) => f.n > 0);
  const totalFuente = porFuente.reduce((s, f) => s + f.n, 0) || 1;

  /**
   * Las cifras de dinero NO comparten el filtro de `leadsPeriodo` (por
   * `createdAt`) — cada una usa la fecha que de verdad le corresponde. Bug
   * real visto con datos (founder, 21-oct-2026): "Ariel Blanco" entró el
   * 11-oct y se ganó el 20-oct; con el período "7 días" (corta en el 14-oct)
   * quedaba fuera de TODO, incluido el cobro de ese mismo cierre — las
   * cajitas de dinero mentían "no pasó nada" cuando sí había pasado.
   *
   * - Valor contratado: ventas GANADAS cuyo cierre (`closedAt`) cae en el
   *   período — "cuánto se vendió" en esos días.
   * - Cash collected: pagos CONFIRMADOS cuya fecha cae en el período — una
   *   cuota se puede cobrar semanas después de cerrado el trato, y ese cobro
   *   sí es "de esta semana" aunque la venta sea vieja.
   * - Pendiente de cobro: NO se filtra por período — es lo que se debe HOY,
   *   no "lo que se debía hace una semana". Mismo criterio que el panel
   *   "Cuotas por cobrar" de abajo.
   */
  const rangoDinero = period === 'rango'
    ? { start: rangeStart ? fechaLocal(rangeStart, false) : null, end: rangeEnd ? fechaLocal(rangeEnd, true) : null }
    : { start: periodStart(period), end: null as Date | null };
  const sinFiltroDinero = period === 'rango' && !rangoDinero.start && !rangoDinero.end;
  const enRangoDinero = (fecha?: string) => {
    if (sinFiltroDinero) return true;
    if (!fecha) return false;
    const t = new Date(fecha);
    return (!rangoDinero.start || t >= rangoDinero.start) && (!rangoDinero.end || t <= rangoDinero.end);
  };

  const ganados = leads.filter((l) => l.etapa === 'ganado');
  const valorContratado = ganados
    .filter((l) => enRangoDinero(l.closedAt))
    .reduce((s, l) => s + (l.programValue ?? 0), 0);
  // El campo "Fecha" de cada pago es opcional en el formulario — nada obliga
  // a llenarlo al marcar un cobro. Exigirlo para "cae en el período" hacía
  // que un pago cobrado HOY, sin esa fecha puesta, desapareciera de TODO
  // período, incluido "Hoy" (founder, 21-oct-2026: "entró un pago y no se
  // refleja"). Si falta la fecha propia del pago, se usa `updatedAt` del
  // lead como respaldo — el guardado que marcó el cobro es, casi siempre,
  // el mismo guardado que movió esa fecha.
  const cashCollected = ganados.reduce((sum, l) => {
    let total = 0;
    if ((l.cashCollected ?? 0) > 0 && enRangoDinero(l.pago1Fecha ?? l.updatedAt)) total += l.cashCollected ?? 0;
    if (l.pago2Pagado && enRangoDinero(l.pago2Fecha ?? l.updatedAt)) total += l.pago2Monto ?? 0;
    if (l.pago3Pagado && enRangoDinero(l.pago3Fecha ?? l.updatedAt)) total += l.pago3Monto ?? 0;
    if (l.pago4Pagado && enRangoDinero(l.pago4Fecha ?? l.updatedAt)) total += l.pago4Monto ?? 0;
    return sum + total;
  }, 0);
  const pendienteCobro = ganados.reduce((s, l) => s + saldoPendienteLead(l), 0);

  // Contadores de seguimiento — sobre el universo VIVO (`leads`), no el
  // período: son alertas operativas ("a quién hay que empujar hoy"), no
  // estadística histórica.
  const contadores = useMemo(
    () => calcularContadoresSeguimiento(leads, eventosDelCliente),
    [leads, eventosDelCliente],
  );

  /**
   * Cuotas pendientes de cobro de TODAS las ventas ganadas, no solo la que
   * se tenga abierta — es la vista que pidió la founder al entrar a Ventas:
   * "qué se debe cobrar" de un vistazo, sin abrir lead por lead (20-oct-2026).
   * Vencidas primero (las más atrasadas arriba), luego pendientes por fecha
   * más próxima. Las pagadas no se listan — ya no requieren seguimiento.
   */
  const cuotasPorCobrar = useMemo(() => {
    return leads
      .filter((l) => l.etapa === 'ganado')
      .flatMap((l) => cuotasConEstado(l)
        .filter((c) => c.estado !== 'pagada')
        .map((c) => ({ ...c, leadId: l.id, leadNombre: l.nombre })))
      .sort((a, b) => {
        if (a.estado !== b.estado) return a.estado === 'vencida' ? -1 : 1;
        if (a.estado === 'vencida') return (b.diasTarde ?? 0) - (a.diasTarde ?? 0);
        return (a.fecha ?? '').localeCompare(b.fecha ?? '');
      });
  }, [leads]);

  async function handleDrop(stage: LeadStage) {
    if (readOnly || !draggedId) return;
    const lead = leads.find((l) => l.id === draggedId);
    setDraggedId(null);
    setDragOverStage(null);
    if (!lead || lead.etapa === stage) return;
    if (stage === 'perdido') {
      // El motivo se pide ANTES de mover — un lead perdido sin motivo no le
      // sirve a nadie que revise el embudo después.
      setLostPending(lead);
      return;
    }
    if (await moveStage(lead, stage, actor)) toast.success(`Movido a ${LEAD_STAGE_LABELS[stage]}`);
  }

  return (
    <div className="space-y-6">
      {/* Tabs internos + filtro de período */}
      <div className="flex items-center justify-between flex-wrap gap-3">
        <div className="flex items-center gap-1 rounded-[10px] border border-border-default bg-bg-surface p-1">
          {(['pipeline', 'kpis'] as const).map((t) => (
            <button
              key={t}
              onClick={() => setTab(t)}
              className="text-[12px] font-semibold rounded-[7px] px-3.5 py-1.5 transition-colors"
              style={tab === t ? { background: withAlpha(accent, 0.16), color: accent } : { color: 'var(--text-secondary)' }}
            >
              {t === 'pipeline' ? 'Pipeline' : 'KPIs'}
            </button>
          ))}
        </div>
        <PeriodFilter period={period} setPeriod={setPeriod} rangeStart={rangeStart} rangeEnd={rangeEnd} setRangeStart={setRangeStart} setRangeEnd={setRangeEnd} accent={accent} />
      </div>

      {/* KPIs generales */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiTile label={`Leads (${PERIOD_LABELS[period]})`} value={String(leadsPeriodo.length)} />
        <KpiTile label="Valor contratado" value={`$${valorContratado.toLocaleString('es-CO')}`} />
        <KpiTile label="Cash collected" value={`$${cashCollected.toLocaleString('es-CO')}`} tone="good" />
        <KpiTile label="Pendiente de cobro" value={`$${pendienteCobro.toLocaleString('es-CO')}`} tone={pendienteCobro > 0 ? 'warn' : undefined} />
      </div>

      {/* Seguimiento — alertas operativas sobre el Pipeline vivo, no el período.
          Clic filtra el Kanban a esos leads; clic de nuevo lo quita. */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <KpiTile
          label="Sin contactar" value={String(contadores.sinContactar)}
          tone={contadores.sinContactar > 0 ? 'warn' : undefined}
          active={filtroSeguimiento === 'sinContactar'}
          onClick={() => setFiltroSeguimiento((f) => (f === 'sinContactar' ? null : 'sinContactar'))}
        />
        <KpiTile
          label="Sin dueño" value={String(contadores.sinDueño)}
          tone={contadores.sinDueño > 0 ? 'warn' : undefined}
          active={filtroSeguimiento === 'sinDueño'}
          onClick={() => setFiltroSeguimiento((f) => (f === 'sinDueño' ? null : 'sinDueño'))}
        />
        <KpiTile
          label="No-show" value={String(contadores.noShow)}
          tone={contadores.noShow > 0 ? 'warn' : undefined}
          active={filtroSeguimiento === 'noShow'}
          onClick={() => setFiltroSeguimiento((f) => (f === 'noShow' ? null : 'noShow'))}
        />
        <KpiTile
          label="Sin respuesta (+5d)" value={String(contadores.sinRespuesta)}
          tone={contadores.sinRespuesta > 0 ? 'warn' : undefined}
          active={filtroSeguimiento === 'sinRespuesta'}
          onClick={() => setFiltroSeguimiento((f) => (f === 'sinRespuesta' ? null : 'sinRespuesta'))}
        />
      </div>

      {/* Cuotas por cobrar — de todas las ventas ganadas, no solo la abierta. Clic en una fila abre el lead. */}
      <div className="rounded-[12px] border border-border-default bg-bg-surface p-4">
        <button
          type="button"
          onClick={() => setCuotasAbierto((v) => !v)}
          className="w-full flex items-center justify-between gap-2"
        >
          <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wide">💰 Cuotas por cobrar</h4>
          <div className="flex items-center gap-2">
            {cuotasPorCobrar.length > 0 && (
              <span className="text-[11px] font-mono text-text-muted">{cuotasPorCobrar.length}</span>
            )}
            <ChevronDown className={cn('h-3.5 w-3.5 text-text-muted transition-transform', cuotasAbierto && 'rotate-180')} />
          </div>
        </button>
        {cuotasAbierto && (
          cuotasPorCobrar.length === 0 ? (
            <p className="text-[11px] text-text-muted mt-3">Sin cuotas pendientes — todo al día.</p>
          ) : (
            <div className="space-y-1.5 max-h-[280px] overflow-y-auto pr-0.5 mt-3">
              {cuotasPorCobrar.map((c) => (
                <button
                  key={`${c.leadId}:${c.numero}`}
                  onClick={() => setSelectedId(c.leadId)}
                  className="w-full flex items-center justify-between gap-2 rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5 text-left hover:border-border-strong"
                >
                  <div className="flex items-center gap-2 text-[12px] min-w-0">
                    <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: CUOTA_ESTADO_COLOR[c.estado] }} />
                    <span className="font-medium text-text-primary truncate">{c.leadNombre}</span>
                    <span className="text-text-muted shrink-0">· Cuota {c.numero} de {c.total} · ${c.monto.toLocaleString('es-CO')}</span>
                  </div>
                  <span className="text-[11px] font-mono shrink-0" style={{ color: CUOTA_ESTADO_COLOR[c.estado] }}>
                    {c.estado === 'vencida' && c.fecha ? `venció ${formatoCuotaFecha(c.fecha)} — ${c.diasTarde}d tarde` : ''}
                    {c.estado === 'pendiente' && (c.fecha ? `vence ${formatoCuotaFecha(c.fecha)}` : 'sin fecha')}
                  </span>
                </button>
              ))}
            </div>
          )
        )}
      </div>

      {tab === 'pipeline' ? (
        <>
          <div className="flex items-center justify-between gap-3 flex-wrap">
            <div className="flex items-center gap-3">
              <h3 className="text-sm font-semibold text-text-primary">Pipeline</h3>
              <div className="relative">
                <Search className="h-3.5 w-3.5 text-text-muted absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  value={busqueda}
                  onChange={(e) => setBusqueda(e.target.value)}
                  placeholder="Buscar lead por nombre, teléfono, email…"
                  className="w-[240px] rounded-[8px] border border-border-default bg-bg-base pl-8 pr-2.5 py-1.5 text-[12px] focus-ring"
                />
              </div>
              {termino && (
                <span className="text-[11px] text-text-muted">
                  {leadsKanban.length} de {leads.length}
                </span>
              )}
            </div>
            {!readOnly && (
              <div className="flex items-center gap-2">
                {totalDuplicados > 0 && (
                  <button
                    onClick={() => setDuplicadosOpen(true)}
                    className="inline-flex items-center gap-1.5 text-xs font-semibold rounded-[8px] px-3 py-1.5 focus-ring text-status-warning border border-status-warning/40 bg-status-warning/5 hover:bg-status-warning/10"
                    title="Leads que parecen repetidos (mismo nombre + teléfono)"
                  >
                    <Copy className="h-3.5 w-3.5" /> {totalDuplicados} duplicado{totalDuplicados === 1 ? '' : 's'}
                  </button>
                )}
                <button
                  onClick={() => setLimpiarCSVOpen(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold rounded-[8px] px-3 py-1.5 focus-ring text-text-secondary hover:bg-bg-hover border border-border-default"
                  title="Borrar leads de CSV que siguen en Nuevo, para reimportar limpio"
                >
                  🧹 Limpiar CSV
                </button>
                <button
                  onClick={() => setImportOpen(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold rounded-[8px] px-3 py-1.5 focus-ring text-text-secondary hover:bg-bg-hover border border-border-default"
                >
                  <Upload className="h-3.5 w-3.5" /> Importar
                </button>
                <button
                  onClick={() => setAddOpen(true)}
                  className="inline-flex items-center gap-1.5 text-xs font-semibold rounded-[8px] px-3 py-1.5 focus-ring"
                  style={{ background: withAlpha(accent, 0.16), color: accent }}
                >
                  <Plus className="h-3.5 w-3.5" /> Nuevo lead
                </button>
              </div>
            )}
          </div>

          <div className="flex items-center gap-2 flex-wrap text-[12px]">
            <select
              value={filtroSetter}
              onChange={(e) => setFiltroSetter(e.target.value)}
              className="rounded-[8px] border border-border-default bg-bg-base px-2 py-1.5 focus-ring"
            >
              <option value="">Todos los setters</option>
              {setters.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
            <select
              value={filtroCloser}
              onChange={(e) => setFiltroCloser(e.target.value)}
              className="rounded-[8px] border border-border-default bg-bg-base px-2 py-1.5 focus-ring"
            >
              <option value="">Todos los closers</option>
              {closers.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
            <select
              value={filtroFuente}
              onChange={(e) => setFiltroFuente(e.target.value as LeadSource | '')}
              className="rounded-[8px] border border-border-default bg-bg-base px-2 py-1.5 focus-ring"
            >
              <option value="">Todas las fuentes</option>
              {LEAD_SOURCES.map((f) => <option key={f} value={f}>{LEAD_SOURCE_LABELS[f]}</option>)}
            </select>
            <select
              value={filtroCampoFecha}
              onChange={(e) => setFiltroCampoFecha(e.target.value as 'creado' | 'cierre')}
              className="rounded-[8px] border border-border-default bg-bg-base px-2 py-1.5 focus-ring"
              aria-label="Filtrar por fecha de"
            >
              <option value="creado">Creado</option>
              <option value="cierre">Cierre</option>
            </select>
            <input
              type="date"
              value={filtroDesde}
              onChange={(e) => setFiltroDesde(e.target.value)}
              className="rounded-[8px] border border-border-default bg-bg-base px-2 py-1.5 focus-ring"
              aria-label="Desde"
            />
            <span className="text-text-muted">→</span>
            <input
              type="date"
              value={filtroHasta}
              onChange={(e) => setFiltroHasta(e.target.value)}
              className="rounded-[8px] border border-border-default bg-bg-base px-2 py-1.5 focus-ring"
              aria-label="Hasta"
            />
            {hayFiltrosPipeline && (
              <button
                onClick={() => { setFiltroSetter(''); setFiltroCloser(''); setFiltroFuente(''); setFiltroCampoFecha('creado'); setFiltroDesde(''); setFiltroHasta(''); setFiltroSeguimiento(null); }}
                className="text-text-secondary hover:text-text-primary underline"
              >
                Quitar filtros
              </button>
            )}
            {hayFiltrosPipeline && (
              <span className="text-text-muted">{leadsKanban.length} de {leads.length} leads</span>
            )}
          </div>

          <div className="overflow-x-auto pb-2">
            <div className="flex gap-2.5 min-w-max">
              {LEAD_STAGES.map((stage) => {
                const stageLeads = leadsKanban.filter((l) => l.etapa === stage);
                const isDropTarget = dragOverStage === stage;
                return (
                  <div
                    key={stage}
                    className="w-[220px] flex-none rounded-[12px] p-2.5 min-h-[320px] border transition-colors"
                    style={{
                      background: 'var(--kanban-column-bg)',
                      borderColor: isDropTarget ? accent : 'var(--border-subtle)',
                      boxShadow: isDropTarget ? `inset 0 0 0 1px ${accent}` : undefined,
                    }}
                    onDragOver={(e) => {
                      if (readOnly || !draggedId) return;
                      e.preventDefault();
                      e.dataTransfer.dropEffect = 'move';
                      if (dragOverStage !== stage) setDragOverStage(stage);
                    }}
                    onDragLeave={(e) => {
                      if (e.currentTarget.contains(e.relatedTarget as Node)) return;
                      if (dragOverStage === stage) setDragOverStage(null);
                    }}
                    onDrop={(e) => { e.preventDefault(); handleDrop(stage); }}
                  >
                    <header className="flex items-center justify-between mb-2 px-0.5">
                      <span className="text-[11px] font-semibold text-text-secondary">{LEAD_STAGE_LABELS[stage]}</span>
                      <span className="text-[10px] font-mono text-text-muted">{stageLeads.length}</span>
                    </header>
                    <div className="space-y-1.5 max-h-[620px] overflow-y-auto pr-0.5">
                      {stageLeads.map((lead) => (
                        <div
                          key={lead.id}
                          draggable={!readOnly}
                          onDragStart={(e) => { e.dataTransfer.setData('text/plain', lead.id); e.dataTransfer.effectAllowed = 'move'; setDraggedId(lead.id); }}
                          onDragEnd={() => { setDraggedId(null); setDragOverStage(null); }}
                          onClick={() => setSelectedId(lead.id)}
                          className={cn(
                            'rounded-[10px] border p-2.5 cursor-pointer transition-colors bg-bg-surface',
                            draggedId === lead.id ? 'opacity-50' : 'hover:border-border-strong',
                          )}
                          style={{ borderColor: 'var(--border-default)' }}
                        >
                          <div className="flex items-center gap-1.5">
                            {lead.banda && <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: BANDA_COLOR[normalizarBanda(lead.banda)] ?? '#8A8F98' }} title={lead.banda} />}
                            <div className="text-[12px] font-semibold text-text-primary truncate">{lead.nombre}</div>
                          </div>
                          <div className="flex items-center gap-1.5 mt-1.5 flex-wrap">
                            <Badge tone={SOURCE_TONE[lead.fuente]} className="text-[8.5px] px-1.5 py-0">{LEAD_SOURCE_LABELS[lead.fuente]}</Badge>
                            {origenImportPorLead.get(lead.id) === 'csv' && (
                              <span
                                className="text-[8.5px] px-1.5 py-0 rounded-full border border-border-subtle text-text-muted"
                                title="Importado desde un archivo CSV"
                              >
                                CSV
                              </span>
                            )}
                            {lead.score !== undefined && <span className="text-[9.5px] font-mono text-text-muted">{lead.score}</span>}
                          </div>
                          {stage === 'ganado' && (
                            <div className="text-[10px] text-text-muted mt-1.5 font-mono">
                              {lead.programValue ? `$${lead.programValue.toLocaleString('es-CO')}` : '—'}
                              {totalCobradoLead(lead) ? ` · cobrado $${totalCobradoLead(lead).toLocaleString('es-CO')}` : ''}
                            </div>
                          )}
                          {stage === 'perdido' && lead.lostReason && (
                            <div className="text-[10px] text-red-400/80 mt-1.5">{lead.lostReason}</div>
                          )}
                        </div>
                      ))}
                      {stageLeads.length === 0 && (
                        <div className="text-[10px] text-text-muted text-center py-6 italic">
                          {isDropTarget ? 'Soltar aquí' : termino ? 'Sin resultados' : 'Vacío'}
                        </div>
                      )}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-[12px] border border-border-default bg-bg-surface p-4">
              <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-3">Leads por etapa</h4>
              <div className="space-y-1.5">
                {porEtapa.map(({ etapa, n }) => (
                  <div key={etapa} className="grid grid-cols-[100px_1fr_28px] gap-2 items-center text-[11px]">
                    <span className="text-text-secondary truncate">{LEAD_STAGE_LABELS[etapa]}</span>
                    <div className="h-3.5 rounded bg-bg-elevated overflow-hidden">
                      <div
                        className="h-full rounded"
                        style={{
                          width: `${(n / maxEtapa) * 100}%`,
                          background: etapa === 'ganado' ? '#0CA30C' : etapa === 'perdido' ? '#D03B3B' : accent,
                        }}
                      />
                    </div>
                    <span className="text-right font-mono text-text-primary">{n}</span>
                  </div>
                ))}
              </div>
            </div>
            <div className="rounded-[12px] border border-border-default bg-bg-surface p-4">
              <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-3">Leads por fuente</h4>
              {porFuente.length === 0 ? (
                <p className="text-[11px] text-text-muted">Sin leads en este período.</p>
              ) : (
                <div className="space-y-1.5">
                  {porFuente.map(({ fuente, n }) => (
                    <div key={fuente} className="grid grid-cols-[80px_1fr_28px] gap-2 items-center text-[11px]">
                      <span className="text-text-secondary">{LEAD_SOURCE_LABELS[fuente]}</span>
                      <div className="h-3.5 rounded bg-bg-elevated overflow-hidden">
                        <div className="h-full rounded" style={{ width: `${(n / totalFuente) * 100}%`, background: accent }} />
                      </div>
                      <span className="text-right font-mono text-text-primary">{n}</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>
        </>
      ) : (
        <KpisTab leadsPeriodo={leadsPeriodo} setters={setters} closers={closers} accent={accent} />
      )}

      <AnimatePresence>
        {selected && (
          <LeadDrawer
            lead={selected}
            client={client}
            setters={setters}
            closers={closers}
            readOnly={readOnly}
            puedeBorrar={veGlobal(userRole)}
            onClose={() => setSelectedId(null)}
            onUpdate={(patch) => updateLead(selected.id, patch)}
            onDelete={() => { removeLead(selected.id); setSelectedId(null); toast.success('Lead eliminado'); }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {lostPending && (
          <LostReasonModal
            lead={lostPending}
            onClose={() => setLostPending(null)}
            onConfirm={async (motivo) => {
              const pending = lostPending;
              setLostPending(null);
              if (await moveStage(pending, 'perdido', actor, motivo)) toast.success('Marcado como perdido');
            }}
          />
        )}
      </AnimatePresence>

      <AnimatePresence>
        {addOpen && (
          <AddLeadModal
            client={client}
            setters={setters}
            closers={closers}
            onClose={() => setAddOpen(false)}
            onCreate={(data) => {
              const lead: Lead = {
                id: crypto.randomUUID(),
                clientId: client.id,
                nombre: data.nombre,
                telefono: data.telefono || undefined,
                fuente: data.fuente,
                setterId: data.setterId || undefined,
                closerId: data.closerId || undefined,
                etapa: data.etapa,
                cashCollected: 0,
                createdAt: new Date().toISOString(),
                updatedAt: new Date().toISOString(),
              };
              addLead(lead);
              toast.success('Lead registrado');
              setAddOpen(false);
            }}
          />
        )}
      </AnimatePresence>

      <ImportarLeadsCSVModal open={importOpen} clientId={client.id} onClose={() => setImportOpen(false)} />
      <LeadsDuplicadosModal open={duplicadosOpen} clientId={client.id} onClose={() => setDuplicadosOpen(false)} />
      <LeadsCSVLimpiarModal open={limpiarCSVOpen} clientId={client.id} onClose={() => setLimpiarCSVOpen(false)} />
    </div>
  );
}

function PeriodFilter({
  period, setPeriod, rangeStart, rangeEnd, setRangeStart, setRangeEnd, accent,
}: {
  period: Period; setPeriod: (p: Period) => void;
  rangeStart: string; rangeEnd: string; setRangeStart: (v: string) => void; setRangeEnd: (v: string) => void;
  accent: string;
}) {
  return (
    <div className="flex items-center gap-2 flex-wrap">
      <div className="flex items-center gap-1 rounded-[10px] border border-border-default bg-bg-surface p-1">
        {(['hoy', '7d', '15d', '30d', '60d', 'rango'] as Period[]).map((p) => (
          <button
            key={p}
            onClick={() => setPeriod(p)}
            className="text-[11px] font-semibold rounded-[6px] px-2.5 py-1 transition-colors"
            style={period === p ? { background: withAlpha(accent, 0.16), color: accent } : { color: 'var(--text-muted)' }}
          >
            {PERIOD_LABELS[p]}
          </button>
        ))}
      </div>
      {period === 'rango' && (
        <div className="flex items-center gap-1.5">
          <input type="date" value={rangeStart} onChange={(e) => setRangeStart(e.target.value)}
            className="rounded-lg border border-border-default bg-bg-base px-2 py-1 text-[11px]" />
          <span className="text-text-muted text-[11px]">–</span>
          <input type="date" value={rangeEnd} onChange={(e) => setRangeEnd(e.target.value)}
            className="rounded-lg border border-border-default bg-bg-base px-2 py-1 text-[11px]" />
        </div>
      )}
    </div>
  );
}

function KpisTab({
  leadsPeriodo, setters, closers, accent,
}: {
  leadsPeriodo: Lead[];
  setters: TeamOption[];
  closers: TeamOption[];
  accent: string;
}) {
  return (
    <div className="space-y-4">
      <div>
        <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-2.5">Por Setter</h4>
        {setters.length === 0 ? (
          <p className="text-[11px] text-text-muted">Sin setters asignados a este cliente.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {setters.map((s) => (
              <PersonKpiCard key={s.id} nombre={s.nombre} leads={leadsPeriodo.filter((l) => l.setterId === s.id)} accent={accent} rolLabel="Setter" />
            ))}
          </div>
        )}
      </div>
      <div>
        <h4 className="text-xs font-semibold text-text-secondary uppercase tracking-wide mb-2.5">Por Closer</h4>
        {closers.length === 0 ? (
          <p className="text-[11px] text-text-muted">Sin closers asignados a este cliente.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
            {closers.map((c) => (
              <PersonKpiCard key={c.id} nombre={c.nombre} leads={leadsPeriodo.filter((l) => l.closerId === c.id)} accent={accent} rolLabel="Closer" />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * Comisión = % de cash collected, no del valor pactado (decidido con la
 * founder, 2026-10-02): se paga sobre lo YA cobrado, no sobre lo que falta.
 * Defaults históricos: 5% setter / 10% closer. Cada venta permite acordar
 * porcentajes propios; el KPI suma las comisiones de cada venta.
 */
function PersonKpiCard({ nombre, leads, accent, rolLabel }: { nombre: string; leads: Lead[]; accent: string; rolLabel: string }) {
  const ganados = leads.filter((l) => l.etapa === 'ganado');
  const perdidos = leads.filter((l) => l.etapa === 'perdido');
  const cerrados = ganados.length + perdidos.length;
  const tasaCierre = cerrados > 0 ? Math.round((ganados.length / cerrados) * 100) : 0;
  const { cashCollected } = resumenVentas(leads);
  const rolComision = rolLabel === 'Setter' ? 'setter' : 'closer';
  const comision = ganados.reduce((sum, lead) => sum + comisionLead(lead, rolComision), 0);
  return (
    <div className="rounded-[12px] border border-border-default bg-bg-surface p-3.5">
      <div className="flex items-center justify-between mb-2.5">
        <span className="text-[12.5px] font-semibold text-text-primary truncate">{nombre}</span>
        <Badge tone="neutral" className="text-[8.5px] px-1.5 py-0">{rolLabel}</Badge>
      </div>
      <div className="grid grid-cols-2 gap-2 text-[11px]">
        <div>
          <div className="text-text-muted text-[9.5px] uppercase tracking-wide">Leads</div>
          <div className="font-mono font-semibold text-text-primary">{leads.length}</div>
        </div>
        <div>
          <div className="text-text-muted text-[9.5px] uppercase tracking-wide">Ganados</div>
          <div className="font-mono font-semibold" style={{ color: '#0CA30C' }}>{ganados.length}</div>
        </div>
        <div>
          <div className="text-text-muted text-[9.5px] uppercase tracking-wide">Tasa de cierre</div>
          <div className="font-mono font-semibold text-text-primary">{tasaCierre}%</div>
        </div>
        <div>
          <div className="text-text-muted text-[9.5px] uppercase tracking-wide">Cash collected</div>
          <div className="font-mono font-semibold" style={{ color: accent }}>${cashCollected.toLocaleString('es-CO')}</div>
        </div>
        {(rolLabel === 'Setter' || rolLabel === 'Closer') && (
          <div className="col-span-2 pt-1.5 mt-0.5 border-t border-border-subtle/50">
            <div className="text-text-muted text-[9.5px] uppercase tracking-wide">
              Comisión según porcentaje de cada venta
            </div>
            <div className="font-mono font-semibold" style={{ color: '#0CA30C' }}>${comision.toLocaleString('es-CO')}</div>
          </div>
        )}
      </div>
    </div>
  );
}

function KpiTile({
  label, value, tone, onClick, active,
}: { label: string; value: string; tone?: 'good' | 'warn'; onClick?: () => void; active?: boolean }) {
  const Tag = onClick ? 'button' : 'div';
  return (
    <Tag
      type={onClick ? 'button' : undefined}
      onClick={onClick}
      className={cn(
        'rounded-[10px] border p-3 text-left w-full',
        active ? 'border-accent-violet/60 bg-accent-violet/5' : 'border-border-default bg-bg-surface',
        onClick && !active && 'hover:border-border-strong cursor-pointer',
      )}
    >
      <div className="text-[9.5px] uppercase tracking-wide text-text-muted font-semibold">{label}</div>
      <div className={cn('text-lg font-bold mt-1 font-mono', tone === 'good' && 'text-green-500', tone === 'warn' && 'text-amber-500')}>
        {value}
      </div>
    </Tag>
  );
}

interface TeamOption { id: string; nombre: string }

/** 'YYYY-MM-DD' para <input type="date"> — vacío si no hay fecha. */
function dateInputValue(iso?: string): string {
  return iso ? iso.slice(0, 10) : '';
}

/**
 * Input de dinero con puntos de miles mientras se escribe (es-CO: 4.997).
 * `value`/`onChange` trabajan con el número crudo como string ("4997"); el
 * punto es solo de presentación, nunca se guarda.
 */
function MoneyInput({
  value, onChangeRaw, onBlur, disabled, className,
}: {
  value: string;
  onChangeRaw: (raw: string) => void;
  onBlur: () => void;
  disabled?: boolean;
  className?: string;
}) {
  const formateado = value ? Number(value.replace(/\D/g, '')).toLocaleString('es-CO') : '';
  return (
    <input
      type="text" inputMode="numeric" disabled={disabled} value={formateado}
      onChange={(e) => onChangeRaw(e.target.value.replace(/\D/g, ''))}
      onBlur={onBlur}
      className={className}
    />
  );
}

function PagoCuotaRow({
  numero, readOnly, monto, setMonto, fecha, setFecha, pagado, onBlurMonto, onBlurFecha, onTogglePagado,
}: {
  numero: number;
  readOnly: boolean;
  monto: string;
  setMonto: (v: string) => void;
  fecha: string;
  setFecha: (v: string) => void;
  pagado: boolean;
  onBlurMonto: () => void;
  onBlurFecha: () => void;
  onTogglePagado: (v: boolean) => void;
}) {
  return (
    <div className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
      <label className="block">
        <span className="text-[10px] text-text-muted">Pago {numero} · monto</span>
        <MoneyInput
          disabled={readOnly} value={monto}
          onChangeRaw={setMonto}
          onBlur={onBlurMonto}
          className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px] font-mono"
        />
      </label>
      <label className="block">
        <span className="text-[10px] text-text-muted">Fecha</span>
        <input
          type="date" disabled={readOnly} value={fecha}
          onChange={(e) => setFecha(e.target.value)}
          onBlur={onBlurFecha}
          className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
        />
      </label>
      <label className="flex items-center gap-1.5 pb-2 cursor-pointer">
        <input
          type="checkbox" disabled={readOnly} checked={pagado}
          onChange={(e) => onTogglePagado(e.target.checked)}
          className="accent-[var(--accent)]"
        />
        <span className="text-[9.5px] text-text-muted">Pagado</span>
      </label>
    </div>
  );
}

function LeadDrawer({
  lead, client, setters, closers, readOnly, puedeBorrar, onClose, onUpdate, onDelete,
}: {
  lead: Lead;
  client: Client;
  setters: TeamOption[];
  closers: TeamOption[];
  readOnly: boolean;
  /** Solo dueña o dirección pueden borrar — limpiar errores de importación/carga. */
  puedeBorrar: boolean;
  onClose: () => void;
  onUpdate: (patch: Partial<Lead>) => void;
  onDelete: () => void;
}) {
  const [confirmarBorrar, setConfirmarBorrar] = useState(false);
  // `eventsForLead` arma un array nuevo (filter+sort) en cada llamada — si se
  // selecciona así directo de Zustand, cada render produce una referencia
  // distinta y dispara un loop infinito (mismo bug documentado el 27-sep en
  // el pipeline). Se selecciona el array crudo `events` y se filtra/ordena
  // en un useMemo propio, memoizado por lead.id y por la lista cruda.
  const allEvents = useLeadsStore((s) => s.events);
  const events = useMemo(
    () => allEvents.filter((e) => e.leadId === lead.id).sort((a, b) => a.createdAt.localeCompare(b.createdAt)),
    [allEvents, lead.id],
  );
  const [programValue, setProgramValue] = useState(lead.programValue?.toString() ?? '');
  const [cashCollected, setCashCollected] = useState(lead.cashCollected?.toString() ?? '0');
  const [nombre, setNombre] = useState(lead.nombre);
  const [telefono, setTelefono] = useState(lead.telefono ?? '');
  const [email, setEmail] = useState(lead.email ?? '');
  const [instagram, setInstagram] = useState(lead.instagram ?? '');
  const [whatsappUsuario, setWhatsappUsuario] = useState(lead.whatsappUsuario ?? '');
  const [perfilRol, setPerfilRol] = useState(lead.perfilRol ?? '');

  const [fechaAgenda, setFechaAgenda] = useState(dateInputValue(lead.fechaAgenda));
  const [fechaLlamada, setFechaLlamada] = useState(dateInputValue(lead.fechaLlamada));
  const [asistio, setAsistio] = useState(lead.asistio ?? '');
  const [resultado, setResultado] = useState(lead.resultado ?? '');
  const [producto, setProducto] = useState(lead.producto ?? '');
  const [formaPago, setFormaPago] = useState(lead.formaPago ?? '');
  const [pago1Monto, setPago1Monto] = useState((lead.pago1Monto ?? lead.cashCollected)?.toString() ?? '');
  const [pago1Fecha, setPago1Fecha] = useState(dateInputValue(lead.pago1Fecha));
  const [pago2Monto, setPago2Monto] = useState(lead.pago2Monto?.toString() ?? '');
  const [pago2Fecha, setPago2Fecha] = useState(dateInputValue(lead.pago2Fecha));
  const [pago3Monto, setPago3Monto] = useState(lead.pago3Monto?.toString() ?? '');
  const [pago3Fecha, setPago3Fecha] = useState(dateInputValue(lead.pago3Fecha));
  const [pago4Monto, setPago4Monto] = useState(lead.pago4Monto?.toString() ?? '');
  const [pago4Fecha, setPago4Fecha] = useState(dateInputValue(lead.pago4Fecha));
  const [ultimoSeguimiento, setUltimoSeguimiento] = useState(dateInputValue(lead.ultimoSeguimiento));
  const [notas, setNotas] = useState(lead.notas ?? '');

  const [numCuotas, setNumCuotas] = useState('');
  const calcularCuotas = (cantidad: string) => {
    try {
      const patch = patchPlanCuotas(lead, Number(programValue), Number(cantidad));
      setNumCuotas(cantidad);
      setPago1Monto(String(patch.pago1Monto ?? ''));
      setPago2Monto(patch.pago2Monto == null ? '' : String(patch.pago2Monto));
      setPago3Monto(patch.pago3Monto == null ? '' : String(patch.pago3Monto));
      setPago4Monto(patch.pago4Monto == null ? '' : String(patch.pago4Monto));
      if (patch.pago2Monto == null) setPago2Fecha('');
      if (patch.pago3Monto == null) setPago3Fecha('');
      if (patch.pago4Monto == null) setPago4Fecha('');
      onUpdate(patch);
    } catch (error) {
      toast.error((error as Error).message);
    }
  };

  const bandaNormalizada = lead.banda ? normalizarBanda(lead.banda) : '';
  const bandaEsEstandar = (BANDA_OPCIONES as Array<{ value: string }>).some((o) => o.value === bandaNormalizada);

  // Calculado, no editable — guardarlo sería mantener dos fuentes de verdad
  // que se pueden desincronizar (founder, 02-oct-2026).
  const totalCobrado = totalCobradoLead(lead);
  const saldoPendiente = saldoPendienteLead(lead);
  const cuotas = cuotasConEstado(lead);
  const proximoPago = [
    { monto: lead.pago2Monto, fecha: lead.pago2Fecha, pagado: lead.pago2Pagado },
    { monto: lead.pago3Monto, fecha: lead.pago3Fecha, pagado: lead.pago3Pagado },
    { monto: lead.pago4Monto, fecha: lead.pago4Fecha, pagado: lead.pago4Pagado },
  ].filter((p) => !p.pagado && p.fecha).sort((a, b) => (a.fecha ?? '').localeCompare(b.fecha ?? ''))[0];
  const estadoCobro = saldoPendiente <= 0
    ? 'Completo'
    : proximoPago && new Date(proximoPago.fecha!) < new Date() ? 'Atrasado' : 'Al día';

  return (
    <>
      <motion.div
        initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }}
        onClick={onClose}
        className="fixed inset-0 z-50 bg-bg-base/70 backdrop-blur-sm"
      />
      <motion.aside
        initial={{ x: '100%' }} animate={{ x: 0 }} exit={{ x: '100%' }}
        transition={{ type: 'tween', duration: 0.25 }}
        className="fixed top-0 right-0 bottom-0 z-50 w-full max-w-md bg-bg-surface border-l border-border-default flex flex-col"
      >
        <header className="flex items-center justify-between px-5 py-4 border-b border-border-subtle gap-3">
          <div className="min-w-0 flex-1">
            {readOnly ? (
              <h3 className="text-sm font-bold text-text-primary truncate">{lead.nombre}</h3>
            ) : (
              <input
                value={nombre}
                onChange={(e) => setNombre(e.target.value)}
                onBlur={() => nombre.trim() && nombre !== lead.nombre && onUpdate({ nombre: nombre.trim() })}
                className="text-sm font-bold text-text-primary bg-transparent border-none outline-none w-full focus:underline"
              />
            )}
            <p className="text-[11px] text-text-muted mt-0.5">{LEAD_STAGE_LABELS[lead.etapa]}</p>
          </div>
          {puedeBorrar && !confirmarBorrar && (
            <button
              onClick={() => setConfirmarBorrar(true)}
              title="Borrar lead (solo dueña/dirección)"
              className="p-1.5 rounded-lg hover:bg-red-500/10 text-text-muted hover:text-red-500 focus-ring shrink-0"
            >
              <Trash2 className="h-4 w-4" />
            </button>
          )}
          {confirmarBorrar && (
            <div className="flex items-center gap-1.5 shrink-0">
              <button onClick={onDelete} className="text-[11px] font-semibold text-white bg-red-600 rounded-lg px-2.5 py-1.5 focus-ring">
                Borrar
              </button>
              <button onClick={() => setConfirmarBorrar(false)} className="text-[11px] text-text-secondary px-2 py-1.5 rounded-lg hover:bg-bg-hover focus-ring">
                Cancelar
              </button>
            </div>
          )}
          <button onClick={onClose} className="p-1.5 rounded-lg hover:bg-bg-hover focus-ring shrink-0">
            <X className="h-4 w-4 text-text-muted" />
          </button>
        </header>

        <div className="flex-1 overflow-y-auto px-5 py-4 space-y-5">
          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-[10px] text-text-muted uppercase tracking-wide">Teléfono</span>
              <input
                disabled={readOnly} value={telefono} placeholder="—"
                onChange={(e) => setTelefono(e.target.value)}
                onBlur={() => onUpdate({ telefono: telefono.trim() || undefined })}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-text-muted uppercase tracking-wide">Email</span>
              <input
                disabled={readOnly} value={email} placeholder="—"
                onChange={(e) => setEmail(e.target.value)}
                onBlur={() => onUpdate({ email: email.trim() || undefined })}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-text-muted uppercase tracking-wide">Instagram</span>
              <div className="relative mt-1">
                <span className="absolute left-2 top-1/2 -translate-y-1/2 text-[12px] text-text-muted pointer-events-none">@</span>
                <input
                  disabled={readOnly} value={instagram} placeholder="usuario"
                  onChange={(e) => setInstagram(e.target.value.replace(/^@/, ''))}
                  onBlur={() => onUpdate({ instagram: instagram.trim() || undefined })}
                  className="w-full rounded-lg border border-border-default bg-bg-base pl-5 pr-2 py-1.5 text-[12px]"
                />
              </div>
            </label>
            <label className="block">
              <span className="text-[10px] text-text-muted uppercase tracking-wide">Usuario WhatsApp</span>
              <input
                disabled={readOnly} value={whatsappUsuario} placeholder="—"
                onChange={(e) => setWhatsappUsuario(e.target.value)}
                onBlur={() => onUpdate({ whatsappUsuario: whatsappUsuario.trim() || undefined })}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-text-muted uppercase tracking-wide">Fuente</span>
              <select
                disabled={readOnly} value={lead.fuente}
                onChange={(e) => onUpdate({ fuente: e.target.value as Lead['fuente'] })}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
              >
                {LEAD_SOURCES.map((f) => <option key={f} value={f}>{LEAD_SOURCE_LABELS[f]}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-[10px] text-text-muted uppercase tracking-wide">Perfil (quién decide)</span>
              <input
                disabled={readOnly} value={perfilRol} placeholder="—"
                onChange={(e) => setPerfilRol(e.target.value)}
                onBlur={() => onUpdate({ perfilRol: perfilRol.trim() || undefined })}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-text-muted uppercase tracking-wide">Banda</span>
              <select
                disabled={readOnly}
                value={bandaEsEstandar ? bandaNormalizada : lead.banda ? BANDA_EXTERNA : ''}
                onChange={(e) => {
                  const v = e.target.value;
                  onUpdate({ banda: v === '' ? undefined : v === BANDA_EXTERNA ? lead.banda : v });
                }}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
              >
                <option value="">— Sin banda —</option>
                {BANDA_OPCIONES.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
                {lead.banda && !bandaEsEstandar && (
                  <option value={BANDA_EXTERNA}>{lead.banda} (del formulario)</option>
                )}
              </select>
            </label>
          </div>

          {(lead.score !== undefined || lead.ruta) && (
            <div className="rounded-[10px] border border-border-default p-3">
              <div className="text-[10px] font-semibold text-text-secondary uppercase tracking-wide mb-2">Calificación del formulario</div>
              <div className="grid grid-cols-3 gap-2 text-[12px]">
                {lead.score !== undefined && (
                  <div>
                    <div className="text-[10px] text-text-muted">Score</div>
                    <div className="font-mono font-medium mt-0.5">{lead.score}</div>
                  </div>
                )}
                {lead.ruta && (
                  <div>
                    <div className="text-[10px] text-text-muted">Ruta</div>
                    <div className="font-medium mt-0.5">{lead.ruta}</div>
                  </div>
                )}
              </div>
            </div>
          )}

          <div className="rounded-[10px] border border-border-default p-3 space-y-2.5">
            <div className="text-[11px] font-semibold text-text-secondary uppercase tracking-wide">Agenda y llamada</div>
            <div className="grid grid-cols-2 gap-3">
              <label className="block">
                <span className="text-[10px] text-text-muted uppercase tracking-wide">Fecha de agenda</span>
                <input
                  type="date" disabled={readOnly} value={fechaAgenda}
                  onChange={(e) => setFechaAgenda(e.target.value)}
                  onBlur={() => onUpdate({ fechaAgenda: fechaAgenda || undefined })}
                  className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-text-muted uppercase tracking-wide">Fecha de la llamada</span>
                <input
                  type="date" disabled={readOnly} value={fechaLlamada}
                  onChange={(e) => setFechaLlamada(e.target.value)}
                  onBlur={() => onUpdate({ fechaLlamada: fechaLlamada || undefined })}
                  className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
                />
              </label>
              <label className="block">
                <span className="text-[10px] text-text-muted uppercase tracking-wide">¿Asistió?</span>
                <select
                  disabled={readOnly} value={asistio}
                  onChange={(e) => { setAsistio(e.target.value); onUpdate({ asistio: e.target.value || undefined }); }}
                  className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
                >
                  {ASISTIO_OPTIONS.map((o) => <option key={o} value={o}>{o || '—'}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="text-[10px] text-text-muted uppercase tracking-wide">Resultado</span>
                <select
                  disabled={readOnly} value={RESULTADO_OPTIONS.includes(resultado) ? resultado : 'Otro'}
                  onChange={(e) => { setResultado(e.target.value); onUpdate({ resultado: e.target.value || undefined }); }}
                  className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
                >
                  {RESULTADO_OPTIONS.map((o) => <option key={o} value={o}>{o || '—'}</option>)}
                </select>
                {resultado === 'Otro' && (
                  <input
                    disabled={readOnly} placeholder="¿Cuál?" autoFocus
                    onChange={(e) => setResultado(e.target.value)}
                    onBlur={() => onUpdate({ resultado: resultado.trim() || undefined })}
                    className="w-full mt-1.5 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
                  />
                )}
              </label>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <label className="block">
              <span className="text-[10px] text-text-muted uppercase tracking-wide">Setter</span>
              <select
                disabled={readOnly} value={lead.setterId ?? ''}
                onChange={(e) => onUpdate({ setterId: e.target.value || undefined })}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
              >
                <option value="">Sin asignar</option>
                {setters.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
              </select>
            </label>
            <label className="block">
              <span className="text-[10px] text-text-muted uppercase tracking-wide">Closer</span>
              <select
                disabled={readOnly} value={lead.closerId ?? ''}
                onChange={(e) => onUpdate({ closerId: e.target.value || undefined })}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
              >
                <option value="">Sin asignar</option>
                {closers.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </label>
          </div>

          {lead.etapa === 'perdido' && lead.lostReason && (
            <div className="rounded-[10px] border border-red-500/25 bg-red-500/5 p-3">
              <div className="text-[10px] font-semibold text-red-400 uppercase tracking-wide">Motivo de pérdida</div>
              <p className="text-[12px] text-text-primary mt-1">{lead.lostReason}</p>
            </div>
          )}

          {lead.etapa === 'ganado' && (
            <div className="rounded-[10px] border border-border-default p-3 space-y-3">
              <div className="text-[11px] font-semibold text-text-secondary uppercase tracking-wide">Después del cierre</div>

              <div className="grid grid-cols-2 gap-3">
                <label className="block">
                  <span className="text-[10.5px] text-text-muted">Producto</span>
                  <input
                    disabled={readOnly} value={producto} placeholder="—" list="productos-sugeridos"
                    onChange={(e) => setProducto(e.target.value)}
                    onBlur={() => {
                      onUpdate({ producto: producto.trim() || undefined });
                      const match = PRODUCTOS_SUGERIDOS.find((p) => p.nombre === producto.trim());
                      if (match && !programValue) {
                        setProgramValue(String(match.precio));
                        onUpdate({ programValue: match.precio });
                      }
                    }}
                    className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5 text-[12px]"
                  />
                  <datalist id="productos-sugeridos">
                    {PRODUCTOS_SUGERIDOS.map((p) => <option key={p.nombre} value={p.nombre} />)}
                  </datalist>
                </label>
                <label className="block">
                  <span className="text-[10.5px] text-text-muted">Precio pactado</span>
                  <MoneyInput
                    disabled={readOnly} value={programValue}
                    onChangeRaw={setProgramValue}
                    onBlur={() => onUpdate({ programValue: programValue ? Number(programValue) : undefined })}
                    className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5 text-[12px] font-mono"
                  />
                </label>
                <label className="block col-span-2">
                  <span className="text-[10.5px] text-text-muted">Forma de pago</span>
                  <input
                    disabled={readOnly} value={formaPago} placeholder="Contado, 3 cuotas…"
                    onChange={(e) => setFormaPago(e.target.value)}
                    onBlur={() => onUpdate({ formaPago: formaPago.trim() || undefined })}
                    className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5 text-[12px]"
                  />
                </label>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border-subtle">
                {(['setter', 'closer'] as const).map((rol) => {
                  const campo = rol === 'setter' ? 'setterComisionPct' : 'closerComisionPct';
                  const porcentaje = lead[campo] ?? (rol === 'setter' ? 5 : 10);
                  return (
                    <label className="block" key={rol}>
                      <span className="text-[10px] text-text-muted">Comisión {rol} (%) · esta venta</span>
                      <input
                        key={`${lead.id}:${porcentaje}`} type="number" min="0" max="100" step="0.01"
                        disabled={readOnly} defaultValue={porcentaje}
                        onBlur={(event) => {
                          const valor = Number(event.currentTarget.value);
                          if (!event.currentTarget.value.trim() || !Number.isFinite(valor) || valor < 0 || valor > 100) {
                            toast.error('La comisión debe estar entre 0% y 100%.');
                            event.currentTarget.value = String(porcentaje);
                            return;
                          }
                          if (valor !== porcentaje) onUpdate({ [campo]: valor });
                        }}
                        className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px] font-mono"
                      />
                    </label>
                  );
                })}
                <p className="col-span-2 text-[10px] text-text-muted">Se calcula sobre lo cobrado y confirmado de esta venta.</p>
              </div>

              {cuotas.length > 0 && (
                <div className="space-y-1.5 pt-2 border-t border-border-subtle">
                  <div className="text-[10px] font-semibold text-text-secondary uppercase tracking-wide">Seguimiento de cuotas</div>
                  {cuotas.map((c) => (
                    <div
                      key={c.numero}
                      className="flex items-center justify-between gap-2 rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5"
                    >
                      <div className="flex items-center gap-2 text-[12px]">
                        <span className="w-1.5 h-1.5 rounded-full shrink-0" style={{ background: CUOTA_ESTADO_COLOR[c.estado] }} />
                        <span>Cuota {c.numero} de {c.total} · ${c.monto.toLocaleString('es-CO')}</span>
                      </div>
                      <span className="text-[11px] font-mono" style={{ color: CUOTA_ESTADO_COLOR[c.estado] }}>
                        {c.estado === 'pagada' && (c.fecha ? `pagada ${formatoCuotaFecha(c.fecha)}` : 'pagada')}
                        {c.estado === 'vencida' && c.fecha && `venció ${formatoCuotaFecha(c.fecha)} — ${c.diasTarde}d tarde`}
                        {c.estado === 'pendiente' && (c.fecha ? `vence ${formatoCuotaFecha(c.fecha)}` : 'sin fecha')}
                      </span>
                    </div>
                  ))}
                </div>
              )}

              <div className="space-y-2 pt-1 border-t border-border-subtle">
                <div className="flex items-center justify-between gap-2 pt-2 flex-wrap">
                  <div className="text-[10px] font-semibold text-text-secondary uppercase tracking-wide">Plan de pagos</div>
                  {!readOnly && (
                    <div className="flex items-center gap-1.5">
                      <select
                        value={numCuotas} onChange={(e) => calcularCuotas(e.target.value)} aria-label="Número de cuotas"
                        className="rounded-lg border border-border-default bg-bg-base px-1.5 py-1 text-[11px]"
                      >
                        <option value="" disabled>Elegir cuotas</option>
                        {[1, 2, 3, 4].map((n) => <option key={n} value={n}>{n} cuota{n === 1 ? '' : 's'}</option>)}
                      </select>
                      <button
                        onClick={() => calcularCuotas(numCuotas || '2')}
                        className="text-[11px] font-semibold rounded-lg px-2 py-1"
                        style={{ background: withAlpha(client.primaryColor, 0.16), color: client.primaryColor }}
                      >
                        Repartir de nuevo
                      </button>
                    </div>
                  )}
                </div>
                <p className="text-[10px] text-text-muted -mt-1">
                  Al elegir las cuotas se reparte el precio pactado sin recargo. Si acuerdas un 5% adicional, inclúyelo manualmente en el precio pactado antes de repartir.
                </p>
                <label className="block">
                  <span className="text-[10px] text-text-muted">Pago 1 · importe previsto</span>
                  <MoneyInput
                    disabled={readOnly} value={pago1Monto}
                    onChangeRaw={setPago1Monto}
                    onBlur={() => onUpdate({ pago1Monto: Number(pago1Monto) || 0 })}
                    className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px] font-mono"
                  />
                </label>

                <div className="grid grid-cols-[1fr_1fr_auto] gap-2 items-end">
                  <label className="block">
                    <span className="text-[10px] text-text-muted">Pago 1 · cobrado confirmado</span>
                    <MoneyInput
                      disabled={readOnly} value={cashCollected}
                      onChangeRaw={setCashCollected}
                      onBlur={() => onUpdate({ cashCollected: Number(cashCollected) || 0 })}
                      className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px] font-mono"
                    />
                  </label>
                  <label className="block">
                    <span className="text-[10px] text-text-muted">Fecha</span>
                    <input
                      type="date" disabled={readOnly} value={pago1Fecha}
                      onChange={(e) => setPago1Fecha(e.target.value)}
                      onBlur={() => onUpdate({ pago1Fecha: pago1Fecha || undefined })}
                      className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
                    />
                  </label>
                  <span className="text-[9.5px] text-text-muted pb-2 text-center">Cobrado</span>
                </div>

                <PagoCuotaRow
                  numero={2} readOnly={readOnly}
                  monto={pago2Monto} setMonto={setPago2Monto}
                  fecha={pago2Fecha} setFecha={setPago2Fecha}
                  pagado={lead.pago2Pagado ?? false}
                  onBlurMonto={() => onUpdate({ pago2Monto: pago2Monto ? Number(pago2Monto) : undefined })}
                  onBlurFecha={() => onUpdate({ pago2Fecha: pago2Fecha || undefined })}
                  onTogglePagado={(v) => onUpdate({ pago2Pagado: v })}
                />
                <PagoCuotaRow
                  numero={3} readOnly={readOnly}
                  monto={pago3Monto} setMonto={setPago3Monto}
                  fecha={pago3Fecha} setFecha={setPago3Fecha}
                  pagado={lead.pago3Pagado ?? false}
                  onBlurMonto={() => onUpdate({ pago3Monto: pago3Monto ? Number(pago3Monto) : undefined })}
                  onBlurFecha={() => onUpdate({ pago3Fecha: pago3Fecha || undefined })}
                  onTogglePagado={(v) => onUpdate({ pago3Pagado: v })}
                />
                <PagoCuotaRow
                  numero={4} readOnly={readOnly}
                  monto={pago4Monto} setMonto={setPago4Monto}
                  fecha={pago4Fecha} setFecha={setPago4Fecha}
                  pagado={lead.pago4Pagado ?? false}
                  onBlurMonto={() => onUpdate({ pago4Monto: pago4Monto ? Number(pago4Monto) : undefined })}
                  onBlurFecha={() => onUpdate({ pago4Fecha: pago4Fecha || undefined })}
                  onTogglePagado={(v) => onUpdate({ pago4Pagado: v })}
                />
                <p className="text-[10px] text-text-muted leading-relaxed">
                  El importe previsto no cuenta como cobrado. Registra el cobro confirmado del Pago 1 cuando llegue; los pagos 2–4 se marcan pagados al recibirlos.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2 pt-2 border-t border-border-subtle">
                <div>
                  <div className="text-[10px] text-text-muted">Total cobrado</div>
                  <div className="font-mono font-semibold text-[13px]" style={{ color: '#0CA30C' }}>${totalCobrado.toLocaleString('es-CO')}</div>
                </div>
                <div>
                  <div className="text-[10px] text-text-muted">Saldo pendiente</div>
                  <div className="font-mono font-semibold text-[13px]" style={{ color: saldoPendiente > 0 ? '#D08A00' : undefined }}>${saldoPendiente.toLocaleString('es-CO')}</div>
                </div>
                <div>
                  <div className="text-[10px] text-text-muted">Próximo pago</div>
                  <div className="font-medium text-[12px] mt-0.5">
                    {proximoPago ? new Date(proximoPago.fecha!).toLocaleDateString('es-CO', { dateStyle: 'medium' }) : '—'}
                  </div>
                </div>
                <div>
                  <div className="text-[10px] text-text-muted">Estado del cobro</div>
                  <Badge tone={estadoCobro === 'Completo' ? 'success' : estadoCobro === 'Atrasado' ? 'danger' : 'neutral'} className="mt-0.5">{estadoCobro}</Badge>
                </div>
              </div>
            </div>
          )}

          <div className="rounded-[10px] border border-border-default p-3 space-y-2.5">
            <div className="text-[11px] font-semibold text-text-secondary uppercase tracking-wide">Seguimiento</div>
            <label className="block">
              <span className="text-[10px] text-text-muted uppercase tracking-wide">Último seguimiento</span>
              <input
                type="date" disabled={readOnly} value={ultimoSeguimiento}
                onChange={(e) => setUltimoSeguimiento(e.target.value)}
                onBlur={() => onUpdate({ ultimoSeguimiento: ultimoSeguimiento || undefined })}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px]"
              />
            </label>
            <label className="block">
              <span className="text-[10px] text-text-muted uppercase tracking-wide">Notas</span>
              <textarea
                disabled={readOnly} value={notas} rows={3} placeholder="—"
                onChange={(e) => setNotas(e.target.value)}
                onBlur={() => onUpdate({ notas: notas.trim() || undefined })}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2 py-1.5 text-[12px] resize-none"
              />
            </label>
          </div>

          <div>
            <h4 className="text-[11px] font-semibold text-text-secondary uppercase tracking-wide mb-2.5">Viaje del lead</h4>
            <div className="space-y-0">
              {events.length === 0 && <p className="text-[11px] text-text-muted">Sin movimientos todavía.</p>}
              {events.map((ev, i) => (
                <div key={ev.id} className="grid grid-cols-[16px_1fr] gap-3">
                  <div className="flex flex-col items-center">
                    <span className="w-2 h-2 rounded-full mt-1" style={{ background: client.primaryColor }} />
                    {i < events.length - 1 && <span className="w-px flex-1 bg-border-default mt-1" />}
                  </div>
                  <div className="pb-4">
                    <div className="text-[11.5px] font-medium text-text-primary">
                      {ev.etapaAnterior ? `${LEAD_STAGE_LABELS[ev.etapaAnterior]} → ${LEAD_STAGE_LABELS[ev.etapaNueva]}` : `Registrado — ${LEAD_STAGE_LABELS[ev.etapaNueva]}`}
                    </div>
                    {ev.nota && <div className="text-[11px] text-text-secondary mt-0.5">{ev.nota}</div>}
                    <div className="text-[10px] text-text-muted mt-1">
                      {new Date(ev.createdAt).toLocaleString('es-CO', { dateStyle: 'medium', timeStyle: 'short' })}
                      {ev.actorNombre ? ` · ${ev.actorNombre}` : ''}
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      </motion.aside>
    </>
  );
}

function AddLeadModal({
  client, setters, closers, onClose, onCreate,
}: {
  client: Client;
  setters: TeamOption[];
  closers: TeamOption[];
  onClose: () => void;
  onCreate: (data: { nombre: string; telefono: string; fuente: LeadSource; setterId: string; closerId: string; etapa: LeadStage }) => void;
}) {
  const [nombre, setNombre] = useState('');
  const [telefono, setTelefono] = useState('');
  const [fuente, setFuente] = useState<LeadSource>('meta_ads');
  const [setterId, setSetterId] = useState('');
  const [closerId, setCloserId] = useState('');
  const [etapa, setEtapa] = useState<LeadStage>('nuevo');

  return (
    <>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} className="fixed inset-0 z-50 bg-bg-base/70 backdrop-blur-sm" />
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }}
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
      >
        <div className="w-full max-w-sm rounded-[14px] border border-border-default bg-bg-surface p-5" onClick={(e) => e.stopPropagation()}>
          <h3 className="text-sm font-bold text-text-primary mb-4">Nuevo lead</h3>
          <div className="space-y-3">
            <label className="block">
              <span className="text-[11px] text-text-muted">Nombre</span>
              <input autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5 text-[13px]" placeholder="Nombre del lead" />
            </label>
            <label className="block">
              <span className="text-[11px] text-text-muted">Teléfono</span>
              <input value={telefono} onChange={(e) => setTelefono(e.target.value)}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5 text-[13px]" placeholder="+57 300 000 0000" />
            </label>
            <label className="block">
              <span className="text-[11px] text-text-muted">Fuente</span>
              <select value={fuente} onChange={(e) => setFuente(e.target.value as LeadSource)}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5 text-[13px]">
                {LEAD_SOURCES.map((f) => (
                  <option key={f} value={f}>{LEAD_SOURCE_LABELS[f]}</option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-[11px] text-text-muted">Calificación</span>
              <select value={etapa} onChange={(e) => setEtapa(e.target.value as LeadStage)}
                className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5 text-[13px]">
                {LEAD_STAGES.map((s) => (
                  <option key={s} value={s}>{LEAD_STAGE_LABELS[s]}</option>
                ))}
              </select>
            </label>
            <div className="grid grid-cols-2 gap-2.5">
              <label className="block">
                <span className="text-[11px] text-text-muted">Setter</span>
                <select value={setterId} onChange={(e) => setSetterId(e.target.value)}
                  className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5 text-[13px]">
                  <option value="">Sin asignar</option>
                  {setters.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
                </select>
              </label>
              <label className="block">
                <span className="text-[11px] text-text-muted">Closer</span>
                <select value={closerId} onChange={(e) => setCloserId(e.target.value)}
                  className="w-full mt-1 rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5 text-[13px]">
                  <option value="">Sin asignar</option>
                  {closers.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
                </select>
              </label>
            </div>
          </div>
          <div className="flex justify-end gap-2 mt-5">
            <button onClick={onClose} className="text-[12px] font-medium text-text-secondary px-3 py-1.5 rounded-lg hover:bg-bg-hover">Cancelar</button>
            <button
              onClick={() => nombre.trim() && onCreate({ nombre: nombre.trim(), telefono, fuente, setterId, closerId, etapa })}
              disabled={!nombre.trim()}
              className="text-[12px] font-semibold text-white px-3.5 py-1.5 rounded-lg disabled:opacity-40"
              style={{ background: client.primaryColor }}
            >
              Registrar
            </button>
          </div>
        </div>
      </motion.div>
    </>
  );
}

function LostReasonModal({
  lead, onClose, onConfirm,
}: {
  lead: Lead;
  onClose: () => void;
  onConfirm: (motivo: string) => void;
}) {
  const [motivo, setMotivo] = useState('');
  return (
    <>
      <motion.div initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={onClose} className="fixed inset-0 z-50 bg-bg-base/70 backdrop-blur-sm" />
      <motion.div
        initial={{ opacity: 0, scale: 0.96 }} animate={{ opacity: 1, scale: 1 }} exit={{ opacity: 0, scale: 0.96 }}
        className="fixed inset-0 z-50 flex items-center justify-center p-4"
      >
        <div className="w-full max-w-sm rounded-[14px] border border-border-default bg-bg-surface p-5" onClick={(e) => e.stopPropagation()}>
          <h3 className="text-sm font-bold text-text-primary mb-1">Marcar como perdido</h3>
          <p className="text-[12px] text-text-muted mb-4">{lead.nombre} — ¿por qué se perdió?</p>
          <textarea
            autoFocus value={motivo} onChange={(e) => setMotivo(e.target.value)}
            placeholder="Ej. precio, no calificó, se enfrió el lead…"
            rows={3}
            className="w-full rounded-lg border border-border-default bg-bg-base px-2.5 py-1.5 text-[13px] resize-none"
          />
          <div className="flex justify-end gap-2 mt-4">
            <button onClick={onClose} className="text-[12px] font-medium text-text-secondary px-3 py-1.5 rounded-lg hover:bg-bg-hover">Cancelar</button>
            <button
              onClick={() => motivo.trim() && onConfirm(motivo.trim())}
              disabled={!motivo.trim()}
              className="text-[12px] font-semibold text-white px-3.5 py-1.5 rounded-lg disabled:opacity-40 bg-red-600"
            >
              Marcar perdido
            </button>
          </div>
        </div>
      </motion.div>
    </>
  );
}
