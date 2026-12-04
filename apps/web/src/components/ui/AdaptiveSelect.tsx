import { useEffect, useId, useLayoutEffect, useRef, useState, type ChangeEvent, type SelectHTMLAttributes } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Search, X } from 'lucide-react'

/** A native form select backed by an accessible, touch-friendly visual picker.
 *  Options and events retain the regular <select> contract used by existing forms.
 */
type Props = SelectHTMLAttributes<HTMLSelectElement>
type Item = { value: string; label: string; disabled: boolean }

export default function AdaptiveSelect({ children, className = '', onChange, value, defaultValue, disabled, required, id, name, ...rest }: Props) {
  const selectRef = useRef<HTMLSelectElement>(null)
  const triggerRef = useRef<HTMLButtonElement>(null)
  const panelRef = useRef<HTMLDivElement>(null)
  const listId = useId()
  const [open, setOpen] = useState(false)
  const [displayLabel, setDisplayLabel] = useState('Seleccionar')
  const [search, setSearch] = useState('')
  const [position, setPosition] = useState({ left: 0, top: 0, width: 200, maxHeight: 300, above: false })
  const [uncontrolled, setUncontrolled] = useState(defaultValue === undefined ? '' : String(defaultValue))
  const items: Item[] = selectRef.current ? Array.from(selectRef.current.options).map(option => ({
    value: option.value, label: option.label, disabled: option.disabled || Boolean(option.closest('optgroup[disabled]')),
  })) : []
  const selectedValue = value !== undefined ? String(value) : uncontrolled
  useLayoutEffect(() => {
    const options = Array.from(selectRef.current?.options ?? [])
    const found = options.find(option => option.value === selectedValue)
    const next = found?.label ?? 'Seleccionar'
    setDisplayLabel(previous => previous === next ? previous : next)
  })
  const filtered = items.filter(option => option.label.toLocaleLowerCase('es-GT').normalize('NFD').replace(/[\u0300-\u036f]/g, '').includes(search.toLocaleLowerCase('es-GT').normalize('NFD').replace(/[\u0300-\u036f]/g, '')))

  function close() { setOpen(false); setSearch('') }
  function updatePosition() {
    const rect = triggerRef.current?.getBoundingClientRect()
    if (!rect) return
    const availableBelow = window.innerHeight - rect.bottom - 12
    const above = availableBelow < 230 && rect.top > availableBelow
    setPosition({ left: Math.max(8, Math.min(rect.left, window.innerWidth - Math.max(230, rect.width) - 8)),
      top: above ? rect.top - 8 : rect.bottom + 6, width: Math.min(Math.max(rect.width, 230), window.innerWidth - 16),
      maxHeight: Math.max(130, Math.min(340, above ? rect.top - 16 : availableBelow)), above })
  }
  useEffect(() => {
    if (!open) return
    updatePosition()
    function down(event: PointerEvent) {
      const target = event.target as Node
      if (!panelRef.current?.contains(target) && !triggerRef.current?.contains(target)) close()
    }
    function key(event: KeyboardEvent) { if (event.key === 'Escape') { close(); triggerRef.current?.focus() } }
    function reposition() { updatePosition() }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    window.addEventListener('resize', reposition)
    window.addEventListener('scroll', reposition, true)
    return () => {
      document.removeEventListener('pointerdown', down)
      document.removeEventListener('keydown', key)
      window.removeEventListener('resize', reposition)
      window.removeEventListener('scroll', reposition, true)
    }
  }, [open])
  useEffect(() => { if (disabled) close() }, [disabled])
  // Popover uses the browser top layer, so its menu also works inside <dialog>.
  useEffect(() => {
    if (!open) return
    const panel = panelRef.current
    if (!panel) return
    panel.showPopover?.()
    const searchField = panel.querySelector<HTMLInputElement>('input[type=search]')
    const firstOption = panel.querySelector<HTMLButtonElement>('[role=option]:not(:disabled)')
    ;(searchField ?? firstOption)?.focus({ preventScroll: true })
    return () => { if (panel.matches(':popover-open')) panel.hidePopover?.() }
  }, [open])
  function choose(next: Item) {
    if (next.disabled) return
    const select = selectRef.current
    if (!select) return
    select.value = next.value
    if (value === undefined) setUncontrolled(next.value)
    // Existing screens read event.target.value, .name or .selectedOptions.
    onChange?.({ target: select, currentTarget: select } as ChangeEvent<HTMLSelectElement>)
    close()
    triggerRef.current?.focus({ preventScroll: true })
  }
  const isMobile = typeof window !== 'undefined' && window.matchMedia('(max-width: 639px)').matches
  const display = displayLabel
  return <span className="relative block min-w-0" data-adaptive-select>
    <select {...rest} ref={selectRef} name={name} value={value} defaultValue={defaultValue} id={undefined}
      aria-hidden="true" tabIndex={-1} disabled={disabled} required={required}
      onFocus={() => { if (!disabled) { updatePosition(); setOpen(true); triggerRef.current?.focus({ preventScroll: true }) } }}
      onInvalid={event => { event.preventDefault(); updatePosition(); setOpen(true); triggerRef.current?.focus() }}
      className="pointer-events-none absolute h-px w-px opacity-0" onChange={onChange}>
      {children}
    </select>
    <button ref={triggerRef} id={id} type="button" disabled={disabled} aria-required={required || undefined}
      aria-label={rest['aria-label']} aria-describedby={rest['aria-describedby']} aria-invalid={rest['aria-invalid']} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined}
      className={`${className} flex min-h-11 w-full min-w-0 items-center justify-between gap-2 text-left disabled:cursor-not-allowed disabled:opacity-60`}
      onClick={() => { if (disabled) return; updatePosition(); setOpen(previous => !previous) }}
      onKeyDown={event => { if (event.key === 'ArrowDown' || event.key === ' ' || event.key === 'Enter') { event.preventDefault(); updatePosition(); setOpen(true) } }}>
      <span className="min-w-0 flex-1 truncate">{display}</span><ChevronDown size={16} className="shrink-0 opacity-60" aria-hidden="true"/>
    </button>
    {open && !disabled && createPortal(<div ref={panelRef} popover="manual" role="dialog" aria-label={selectRef.current?.getAttribute('aria-label') || name || 'Seleccionar opción'} aria-modal={isMobile || undefined}
      onClick={event => {
        if (event.target !== event.currentTarget) return
        const bounds = event.currentTarget.getBoundingClientRect()
        if (event.clientY < bounds.top || event.clientX < bounds.left || event.clientX > bounds.right) close()
      }}
      onKeyDown={event => {
        if (event.key !== 'ArrowDown' && event.key !== 'ArrowUp') return
        const options = Array.from(panelRef.current?.querySelectorAll<HTMLButtonElement>('[role=option]:not(:disabled)') ?? [])
        if (!options.length) return
        const current = options.indexOf(document.activeElement as HTMLButtonElement)
        event.preventDefault()
        const direction = event.key === 'ArrowDown' ? 1 : -1
        options[(current + direction + options.length) % options.length]?.focus()
      }}
      className={isMobile ? 'adaptive-select-mobile fixed inset-x-0 bottom-0 z-[1000] max-h-[75dvh] overflow-hidden rounded-t-2xl border border-gray-200 bg-white shadow-2xl dark:border-gray-700 dark:bg-gray-900' : 'fixed z-[1000] overflow-hidden rounded-xl border border-gray-200 bg-white shadow-xl dark:border-gray-700 dark:bg-gray-900'}
      style={isMobile ? { inset: 'auto 0 0', margin: 0, width: '100%' } : { inset: 'auto', margin: 0, left: position.left, top: position.top, width: position.width, maxHeight: position.maxHeight, transform: position.above ? 'translateY(-100%)' : undefined }}>
      {isMobile && <div className="flex items-center justify-between border-b border-gray-100 px-4 py-3 dark:border-gray-800"><span className="text-sm font-semibold">Seleccionar opción</span><button type="button" className="rounded-lg p-2" aria-label="Cerrar opciones" onClick={close}><X size={18}/></button></div>}
      {items.length > 7 && <div className="relative border-b border-gray-100 p-2 dark:border-gray-800"><Search size={16} className="pointer-events-none absolute left-5 top-1/2 -translate-y-1/2 text-gray-400"/><input autoFocus type="search" aria-label="Buscar opción" placeholder="Buscar..." className="w-full rounded-lg border border-gray-200 bg-white py-2 pl-9 pr-3 text-base dark:border-gray-700 dark:bg-gray-800" value={search} onChange={event => setSearch(event.target.value)}/></div>}
      <div id={listId} role="listbox" aria-label={selectRef.current?.getAttribute('aria-label') || name || 'Opciones'} className="custom-scrollbar max-h-[55dvh] overflow-y-auto overscroll-contain p-1.5" style={!isMobile ? { maxHeight: Math.max(100, position.maxHeight - (items.length > 7 ? 60 : 0)) } : undefined}>
        {filtered.map((item, index) => <button key={`${item.value}-${index}`} type="button" role="option" aria-selected={item.value === selectedValue} disabled={item.disabled}
          className={`flex min-h-11 w-full items-center justify-between gap-2 rounded-lg px-3 py-2 text-left text-sm disabled:opacity-40 ${item.value === selectedValue ? 'bg-brand-50 font-medium text-brand-700 dark:bg-brand-500/15 dark:text-brand-200' : 'text-gray-800 hover:bg-gray-50 dark:text-gray-200 dark:hover:bg-gray-800'}`}
          onClick={() => choose(item)}><span className="min-w-0 break-words">{item.label}</span>{item.value === selectedValue && <Check size={17} className="shrink-0"/>}</button>)}
        {!filtered.length && <p className="p-3 text-sm text-gray-500">Sin coincidencias</p>}
      </div>
    </div>, triggerRef.current?.closest('dialog[open]') ?? document.body)}
  </span>
}
