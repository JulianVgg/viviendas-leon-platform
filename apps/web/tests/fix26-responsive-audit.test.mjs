import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'
import { resolve, dirname } from 'node:path'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../src')
const read = path => readFileSync(resolve(root, path), 'utf8')
function tsxFiles(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap(entry =>
    entry.isDirectory() ? tsxFiles(resolve(dir, entry.name)) : entry.name.endsWith('.tsx') ? [resolve(dir, entry.name)] : [])
}

test('formularios: los selectores visibles reutilizan el selector institucional en todos los módulos', () => {
  const files = tsxFiles(root)
  const native = files.filter(path => path !== resolve(root, 'components/ui/AdaptiveSelect.tsx') && /<select\b/.test(readFileSync(path, 'utf8')))
  assert.deepEqual(native, [], `Selectores nativos: ${native.join(', ')}`)
  assert.ok(files.filter(path => /<AdaptiveSelect\b/.test(readFileSync(path, 'utf8'))).length >= 40)
})

test('menús móviles: se muestran en el top layer, funcionan en diálogos y admiten búsqueda', () => {
  const source = read('components/ui/AdaptiveSelect.tsx')
  for (const token of ['popover="manual"', 'showPopover', 'hidePopover', "closest('dialog[open]')", 'role="listbox"', 'aria-expanded', 'aria-required', 'type="search"', 'onInvalid', 'onKeyDown']) {
    assert.ok(source.includes(token), `Falta ${token}`)
  }
})

test('calendarios: ninguno impone un ancho de 560/650px a un teléfono', () => {
  for (const path of [
    'features/visits/pages/VisitAgendaPage.tsx',
    'features/calendar/pages/InstitutionalCalendarPage.tsx',
    'features/training/pages/TrainingAgendaPage.tsx',
  ]) {
    const source = read(path)
    assert.doesNotMatch(source, /min-w-\[(560|650)px\]/)
    assert.match(source, /sm:hidden/)
    assert.match(source, /grid-cols-7/)
  }
})

test('layout: ancho flexible, campos móviles legibles, diálogos dentro del viewport', () => {
  assert.match(read('app/layout/AppLayout.tsx'), /min-w-0 w-full max-w-screen-2xl/)
  const css = read('index.css')
  assert.match(css, /max-width: 100%/)
  assert.match(css, /font-size: 16px/)
  assert.match(css, /dialog\[open\]/)
})

test('tables: scroll horizontal local sin obligar zoom en el navegador', () => {
  const source = read('components/ui/DataTable.tsx')
  assert.match(source, /overflow-x-auto/)
  assert.match(source, /break-words/)
  assert.match(source, /tabIndex=\{0\}/)
})

test('PWA: FIX26 no reduce el margen de precaché de Workbox', () => {
  const vite = readFileSync(resolve(root, '../vite.config.ts'), 'utf8')
  assert.match(vite, /maximumFileSizeToCacheInBytes:\s*5\s*\*\s*1024\s*\*\s*1024/)
})
