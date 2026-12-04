-- FIN-04: Control financiero exclusivo del rol activo Contador.
-- Los roles históricos permanecen archivados para conservar la trazabilidad.
-- No se reasignan automáticamente otros usuarios antiguos de Auditor a Contador.
BEGIN;

DO $$
DECLARE
  contador_id INTEGER;
BEGIN
  SELECT id INTO contador_id FROM rol WHERE nombre = 'Contador' AND activo = TRUE;
  IF contador_id IS NULL THEN
    RAISE EXCEPTION 'Falta el rol activo Contador. Ejecuta primero la migración FIN-02.';
  END IF;

  -- Retirar las denominaciones antiguas de todos los selectores de roles.
  UPDATE rol SET activo = FALSE
  WHERE nombre IN ('Auditor', 'Contadora interna') AND id <> contador_id;

  -- No conceder accesos financieros a Dirección ni a ningún otro rol.
  DELETE FROM rol_permiso rp USING permiso p
  WHERE rp.permiso_id = p.id AND rp.rol_id <> contador_id
    AND p.codigo IN (
      'PANTALLA_CONTROL_FINANCIERO', 'PANTALLA_FINANZAS_BANCOS',
      'PANTALLA_FINANZAS_CAJA', 'PANTALLA_FINANZAS_MEDICOS',
      'PANTALLA_FINANZAS_INFORME', 'FINANZAS_WRITE', 'FINANZAS_ANULAR'
    );

  -- Garantizar que el Contador actual conserve las funciones de sus cuatro libros.
  INSERT INTO rol_permiso (rol_id, permiso_id)
  SELECT contador_id, p.id FROM permiso p
  WHERE p.codigo IN (
    'PANTALLA_CONTROL_FINANCIERO', 'PANTALLA_FINANZAS_BANCOS',
    'PANTALLA_FINANZAS_CAJA', 'PANTALLA_FINANZAS_MEDICOS',
    'PANTALLA_FINANZAS_INFORME', 'FINANZAS_WRITE', 'FINANZAS_ANULAR'
  ) ON CONFLICT (rol_id, permiso_id) DO NOTHING;

  -- La bitácora de operaciones sigue siendo exclusiva de Dirección.
  DELETE FROM rol_permiso rp USING permiso p
  WHERE rp.permiso_id = p.id AND rp.rol_id = contador_id
    AND p.codigo IN ('PANTALLA_AUDITORIA', 'PANTALLA_BITACORA');
END $$;

COMMIT;
