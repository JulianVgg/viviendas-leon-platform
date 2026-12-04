import { displayDate, todayISO } from '@/app/lib/displayDate'
import { useEffect, useState } from 'react'
import { Download, FileSpreadsheet, RefreshCw, Save } from 'lucide-react'
import PageHeader from '@/components/common/PageHeader'
import PageMeta from '@/components/common/PageMeta'
import Card, { CardBody, CardHeader } from '@/components/ui/Card'
import Button from '@/components/ui/Button'
import { download, request } from '../services/financeApi'
import { useOnlineStatus } from '@/hooks/useOnlineStatus'

type Partida={presupuesto:string;manual:string;explicacion:string}
type Draft={usd:string;gtq:string;saldoAnterior:string;elaborado:string;aprobado:string;revisado:string;partidas:Record<string,Partida>;asignaciones:Record<string,string>}
type Movement={id:number;fecha:string;cuenta:string;categoria:string|null;tipo:string;descripcion:string;importe:string;partidaInforme?:string|null}
type Report={mes:string;guardado:boolean;usdAutomatico:boolean;draft:Draft;movimientos:Movement[];institutional:{advertencias:string[];grupos:Array<{label:string;items:Array<{key:string;label:string}>}>}}
const fmt=(n:number)=>new Intl.NumberFormat('es-GT',{style:'currency',currency:'GTQ'}).format(n/100)
const cents=(v:string|number)=>Math.round((Number(v)||0)*100)
const pct=(e:number,b:number)=>b?(e/b*100).toFixed(2)+' %':e?'N/A':'0.00 %'
const monthNow=()=>todayISO().slice(0,7)
const field='block min-h-10 w-full rounded-lg border border-gray-300 bg-white px-3 py-2 text-sm dark:border-gray-700 dark:bg-gray-900 dark:text-white'
export default function FinanceMonthlyPage(){
  const online=useOnlineStatus()
  const [month,setMonth]=useState(monthNow),[report,setReport]=useState<Report|null>(null),[draft,setDraft]=useState<Draft|null>(null)
  const [loading,setLoading]=useState(false),[busy,setBusy]=useState(false),[dirty,setDirty]=useState(false),[error,setError]=useState(''),[revision,setRevision]=useState(0)
  useEffect(()=>{
    if(!online||!month)return
    let active=true;setLoading(true);setError('');setReport(null);setDraft(null);setDirty(false)
    request<Report>(`/informe-mensual?mes=${month}`).then(r=>{if(active){setReport(r);setDraft(r.draft)}}).catch(e=>{if(active)setError(e instanceof Error?e.message:'No se pudo cargar el informe.')}).finally(()=>{if(active)setLoading(false)})
    return()=>{active=false}
  },[month,revision,online])
  const change=(fn:(d:Draft)=>Draft)=>{setDraft(d=>d?fn(d):d);setDirty(true)}
  const update=(key:Exclude<keyof Draft,'partidas'|'asignaciones'>,value:string)=>change(d=>({...d,[key]:value}))
  const part=(key:string,prop:keyof Partida,value:string)=>change(d=>({...d,partidas:{...d.partidas,[key]:{...d.partidas[key],[prop]:value}}}))
  const partName=(key:string)=>key==='excluir'?'Fuera del informe operativo':key==='transferencia'?'Transferencia recibida VL':key==='comision'?'Comisión 5 % (separada)':report?.institutional.grupos.flatMap(g=>g.items).find(p=>p.key===key)?.label??'Sin clasificar'
  const assign=(id:number,key:string)=>change(d=>{const asignaciones={...d.asignaciones};if(key)asignaciones[id]=key;else delete asignaciones[id];return {...d,asignaciones}})
  const save=async()=>{if(!draft)return;setBusy(true);setError('');try{const r=await request<Report>(`/informe-mensual?mes=${month}`,{method:'PUT',body:JSON.stringify(draft)});setReport(r);setDraft(r.draft);setDirty(false)}catch(e){setError(e instanceof Error?e.message:'No se pudo guardar.')}finally{setBusy(false)}}
  const exportar=async(format:'xlsx'|'pdf')=>{setBusy(true);setError('');try{await download(`/informe-mensual.${format}?mes=${month}`,`Informe_Financiero_${month}.${format}`)}catch(e){setError(e instanceof Error?e.message:'No se pudo exportar.')}finally{setBusy(false)}}
  const confirmChange=()=>!dirty||window.confirm('Hay cambios sin guardar. ¿Deseas descartarlos?')
  const sums:Record<string,number>={}
  for(const m of report?.movimientos??[]){const key=draft?.asignaciones[m.id];if(key)sums[key]=(sums[key]??0)+cents(m.importe)}
  const executed=(key:string)=>sums[key]||cents(draft?.partidas[key]?.manual??'')
  const total=report?.institutional.grupos.flatMap(g=>g.items).reduce((s,p)=>s+executed(p.key),0)??0
  const transfer=sums.transferencia||0,commission=Math.round(transfer*0.05),difference=transfer-total-commission
  const disabled=!online||loading||busy||!draft
  const canExport=!disabled&&!dirty&&report?.guardado&&!report.institutional.advertencias.length
  return <main className="dashboard-page-enter mx-auto w-full max-w-7xl space-y-5 p-4 sm:p-6">
    <PageMeta title="Informe mensual | Control financiero" description="Informe de ejecución presupuestaria"/>
    <PageHeader title="Informe mensual" actions={<Button variant="secondary" disabled={!online||busy} onClick={()=>{if(confirmChange())setRevision(v=>v+1)}}><RefreshCw size={16}/> Actualizar</Button>}/>
    <Card><CardBody className="flex flex-wrap items-end justify-between gap-3">
      <label className="space-y-1 text-sm">Mes<input type="month" className={field} value={month} disabled={busy} onChange={e=>{if(confirmChange())setMonth(e.target.value)}}/></label>
      <div className="flex flex-wrap gap-2"><Button disabled={disabled} onClick={()=>void save()}><Save size={16}/> Guardar</Button><Button variant="secondary" disabled={!canExport} onClick={()=>void exportar('xlsx')}><Download size={16}/> Excel</Button><Button variant="secondary" disabled={!canExport} onClick={()=>void exportar('pdf')}><FileSpreadsheet size={16}/> PDF</Button></div>
      {dirty&&<p className="w-full text-sm text-amber-700">Cambios sin guardar.</p>}
    </CardBody></Card>
    {error&&<p role="alert" className="rounded-xl bg-red-50 p-4 text-sm text-red-700">{error}</p>}
    {!online&&<p className="text-sm text-amber-700">Conéctate para consultar el informe.</p>}
    {loading&&<p className="text-sm text-gray-500">Cargando…</p>}
    {report&&draft&&<fieldset disabled={disabled} className="min-w-0 space-y-5">
      <Card><CardHeader title="Resumen del mes"/><CardBody>
        <div className="grid gap-3 sm:grid-cols-3">
          <label className="space-y-1 text-sm">Transferencia USD<input type="number" min="0" step="0.01" className={field} value={draft.usd} readOnly={report.usdAutomatico} onChange={e=>update('usd',e.target.value)}/>{report.usdAutomatico&&<span className="block text-xs text-gray-500">Desde Bancos</span>}</label>
          <div className="space-y-1 text-sm">Transferencia Q<output className={field}>{fmt(transfer)}</output></div>
          <label className="space-y-1 text-sm">Saldo acumulado anterior Q<input type="number" step="0.01" className={field} value={draft.saldoAnterior} onChange={e=>update('saldoAnterior',e.target.value)}/><span className="block text-xs text-gray-500">Saldo de apertura operativo sugerido; verifica si requiere ajuste.</span></label>
        </div><div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-5">{[['Tipo de cambio',cents(draft.usd)?(transfer/cents(draft.usd)).toFixed(2):'—'],['Ejecución',fmt(total)],['Comisión 5 %',fmt(commission)],['Diferencia',fmt(difference)],['Saldo acumulado',fmt(cents(draft.saldoAnterior)+difference)]].map(([label,value])=><div key={label} className="rounded-xl border border-gray-200 p-3 dark:border-gray-700"><p className="text-sm text-gray-500">{label}</p><p className="mt-1 font-semibold dark:text-white">{value}</p></div>)}</div>
        {Boolean(sums.comision)&&sums.comision!==commission&&<p className="mt-3 text-sm text-amber-700">Comisión registrada: {fmt(sums.comision)}. No coincide con el 5 % calculado.</p>}
      </CardBody></Card>
      <Card><CardHeader title="Movimientos del mes" description="Clasificación automática desde el registro. Solo revisa los movimientos históricos pendientes."/><CardBody>
        <p className="mb-3 text-sm text-gray-500">{report.movimientos.filter(m=>!draft.asignaciones[m.id]).length} sin clasificar · Traslados internos y anulados no incluidos.</p>
        <div className="max-h-[480px] overflow-auto"><table className="w-full min-w-[750px] text-left text-sm"><thead><tr className="border-b"><th className="p-2">Fecha / Cuenta</th><th className="p-2">Movimiento</th><th className="p-2">Importe</th><th className="p-2">Partida</th></tr></thead><tbody>{report.movimientos.map(m=><tr key={m.id} className="border-b border-gray-100 dark:border-gray-800"><td className="p-2">{displayDate(m.fecha)}<span className="block text-xs text-gray-500">{m.cuenta}</span></td><td className="p-2">{m.descripcion}<span className="block text-xs text-gray-500">{m.categoria??'Sin categoría'} · {m.tipo}</span></td><td className="p-2 whitespace-nowrap">{fmt(cents(m.importe))}</td><td className="p-2">{m.partidaInforme?<span className="block font-medium">{partName(m.partidaInforme)}<span className="block text-xs font-normal text-gray-500">Desde el registro</span></span>:<select aria-label={`Partida del movimiento ${m.id}`} className={field} value={draft.asignaciones[m.id]??''} onChange={e=>assign(m.id,e.target.value)}><option value="">Seleccionar</option><option value="excluir">Excluir del informe</option>{m.tipo==='INGRESO'?<option value="transferencia">Transferencia recibida VL</option>:<><option value="comision">Comisión 5 % (separada)</option>{report.institutional.grupos.map(g=><optgroup key={g.label||'otros'} label={g.label||'Otros'}>{g.items.map(p=><option key={p.key} value={p.key}>{p.label}</option>)}</optgroup>)}</>}</select>}</td></tr>)}</tbody></table></div>
      </CardBody></Card>
      <Card><CardHeader title="Ejecución presupuestaria" description="La ejecución proviene de los movimientos. Los ajustes sin movimiento requieren explicación."/><CardBody><div className="overflow-x-auto"><table className="w-full min-w-[920px] text-left text-sm"><thead><tr className="border-b text-gray-500">{['Accounting','Presupuesto Q','Ejecutado Q','% de ejecución','Explicación'].map(t=><th className="p-2" key={t}>{t}</th>)}</tr></thead><tbody>{report.institutional.grupos.map(g=>{
        const b=g.items.reduce((s,p)=>s+cents(draft.partidas[p.key].presupuesto),0),e=g.items.reduce((s,p)=>s+executed(p.key),0)
        return <GroupRows key={g.label||'otros'} group={g} budget={b} execution={e} draft={draft} sums={sums} onChange={part}/>
      })}</tbody></table></div></CardBody></Card>
      <Card><CardHeader title="Responsables"/><CardBody className="grid gap-3 sm:grid-cols-3">{([['elaborado','Elaborado por'],['aprobado','Aprobado por'],['revisado','Revisado por']] as const).map(([key,label])=><label key={key} className="space-y-1 text-sm">{label}<input className={field} maxLength={120} value={draft[key]} onChange={e=>update(key,e.target.value)}/></label>)}</CardBody></Card>
      {!dirty&&report.institutional.advertencias.length>0&&<div className="rounded-xl border border-amber-200 bg-amber-50 p-4 text-sm text-amber-900"><p className="font-medium">Pendientes antes de exportar</p>{report.institutional.advertencias.map((w,i)=><p key={i}>{w}</p>)}</div>}
      <div className="flex justify-end"><Button disabled={disabled} onClick={()=>void save()}><Save size={16}/> Guardar informe</Button></div>
    </fieldset>}
  </main>
}
function GroupRows({group,budget,execution,draft,sums,onChange}:{group:Report['institutional']['grupos'][number];budget:number;execution:number;draft:Draft;sums:Record<string,number>;onChange:(key:string,prop:keyof Partida,value:string)=>void}){
  return <>{group.label&&<tr className="bg-gray-100 font-semibold dark:bg-gray-800"><td className="p-2">{group.label}</td><td className="p-2">{fmt(budget)}</td><td className="p-2">{fmt(execution)}</td><td className="p-2">{pct(execution,budget)}</td><td/></tr>}{group.items.map(p=>{const value=draft.partidas[p.key],linked=sums[p.key]||0;return <tr key={p.key} className="border-b border-gray-100 dark:border-gray-800"><td className="p-2 w-[25%]">{p.label}</td><td className="p-2 w-[15%]"><input aria-label={`${p.label}: presupuesto`} type="number" min="0" step="0.01" className={field} value={value.presupuesto} onChange={e=>onChange(p.key,'presupuesto',e.target.value)}/></td><td className="p-2 w-[15%]">{linked?<><output className={field}>{fmt(linked)}</output><span className="text-xs text-gray-500">Automático</span>{value.manual!==''&&<button type="button" className="block text-xs text-brand-600 underline" onClick={()=>onChange(p.key,'manual','')}>Quitar ajuste anterior</button>}</>:value.manual!==''?<><input aria-label={`${p.label}: ajuste sin movimiento`} type="number" min="0" step="0.01" className={field} value={value.manual} onChange={e=>onChange(p.key,'manual',e.target.value)}/><button type="button" className="block text-xs text-brand-600 underline" onClick={()=>onChange(p.key,'manual','')}>Quitar ajuste</button></>:<><output className={field}>{fmt(0)}</output><button type="button" className="text-xs text-brand-600 underline" onClick={()=>onChange(p.key,'manual','0.00')}>Añadir ajuste</button></>}</td><td className="p-2 whitespace-nowrap">{pct(linked||cents(value.manual),cents(value.presupuesto))}</td><td className="p-2"><textarea aria-label={`${p.label}: explicación`} className={field} rows={2} maxLength={500} value={value.explicacion} onChange={e=>onChange(p.key,'explicacion',e.target.value)}/></td></tr>})}</>
}
