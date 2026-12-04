import {test} from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import {cashStatement,makeLedgerWorkbook,CASH_EXPENSE_CATEGORIES} from '../dist/modules/finance/finance.statements.js'
import {makeLedgerPdf} from '../dist/modules/finance/finance.statement-pdf.js'
import {readFileSync} from 'node:fs'
const account={id:1,tipo:'CAJA_CHICA',nombre:'Fondo de prueba',referencia:null,saldoInicial:'591.00'}
const movement=(id,tipo,importe,categoria,extra={})=>({id,fecha:'2026-10-30',tipo,importe,categoria,descripcion:'Internet mes Octubre 2026',referencia:null,beneficiario:null,subcuenta:null,subcuentaId:null,trasladoId:null,anuladoEn:null,...extra})
const example=[movement(1,'EGRESO','190.00','Gastos Administrativos - Internet')]
const getLine=(data,label)=>data.lines.find(l=>l.label===label)
const cents=n=>Math.round(n*100)
test('plantilla: gasto en Haber del auxiliar y Debe de la cuenta analítica',()=>{
 const s=cashStatement('591',example)
 assert.equal(s.closing,401);assert.equal(s.egresos,190)
 assert.equal(getLine(s,'Internet').debe,190);assert.equal(getLine(s,'Luz y agua').debe,0)
 assert.equal(getLine(s,'Efectivo acumulado').debe,401);assert.equal(getLine(s,'Caja chica').haber,591)
 assert.equal(s.lines.reduce((a,l)=>a+cents(l.debe)-cents(l.haber),0),0)
})
test('reposiciones, transferencias, históricos, centavos y anulados cuadran',()=>{
 const data=cashStatement('100.01',[
  movement(1,'INGRESO','400','Transferencias recibidas'),movement(2,'EGRESO','100','Caja chica'),
  movement(3,'EGRESO','0.10','Huerto - Transporte'),movement(4,'EGRESO','0.20',null,{trasladoId:'test'}),
  movement(5,'EGRESO','300','Huerto - Alimentación',{anuladoEn:'2026-10-31'}),movement(6,'INGRESO','1.01',null,{trasladoId:'test2'})])
 assert.equal(data.closing,400.72);assert.equal(data.available,501.02)
 assert.equal(getLine(data,'Caja chica (sin desglose)').debe,100)
 assert.equal(getLine(data,'Traslados enviados').debe,.20)
 assert.equal(data.lines.reduce((a,l)=>a+cents(l.debe)-cents(l.haber),0),0)
})
test('sin movimientos y saldo negativo conservan la igualdad contable',()=>{
 for(const data of [cashStatement('591',[]),cashStatement('10',example)]){
  assert.equal(data.lines.reduce((a,l)=>a+cents(l.debe)-cents(l.haber),0),0)
 }
})
test('Excel una hoja sin panel congelado, fórmulas, logo y quince filas',async()=>{
 const wb=makeLedgerWorkbook('caja-chica','2026-10',account,'591',example)
 assert.equal(wb.worksheets.length,1)
 const sh=wb.worksheets[0];assert.equal(sh.views[0].state,'normal');assert.equal(sh.autoFilter,null)
 assert.equal(sh.getCell('C6').value,591);assert.equal(sh.getCell('E10').value,190)
 assert.equal(sh.getCell('F24').value.result,401);assert.equal(sh.getCell('F25').value.result,401)
 assert.equal(sh.getCell('C25').value,'TOTAL');assert.equal(sh.getCell('C28').value,'CUENTA')
 assert.equal(sh.getCell('D30').value.result,190);assert.equal(sh.getImages().length,1)
 const copy=new ExcelJS.Workbook();await copy.xlsx.load(await wb.xlsx.writeBuffer())
 assert.equal(copy.worksheets[0].getCell('F24').value.result,401)
 assert.equal(copy.worksheets[0].getColumn(7).hidden,true)
})
test('PDF carta, una página en el ejemplo y sin omitir movimientos al paginar',()=>{
 const pdf=makeLedgerPdf('caja-chica','2026-10',account,'591',example).toString('latin1')
 assert.match(pdf,/\/MediaBox \[0 0 612 792\]/);assert.match(pdf,/\/Count 1\b/);assert.match(pdf,/F. RESPONSABLE/)
 const many=Array.from({length:36},(_,i)=>movement(i+1,'EGRESO','1','Huerto - Transporte',{descripcion:`Movimiento único ${i+1}`}))
 const doc=makeLedgerPdf('caja-chica','2026-10',account,'591',many).toString('latin1')
 assert.match(doc,/\/Count [3-9]\b/);assert.match(doc,/Movimiento único 36/)
 assert.equal((doc.match(/\(F. RESPONSABLE\)/g)||[]).length,1)
 const sheet=makeLedgerWorkbook('caja-chica','2026-10',account,'591',many).worksheets[0]
 assert.match(sheet.getCell('C45').value,/Movimiento único 36/)
 assert.equal(sheet.getCell('F46').value.result,555)
})
test('migración contiene cada categoría que permite el backend',()=>{
 const sql=readFileSync(new URL('../prisma/migrations/20261129210000_fin05_caja_chica_cuentas/migration.sql',import.meta.url),'utf8')
 for(const category of CASH_EXPENSE_CATEGORIES)assert.ok(sql.includes(`('${category}', 'GASTOS')`))
})
