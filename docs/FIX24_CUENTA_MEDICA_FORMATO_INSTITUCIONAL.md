# FIX24 — Cuenta médica (formato institucional)

Este cambio modifica **exclusivamente** la exportación de Fondos médicos (PDF y Excel) y la captura de número de documento. No altera Caja chica, Bancos ni Informe mensual.

## Cómo preparar el libro

1. Iniciar sesión con el rol **Contador** y entrar en **Control financiero → Fondos médicos**.
2. Crear un fondo con el nombre de la cuenta bancaria y su número de referencia. La fecha de apertura corresponde al comienzo del control.
3. Agregar una **subcuenta por columna** del documento original (por ejemplo, `VL` para el saldo general y las subcuentas de las personas autorizadas). Registrar el **saldo inicial** real de cada una una sola vez. No copiar los importes ni las firmas del archivo de referencia si son solo de prueba.
4. En **Registrar movimiento** completar: ingreso o egreso, fecha, importe, categoría, subcuenta, **número de documento** y descripción. El número de documento es obligatorio para movimientos médicos nuevos. Para un abono que se distribuye entre varias personas, registrar la parte de cada una con la **misma fecha, número de documento, descripción y tipo**; así la exportación los presenta juntos en un renglón, como el libro original. El sistema registra cada parte como movimiento independiente para mantener el saldo por persona.
5. Elegir el mes en **Movimientos** y pulsar **PDF** o **Excel**.

## Estructura de exportación

- Tamaño carta horizontal en PDF y Excel.
- Logotipo de la institución, título **LIBRO AUXILIAR DE BANCOS**, cuenta bancaria, número, mes y moneda.
- `No.`, `Fecha`, `Tipo de Doc`, `Descripción del Movimiento`.
- Grupos de columnas `Ingresos`, `Egresos` y `Saldos`, con una columna en cada grupo por subcuenta; saldos iniciales por subcuenta.
- Excel mantiene veinte renglones como mínimo. PDF muestra hasta veinte por página, ajusta las descripciones largas y continúa en otra página cuando es necesario.
- Totales por subcuenta, ingresos disponibles (saldo de apertura + ingresos del mes), egresos, saldo del mes, firmas **en blanco** y fecha de revisión.
- Cuando hay más de cinco subcuentas se crean hojas o páginas adicionales por bloques; no se descartan personas ni movimientos.
- Los movimientos anulados no afectan el saldo ni los totales.
- El PDF no copia el archivo de referencia ni datos o firmas personales; los valores proceden de la base de datos y los espacios de firmas permanecen vacíos.
- La exportación solo se permite si existen subcuentas médicas y los movimientos activos tienen una subcuenta válida.

## Pruebas recomendadas

- Una cuenta de prueba con cinco subcuentas (una `VL` si corresponde), cada una con un saldo inicial diferente.
- Un abono compartido con la misma referencia y fecha, registrado en tres subcuentas. Debe salir **en un solo renglón** en PDF y Excel, con tres importes de ingreso y los saldos correspondientes.
- Un egreso en solo una subcuenta. Las otras no deben cambiar.
- Un movimiento anulado. No debe sumarse ni restarse.
- Una descripción larga. Debe quedar completa, sin corte, en los dos formatos.
- Más de veinte movimientos y más de cinco subcuentas. Ninguno debe perderse.
- Comprobar los saldos finales de todas las personas contra los registros y el documento de trabajo.

## Despliegue

El parche **no** añade paquetes, migraciones o recursos al cliente Web. El `vite.config.ts` del ZIP de noviembre ya contiene `workbox.maximumFileSizeToCacheInBytes = 5 * 1024 * 1024`; este ajuste se conserva intacto. De todas formas, verificar el build de Web antes de crear el PR y que los recursos críticos de la PWA figuren en el precache.
