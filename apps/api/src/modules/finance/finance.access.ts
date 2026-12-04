import type { Request, Response, NextFunction } from 'express'
import { getAuthenticatedUser } from '../auth/auth.service.js'

/** Las operaciones contables no heredan el acceso global de Dirección. */
export function esCuentaContador(roles: string[]): boolean {
  const normalizar = (nombre: string) => nombre.normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
  const nombres = roles.map(normalizar)
  return nombres.includes('contador') && !nombres.includes('direccion general')
}

/** Valida los roles activos contra PostgreSQL en cada solicitud. */
export async function requireContador(req: Request, res: Response, next: NextFunction) {
  try {
    const userId = req.session.userId
    if (!userId) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Debes iniciar sesión.' } })
      return
    }
    const usuario = await getAuthenticatedUser(userId)
    if (!usuario) {
      res.status(401).json({ error: { code: 'UNAUTHORIZED', message: 'Sesión no válida.' } })
      return
    }
    if (!esCuentaContador(usuario.roles)) {
      res.status(403).json({ error: { code: 'FORBIDDEN', message: 'Acceso exclusivo de Contador.' } })
      return
    }
    next()
  } catch (error) { next(error) }
}
