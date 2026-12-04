import {test} from 'node:test'
import assert from 'node:assert/strict'
import ExcelJS from 'exceljs'
import {calculateMonthly,emptyMonthlyDraft,parseMonthlyDraft,institutionalMonthlyWorkbook} from '../dist/modules/finance/finance.monthly.js'
import {makeInstitutionalMonthlyPdf} from '../dist/modules/finance/finance.statement-pdf.js'
import {writeFileSync} from 'node:fs'
const movement=(id,importe,tipo='EGRESO')=>({id,importe:String(importe),tipo,fecha:'2026-10-01',cuenta:'Prueba',categoria:null,descripcion:'Prueba'})
function sample(){
 const draft=emptyMonthlyDraft();Object.assign(draft,{usd:'5485',gtq:'',saldoAnterior:'9099.54',elaborado:'Contadora',aprobado:'Dirección',revisado:'Revisor'})
 const movements=[movement(1,40808.40,'INGRESO'),movement(2,2040.42)];draft.asignaciones={'1':'transferencia','2':'comision'}
 const rows={maybeline:[8360,8360],mario:[1500,1500],brenda:[1520,1520],agronoma:[6384,6384],tecnico:[4408,4408],seguro:[1672,1672],impuestos:[1034,1033.60],telefono:[275,275],internet:[190,190],renta:[900,900],transporte_admin:[200,60],bodega:[500,500],transporte:[1825,1955],alimentacion:[1295,1365],semillas:[1190,1790],refacciones:[1000,1000],riego:[1600,0],eventos:[6000,0]}
 for(const [key,[b,e]] of Object.entries(rows)){draft.partidas[key].presupuesto=String(b);if(e){const id=movements.length+1;movements.push(movement(id,e));draft.asignaciones[id]=key}}
 draft.partidas.transporte_admin.explicacion='Se hizo uso de acuerdo a los días viajados a la oficina.'
 draft.partidas.transporte.explicacion='Hubo un sobregiro debido a que Directora viajó más días a la comunidad'
 draft.partidas.alimentacion.explicacion=draft.partidas.transporte.explicacion
 draft.partidas.semillas.explicacion='Hubo un sobregiro por la compra de peat moss que se presupuestará en noviembre'
 draft.partidas.riego.explicacion='Se presupuestó y se hará el gasto en el siguiente mes';draft.partidas.eventos.explicacion=draft.partidas.riego.explicacion
 return {draft,movements}
}
test('reproduce totales del informe institucional, sin duplicar comisión',()=>{const {draft,movements}=sample();assert.ok(parseMonthlyDraft(draft,movements));const r=calculateMonthly('2026-10',draft,movements);assert.deepEqual(r.advertencias,[]);assert.equal(r.gtq,40808.4);assert.equal(r.tipoCambio,7.44);assert.equal(r.comision,2040.42);assert.equal(r.ejecutado,32912.60);assert.equal(r.diferencia,5855.38);assert.equal(r.saldoAcumulado,14954.92);assert.equal(r.grupos[4].presupuesto,13410);assert.equal(r.grupos[4].ejecutado,6610);assert.equal(r.grupos[4].porcentaje.toFixed(2),'49.29')})
test('movimientos sin clasificar, asignaciones inválidas y doble fuente',()=>{const {draft,movements}=sample();delete draft.asignaciones['1'];assert.ok(calculateMonthly('2026-10',draft,movements).advertencias.length);draft.asignaciones['1']='internet';assert.equal(parseMonthlyDraft(draft,movements),null);draft.asignaciones['1']='transferencia';draft.gtq='40808.40';draft.partidas.internet.manual='190';assert.ok(calculateMonthly('2026-10',draft,movements).advertencias.some(w=>w.includes('solo uno')));assert.ok(calculateMonthly('2026-10',draft,movements).advertencias.some(w=>w.includes('Internet')))})
test('manual justificado y ejecución sin presupuesto',()=>{const {draft,movements}=sample();draft.partidas.otros.manual='12.50';assert.ok(calculateMonthly('2026-10',draft,movements).advertencias.some(w=>w.includes('explica')));draft.partidas.otros.explicacion='Registro previo no digitalizado';const r=calculateMonthly('2026-10',draft,movements);assert.equal(r.grupos[5].items[0].porcentaje,null);assert.equal(r.ejecutado,32925.10)})
test('excel de una sola hoja, sin panel congelado, fórmulas y PDF',async()=>{const {draft,movements}=sample();const r=calculateMonthly('2026-10',draft,movements);const book=institutionalMonthlyWorkbook(r);const bytes=await book.xlsx.writeBuffer();const read=new ExcelJS.Workbook();await read.xlsx.load(bytes);assert.equal(read.worksheets.length,1);const sheet=read.worksheets[0];assert.equal(sheet.views[0].state,'normal');assert.equal(sheet.getCell('C3').value.result,32912.6);assert.equal(sheet.getCell('C6').value.result,14954.92);const pdf=makeInstitutionalMonthlyPdf(r);assert.equal(pdf.subarray(0,5).toString(),'%PDF-');if(process.env.FIN31_PREVIEW){writeFileSync(process.env.FIN31_PREVIEW+'.pdf',pdf);writeFileSync(process.env.FIN31_PREVIEW+'.xlsx',Buffer.from(bytes))}})
