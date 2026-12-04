/** Presentación de los cuatro formatos de Control financiero.
 * Los valores provienen de movimientos reales; no se crean datos de ejemplo.
 * Los cálculos excluyen anulaciones, y el informe mensual excluye traslados internos.
 */
import ExcelJS from 'exceljs'
import { fileURLToPath } from 'node:url'

export type StatementAccount = { id: number; nombre: string; referencia: string | null; tipo: string; saldoInicial: string; administrador?: string; contador?: string; fechaRevision?: string }
export type StatementMovement = {
  id: number; fecha: string; tipo: string; importe: string; descripcion: string;
  referencia: string | null; beneficiario: string | null; categoria: string | null;
  subcuenta: string | null; subcuentaId: number | null; trasladoId: string | null; anuladoEn: string | null
}
export type StatementSubaccount = { id: number; nombre: string; saldoInicial: string; saldoAnterior: string }
export type StatementReport = {
  mes: string; ingresos: string; egresos: string; resultado: string;
  categorias: Array<{ grupo: string; categoria: string; ingresos: string; egresos: string; movimientos: number }>
  movimientos: Array<{ fecha: string; cuenta: string; categoria: string | null; tipo: string; descripcion: string; importe: string }>
}

const cents = (n: number | string) => Math.round(Number(n) * 100)
const amount = (n: number) => Math.round(n) / 100
export const financialMoney = (n: number | string) => `Q ${amount(typeof n === 'number' ? n * 100 : cents(n)).toLocaleString('es-GT', {minimumFractionDigits: 2, maximumFractionDigits: 2})}`
export const monthLabel = (month: string) => {
  const [year, m] = month.split('-').map(Number)
  return new Intl.DateTimeFormat('es-GT', {month: 'long', year: 'numeric', timeZone: 'UTC'}).format(new Date(Date.UTC(year, m - 1, 1))).toUpperCase()
}
export const formatFinancialDate = (date: string) => /^\d{4}-\d{2}-\d{2}$/.test(date) ? `${date.slice(8,10)}/${date.slice(5,7)}/${date.slice(0,4)}` : date
const safe = (value: unknown) => {
  const text = String(value ?? '')
  return /^\s*[=+@\-]/.test(text) ? `'${text}` : text
}
export type StatementRow = StatementMovement & {numero: number; ingreso: number; egreso: number; saldo: number}
export function ledgerStatement(opening: string, records: StatementMovement[]) {
  let balance = cents(opening)
  let incomes = 0, expenses = 0
  const rows: StatementRow[] = []
  // Se contabilizan cronológicamente, no en el orden descendente de la pantalla.
  for (const item of [...records].sort((a,b)=>a.fecha.localeCompare(b.fecha)||a.id-b.id)) {
    if (item.anuladoEn) continue
    const value = cents(item.importe)
    if (item.tipo === 'INGRESO') {balance += value; incomes += value}
    else {balance -= value; expenses += value}
    rows.push({...item, numero: rows.length + 1, ingreso: item.tipo==='INGRESO'?amount(value):0,
      egreso: item.tipo==='EGRESO'?amount(value):0, saldo: amount(balance)})
  }
  return {opening: amount(cents(opening)), rows, ingresos: amount(incomes), egresos: amount(expenses), closing: amount(balance)}
}


/** Columnas del auxiliar médico institucional: cada subcuenta ocupa una columna
 * bajo Ingresos, Egresos y Saldos. Se conservan los movimientos por persona.
 * El orden de los renglones es cronológico y excluye anulaciones.
 * Cinco subcuentas por hoja; las restantes se imprimen en hojas adicionales.
 */
export type MedicalStatementMember = {
  id: number; nombre: string; apertura: number; ingresos: number; egresos: number; saldo: number
}
export type MedicalStatementRow = {
  numero: number; fecha: string; documento: string; descripcion: string;
  ingresos: number[]; egresos: number[]; saldos: number[]
}
export type MedicalStatementGroup = {
  miembros: MedicalStatementMember[]; filas: MedicalStatementRow[];
  ingresos: number; egresos: number; disponible: number; saldoFinal: number
}
export function medicalStatementGroups(subaccounts: StatementSubaccount[], movements: StatementMovement[], size = 5): MedicalStatementGroup[] {
  if (!Number.isInteger(size) || size < 1) throw Error('Tamaño de grupo inválido')
  const rank=(name:string)=>{const i=['vl','maybeline','yamileth','yohan','brenda'].indexOf(name.trim().toLowerCase().split(/\s+/)[0]);return i<0?5:i}
  const ordered = [...subaccounts].sort((a,b)=>rank(a.nombre)-rank(b.nombre)||a.id-b.id)
  const groups: MedicalStatementGroup[] = []
  for(let offset=0;offset<ordered.length;offset+=size) {
    const subs=ordered.slice(offset,offset+size)
    const positions=new Map(subs.map((s,i)=>[s.id,i]))
    const miembros=subs.map(s=>({id:s.id,nombre:s.nombre,apertura:amount(cents(s.saldoAnterior)),ingresos:0,egresos:0,saldo:amount(cents(s.saldoAnterior))}))
    const balances=subs.map(s=>cents(s.saldoAnterior))
    const inputs=movements.filter(m=>!m.anuladoEn&&m.subcuentaId!=null&&positions.has(m.subcuentaId))
      .sort((a,b)=>a.fecha.localeCompare(b.fecha)||a.id-b.id)
    const filas:MedicalStatementRow[]=[]
    // Misma fecha/documento/descripción/tipo y personas distintas: un renglón
    // compartido como en el libro original. Sin documento NO se agrupa.
    const batches:Array<{fecha:string;documento:string;descripcion:string;items:StatementMovement[];members:Set<number>}>=[]
    let last:typeof batches[number]|undefined
    for(const movement of inputs){
      const doc=(movement.referencia??'').trim()
      if(!last || !doc || last.fecha!==movement.fecha || last.documento!==doc || last.descripcion!==movement.descripcion
        || last.items[0].tipo!==movement.tipo || last.items[0].categoria!==movement.categoria || last.members.has(movement.subcuentaId!)) {
        last={fecha:movement.fecha,documento:doc,descripcion:movement.descripcion,items:[],members:new Set<number>()}
        batches.push(last)
      }
      last.items.push(movement);last.members.add(movement.subcuentaId!)
    }
    for(const batch of batches){
      const ingresos=subs.map(()=>0),egresos=subs.map(()=>0)
      for(const movement of batch.items){
        const i=positions.get(movement.subcuentaId!)!
        const money=cents(movement.importe)
        if(movement.tipo==='INGRESO'){balances[i]+=money;ingresos[i]+=amount(money);miembros[i].ingresos+=amount(money)}
        else {balances[i]-=money;egresos[i]+=amount(money);miembros[i].egresos+=amount(money)}
      }
      filas.push({numero:filas.length+1,fecha:batch.fecha,documento:batch.documento,descripcion:batch.descripcion,
        ingresos,egresos,saldos:balances.map(amount)})
    }
    miembros.forEach((m,i)=>{m.saldo=amount(balances[i])})
    const ingresos=amount(Math.round(miembros.reduce((sum,m)=>sum+m.ingresos,0)*100))
    const egresos=amount(Math.round(miembros.reduce((sum,m)=>sum+m.egresos,0)*100))
    const apertura=amount(Math.round(miembros.reduce((sum,m)=>sum+m.apertura,0)*100))
    groups.push({miembros,filas,ingresos,egresos,disponible:amount(cents(apertura)+cents(ingresos)),saldoFinal:amount(cents(apertura)+cents(ingresos)-cents(egresos))})
  }
  return groups
}

const CURRENCY = '#,##0.00;[Red](#,##0.00);–'
const NAVY = '254E6A', PALE = 'EAF1F5', GREY = '566575', BORDER = 'CCD5DB'
function styleTable(sheet: ExcelJS.Worksheet, header: number, columns: number, currencyColumns: number[]) {
  sheet.views = [{state: 'frozen', ySplit: header}]
  sheet.pageSetup = {paperSize: 9, orientation: columns > 7 ? 'landscape':'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0}
  sheet.getRow(header).height = 30
  for (let col=1;col<=columns;col++) { const cell=sheet.getRow(header).getCell(col);cell.font = {bold:true,color:{argb:'FFFFFFFF'},size:10};cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:`FF${NAVY}`}};cell.alignment={vertical:'middle',wrapText:true} }
  for(let row=header+1;row<=sheet.rowCount;row++) {
    sheet.getRow(row).height=23
    for(let col=1;col<=columns;col++) {
      const cell=sheet.getRow(row).getCell(col)
      cell.border={bottom:{style:'hair',color:{argb:`FF${BORDER}`}}}
      cell.alignment={vertical:'middle',wrapText:col<=5}
      if(currencyColumns.includes(col)) {cell.numFmt=CURRENCY;cell.alignment={horizontal:'right',vertical:'middle'}}
      if(row%2===0) cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFF6F9FB'}}
    }
  }
  sheet.autoFilter={from:{row:header,column:1},to:{row:Math.max(header,sheet.rowCount),column:columns}}
  sheet.headerFooter.oddFooter = 'ViviendasLeón · Control financiero · Página &P / &N'
}
function header(sheet: ExcelJS.Worksheet,title:string,month:string,width:number,info:string[]) {
  sheet.mergeCells(1,1,1,width);sheet.getCell('A1').value='VIVIENDASLEÓN'
  sheet.getCell('A1').font={bold:true,size:17,color:{argb:`FF${NAVY}`}}
  sheet.mergeCells(2,1,2,width);sheet.getCell('A2').value=title
  sheet.getCell('A2').font={bold:true,size:14,color:{argb:`FF${NAVY}`}}
  sheet.getRow(2).height=26
  sheet.mergeCells(3,1,3,width);sheet.getCell('A3').value=`PERÍODO: ${monthLabel(month)} · MONEDA: QUETZALES`
  sheet.getCell('A3').font={size:10,color:{argb:`FF${GREY}`}}
  info.forEach((line,i)=>{sheet.mergeCells(4+i,1,4+i,width);sheet.getCell(4+i,1).value=safe(line);sheet.getCell(4+i,1).font={size:10}})
  return 4+info.length
}
function finish(sheet:ExcelJS.Worksheet,label:string,headerRow:number,cols:number,totals:Array<{col:number;value:number}>) {
  const last=sheet.rowCount+1
  sheet.mergeCells(last,1,last,Math.min(...totals.map(t=>t.col))-1)
  sheet.getCell(last,1).value=label
  sheet.getRow(last).font={bold:true,color:{argb:`FF${NAVY}`}}
  totals.forEach(t=>{const c=sheet.getRow(last).getCell(t.col);c.value=t.value;c.numFmt=CURRENCY})
  const sign=last+3
  sheet.getCell(sign,2).value='________________________________'
  sheet.getCell(sign,Math.max(4,cols-1)).value='________________________________'
  sheet.getCell(sign+1,2).value='Responsable'
  sheet.getCell(sign+1,Math.max(4,cols-1)).value='Revisión'
  sheet.pageSetup.printTitlesRow=`1:${headerRow}`
}
/** Reproduce las secciones y el orden del Libro auxiliar de bancos institucional.
 * En lugar de incluir el PDF de referencia (con datos personales), dibuja la
 * plantilla y utiliza EXCLUSIVAMENTE los movimientos autorizados de la API.
 */
export function makeBankLedgerWorkbook(month:string, account:StatementAccount, opening:string, records:StatementMovement[]) {
  const book = new ExcelJS.Workbook()
  book.creator = 'ViviendasLeón · Control financiero'
  const sh = book.addWorksheet('LIBRO AUXILIAR DE BANCOS', {
    pageSetup: { orientation: 'portrait', fitToPage: true, fitToWidth: 1, fitToHeight: 0,
      margins: {left:0.2,right:0.2,top:0.25,bottom:0.25,header:0.1,footer:0.1} },
  })
  const cols = [6,14,23,27,63,16,16,17]
  cols.forEach((width,i) => {sh.getColumn(i+1).width=width})
  const logo = book.addImage({filename: fileURLToPath(new URL('../../../assets/bank-ledger-logo.jpg',import.meta.url)),extension:'jpeg'})
  sh.addImage(logo,{tl:{col:0.25,row:0.45},ext:{width:215,height:43}})
  for(let row=1;row<=4;row++)sh.getRow(row).height=15
  sh.mergeCells('C5:H5');sh.getCell('C5').value='LIBRO AUXILIAR DE BANCOS'
  sh.getCell('C5').font={size:12,bold:true};sh.getCell('C5').alignment={horizontal:'center'}
  for(const [row,label,value] of [
    [6,'CUENTA BANCARIA:',account.nombre],
    [7,'NÚMERO DE CUENTA:',account.referencia||''],
    [8,'MES:',monthLabel(month)],
    [9,'MONEDA:','QUETZALES'],
  ] as Array<[number,string,string]>) {
    sh.mergeCells(row,1,row,2);sh.getCell(row,1).value=label;sh.getCell(row,1).font={bold:true,size:9}
    sh.mergeCells(row,3,row,5);sh.getCell(row,3).value=safe(value);sh.getCell(row,3).font={size:9}
    sh.getRow(row).height=18
  }
  sh.mergeCells('F10:G10');sh.getCell('F10').value='SALDO INICIAL';sh.getCell('F10').font={bold:true,size:9}
  sh.getCell('F10').alignment={horizontal:'right'}
  sh.getCell('H10').value=Number(opening);sh.getCell('H10').numFmt='"Q "#,##0.00;"-Q "#,##0.00;"Q 0.00"'
  sh.getCell('H10').border={top:{style:'thin'},bottom:{style:'thin'},left:{style:'thin'},right:{style:'thin'}}
  sh.getRow(10).height=19
  sh.getRow(11).height=9
  const headerRow=12
  const headers=['NO','FECHA','CHEQUE /\nTRANSFERENCIA','BENEFICIARIO','DESCRIPCIÓN','INGRESO','EGRESO','BALANCE']
  headers.forEach((h,i)=>{const c=sh.getCell(headerRow,i+1);c.value=h;c.font={bold:true,size:9};c.alignment={vertical:'middle',horizontal:i>=5?'center':'left',wrapText:true};c.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFD0D0D0'}};c.border={top:{style:'thin'},bottom:{style:'thin'},left:{style:'thin'},right:{style:'thin'}}})
  sh.getRow(headerRow).height=32
  const data=ledgerStatement(opening,records)
  const count=Math.max(30,data.rows.length)
  const from=headerRow+1
  const fm='"Q "#,##0.00;"-Q "#,##0.00;"Q 0.00"'
  for(let i=0;i<count;i++){
    const row=from+i,r=data.rows[i]
    const cells=[i+1,r?formatFinancialDate(r.fecha):'',r?safe(r.referencia):'',r?safe(r.beneficiario):'',r?safe(r.descripcion):'',r?r.ingreso:null,r?r.egreso:null,null]
    cells.forEach((v,j)=>{const c=sh.getCell(row,j+1);c.value=v;c.font={size:8.5};c.border={top:{style:'hair'},bottom:{style:'hair'},left:{style:'hair'},right:{style:'hair'}};c.alignment={vertical:'middle',wrapText:true,horizontal:j>=5?'right':j===0?'center':'left'};if(j>=5)c.numFmt=fm})
    // Saldo calculado en la hoja, incluyendo renglones vacíos de la plantilla.
    sh.getCell(row,8).value={formula:`H${i===0?10:row-1}+IF(F${row}="",0,F${row})-IF(G${row}="",0,G${row})`,result:r?.saldo??(data.rows.length?data.closing:data.opening)}
    const text=r?.descripcion??''
    const lines=text.split(/\r?\n/).reduce((sum,line)=>sum+Math.max(1,Math.ceil(line.length/59)),0)
    sh.getRow(row).height=r?Math.max(19,lines*14):15
  }
  const end=from+count-1, total=end+1
  sh.mergeCells(total,1,total,5);sh.getCell(total,1).value='TOTALES'
  sh.getCell(total,1).alignment={horizontal:'right'}
  for(const [col,formula,result] of [[6,`SUM(F${from}:F${end})`,data.ingresos],[7,`SUM(G${from}:G${end})`,data.egresos],[8,`H${end}`,data.closing]] as Array<[number,string,number]>) {
    const c=sh.getCell(total,col);c.value={formula,result};c.numFmt=fm
  }
  for(let col=1;col<=8;col++){const c=sh.getCell(total,col);c.font={bold:true,size:9};c.border={top:{style:'medium'},bottom:{style:'thin'}}}
  sh.getRow(total).height=20
  const signatures=total+4
  sh.mergeCells(signatures,2,signatures,4);sh.mergeCells(signatures,6,signatures,8)
  sh.getCell(signatures,2).value='_________________________________';sh.getCell(signatures,6).value='_________________________________'
  sh.getCell(signatures+1,2).value='F. ADMINISTRADOR';sh.getCell(signatures+1,6).value='F. CONTADOR'
  sh.mergeCells(signatures+2,2,signatures+2,4);sh.mergeCells(signatures+2,6,signatures+2,8)
  sh.getCell(signatures+2,2).value=`NOMBRE: ${safe(account.administrador||'______________________')}`;sh.getCell(signatures+2,6).value=`NOMBRE: ${safe(account.contador||'______________________')}`
  sh.mergeCells(signatures+4,2,signatures+4,5);sh.getCell(signatures+4,2).value=`FECHA REVISIÓN: ${account.fechaRevision?formatFinancialDate(account.fechaRevision):'__________________'}`
  for(const r of [signatures,signatures+1,signatures+2,signatures+4]){
    sh.getRow(r).height=18;for(const col of [2,6])sh.getCell(r,col).font={size:9,bold:r===signatures+1}
  }
  sh.pageSetup.printArea=`A1:H${signatures+4}`
  sh.pageSetup.printTitlesRow=`1:${headerRow}`
  return book
}


/** Libro de cuenta médica con la cuadrícula original (4 columnas identificadoras
 * y 5 columnas por cada grupo: Ingresos / Egresos / Saldos).
 * Los nombres de las subcuentas provienen de la base de datos.
 */
export function makeMedicalLedgerWorkbook(month:string, account:StatementAccount, subaccounts:StatementSubaccount[], movements:StatementMovement[]) {
  const book=new ExcelJS.Workbook()
  book.creator='ViviendasLeón · Control financiero'
  const groups=medicalStatementGroups(subaccounts,movements)
  const fm='"Q "#,##0.00;"-Q "#,##0.00;"Q -"'
  for(const [groupIndex,group] of groups.entries()) {
    const sh=book.addWorksheet(groupIndex===0?'CUENTA MÉDICA':`CUENTA MÉDICA ${groupIndex+1}`,{
      pageSetup:{paperSize:1 as ExcelJS.PaperSize,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,
        margins:{left:0.16,right:0.16,top:0.22,bottom:0.24,header:0.08,footer:0.08}},
    })
    ;[4,12,17,58,...Array(15).fill(13)].forEach((width,i)=>{sh.getColumn(i+1).width=width})
    const logo=book.addImage({filename:fileURLToPath(new URL('../../../assets/bank-ledger-logo.jpg',import.meta.url)),extension:'jpeg'})
    sh.addImage(logo,{tl:{col:0.2,row:0.1},ext:{width:295,height:59}})
    for(let i=1;i<=4;i++)sh.getRow(i).height=15
    sh.mergeCells('F5:O5');sh.getCell('F5').value='LIBRO AUXILIAR DE BANCOS'
    sh.getCell('F5').font={bold:true,size:11};sh.getCell('F5').alignment={horizontal:'center'}
    for(const [r,title,value] of [
      [6,'CUENTA BANCARIA:',account.nombre],[7,'NÚMERO DE CUENTA:',account.referencia??''],
      [8,'MES:',monthLabel(month).replace(' DE ',' ')],[9,'MONEDA:','QUETZALES'],
    ] as Array<[number,string,string]>) {
      sh.mergeCells(r,1,r,9);sh.getCell(r,1).value=`${title} ${value}`;sh.getCell(r,1).font={bold:true,italic:true,size:9};sh.getRow(r).height=15
    }
    sh.mergeCells('E10:K10');sh.getCell('E10').value='Saldos Iniciales';sh.getCell('E10').font={bold:true,size:9}
    sh.getCell('E10').alignment={horizontal:'center'}
    for(let i=0;i<5;i++){
      const cell=sh.getRow(10).getCell(15+i)
      if(group.miembros[i])cell.value=group.miembros[i].apertura
      cell.numFmt=fm;cell.font={size:8,bold:true}
      cell.alignment={horizontal:'right'}
    }
    sh.getRow(10).height=21
    sh.getRow(11).height=14
    sh.mergeCells('E11:S11');const movementHeader=sh.getCell('E11');movementHeader.value='MOVIMIENTOS';movementHeader.font={bold:true,size:8};movementHeader.alignment={horizontal:'center',vertical:'middle'};movementHeader.fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFBFBFBF'}};movementHeader.border={top:{style:'thin'},bottom:{style:'thin'},left:{style:'thin'},right:{style:'thin'}}
    const top=12,second=13
    for(const [from,to,label] of [[1,1,'NO.'],[2,2,'FECHA'],[3,3,'TIPO DE DOC'],[4,4,'DESCRIPCIÓN DEL MOVIMIENTO']] as Array<[number,number,string]>) {
      sh.mergeCells(top,from,second,to)
      const c=sh.getRow(top).getCell(from);c.value=label
    }
    for(const [from,to,label] of [[5,9,'Ingresos'],[10,14,'Egresos'],[15,19,'Saldos']] as Array<[number,number,string]>) {
      sh.mergeCells(top,from,top,to);sh.getRow(top).getCell(from).value=label
    }
    for(let section=0;section<3;section++) for(let member=0;member<5;member++){
      sh.getRow(second).getCell(5+section*5+member).value=safe(group.miembros[member]?.nombre??'')
    }
    for(let r=top;r<=second;r++){
      sh.getRow(r).height=r===top?15:17
      for(let col=1;col<=19;col++){
        const cell=sh.getRow(r).getCell(col)
        cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:r===top||col<=4?'FFBFBFBF':['FFD4E2F5','FFFCE3C6','FFDCEAD2','FFEEC5BF','FFFFF0CC'][(col-5)%5]}}
        cell.border={top:{style:'thin'},bottom:{style:'thin'},left:{style:'thin'},right:{style:'thin'}}
        cell.font={bold:true,size:r===top?8.3:8,color:{argb:'FF1D2939'}}
        cell.alignment={horizontal:'center',vertical:'middle',wrapText:true}
      }
    }
    const first=14,count=Math.max(20,group.filas.length)
    for(let i=0;i<count;i++){
      const rowNumber=first+i,row=group.filas[i]
      const values:Array<string|number|null>=[i+1,row?formatFinancialDate(row.fecha):'',row?safe(row.documento):'',row?safe(row.descripcion):'']
      for(let section=0;section<2;section++) for(let m=0;m<5;m++)values.push(row?(section===0?row.ingresos[m]:row.egresos[m])||null:null)
      for(let m=0;m<5;m++) values.push(null)
      values.forEach((v,colIndex)=>{
        const col=colIndex+1,cell=sh.getRow(rowNumber).getCell(col)
        cell.value=v;cell.font={size:8.2,bold:col>=15};cell.alignment={vertical:'middle',wrapText:col<=4,horizontal:col===1?'center':col>=5?'right':'left'}
        cell.border={top:{style:'hair'},bottom:{style:'hair'},left:{style:'hair'},right:{style:'hair'}}
        if(col>=5)cell.numFmt=fm
      })
      for(let m=0;m<5;m++){
        const cell=sh.getRow(rowNumber).getCell(15+m)
        if(group.miembros[m]) {
          const prev=i===0?sh.getRow(10).getCell(15+m).address:sh.getRow(rowNumber-1).getCell(15+m).address
          const inc=sh.getRow(rowNumber).getCell(5+m).address
          const out=sh.getRow(rowNumber).getCell(10+m).address
          cell.value={formula:`${prev}+IF(${inc}="",0,${inc})-IF(${out}="",0,${out})`,result:row?.saldos[m]??group.miembros[m].saldo}
        }
      }
      const description=row?.descripcion??''
      const lines=description.split(/\r?\n/).reduce((n,s)=>n+Math.max(1,Math.ceil(s.length/52)),0)
      sh.getRow(rowNumber).height=row?Math.max(13,lines*11):12
    }
    const total=first+count
    sh.mergeCells(total,1,total,4);sh.getRow(total).getCell(1).value='TOTALES'
    sh.getRow(total).getCell(1).alignment={horizontal:'right'}
    for(let section=0;section<3;section++)for(let m=0;m<5;m++){
      const col=5+section*5+m,cell=sh.getRow(total).getCell(col),member=group.miembros[m]
      if(member){
        const value=section===0?member.ingresos:section===1?member.egresos:member.saldo
        cell.value={formula:section===2?`${sh.getRow(total-1).getCell(col).address}`:
          `SUM(${sh.getRow(first).getCell(col).address}:${sh.getRow(total-1).getCell(col).address})`,result:value}
      }
      cell.numFmt=fm
    }
    for(let col=1;col<=19;col++){
      const cell=sh.getRow(total).getCell(col)
      cell.font={bold:true,size:8};cell.border={top:{style:'medium'},bottom:{style:'thin'}}
    }
    sh.getRow(total).height=21
    const sum=total+2
    for(const [offset,label,val] of [[0,'INGRESOS',group.disponible],[1,'EGRESOS',group.egresos],[2,'SALDO DEL MES',group.saldoFinal]] as Array<[number,string,number]>) {
      sh.getRow(sum+offset).getCell(4).value=label
      sh.getRow(sum+offset).getCell(4).font={bold:true,size:8.5};sh.getRow(sum+offset).getCell(4).alignment={horizontal:'right'}
      sh.mergeCells(sum+offset,5,sum+offset,6)
      sh.getRow(sum+offset).getCell(5).value={formula:offset===0?`SUM(O10:S10)+SUM(E${total}:I${total})`:offset===1?`SUM(J${total}:N${total})`:`E${sum}-E${sum+1}`,result:val}
      sh.getRow(sum+offset).getCell(5).numFmt=fm;sh.getRow(sum+offset).getCell(5).alignment={horizontal:'right'}
    }
    const signatures=sum+6
    sh.mergeCells(signatures,3,signatures,8);sh.getRow(signatures).getCell(3).value='____________________________________'
    sh.mergeCells(signatures,12,signatures,17);sh.getRow(signatures).getCell(12).value='____________________________________'
    for(const r of [signatures+1,signatures+2]){sh.mergeCells(r,3,r,8);sh.mergeCells(r,12,r,17)}
    sh.getRow(signatures+1).getCell(3).value='F. ADMINISTRADOR';sh.getRow(signatures+1).getCell(12).value='F. CONTADOR'
    sh.getRow(signatures+2).getCell(3).value=`NOMBRE: ${account.administrador||'__________________________'}`;sh.getRow(signatures+2).getCell(12).value=`NOMBRE: ${account.contador||'__________________________'}`
    sh.mergeCells(signatures+4,3,signatures+4,8);sh.getRow(signatures+4).getCell(3).value=`FECHA REVISIÓN: ${account.fechaRevision?formatFinancialDate(account.fechaRevision):'__________________________'}`
    for(const r of [signatures,signatures+1,signatures+2,signatures+4])sh.getRow(r).height=18
    sh.pageSetup.printArea=`A1:S${signatures+4}`
    sh.pageSetup.printTitlesRow='1:13'
    sh.views=[{state:'normal',showGridLines:false}]
  }
  return book
}

/** Cuentas analíticas de la liquidación institucional. El código no aparece
 * en el documento de referencia: se deja en blanco, no se inventa. */
export const CASH_EXPENSE_GROUPS = [
  {title:'Gastos Administrativos', accounts:['Internet','Luz y agua','Transporte Administrativo','Equipo de computación']},
  {title:'Adquisiciones de Mobiliario y Equipo', accounts:['Mobiliario y Equipo']},
  {title:'Huerto', accounts:['Transporte','Alimentación','Semillas y pilones']},
  {title:'OTROS', accounts:['Otros gastos']},
]
export const cashMonthLabel=(month:string)=>monthLabel(month).replace(' DE ',' ')
export const cashCategoryName=(group:string,account:string)=>`${group} - ${account}`
export const CASH_EXPENSE_CATEGORIES=CASH_EXPENSE_GROUPS.flatMap(g=>g.accounts.map(a=>cashCategoryName(g.title,a)))
export type CashAccountLine={group:string;label:string;key:string;debe:number;haber:number;kind:'expense'|'balance'|'fund'}
export function cashExpenseKey(row:StatementRow):string {
  if(row.trasladoId) return 'Traslados enviados'
  return row.categoria || 'Sin categoría registrada'
}
export function cashDescription(row:StatementRow):string {
  let category=row.categoria??''
  const description=row.descripcion.trim(),lower=description.toLocaleLowerCase('es')
  if(category && lower.startsWith(category.toLocaleLowerCase('es')))category=''
  else if(CASH_EXPENSE_CATEGORIES.includes(category)){
    const [group,account]=category.split(' - ')
    if(lower.startsWith(account.toLocaleLowerCase('es')))category=group
  }
  return [category,row.beneficiario,description,row.referencia?`Doc. ${row.referencia}`:null].filter(Boolean).join(' - ')
}
export function cashStatement(opening:string,records:StatementMovement[]){
  const result=ledgerStatement(opening,records)
  const expenses=new Map<string,number>()
  for(const r of result.rows.filter(r=>r.tipo==='EGRESO')){
    const key=cashExpenseKey(r)
    expenses.set(key,(expenses.get(key)??0)+cents(r.egreso))
  }
  const lines:CashAccountLine[]=[]
  for(const g of CASH_EXPENSE_GROUPS){
    for(const a of g.accounts){
      const key=cashCategoryName(g.title,a)
      if(g.title==='OTROS'&&!expenses.has(key))continue
      lines.push({group:g.title,label:a,key,debe:amount(expenses.get(key)??0),haber:0,kind:'expense'})
      expenses.delete(key)
    }
  }
  // Nunca se adivina la subcuenta de un registro anterior a la nueva clasificación.
  for(const [key,value] of [...expenses].sort(([a],[b])=>a.localeCompare(b,'es'))){
    lines.push({group:'OTROS',label:key==='Traslados enviados'?key:`${key} (sin desglose)`,key,debe:amount(value),haber:0,kind:'expense'})
  }
  const available=amount(cents(result.opening)+cents(result.ingresos))
  lines.push({group:'OTROS',label:'Efectivo acumulado',key:'',debe:result.closing,haber:0,kind:'balance'})
  lines.push({group:'OTROS',label:'Caja chica',key:'',debe:0,haber:available,kind:'fund'})
  return {...result,available,lines}
}

export function makeCashLedgerWorkbook(month:string,account:StatementAccount,opening:string,records:StatementMovement[]){
  const book=new ExcelJS.Workbook();book.creator='ViviendasLeón · Control financiero'
  book.calcProperties.fullCalcOnLoad=true
  const sh=book.addWorksheet('LIQUIDACIÓN CAJA CHICA',{
    views:[{state:'normal',showGridLines:false}],
    pageSetup:{paperSize:1 as ExcelJS.PaperSize,orientation:'portrait',fitToPage:true,fitToWidth:1,fitToHeight:0,
      margins:{left:0.14,right:0.14,top:0.18,bottom:0.18,header:0.08,footer:0.08}},
  })
  const data=cashStatement(opening,records)
  const expenseIds=new Map(data.lines.filter(l=>l.kind==='expense').map((l,i)=>[l.key,i+1]))
  const fm='"Q "#,##0.00;"-Q "#,##0.00;"Q "-'
  ;[5,15,59,17,17,17,40].forEach((w,i)=>{sh.getColumn(i+1).width=w})
  sh.getColumn(7).hidden=true // Clave analítica para SUMIF; fuera del área de impresión.
  const logo=book.addImage({filename:fileURLToPath(new URL('../../../assets/bank-ledger-logo.jpg',import.meta.url)),extension:'jpeg'})
  sh.addImage(logo,{tl:{col:0.3,row:0.35},ext:{width:230,height:46}})
  const put=(r:number,c:number,value:ExcelJS.CellValue,bold=false,align:ExcelJS.Alignment['horizontal']='left')=>{
    const cell=sh.getCell(r,c);cell.value=value;cell.font={name:'Arial',size:10,bold,color:{argb:'FF000000'}}
    cell.alignment={vertical:'middle',horizontal:align,wrapText:true};return cell
  }
  const border:Partial<ExcelJS.Borders>={top:{style:'thin'},bottom:{style:'thin'},left:{style:'thin'},right:{style:'thin'}}
  const gray:ExcelJS.Fill={type:'pattern',pattern:'solid',fgColor:{argb:'FFB7B7B7'}}
  sh.mergeCells('C3:F3');put(3,3,'LIQUIDACIÓN DE CAJA CHICA',true,'center');sh.getRow(3).height=19
  sh.mergeCells('A5:B5');put(5,1,'PERIODO:',true);put(5,3,cashMonthLabel(month),true)
  sh.mergeCells('A6:B6');put(6,1,'SALDO INICIAL',true);put(6,3,data.opening,true).numFmt=fm
  // Identifica el fondo real cuando hay varias cajas; no reemplaza al período.
  sh.mergeCells('A7:B7');put(7,1,'FONDO:',true);put(7,3,safe(account.nombre))
  const headerRow=9,first=10,count=Math.max(15,data.rows.length),end=first+count-1,total=end+1
  ;['NO','FECHA','NOMBRE /DESCRIPCIÓN','DEBE','HABER','SALDO'].forEach((v,i)=>{const c=put(headerRow,i+1,v,true,'center');c.fill=gray;c.border=border})
  sh.getRow(headerRow).height=23
  sh.getCell(headerRow,7).value='Cuenta analítica'
  let long=false
  for(let i=0;i<count;i++){
    const row=first+i,r=data.rows[i],description=r?cashDescription(r):''
    const values:ExcelJS.CellValue[]=[i+1,r?new Date(`${r.fecha}T00:00:00Z`):null,safe(description),r?.ingreso||null,r?.egreso||null,
      {formula:`ROUND(${i===0?'C6':`F${row-1}`}+D${row}-E${row},2)`,result:r?.saldo??data.closing}]
    values.forEach((v,j)=>{const c=put(row,j+1,v,false,j===0||j===1?'center':j>=3?'right':'left');c.border=border;if(j===1)c.numFmt='dd/mm/yyyy';if(j>=3)c.numFmt=fm})
    if(r?.tipo==='EGRESO')sh.getCell(row,7).value=expenseIds.get(cashExpenseKey(r))!
    const lines=description.split(/\r?\n/).reduce((n,l)=>n+Math.max(1,Math.ceil([...l].reduce((w,c)=>w+(/[MW@%]/.test(c)?1.65:1),0)/49)),0)
    sh.getRow(row).height=Math.max(14,lines*12+2);if(lines>2)long=true
  }
  put(total,3,'TOTAL',true,'center').fill=gray
  for(const [col,formula,result] of [[4,`SUM(D${first}:D${end})`,data.ingresos],[5,`SUM(E${first}:E${end})`,data.egresos],[6,`F${end}`,data.closing]] as Array<[number,string,number]>){const c=put(total,col,{formula,result},true,'right');c.numFmt=fm;c.fill=gray}
  sh.getRow(total).height=17
  const summary=total+3
  sh.mergeCells(summary,1,summary,2);put(summary,1,'CODIGO',true,'center');put(summary,3,'CUENTA',true,'center');put(summary,4,'DEBE',true,'center');put(summary,5,'HABER',true,'center')
  let row=summary+1,group=''
  for(const line of data.lines){
    if(group!==line.group){group=line.group;put(row++,3,group,true)}
    put(row,3,safe(line.label))
    sh.getRow(row).height=Math.max(15,Math.ceil(line.label.length/52)*13+2)
    if(line.kind==='expense'){
      // Identificador local numérico: evita colisiones de nombres y comodines.
      put(row,4,{formula:`SUMIF(G${first}:G${end},${expenseIds.get(line.key)},E${first}:E${end})`,result:line.debe},false,'right').numFmt=fm
    }else if(line.kind==='balance')put(row,4,{formula:`F${total}`,result:line.debe},false,'right').numFmt=fm
    else put(row,5,{formula:`ROUND(C6+D${total},2)`,result:line.haber},false,'right').numFmt=fm
    row++
  }
  for(const col of [4,5]){const letter=col===4?'D':'E';const c=put(row,col,{formula:`SUM(${letter}${summary+1}:${letter}${row-1})`,result:data.available},true,'right');c.numFmt=fm;c.border={top:{style:'thin'},bottom:{style:'double'}}}
  const sign=row+5
  put(sign,3,'_________________________',false,'center')
  put(sign,6,'_________________',false,'center');put(sign+1,3,'F. RESPONSABLE',false,'center');put(sign+1,6,'F. REVISOR',false,'center')
  sh.pageSetup.printArea=`A1:F${sign+1}`
  if(count===15&&!long&&data.lines.length<=12)sh.pageSetup.fitToHeight=1
  return book
}

export function makeLedgerWorkbook(kind:'bancos'|'caja-chica'|'fondos-medicos',month:string,account:StatementAccount,opening:string,records:StatementMovement[],subaccounts:StatementSubaccount[]=[]){
  if(kind==='bancos')return makeBankLedgerWorkbook(month,account,opening,records)
  if(kind==='caja-chica')return makeCashLedgerWorkbook(month,account,opening,records)
  return makeMedicalLedgerWorkbook(month,account,subaccounts,records)
}
export function makeMonthlyWorkbook(report:StatementReport){
  const book=new ExcelJS.Workbook();book.creator='ViviendasLeón · Control financiero'
  const sheet=book.addWorksheet('Informe financiero')
  const h=header(sheet,'INFORME FINANCIERO MENSUAL',report.mes,5,[
    `INGRESOS EXTERNOS: ${financialMoney(report.ingresos)} · EGRESOS EXTERNOS: ${financialMoney(report.egresos)}`,
    `DIFERENCIA DEL MES: ${financialMoney(report.resultado)}`,
    'PRESUPUESTO: sin registrar · Los porcentajes se calcularán al incorporar presupuestos.',
  ])
  sheet.addRow(['Cuenta / rubro','Presupuesto (Q)','Ejecutado (Q)','% ejecución','Explicación'])
  for(const row of report.categorias.filter(x=>Number(x.egresos)>0)) sheet.addRow([safe(row.categoria),null,Number(row.egresos),null,''])
  sheet.columns=[{width:48},{width:22},{width:22},{width:20},{width:67}];styleTable(sheet,h,5,[2,3]);finish(sheet,'TOTAL EJECUTADO',h,5,[{col:3,value:Number(report.egresos)}])
  const movements=book.addWorksheet('Detalle de movimientos')
  const mh=header(movements,'MOVIMIENTOS DEL MES',report.mes,6,['No incluye transferencias entre cuentas ni movimientos anulados.'])
  movements.addRow(['Fecha','Cuenta','Categoría','Tipo','Descripción','Importe Q'])
  report.movimientos.forEach(m=>movements.addRow([formatFinancialDate(m.fecha),safe(m.cuenta),safe(m.categoria),m.tipo,safe(m.descripcion),Number(m.importe)]))
  movements.columns=[{width:14},{width:30},{width:34},{width:16},{width:62},{width:22}];styleTable(movements,mh,6,[6])
  return book
}
