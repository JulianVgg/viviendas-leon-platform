/** Fecha civil de la API (ISO) → presentación guatemalteca, sin cambio de zona horaria. */
export function displayDate(value: string | null | undefined): string {
  if (!value) return ''
  const match = /^(\d{4})-(\d{2})-(\d{2})(?:$|T| )/.exec(value)
  return match ? `${match[3]}/${match[2]}/${match[1]}` : value
}
export function parseDisplayDate(value: string): string | null {
  const match = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(value)
  if (!match || Number(match[3]) < 1000) return null
  const [,day,month,year] = match
  const date = new Date(Date.UTC(Number(year), Number(month)-1, Number(day)))
  return date.getUTCFullYear()===Number(year)&&date.getUTCMonth()+1===Number(month)&&date.getUTCDate()===Number(day) ? `${year}-${month}-${day}` : null
}

/** ISO estable para controles, sin depender de la configuración regional del navegador. */
export function todayISO(): string {
  const parts = new Intl.DateTimeFormat('es-GT',{timeZone:'America/Guatemala',year:'numeric',month:'2-digit',day:'2-digit'}).formatToParts(new Date())
  const part = (type:string) => parts.find(p=>p.type===type)?.value ?? ''
  return `${part('year')}-${part('month')}-${part('day')}`
}
