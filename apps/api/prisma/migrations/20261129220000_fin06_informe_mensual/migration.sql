-- Borrador mensual editable; los movimientos contables originales no se modifican.
CREATE TABLE "fin_informe_mensual" (
  "id" SERIAL PRIMARY KEY,
  "mes" VARCHAR(7) NOT NULL UNIQUE CHECK ("mes" ~ '^[0-9]{4}-(0[1-9]|1[0-2])$'),
  "datos" JSONB NOT NULL,
  "actualizado_en" TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  "actualizado_por_id" INTEGER NOT NULL REFERENCES "usuario"("id") ON DELETE RESTRICT
);
