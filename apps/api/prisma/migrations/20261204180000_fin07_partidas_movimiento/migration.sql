ALTER TABLE "fin_movimiento" ADD COLUMN "partida_informe" VARCHAR(40);
ALTER TABLE "fin_movimiento" ADD COLUMN "importe_usd" DECIMAL(14,2) CHECK ("importe_usd" IS NULL OR "importe_usd" > 0);
