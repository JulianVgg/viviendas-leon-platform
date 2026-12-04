import {test} from 'node:test'
import assert from 'node:assert/strict'
import {spawnSync} from 'node:child_process'
import {fileURLToPath} from 'node:url'
import {readFileSync} from 'node:fs'
import ts from 'typescript'
import ExcelJS from 'exceljs'
import {emptyMonthlyDraft,applyMonthlyAssignments,inferMonthlyAssignment,useLinkedDollars,parseMonthlyDraft,calculateMonthly,validMonthlyAssignment} from '../dist/modules/finance/finance.monthly.js'
import {makeBankLedgerWorkbook,ledgerStatement} from '../dist/modules/finance/finance.statements.js'
import {makeBankLedgerPdf} from '../dist/modules/finance/finance.statement-pdf.js'
const movement=(id,importe,extra={})=>({id,importe:String(importe),tipo:'EGRESO',fecha:'2026-10-01',cuenta:'Prueba',tipoCuenta:'BANCO',categoria:'Servicios profesionales',descripcion:'Prueba',...extra})
test('asignación explícita de origen gana sobre selección anterior del borrador',()=>{
 const d=emptyMonthlyDraft();d.asignaciones[1]='mario'
 const m=[movement(1,4408,{beneficiario:'Yohan',partidaInforme:'tecnico'})]
 applyMonthlyAssignments(d,m);assert.equal(d.asignaciones[1],'tecnico')
 const parsed=parseMonthlyDraft({...d,asignaciones:{1:'mario'}},m);assert.equal(parsed.asignaciones[1],'tecnico')
 assert.equal(calculateMonthly('2026-10',d,m).ejecutado,4408)
})
test('inferencia conservadora: categorías exactas y beneficiarios conocidos, sin adivinar por importe',()=>{
 assert.equal(inferMonthlyAssignment(movement(1,4408,{beneficiario:'Yohan'})),'tecnico')
 assert.equal(inferMonthlyAssignment(movement(2,190,{categoria:'Gastos Administrativos - Internet',tipoCuenta:'CAJA_CHICA'})),'internet')
 assert.equal(inferMonthlyAssignment(movement(3,190,{categoria:'Gastos Administrativos - Luz y agua',tipoCuenta:'CAJA_CHICA'})),'')
 assert.equal(inferMonthlyAssignment(movement(4,4408,{categoria:'Gastos administrativos'})),'')
 assert.equal(inferMonthlyAssignment(movement(5,290,{tipoCuenta:'FONDO_MEDICO'})),'excluir')
 assert.equal(inferMonthlyAssignment(movement(6,100,{tipoCuenta:'FONDO_MEDICO',partidaInforme:'seguro'})),'seguro')
 assert.equal(inferMonthlyAssignment(movement(7,40808.4,{tipo:'INGRESO',categoria:'Transferencias recibidas'})),'')
 assert.equal(validMonthlyAssignment('INGRESO','tecnico'),false)
})
test('USD y GTQ se agregan desde transferencias VL registradas, tipo de cambio ponderado y comisión sin duplicidad',()=>{
 const d=emptyMonthlyDraft();Object.assign(d,{saldoAnterior:'9099.54',elaborado:'Contadora',aprobado:'Dirección',revisado:'Revisor'})
 const m=[movement(1,7440,{tipo:'INGRESO',partidaInforme:'transferencia',importeUsd:'1000'}),movement(2,33368.4,{tipo:'INGRESO',partidaInforme:'transferencia',importeUsd:'4485'}),movement(3,4408,{partidaInforme:'tecnico'}),movement(4,2040.42,{partidaInforme:'comision'}),movement(5,1540,{tipoCuenta:'FONDO_MEDICO',partidaInforme:'excluir'})]
 applyMonthlyAssignments(d,m);assert.equal(useLinkedDollars(d,m),true);assert.equal(d.usd,'5485.00')
 const r=calculateMonthly('2026-10',d,m);assert.deepEqual(r.advertencias,[]);assert.equal(r.gtq,40808.4);assert.equal(r.usd,5485);assert.equal(r.tipoCambio,7.44);assert.equal(r.comision,2040.42);assert.equal(r.ejecutado,4408);assert.equal(r.diferencia,34359.98)
 const historical=[...m,movement(6,100,{tipo:'INGRESO',partidaInforme:'transferencia'})];applyMonthlyAssignments(d,historical);assert.equal(useLinkedDollars(d,historical),false)
})
test('Bancos Excel y PDF incluyen referencia de movimiento y datos de firmas',async()=>{
 const a={id:1,tipo:'BANCO',nombre:'Banco de prueba',referencia:'000-123',saldoInicial:'1000',administrador:'Admin de prueba',contador:'Contador de prueba',fechaRevision:'2026-11-03'}
 const m=[{...movement(1,100,{tipo:'INGRESO'}),referencia:'N/C 12345',beneficiario:'Prueba',subcuenta:null,subcuentaId:null,trasladoId:null,anuladoEn:null},{...movement(2,50),referencia:'N/D 67890',beneficiario:'Prueba',subcuenta:null,subcuentaId:null,trasladoId:'id',anuladoEn:null}]
 assert.equal(ledgerStatement('1000',m).closing,1050)
 const wb=makeBankLedgerWorkbook('2026-10',a,'1000',m),read=new ExcelJS.Workbook();await read.xlsx.load(await wb.xlsx.writeBuffer());const sh=read.worksheets[0];assert.equal(sh.getCell('C7').value,'000-123');assert.equal(sh.getCell('C13').value,'N/C 12345');assert.equal(sh.getCell('C14').value,'N/D 67890');assert.equal(sh.getCell('B49').value,'NOMBRE: Admin de prueba');assert.equal(sh.getCell('F49').value,'NOMBRE: Contador de prueba');assert.equal(sh.getCell('B51').value,'FECHA REVISIÓN: 03/11/2026')
 const pdf=makeBankLedgerPdf('2026-10',a,'1000',m).toString('latin1');for(const label of ['N/C 12345','N/D 67890','000-123','Admin de prueba','Contador de prueba','03/11/2026'])assert.ok(pdf.includes(label),label)
})
test('fechas dd/mm/aaaa conservan ISO y validan días reales',async()=>{
 const source=readFileSync(new URL('../../web/src/app/lib/displayDate.ts',import.meta.url),'utf8')
 const js=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022}}).outputText
 const {displayDate,parseDisplayDate,todayISO}=await import(`data:text/javascript;base64,${Buffer.from(js).toString('base64')}`)
 assert.equal(displayDate('2026-12-04'),'04/12/2026');assert.equal(displayDate('2026-12-04T00:00:00Z'),'04/12/2026');assert.equal(parseDisplayDate('04/12/2026'),'2026-12-04');assert.equal(parseDisplayDate('31/02/2026'),null);assert.equal(parseDisplayDate('29/02/2024'),'2024-02-29');assert.match(todayISO(),/^\d{4}-\d{2}-\d{2}$/)
})
test('reinicio local bloquea producción y URL remota antes de conectar',()=>{
 const script=fileURLToPath(new URL('../scripts/reset-finance-local.mjs',import.meta.url));const cwd=fileURLToPath(new URL('..',import.meta.url))
 const remote=spawnSync(process.execPath,[script,'--execute'],{cwd,env:{...process.env,NODE_ENV:'development',DATABASE_URL:'postgresql://test:test@db.example.invalid:5432/railway'},encoding:'utf8'});assert.equal(remote.status,1);assert.match(remote.stderr,/PostgreSQL local|producción\/Railway/)
 const prod=spawnSync(process.execPath,[script,'--execute'],{cwd,env:{...process.env,NODE_ENV:'production',DATABASE_URL:'postgresql://test:test@127.0.0.1:5432/test'},encoding:'utf8'});assert.equal(prod.status,1);assert.match(prod.stderr,/prohibido/)
})
