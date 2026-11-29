/** Presentación de los cuatro formatos de Control financiero.
 * Los valores provienen de movimientos reales; no se crean datos de ejemplo.
 * Los cálculos excluyen anulaciones, y el informe mensual excluye traslados internos.
 */
import ExcelJS from 'exceljs'
import { fileURLToPath } from 'node:url'

export type StatementAccount = { id: number; nombre: string; referencia: string | null; tipo: string; saldoInicial: string }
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
  const ordered = [...subaccounts].sort((a,b)=>
    (a.nombre.trim().toUpperCase()==='VL'?0:1)-(b.nombre.trim().toUpperCase()==='VL'?0:1)
    || a.nombre.localeCompare(b.nombre,'es') || a.id-b.id)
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
    groups.push({miembros,filas,ingresos,egresos,disponible:apertura+ingresos,saldoFinal:apertura+ingresos-egresos})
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
  sh.getCell(signatures+2,2).value='NOMBRE: ______________________';sh.getCell(signatures+2,6).value='NOMBRE: ______________________'
  sh.getCell(signatures+4,2).value='FECHA REVISIÓN: __________________'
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
  const fm='"Q "#,##0.00;"-Q "#,##0.00;"Q 0.00"'
  for(const [groupIndex,group] of groups.entries()) {
    const sh=book.addWorksheet(groupIndex===0?'CUENTA MÉDICA':`CUENTA MÉDICA ${groupIndex+1}`,{
      pageSetup:{paperSize:1 as ExcelJS.PaperSize,orientation:'landscape',fitToPage:true,fitToWidth:1,fitToHeight:0,
        margins:{left:0.16,right:0.16,top:0.22,bottom:0.24,header:0.08,footer:0.08}},
    })
    ;[6,14,20,54,...Array(15).fill(15)].forEach((width,i)=>{sh.getColumn(i+1).width=width})
    const logo=book.addImage({filename:fileURLToPath(new URL('../../../assets/bank-ledger-logo.jpg',import.meta.url)),extension:'jpeg'})
    sh.addImage(logo,{tl:{col:0.2,row:0.1},ext:{width:195,height:40}})
    for(let i=1;i<=4;i++)sh.getRow(i).height=15
    sh.mergeCells('D5:S5');sh.getCell('D5').value='LIBRO AUXILIAR DE BANCOS'
    sh.getCell('D5').font={bold:true,size:11};sh.getCell('D5').alignment={horizontal:'center'}
    for(const [r,title,value] of [
      [6,'CUENTA BANCARIA:',account.nombre],[7,'NÚMERO DE CUENTA:',account.referencia??''],
      [8,'MES:',monthLabel(month)],[9,'MONEDA:','QUETZALES'],
    ] as Array<[number,string,string]>) {
      sh.mergeCells(r,1,r,2);sh.getCell(r,1).value=title;sh.getCell(r,1).font={bold:true,size:9}
      sh.mergeCells(r,3,r,9);sh.getCell(r,3).value=safe(value);sh.getCell(r,3).font={size:9};sh.getRow(r).height=16
    }
    sh.mergeCells('L10:N10');sh.getCell('L10').value='Saldos Iniciales';sh.getCell('L10').font={bold:true,size:9}
    sh.getCell('L10').alignment={horizontal:'right'}
    for(let i=0;i<5;i++){
      const cell=sh.getRow(10).getCell(15+i)
      if(group.miembros[i])cell.value=group.miembros[i].apertura
      cell.numFmt=fm;cell.font={size:8,bold:true}
      cell.alignment={horizontal:'right'}
    }
    sh.getRow(10).height=21
    sh.getRow(11).height=7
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
      sh.getRow(r).height=r===top?20:32
      for(let col=1;col<=19;col++){
        const cell=sh.getRow(r).getCell(col)
        cell.fill={type:'pattern',pattern:'solid',fgColor:{argb:r===top?'FFD9D9D9':col<=4?'FFD9D9D9':col<=9?'FFD6E3F0':col<=14?'FFF8ECD4':'FFF1F1F1'}}
        cell.border={top:{style:'thin'},bottom:{style:'thin'},left:{style:'thin'},right:{style:'thin'}}
        cell.font={bold:true,size:r===top?8.3:8,color:{argb:'FF1D2939'}}
        cell.alignment={horizontal:'center',vertical:'middle',wrapText:true}
      }
    }
    const first=14,count=Math.max(20,group.filas.length)
    for(let i=0;i<count;i++){
      const rowNumber=first+i,row=group.filas[i]
      const values:Array<string|number|null>=[i+1,row?formatFinancialDate(row.fecha):'',row?safe(row.documento):'',row?safe(row.descripcion):'']
      for(let section=0;section<2;section++) for(let m=0;m<5;m++)values.push(row?(section===0?row.ingresos[m]:row.egresos[m])??null:null)
      for(let m=0;m<5;m++) values.push(null)
      values.forEach((v,colIndex)=>{
        const col=colIndex+1,cell=sh.getRow(rowNumber).getCell(col)
        cell.value=v;cell.font={size:8.2};cell.alignment={vertical:'middle',wrapText:col<=4,horizontal:col===1?'center':col>=5?'right':'left'}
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
      sh.getRow(rowNumber).height=row?Math.max(17,lines*13):14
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
      sh.mergeCells(sum+offset,12,sum+offset,15);sh.getRow(sum+offset).getCell(12).value=label
      sh.getRow(sum+offset).getCell(12).font={bold:true,size:8.5}
      sh.getRow(sum+offset).getCell(16).value=val
      sh.getRow(sum+offset).getCell(16).numFmt=fm
    }
    const signatures=sum+6
    sh.mergeCells(signatures,3,signatures,8);sh.getRow(signatures).getCell(3).value='____________________________________'
    sh.mergeCells(signatures,12,signatures,17);sh.getRow(signatures).getCell(12).value='____________________________________'
    sh.getRow(signatures+1).getCell(3).value='F. ADMINISTRADOR';sh.getRow(signatures+1).getCell(12).value='F. CONTADOR'
    sh.getRow(signatures+2).getCell(3).value='NOMBRE: __________________________';sh.getRow(signatures+2).getCell(12).value='NOMBRE: __________________________'
    sh.getRow(signatures+4).getCell(3).value='FECHA REVISIÓN: __________________________'
    for(const r of [signatures,signatures+1,signatures+2,signatures+4])sh.getRow(r).height=18
    sh.pageSetup.printArea=`A1:S${signatures+4}`
    sh.pageSetup.printTitlesRow='1:13'
    sh.headerFooter.oddFooter='Control de cuenta médica · Página &P de &N'
    sh.views=[{state:'frozen',ySplit:13,xSplit:4}]
  }
  return book
}

export function makeLedgerWorkbook(kind:'bancos'|'caja-chica'|'fondos-medicos',month:string,account:StatementAccount,opening:string,records:StatementMovement[],subaccounts:StatementSubaccount[]=[]){
  const book=new ExcelJS.Workbook();book.creator='ViviendasLeón · Control financiero'
  const result=ledgerStatement(opening,records)
  if(kind==='bancos') {
    return makeBankLedgerWorkbook(month,account,opening,records)
  } else if (kind==='caja-chica') {
    const sheet=book.addWorksheet('Liquidación caja chica')
    const h=header(sheet,'LIQUIDACIÓN DE CAJA CHICA',month,6,[`FONDO: ${account.nombre}`,`SALDO INICIAL: ${financialMoney(result.opening)}`])
    sheet.addRow(['No.','Fecha','Nombre / descripción','Debe (Q)','Haber (Q)','Saldo (Q)'])
    result.rows.forEach(r=>sheet.addRow([r.numero,formatFinancialDate(r.fecha),safe(r.descripcion),r.ingreso,r.egreso,r.saldo]))
    sheet.columns=[{width:7},{width:14},{width:66},{width:19},{width:19},{width:19}]
    styleTable(sheet,h,6,[4,5,6]);finish(sheet,'TOTALES',h,6,[{col:4,value:result.ingresos},{col:5,value:result.egresos},{col:6,value:result.closing}])
    const byCategory=new Map<string,{ingresos:number;egresos:number}>()
    result.rows.forEach(r=>{const k=r.categoria||'Sin categoría', v=byCategory.get(k)||{ingresos:0,egresos:0};v.ingresos+=r.ingreso;v.egresos+=r.egreso;byCategory.set(k,v)})
    const categories=book.addWorksheet('Cuentas de gasto')
    const hc=header(categories,'DESGLOSE POR CUENTA',month,3,[`FONDO: ${account.nombre}`])
    categories.addRow(['Categoría','Debe Q','Haber Q'])
    Array.from(byCategory).sort().forEach(([n,v])=>categories.addRow([safe(n),v.ingresos,v.egresos]))
    categories.columns=[{width:58},{width:20},{width:20}];styleTable(categories,hc,3,[2,3])
  } else {
    return makeMedicalLedgerWorkbook(month,account,subaccounts,records)
  }
  return book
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
