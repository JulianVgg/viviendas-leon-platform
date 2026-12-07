import test from 'node:test'
import assert from 'node:assert/strict'
import { usaPesoPorPlanta, totalProduccion, validarProduccion, movimientoProduccion, registroIniciado } from '../src/features/visits/services/visitConfirmedProduction.ts'
const base = { name:'Lechuga', cantidadTotal:'', plantasVendidas:'', perPlantUnits:'', perPlantKg:'', priceQ:'', priceBasis:'kg' }
const params = { fecha:'2026-12-07', kgId:1, unidadId:2, manojoId:3, monedaId:4 }
for (const name of ['Frijol','Tomate','Alberja','Arveja','Chile pimiento','Chile jalapeño','Jalapeño']) {
  test(`${name}: peso por planta por defecto, una sola venta en kg`, () => {
    assert.equal(usaPesoPorPlanta(name), true)
    const row = { ...base, name, plantasVendidas:'20', perPlantKg:'0.75', priceQ:'8' }
    assert.equal(validarProduccion(row), null)
    assert.equal(totalProduccion(row), 120)
    const mov = movimientoProduccion(row, params)
    assert.equal(mov.cosecha.cantidad, '15')
    assert.equal(mov.venta.cantidad, '15')
    assert.equal(mov.venta.unidadMedidaId, 1)
    assert.equal(mov.cosecha.detalleAdicional, undefined)
    assert.match(mov.venta.observaciones, /20.*0\.75 kg/)
  })
}
test('otros cultivos usan peso total sin multiplicar por plantas', () => {
  for (const name of ['Cilantro','Lechuga','Brócoli','Pepino']) {
    assert.equal(usaPesoPorPlanta(name), false)
    const row = {...base,name,cantidadTotal:'3.5',priceQ:'10'}
    assert.equal(totalProduccion(row),35)
    assert.equal(movimientoProduccion(row,params).venta.cantidad,'3.5')
  }
})
test('manojos no se convierten en kg ni unidades', () => {
  const row = {...base,name:'Cilantro',priceBasis:'manojo',cantidadTotal:'12',priceQ:'2.50'}
  assert.equal(totalProduccion(row),30)
  const mov = movimientoProduccion(row,params)
  assert.equal(mov.venta.unidadMedidaId,3)
  assert.equal(mov.venta.cantidad,'12')
  assert.equal(mov.cosecha.detalleAdicional,undefined)
  assert.match(validarProduccion({...row,cantidadTotal:'1.5'}),/entera/)
  assert.throws(()=>movimientoProduccion(row,{...params,manojoId:0}),/unidad/)
})
test('sin dato no hay venta; cantidades inválidas y precio cero se rechazan', () => {
  assert.equal(registroIniciado(base),false)
  assert.equal(movimientoProduccion(base,params),undefined)
  for (const cantidadTotal of ['0','-1','1e3','1.0001']) assert.notEqual(validarProduccion({...base,cantidadTotal,priceQ:'5'}),null)
  assert.notEqual(validarProduccion({...base,cantidadTotal:'2',priceQ:'0'}),null)
  assert.notEqual(validarProduccion({...base,name:'Tomate',cantidadTotal:'2',priceQ:'5'}),null)
})
test('redondeo en centavos y límites de la API', () => {
  assert.equal(totalProduccion({...base,cantidadTotal:'0.125',priceQ:'0.20'}),0.03)
  assert.notEqual(validarProduccion({...base,name:'Tomate',plantasVendidas:'999999999',perPlantKg:'999999999',priceQ:'1'}),null)
})
