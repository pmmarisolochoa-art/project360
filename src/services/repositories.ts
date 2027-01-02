import { supabase, usingRemote } from './supabase';
import type { Client } from '@/types/client';
import type { Task } from '@/types/task';
import type { Meeting } from '@/types/meeting';
import type { RopreItem } from '@/types/ropre';
import type { ContentPiece, ContentMetricSnapshot, ContentHook } from '@/types/content';
import type { ProjectionState } from '@/types/projection';
import type { Funnel, FunnelPhase } from '@/types/funnel';
import type { TeamMember } from '@/types/teamMember';
import type { TeamRoleSlug } from '@/types/team';
import type { Program } from '@/types/program';
import type { Lead, LeadEvent, LeadStage } from '@/types/lead';
import type { FinanzasMensual } from '@/types/finanzas';
import { seedClients, seedMeetings, seedTasks } from '@/data/seed';
import { useRopreStore } from '@/store/useRopreStore';

/**
 * Repositorios con dos modos de operación:
 *  - REMOTE (cuando `usingRemote` es true) → tabla Supabase
 *  - LOCAL (modo dev, sin env) → lee del seed / store en memoria
 *
 * Los stores Zustand siguen siendo la única fuente de verdad en la UI.
 * Estos repos los hidratan al iniciar la sesión (`bootstrapFromRemote`).
 */

/* ─────────────── CLIENTS ─────────────── */

export const ClientsRepo = {
  async list(agencyId?: string): Promise<Client[]> {
    if (!usingRemote || !supabase) return seedClients;
    const q = supabase.from('clients').select('*');
    const { data, error } = agencyId ? await q.eq('agency_id', agencyId) : await q;
    if (error) throw error;
    return (data ?? []).map(rowToClient);
  },

  async create(client: Client): Promise<Client> {
    if (!usingRemote || !supabase) return client;
    const { data, error } = await supabase.from('clients').insert(clientToRow(client)).select().single();
    if (error) throw error;
    return rowToClient(data);
  },

  async update(id: string, patch: Partial<Client>): Promise<void> {
    if (!usingRemote || !supabase) return;
    const row = clientToRow(patch as Client, true);
    const { error } = await supabase.from('clients').update(row).eq('id', id);
    if (error) throw error;
  },

  async remove(id: string): Promise<void> {
    if (!usingRemote || !supabase) return;
    // Las tablas hijas (tasks, meetings, funnels, ropre_items, content) tienen
    // FK con ON DELETE CASCADE → todo lo del cliente se borra también.
    const { error } = await supabase.from('clients').delete().eq('id', id);
    if (error) throw error;
  },
};

/* ─────────────── TASKS ─────────────── */

export const TasksRepo = {
  async listByClient(clientId: string): Promise<Task[]> {
    if (!usingRemote || !supabase) return seedTasks.filter((t) => t.clientId === clientId);
    const { data, error } = await supabase.from('tasks').select('*').eq('client_id', clientId);
    if (error) throw error;
    return (data ?? []).map(rowToTask);
  },
  async create(task: Task): Promise<Task> {
    if (!usingRemote || !supabase) return task;
    const { data, error } = await supabase.from('tasks').insert(taskToRow(task)).select().single();
    if (error) throw error;
    return rowToTask(data);
  },
  async update(id: string, patch: Partial<Task>): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('tasks').update(taskToRow(patch as Task, true)).eq('id', id);
    if (error) throw error;
  },
  async remove(id: string): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('tasks').delete().eq('id', id);
    if (error) throw error;
  },
};

/* ─────────────── MEETINGS ─────────────── */

export const MeetingsRepo = {
  async listByClient(clientId: string): Promise<Meeting[]> {
    if (!usingRemote || !supabase) return seedMeetings.filter((m) => m.clientId === clientId);
    const { data, error } = await supabase.from('meetings').select('*').eq('client_id', clientId);
    if (error) throw error;
    return (data ?? []).map(rowToMeeting);
  },
  async create(meeting: Meeting): Promise<Meeting> {
    if (!usingRemote || !supabase) return meeting;
    const { data, error } = await supabase.from('meetings').insert(meetingToRow(meeting)).select().single();
    if (error) throw error;
    return rowToMeeting(data);
  },
  async update(id: string, patch: Partial<Meeting>): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('meetings').update(meetingToRow(patch as Meeting, true)).eq('id', id);
    if (error) throw error;
  },
  async remove(id: string): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('meetings').delete().eq('id', id);
    if (error) throw error;
  },
};

/* ─────────────── LEADS (cajón Ventas) ─────────────── */

export const LeadsRepo = {
  async listByClient(clientId: string): Promise<Lead[]> {
    if (!usingRemote || !supabase) return [];
    const { data, error } = await supabase.from('leads').select('*').eq('client_id', clientId);
    if (error) throw error;
    return (data ?? []).map(rowToLead);
  },
  async listByClientIds(clientIds: string[]): Promise<Lead[]> {
    if (!usingRemote || !supabase || clientIds.length === 0) return [];
    const { data, error } = await supabase.from('leads').select('*').in('client_id', clientIds);
    if (error) throw error;
    return (data ?? []).map(rowToLead);
  },
  async create(lead: Lead): Promise<Lead> {
    if (!usingRemote || !supabase) return lead;
    const { data, error } = await supabase.from('leads').insert(leadToRow(lead)).select().single();
    if (error) throw error;
    return rowToLead(data);
  },
  async update(id: string, patch: Partial<Lead>): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('leads').update(leadToRow(patch, true)).eq('id', id);
    if (error) throw error;
  },
  async remove(id: string): Promise<void> {
    if (!usingRemote || !supabase) return;
    // Pide la fila borrada de vuelta: un DELETE que RLS filtra no da error
    // (la consulta es válida, solo afecta 0 filas), así que sin este chequeo
    // "tiene éxito" sin borrar nada — exactamente lo que pasó con la 047/060
    // (sin policy de DELETE para miembros, corregido en la 064). Si vuelve a
    // faltar un permiso, esto falla fuerte en vez de fallar en silencio.
    const { data, error } = await supabase.from('leads').delete().eq('id', id).select('id');
    if (error) throw error;
    if (!data || data.length === 0) {
      throw new Error('No se pudo eliminar el lead: sin permiso o ya no existe.');
    }
  },
  async moveStage(lead: Lead, event: LeadEvent): Promise<{ lead: Lead; event: LeadEvent }> {
    if (!usingRemote || !supabase) return {
      lead: { ...lead, etapa: event.etapaNueva,
        closedAt: ['ganado', 'perdido'].includes(event.etapaNueva) ? event.createdAt : undefined,
        lostReason: event.etapaNueva === 'perdido' ? event.nota ?? lead.lostReason : lead.lostReason },
      event,
    };
    const { data, error } = await supabase.rpc('move_lead_stage', {
      p_lead_id: lead.id, p_etapa_anterior: lead.etapa, p_etapa_nueva: event.etapaNueva,
      p_event_id: event.id, p_actor_id: event.actorId ?? null,
      p_actor_nombre: event.actorNombre ?? null, p_nota: event.nota ?? null,
    });
    if (error) throw error;
    return { lead: rowToLead(data.lead), event: rowToLeadEvent(data.event) };
  },
};

/**
 * El viaje del lead — append-only. `add()` es la única escritura real; no hay
 * update ni remove a propósito (ver comentario en la migración 047).
 */
export const LeadEventsRepo = {
  async listByLead(leadId: string): Promise<LeadEvent[]> {
    if (!usingRemote || !supabase) return [];
    const { data, error } = await supabase
      .from('lead_events').select('*').eq('lead_id', leadId).order('created_at', { ascending: true });
    if (error) throw error;
    return (data ?? []).map(rowToLeadEvent);
  },
  /** Todos los eventos de los leads de estos clientes, para el bootstrap. */
  async listByClientIds(clientIds: string[]): Promise<LeadEvent[]> {
    if (!usingRemote || !supabase || clientIds.length === 0) return [];
    const { data, error } = await supabase
      .from('lead_events').select('*, leads!inner(client_id)').in('leads.client_id', clientIds);
    if (error) throw error;
    return (data ?? []).map(rowToLeadEvent);
  },
  async add(event: LeadEvent): Promise<LeadEvent> {
    if (!usingRemote || !supabase) return event;
    const { data, error } = await supabase.from('lead_events').insert(leadEventToRow(event)).select().single();
    if (error) throw error;
    return rowToLeadEvent(data);
  },
};

function rowToLead(row: Record<string, unknown>): Lead {
  const r = row as any;
  return {
    id: r.id,
    clientId: r.client_id,
    nombre: r.nombre,
    telefono: r.telefono ?? undefined,
    email: r.email ?? undefined,
    instagram: r.instagram ?? undefined,
    whatsappUsuario: r.whatsapp_usuario ?? undefined,
    fuente: r.fuente,
    etapa: r.etapa,
    setterId: r.setter_id ?? undefined,
    closerId: r.closer_id ?? undefined,
    perfilRol: r.perfil_rol ?? undefined,
    score: r.score ?? undefined,
    banda: r.banda ?? undefined,
    ruta: r.ruta ?? undefined,
    programValue: r.program_value ?? undefined,
    cashCollected: r.cash_collected ?? 0,
    pago1Monto: r.pago1_monto ?? undefined,
    setterComisionPct: r.setter_comision_pct ?? undefined,
    closerComisionPct: r.closer_comision_pct ?? undefined,
    lostReason: r.lost_reason ?? undefined,
    externalId: r.external_id ?? undefined,
    originContentPieceId: r.origin_content_piece_id ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
    closedAt: r.closed_at ?? undefined,
    fechaAgenda: r.fecha_agenda ?? undefined,
    fechaLlamada: r.fecha_llamada ?? undefined,
    asistio: r.asistio ?? undefined,
    resultado: r.resultado ?? undefined,
    producto: r.producto ?? undefined,
    formaPago: r.forma_pago ?? undefined,
    pago1Fecha: r.pago1_fecha ?? undefined,
    pago2Monto: r.pago2_monto ?? undefined,
    pago2Fecha: r.pago2_fecha ?? undefined,
    pago2Pagado: r.pago2_pagado ?? undefined,
    pago3Monto: r.pago3_monto ?? undefined,
    pago3Fecha: r.pago3_fecha ?? undefined,
    pago3Pagado: r.pago3_pagado ?? undefined,
    pago4Monto: r.pago4_monto ?? undefined,
    pago4Fecha: r.pago4_fecha ?? undefined,
    pago4Pagado: r.pago4_pagado ?? undefined,
    ultimoSeguimiento: r.ultimo_seguimiento ?? undefined,
    notas: r.notas ?? undefined,
  };
}

function leadToRow(l: Partial<Lead>, partial = false): Record<string, unknown> {
  const map: Record<keyof Lead, string> = {
    id: 'id',
    clientId: 'client_id',
    nombre: 'nombre',
    telefono: 'telefono',
    email: 'email',
    instagram: 'instagram',
    whatsappUsuario: 'whatsapp_usuario',
    fuente: 'fuente',
    etapa: 'etapa',
    setterId: 'setter_id',
    closerId: 'closer_id',
    perfilRol: 'perfil_rol',
    score: 'score',
    banda: 'banda',
    ruta: 'ruta',
    programValue: 'program_value',
    cashCollected: 'cash_collected',
    pago1Monto: 'pago1_monto',
    setterComisionPct: 'setter_comision_pct',
    closerComisionPct: 'closer_comision_pct',
    lostReason: 'lost_reason',
    externalId: 'external_id',
    originContentPieceId: 'origin_content_piece_id',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    closedAt: 'closed_at',
    fechaAgenda: 'fecha_agenda',
    fechaLlamada: 'fecha_llamada',
    asistio: 'asistio',
    resultado: 'resultado',
    producto: 'producto',
    formaPago: 'forma_pago',
    pago1Fecha: 'pago1_fecha',
    pago2Monto: 'pago2_monto',
    pago2Fecha: 'pago2_fecha',
    pago2Pagado: 'pago2_pagado',
    pago3Monto: 'pago3_monto',
    pago3Fecha: 'pago3_fecha',
    pago3Pagado: 'pago3_pagado',
    pago4Monto: 'pago4_monto',
    pago4Fecha: 'pago4_fecha',
    pago4Pagado: 'pago4_pagado',
    ultimoSeguimiento: 'ultimo_seguimiento',
    notas: 'notas',
  };
  const row: Record<string, unknown> = {};
  for (const key of Object.keys(l) as Array<keyof Lead>) {
    if (partial && l[key] === undefined) continue;
    row[map[key]] = l[key];
  }
  return row;
}

function rowToLeadEvent(row: Record<string, unknown>): LeadEvent {
  const r = row as any;
  return {
    id: r.id,
    leadId: r.lead_id,
    etapaAnterior: (r.etapa_anterior as LeadStage) ?? undefined,
    etapaNueva: r.etapa_nueva,
    nota: r.nota ?? undefined,
    actorId: r.actor_id ?? undefined,
    actorNombre: r.actor_nombre ?? undefined,
    createdAt: r.created_at,
  };
}

function leadEventToRow(e: LeadEvent): Record<string, unknown> {
  return {
    id: e.id,
    lead_id: e.leadId,
    etapa_anterior: e.etapaAnterior ?? null,
    etapa_nueva: e.etapaNueva,
    nota: e.nota ?? null,
    actor_id: e.actorId ?? null,
    actor_nombre: e.actorNombre ?? null,
    created_at: e.createdAt,
  };
}

/* ─────────────── ROPRE ─────────────── */

export const RopreRepo = {
  async listByClient(clientId: string): Promise<RopreItem[]> {
    if (!usingRemote || !supabase) return useRopreStore.getState().items.filter((i) => i.clientId === clientId);
    const { data, error } = await supabase.from('ropre_items').select('*').eq('client_id', clientId);
    if (error) throw error;
    return (data ?? []).map(rowToRopre);
  },
  async listByClientIds(clientIds: string[]): Promise<RopreItem[]> {
    if (!usingRemote || !supabase || clientIds.length === 0) return [];
    const { data, error } = await supabase.from('ropre_items').select('*').in('client_id', clientIds);
    if (error) throw error;
    return (data ?? []).map(rowToRopre);
  },
  async create(item: RopreItem): Promise<RopreItem> {
    if (!usingRemote || !supabase) return item;
    const { data, error } = await supabase.from('ropre_items').insert(ropreToRow(item)).select().single();
    if (error) throw error;
    return rowToRopre(data);
  },
  async update(id: string, patch: Partial<RopreItem>): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('ropre_items').update(ropreToRow(patch as RopreItem, true)).eq('id', id);
    if (error) throw error;
  },
  async remove(id: string): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('ropre_items').delete().eq('id', id);
    if (error) throw error;
  },
};

/* ─────────────── TEAM (client_team_members) ─────────────── */

export interface TeamAssignmentRow {
  clientId: string;
  roleSlug: string;
  memberName: string;
  bottleneck: string;
  weeklyAchievements: string;
  kpiValues: Record<string, number>;
}

export const TeamRepo = {
  async listByClientIds(clientIds: string[]): Promise<TeamAssignmentRow[]> {
    if (!usingRemote || !supabase || clientIds.length === 0) return [];
    const { data, error } = await supabase.from('client_team_members').select('*').in('client_id', clientIds);
    if (error) throw error;
    return (data ?? []).map(rowToTeam);
  },
  /** Upsert por (client_id, role_slug) — crea o actualiza el assignment. */
  async upsert(a: TeamAssignmentRow): Promise<void> {
    if (!usingRemote || !supabase) return;
    const row = {
      client_id: a.clientId,
      role_slug: a.roleSlug,
      member_name: a.memberName,
      bottleneck: a.bottleneck,
      weekly_achievements: a.weeklyAchievements,
      kpi_values: a.kpiValues,
    };
    const { error } = await supabase.from('client_team_members').upsert(row, { onConflict: 'client_id,role_slug' });
    if (error) throw error;
  },
};

/* ─────────────── TEAM MEMBERS (personas — tabla team_members) ─────────────── */

export const TeamMembersRepo = {
  async listByClientIds(clientIds: string[]): Promise<TeamMember[]> {
    if (!usingRemote || !supabase || clientIds.length === 0) return [];
    const { data, error } = await supabase.from('team_members').select('*').in('client_id', clientIds);
    if (error) throw error;
    return (data ?? []).map(rowToTeamMember);
  },
  async create(m: TeamMember): Promise<TeamMember> {
    if (!usingRemote || !supabase) return m;
    const { data, error } = await supabase.from('team_members').insert(teamMemberToRow(m)).select().single();
    if (error) throw error;
    return rowToTeamMember(data);
  },
  async update(id: string, patch: Partial<TeamMember>): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('team_members').update(teamMemberToRow(patch as TeamMember, true)).eq('id', id);
    if (error) throw error;
  },
  async remove(id: string): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('team_members').delete().eq('id', id);
    if (error) throw error;
  },
};

function rowToTeamMember(row: Record<string, unknown>): TeamMember {
  const r = row as any;
  return {
    id: r.id,
    clientId: r.client_id,
    nombre: r.nombre,
    rol: r.rol as TeamRoleSlug,
    email: r.email ?? undefined,
    telefono: r.telefono ?? undefined,
    veTodasTareas: r.ve_todas_tareas ?? false,
    departamentos: Array.isArray(r.departamentos) ? r.departamentos : [],
    accessLevel: r.access_level === 'viewer' ? 'viewer' : r.access_level === 'editor' ? 'editor' : undefined,
    avatarColor: r.avatar_color ?? '#6366F1',
    funciones: Array.isArray(r.funciones) ? r.funciones : [],
    kpis: r.kpis_custom && typeof r.kpis_custom === 'object'
      ? { values: r.kpis_custom.values ?? {}, history: r.kpis_custom.history ?? {}, targets: r.kpis_custom.targets ?? {}, custom: r.kpis_custom.custom ?? [] }
      : { values: {}, history: {}, targets: {}, custom: [] },
    createdAt: r.created_at,
  };
}

function teamMemberToRow(m: Partial<TeamMember>, partial = false): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (!partial || m.id !== undefined) row.id = m.id;
  if (!partial || m.clientId !== undefined) row.client_id = m.clientId;
  if (!partial || m.nombre !== undefined) row.nombre = m.nombre;
  if (!partial || m.rol !== undefined) row.rol = m.rol;
  if (!partial || m.email !== undefined) row.email = m.email ?? null;
  if (!partial || m.telefono !== undefined) row.telefono = m.telefono ?? null;
  if (!partial || m.veTodasTareas !== undefined) row.ve_todas_tareas = m.veTodasTareas ?? false;
  // `rowToTeamMember` lee `departamentos`: si aquí no se escribe, crear o
  // editar por este camino deja a la persona sin sus accesos por departamento.
  if (!partial || m.departamentos !== undefined) row.departamentos = m.departamentos ?? [];
  if (!partial || m.avatarColor !== undefined) row.avatar_color = m.avatarColor;
  if (!partial || m.funciones !== undefined) row.funciones = m.funciones ?? [];
  if (!partial || m.kpis !== undefined) row.kpis_custom = m.kpis ?? { values: {}, history: {}, custom: [] };
  return row;
}

/* ─────────────── PROGRAMS (tabla programs) ─────────────── */

export const ProgramsRepo = {
  async listByClientIds(clientIds: string[]): Promise<Program[]> {
    if (!usingRemote || !supabase || clientIds.length === 0) return [];
    const { data, error } = await supabase.from('programs').select('*').in('client_id', clientIds);
    if (error) throw error;
    return (data ?? []).map(rowToProgram);
  },
  async create(p: Program): Promise<Program> {
    if (!usingRemote || !supabase) return p;
    const { data, error } = await supabase.from('programs').insert(programToRow(p)).select().single();
    if (error) throw error;
    return rowToProgram(data);
  },
  async update(id: string, patch: Partial<Program>): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('programs').update(programToRow(patch as Program, true)).eq('id', id);
    if (error) throw error;
  },
  async remove(id: string): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('programs').delete().eq('id', id);
    if (error) throw error;
  },
};

function rowToProgram(row: Record<string, unknown>): Program {
  const r = row as any;
  return {
    id: r.id,
    clientId: r.client_id,
    nombre: r.nombre,
    tipo: r.tipo,
    descripcion: r.descripcion ?? undefined,
    fechaInicio: r.fecha_inicio ?? undefined,
    fechaEvento: r.fecha_evento ?? undefined,
    fechaCierre: r.fecha_cierre ?? undefined,
    estado: r.estado ?? 'activo',
    funnelTemplate: r.funnel_template ?? undefined,
    color: r.color ?? undefined,
    createdAt: r.created_at,
  };
}

function programToRow(p: Partial<Program>, partial = false): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (!partial || p.id !== undefined) row.id = p.id;
  if (!partial || p.clientId !== undefined) row.client_id = p.clientId;
  if (!partial || p.nombre !== undefined) row.nombre = p.nombre;
  if (!partial || p.tipo !== undefined) row.tipo = p.tipo;
  if (!partial || p.descripcion !== undefined) row.descripcion = p.descripcion ?? null;
  if (!partial || p.fechaInicio !== undefined) row.fecha_inicio = p.fechaInicio ?? null;
  if (!partial || p.fechaEvento !== undefined) row.fecha_evento = p.fechaEvento ?? null;
  if (!partial || p.fechaCierre !== undefined) row.fecha_cierre = p.fechaCierre ?? null;
  if (!partial || p.estado !== undefined) row.estado = p.estado;
  if (!partial || p.funnelTemplate !== undefined) row.funnel_template = p.funnelTemplate ?? null;
  if (!partial || p.color !== undefined) row.color = p.color ?? null;
  return row;
}

/* ─────────────── CONTENT PIECES ─────────────── */

export const ContentRepo = {
  async listByClient(clientId: string): Promise<ContentPiece[]> {
    if (!usingRemote || !supabase) return [];
    const { data, error } = await supabase.from('content_pieces').select('*').eq('client_id', clientId);
    if (error) throw error;
    return (data ?? []).map(rowToContent);
  },
  async listByClientIds(clientIds: string[]): Promise<ContentPiece[]> {
    if (!usingRemote || !supabase || clientIds.length === 0) return [];
    const { data, error } = await supabase.from('content_pieces').select('*').in('client_id', clientIds);
    if (error) throw error;
    return (data ?? []).map(rowToContent);
  },
  async create(piece: ContentPiece): Promise<ContentPiece> {
    if (!usingRemote || !supabase) return piece;
    const { data, error } = await supabase.from('content_pieces').insert(contentToRow(piece)).select().single();
    if (error) throw error;
    return rowToContent(data);
  },
  async update(id: string, patch: Partial<ContentPiece>): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('content_pieces').update(contentToRow(patch as ContentPiece, true)).eq('id', id);
    if (error) throw error;
  },
  async remove(id: string): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('content_pieces').delete().eq('id', id);
    if (error) throw error;
  },
};

/* ─────────────── BANCO DE HOOKS (migración 069) ─────────────── */

function rowToHook(r: any): ContentHook {
  return {
    id: r.id, clientId: r.client_id, text: r.text,
    category: r.category ?? undefined, notes: r.notes ?? undefined,
    createdBy: r.created_by ?? undefined, createdAt: r.created_at,
  };
}

export const ContentHooksRepo = {
  async listByClient(clientId: string): Promise<ContentHook[]> {
    if (!usingRemote || !supabase) return [];
    const { data, error } = await supabase.from('content_hooks').select('*').eq('client_id', clientId).order('created_at', { ascending: false });
    if (error) throw error;
    return (data ?? []).map(rowToHook);
  },
  async create(h: Omit<ContentHook, 'id' | 'createdAt'>): Promise<ContentHook> {
    if (!usingRemote || !supabase) throw new Error('Sin conexión a la base.');
    const { data, error } = await supabase.from('content_hooks').insert({
      client_id: h.clientId, text: h.text, category: h.category ?? null, notes: h.notes ?? null, created_by: h.createdBy ?? null,
    }).select().single();
    if (error) throw error;
    return rowToHook(data);
  },
  async remove(id: string): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('content_hooks').delete().eq('id', id);
    if (error) throw error;
  },
};

/** Relee una pieza (tras una acción del servidor: vincular, publicar…). */
export async function getContentPiece(id: string): Promise<ContentPiece | null> {
  if (!usingRemote || !supabase) return null;
  const { data, error } = await supabase.from('content_pieces').select('*').eq('id', id).maybeSingle();
  if (error) throw error;
  return data ? rowToContent(data) : null;
}

/* ─────────────── CONTENT PIECE METRICS (serie de tiempo) ─────────────── */

export const ContentMetricsRepo = {
  async listByPiece(contentPieceId: string): Promise<ContentMetricSnapshot[]> {
    if (!usingRemote || !supabase) return [];
    const { data, error } = await supabase
      .from('content_piece_metrics')
      .select('*')
      .eq('content_piece_id', contentPieceId)
      .order('captured_at', { ascending: true });
    if (error) throw error;
    return (data ?? []).map(rowToContentMetric);
  },
  async listByPieceIds(contentPieceIds: string[]): Promise<ContentMetricSnapshot[]> {
    if (!usingRemote || !supabase || contentPieceIds.length === 0) return [];
    const { data, error } = await supabase
      .from('content_piece_metrics')
      .select('*')
      .in('content_piece_id', contentPieceIds)
      .order('captured_at', { ascending: true });
    if (error) throw error;
    return (data ?? []).map(rowToContentMetric);
  },
  async create(snapshot: ContentMetricSnapshot): Promise<ContentMetricSnapshot> {
    if (!usingRemote || !supabase) return snapshot;
    const { data, error } = await supabase
      .from('content_piece_metrics')
      .insert(contentMetricToRow(snapshot))
      .select()
      .single();
    if (error) throw error;
    return rowToContentMetric(data);
  },
  async remove(id: string): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('content_piece_metrics').delete().eq('id', id);
    if (error) throw error;
  },
};

/* ─────────────── PROJECTIONS ─────────────── */

export const ProjectionsRepo = {
  async listByClientIds(clientIds: string[]): Promise<Record<string, ProjectionState>> {
    if (!usingRemote || !supabase || clientIds.length === 0) return {};
    const { data, error } = await supabase.from('projections').select('*').in('client_id', clientIds);
    if (error) throw error;
    const out: Record<string, ProjectionState> = {};
    (data ?? []).forEach((r: Record<string, unknown>) => {
      const state = rowToProjection(r);
      out[state.clientId] = state;
    });
    return out;
  },
  /** Upsert: crea o actualiza el state de una agencia/cliente. */
  async save(state: ProjectionState): Promise<void> {
    if (!usingRemote || !supabase) return;
    const row = projectionToRow(state);
    const { error } = await supabase.from('projections').upsert(row, { onConflict: 'client_id' });
    if (error) throw error;
  },
};

/* ─────────────── FUNNEL LAUNCH (embudos con fases) ─────────────── */

export const FunnelLaunchRepo = {
  async listByClientIds(clientIds: string[]): Promise<{ funnels: Funnel[]; phases: FunnelPhase[] }> {
    if (!usingRemote || !supabase || clientIds.length === 0) return { funnels: [], phases: [] };
    const { data: fData, error: fErr } = await supabase.from('funnels').select('*').in('client_id', clientIds);
    if (fErr) throw fErr;
    const funnels = (fData ?? []).map(rowToFunnel);
    if (funnels.length === 0) return { funnels, phases: [] };
    const { data: pData, error: pErr } = await supabase.from('funnel_phases').select('*').in('funnel_id', funnels.map((f) => f.id));
    if (pErr) throw pErr;
    const phases = (pData ?? []).map(rowToFunnelPhase);
    return { funnels, phases };
  },
  async create(funnel: Funnel, phases: FunnelPhase[]): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error: fErr } = await supabase.from('funnels').insert(funnelToRow(funnel));
    if (fErr) throw fErr;
    if (phases.length > 0) {
      const { error: pErr } = await supabase.from('funnel_phases').insert(phases.map(funnelPhaseToRow));
      if (pErr) throw pErr;
    }
  },
  async update(id: string, patch: Partial<Funnel>): Promise<void> {
    if (!usingRemote || !supabase) return;
    const row = funnelToRow(patch, true);
    const { error } = await supabase.from('funnels').update(row).eq('id', id);
    if (error) throw error;
  },
  async remove(id: string): Promise<void> {
    if (!usingRemote || !supabase) return;
    // Las fases se borran en cascada por FK.
    const { error } = await supabase.from('funnels').delete().eq('id', id);
    if (error) throw error;
  },
  /**
   * Llamada pública (anon) desde el portal cliente.
   * Usa RPC SECURITY DEFINER que devuelve { funnel, phases, tasks, client } o null.
   */
  async getByShareToken(token: string): Promise<{
    funnel: Funnel;
    phases: FunnelPhase[];
    tasks: Array<{ id: string; title: string; status: string; priority: string; phaseId: string; funnelId: string; dueDate: string; startDate?: string }>;
    client: { id: string; name: string; primaryColor: string };
  } | null> {
    if (!supabase) return null;
    const { data, error } = await supabase.rpc('get_funnel_by_share_token', { p_token: token });
    if (error) {
      console.warn('[funnel.getByShareToken]', error);
      return null;
    }
    if (!data) return null;
    const d = data as Record<string, any>;
    if (!d.funnel) return null;
    return {
      funnel: rowToFunnel(d.funnel),
      phases: (d.phases ?? []).map(rowToFunnelPhase),
      tasks: (d.tasks ?? []).map((t: Record<string, any>) => ({
        id: t.id,
        title: t.title,
        status: t.status,
        priority: t.priority,
        phaseId: t.phase_id,
        funnelId: t.funnel_id,
        dueDate: t.due_date,
        startDate: t.start_date ?? undefined,
      })),
      client: {
        id: d.client.id,
        name: d.client.name,
        primaryColor: d.client.primary_color,
      },
    };
  },
};

function rowToFunnel(row: Record<string, unknown>): Funnel {
  const r = row as Record<string, any>;
  return {
    id: r.id,
    clientId: r.client_id,
    templateKey: r.template_key,
    name: r.name,
    status: r.status,
    startDate: r.start_date,
    eventDate: r.event_date ?? undefined,
    endDate: r.end_date ?? undefined,
    shareToken: r.share_token ?? '',
    programId: r.program_id ?? undefined,
    createdAt: r.created_at,
  };
}

function funnelToRow(f: Partial<Funnel>, partial = false): Record<string, unknown> {
  const map: Record<keyof Funnel, string> = {
    id: 'id',
    clientId: 'client_id',
    templateKey: 'template_key',
    name: 'name',
    status: 'status',
    startDate: 'start_date',
    eventDate: 'event_date',
    endDate: 'end_date',
    shareToken: 'share_token',
    programId: 'program_id',
    createdAt: 'created_at',
  };
  const row: Record<string, unknown> = {};
  for (const key of Object.keys(f) as Array<keyof Funnel>) {
    if (partial && f[key] === undefined) continue;
    row[map[key]] = f[key];
  }
  return row;
}

function rowToFunnelPhase(row: Record<string, unknown>): FunnelPhase {
  const r = row as Record<string, any>;
  return {
    id: r.id,
    funnelId: r.funnel_id,
    order: r.order_idx,
    name: r.name,
    color: r.color,
    dayStart: r.day_start,
    dayEnd: r.day_end,
  };
}

function funnelPhaseToRow(p: FunnelPhase): Record<string, unknown> {
  return {
    id: p.id,
    funnel_id: p.funnelId,
    order_idx: p.order,
    name: p.name,
    color: p.color,
    day_start: p.dayStart,
    day_end: p.dayEnd,
  };
}

/* ─────────────── Mappers snake_case ↔ camelCase ─────────────── */

/**
 * Traductores fila→objeto. EXPORTADOS a propósito: `bootstrap.ts` tenía sus
 * propias copias y se desincronizaron — perdían 13 campos entre las tres,
 * incluidos `esPrivada` y `propietarioId`. Resultado: la base guardaba bien y
 * la app olvidaba la privacidad en cada recarga.
 *
 * Si añades un campo, se añade AQUÍ y en ningún otro sitio.
 */
export function rowToClient(row: Record<string, unknown>): Client {
  const r = row as any;
  return {
    id: r.id,
    agencyId: r.agency_id,
    name: r.name,
    sigla: r.sigla ?? undefined,
    isAgency: r.is_agency ?? false,
    industry: r.industry,
    businessType: r.business_type,
    primaryColor: r.primary_color,
    status: r.status,
    projectType: r.project_type,
    onboardingData: r.onboarding_data ?? {},
    aiBrainData: r.ai_brain_data ?? {},
    // Los defaults se MEZCLAN, no se reemplazan: un cliente recién creado llega
    // con `metrics = {}` (default de la columna) y `{}` no es nullish, así que
    // un `??` dejaba roas/progressPercent en undefined. Eso reventaba en
    // `client.metrics.roas.toFixed()`, porque `undefined !== null` es true.
    metrics: {
      roas: null,
      pendingTasksToday: 0,
      nextMeetingAt: null,
      progressPercent: 0,
      ...(r.metrics ?? {}),
    },
    adsConnected: r.ads_connected ?? { meta: false, google: false, tiktok: false, ga4: false },
    monthlyAdsBudget: Number(r.monthly_ads_budget ?? 0),
    metaAdAccountId: r.meta_ad_account_id ?? undefined,
    activeFunnelId: r.active_funnel_id ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function clientToRow(c: Partial<Client>, partial = false): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  const map: Record<keyof Client, string> = {
    id: 'id',
    agencyId: 'agency_id',
    name: 'name',
    sigla: 'sigla',
    isAgency: 'is_agency',
    industry: 'industry',
    businessType: 'business_type',
    primaryColor: 'primary_color',
    status: 'status',
    projectType: 'project_type',
    onboardingData: 'onboarding_data',
    aiBrainData: 'ai_brain_data',
    metrics: 'metrics',
    adsConnected: 'ads_connected',
    monthlyAdsBudget: 'monthly_ads_budget',
    metaAdAccountId: 'meta_ad_account_id',
    activeFunnelId: 'active_funnel_id',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
  };
  for (const key of Object.keys(c) as Array<keyof Client>) {
    if (partial && c[key] === undefined) continue;
    row[map[key]] = c[key];
  }
  return row;
}

export function rowToTask(row: Record<string, unknown>): Task {
  const r = row as any;
  return {
    id: r.id,
    clientId: r.client_id,
    title: r.title,
    description: r.description ?? undefined,
    status: r.status,
    priority: r.priority,
    assignedTo: r.assigned_to,
    dueDate: r.due_date,
    completedAt: r.completed_at ?? undefined,
    parentTaskId: r.parent_task_id ?? undefined,
    moduleTag: r.module_tag ?? undefined,
    isDelayed: !!r.is_delayed,
    delayDays: r.delay_days ?? 0,
    input: r.input ?? undefined,
    output: r.output ?? undefined,
    dependsOn: r.depends_on ?? undefined,
    startDate: r.start_date ?? undefined,
    origin: r.origin ?? undefined,
    subtasks: r.subtasks ?? [],
    comments: r.comments ?? [],
    tag: r.tag ?? undefined,
    driveLink: r.drive_link ?? undefined,
    funnelId: r.funnel_id ?? undefined,
    phaseId: r.phase_id ?? undefined,
    kpiNombre: r.kpi_nombre ?? undefined,
    kpiMeta: r.kpi_meta ?? undefined,
    kpiResultado: r.kpi_resultado ?? undefined,
    kpiTipo: r.kpi_tipo ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at ?? undefined,
    externalId: r.external_id ?? undefined,
    origen: r.origen ?? undefined,
    meetingId: r.meeting_id ?? undefined,
    meetingNombre: r.meeting_nombre ?? undefined,
    meetingFecha: r.meeting_fecha ?? undefined,
    esPrivada: r.es_privada ?? false,
    propietarioId: r.propietario_id ?? undefined,
  };
}

function taskToRow(t: Partial<Task>, partial = false): Record<string, unknown> {
  const map: Record<keyof Task, string> = {
    id: 'id',
    clientId: 'client_id',
    title: 'title',
    description: 'description',
    status: 'status',
    priority: 'priority',
    assignedTo: 'assigned_to',
    dueDate: 'due_date',
    completedAt: 'completed_at',
    parentTaskId: 'parent_task_id',
    moduleTag: 'module_tag',
    isDelayed: 'is_delayed',
    delayDays: 'delay_days',
    input: 'input',
    output: 'output',
    dependsOn: 'depends_on',
    startDate: 'start_date',
    origin: 'origin',
    subtasks: 'subtasks',
    comments: 'comments',
    tag: 'tag',
    driveLink: 'drive_link',
    funnelId: 'funnel_id',
    phaseId: 'phase_id',
    kpiNombre: 'kpi_nombre',
    kpiMeta: 'kpi_meta',
    kpiResultado: 'kpi_resultado',
    kpiTipo: 'kpi_tipo',
    createdAt: 'created_at',
    updatedAt: 'updated_at',
    externalId: 'external_id',
    origen: 'origen',
    meetingId: 'meeting_id',
    meetingNombre: 'meeting_nombre',
    meetingFecha: 'meeting_fecha',
    esPrivada: 'es_privada',
    propietarioId: 'propietario_id',
  };
  const row: Record<string, unknown> = {};
  for (const key of Object.keys(t) as Array<keyof Task>) {
    if (partial && t[key] === undefined) continue;
    row[map[key]] = t[key];
  }
  return row;
}

export function rowToMeeting(row: Record<string, unknown>): Meeting {
  const r = row as any;
  return {
    id: r.id,
    clientId: r.client_id,
    title: r.title,
    type: r.type,
    scheduledAt: r.scheduled_at,
    durationMin: r.duration_min,
    participants: r.participants ?? [],
    agenda: r.agenda ?? undefined,
    recordingUrl: r.recording_url ?? undefined,
    transcription: r.transcription ?? undefined,
    summary: r.summary ?? undefined,
    extractedTasks: r.extracted_tasks ?? [],
    videoCallLink: r.video_call_link ?? undefined,
    notes: r.notes ?? undefined,
    notesUpdatedAt: r.notes_updated_at ?? undefined,
    completed: r.completed ?? undefined,
    esPrivada: r.es_privada ?? false,
    propietarioId: r.propietario_id ?? undefined,
    origen: r.origen ?? undefined,
    externalId: r.external_id ?? undefined,
    leadId: r.lead_id ?? undefined,
    cancelledAt: r.cancelled_at ?? undefined,
    cancellationReason: r.cancellation_reason ?? undefined,
    rescheduled: r.rescheduled ?? false,
    reporte: r.reporte ?? undefined,
    reporteGeneradoEn: r.reporte_generado_en ?? undefined,
    modoReunionNotas: r.modo_reunion_notas ?? undefined,
  };
}

function meetingToRow(m: Partial<Meeting>, partial = false): Record<string, unknown> {
  const map: Record<keyof Meeting, string> = {
    id: 'id',
    clientId: 'client_id',
    title: 'title',
    type: 'type',
    scheduledAt: 'scheduled_at',
    durationMin: 'duration_min',
    participants: 'participants',
    agenda: 'agenda',
    recordingUrl: 'recording_url',
    transcription: 'transcription',
    summary: 'summary',
    extractedTasks: 'extracted_tasks',
    videoCallLink: 'video_call_link',
    notes: 'notes',
    notesUpdatedAt: 'notes_updated_at',
    completed: 'completed',
    esPrivada: 'es_privada',
    propietarioId: 'propietario_id',
    origen: 'origen',
    externalId: 'external_id',
    leadId: 'lead_id',
    cancelledAt: 'cancelled_at',
    cancellationReason: 'cancellation_reason',
    rescheduled: 'rescheduled',
    reporte: 'reporte',
    reporteGeneradoEn: 'reporte_generado_en',
    modoReunionNotas: 'modo_reunion_notas',
  };
  const row: Record<string, unknown> = {};
  for (const key of Object.keys(m) as Array<keyof Meeting>) {
    if (partial && m[key] === undefined) continue;
    row[map[key]] = m[key];
  }
  return row;
}

function rowToRopre(row: Record<string, unknown>): RopreItem {
  const r = row as any;
  return {
    id: r.id,
    clientId: r.client_id,
    type: r.type,
    title: r.title,
    description: r.description ?? undefined,
    riskLevel: r.risk_level ?? undefined,
    mitigation: r.mitigation ?? undefined,
    status: r.status ?? undefined,
    startDate: r.start_date ?? undefined,
    dueDate: r.due_date ?? undefined,
    responsible: r.responsible ?? undefined,
    targetValue: r.target_value ?? undefined,
    currentValue: r.current_value ?? undefined,
    linkedTaskId: r.linked_task_id ?? undefined,
    lastEditedInMeetingId: r.last_edited_in_meeting_id ?? undefined,
    lastEditedAt: r.last_edited_at ?? undefined,
    createdAt: r.created_at,
  };
}

function ropreToRow(i: Partial<RopreItem>, partial = false): Record<string, unknown> {
  const map: Record<keyof RopreItem, string> = {
    id: 'id',
    clientId: 'client_id',
    type: 'type',
    title: 'title',
    description: 'description',
    riskLevel: 'risk_level',
    mitigation: 'mitigation',
    status: 'status',
    startDate: 'start_date',
    dueDate: 'due_date',
    responsible: 'responsible',
    targetValue: 'target_value',
    currentValue: 'current_value',
    linkedTaskId: 'linked_task_id',
    lastEditedInMeetingId: 'last_edited_in_meeting_id',
    lastEditedAt: 'last_edited_at',
    createdAt: 'created_at',
  };
  const row: Record<string, unknown> = {};
  for (const key of Object.keys(i) as Array<keyof RopreItem>) {
    if (partial && i[key] === undefined) continue;
    row[map[key]] = i[key];
  }
  return row;
}

function rowToContent(row: Record<string, unknown>): ContentPiece {
  const r = row as any;
  return {
    id: r.id,
    clientId: r.client_id,
    title: r.title,
    platform: r.platform,
    format: r.format,
    ctaType: r.cta_type ?? undefined,
    script: r.script ?? undefined,
    caption: r.caption ?? undefined,
    roleSlug: r.role_slug ?? undefined,
    assignedTo: r.assigned_to ?? undefined,
    copyText: r.copy_text ?? '',
    mediaUrl: r.media_url ?? undefined,
    productionNotes: r.production_notes ?? undefined,
    approvalNotes: r.approval_notes ?? undefined,
    status: r.status,
    approval: r.approval,
    recordingDate: r.recording_date ?? undefined,
    editingDate: r.editing_date ?? undefined,
    approvalDate: r.approval_date ?? undefined,
    publishDate: r.publish_date ?? undefined,
    hasLeadMagnet: !!r.has_lead_magnet,
    leadMagnetDescription: r.lead_magnet_description ?? undefined,
    createdBy: r.created_by ?? undefined,
    approvedBy: r.approved_by ?? undefined,
    createdAt: r.created_at,
    manychatKeyword: r.manychat_keyword ?? undefined,
    igMediaId: r.ig_media_id ?? undefined,
    permalink: r.permalink ?? undefined,
    mediaUrls: Array.isArray(r.media_urls) ? r.media_urls : undefined,
    coverUrl: r.cover_url ?? undefined,
    igThumbnailUrl: r.ig_thumbnail_url ?? undefined,
    hookTipo: r.hook_tipo ?? undefined,
    hookFuente: r.hook_fuente ?? undefined,
    igMediaUrl: r.ig_media_url ?? undefined,
    igMediaType: r.ig_media_type ?? undefined,
    hook: r.hook ?? undefined,
    body: r.body ?? undefined,
    ctaText: r.cta_text ?? undefined,
    duplicatedFrom: r.duplicated_from ?? undefined,
    approvalToken: r.approval_token ?? undefined,
    clientFeedback: r.client_feedback ?? undefined,
    publishAt: r.publish_at ?? undefined,
    publishError: r.publish_error ?? undefined,
    publishedVia: r.published_via ?? undefined,
  };
}

function contentToRow(c: Partial<ContentPiece>, partial = false): Record<string, unknown> {
  const map: Record<keyof ContentPiece, string> = {
    id: 'id',
    clientId: 'client_id',
    title: 'title',
    platform: 'platform',
    format: 'format',
    ctaType: 'cta_type',
    script: 'script',
    caption: 'caption',
    roleSlug: 'role_slug',
    assignedTo: 'assigned_to',
    copyText: 'copy_text',
    mediaUrl: 'media_url',
    productionNotes: 'production_notes',
    approvalNotes: 'approval_notes',
    status: 'status',
    approval: 'approval',
    recordingDate: 'recording_date',
    editingDate: 'editing_date',
    approvalDate: 'approval_date',
    publishDate: 'publish_date',
    hasLeadMagnet: 'has_lead_magnet',
    leadMagnetDescription: 'lead_magnet_description',
    createdBy: 'created_by',
    approvedBy: 'approved_by',
    createdAt: 'created_at',
    manychatKeyword: 'manychat_keyword',
    igMediaId: 'ig_media_id',
    permalink: 'permalink',
    mediaUrls: 'media_urls',
    coverUrl: 'cover_url',
    hook: 'hook',
    body: 'body',
    ctaText: 'cta_text',
    duplicatedFrom: 'duplicated_from',
    hookTipo: 'hook_tipo',
    hookFuente: 'hook_fuente',
    approvalToken: 'approval_token',
    clientFeedback: 'client_feedback',
    publishAt: 'publish_at',
    publishError: 'publish_error',
    publishedVia: 'published_via',
    // Los escribe solo el servidor al sincronizar con Instagram: si la app los
    // reenviara al guardar una pieza, pisaría enlaces recién renovados con
    // otros ya caducados. Vacío = no se escribe.
    igThumbnailUrl: '',
    igMediaUrl: '',
    igMediaType: '',
  };
  const row: Record<string, unknown> = {};
  for (const key of Object.keys(c) as Array<keyof ContentPiece>) {
    if (!map[key]) continue;
    if (partial && c[key] === undefined) continue;
    row[map[key]] = c[key];
  }
  return row;
}

function rowToContentMetric(row: Record<string, unknown>): ContentMetricSnapshot {
  const r = row as any;
  return {
    id: r.id,
    contentPieceId: r.content_piece_id,
    frameIndex: r.frame_index ?? 0,
    capturedAt: r.captured_at,
    source: r.source,
    reach: r.reach ?? undefined,
    impressions: r.impressions ?? undefined,
    likes: r.likes ?? undefined,
    comments: r.comments ?? undefined,
    shares: r.shares ?? undefined,
    saves: r.saves ?? undefined,
    profileVisits: r.profile_visits ?? undefined,
    bioLinkClicks: r.bio_link_clicks ?? undefined,
    follows: r.follows ?? undefined,
    videoDurationSeconds: r.video_duration_seconds ?? undefined,
    avgWatchTimeSeconds: r.avg_watch_time_seconds ?? undefined,
    skipRate: r.skip_rate != null ? Number(r.skip_rate) : undefined,
    exits: r.exits ?? undefined,
    replies: r.replies ?? undefined,
    tapsForward: r.taps_forward ?? undefined,
    tapsBack: r.taps_back ?? undefined,
    adSpend: r.ad_spend ?? undefined,
    createdBy: r.created_by ?? undefined,
    createdAt: r.created_at,
  };
}

function contentMetricToRow(s: Partial<ContentMetricSnapshot>, partial = false): Record<string, unknown> {
  const map: Record<keyof ContentMetricSnapshot, string> = {
    id: 'id',
    contentPieceId: 'content_piece_id',
    frameIndex: 'frame_index',
    capturedAt: 'captured_at',
    source: 'source',
    reach: 'reach',
    impressions: 'impressions',
    likes: 'likes',
    comments: 'comments',
    shares: 'shares',
    saves: 'saves',
    profileVisits: 'profile_visits',
    bioLinkClicks: 'bio_link_clicks',
    follows: 'follows',
    videoDurationSeconds: 'video_duration_seconds',
    avgWatchTimeSeconds: 'avg_watch_time_seconds',
    skipRate: 'skip_rate',
    exits: 'exits',
    replies: 'replies',
    tapsForward: 'taps_forward',
    tapsBack: 'taps_back',
    adSpend: 'ad_spend',
    createdBy: 'created_by',
    createdAt: 'created_at',
  };
  const row: Record<string, unknown> = {};
  for (const key of Object.keys(s) as Array<keyof ContentMetricSnapshot>) {
    if (partial && s[key] === undefined) continue;
    row[map[key]] = s[key];
  }
  return row;
}

function rowToProjection(row: Record<string, unknown>): ProjectionState {
  const r = row as any;
  return {
    clientId: r.client_id,
    funnel: r.funnel_inputs ?? {},
    activeScenario: r.active_scenario ?? 'realistic',
    phases: r.phases ?? [],
    okrs: r.okrs ?? [],
    successIndicators: r.success_indicators ?? [],
    benchmarksOverride: r.benchmarks_override ?? {},
    market: r.market_sizing ?? { tam: 0, sam: 0, somPercent: 0 },
    investment: r.investment_lines ?? [],
    durationMonths: r.duration_months ?? 12,
    debriefing: r.debriefing ?? {},
  };
}

function projectionToRow(s: ProjectionState): Record<string, unknown> {
  return {
    client_id: s.clientId,
    funnel_inputs: s.funnel,
    active_scenario: s.activeScenario,
    phases: s.phases,
    okrs: s.okrs,
    success_indicators: s.successIndicators,
    benchmarks_override: s.benchmarksOverride,
    market_sizing: s.market,
    investment_lines: s.investment,
    duration_months: s.durationMonths,
    debriefing: s.debriefing,
    updated_at: new Date().toISOString(),
  };
}

function rowToTeam(row: Record<string, unknown>): TeamAssignmentRow {
  const r = row as any;
  return {
    clientId: r.client_id,
    roleSlug: r.role_slug,
    memberName: r.member_name,
    bottleneck: r.bottleneck ?? '',
    weeklyAchievements: r.weekly_achievements ?? '',
    kpiValues: r.kpi_values ?? {},
  };
}

/* ─────────────── FINANZAS MENSUAL ─────────────── */

export const FinanzasRepo = {
  /**
   * Nunca lanza: vive dentro del `Promise.all` grande del bootstrap junto a
   * clientes/tareas/reuniones — si la tabla `finanzas_mensual` todavía no
   * existe en este entorno (migración 065 sin correr), un `throw` aquí tumba
   * TODA la hidratación y el dashboard muestra "0 clientes" sin que se haya
   * borrado nada (visto en vivo, 13-nov-2026). Mejor degradar: Finanzas
   * llega vacío, el resto de la app sigue viva.
   */
  async listByClientIds(clientIds: string[]): Promise<FinanzasMensual[]> {
    if (!usingRemote || !supabase || clientIds.length === 0) return [];
    const { data, error } = await supabase.from('finanzas_mensual').select('*').in('client_id', clientIds);
    if (error) {
      console.warn('[FinanzasRepo] no se pudo cargar finanzas_mensual — ¿falta correr la migración 065?', error);
      return [];
    }
    return (data ?? []).map(rowToFinanzas);
  },
  async create(f: FinanzasMensual): Promise<FinanzasMensual> {
    if (!usingRemote || !supabase) return f;
    const { data, error } = await supabase.from('finanzas_mensual').insert(finanzasToRow(f)).select().single();
    if (error) throw error;
    return rowToFinanzas(data);
  },
  async update(id: string, patch: Partial<FinanzasMensual>): Promise<void> {
    if (!usingRemote || !supabase) return;
    const { error } = await supabase.from('finanzas_mensual').update(finanzasToRow(patch as FinanzasMensual, true)).eq('id', id);
    if (error) throw error;
  },
};

function rowToFinanzas(row: Record<string, unknown>): FinanzasMensual {
  const r = row as any;
  return {
    id: r.id,
    clientId: r.client_id,
    periodo: r.periodo,
    gastosAds: r.gastos_ads ?? 0,
    gastosOtros: r.gastos_otros ?? 0,
    metaIngresos: r.meta_ingresos ?? null,
    notas: r.notas ?? undefined,
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

function finanzasToRow(f: Partial<FinanzasMensual>, partial = false): Record<string, unknown> {
  const row: Record<string, unknown> = {};
  if (!partial || f.id !== undefined) row.id = f.id;
  if (!partial || f.clientId !== undefined) row.client_id = f.clientId;
  if (!partial || f.periodo !== undefined) row.periodo = f.periodo;
  if (!partial || f.gastosAds !== undefined) row.gastos_ads = f.gastosAds ?? 0;
  if (!partial || f.gastosOtros !== undefined) row.gastos_otros = f.gastosOtros ?? 0;
  if (!partial || f.metaIngresos !== undefined) row.meta_ingresos = f.metaIngresos ?? null;
  if (!partial || f.notas !== undefined) row.notas = f.notas ?? null;
  return row;
}
