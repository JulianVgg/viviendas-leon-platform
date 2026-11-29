import test from 'node:test'
import assert from 'node:assert/strict'
import { medicalStatementGroups, makeMedicalLedgerWorkbook } from '../dist/modules/finance/finance.statements.js'
import { makeMedicalLedgerPdf } from '../dist/modules/finance/finance.statement-pdf.js'

const account={id:1,nombre:'Banco de prueba',referencia:'PRUEBA-001',tipo:'FONDO_MEDICO',saldoInicial:'0.00'}
const subs=[
  {id:1,nombre:'VL',saldoInicial:'500.00',saldoAnterior:'500.00'},
  ...[2,3,4,5].map(id=>({id,nombre:`Persona ${String.fromCharCode(63+id)}`,saldoInicial:'1000.00',saldoAnterior:'1000.00'})),
]
const movement=(id,subcuentaId,tipo,importe,options={})=>({id,subcuentaId,tipo,importe,
  fecha:options.fecha??'2026-11-18',descripcion:options.descripcion??'Aporte de prueba',referencia:options.referencia??'N/C-111',
  beneficiario:null,categoria:null,subcuenta:null,trasladoId:null,anuladoEn:options.anuladoEn??null})
const entries=[
  movement(1,2,'INGRESO','125.00'),movement(2,3,'INGRESO','125.00'),
  movement(3,4,'INGRESO','125.00'),movement(4,5,'INGRESO','125.00'),
  movement(5,2,'EGRESO','41.50',{fecha:'2026-11-19',referencia:'N/D-222',descripcion:'Compra de medicamentos'}),
  movement(6,1,'INGRESO','1.25',{fecha:'2026-11-20',referencia:'N/C-333',descripcion:'Intereses'}),
  movement(7,3,'EGRESO','999.00',{anuladoEn:'2026-11-21',fecha:'2026-11-21',referencia:'N/D-444',descripcion:'Anulado'}),
]

test('cuatro abonos con la misma referencia aparecen en una fila con cuatro columnas de ingreso',()=>{
  const [g]=medicalStatementGroups(subs,entries)
  assert.equal(g.miembros[0].nombre,'VL')
  assert.equal(g.filas.length,3)
  assert.deepEqual(g.filas[0].ingresos,[0,125,125,125,125])
  assert.deepEqual(g.filas[0].saldos,[500,1125,1125,1125,1125])
  assert.equal(g.ingresos,501.25)
  assert.equal(g.egresos,41.5)
  assert.equal(g.saldoFinal,4959.75)
})
test('sin documento no agrupa movimientos ajenos, ni filas repetidas de la misma persona',()=>{
  const rows=[movement(1,2,'INGRESO','8',{referencia:''}),movement(2,3,'INGRESO','8',{referencia:''}),movement(3,2,'INGRESO','8',{referencia:'x'}),movement(4,2,'INGRESO','8',{referencia:'x'})]
  assert.equal(medicalStatementGroups(subs,rows)[0].filas.length,4)
})
test('un libro con seis personas genera grupos separados sin perder movimientos',()=>{
  const six=[...subs,{id:6,nombre:'Persona extra',saldoInicial:'10',saldoAnterior:'10'}]
  const groups=medicalStatementGroups(six,[...entries,movement(8,6,'EGRESO','3')])
  assert.equal(groups.length,2)
  assert.equal(groups[1].miembros.length,1)
  assert.equal(groups[1].saldoFinal,7)
  const pdf=makeMedicalLedgerPdf('2026-11',account,[...entries,movement(8,6,'EGRESO','3')],six)
  assert.match(pdf.toString('latin1'),/\/Type \/Pages \/Count 2/ )
  const book=makeMedicalLedgerWorkbook('2026-11',account,six,entries)
  assert.equal(book.worksheets.length,2)
})
test('Excel replica las 19 columnas y las tres secciones del formulario original',async()=>{
  const book=makeMedicalLedgerWorkbook('2026-11',account,subs,entries)
  const sheet=book.worksheets[0]
  assert.equal(sheet.name,'CUENTA MÉDICA')
  assert.equal(sheet.getCell('E12').value,'Ingresos')
  assert.equal(sheet.getCell('J12').value,'Egresos')
  assert.equal(sheet.getCell('O12').value,'Saldos')
  assert.equal(sheet.getCell('E13').value,'VL')
  assert.equal(sheet.getCell('B14').value,'18/11/2026')
  assert.equal(sheet.getCell('C14').value,'N/C-111')
  assert.equal(sheet.getCell('F14').value,125)
  assert.match(sheet.getCell('O14').value.formula,/O10/)
  assert.equal(sheet.getCell('O14').value.result,500)
  assert.equal(sheet.getCell('S14').value.result,1125)
  assert.equal(sheet.getCell('A33').value,20)
  const payload=Buffer.from(await book.xlsx.writeBuffer())
  assert.equal(payload.subarray(0,2).toString('ascii'),'PK')
})
test('PDF reproduce la hoja horizontal con encabezado, totales, firmas y las cinco subcuentas',()=>{
  const payload=makeMedicalLedgerPdf('2026-11',account,entries,subs)
  assert.equal(payload.subarray(0,8).toString('ascii'),'%PDF-1.4')
  const raw=payload.toString('latin1')
  for(const label of ['LIBRO AUXILIAR DE BANCOS','Saldos Iniciales','Ingresos','Egresos','Saldos','TOTALES','F. ADMINISTRADOR','F. CONTADOR','FECHA REVISIÓN'])assert.ok(raw.includes(label),label)
  assert.ok(raw.includes('/MediaBox [0 0 792 612]'))
})
test('PDF continúa cuando hay más de 20 operaciones y muestra todos los saldos',()=>{
  const many=Array.from({length:47},(_,i)=>movement(i+1,1,'INGRESO','1.00',{fecha:'2026-11-18',referencia:`DOC-${i+1}`}))
  const payload=makeMedicalLedgerPdf('2026-11',account,many,subs)
  const raw=payload.toString('latin1')
  const match=raw.match(/\/Type \/Pages \/Count (\d+)/)
  assert.ok(match)
  assert.ok(Number(match[1])>=3)
  assert.ok(raw.includes('DOC-47'))
})
test('descripción larga mantiene el documento, sin reemplazarlo por datos inventados',()=>{
  const long='Servicio de prueba con detalle '.repeat(14)
  const payload=makeMedicalLedgerPdf('2026-11',account,[movement(1,2,'EGRESO','10',{descripcion:long})],subs)
  const raw=payload.toString('latin1')
  assert.ok(raw.includes('Servicio de prueba con detalle'))
})
