import test from 'node:test'
import assert from 'node:assert/strict'
import { esCuentaContador } from '../dist/modules/finance/finance.access.js'

test('Solo Contador puede acceder a finanzas', () => {
  assert.equal(esCuentaContador(['Contador']), true)
  assert.equal(esCuentaContador(['  contador  ']), true)
  assert.equal(esCuentaContador(['Auditor']), false)
  assert.equal(esCuentaContador(['Contadora interna']), false)
  assert.equal(esCuentaContador(['Dirección general']), false)
  assert.equal(esCuentaContador(['Contador', 'Dirección general']), false)
  assert.equal(esCuentaContador(['Técnico agropecuario']), false)
  assert.equal(esCuentaContador([]), false)
})
