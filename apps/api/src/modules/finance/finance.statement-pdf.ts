/** PDF institucional imprimible sin dependencia de renderizadores externos.
 * No reproduce las firmas ni datos particulares de los archivos de referencia.
 */
import { monthlySummaryLabels, type InstitutionalMonthly } from './finance.monthly.js'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { cashStatement, cashDescription, cashMonthLabel, financialMoney, ledgerStatement, medicalStatementGroups, monthLabel, formatFinancialDate, type MedicalStatementGroup, type StatementAccount, type StatementMovement, type StatementReport, type StatementSubaccount } from './finance.statements.js'

type PdfColumn = {title:string;width:number;align?:'right'}
type PdfRow = string[]
const A4 = {width:842,height:595}
function pdfString(value: string) {
  // Fuentes base WinAnsi: normalizamos caracteres sin representación en la codificación.
  return value.replace(/[\u2013\u2014]/g,'-').replace(/[\u2018\u2019]/g,"'")
    .replace(/[\u201c\u201d]/g,'"').replace(/\u2026/g,'...').replace(/[^\x20-\xFF]/g, '?')
    .replace(/\\/g,'\\\\').replace(/\(/g,'\\(').replace(/\)/g,'\\)')
}
const wrapWords = (text:string,limit:number) => {
  const lines:string[]=[]
  let current=''
  for(const part of text.replace(/\s+/g,' ').trim().split(' ')) {
    if(!part)continue
    if((current?current.length+1:0)+part.length<=limit){current+=(current?' ':'')+part;continue}
    if(current){lines.push(current);current=''}
    if(part.length<=limit){current=part;continue}
    for(let i=0;i<part.length;i+=limit){const piece=part.slice(i,i+limit);if(piece.length===limit)lines.push(piece);else current=piece}
  }
  if(current)lines.push(current)
  return lines.length?lines:['']
}
const cap = (value:unknown,max:number)=>{
  const string=String(value??'').replace(/\s+/g,' ').trim()
  return string.length>max?string.slice(0,Math.max(1,max-3))+'...':string
}
class Pdf {
  pages:string[][]=[[]];y=0
  readonly width:number;readonly height:number
  private readonly mono:boolean
  private readonly jpegImages: Array<{name:string;data:Buffer;width:number;height:number}>=[]
  constructor(size=A4,mono=false,private readonly showFooter=true){this.width=size.width;this.height=size.height;this.mono=mono;this.next()}
  next(){
    if(this.pages.length===1&&!this.pages[0].length){this.y=0;return}
    this.pages.push([]);this.y=0
  }
  private get content(){return this.pages[this.pages.length-1]}
  rect(x:number,y:number,w:number,h:number,fill='1 1 1') {this.content.push(`${fill} rg ${x.toFixed(1)} ${(this.height-y-h).toFixed(1)} ${w.toFixed(1)} ${h.toFixed(1)} re f`)}
  rule(x:number,y:number,toX:number,toY:number){this.content.push(`0 0 0 RG 0.4 w ${x.toFixed(1)} ${(this.height-y).toFixed(1)} m ${toX.toFixed(1)} ${(this.height-toY).toFixed(1)} l S`)}
  jpeg(name:string,data:Buffer,width:number,height:number,x:number,y:number,w:number,h:number){
    if(!this.jpegImages.some(im=>im.name===name))this.jpegImages.push({name,data,width,height})
    this.content.push(`q ${w.toFixed(1)} 0 0 ${h.toFixed(1)} ${x.toFixed(1)} ${(this.height-y-h).toFixed(1)} cm /${name} Do Q`)
  }
  line(x:number,y:number,toX:number,toY:number){this.content.push(`0.77 0.82 0.86 RG 0.45 w ${x.toFixed(1)} ${(this.height-y).toFixed(1)} m ${toX.toFixed(1)} ${(this.height-toY).toFixed(1)} l S`)}
  text(x:number,y:number,text:string,size=9,bold=false,align:'left'|'right'='left',color?:string){
    const raw=cap(text,400)
    const approx=raw.length*size*(bold?.53:.51)
    const start=align==='right'?Math.max(26,x-approx):x
    this.content.push(`${color??(this.mono?'0 0 0':'0.13 0.27 0.39')} rg BT /F${bold?2:1} ${size} Tf 1 0 0 1 ${start.toFixed(1)} ${(this.height-y).toFixed(1)} Tm (${pdfString(raw)}) Tj ET`)
  }
  heading(title:string,month:string,subline:string[]){
    this.rect(0,0,this.width,8,'0.18 0.43 0.57')
    this.text(30,37,'ViviendasLeón',19,true)
    this.text(30,51,'Sosteniendo a las comunidades rurales',8)
    this.text(this.width/2,35,title,13,true)
    this.text(this.width/2,51,`PERÍODO: ${monthLabel(month)}  ·  QUETZALES`,9)
    let y=72
    for(const line of subline){this.text(30,y,cap(line,145),9);y+=15}
    this.y=Math.max(100,y+6)
  }
  table(columns:PdfColumn[],rows:PdfRow[],title?:string){
    const x0=30;const total=this.width-60
    const totalWidth=columns.reduce((a,b)=>a+b.width,0)
    const widths=columns.map(c=>c.width/totalWidth*total)
    const writeHeader=()=>{
      if(title){this.text(30,this.y,title,10,true);this.y+=17}
      this.rect(x0,this.y,total,25,'0.15 0.33 0.45')
      let x=x0
      columns.forEach((column,i)=>{
        const max=Math.floor((widths[i]-10)/5.5)
        const s=cap(column.title,max)
        // Cabeceras blancas.
        this.content.push(`1 1 1 rg BT /F2 8 Tf 1 0 0 1 ${(column.align==='right'?x+widths[i]-6-s.length*4:x+5).toFixed(1)} ${(this.height-this.y-16).toFixed(1)} Tm (${pdfString(s)}) Tj ET`)
        x+=widths[i]
      })
      this.y+=25
    }
    writeHeader()
    for(const [index,row] of rows.entries()) {
      const lines=row.map((v,i)=>{
        const limit=Math.max(7,Math.floor((widths[i]-11)/4.1))
        return wrapWords(String(v??''),limit)
      })
      const rowHeight=Math.max(24,...lines.map(v=>v.length*10+8))
      if(this.y+rowHeight>this.height-53){this.next();this.y=30;writeHeader()}
      if(index%2===1)this.rect(x0,this.y,total,rowHeight,'0.96 0.97 0.98')
      let x=x0
      lines.forEach((parts,i)=>{
        const txt=parts
        for (let k=0;k<txt.length;k++) this.text(columns[i].align==='right'?x+widths[i]-5:x+5,this.y+14+k*10,txt[k],7.6,false,columns[i].align==='right'?'right':'left')
        x+=widths[i]
      })
      this.line(x0,this.y+rowHeight,x0+total,this.y+rowHeight)
      this.y+=rowHeight
    }
    this.y+=14
  }
  total(label:string,amountValue:string){
    if(this.y>this.height-96){this.next();this.y=35}
    this.text(35,this.y,label,10,true);this.text(this.width-35,this.y,amountValue,10,true,'right');this.y+=17
  }
  signatures(){
    if(this.y>this.height-98){this.next();this.y=50}
    this.y+=25
    this.line(50,this.y,330,this.y);this.line(480,this.y,770,this.y)
    this.text(145,this.y+14,'F. RESPONSABLE',9,true)
    this.text(570,this.y+14,'F. REVISOR',9,true)
  }
  build():Buffer {
    const objects:string[]=[]
    const add=(s:string)=>{objects.push(s);return objects.length}
    const catalog=add('')
    const pagesRoot=add('')
    const normal=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>')
    const bold=add('<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>')
    const images=this.jpegImages.map(im=>{const encoded=im.data.toString('latin1');return {name:im.name,ref:add(`<< /Type /XObject /Subtype /Image /Width ${im.width} /Height ${im.height} /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length ${im.data.length} >>\nstream\n${encoded}\nendstream`)}})
    const xobjects=images.length?`/XObject << ${images.map(im=>`/${im.name} ${im.ref} 0 R`).join(' ')} >>`:''
    const ids=[] as number[]
    this.pages.forEach((commands,i)=>{
      if(this.showFooter)commands.push(`0.45 0.50 0.56 rg BT /F1 8 Tf 1 0 0 1 30 20 Tm (Control financiero - Página ${i+1}/${this.pages.length}) Tj ET`)
      const stream=commands.join('\n')+'\n';const length=Buffer.byteLength(stream,'latin1')
      const body=add(`<< /Length ${length} >>\nstream\n${stream}endstream`)
      ids.push(add(`<< /Type /Page /Parent ${pagesRoot} 0 R /MediaBox [0 0 ${this.width} ${this.height}] /Contents ${body} 0 R /Resources << /Font << /F1 ${normal} 0 R /F2 ${bold} 0 R >> ${xobjects} >> >>`))
    })
    objects[catalog-1]=`<< /Type /Catalog /Pages ${pagesRoot} 0 R >>`
    objects[pagesRoot-1]=`<< /Type /Pages /Count ${ids.length} /Kids [${ids.map(i=>`${i} 0 R`).join(' ')}] >>`
    let result='%PDF-1.4\n%\xD3\xD4\xD5\xD6\n';const offsets=[0]
    objects.forEach((o,i)=>{offsets.push(Buffer.byteLength(result,'latin1'));result+=`${i+1} 0 obj\n${o}\nendobj\n`})
    const start=Buffer.byteLength(result,'latin1')
    result+=`xref\n0 ${objects.length+1}\n0000000000 65535 f \n`
    offsets.slice(1).forEach(x=>{result+=`${String(x).padStart(10,'0')} 00000 n \n`})
    result+=`trailer\n<< /Size ${objects.length+1} /Root ${catalog} 0 R >>\nstartxref\n${start}\n%%EOF\n`
    return Buffer.from(result,'latin1')
  }
}

/** Hoja bancaria con el formato y los campos del auxiliar utilizado por la ONG.
 * Solo se extrae su logotipo institucional; no se incluye la página original,
 * ni sus movimientos, firmas, números de cuenta o saldos particulares.
 */
export function makeBankLedgerPdf(month:string,account:StatementAccount,opening:string,movements:StatementMovement[]):Buffer {
  const pdf=new Pdf({width:612,height:792},true)
  const result=ledgerStatement(opening,movements)
  const logo=readFileSync(fileURLToPath(new URL('../../../assets/bank-ledger-logo.jpg',import.meta.url)))
  const boundaries=[18,37,77,159,259,458,504,550,596]
  let index=0,previous=result.opening
  let page=0
  const format=(n:number)=>n===0?'':financialMoney(n)
  function startPage(){
    if(page++>0)pdf.next()
    pdf.jpeg('ImBank',logo,1000,200,22,80,130,26)
    pdf.text(257,131,'LIBRO AUXILIAR DE BANCOS',9,true)
    pdf.text(18,143,'CUENTA BANCARIA:',8,true);pdf.text(116,143,account.nombre,8)
    pdf.text(18,157,'NÚMERO DE CUENTA:',8,true);pdf.text(116,157,account.referencia??'',8)
    pdf.text(18,171,'MES:',8,true);pdf.text(116,171,monthLabel(month),8)
    pdf.text(18,185,'MONEDA:',8,true);pdf.text(116,185,'QUETZALES',8)
    pdf.text(467,198,'SALDO INICIAL',7.1,true)
    pdf.rule(551,187,599,187);pdf.rule(551,201,599,201)
    pdf.rule(551,187,551,201);pdf.rule(599,187,599,201)
    pdf.text(595,197,financialMoney(previous),7.1,false,'right')
    pdf.rect(18,211,578,22,'0.81 0.81 0.81')
    const heads=['NO','FECHA','CHEQUE /','BENEFICIARIO','DESCRIPCIÓN','INGRESO','EGRESO','BALANCE']
    for(let i=0;i<8;i++){
      pdf.text(boundaries[i]+2,226,heads[i],6.6,true)
      if(i===2)pdf.text(boundaries[i]+2,232,'TRANSFERENCIA',6.1,true)
      pdf.rule(boundaries[i],211,boundaries[i],233)
    }
    pdf.rule(596,211,596,233);pdf.rule(18,211,596,211);pdf.rule(18,233,596,233)
    pdf.y=233
  }
  function bankRow(no:number,row:ReturnType<typeof ledgerStatement>['rows'][number]|undefined){
    const fields=[String(no),row?formatFinancialDate(row.fecha):'',row?.referencia??'',row?.beneficiario??'',row?.descripcion??'',row?format(row.ingreso):'',row?format(row.egreso):'',financialMoney(row?.saldo??previous)]
    const limits=boundaries.slice(0,-1).map((x,i)=>Math.max(3,Math.floor((boundaries[i+1]-x-4)/3.5)))
    const lines=fields.map((txt,i)=>wrapWords(txt,limits[i]))
    const height=Math.max(11.2,...lines.map(arr=>arr.length*7.3+3))
    return {lines,height}
  }
  const drawRow=(no:number,row:ReturnType<typeof ledgerStatement>['rows'][number]|undefined)=>{
    const data=bankRow(no,row)
    if(pdf.y+data.height>596) return false
    const top=pdf.y,bot=top+data.height
    if(row)previous=row.saldo
    for(let c=0;c<8;c++){
      pdf.rule(boundaries[c],top,boundaries[c],bot)
      data.lines[c].forEach((line,j)=>{
        const x=c>=5?boundaries[c+1]-3:boundaries[c]+2.5
        pdf.text(x,top+7.5+j*7.3,line,6.6,false,c>=5?'right':'left')
      })
    }
    pdf.rule(596,top,596,bot);pdf.rule(18,bot,596,bot)
    pdf.y=bot
    return true
  }
  startPage()
  while(index<result.rows.length){
    const row=result.rows[index]
    if(!drawRow(index+1,row)){
      // Cuando una descripción ocupa varias líneas, continuamos en otra página
      // en lugar de cortar el texto para obligarlo a caber en 30 renglones.
      startPage()
      if(!drawRow(index+1,row))throw Error('FILA_BANCARIA_DEMASIADO_ALTA')
    }
    index++
  }
  // Se completan renglones vacíos únicamente si caben en la misma hoja.
  // Si hay descripciones largas, nunca se parte un renglón ni se añaden
  // hojas extra solo para incluir filas vacías del modelo impreso.
  while(index<30 && pdf.y+bankRow(index+1,undefined).height<=576){
    drawRow(index+1,undefined);index++
  }
  if(pdf.y>605){startPage()}
  const y=Math.max(602,pdf.y+5)
  pdf.rule(18,y-10,596,y-10)
  pdf.text(352,y,'TOTALES',8,true)
  pdf.text(500,y,financialMoney(result.ingresos),7.2,false,'right')
  pdf.text(546,y,financialMoney(result.egresos),7.2,false,'right')
  pdf.text(594,y,financialMoney(result.closing),7.2,false,'right')
  pdf.rule(18,y+5,596,y+5)
  const signY=Math.min(694,Math.max(660,y+50))
  pdf.rule(115,signY,255,signY);pdf.rule(392,signY,540,signY)
  pdf.text(145,signY+13,'F. ADMINISTRADOR',8,true)
  pdf.text(430,signY+13,'F. CONTADOR',8,true)
  pdf.text(116,signY+27,`NOMBRE: ${account.administrador||'_____________________'}`,7.6)
  pdf.text(391,signY+27,`NOMBRE: ${account.contador||'_____________________'}`,7.6)
  pdf.text(20,signY+58,`FECHA REVISIÓN: ${account.fechaRevision?formatFinancialDate(account.fechaRevision):'__________________'}`,7.7)
  return pdf.build()
}


/** Formato institucional horizontal de cuenta médica (una página tamaño carta):
 * cuatro columnas del movimiento + cinco subcuentas bajo Ingresos/Egresos/Saldos.
 * Si hay más personas se crea un bloque por hoja, nunca se descartan movimientos.
 */
export function makeMedicalLedgerPdf(month:string,account:StatementAccount,movements:StatementMovement[],subs:StatementSubaccount[]):Buffer {
  const pdf=new Pdf({width:792,height:612},true,false)
  const logo=readFileSync(fileURLToPath(new URL('../../../assets/bank-ledger-logo.jpg',import.meta.url)))
  const groups=medicalStatementGroups(subs,movements)
  const edges=[18,28,60,104,255]
  for(let i=0;i<15;i++)edges.push(255+(i+1)*34.9)
  const money=(n:number)=>n===0?'':`Q ${n.toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})}`
  const fit=(text:string,width:number,max=6)=>Math.min(max,(width-3)/Math.max(1,text.length)*1.75)
  let firstPage=true
  for(const [groupIndex,group] of groups.entries()){
    const opening=group.miembros.map(m=>m.apertura)
    let pageRow=0,position=0,prev=[...opening],pageInGroup=0
    const startPage=()=>{
      if(!firstPage)pdf.next();firstPage=false
      pageInGroup++
      pdf.jpeg('ImBank',logo,1000,200,18,47,144,29)
      pdf.text(350,97,'LIBRO AUXILIAR DE BANCOS',9.5,true)
      pdf.text(20,106,'CUENTA BANCARIA:',7.5,true);pdf.text(115,106,cap(account.nombre,62),7.5)
      pdf.text(20,115,'NÚMERO DE CUENTA:',7.5,true);pdf.text(115,115,cap(account.referencia??'',62),7.5)
      pdf.text(20,124,'MES:',7.5,true);pdf.text(115,124,monthLabel(month).replace(' DE ',' '),7.5)
      pdf.text(20,133,'MONEDA:',7.5,true);pdf.text(115,133,'QUETZALES',7.5)
      if(groups.length>1)pdf.text(632,115,`GRUPO ${groupIndex+1} DE ${groups.length}`,6.5,true)
      pdf.text(352,144,pageInGroup===1?'Saldos Iniciales':'Saldos anteriores',7.4,true)
      for(let i=0;i<5;i++)if(group.miembros[i]){
        const value=money(prev[i])||'Q 0,00'
        pdf.text(edges[15+i]-2,144,value,fit(value,34.9),true,'right')
      }
      pdf.rect(edges[4],151,edges[19]-edges[4],12,'0.74 0.74 0.74')
      pdf.text(497,159,'MOVIMIENTOS',6,true)
      pdf.rule(edges[4],151,edges[19],151);pdf.rule(edges[4],151,edges[4],163);pdf.rule(edges[19],151,edges[19],163)
      for(let col=0;col<4;col++)pdf.rect(edges[col],163,edges[col+1]-edges[col],18,'0.74 0.74 0.74')
      const fixed=['No.','Fecha','Tipo de Doc','Descripción del Movimiento']
      fixed.forEach((label,i)=>pdf.text(edges[i]+1,174,label,fit(label,edges[i+1]-edges[i],6),true))
      const colors=['0.83 0.89 0.96','0.99 0.89 0.78','0.86 0.92 0.82','0.94 0.79 0.76','1 0.94 0.80']
      for(let k=0;k<3;k++){
        const x=edges[4+k*5],end=edges[4+(k+1)*5]
        pdf.rect(x,163,end-x,9,'0.74 0.74 0.74')
        pdf.text((x+end)/2-12,170,['Ingresos','Egresos','Saldos'][k],6,true)
        pdf.rule(x,163,x,181)
        for(let m=0;m<5;m++){
          const col=4+k*5+m
          pdf.rect(edges[col],172,edges[col+1]-edges[col],9,colors[m])
          const label=group.miembros[m]?.nombre??''
          pdf.text(edges[col]+1,179,label,fit(label,edges[col+1]-edges[col],5.5),true)
          pdf.rule(edges[col],172,edges[col],181)
        }
      }
      for(const edge of edges.slice(0,5))pdf.rule(edge,163,edge,181)
      pdf.rule(edges[19],163,edges[19],181)
      pdf.rule(edges[0],163,edges[19],163);pdf.rule(edges[4],172,edges[19],172);pdf.rule(edges[0],181,edges[19],181)
      pdf.y=181
      pageRow=0
    }
    const rowData=(row:MedicalStatementGroup['filas'][number]|undefined,number:number)=>{
      const lines=wrapWords(row?.descripcion??'',48)
      const docs=wrapWords(row?.documento??'',15)
      const height=row?Math.max(9.1,Math.max(lines.length,docs.length)*7+2):9.1
      return {lines,docs,height}
    }
    const drawRow=(row:MedicalStatementGroup['filas'][number]|undefined,index:number)=>{
      const {lines,docs,height}=rowData(row,index)
      // El pie de la hoja queda libre para totales, firmas y fecha de revisión.
      if(pageRow>=20||pdf.y+height>414)return false
      const y=pdf.y,bottom=y+height
      const texts=[String(index),row?formatFinancialDate(row.fecha):'',row?.documento??'']
      for(let col=0;col<2;col++)pdf.text(edges[col]+1,y+7,texts[col],fit(texts[col],edges[col+1]-edges[col],5.5))
      if(row)for(const [i,doc] of docs.entries())pdf.text(edges[2]+1,y+7+i*7,doc,fit(doc,edges[3]-edges[2],5.5))
      for(const [i,line] of lines.entries())if(row)pdf.text(edges[3]+2,y+7+i*7,line,5.5)
      for(let groupNum=0;groupNum<3;groupNum++)for(let m=0;m<5;m++){
        if(!group.miembros[m])continue
        const col=4+groupNum*5+m
        const n=groupNum===0?row?.ingresos[m]??0:groupNum===1?row?.egresos[m]??0:row?.saldos[m]??prev[m]
        if(groupNum===2 || n){const label=money(n)||'Q 0,00';pdf.text(edges[col+1]-2,y+7,label,fit(label,34.9,5.6),groupNum===2,'right')}
      }
      if(row)prev=[...row.saldos]
      for(const edge of edges)pdf.rule(edge,y,edge,bottom)
      pdf.rule(edges[0],bottom,edges[19],bottom)
      pdf.y=bottom
      pageRow++
      return true
    }
    const footer=()=>{
      // Repetimos los saldos de la última fila en las líneas vacías del formato.
      let emptyNumber=position+1
      while(pageRow<20&&pdf.y+9.1<=414)drawRow(undefined,emptyNumber++)
      const y=pdf.y+4

      pdf.text(253,y+3,'TOTALES',6,true,'right')
      for(let k=0;k<3;k++)for(let m=0;m<5;m++){
        if(!group.miembros[m])continue
        const value=k===0?group.miembros[m].ingresos:k===1?group.miembros[m].egresos:group.miembros[m].saldo
        const label=money(value)||'Q -'
        pdf.text(edges[5+k*5+m]-2,y+3,label,fit(label,34.9,5.6),false,'right')
      }

      const summaryY=y+22
      pdf.text(253,summaryY,'INGRESOS',7.2,true,'right');pdf.text(310,summaryY,money(group.disponible)||'Q 0,00',7.2,false,'right')
      pdf.text(253,summaryY+13,'EGRESOS',7.2,true,'right');pdf.text(310,summaryY+13,money(group.egresos)||'Q 0,00',7.2,false,'right')
      pdf.text(253,summaryY+26,'SALDO DEL MES',7.2,true,'right');pdf.text(310,summaryY+26,money(group.saldoFinal)||'Q 0,00',7.2,true,'right')
      pdf.rule(255,summaryY+16,310,summaryY+16);pdf.rule(255,summaryY+29,310,summaryY+29)
      const signatureY=Math.max(437,summaryY+34)
      pdf.rule(290,signatureY,466,signatureY);pdf.rule(601,signatureY,779,signatureY)
      pdf.text(292,signatureY+10,'F. ADMINISTRADOR',7,true);pdf.text(603,signatureY+10,'F. CONTADOR',7,true)
      const admin=`NOMBRE: ${account.administrador||'__________________________'}`;pdf.text(292,signatureY+22,admin,fit(admin,174,6.5))
      const accountant=`NOMBRE: ${account.contador||'__________________________'}`;pdf.text(603,signatureY+22,accountant,fit(accountant,176,6.5))
      pdf.text(115,signatureY+50,`FECHA REVISIÓN: ${account.fechaRevision?formatFinancialDate(account.fechaRevision):'_________________________'}`,7)
    }
    startPage()
    while(position<group.filas.length){
      const row=group.filas[position]
      if(!drawRow(row,position+1)){
        // La página actual se cierra sin totales para no duplicar el mes.
        pdf.text(633,462,'CONTINÚA EN LA SIGUIENTE PÁGINA',6.6,true)
        startPage()
        if(!drawRow(row,position+1))throw Error('FILA_MEDICA_DEMASIADO_ALTA')
      }
      position++
    }
    footer()
  }
  return pdf.build()
}

/** Liquidación tamaño carta, con el detalle y el asiento en la misma hoja
 * cuando caben. Las páginas adicionales conservan todos los movimientos. */
export function makeCashLedgerPdf(month:string,account:StatementAccount,opening:string,movements:StatementMovement[]):Buffer {
  const pdf=new Pdf({width:612,height:792},true,false)
  const data=cashStatement(opening,movements)
  const logo=readFileSync(fileURLToPath(new URL('../../../assets/bank-ledger-logo.jpg',import.meta.url)))
  const edges=[12,33,95,365,443,522,600]
  const money=(n:number)=>`Q ${n===0?'-':n.toLocaleString('es-ES',{minimumFractionDigits:2,maximumFractionDigits:2})}`
  const center=(x:number,w:number,y:number,t:string,size=8,bold=false)=>pdf.text(x+(w-t.length*size*(bold?.53:.51))/2,y,t,size,bold)
  const cashWrap=(text:string,size:number,maxWidth:number)=>{
    const out:string[]=[];let line='',width=0,lastSpace=-1
    const measure=(c:string)=>size*(/[MW@%]/.test(c)?1:/[ilI.,:;! ']/.test(c)?.30:/[A-ZÁÉÍÓÚÑ]/.test(c)?.75:.60)
    for(const c of text.replace(/\s+/g,' ').trim()){
      if(width+measure(c)>maxWidth&&line){
        if(lastSpace>0){out.push(line.slice(0,lastSpace));line=line.slice(lastSpace+1)}
        else{out.push(line);line=''}
        width=[...line].reduce((n,ch)=>n+measure(ch),0);lastSpace=line.lastIndexOf(' ')
      }
      if(c===' ')lastSpace=line.length
      line+=c;width+=measure(c)
    }
    if(line.trim())out.push(line.trim())
    return out.length?out:['']
  }
  let position=0,prev=data.opening,page=0
  const heading=(detail:boolean)=>{
    if(page++)pdf.next()
    pdf.jpeg('ImBank',logo,1000,200,24,20,174,35)
    center(220,175,58,'LIQUIDACIÓN DE CAJA CHICA',9.2,true)
    pdf.text(13,85,'PERIODO:',9,true);pdf.text(97,85,cashMonthLabel(month),9,true)
    pdf.text(13,100,'SALDO INICIAL',9,true);pdf.text(97,100,money(data.opening),9,true)
    pdf.text(13,113,'FONDO:',8,true);pdf.text(97,113,cap(account.nombre,90),8)
    if(page>1)pdf.text(598,113,`PÁGINA ${page}`,7,false,'right')
    if(!detail){pdf.y=130;return}
    pdf.rect(edges[0],125,edges[6]-edges[0],20,'0.70 0.70 0.70')
    ;['NO','FECHA','NOMBRE /DESCRIPCIÓN','DEBE','HABER','SALDO'].forEach((t,i)=>center(edges[i],edges[i+1]-edges[i],138,t,i===0?6.3:8.3,true))
    pdf.rule(edges[0],125,edges[6],125);pdf.rule(edges[0],145,edges[6],145)
    for(const edge of edges)pdf.rule(edge,125,edge,145)
    pdf.y=145
  }
  const draw=(row:typeof data.rows[number]|undefined,num:number)=>{
    const lines=cashWrap(row?cashDescription(row):'',7.4,edges[3]-edges[2]-6),h=Math.max(13.2,lines.length*9+4)
    if(pdf.y+h>397)return false
    const y=pdf.y,bottom=y+h
    center(edges[0],edges[1]-edges[0],y+9,String(num),7.6)
    if(row){
      pdf.text(edges[1]+2,y+9,formatFinancialDate(row.fecha),7.5)
      lines.forEach((line,i)=>pdf.text(edges[2]+2,y+9+i*9,line,7.4))
      if(row.ingreso)pdf.text(edges[4]-3,y+9,money(row.ingreso),7.5,false,'right')
      if(row.egreso)pdf.text(edges[5]-3,y+9,money(row.egreso),7.5,false,'right')
      prev=row.saldo
    }
    pdf.text(edges[6]-3,y+9,money(prev),7.5,false,'right')
    for(const edge of edges)pdf.rule(edge,y,edge,bottom)
    pdf.rule(edges[0],bottom,edges[6],bottom);pdf.y=bottom
    return true
  }
  heading(true)
  let onPage=0
  while(position<data.rows.length){
    if(onPage===15||!draw(data.rows[position],position+1)){
      pdf.text(597,pdf.y+12,'CONTINÚA EN LA SIGUIENTE PÁGINA',7,true,'right');heading(true);onPage=0
      if(!draw(data.rows[position],position+1))throw Error('FILA_CAJA_DEMASIADO_ALTA')
    }
    position++;onPage++
  }
  let emptyNumber=position+1
  while(onPage<15&&draw(undefined,emptyNumber++))onPage++
  // El total corresponde al mes completo, no a cada página de movimientos.
  let y=pdf.y
  pdf.rect(edges[2],y,edges[6]-edges[2],15,'0.70 0.70 0.70')
  center(edges[2],edges[3]-edges[2],y+10,'TOTAL',8,true)
  ;[data.ingresos,data.egresos,data.closing].forEach((n,i)=>pdf.text(edges[i+4]-3,y+10,money(n),7.6,true,'right'))
  const summaryHeader=()=>{
    center(edges[0],edges[2]-edges[0],y,'CODIGO',8,true)
    center(edges[2],edges[3]-edges[2],y,'CUENTA',8,true)
    center(edges[3],edges[4]-edges[3],y,'DEBE',8,true)
    center(edges[4],edges[5]-edges[4],y,'HABER',8,true);y+=14
  }
  y+=43;summaryHeader()
  let group=''
  for(const line of data.lines){
    const lines=cashWrap(line.label,8,edges[3]-edges[2]-6),h=Math.max(13,lines.length*9+4)
    if(y+h+(group===line.group?0:13)>675){heading(false);y=pdf.y;summaryHeader();group=''}
    if(group!==line.group){group=line.group;pdf.text(edges[2]+2,y,group,8,true);y+=13}
    lines.forEach((label,i)=>pdf.text(edges[2]+2,y+i*9,label,8))
    if(line.kind!=='fund')pdf.text(edges[4]-4,y,money(line.debe),8,false,'right')
    else pdf.text(edges[5]-4,y,money(line.haber),8,false,'right')
    y+=h
  }
  pdf.rule(edges[3],y-8,edges[5],y-8)
  pdf.text(edges[4]-4,y+2,money(data.available),8,false,'right');pdf.text(edges[5]-4,y+2,money(data.available),8,false,'right')
  pdf.rule(edges[3],y+6,edges[5],y+6);pdf.rule(edges[3],y+8,edges[5],y+8)
  const sign=Math.max(642,y+48)
  pdf.rule(170,sign,288,sign);pdf.rule(465,sign,585,sign)
  center(170,118,sign+12,'F. RESPONSABLE',8);center(465,120,sign+12,'F. REVISOR',8)
  return pdf.build()
}
export function makeLedgerPdf(kind:'bancos'|'caja-chica'|'fondos-medicos',month:string,account:StatementAccount,opening:string,movements:StatementMovement[],subs:StatementSubaccount[]=[]){
  if(kind==='bancos')return makeBankLedgerPdf(month,account,opening,movements)
  if(kind==='caja-chica')return makeCashLedgerPdf(month,account,opening,movements)
  return makeMedicalLedgerPdf(month,account,movements,subs)
}
export function makeMonthlyPdf(report:StatementReport){
  const pdf=new Pdf()
  pdf.heading('INFORME FINANCIERO MENSUAL',report.mes,[
    `INGRESOS EXTERNOS: ${financialMoney(report.ingresos)} · EGRESOS EXTERNOS: ${financialMoney(report.egresos)}`,
    `DIFERENCIA DEL MES: ${financialMoney(report.resultado)}`,
    'Presupuesto no registrado: no se calcula el porcentaje de ejecución.',
  ])
  pdf.table([{title:'Categoría / cuenta',width:42},{title:'Presupuesto',width:16,align:'right'},{title:'Ejecutado',width:17,align:'right'},{title:'% ejecución',width:13,align:'right'},{title:'Explicación',width:22}],
    report.categorias.filter(c=>Number(c.egresos)>0).map(c=>[c.categoria,'Sin registrar',financialMoney(c.egresos),'—','']),
    'EJECUCIÓN POR CATEGORÍA')
  pdf.total('INGRESOS EXTERNOS',financialMoney(report.ingresos));pdf.total('EGRESOS EXTERNOS',financialMoney(report.egresos))
  pdf.total('RESULTADO DEL MES',financialMoney(report.resultado));pdf.signatures()
  return pdf.build()
}

/** Reconstrucción de la plantilla vertical: sin firmas digitalizadas ni datos de ejemplo. */
export function makeInstitutionalMonthlyPdf(report:InstitutionalMonthly){
  const pdf=new Pdf({width:612,height:792},true,false)
  const money=(n:number)=>`Q${n.toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})}`
  const number=(n:number)=>n.toLocaleString('de-DE',{minimumFractionDigits:2,maximumFractionDigits:2})
  const cols=[14,160,218,274,334,598]
  const font=7.2, line=8.0
  let y=18
  const summary=()=>{
    pdf.text(14,y,`MES: ${monthLabel(report.mes).replace(' DE ',' ')}`,8,true,'left','0.8 0 0')
    pdf.text(162,y,'Dólares',7.4,true);pdf.text(220,y,'Quetzales',7.4,true);pdf.text(276,y,'Tipo de Cambio',7.4,true)
    const labels=monthlySummaryLabels(report.mes)
    ;[report.gtq,report.ejecutado,report.comision,report.diferencia,report.saldoAcumulado].forEach((v,i)=>{y+=13;pdf.text(14,y,labels[i],7.2,i>=3);pdf.text(273,y,money(v),7.2,i>=3,'right');if(i===0){pdf.text(216,y,`$${number(report.usd)}`,7.2,false,'right');pdf.text(329,y,number(report.tipoCambio),7.2,true,'right')}})
    y+=15
  }
  const header=()=>{
    pdf.rect(14,y,584,12,'1 0.60 0');y+=12
    pdf.rect(cols[1],y,cols[5]-cols[1],12,'0.85 0.85 0.85')
    ;['Accounting','Presupuesto','Ejecutado','% de Ejecución','Explicación a la Ejecución presupuestaria'].forEach((t,i)=>pdf.text(cols[i]+2,y+8.5,t,7,true));y+=12
  }
  summary();header()
  const row=(label:string,budget:number,executed:number,pct:number|null,explanation:string,bold:boolean)=>{
    const left=wrapWords(label,38),right=wrapWords(explanation,65)
    const height=Math.max(11.4,Math.max(left.length,right.length)*line+2.8)
    if(y+height>748){pdf.next();y=20;header()}
    if(bold)pdf.rect(cols[0],y,cols[5]-cols[0],height,'0.85 0.85 0.85')
    pdf.rect(cols[2],y,cols[3]-cols[2],height,'0.72 0.72 0.72');pdf.rect(cols[4],y,cols[5]-cols[4],height,'0.72 0.72 0.72')
    left.forEach((t,i)=>pdf.text(cols[0]+2,y+9+i*line,t,font,bold))
    pdf.text(cols[2]-3,y+9,money(budget),font,bold,'right');pdf.text(cols[3]-3,y+9,money(executed),font,bold,'right');pdf.text(cols[4]-3,y+9,pct===null?'N/A':number(pct),font,bold,'right')
    right.forEach((t,i)=>pdf.text(cols[4]+2,y+9+i*line,t,font));y+=height
  }
  for(const g of report.grupos){if(g.label)row(g.label,g.presupuesto,g.ejecutado,g.porcentaje,'',true);for(const p of g.items)row(p.label,p.presupuesto,p.ejecutado,p.porcentaje,p.explicacion,!g.label)}
  if(y+135>780){pdf.next();y=25}
  for(const [role,name] of [['Elaborado por:',report.elaborado],['Aprobado por:',report.aprobado],['Revisado por:',report.revisado]]){y+=33;pdf.text(14,y,role,7.5);pdf.rule(160,y+2,334,y+2);pdf.text(162,y+12,name,7.5);y+=11}
  return pdf.build()
}
