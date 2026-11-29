# FIX25 — Contador: único acceso al control financiero

## Alcance
- Control financiero (Bancos, Caja chica, Fondos médicos, Informe mensual): solo cuentas con el rol activo **Contador**. La excepción de Dirección general ya no aplica.
- API `/api/v1/finanzas/*`: autorización de Contador antes de ejecutar las consultas, descargar PDF/Excel o mutar movimientos. También se protege la ruta histórica `/api/v1/auditoria/control-financiero*`.
- Los roles históricos **Auditor** y **Contadora interna** se archivan sin borrarlos: dejan de aparecer en el catálogo y no son seleccionables para usuarios nuevos.
- La bitácora técnica en Auditoría permanece para Dirección general; no es el módulo financiero.
- No se cambian nombres, correos, contraseñas ni movimientos financieros. La cuenta que FIX21 ya asignó a Contador conserva ese rol.
- Si existen otras cuentas antiguas con únicamente el rol Auditor, sus permisos quedan inactivos: Dirección debe reasignarlas manualmente si corresponde. **No se transforman automáticamente en Contador**, para evitar concederles escritura financiera sin autorización.

## Antes de ejecutar
1. Confirma que FIX24 está aplicado y que el backend y frontend de tu rama están actualizados.
2. Respalda PostgreSQL. Comprueba `DATABASE_URL` antes de ejecutar migraciones.
3. Ejecuta `cd apps/api && npx prisma migrate deploy --config prisma7.config.ts`.
4. Reinicia el backend y vuelve a iniciar sesión en cada rol para verificar la navegación.

## Pruebas de acceso
- **Contador**: aparecen los cuatro submódulos; puede registrar, anular, subir comprobantes y exportar si mantiene los permisos FINANZAS correspondientes.
- **Dirección general**: no aparece Control financiero. Las URL `/finanzas/bancos`, `/finanzas/caja-chica`, `/finanzas/fondos-medicos`, `/finanzas/informe-mensual` muestran Acceso restringido y la API devuelve HTTP 403, incluso al descargar archivos.
- **Técnico y Coordinación**: misma prohibición de finanzas.
- **Administración > Usuarios**: no aparece Auditor como rol disponible. En Roles y permisos tampoco; no debe ser posible reactivarlo desde la API.
- **Administración > Roles y permisos**: intentar otorgar permisos financieros a un rol distinto de Contador devuelve 403.
- **Auditoría > Bitácora**: Dirección puede consultarla; Contador no.
- Prueba adicional: el asistente IA nunca debe extraer movimientos financieros en contexto de Dirección.

## Migración en Railway
La migración también debe ejecutarse en el entorno desplegado **antes de probar con los usuarios reales**, verificando primero si Railway ejecuta `migrate deploy` automáticamente. No subas archivos con contraseñas ni datos financieros de ejemplo.
