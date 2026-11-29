# FIX26 — Revisión transversal de adaptación móvil

Base: ZIP de ViviendasLeón recibido el 29 de noviembre de 2026. Cambios exclusivamente de frontend.

## Hallazgos confirmados en código

1. **Calendarios institucional, de visitas y capacitaciones:** imponían anchos mínimos de 650/560/560 px incluso en móviles de 320–430 px. Corregidos: calendario de 7 columnas fluido, eventos resumidos en una cifra por día y detalle disponible al pulsar esa cifra. La edición y la consulta de fechas siguen funcionando.
2. **Selectores:** se localizaron 115 `<select>` nativos repartidos por 44 componentes. En Android/iOS estos abrían el selector del sistema. Fueron sustituidos por `AdaptiveSelect`: panel propio, búsqueda cuando hay muchas opciones, lista táctil de ancho completo en teléfonos, teclado y popover nativo en el *top layer* para funcionar también dentro de modales. El elemento select original se conserva de forma invisible para mantener nombres, valores y validación HTML de los formularios.
3. **Estructura principal:** el contenedor central, imágenes, campos, texto largo, tablas compartidas y diálogos cuentan con límites de anchura para que el zoom del navegador no sea necesario.
4. **Tablas de datos:** continúan con desplazamiento horizontal dentro de su propia región (es deliberado para no perder columnas contables o de auditoría), no con desplazamiento de toda la pantalla.
5. **PWA/Workbox:** se mantiene el límite existente de 5 MiB y no se incorporan librerías de UI nuevas.

## Cobertura de revisión estática por áreas

| Área | Pantallas y elementos |
| --- | --- |
| Sesiones y perfil | Iniciar sesión, establecer contraseña, mi perfil, menús de usuario |
| Dashboard | Inicio, indicadores, filtros, reportes de programas |
| Familias | Listado, registro, expediente, edición, integrantes, programas |
| Gestión agrícola | Huertos y detalle, cultivos, siembras, cosechas, insumos y clasificaciones |
| Agenda | Calendario institucional, calendario de visitas, calendario de capacitaciones, programación y reprogramación |
| Visitas | Registro multipaso, evaluaciones, producción, compromisos, historial |
| Capacitaciones | Agendar, registrar, historial, asistencia |
| Reportes | Informe semestral, análisis asistido y chat, alertas, exportaciones |
| Administración | Usuarios, roles y permisos, comunidades, municipios, programas y cambios |
| Finanzas | Bancos, caja chica, fondos médicos, informe mensual, movimientos y comprobantes |
| Auditoría | Bitácora y consulta de operaciones |
| Notificaciones y modo de campo | Centro de notificaciones, invitaciones, preparación offline, cola y sincronización |

## Comprobaciones automáticas

```bash
node node_modules/typescript/bin/tsc -p apps/web/tsconfig.app.json --noEmit
node --test apps/web/tests/fix26-responsive-audit.test.mjs
npm run build -w @viviendas-leon/web
```

Las pruebas de layout anteriores son de **estructura y código**; no equivalen a pruebas end-to-end de cada rol con datos reales. La compilación completa de Vite debe ejecutarse en Windows o CI porque el ZIP adjunta el binding nativo de Rolldown para Windows.

## Aceptación visual antes de integrar en main

Comprobar con sesión autorizada según el rol, en Chrome Android y Safari iOS cuando estén disponibles; en DevTools usar 320×640, 375×667, 390×844, 412×915, 768×1024 y escritorio 1280 px. Probar tema claro/oscuro, modo horizontal y teclado virtual.

- Las tres agendas muestran los siete días sin zoom ni cortes; el número de actividades abre el detalle correcto.
- Los selectores en listas y formularios, también dentro de modales, abren opciones en el diseño institucional; el valor queda guardado y se envía a la API.
- En el wizard de familias, el registro de visitas de tres pasos, siembras y compras, todos los campos y botones caben y permiten desplazamiento vertical.
- Las tablas extensas de Finanzas, Usuarios, Historial y Auditoría se desplazan *dentro* de su tarjeta, sin ampliar el ancho de toda la página.
- Formularios: probar campos obligatorios, fecha, cancelación de selección, filtros, guardado, reapertura, validación y acceso con teclado.
- Confirmar el menú lateral, avatar, notificaciones y encabezado a 320 px.
- Confirmar que la PWA abra, que los archivos precargados no excedan el nuevo límite y que la pantalla offline no cambie.

Diagnóstico rápido en consola del navegador, estando en la pantalla a evaluar:

```js
const width = document.documentElement.clientWidth;
console.table([...document.querySelectorAll('main *')]
  .filter(e => {
    const r = e.getBoundingClientRect();
    return r.width && (r.left < -2 || r.right > width + 2) &&
      !e.closest('[class*="overflow-x-auto"]');
  })
  .slice(0, 25)
  .map(e => ({ tag: e.tagName, className: String(e.className).slice(0, 85),
    left: Math.round(e.getBoundingClientRect().left), right: Math.round(e.getBoundingClientRect().right) })));
```

**Limitación:** no se dispone de una sesión de prueba ni de una API PostgreSQL de la organización dentro de este entorno. La validación visual de todas las rutas autenticadas y el comportamiento de selectores con datos reales siguen siendo pruebas de aceptación en el dispositivo.
