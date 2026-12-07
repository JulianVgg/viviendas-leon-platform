import { parseVisitTreatmentIds } from './visit-treatment-rules.js'
import { tratamientosPorVisita, type TratamientoVisita } from './visit-treatment-history.js'
import { createHash } from 'node:crypto'
import { Prisma } from '../../generated/prisma/client.js'
import { registrarMovimientoVisita, validarMovimientoVisita } from './visit-economics.js'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Router, raw, type Request, type Response } from 'express'
import { getPrismaClient } from '../../config/prisma.js'
import { capturaValida, fechaHoyGuatemala, fechaProgramacionValida, requiereReprogramar, sumarDiasCiviles } from './visit-schedule.rules.js'
import { requireAuth } from '../auth/auth.middleware.js'
import { getAuthenticatedUser } from '../auth/auth.service.js'
import { esDireccionGeneral } from '../auth/require-permission.middleware.js'
import { crearNotificacionesDeActividad, type AvisoActividad } from '../notifications/notifications.service.js'
import { descripcionAvisoVisita, type TipoAvisoVisita } from '../notifications/notifications.activity.js'
import { sincronizarAvisosSeguimiento } from '../notifications/followup-alerts.service.js'
import { resolverAvisosVisitaVencida } from '../notifications/overdue-visits.worker.js'
import { actualizarRecordatorios, cancelarRecordatorios, configGuardada, configParaPrisma, parseReglas, reglasTrasCambioFecha, type ReglaRecordatorio } from '../notifications/reminders.service.js'
import { buildEvaluationObservations } from '../agriculture/followup-format.js'
import { visitCycleProblem } from '../agriculture/cycles.relations.js'
import { normalizarTelefonoWhatsapp } from './whatsapp-reminder.rules.js'
import { marcarEstimacionesVisita, ORIGEN_ESTIMACION_VISITA } from './visit-production-source.js'

// Dirección y Coordinación supervisan y pueden reprogramar citas institucionales.
// Los demás técnicos conservan exclusivamente los registros propios.
const isCoordinator = (roles: string[]) => roles.some(role =>
  ['coordinadora del programa agroforestal', 'coordinador del programa agroforestal', 'coordinacion'].includes(
    role.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase(),
  ),
)
const isSupervisor = (roles: string[]) => esDireccionGeneral(roles) || isCoordinator(roles)

export const visitsRouter = Router()
visitsRouter.use(requireAuth)
visitsRouter.use(async (req, res, next) => {
  try {
    const user = await getAuthenticatedUser(req.session.userId!)
    // Supervisión consulta y reprograma; la captura y su evidencia pertenecen al técnico.
    if (user && isSupervisor(user.roles) && req.method === 'POST' &&
      (req.path === '/sync' || /^\/[^/]+\/evidencias\/[^/]+$/.test(req.path))) {
      res.status(403).json({ error: 'Solo el personal técnico puede registrar visitas.' })
      return
    }
    const allowed =
      esDireccionGeneral(user?.roles ?? []) ||
      // Coordinación: lectura de agenda y gestión de citas; no puede registrar
      // capturas técnicas ni cargar fotografías de otros usuarios.
      (Boolean(user) && isCoordinator(user!.roles) && (
        req.method === 'GET' ||
        (['PATCH', 'DELETE'].includes(req.method) && /^\/agenda\/\d+$/.test(req.path))
      )) ||
      (req.method === 'GET'
        ? ['SYN-VISITAS-WRITE', 'VISITAS_READ', 'VISITAS_WRITE'].some(p => user?.permisos.includes(p))
        : ['SYN-VISITAS-WRITE', 'VISITAS_WRITE'].some(p => user?.permisos.includes(p)))
    if (!allowed) { res.status(403).json({ error: 'No tienes permiso para gestionar visitas.' }); return }
    next()
  } catch (error) { next(error) }
})

function avisoVisita(visitaId: number, version: string, usuarioId: number,
  tipo: TipoAvisoVisita, familia: string, fecha: string): AvisoActividad {
  return {
    usuarioId, tipo, ...descripcionAvisoVisita(tipo, familia, fecha),
    referencia: '/visitas/agenda', permisoDestino: 'PANTALLA_VISITAS_AGENDA',
    claveEvento: `VIS:${visitaId}:${version}:${usuarioId}`,
  }
}

const evidenceRoot = resolve(process.env.VISIT_EVIDENCE_DIR || fileURLToPath(new URL('../../../storage/visits/', import.meta.url)))
const maxPhotoBytes = 2 * 1024 * 1024
const expressRawPhoto = raw({ type: 'image/jpeg', limit: maxPhotoBytes })
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const dateRe = /^\d{4}-\d{2}-\d{2}$/
const statusOptions = ['PENDIENTE','CUMPLIDO','NO_CUMPLIDO'] as const
const validDate = (v: string) => dateRe.test(v) && !Number.isNaN(Date.parse(`${v}T12:00:00Z`)) && new Date(`${v}T12:00:00Z`).toISOString().slice(0,10) === v
const clean = (v: unknown, max: number) => typeof v === 'string' ? v.trim().slice(0, max) : ''
const positive = (v: unknown) => v === '' || v === null || v === undefined || (typeof v === 'number' && Number.isFinite(v) && v >= 0)
function validate(input: unknown, operationId: unknown): { capturedAt?: string; recordatorios?: ReglaRecordatorio[] | null; familyId: number; date: string; status: 'PROGRAMADA' | 'REALIZADA'; timeSlot?: 'MANANA' | 'TARDE'; scheduledVisitId?: number; weather: string; checkIn: string; recommendation: string; observations: string; treatment: string; crops: Record<string, unknown>[]; commitments: Record<string, unknown>[]; reviews: { id: string; status: string }[] } | null {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return null
  const v = input as Record<string, unknown>
  const opId = typeof operationId === 'string' && uuid.test(operationId) ? operationId.toLowerCase() : ''
  const date = clean(v.date, 10)
  const capturedAt = typeof v.capturedAt === 'string' ? v.capturedAt : undefined
  if (capturedAt !== undefined && (v.status !== 'REALIZADA' || !capturaValida(date, capturedAt))) return null
  if (!Number.isSafeInteger(v.familyId) || Number(v.familyId) <= 0 || !dateRe.test(date) ||
      Number.isNaN(Date.parse(`${date}T12:00:00Z`)) ||
      new Date(`${date}T12:00:00Z`).toISOString().slice(0, 10) !== date ||
      (v.status !== 'PROGRAMADA' && v.status !== 'REALIZADA')) return null
  const recordatorios = parseReglas(v.recordatorios, date)
  if (recordatorios === undefined || (v.status === 'REALIZADA' && v.recordatorios !== undefined)) return null
  if (v.timeSlot !== undefined && !['MANANA', 'TARDE'].includes(String(v.timeSlot))) return null
  if (v.scheduledVisitId !== undefined && (v.status !== 'REALIZADA' || !Number.isSafeInteger(v.scheduledVisitId) || Number(v.scheduledVisitId) <= 0)) return null
  if (!Array.isArray(v.crops) || v.crops.length > 30 || !Array.isArray(v.commitments) || v.commitments.length > 30) return null
  const crops: Record<string, unknown>[] = []
  for (const item of v.crops) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const c = item as Record<string, unknown>
    if (!clean(c.name, 80) || !Array.isArray(c.findings) || c.findings.length > 20) return null
    if (c.cicloCultivoId !== undefined && (!Number.isSafeInteger(c.cicloCultivoId) || Number(c.cicloCultivoId) <= 0 || Number(c.cicloCultivoId) > 2147483647)) return null
    // Opcional: permitir reintentos de capturas anteriores sin este campo.
    if (c.observacionesCultivo !== undefined && (
      typeof c.observacionesCultivo !== 'string' || c.observacionesCultivo.length > 2000 ||
      /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(c.observacionesCultivo))) return null
    if (c.findings.some(f => !f || typeof f !== 'object' || !['plaga','enfermedad'].includes((f as Record<string,unknown>).type as string) || !clean((f as Record<string,unknown>).name,100) || !['','1','3','5','10','20'].includes(String((f as Record<string,unknown>).damage ?? '')))) return null
    const findingKeys = c.findings.map((f: Record<string, unknown>) => `${f.type}:${clean(f.name, 100).toLocaleLowerCase('es-GT')}`)
    if (new Set(findingKeys).size !== findingKeys.length) return null
    const aplicaciones = parseVisitTreatmentIds(c.aplicaciones)
    if (aplicaciones === null || (aplicaciones.length && !c.cicloCultivoId)) return null
    for (const name of ['plants','perPlantUnits','perPlantKg','units','kg','priceQ','priceUSD']) {
      if (!positive(c[name])) return null
    }
    if (c.plants !== null && c.plants !== undefined && c.plants !== '' && !Number.isSafeInteger(c.plants)) return null
    const movimiento = c.movimientoReal === undefined ? undefined :
      (typeof c.cicloCultivoId === 'number' && v.status === 'REALIZADA'
        ? validarMovimientoVisita(c.movimientoReal, c.cicloCultivoId) : null)
    if (movimiento === null) return null
    crops.push({
      ...(movimiento ? { movimientoReal: movimiento } : {}),
      ...(c.cicloCultivoId !== undefined ? { cicloCultivoId: c.cicloCultivoId } : {}),
      ...(c.observacionesCultivo !== undefined ? { observacionesCultivo: clean(c.observacionesCultivo, 2000) } : {}),
      name: clean(c.name,80), stage: clean(c.stage,60), quality: clean(c.quality,60),
      plants: c.plants ?? null, production: Boolean(c.production),
      ...(c.production === true ? { origenProduccion: ORIGEN_ESTIMACION_VISITA } : {}),
      perPlantUnits: c.perPlantUnits ?? null, perPlantKg: c.perPlantKg ?? null,
      units: c.units ?? null, kg: c.kg ?? null, priceQ: c.priceQ ?? null,
      priceUSD: c.priceUSD ?? null, priceBasis: c.priceBasis === 'kg' ? 'kg' : c.priceBasis === 'manojo' ? 'manojo' : 'unidad',
      findings: c.findings.map((finding: Record<string,unknown>) => ({
        type: finding.type, name: clean(finding.name,100), damage: clean(finding.damage,12),
      })),
      ...(c.aplicaciones !== undefined ? { aplicaciones } : {}),
    })
  }
  const commitments: Record<string, unknown>[] = []
  for (const [position, item] of v.commitments.entries()) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) return null
    const c = item as Record<string, unknown>
    // Operaciones VIS-03 ya almacenadas en IndexedDB no incluían UUID por compromiso.
    // Asignar uno reproducible para hacer el reintento seguro sin perder compromisos.
    const h = createHash('md5').update(`${opId}:${position}`).digest('hex')
    const legacyId = `${h.slice(0,8)}-${h.slice(8,12)}-4${h.slice(13,16)}-8${h.slice(17,20)}-${h.slice(20,32)}`
    const commitmentId = typeof c.id === 'string' ? c.id.toLowerCase() : legacyId
    if (!uuid.test(commitmentId) || !clean(c.text, 500) || !['Familia','ONG'].includes(String(c.category)) || (c.due && !validDate(String(c.due))) || (c.nextVisit !== undefined && typeof c.nextVisit !== 'boolean') || (c.nextVisit === true && Boolean(c.due))) return null
    commitments.push({ id: commitmentId, text: clean(c.text,500), category: c.category, due: c.nextVisit ? null : c.due || null,
      ...(c.nextVisit !== undefined ? { nextVisit: c.nextVisit === true } : {}) })
  }
  const inputReviews = v.reviews ?? []
  if (!Array.isArray(inputReviews) || inputReviews.length > 100 || (v.status === 'PROGRAMADA' && inputReviews.length > 0)) return null
  const reviews: { id: string; status: string }[] = []
  for (const r of inputReviews) {
    if (!r || typeof r !== 'object' || Array.isArray(r)) return null
    const item = r as Record<string, unknown>
    if (typeof item.id !== 'string' || !uuid.test(item.id) || !statusOptions.includes(item.status as (typeof statusOptions)[number])) return null
    reviews.push({ id: item.id.toLowerCase(), status: String(item.status) })
  }
  if (new Set([...commitments.map(c => c.id), ...reviews.map(r => r.id)]).size !== commitments.length + reviews.length) return null
  return {
    familyId: Number(v.familyId), date, status: v.status,
    ...(capturedAt ? { capturedAt } : {}),
    ...(v.recordatorios !== undefined ? { recordatorios } : {}),
    ...(v.timeSlot ? { timeSlot: v.timeSlot as 'MANANA' | 'TARDE' } : {}),
    ...(v.scheduledVisitId ? { scheduledVisitId: Number(v.scheduledVisitId) } : {}),
    weather: clean(v.weather, 80), checkIn: clean(v.checkIn, 4000),
    recommendation: clean(v.recommendation, 4000), observations: clean(v.observations, 4000),
    treatment: clean(v.treatment, 120), crops, commitments, reviews,
  }
}

function serialize(row: {
  id: number; fecha: Date; estado: string; usuarioResponsableId: number;
  reprogramaciones?: { id: number; fechaAnterior: Date; fechaNueva: Date; usuarioId: number; motivo: string | null; creadoEn: Date }[];
  usuarioResponsable: { nombre: string; apellido: string | null };
  familia: { id: number; nombreReferencia: string; comunidad: { nombre: string } };
}, captura: { operation_id: string; datos: unknown } | null, evidences: { id: number; name: string }[], treatments: TratamientoVisita[] = []) {
  return {
    id: row.id, operationId: captura?.operation_id ?? null,
    reprogramaciones: (row.reprogramaciones ?? []).map(h => ({ id: h.id, oldDate: h.fechaAnterior.toISOString().slice(0,10), newDate: h.fechaNueva.toISOString().slice(0,10), actorId: h.usuarioId, reason: h.motivo, at: h.creadoEn.toISOString() })),
    date: row.fecha.toISOString().slice(0,10), status: row.estado,
    responsibleUserId: row.usuarioResponsableId,
    responsibleName: [row.usuarioResponsable.nombre, row.usuarioResponsable.apellido].filter(Boolean).join(' '),
    familyId: row.familia.id, familyName: row.familia.nombreReferencia,
    community: row.familia.comunidad.nombre, capture: marcarEstimacionesVisita(captura?.datos ?? null), treatments,
    evidences: evidences.map(item => ({ ...item, url: `/api/v1/visitas/${row.id}/evidencias/${item.id}` })),
  }
}

visitsRouter.get('/', async (req: Request, res: Response) => {
  try {
    const userId = req.session.userId
    if (!userId) { res.status(401).json({ error: 'Sesión requerida.' }); return }
    const prisma = getPrismaClient()
    const user = await getAuthenticatedUser(userId)
    if (!user) { res.status(401).json({ error: 'Sesión no válida.' }); return }
    // VIS-05: Dirección general supervisa todas las visitas; cada técnico
    // mantiene exclusivamente sus registros. La comprobación se hace en la API.
    const canViewAll = isSupervisor(user.roles)
    const rows = await prisma.visita.findMany({
      where: canViewAll ? {} : { usuarioResponsableId: userId },
      include: { reprogramaciones: { orderBy: { creadoEn: 'asc' }, select: { id: true, fechaAnterior: true, fechaNueva: true, usuarioId: true, motivo: true, creadoEn: true } }, usuarioResponsable: { select: { nombre: true, apellido: true } }, familia: { select: { id: true, nombreReferencia: true, comunidad: { select: { nombre: true } } } } },
      orderBy: [{ fecha: 'desc' }, { id: 'desc' }], take: 300,
    })
    // Buscar capturas por las visitas autorizadas y no por el dueño de la
    // sesión: Dirección debe consultar también los formularios del técnico.
    const captures = rows.length ? await prisma.visitaCaptura.findMany({
      where: { visitaId: { in: rows.map(row => row.id) } },
      select: { visitaId: true, operationId: true, datos: true },
    }) : []
    const byVisit = new Map(captures.map(c => [c.visitaId, {
      operation_id: c.operationId, datos: c.datos,
    }]))
    const evidenceRows = rows.length ? await prisma.visitaEvidencia.findMany({
      where: { visitaId: { in: rows.map(row => row.id) } },
      include: { evidencia: { select: { id: true, nombreArchivo: true } } },
    }) : []
    const byEvidence = new Map<number, { id: number; name: string }[]>()
    for (const e of evidenceRows) byEvidence.set(e.visitaId, [...(byEvidence.get(e.visitaId) ?? []), { id: e.evidencia.id, name: e.evidencia.nombreArchivo }])
    // CIR-18: resolver nombres desde las relaciones normalizadas, incluso si el
    // insumo fue desactivado después de la visita. Nunca consultar visitas ajenas.
    const treatmentRows = rows.length ? await prisma.tratamientoAplicado.findMany({
      where: { evaluacionCultivo: { visitaId: { in: rows.map(row => row.id) } } },
      select: {
        insumoId: true, fechaAplicacion: true, cantidad: true, observaciones: true,
        evaluacionCultivo: { select: { visitaId: true, cicloCultivoId: true } },
        insumo: { select: { nombre: true, categoriaInsumo: { select: { nombre: true } } } },
        unidadMedida: { select: { abreviatura: true, nombre: true } },
      },
      orderBy: { id: 'asc' },
    }) : []
    const byTreatments = tratamientosPorVisita(treatmentRows)
    res.setHeader('Cache-Control','no-store')
    res.json({ data: rows.map(row => serialize(row, byVisit.get(row.id) ?? null, byEvidence.get(row.id) ?? [], byTreatments.get(row.id) ?? [])) })
  } catch (error) { console.error('Error consultando visitas:',error); res.status(503).json({ error: 'No se pudieron consultar las visitas.' }) }
})

// NTF-13: el teléfono nunca forma parte del listado general ni del caché offline.
// Solo se devuelve bajo demanda para una visita propia o visible por supervisión.
visitsRouter.get('/agenda/:visitId/recordatorio-whatsapp', async (req: Request, res: Response) => {
  res.setHeader('Cache-Control', 'no-store')
  const id = Number(req.params.visitId)
  if (!Number.isSafeInteger(id) || id <= 0) { res.status(400).json({ error: 'Identificador de visita inválido.' }); return }
  try {
    const userId = req.session.userId
    if (!userId) { res.status(401).json({ error: 'Sesión requerida.' }); return }
    const user = await getAuthenticatedUser(userId)
    if (!user) { res.status(401).json({ error: 'Sesión no válida.' }); return }
    const visita = await getPrismaClient().visita.findFirst({
      where: { id, estado: 'PROGRAMADA', ...(isSupervisor(user.roles) ? {} : { usuarioResponsableId: userId }) },
      select: {
        fecha: true,
        familia: { select: { integrantes: {
          where: { activo: true, whatsappAutorizado: true, whatsappAutorizadoEn: { not: null }, telefono: { not: null } },
          select: { id: true, nombreCompleto: true, telefono: true },
          orderBy: { id: 'asc' },
        } } },
      },
    })
    if (!visita) { res.status(404).json({ error: 'Visita no encontrada o no autorizada.' }); return }
    const fecha = visita.fecha.toISOString().slice(0, 10)
    if (fecha < fechaHoyGuatemala()) { res.status(409).json({ error: 'La visita está vencida. Reprográmala antes de enviar un recordatorio.' }); return }
    const destinatarios = visita.familia.integrantes.flatMap(persona => {
      const telefono = normalizarTelefonoWhatsapp(persona.telefono)
      return telefono ? [{ id: persona.id, nombre: persona.nombreCompleto, telefono }] : []
    })
    res.json({ data: { visitaId: id, fecha, destinatarios } })
  } catch (error) {
    console.error('Error consultando contactos autorizados para WhatsApp:', error)
    res.status(503).json({ error: 'No fue posible preparar el recordatorio.' })
  }
})

// Estado compacto por familia para planificar la cobertura de cada ciclo de 8 días.
// Incluye citas de otros técnicos sin revelar capturas ni notas privadas.
visitsRouter.get('/planificacion', async (_req: Request, res: Response) => {
  try {
    const db = getPrismaClient()
    const [completed, pending] = await Promise.all([
      db.visita.groupBy({ by: ['familiaId'], where: { estado: 'REALIZADA' }, _max: { fecha: true } }),
      db.visita.findMany({ where: { estado: 'PROGRAMADA' },
        select: { id: true, familiaId: true, fecha: true, usuarioResponsableId: true,
          usuarioResponsable: { select: { nombre: true, apellido: true } } },
        orderBy: [{ fecha: 'asc' }, { id: 'asc' }],
      }),
    ])
    const byFamily = new Map<number, { familyId: number; lastCompleted: string | null; scheduled: { id: number; date: string; responsibleName: string; responsibleUserId: number }[] }>()
    const get = (id: number) => {
      let row = byFamily.get(id)
      if (!row) { row = { familyId: id, lastCompleted: null, scheduled: [] }; byFamily.set(id, row) }
      return row
    }
    for (const item of completed) get(item.familiaId).lastCompleted = item._max.fecha?.toISOString().slice(0, 10) ?? null
    for (const item of pending) get(item.familiaId).scheduled.push({
      id: item.id, date: item.fecha.toISOString().slice(0, 10),
      responsibleUserId: item.usuarioResponsableId,
      responsibleName: [item.usuarioResponsable.nombre, item.usuarioResponsable.apellido].filter(Boolean).join(' '),
    })
    res.setHeader('Cache-Control', 'no-store')
    res.json({ data: [...byFamily.values()] })
  } catch (error) {
    console.error('Error consultando planificación:', error)
    res.status(503).json({ error: 'No se pudo consultar la planificación.' })
  }
})

visitsRouter.post(['/sync', '/agenda/asignar'], async (req: Request, res: Response) => {
  if (req.get('X-Requested-With') !== 'XMLHttpRequest') { res.status(403).json({ error: 'Solicitud no autorizada.' }); return }
  const actorId = req.session.userId
  if (!actorId) { res.status(401).json({ error: 'Sesión requerida.' }); return }
  const asignacion = req.path === '/agenda/asignar'
  let userId = actorId
  if (asignacion) {
    const actor = await getAuthenticatedUser(actorId)
    const responsableId = req.body?.responsableId
    if (!actor || !isSupervisor(actor.roles)) { res.status(403).json({ error: 'Solo Dirección o Coordinación pueden asignar visitas.' }); return }
    if (!Number.isSafeInteger(responsableId) || responsableId < 1) { res.status(400).json({ error: 'Responsable inválido.' }); return }
    const responsable = await getAuthenticatedUser(responsableId)
    if (!responsable || isSupervisor(responsable.roles) || !['VISITAS_WRITE','SYN-VISITAS-WRITE'].some(p => responsable.permisos.includes(p))) {
      res.status(422).json({ error: 'El responsable debe ser un técnico activo autorizado.' }); return
    }
    userId = responsable.id
  }
  const operationId: unknown = req.body?.operationId
  const payload = validate(req.body?.payload, operationId)
  if (typeof operationId !== 'string' || !uuid.test(operationId) || req.body?.kind !== 'visits.create.v1' || !payload) {
    res.status(400).json({ error: 'Datos de visita no válidos.' }); return
  }
  if (asignacion && (payload.status !== 'PROGRAMADA' || !payload.timeSlot || payload.scheduledVisitId || payload.crops.length || payload.commitments.length || payload.reviews.length || payload.weather || payload.checkIn || payload.recommendation || payload.observations || payload.treatment)) {
    res.status(400).json({ error: 'La asignación solo permite programar visitas sin capturas.' }); return
  }
  if (payload.crops.some(crop => crop.movimientoReal)) {
    const user = await getAuthenticatedUser(userId)
    if (!user?.permisos.includes('PRODUCCION_WRITE') && !esDireccionGeneral(user?.roles ?? [])) {
      res.status(403).json({ error: 'No tienes permiso para registrar cosechas o ventas reales.' }); return
    }
  }
  const normalizedId = operationId.toLowerCase()
  // VIS-03 legacy: conservar el mismo hash que guardó el backend anterior.
  // Permite reintentar fotografías de visitas creadas antes de VIS-04.
  const legacy = req.body?.payload?.reviews === undefined &&
    Array.isArray(req.body?.payload?.commitments) &&
    req.body.payload.commitments.every((c: unknown) => c && typeof c === 'object' && !('id' in c))
  const hashInput = legacy
    ? { familyId: payload.familyId, date: payload.date, status: payload.status, weather: payload.weather,
        checkIn: payload.checkIn, recommendation: payload.recommendation,
        observations: payload.observations, treatment: payload.treatment, crops: payload.crops,
        commitments: payload.commitments.map(c => ({ text: c.text, category: c.category, due: c.due })) }
    : payload
  const hash = createHash('sha256').update(JSON.stringify(hashInput)).digest('hex')
  const prisma = getPrismaClient()
  try {
    // Compatibilidad idempotente: una cita ya realizada conserva la operación
    // original dentro de datos.programacion, aunque ahora la captura tenga
    // el UUID de la realización. Un reintento de la agenda no crea otra visita.
    const priorSchedule = await prisma.$queryRaw<Array<{ visita_id: number; usuario_id: number; original_hash: string }>>`
      SELECT "visita_id", "usuario_id", "datos"->'programacion'->>'payloadHash' AS "original_hash"
      FROM "visita_captura"
      WHERE "datos"->'programacion'->>'operationId' = ${normalizedId}
      LIMIT 1
    `
    if (priorSchedule.length) {
      if (priorSchedule[0].usuario_id !== userId || priorSchedule[0].original_hash !== hash) {
        res.status(409).json({ error: 'La operación programada ya fue utilizada con otros datos.' }); return
      }
      res.status(200).json({ operationId: normalizedId, accepted: true, duplicate: true, visitId: priorSchedule[0].visita_id })
      return
    }
    const persist = async () => {
      const existing = await prisma.$queryRaw<Array<{ visita_id: number; usuario_id: number; payload_hash: string }>>`
        SELECT "visita_id", "usuario_id", "payload_hash" FROM "visita_captura" WHERE "operation_id" = CAST(${normalizedId} AS UUID)
      `
      if (existing.length) {
        if (existing[0].payload_hash !== hash || existing[0].usuario_id !== userId) {
          return { conflict: true, visitId: null, duplicate: true }
        }
        return { conflict: false, visitId: existing[0].visita_id, duplicate: true }
      }
      // Rechazar programación retroactiva incluso si la solicitud vino de IndexedDB.
      // La comprobación posterior al UUID deja confirmar reintentos ya sincronizados.
      if (payload.status === 'PROGRAMADA' && !fechaProgramacionValida(payload.date)) {
        throw new Error('SCHEDULE_PAST_DATE')
      }
      const familia = await prisma.familia.findUnique({
        where: { id: payload.familyId }, select: { id: true, nombreReferencia: true, estado: true },
      })
      if (!familia || (asignacion && !['ACTIVO','ACTIVA'].includes(familia.estado.toUpperCase()))) return null
      const climate = payload.weather ? await prisma.condicionClimatica.findFirst({ where: { nombre: { equals: payload.weather, mode: 'insensitive' }, activo: true }, select: { id:true } }) : null
      const created = await prisma.$transaction(async tx => {
        let visitaId: number
        let storedCapture: Record<string, unknown> = payload
        if (payload.scheduledVisitId) {
          // Bloquea la misma fila que utiliza el endpoint de reprogramación.
          await tx.$queryRaw`SELECT "id" FROM "visita" WHERE "id" = ${payload.scheduledVisitId} FOR UPDATE`
          // Transición atómica PROGRAMADA -> REALIZADA, sin crear otra fila Visita.
          // Solo puede completar una cita el técnico responsable de la misma familia.
          const planned = await tx.visita.findFirst({
            where: { id: payload.scheduledVisitId, familiaId: payload.familyId,
              usuarioResponsableId: userId, estado: 'PROGRAMADA' },
            select: { id: true, fecha: true },
          })
          if (!planned) throw new Error('SCHEDULE_CONFLICT')
          if (payload.capturedAt && requiereReprogramar(planned.fecha.toISOString().slice(0,10), payload.date)) throw new Error('SCHEDULE_DATE_CONFLICT')
          const previous = await tx.visitaCaptura.findUnique({
            where: { visitaId: planned.id },
            select: { operationId: true, payloadHash: true, usuarioId: true, datos: true },
          })
          if (previous && previous.usuarioId !== userId) throw new Error('SCHEDULE_CONFLICT')
          const changed = await tx.visita.updateMany({
            where: { id: planned.id, familiaId: payload.familyId,
              usuarioResponsableId: userId, estado: 'PROGRAMADA' },
            data: { estado: 'REALIZADA', fecha: new Date(`${payload.date}T12:00:00Z`),
              condicionClimaticaId: climate?.id ?? null, observaciones: payload.observations || null },
          })
          if (changed.count !== 1) throw new Error('SCHEDULE_CONFLICT')
          visitaId = planned.id
          await resolverAvisosVisitaVencida(tx, visitaId)
          await cancelarRecordatorios(tx, 'VISITA', visitaId)
          const plannedData = previous?.datos && typeof previous.datos === 'object' && !Array.isArray(previous.datos)
            ? previous.datos as Record<string, unknown> : {}
          storedCapture = { ...payload, programacion: {
            date: planned.fecha.toISOString().slice(0, 10),
            timeSlot: plannedData.timeSlot ?? null,
            operationId: previous?.operationId ?? null,
            payloadHash: previous?.payloadHash ?? null,
          } }
        } else {
          // No crear un segundo registro cuando existe una cita anterior sin atender.
          // La verificación nueva respeta operaciones offline previas al cambio de política.
          if (payload.status === 'REALIZADA' && payload.capturedAt) {
            const agendada = await tx.visita.findFirst({
              where: { familiaId: payload.familyId, usuarioResponsableId: userId, estado: 'PROGRAMADA',
                // Capturas offline antiguas conservan su fecha, sin bloquear por una cita futura posterior.
                ...(payload.date === fechaHoyGuatemala() ? {} : { fecha: { lt: new Date(`${payload.date}T12:00:00Z`) } }) },
              select: { id: true },
            })
            if (agendada) throw new Error('SCHEDULE_OVERDUE')
          }
          if (payload.status === 'PROGRAMADA') {
            // Bloqueo por familia: evita dos reservas concurrentes del mismo ciclo.
            await tx.$queryRaw`SELECT "id" FROM "familia" WHERE "id" = ${payload.familyId} FOR UPDATE`
            const assigned = await tx.visita.findFirst({
              where: { familiaId: payload.familyId, estado: 'PROGRAMADA', OR: [
                // Una visita vencida debe resolverse antes de crear una nueva.
                { fecha: { lt: new Date(`${fechaHoyGuatemala()}T12:00:00Z`) } },
                // Solo una cita en cada ventana semanal (separación mínima de 7 días). Las citas futuras de ciclos
                // posteriores sí pueden programarse con anticipación.
                { fecha: {
                  gte: new Date(`${sumarDiasCiviles(payload.date, -6)}T12:00:00Z`),
                  lte: new Date(`${sumarDiasCiviles(payload.date, 6)}T12:00:00Z`),
                } },
              ] }, select: { id: true },
            })
            if (assigned) throw new Error('SCHEDULE_ALREADY_ASSIGNED')
          }
          const visita = await tx.visita.create({ data: {
            familiaId: payload.familyId, usuarioResponsableId: userId, fecha: new Date(`${payload.date}T12:00:00Z`),
            condicionClimaticaId: climate?.id ?? null, tipo: 'TECNICA', estado: payload.status,
            observaciones: payload.observations || null,
            recordatoriosConfig: configParaPrisma(payload.recordatorios ?? null),
          } })
          visitaId = visita.id
        }
        if (payload.commitments.length) {
          await tx.seguimientoVisita.createMany({ data: payload.commitments.map(c => ({
            id: String(c.id), visitaOrigenId: visitaId, texto: String(c.text),
            responsable: String(c.category), fechaLimite: c.due ? new Date(`${c.due}T12:00:00Z`) : null,
            revisionProximaVisita: c.nextVisit === true,
          })) })
        }
        // La revisión solo puede resolver compromisos propios de la misma familia.
        for (const review of payload.reviews) {
          const updated = await tx.seguimientoVisita.updateMany({
            where: { id: review.id, visitaOrigen: { familiaId: payload.familyId, fecha: { lte: new Date(`${payload.date}T12:00:00Z`) } } },
            data: { estado: review.status },
          })
          if (updated.count !== 1) throw new Error('El compromiso anterior no está sincronizado o no corresponde a esta familia.')
        }
        // NTF-07: nuevas tareas y revisiones offline se programan de forma atómica.
        await sincronizarAvisosSeguimiento(tx, [
          ...payload.commitments.map(c => String(c.id)), ...payload.reviews.map(r => r.id),
        ])
        // AGR-04: los registros nuevos con ID de ciclo se normalizan de forma atómica.
        // Las capturas históricas por nombre continúan válidas y conservadas en JSONB.
        if (payload.status === 'REALIZADA') {
          const seen = new Set<number>()
          for (const crop of payload.crops) {
            if (crop.cicloCultivoId === undefined) continue
            const cycleId = Number(crop.cicloCultivoId)
            if (seen.has(cycleId)) throw new Error('DUPLICATE_VISIT_CYCLE')
            seen.add(cycleId)
            const cycle = await tx.cicloCultivo.findUnique({
              where: { id: cycleId },
              select: {
                estado: true, fechaSiembra: true, fechaTrasplante: true, fechaFin: true,
                huerto: { select: { familiaId: true, estado: true } },
                cultivo: { select: { nombre: true, activo: true } },
              },
            })
            const problem = visitCycleProblem(cycle, {
              familiaId: payload.familyId, fechaVisita: payload.date, nombreCultivo: String(crop.name),
            })
            if (problem) throw new Error('INVALID_VISIT_CYCLE')
            const stage = typeof crop.stage === 'string' && crop.stage ? await tx.etapaCultivo.findFirst({
              where: { nombre: { equals: crop.stage, mode: 'insensitive' } }, select: { id: true },
            }) : null
            const quality = typeof crop.quality === 'string' && crop.quality ? await tx.calidad.findFirst({
              where: { nombre: { equals: crop.quality, mode: 'insensitive' } }, select: { id: true },
            }) : null
            const evaluacion = await tx.evaluacionCultivo.create({ data: {
              visitaId, cicloCultivoId: cycleId, etapaCultivoId: stage?.id ?? null,
              calidadId: quality?.id ?? null,
              observaciones: buildEvaluationObservations(crop.plants, crop.observacionesCultivo),
            } })
            // CIR-17: almacenar las aplicaciones en el modelo existente, no solo en JSON.
            const aplicaciones = Array.isArray(crop.aplicaciones) ? crop.aplicaciones as number[] : []
            if (aplicaciones.length) {
              const activos = await tx.insumo.findMany({
                where: { id: { in: aplicaciones }, activo: true, categoriaInsumo: { activo: true } }, select: { id: true },
              })
              if (activos.length !== aplicaciones.length) throw new Error('INVALID_VISIT_CATALOG')
              await tx.tratamientoAplicado.createMany({ data: aplicaciones.map(insumoId => ({
                evaluacionCultivoId: evaluacion.id, insumoId, fechaAplicacion: new Date(`${payload.date}T12:00:00Z`),
              })) })
            }
            // Plagas y enfermedades también quedan relacionadas a la evaluación del cultivo.
            for (const finding of crop.findings as Array<{ type: string; name: string; damage: string }>) {
              const porcentajeDanio = finding.damage ? Number(finding.damage) : null
              if (finding.type === 'plaga') {
                const plaga = await tx.plaga.findFirst({ where: { nombre: { equals: finding.name, mode: 'insensitive' }, activo: true }, select: { id: true } })
                if (!plaga) throw new Error('INVALID_VISIT_CATALOG')
                await tx.evaluacionPlaga.create({ data: { evaluacionCultivoId: evaluacion.id, plagaId: plaga.id, porcentajeDanio } })
              } else {
                const enfermedad = await tx.enfermedad.findFirst({ where: { nombre: { equals: finding.name, mode: 'insensitive' }, activo: true }, select: { id: true } })
                if (!enfermedad) throw new Error('INVALID_VISIT_CATALOG')
                await tx.evaluacionEnfermedad.create({ data: { evaluacionCultivoId: evaluacion.id, enfermedadId: enfermedad.id, porcentajeDanio } })
              }
            }
            if (crop.movimientoReal) await registrarMovimientoVisita(tx, {
              movimiento: crop.movimientoReal as NonNullable<ReturnType<typeof validarMovimientoVisita>>,
              cicloCultivoId: cycleId, familiaId: payload.familyId, visitaId, fechaVisita: payload.date, usuarioId: userId,
            })
          }
        }
        if (payload.scheduledVisitId) {
          // Conservar el ID de la visita y actualizar su captura; fotografía y
          // reintentos de realización se vinculan al nuevo operationId.
          await tx.$executeRaw`
            INSERT INTO "visita_captura" ("visita_id", "usuario_id", "operation_id", "payload_hash", "datos")
            VALUES (${visitaId}, ${userId}, CAST(${normalizedId} AS UUID), ${hash}, CAST(${JSON.stringify(storedCapture)} AS JSONB))
            ON CONFLICT ("visita_id") DO UPDATE SET
              "operation_id" = EXCLUDED."operation_id", "payload_hash" = EXCLUDED."payload_hash",
              "datos" = EXCLUDED."datos"
          `
        } else {
          await tx.$executeRaw`
            INSERT INTO "visita_captura" ("visita_id", "usuario_id", "operation_id", "payload_hash", "datos")
            VALUES (${visitaId}, ${userId}, CAST(${normalizedId} AS UUID), ${hash}, CAST(${JSON.stringify(payload)} AS JSONB))
          `
        }
        // Solo la programación nueva produce este aviso. Reintentar el mismo
        // operationId se resuelve antes de la transacción y no lo vuelve a crear.
        if (payload.status === 'PROGRAMADA' && !payload.scheduledVisitId) {
          await actualizarRecordatorios(tx, 'VISITA', visitaId, payload.date, [userId], payload.recordatorios ?? null)
          await crearNotificacionesDeActividad([
            avisoVisita(visitaId, 'CREACION', userId, 'VISITA_PROGRAMADA', familia.nombreReferencia, payload.date),
          ], tx)
          // Solo una siguiente cita por cada programación explícita. Misma transacción
          // e idempotencia del operationId: los reintentos offline no crean duplicados.
          const proximaFecha = sumarDiasCiviles(payload.date, 7)
          const conflicto = await tx.visita.findFirst({
            where: { familiaId: payload.familyId, estado: 'PROGRAMADA', id: { not: visitaId },
              fecha: { gte: new Date(`${sumarDiasCiviles(proximaFecha, -6)}T12:00:00Z`),
                lte: new Date(`${sumarDiasCiviles(proximaFecha, 6)}T12:00:00Z`) } },
            select: { id: true },
          })
          if (!conflicto) {
            const siguiente = await tx.visita.create({ data: {
              familiaId: payload.familyId, usuarioResponsableId: userId,
              fecha: new Date(`${proximaFecha}T12:00:00Z`),
              tipo: 'TECNICA', estado: 'PROGRAMADA',
              recordatoriosConfig: configParaPrisma(payload.recordatorios ?? null),
            } })
            await actualizarRecordatorios(tx, 'VISITA', siguiente.id, proximaFecha, [userId], payload.recordatorios ?? null)
            await crearNotificacionesDeActividad([
              avisoVisita(siguiente.id, 'CREACION', userId, 'VISITA_PROGRAMADA', familia.nombreReferencia, proximaFecha),
            ], tx)
          }
        }
        return visitaId
      }, { isolationLevel: Prisma.TransactionIsolationLevel.Serializable })
      return { conflict: false, visitId: created, duplicate: false }
    }
    let result
    try { result = await persist() }
    catch (err: unknown) {
      if (err && typeof err === 'object' && ('code' in err && (err.code === 'P2002' || err.code === 'P2010'))) result = await persist()
      else throw err
    }
    if (result === null) { res.status(422).json({ error: 'La familia no existe.' }); return }
    if (!result || result.conflict) { res.status(409).json({ error: 'Identificador utilizado por otra operación.' }); return }
    res.status(result.duplicate ? 200 : 201).json({ operationId: normalizedId, accepted: true, duplicate: result.duplicate, visitId: result.visitId, ...(asignacion ? {id:result.visitId} : {}) })
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('INVALID_VISIT_ECONOMICS:')) {
      res.status(409).json({ error: error.message.slice('INVALID_VISIT_ECONOMICS:'.length) }); return
    }
    if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2034') {
      res.status(409).json({ error: 'Otra operación cambió el saldo de la cosecha. Reintenta la sincronización.' }); return
    }
    if (error instanceof Error && error.message === 'INVALID_VISIT_CATALOG') {
      res.status(409).json({ error: 'Algún abono, plaga o enfermedad ya no está disponible. Actualiza el catálogo y reintenta.' }); return
    }
    if (error instanceof Error && error.message === 'INVALID_VISIT_CYCLE') { res.status(409).json({ error: 'La siembra seleccionada no está disponible para esta familia, cultivo o fecha. Actualiza la agenda agrícola.' }); return }
    if (error instanceof Error && error.message === 'DUPLICATE_VISIT_CYCLE') { res.status(409).json({ error: 'Una misma siembra no puede evaluarse dos veces en una visita.' }); return }
    if (error instanceof Error && error.message === 'SCHEDULE_PAST_DATE') { res.status(422).json({ error: 'No puedes agendar visitas en fechas anteriores a hoy.' }); return }
    if (error instanceof Error && error.message === 'SCHEDULE_ALREADY_ASSIGNED') { res.status(409).json({ error: 'Ya existe una visita para este período o una visita vencida. Revisa la agenda.' }); return }
    if (error instanceof Error && error.message === 'SCHEDULE_OVERDUE') { res.status(409).json({ error: 'Esta familia ya tiene una cita programada. Reprográmala antes de registrar.' }); return }
    if (error instanceof Error && error.message === 'SCHEDULE_DATE_CONFLICT') { res.status(409).json({ error: 'Reprograma primero esta visita para la fecha del registro.' }); return }
    if (error instanceof Error && error.message === 'SCHEDULE_CONFLICT') {
      res.status(409).json({ error: 'La cita programada ya fue realizada, cambió de familia o corresponde a otro responsable. Actualiza la agenda antes de registrar.' })
      return
    }
    console.error('Error sincronizando visita:', error)
    res.status(503).json({ error: 'No se pudo guardar la visita.' })
  }
})


// Cambiar fecha de una visita programada sin alterar el contenido original de la operación
// de sincronización ni su hash idempotente.
visitsRouter.patch('/agenda/:visitId', async (req: Request, res: Response) => {
  if (req.get('X-Requested-With') !== 'XMLHttpRequest') { res.status(403).json({ error: 'Solicitud no autorizada.' }); return }
  const visitId = Number(req.params.visitId)
  const date = req.body?.date
  if (!Number.isSafeInteger(visitId) || visitId <= 0 || typeof date !== 'string' || !validDate(date)) {
    res.status(400).json({ error: 'Fecha o visita inválida.' }); return
  }
  if (date < fechaHoyGuatemala()) { res.status(422).json({ error: 'Reprograma para hoy o una fecha posterior.' }); return }
  const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 500) : ''
  try {
    const user = await getAuthenticatedUser(req.session.userId!)
    if (!user) { res.status(401).json({ error: 'Sesión inválida.' }); return }
    const actualizado = await getPrismaClient().$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "visita" WHERE "id" = ${visitId} FOR UPDATE`
      const visita = await tx.visita.findFirst({
        where: {
          id: visitId,
          ...(!isSupervisor(user.roles) ? { usuarioResponsableId: req.session.userId! } : {}),
          estado: 'PROGRAMADA',
        },
        select: { id: true, familiaId: true, fecha: true, usuarioResponsableId: true, recordatoriosConfig: true,
          familia: { select: { nombreReferencia: true } } },
      })
      if (!visita) return false
      if (visita.fecha.toISOString().slice(0, 10) === date) return true
      await tx.$queryRaw`SELECT "id" FROM "familia" WHERE "id" = ${visita.familiaId} FOR UPDATE`
      // Una cita creada manualmente puede tener una siguiente cita automatica.
      // Reprogramar la primera desplaza su siguiente sin tocar citas manuales.
      const fechaOriginal = visita.fecha.toISOString().slice(0, 10)
      const tieneCaptura = await tx.visitaCaptura.findUnique({
        where: { visitaId: visita.id }, select: { visitaId: true },
      })
      const posibleSiguiente = tieneCaptura ? await tx.visita.findFirst({
        where: { familiaId: visita.familiaId, estado: 'PROGRAMADA', id: { not: visita.id },
          usuarioResponsableId: visita.usuarioResponsableId,
          fecha: new Date(`${sumarDiasCiviles(fechaOriginal, 7)}T12:00:00Z`) },
        select: { id: true, fecha: true, recordatoriosConfig: true },
      }) : null
      const capturaSiguiente = posibleSiguiente ? await tx.visitaCaptura.findUnique({
        where: { visitaId: posibleSiguiente.id }, select: { visitaId: true },
      }) : null
      const siguienteAutomatica = posibleSiguiente && !capturaSiguiente ? posibleSiguiente : null
      const omitidos = siguienteAutomatica ? [visita.id, siguienteAutomatica.id] : [visita.id]
      const choquePrincipal = await tx.visita.findFirst({
        where: { familiaId: visita.familiaId, estado: 'PROGRAMADA', id: { notIn: omitidos },
          fecha: { gte: new Date(`${sumarDiasCiviles(date, -6)}T12:00:00Z`),
            lte: new Date(`${sumarDiasCiviles(date, 6)}T12:00:00Z`) } },
        select: { id: true },
      })
      if (choquePrincipal) throw new Error('SCHEDULE_CYCLE_CONFLICT')
      if (siguienteAutomatica) {
        const nuevaSiguiente = sumarDiasCiviles(date, 7)
        const choqueSiguiente = await tx.visita.findFirst({
          where: { familiaId: visita.familiaId, estado: 'PROGRAMADA', id: { notIn: omitidos },
            fecha: { gte: new Date(`${sumarDiasCiviles(nuevaSiguiente, -6)}T12:00:00Z`),
              lte: new Date(`${sumarDiasCiviles(nuevaSiguiente, 6)}T12:00:00Z`) } },
          select: { id: true },
        })
        if (choqueSiguiente) throw new Error('SCHEDULE_CYCLE_CONFLICT')
        await tx.visitaReprogramacion.create({ data: {
          visitaId: siguienteAutomatica.id, fechaAnterior: siguienteAutomatica.fecha,
          fechaNueva: new Date(`${nuevaSiguiente}T12:00:00Z`), usuarioId: req.session.userId!,
          motivo: 'Ajuste automatico de la siguiente visita',
        } })
        const configSiguiente = reglasTrasCambioFecha(
          configGuardada(siguienteAutomatica.recordatoriosConfig, sumarDiasCiviles(fechaOriginal, 7)),
          nuevaSiguiente,
        )
        const cambiadoSiguiente = await tx.visita.update({ where: { id: siguienteAutomatica.id },
          data: { fecha: new Date(`${nuevaSiguiente}T12:00:00Z`), versionNotificacion: { increment: 1 },
            recordatoriosConfig: configParaPrisma(configSiguiente) },
          select: { versionNotificacion: true },
        })
        await resolverAvisosVisitaVencida(tx, siguienteAutomatica.id)
        await actualizarRecordatorios(tx, 'VISITA', siguienteAutomatica.id, nuevaSiguiente,
          [visita.usuarioResponsableId], configSiguiente)
        await crearNotificacionesDeActividad([avisoVisita(siguienteAutomatica.id,
          `V${cambiadoSiguiente.versionNotificacion}`, visita.usuarioResponsableId,
          'VISITA_REPROGRAMADA', visita.familia.nombreReferencia, nuevaSiguiente)], tx)
      }
      await tx.visitaReprogramacion.create({ data: { visitaId: visita.id, fechaAnterior: visita.fecha, fechaNueva: new Date(`${date}T12:00:00Z`), usuarioId: req.session.userId!, motivo: reason || null } })
      const config = reglasTrasCambioFecha(configGuardada(visita.recordatoriosConfig, visita.fecha.toISOString().slice(0, 10)), date)
      const cambiado = await tx.visita.update({ where: { id: visita.id },
        data: { fecha: new Date(`${date}T12:00:00Z`), versionNotificacion: { increment: 1 },
          recordatoriosConfig: configParaPrisma(config) },
        select: { versionNotificacion: true },
      })
      await resolverAvisosVisitaVencida(tx, visita.id)
      await actualizarRecordatorios(tx, 'VISITA', visita.id, date, [visita.usuarioResponsableId], config)
      await crearNotificacionesDeActividad([avisoVisita(visita.id,
        `V${cambiado.versionNotificacion}`, visita.usuarioResponsableId, 'VISITA_REPROGRAMADA',
        visita.familia.nombreReferencia, date)], tx)
      return true
    })
    if (!actualizado) { res.status(404).json({ error: 'Visita programada no encontrada o ya realizada.' }); return }
    res.json({ accepted: true })
  } catch (error) {
    if (error instanceof Error && error.message === 'SCHEDULE_CYCLE_CONFLICT') { res.status(409).json({ error: 'Ya existe una visita para este período semanal.' }); return }
    console.error('Error reprogramando visita:', error); res.status(503).json({ error: 'No se pudo reprogramar la visita.' })
  }
})

// Eliminar una cita PROGRAMADA. Una visita REALIZADA no puede borrarse
// desde la agenda: sus datos técnicos y evidencias deben preservarse.
visitsRouter.delete('/agenda/:visitId', async (req: Request, res: Response) => {
  if (req.get('X-Requested-With') !== 'XMLHttpRequest') { res.status(403).json({ error: 'Solicitud no autorizada.' }); return }
  const visitId = Number(req.params.visitId)
  if (!Number.isSafeInteger(visitId) || visitId <= 0) { res.status(400).json({ error: 'Visita inválida.' }); return }
  try {
    const user = await getAuthenticatedUser(req.session.userId!)
    if (!user) { res.status(401).json({ error: 'Sesión inválida.' }); return }
    const eliminado = await getPrismaClient().$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "visita" WHERE "id" = ${visitId} FOR UPDATE`
      const where = {
        id: visitId,
        ...(!isSupervisor(user.roles) ? { usuarioResponsableId: req.session.userId! } : {}),
        estado: 'PROGRAMADA',
        compromisosVisita: { none: {} }, reprogramaciones: { none: {} }, evaluaciones: { none: {} },
        evidencias: { none: {} }, alertas: { none: {} },
      }
      const visita = await tx.visita.findFirst({ where,
        select: { fecha: true, usuarioResponsableId: true,
          familia: { select: { nombreReferencia: true } } },
      })
      if (!visita) return false
      const borrado = await tx.visita.deleteMany({ where })
      if (borrado.count !== 1) return false
      await resolverAvisosVisitaVencida(tx, visitId)
      await cancelarRecordatorios(tx, 'VISITA', visitId)
      await crearNotificacionesDeActividad([avisoVisita(visitId, 'CANCELACION',
        visita.usuarioResponsableId, 'VISITA_CANCELADA', visita.familia.nombreReferencia,
        visita.fecha.toISOString().slice(0, 10))], tx)
      return true
    })
    if (!eliminado) {
      res.status(404).json({ error: 'La visita programada no existe, ya fue realizada o no puedes eliminarla.' }); return
    }
    res.setHeader('Cache-Control', 'no-store')
    res.json({ accepted: true })
  } catch (error) {
    console.error('Error eliminando visita programada:', error)
    res.status(503).json({ error: 'No se pudo eliminar la visita programada.' })
  }
})

// VIS-04: Consultar compromisos, incluyendo su visita de origen.
visitsRouter.get('/seguimientos', async (req: Request, res: Response) => {
  try {
    const rows = await getPrismaClient().seguimientoVisita.findMany({
      // Los compromisos pertenecen a la familia, no exclusivamente al técnico que los creó.
      // Cualquier usuario con VISITAS_READ puede consultarlos (instancia de una ONG).
      where: {},
      include: { reprogramaciones: { orderBy: { creadoEn: 'asc' } }, visitaOrigen: { include: { familia: { include: { comunidad: { select: { nombre: true } } } } } } },
      orderBy: [{ fechaLimite: 'asc' }, { creadoEn: 'desc' }], take: 500,
    })
    res.setHeader('Cache-Control', 'no-store')
    res.json({ data: rows.map(r => ({
      id: r.id, sourceVisitId: r.visitaOrigenId,
      responsibleUserId: r.visitaOrigen.usuarioResponsableId,
      familyId: r.visitaOrigen.familiaId,
      familyName: r.visitaOrigen.familia.nombreReferencia,
      community: r.visitaOrigen.familia.comunidad.nombre,
      date: r.visitaOrigen.fecha.toISOString().slice(0,10),
      text: r.texto, category: r.responsable,
      due: r.fechaLimite?.toISOString().slice(0,10) ?? null, nextVisit: r.revisionProximaVisita,
      status: r.estado, observation: r.observacionCierre,
      reprogramaciones: r.reprogramaciones.map(h => ({ id: h.id, oldDate: h.fechaAnterior?.toISOString().slice(0, 10) ?? null, newDate: h.fechaNueva.toISOString().slice(0, 10), actorId: h.usuarioId, reason: h.motivo, at: h.creadoEn.toISOString() })),
    })) })
  } catch (error) { console.error('Error consultando seguimientos:', error); res.status(503).json({ error: 'No se pudieron consultar los compromisos.' }) }
})

// Cambiar únicamente el estado, sin reescribir el texto ni la fecha de otro flujo.
visitsRouter.patch('/seguimientos/:id/estado', async (req,res) => {
  if (req.get('X-Requested-With') !== 'XMLHttpRequest') { res.status(403).json({error:'Solicitud no autorizada.'}); return }
  const actor=await getAuthenticatedUser(req.session.userId!)
  const id=String(req.params.id ?? '').toLowerCase(), estado=req.body?.estado
  if (!actor || (!esDireccionGeneral(actor.roles) && !['VISITAS_WRITE','SYN-VISITAS-WRITE'].some(p=>actor.permisos.includes(p)))) {res.status(403).json({error:'No autorizado.'});return}
  if (!uuid.test(id) || !['CUMPLIDO','NO_CUMPLIDO'].includes(estado)) {res.status(400).json({error:'Compromiso o estado inválido.'});return}
  try {
    const ok=await getPrismaClient().$transaction(async tx=>{
      const cambio=await tx.seguimientoVisita.updateMany({where:{id,estado:'PENDIENTE',visitaOrigen:{usuarioResponsableId:actor.id}},data:{estado}})
      if(cambio.count!==1)return false
      await sincronizarAvisosSeguimiento(tx,[id]);return true
    })
    if(!ok){res.status(409).json({error:'El compromiso ya cambió o no te corresponde.'});return}
    res.json({accepted:true,id})
  } catch {res.status(503).json({error:'No se pudo actualizar el compromiso.'})}
})

// Actualizaciones manuales desde agenda: requieren red, se limitan a visitas propias.
visitsRouter.patch('/seguimientos/:id', async (req: Request, res: Response) => {
  if (req.get('X-Requested-With') !== 'XMLHttpRequest') { res.status(403).json({ error: 'Solicitud no autorizada.' }); return }
  const id = String(req.params.id ?? '').toLowerCase()
  if (!uuid.test(id)) { res.status(400).json({ error: 'Compromiso inválido.' }); return }
  const { status, due, text, observation, reprogramar, reason } = req.body ?? {}
  if (!statusOptions.includes(status) || (due !== null && due !== undefined && (typeof due !== 'string' || !validDate(due))) ||
    (typeof text !== 'string' || !text.trim() || text.trim().length > 500) ||
    (observation !== undefined && (typeof observation !== 'string' || observation.length > 2000))) {
    res.status(400).json({ error: 'Verifica el estado, la fecha y el texto.' }); return
  }
  if (reprogramar && (!due || due < fechaHoyGuatemala())) { res.status(422).json({ error: 'La nueva fecha del compromiso debe ser hoy o posterior.' }); return }
  try {
    const prisma = getPrismaClient()
    // La lectura de compromisos es compartida, pero su edición corresponde
    // exclusivamente al técnico dueño de la visita de origen.
    const updated = await prisma.$transaction(async tx => {
      await tx.$queryRaw`SELECT "id" FROM "visita_seguimiento" WHERE "id" = CAST(${id} AS UUID) FOR UPDATE`
      const original = await tx.seguimientoVisita.findFirst({
        where: { id, visitaOrigen: { usuarioResponsableId: req.session.userId! } },
        select: { fechaLimite: true, estado: true },
      })
      if (!original) return false
      if (reprogramar && original.estado === 'CUMPLIDO') throw new Error('FOLLOWUP_CLOSED')
      const oldDate = original.fechaLimite?.toISOString().slice(0,10) ?? null
      const newDate = due ?? null
      if (oldDate !== newDate && !reprogramar) throw new Error('FOLLOWUP_DATE_CHANGE')
      if (reprogramar && newDate && oldDate !== newDate) {
        await tx.seguimientoReprogramacion.create({ data: {
          seguimientoId: id, fechaAnterior: original.fechaLimite, fechaNueva: new Date(`${newDate}T12:00:00Z`),
          usuarioId: req.session.userId!, motivo: typeof reason === 'string' ? reason.trim().slice(0, 500) || null : null,
        } })
      }
      const result = await tx.seguimientoVisita.updateMany({
        where: { id, visitaOrigen: { usuarioResponsableId: req.session.userId! } },
        data: { estado: reprogramar ? 'PENDIENTE' : status, fechaLimite: newDate ? new Date(`${newDate}T12:00:00Z`) : null,
          ...(reprogramar ? { revisionProximaVisita: false } : {}),
          texto: text.trim(), observacionCierre: observation?.trim() || null },
      })
      if (result.count !== 1) return false
      await sincronizarAvisosSeguimiento(tx, [id])
      return true
    })
    if (!updated) { res.status(404).json({ error: 'Compromiso no encontrado.' }); return }
    res.json({ accepted: true })
  } catch (error) {
    if (error instanceof Error && error.message === 'FOLLOWUP_CLOSED') { res.status(409).json({ error: 'Un compromiso cumplido no se puede reprogramar.' }); return }
    if (error instanceof Error && error.message === 'FOLLOWUP_DATE_CHANGE') { res.status(422).json({ error: 'Para cambiar la fecha, utiliza la opción Reprogramar y conserva el historial.' }); return }
    console.error('Error actualizando seguimiento:', error); res.status(503).json({ error: 'No se pudo actualizar el compromiso.' })
  }
})

// Evidencia privada: ruta autenticada, ligada a la visita del usuario y nunca servida como carpeta pública.
visitsRouter.get('/:visitId/evidencias/:evidenceId', async (req: Request, res: Response) => {
  const visitId = Number(req.params.visitId)
  const evidenceId = Number(req.params.evidenceId)
  if (!Number.isSafeInteger(visitId) || visitId <= 0 || !Number.isSafeInteger(evidenceId) || evidenceId <= 0) {
    res.status(400).json({ error: 'Identificador inválido.' }); return
  }
  try {
    const prisma = getPrismaClient()
    const user = await getAuthenticatedUser(req.session.userId!)
    if (!user) { res.status(401).end(); return }
    const canViewAll = isSupervisor(user.roles)
    const relation = await prisma.visitaEvidencia.findFirst({
      where: {
        visitaId: visitId, evidenciaId: evidenceId,
        ...(canViewAll ? {} : { visita: { usuarioResponsableId: user.id } }),
      },
      include: { evidencia: { select: { rutaArchivo: true } } },
    })
    const pathMatch = /^visits\/([0-9a-f-]{36})\/([0-9a-f-]{36})\.jpg$/.exec(relation?.evidencia.rutaArchivo ?? '')
    if (!pathMatch || !uuid.test(pathMatch[1]) || !uuid.test(pathMatch[2])) { res.status(404).end(); return }
    const bytes = await readFile(join(evidenceRoot, pathMatch[1], `${pathMatch[2]}.jpg`))
    res.setHeader('Cache-Control', 'private, no-store')
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.type('image/jpeg').send(bytes)
  } catch (error) {
    if ((error as NodeJS.ErrnoException)?.code === 'ENOENT') { res.status(404).end(); return }
    console.error('No se pudo consultar la evidencia:', error)
    res.status(503).json({ error: 'No se pudo consultar la fotografía.' })
  }
})

// Express.raw limita el tamaño y evita convertir fotos a Base64 en el JSON del formulario.
visitsRouter.post('/:operationId/evidencias/:photoId',
  expressRawPhoto, async (req: Request, res: Response) => {
    if (req.get('X-Requested-With') !== 'XMLHttpRequest') { res.status(403).json({ error: 'Solicitud no autorizada.' }); return }
    const operationId = String(req.params.operationId ?? '').toLowerCase()
    const photoId = String(req.params.photoId ?? '').toLowerCase()
    if (!uuid.test(operationId) || !uuid.test(photoId)) { res.status(400).json({ error: 'Identificador inválido.' }); return }
    const bytes = req.body
    if (!Buffer.isBuffer(bytes) || bytes.length === 0 || bytes.length > maxPhotoBytes ||
      bytes[0] !== 0xff || bytes[1] !== 0xd8 || bytes.at(-2) !== 0xff || bytes.at(-1) !== 0xd9) {
      res.status(415).json({ error: 'Se requiere una imagen JPEG válida de máximo 2 MB.' }); return
    }
    const relativePath = `visits/${operationId}/${photoId}.jpg`
    const fileDir = join(evidenceRoot, operationId)
    const filePath = join(fileDir, `${photoId}.jpg`)
    let name = 'Fotografía.jpg'
    try { name = decodeURIComponent(req.get('X-File-Name') ?? name).replace(/[\\/\x00-\x1f]/g, '').slice(0, 120) || name }
    catch { /* Usar nombre genérico */ }
    const prisma = getPrismaClient()
    try {
      const capture = await prisma.visitaCaptura.findUnique({ where: { operationId }, select: { visitaId: true, usuarioId: true } })
      if (!capture || capture.usuarioId !== req.session.userId) { res.status(404).json({ error: 'Visita no encontrada.' }); return }
      const count = await prisma.visitaEvidencia.count({ where: { visitaId: capture.visitaId } })
      const already = await prisma.evidencia.findFirst({ where: { rutaArchivo: relativePath }, select: { id: true } })
      if (!already && count >= 4) { res.status(422).json({ error: 'Se admiten hasta 4 fotos por visita.' }); return }

      await mkdir(fileDir, { recursive: true, mode: 0o700 })
      try { await writeFile(filePath, bytes, { flag: 'wx', mode: 0o600 }) }
      catch (err) { if ((err as NodeJS.ErrnoException).code !== 'EEXIST') throw err }
      // Un reintento no puede reemplazar una foto previa con un contenido diferente.
      const currentBytes = await readFile(filePath)
      if (!currentBytes.equals(bytes)) { res.status(409).json({ error: 'Foto con ID ya existente y otro contenido.' }); return }
      const evidence = await prisma.$transaction(async tx => {
        // Serializa los reintentos concurrentes del mismo archivo (sin una migración nueva).
        await tx.$queryRaw<{ acquired: number }[]>`SELECT 1::integer AS acquired FROM pg_advisory_xact_lock(hashtext(${relativePath})::bigint)`
        const existing = await tx.evidencia.findFirst({ where: { rutaArchivo: relativePath }, select: { id: true } })
        if (existing) {
          const linked = await tx.visitaEvidencia.findUnique({ where: { visitaId_evidenciaId: { visitaId: capture.visitaId, evidenciaId: existing.id } } })
          if (!linked) throw new Error('Evidencia asociada a otra visita.')
          return existing
        }
        // El límite se vuelve a comprobar dentro del bloqueo por visita en la transacción.
        await tx.$queryRaw<{ acquired: number }[]>`SELECT 1::integer AS acquired FROM pg_advisory_xact_lock(${capture.visitaId}::bigint)`
        if (await tx.visitaEvidencia.count({ where: { visitaId: capture.visitaId } }) >= 4) throw new Error('Límite de cuatro fotografías alcanzado.')
        const created = await tx.evidencia.create({ data: {
          nombreArchivo: name, rutaArchivo: relativePath, tipoArchivo: 'image/jpeg', fechaRegistro: new Date(),
        } })
        await tx.visitaEvidencia.create({ data: { visitaId: capture.visitaId, evidenciaId: created.id } })
        return created
      })
      res.status(already ? 200 : 201).json({ accepted: true, evidenceId: evidence.id })
    } catch (error) {
      console.error('Error guardando evidencia:', error)
      res.status(503).json({ error: 'No fue posible guardar la fotografía; se reintentará.' })
    }
  },
)
