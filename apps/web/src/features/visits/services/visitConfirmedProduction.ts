import { productionEstimate, estimatedSaleQ } from './visitProduction.ts'
import type { MovimientoVisita } from './visitEconomics'

// La misma visita registra el lote producido y la venta una sola vez.
// Unidades y kilogramos son mediciones independientes, nunca conversiones.
export type RegistroProduccion = {
  plantasVendidas: string
  perPlantUnits: string
  perPlantKg: string
  priceBasis: 'unidad' | 'kg' | 'manojo'
  // Ausente únicamente en borradores anteriores al FIX34.
  cantidadTotal?: string
  name?: string
  priceQ: string
}

export function usaPesoPorPlanta(nombre: string): boolean {
  const key = nombre.normalize('NFD').replace(/[\u0300-\u036f]/g, '').trim().toLowerCase()
  return /^(frijol(?:es)?|tomate(?:s)?|alberja(?:s)?|arveja(?:s)?|chile(?:s)?)(?:\s|$)/.test(key) || key === 'jalapeno' || key === 'pimiento'
}

const nuevaCaptura = (value: RegistroProduccion) => value.cantidadTotal !== undefined
const pesoPorPlanta = (value: RegistroProduccion) => value.priceBasis === 'kg' && usaPesoPorPlanta(value.name ?? '')
const decimal = (value: string, places = 3) => new RegExp(`^\\d{1,9}(?:\\.\\d{1,${places}})?$`).test(value) && Number(value) > 0
const entero = (value: string) => /^\d{1,9}$/.test(value) && Number(value) > 0

function cantidadNueva(value: RegistroProduccion): number | null {
  if (value.priceBasis === 'manojo') return entero(value.cantidadTotal ?? '') ? Number(value.cantidadTotal) : null
  if (value.priceBasis !== 'kg') return null
  if (!pesoPorPlanta(value)) return decimal(value.cantidadTotal ?? '') ? Number(value.cantidadTotal) : null
  if (!entero(value.plantasVendidas) || !decimal(value.perPlantKg)) return null
  const grams = BigInt(value.plantasVendidas) * BigInt(Math.round(Number(value.perPlantKg) * 1000))
  return grams > 0n && grams < 1000000000000n ? Number(grams) / 1000 : null
}

export const registroIniciado = (value: RegistroProduccion): boolean =>
  Boolean(value.cantidadTotal?.trim() || value.plantasVendidas.trim() || value.perPlantUnits.trim() || value.perPlantKg.trim() || value.priceQ.trim())

const cantidades = (value: RegistroProduccion) => productionEstimate({
  plants: value.plantasVendidas,
  perPlantUnits: value.perPlantUnits.trim() ? value.perPlantUnits : '1',
  perPlantKg: value.perPlantKg,
  priceBasis: value.priceBasis === 'manojo' ? 'unidad' : value.priceBasis,
  priceQ: value.priceQ,
})

export function validarProduccion(value: RegistroProduccion): string | null {
  if (!registroIniciado(value)) return null
  if (nuevaCaptura(value)) {
    if (cantidadNueva(value) === null) return value.priceBasis === 'manojo' ? 'Ingresa una cantidad entera de manojos.' : pesoPorPlanta(value) ? 'Ingresa plantas vendidas y peso por planta (kg) válidos.' : 'Ingresa el peso total en kilogramos.'
    if (!decimal(value.priceQ, 2)) return 'Ingresa un precio de venta positivo (máximo dos decimales).'
    if (totalProduccion(value) === null) return 'El total calculado debe ser positivo y válido.'
    return null
  }
  if (!/^\d{1,9}$/.test(value.plantasVendidas) || Number(value.plantasVendidas) <= 0) {
    return 'Ingresa una cantidad válida de plantas vendidas.'
  }
  for (const field of [value.perPlantUnits, value.perPlantKg]) {
    if (field.trim() && (!/^\d{1,9}(?:\.\d{1,3})?$/.test(field) || Number(field) <= 0)) {
      return 'Ingresa una producción por planta positiva (máximo tres decimales).'
    }
  }
  const { units, kg } = cantidades(value)
  if (units !== null && (!Number.isSafeInteger(units) || units <= 0)) {
    return 'La cantidad de unidades vendidas debe ser un número entero.'
  }
  if (kg !== null && kg <= 0) return 'El peso de la producción debe ser positivo.'
  if (value.priceBasis === 'unidad' ? units === null : kg === null) {
    return 'Ingresa el peso por planta (kg).' 
  }
  if (!/^\d{1,9}(?:\.\d{1,2})?$/.test(value.priceQ) || Number(value.priceQ) <= 0) {
    return 'Ingresa el precio de venta por unidad o kilogramo.'
  }
  if (totalProduccion(value) === null) return 'El total calculado debe ser positivo.'
  return null
}

export function totalProduccion(value: RegistroProduccion): number | null {
  if (!registroIniciado(value)) return null
  if (nuevaCaptura(value)) {
    const amount = cantidadNueva(value)
    if (amount === null || !decimal(value.priceQ, 2)) return null
    // Aritmética entera: cantidades en milésimas y precios en centavos.
    const cents = (BigInt(Math.round(amount * 1000)) * BigInt(Math.round(Number(value.priceQ) * 100)) + 500n) / 1000n
    return cents > 0n && cents <= BigInt(Number.MAX_SAFE_INTEGER) ? Number(cents) / 100 : null
  }
  const total = estimatedSaleQ({
    plants: value.plantasVendidas,
    perPlantUnits: value.perPlantUnits.trim() ? value.perPlantUnits : '1',
    perPlantKg: value.perPlantKg,
    priceBasis: value.priceBasis === 'manojo' ? 'unidad' : value.priceBasis,
    priceQ: value.priceQ,
  })
  return total !== null && total > 0 ? total : null
}

export function movimientoProduccion(value: RegistroProduccion, params: {
  fecha: string; unidadId: number; kgId: number; manojoId?: number; monedaId: number
}): MovimientoVisita | undefined {
  if (!registroIniciado(value)) return undefined
  const issue = validarProduccion(value)
  if (issue) throw Error(issue)
  if (nuevaCaptura(value)) {
    const cantidad = String(cantidadNueva(value))
    const unidadMedidaId = value.priceBasis === 'manojo' ? params.manojoId : params.kgId
    if (!unidadMedidaId || !params.monedaId) throw Error('No se encontró la unidad o moneda GTQ del catálogo.')
    return {
      cosecha: { fechaCosecha: params.fecha, cantidad, unidadMedidaId },
      venta: { fechaVenta: params.fecha, cantidad, unidadMedidaId, monedaId: params.monedaId, precioUnitario: value.priceQ, observaciones: pesoPorPlanta(value) ? `Plantas vendidas: ${value.plantasVendidas}; peso por planta: ${value.perPlantKg} kg` : null },
    }
  }
  const { units, kg } = cantidades(value)
  const principal = value.priceBasis === 'kg' ? kg : units
  const secundaria = value.priceBasis === 'kg' ? units : kg
  const unidadPrincipal = value.priceBasis === 'kg' ? params.kgId : params.unidadId
  const unidadSecundaria = value.priceBasis === 'kg' ? params.unidadId : params.kgId
  if (!principal || !unidadPrincipal || !params.monedaId || (secundaria !== null && !unidadSecundaria)) {
    throw Error('No se encontraron las unidades o la moneda GTQ del catálogo.')
  }
  return {
    cosecha: { fechaCosecha: params.fecha, cantidad: String(principal), unidadMedidaId: unidadPrincipal,
      ...(secundaria !== null ? { detalleAdicional: { cantidad: String(secundaria), unidadMedidaId: unidadSecundaria } } : {}),
    },
    venta: { fechaVenta: params.fecha, cantidad: String(principal), unidadMedidaId: unidadPrincipal,
      monedaId: params.monedaId, precioUnitario: value.priceQ, observaciones: null },
  }
}
