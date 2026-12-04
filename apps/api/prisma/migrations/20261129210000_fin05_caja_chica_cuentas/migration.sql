-- Cuentas de gasto específicas de la liquidación de caja chica.
-- Se conservan las categorías e identificadores de todos los movimientos anteriores.
INSERT INTO "fin_categoria" ("nombre", "grupo") VALUES
('Gastos Administrativos - Internet', 'GASTOS'),
('Gastos Administrativos - Luz y agua', 'GASTOS'),
('Gastos Administrativos - Transporte Administrativo', 'GASTOS'),
('Gastos Administrativos - Equipo de computación', 'GASTOS'),
('Adquisiciones de Mobiliario y Equipo - Mobiliario y Equipo', 'GASTOS'),
('Huerto - Transporte', 'GASTOS'),
('Huerto - Alimentación', 'GASTOS'),
('Huerto - Semillas y pilones', 'GASTOS'),
('OTROS - Otros gastos', 'GASTOS')
ON CONFLICT ("nombre") DO NOTHING;
