import ExcelJS from 'exceljs'
import { validAmount, textField } from './finance.rules.js'

// Las partidas y su orden corresponden al informe institucional, no a los importes de ejemplo.
export const MONTHLY_GROUPS = [
  {label:'Servicios Profesionales', rows:[['maybeline','Maybeline Chavajay'],['mario','Mario Cano'],['brenda','Brenda Sahon'],['agronoma','Ingeniera Agrónoma'],['tecnico','Tecnico Agronomo'],['seguro','Seguro Médico']]},
  {label:'Gastos Legales, impuestos y comisión', rows:[['abogada','Honorarios abogada'],['impuestos','Impuesto por pago de honorarios y/o Salario Maybeline, Brenda, Yamileth, Alian']]},
  {label:'Gastos Administrativos', rows:[['telefono','Teléfono (Maybeline)'],['internet','Internet'],['renta','Renta y Energía Eléctrica'],['transporte_admin','Transporte Administrativo'],['papeleria','Papeleria y Utiles'],['suministros','Suministros'],['identificacion','Identificación del Personal']]},
  {label:'Adquisiciones de Mobiliario y Equipo', rows:[['muebles','Muebles'],['computo','Servicio de Computo, antivirus y office para computadoras, mouse'],['bocina','Bocina']]},
  {label:'Huerto', rows:[['bodega','Alquiler de bodega'],['transporte','Transporte'],['transporte_materiales','Transporte de materiales'],['alimentacion','Alimentación'],['materiales','Materiales de huerto'],['semillas','Semillas , Pilones y Lombrices'],['agua','Materiales para sistema de captación de agua'],['soporte','Material soporte técnico'],['refacciones','Refacciones'],['fotos','Fotografías'],['depreciacion','Depreciacion de vehiculo'],['vehiculo','Mantenimiento Vehículo'],['riego','Sistema de Riego'],['eventos','Inauguración/Clausura']]},
  {label:'', rows:[['otros','OTROS GASTOS']]},
] as const
const keys = new Set<string>(MONTHLY_GROUPS.flatMap(g=>g.rows.map(r=>r[0])))
// Only unambiguous existing classifications are inferred. Ambiguous expenses
// require one explicit selection at registration, never a guess from the amount.
export const MONTHLY_CATEGORY_MAP: Record<string,string> = {
  'Gastos Administrativos - Internet':'internet',
  'Gastos Administrativos - Transporte Administrativo':'transporte_admin',
  'Huerto - Transporte':'transporte','Huerto - Alimentación':'alimentacion',
  'Huerto - Semillas y pilones':'semillas',
  'OTROS - Otros gastos':'otros','Otros gastos':'otros',
}
export const MONTHLY_BENEFICIARY_MAP: Record<string,string> = {
  'maybeline chavajay':'maybeline','mario cano':'mario','brenda sahon':'brenda',
  'brenda sahon matzar':'brenda','yamileth':'agronoma','yohan':'tecnico',
  'ingeniera agrónoma':'agronoma','técnico agrónomo':'tecnico','tecnico agronomo':'tecnico',
}
export function validMonthlyAssignment(tipo:string,key:string):boolean {
  return key==='excluir'||(tipo==='INGRESO'?key==='transferencia':tipo==='EGRESO'&&(key==='comision'||keys.has(key)))
}
export function inferMonthlyAssignment(m:{tipo:string;tipoCuenta?:string;categoria:string|null;beneficiario?:string|null;partidaInforme?:string|null}):string {
  if(m.partidaInforme&&validMonthlyAssignment(m.tipo,m.partidaInforme))return m.partidaInforme
  if(m.tipoCuenta==='FONDO_MEDICO')return 'excluir'
  if(m.tipo==='INGRESO')return m.categoria==='Intereses bancarios'?'excluir':''
  if(m.categoria==='Servicios profesionales')return MONTHLY_BENEFICIARY_MAP[(m.beneficiario??'').trim().toLowerCase()]??''
  return MONTHLY_CATEGORY_MAP[m.categoria??'']??''
}
export function applyMonthlyAssignments(draft:MonthlyDraft,movements:MonthlyMovement[]) {
  for(const m of movements){
    const inferred=inferMonthlyAssignment(m)
    if(m.partidaInforme||(!draft.asignaciones[m.id]&&inferred))draft.asignaciones[m.id]=inferred
  }
  return draft
}
export type MonthlyMovement={id:number;fecha:string;cuenta:string;categoria:string|null;tipo:string;descripcion:string;importe:string;tipoCuenta?:string;beneficiario?:string|null;partidaInforme?:string|null;importeUsd?:string|null}
export type MonthlyDraft={usd:string;gtq:string;saldoAnterior:string;elaborado:string;aprobado:string;revisado:string;partidas:Record<string,{presupuesto:string;manual:string;explicacion:string}>;asignaciones:Record<string,string>}
/** USD captured at source, not retyped. For old transfers lacking USD retain the explicit historical input. */
export function useLinkedDollars(draft:MonthlyDraft,movements:MonthlyMovement[]):boolean {
  const transfers=movements.filter(m=>draft.asignaciones[m.id]==='transferencia')
  if(!transfers.length||!transfers.every(m=>m.importeUsd&&validAmount(m.importeUsd)))return false
  draft.usd=(transfers.reduce((s,m)=>s+cent(m.importeUsd!),0)/100).toFixed(2)
  return true
}
export function emptyMonthlyDraft():MonthlyDraft {
  return {usd:'',gtq:'',saldoAnterior:'',elaborado:'',aprobado:'',revisado:'',partidas:Object.fromEntries([...keys].map(k=>[k,{presupuesto:'0',manual:'',explicacion:''}])),asignaciones:{}}
}
const money=(v:unknown,optional=false,signed=false):string|null=>{
  if(optional&&v==='')return ''
  if(signed&&typeof v==='string'&&v.startsWith('-')&&validAmount(v.slice(1),true))return v
  return typeof v==='string'&&validAmount(v,true)?v:null
}
const cent=(v:string|number)=>Math.round(Number(v||0)*100)
const unit=(v:number)=>v/100
const object=(v:unknown):v is Record<string,unknown>=>!!v&&typeof v==='object'&&!Array.isArray(v)
export function parseMonthlyDraft(value:unknown,movements:MonthlyMovement[]):MonthlyDraft|null {
  if(!object(value)||!object(value.partidas)||!object(value.asignaciones))return null
  const draft=emptyMonthlyDraft()
  for(const k of ['usd','gtq','saldoAnterior'] as const){const v=money(value[k],true,k==='saldoAnterior');if(v===null)return null;draft[k]=v}
  for(const k of ['elaborado','aprobado','revisado'] as const){const v=textField(value[k],120);if(v===null)return null;draft[k]=v}
  if(Object.keys(value.partidas).length!==keys.size)return null
  for(const k of keys){const row=value.partidas[k];if(!object(row))return null;const presupuesto=money(row.presupuesto),manual=money(row.manual,true),explicacion=textField(row.explicacion,500);if(presupuesto===null||manual===null||explicacion===null)return null;draft.partidas[k]={presupuesto,manual,explicacion}}
  const byId=new Map(movements.map(m=>[String(m.id),m]))
  for(const [id,k] of Object.entries(value.asignaciones)){
    const m=byId.get(id);if(!m||typeof k!=='string'||!(k==='excluir'||(m.tipo==='INGRESO'?k==='transferencia':k==='comision'||keys.has(k))))return null
    draft.asignaciones[id]=k
  }
  return applyMonthlyAssignments(draft,movements)
}
export function calculateMonthly(month:string,draft:MonthlyDraft,movements:MonthlyMovement[]){
  const sum=new Map<string,number>();let pending=0
  for(const m of movements){const k=draft.asignaciones[String(m.id)];if(!k){pending++;continue}if(k!=='excluir')sum.set(k,(sum.get(k)||0)+cent(m.importe))}
  const warnings:string[]=[]
  if(pending)warnings.push(`${pending} movimiento(s) sin clasificar.`)
  const linkedTransfer=sum.get('transferencia')||0
  if(linkedTransfer&&draft.gtq!=='')warnings.push('La transferencia en quetzales tiene un importe manual y movimientos vinculados. Usa solo uno.')
  if(!linkedTransfer&&draft.gtq===''&&cent(draft.usd)>0)warnings.push('Registra la transferencia VL en Bancos y clasifícala como transferencia recibida VL.')
  if(draft.usd==='')warnings.push('Indica los dólares recibidos.')
  if(draft.saldoAnterior==='')warnings.push('Indica el saldo acumulado anterior.')
  if(!draft.elaborado||!draft.aprobado||!draft.revisado)warnings.push('Completa los tres responsables del informe.')
  const received=linkedTransfer||cent(draft.gtq),usd=cent(draft.usd)
  if((usd===0)!==(received===0))warnings.push('Revisa la correspondencia de dólares y quetzales recibidos.')
  const commission=Math.round(received*0.05)
  const registeredCommission=sum.get('comision')||0
  if(registeredCommission&&registeredCommission!==commission)warnings.push('La comisión registrada no coincide con el 5 % calculado. Revisa su clasificación e importe.')
  const rows=MONTHLY_GROUPS.map(g=>{
    const items=g.rows.map(([key,label])=>{
      const p=draft.partidas[key];const linked=sum.get(key)||0
      if(linked&&p.manual!=='')warnings.push(`${label}: usa el importe vinculado o el manual, no ambos.`)
      if(cent(p.manual)>0&&!p.explicacion)warnings.push(`${label}: explica el importe manual.`)
      const budget=cent(p.presupuesto),executed=linked||cent(p.manual)
      return {key,label,presupuesto:unit(budget),ejecutado:unit(executed),vinculado:unit(linked),porcentaje:budget?executed/budget*100:executed?null:0,explicacion:p.explicacion}
    })
    const budget=items.reduce((s,r)=>s+cent(r.presupuesto),0),executed=items.reduce((s,r)=>s+cent(r.ejecutado),0)
    return {label:g.label,items,presupuesto:unit(budget),ejecutado:unit(executed),porcentaje:budget?executed/budget*100:executed?null:0}
  })
  const executed=rows.reduce((s,r)=>s+cent(r.ejecutado),0),difference=received-executed-commission
  return {mes:month,usd:unit(usd),gtq:unit(received),tipoCambio:usd?received/usd:0,comision:unit(commission),comisionRegistrada:unit(registeredCommission),ejecutado:unit(executed),diferencia:unit(difference),saldoAnterior:unit(cent(draft.saldoAnterior)),saldoAcumulado:unit(cent(draft.saldoAnterior)+difference),grupos:rows,advertencias:warnings,elaborado:draft.elaborado,aprobado:draft.aprobado,revisado:draft.revisado}
}
export type InstitutionalMonthly=ReturnType<typeof calculateMonthly>
const labelMonth=(month:string)=>new Intl.DateTimeFormat('es-GT',{month:'long',year:'numeric',timeZone:'UTC'}).format(new Date(`${month}-01T12:00:00Z`)).replace(' de ',' ').toUpperCase()
export const monthlySummaryLabels=(month:string)=>{const name=labelMonth(month).split(' ')[0].toLowerCase();return [`Transferencia recibida ${name} VL`,'(-) Ejecución Presupuestaria',`(-) Comisión Mario del 5% VL mes ${name}`,'Diferencia del mes','Saldo Acumulado']}
export function institutionalMonthlyWorkbook(report:InstitutionalMonthly){
  const book=new ExcelJS.Workbook();book.creator='ViviendasLeón'
  const sheet=book.addWorksheet('Informe financiero',{views:[{state:'normal',showGridLines:false}],pageSetup:{paperSize:1 as ExcelJS.PaperSize,orientation:'portrait',fitToPage:true,fitToWidth:1,fitToHeight:0,margins:{left:0.18,right:0.18,top:0.2,bottom:0.2,header:0,footer:0}}})
  sheet.columns=[{width:40},{width:16},{width:16},{width:17},{width:72}]
  const q='"Q"#,##0.00;[Red]-"Q"#,##0.00;"Q"0.00', dollars='"$"#,##0.00',percent='0.00'
  const fill=(cell:ExcelJS.Cell,argb:string)=>{cell.fill={type:'pattern',pattern:'solid',fgColor:{argb}}}
  const put=(row:number,col:number,value:ExcelJS.CellValue)=>{sheet.getCell(row,col).value=value}
  sheet.addRow([`MES: ${labelMonth(report.mes)}`,'Dólares','Quetzales','Tipo de Cambio']);sheet.getRow(1).font={bold:true,color:{argb:'FF000000'}};sheet.getCell('A1').font={bold:true,color:{argb:'FFCC0000'}}
  const labels=monthlySummaryLabels(report.mes)
  sheet.addRow([labels[0],report.usd,report.gtq,{formula:'IF(B2=0,0,C2/B2)',result:report.tipoCambio}]);sheet.getCell('B2').numFmt=dollars;sheet.getCell('D2').numFmt='0.00'
  sheet.addRow([labels[1],null,report.ejecutado]);sheet.addRow([labels[2],null,{formula:'ROUND(C2*5%,2)',result:report.comision}]);sheet.addRow([labels[3],null,{formula:'C2-C3-C4',result:report.diferencia}]);sheet.addRow([labels[4],null,{formula:`ROUND(C5+(${report.saldoAnterior}),2)`,result:report.saldoAcumulado}]);
  for(let i=2;i<=6;i++){sheet.getCell(i,3).numFmt=q;if(i>=5)sheet.getRow(i).font={bold:true}}
  sheet.addRow([]);sheet.addRow([]);for(let i=1;i<=5;i++)fill(sheet.getCell(8,i),'FFFF9900')
  sheet.addRow(['Accounting','Presupuesto','Ejecutado','% de Ejecución','Explicación a la Ejecución presupuestaria']);sheet.getRow(9).font={bold:true};for(let i=1;i<=5;i++)fill(sheet.getCell(9,i),'FFD9D9D9')
  const groups:number[]=[]
  for(const group of report.grupos){
    const parent=group.label?sheet.addRow([group.label]).number:null
    for(const p of group.items){const row=sheet.addRow([p.label,p.presupuesto,p.ejecutado,null,p.explicacion]);const n=row.number;put(n,4,{formula:`IF(B${n}=0,IF(C${n}=0,0,"N/A"),C${n}/B${n}*100)`,result:p.porcentaje??'N/A'});row.height=Math.max(15,Math.ceil(p.label.length/39)*12+3,Math.ceil(p.explicacion.length/70)*12+3);if(!parent){groups.push(n);row.font={bold:true}}}
    if(parent){groups.push(parent);const end=sheet.rowCount;put(parent,2,{formula:`SUM(B${parent+1}:B${end})`,result:group.presupuesto});put(parent,3,{formula:`SUM(C${parent+1}:C${end})`,result:group.ejecutado});put(parent,4,{formula:`IF(B${parent}=0,IF(C${parent}=0,0,"N/A"),C${parent}/B${parent}*100)`,result:group.porcentaje??'N/A'});sheet.getRow(parent).font={bold:true};sheet.getRow(parent).height=16}
  }
  put(3,3,{formula:`SUM(${groups.map(n=>`C${n}`).join(',')})`,result:report.ejecutado})
  for(let r=10;r<=sheet.rowCount;r++){for(let c=1;c<=5;c++){const cell=sheet.getCell(r,c);cell.alignment={vertical:'middle',wrapText:true,horizontal:c>=2&&c<=4?'right':'left'};if(c===2||c===3)cell.numFmt=q;if(c===4)cell.numFmt=percent;if(groups.includes(r))fill(cell,'FFD9D9D9');if(c===3||c===5)fill(cell,'FFB7B7B7')}}
  for(const [role,name] of [['Elaborado por:',report.elaborado],['Aprobado por:',report.aprobado],['Revisado por:',report.revisado]]){sheet.addRow([]);const row=sheet.addRow([role]);row.height=30;sheet.mergeCells(row.number,2,row.number,4);sheet.getCell(row.number,2).border={bottom:{style:'thin'}};const n=sheet.addRow([null,name]);sheet.mergeCells(n.number,2,n.number,4);n.height=18}
  sheet.eachRow(row=>row.eachCell({includeEmpty:true},cell=>{cell.font={name:'Arial',size:10,...cell.font}}))
  sheet.pageSetup.printArea=`A1:E${sheet.rowCount}`;book.calcProperties.fullCalcOnLoad=true
  return book
}
