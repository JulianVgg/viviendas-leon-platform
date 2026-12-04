import test from 'node:test'
import assert from 'node:assert/strict'
import { medicalAllocations } from '../dist/modules/finance/finance.rules.js'
import { medicalStatementGroups, makeMedicalLedgerWorkbook } from '../dist/modules/finance/finance.statements.js'
import { makeMedicalLedgerPdf } from '../dist/modules/finance/finance.statement-pdf.js'
const account={id:1,nombre:'BANCO DE EJEMPLO',referencia:'000-00-00000',tipo:'FONDO_MEDICO',saldoInicial:'0',administrador:'Responsable de ejemplo',contador:'Contador de ejemplo',fechaRevision:'2026-11-01'}
const subs=[['VL','570.70'],['Maybeline','4355.40'],['Yamileth','4815.00'],['Yohan','7106.00'],['Brenda','1773.67']].map(([nombre,saldo],i)=>({id:i+1,nombre,saldoInicial:saldo,saldoAnterior:saldo})).reverse()
const m=(id,subcuentaId,tipo,importe,fecha,referencia,descripcion)=>({id,subcuentaId,tipo,importe,fecha,referencia,descripcion,beneficiario:null,categoria:null,subcuenta:null,trasladoId:null,anuladoEn:null})
const entries=[m(1,2,'EGRESO','290.00','2026-10-16','N/D 10001','Maybeline, gastos médicos'),...[2,3,4,5].map((sub,i)=>m(i+2,sub,'INGRESO','418.00','2026-10-26','N/C 10002','Abono a cuenta médica mes Octubre para equipo VL Guatemala')),m(6,2,'EGRESO','1250.00','2026-10-26','N/D 10003','Maybeline, gastos médicos'),m(7,1,'INGRESO','7.08','2026-10-31','N/C 10004','Intereses generados mes octubre')]
test('el ejemplo institucional cuadra por persona y conserva el orden original',()=>{
 const [g]=medicalStatementGroups(subs,entries)
 assert.deepEqual(g.miembros.map(s=>s.nombre),['VL','Maybeline','Yamileth','Yohan','Brenda'])
 assert.equal(g.filas.length,4)
 assert.deepEqual(g.filas[1].ingresos,[0,418,418,418,418])
 assert.deepEqual(g.filas[3].saldos,[577.78,3233.4,5233,7524,2191.67])
 assert.equal(g.ingresos,1679.08);assert.equal(g.disponible,20299.85);assert.equal(g.egresos,1540);assert.equal(g.saldoFinal,18759.85)
})
test('abonos colectivos validan partidas positivas, distintas y no admiten egresos colectivos',()=>{
 const parts=[{subcuentaId:2,importe:'418'},{subcuentaId:3,importe:'418.25'}]
 assert.deepEqual(medicalAllocations(parts,null,null,'INGRESO'),parts)
 assert.equal(medicalAllocations([...parts,parts[0]],null,null,'INGRESO'),null)
 assert.equal(medicalAllocations([{subcuentaId:2,importe:'-1'}],null,null,'INGRESO'),null)
 assert.equal(medicalAllocations([],null,null,'INGRESO'),null)
 assert.equal(medicalAllocations(parts,null,null,'EGRESO'),null)
 assert.deepEqual(medicalAllocations(undefined,2,'190','EGRESO'),[{subcuentaId:2,importe:'190'}])
})
test('Excel reproduce encabezado, orden y colores repetidos, fórmulas de resumen y no congela paneles',async()=>{
 const book=makeMedicalLedgerWorkbook('2026-10',account,subs,entries),sh=book.worksheets[0]
 assert.equal(sh.getCell('E11').value,'MOVIMIENTOS')
 assert.equal(sh.getCell('E13').value,'VL');assert.equal(sh.getCell('I13').value,'Brenda')
 assert.deepEqual(sh.getCell('F13').fill,sh.getCell('K13').fill);assert.notDeepEqual(sh.getCell('E13').fill,sh.getCell('F13').fill)
 assert.equal(sh.views[0].state,'normal');assert.equal(sh.getCell('A33').value,20)
 assert.equal(sh.getCell('E36').value.result,20299.85);assert.equal(sh.getCell('E37').value.result,1540);assert.equal(sh.getCell('E38').value.result,18759.85)
 assert.ok(sh.getCell('E38').value.formula);assert.equal(sh.getCell('C44').value,'NOMBRE: Responsable de ejemplo')
 assert.equal(sh.getCell('C46').value,'FECHA REVISIÓN: 01/11/2026')
 const bytes=Buffer.from(await book.xlsx.writeBuffer());assert.equal(bytes.subarray(0,2).toString(),'PK')
})
test('PDF carta horizontal conserva campos de revisión, cuatro filas y totales reales',()=>{
 const raw=makeMedicalLedgerPdf('2026-10',account,entries,subs).toString('latin1')
 for(const label of ['MOVIMIENTOS','18.759,85','20.299,85','1.540,00','Responsable de ejemplo','Contador de ejemplo','01/11/2026','N/C 10002'])assert.ok(raw.includes(label),label)
 assert.match(raw,/\/Type \/Pages \/Count 1/)
})
