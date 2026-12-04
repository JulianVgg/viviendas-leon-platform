import { forwardRef, useEffect, useRef, useState, type ChangeEvent, type InputHTMLAttributes } from 'react'
import { CalendarDays } from 'lucide-react'
import { displayDate, parseDisplayDate } from '@/app/lib/displayDate'

/** Visible DD/MM/YYYY, independent of browser language; ISO remains the form/API value.
 * The original onChange contract (target.value) is preserved for existing forms. */
const LocalDateInput = forwardRef<HTMLInputElement, InputHTMLAttributes<HTMLInputElement>>(function LocalDateInput(
  { value, defaultValue, onChange, className='', min, max, disabled, readOnly, required, name, type: _type, ...rest }, forwardedRef,
) {
  const iso = String(value ?? defaultValue ?? '')
  const [text, setText] = useState(() => displayDate(iso))
  const nativeRef = useRef<HTMLInputElement>(null)
  const visibleRef = useRef<HTMLInputElement>(null)
  const lastEmitted = useRef<string|null>(null)
  useEffect(() => {
    if(lastEmitted.current === iso) { lastEmitted.current=null; return }
    setText(displayDate(iso)); lastEmitted.current=null
  }, [iso])
  const parsed = text ? parseDisplayDate(text) : ''
  const invalid = text!=='' && (!parsed || (min!==undefined&&parsed<String(min)) || (max!==undefined&&parsed>String(max)))
  useEffect(()=>{visibleRef.current?.setCustomValidity(invalid?'Ingresa una fecha válida en formato dd/mm/aaaa, dentro del período permitido.':'')},[invalid])
  function emit(next:string) {
    const native = nativeRef.current
    if(!native)return
    native.value=next
    lastEmitted.current=next===iso?null:next
    if(next!==iso)onChange?.({target:native,currentTarget:native} as ChangeEvent<HTMLInputElement>)
  }
  function changeText(raw:string) {
    const digits=raw.replace(/\D/g,'').slice(0,8)
    const formatted=[digits.slice(0,2),digits.slice(2,4),digits.slice(4,8)].filter(Boolean).join('/')
    setText(formatted)
    const next=parseDisplayDate(formatted)
    emit(next&&(!min||next>=String(min))&&(!max||next<=String(max))?next:'')
  }
  return <span className="relative block min-w-0">
    <input {...rest} ref={node=>{visibleRef.current=node;if(typeof forwardedRef==='function')forwardedRef(node);else if(forwardedRef)forwardedRef.current=node}} type="text" inputMode="numeric" maxLength={10}
      value={text} placeholder="dd/mm/aaaa" disabled={disabled} readOnly={readOnly} required={required} aria-invalid={invalid||rest['aria-invalid']}
      className={`${className} pe-10`} onChange={e=>changeText(e.target.value)}/>
    <button type="button" aria-label="Abrir calendario" disabled={disabled||readOnly} className="absolute inset-y-0 end-0 flex w-10 items-center justify-center text-gray-500 disabled:opacity-50" onClick={()=>{try{nativeRef.current?.showPicker()}catch{nativeRef.current?.focus()}}}><CalendarDays size={16}/></button>
    <input ref={nativeRef} type="date" lang="es-GT" name={name} aria-label="Calendario" tabIndex={-1} disabled={disabled||readOnly} min={min} max={max} value={iso} className="absolute bottom-0 end-0 h-full w-10 cursor-pointer opacity-0" onClick={e=>{try{e.currentTarget.showPicker()}catch{/* El selector nativo sigue disponible. */}}} onChange={e=>{setText(displayDate(e.target.value));emit(e.target.value)}}/>
  </span>
})
export default LocalDateInput
