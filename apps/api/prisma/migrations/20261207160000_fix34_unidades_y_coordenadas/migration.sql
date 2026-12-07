-- FIX34: catálogo y ubicaciones institucionales (PDF, páginas 2 y 3).
-- Datos privados: mantener este repositorio y sus respaldos bajo acceso autorizado.
BEGIN;
INSERT INTO unidad_medida (codigo, nombre, abreviatura, activo)
VALUES ('MANOJO', 'Manojo', 'manojos', TRUE)
ON CONFLICT (codigo) DO UPDATE SET activo = TRUE;

-- Reconoce la grafía existente, sin crear un cultivo duplicado.
INSERT INTO cultivo (nombre, activo)
SELECT 'Arveja', TRUE
WHERE NOT EXISTS (SELECT 1 FROM cultivo WHERE lower(trim(nombre)) IN ('arveja','arvejas','alberja','alberjas'));

-- Normaliza únicamente diferencias ortográficas (acentos, espacios y apóstrofos).
-- No usa IDs fijos ni coincidencias parciales. No modifica coordenadas existentes.
CREATE TEMP TABLE fix34_ubicaciones (nombre text, comunidad text, lat double precision, lon double precision) ON COMMIT DROP;
INSERT INTO fix34_ubicaciones VALUES
 ('Elma Xitamul','Paxub',14.80392,-91.26292),
 ('Santa Bernarda','Paxub',14.80395,-91.26323),
 ('Micaela Calel','Paxub',14.8035,-91.26306),
 ('Juana Manuela','Paxub',14.80349,-91.26269),
 ('Narcisa Yaxon','Paxub',14.80396,-91.26535),
 ('Rosa Romelia','Los Planes',14.81758,-91.26146),
 ('Vilma Cotiy','Los Planes',14.8154,-91.26126),
 ('Magdalena Lopez','Los Planes',14.81102,-91.26735),
 ('Mauza Chamorro','Los Planes',14.8142,-91.26475),
 ('Juana Francisca Chamorro','Los Planes',14.81598,-91.26286),
 ('Kevin Xitamul','Barrio La Esperanza',14.79825,-91.26462),
 ('Juan Diego Jeteyá','Payajut',14.82177,-91.27526),
 ('Dina Xitamul','Payajut',14.82529,-91.27674),
 ('Cecilia Cochoy','Payajut',14.8196,-91.27436),
 ('Martina','Payajut',14.81949,-91.27438),
 ('Angelica de Morales','Ciénaga Grande',14.79899,-91.2507),
 ('Eva','Los Planes',14.81422,-91.26188),
 ('Reina Lopez Tunay','Los Planes',14.8165,-91.26194),
 ('Edna Can','Los Planes',14.81081,-91.26386);

CREATE FUNCTION pg_temp.fix34_normalizar(t text) RETURNS text
LANGUAGE sql IMMUTABLE STRICT AS $$
 SELECT trim(regexp_replace(regexp_replace(translate(lower(t), 'áéíóúüñ', 'aeiouun'), '[''’‘´`]', '', 'g'), '[[:space:]]+', ' ', 'g'));
$$;

DO $$
DECLARE r record; ids integer[]; objetivo integer; actualizadas integer := 0;
        existentes integer := 0; pendientes integer := 0; n integer;
BEGIN
  FOR r IN SELECT * FROM fix34_ubicaciones LOOP
    SELECT array_agg(DISTINCT f.id) INTO ids
    FROM familia f JOIN comunidad c ON c.id = f.comunidad_id
    JOIN municipio m ON m.id = c.municipio_id
    WHERE pg_temp.fix34_normalizar(m.nombre) = 'santa lucia utatlan'
      AND pg_temp.fix34_normalizar(c.nombre) = pg_temp.fix34_normalizar(r.comunidad)
      AND (pg_temp.fix34_normalizar(f.nombre_referencia) = pg_temp.fix34_normalizar(r.nombre)
        OR EXISTS (SELECT 1 FROM integrante_familia i WHERE i.familia_id = f.id AND pg_temp.fix34_normalizar(i.nombre_completo) = pg_temp.fix34_normalizar(r.nombre)));
    IF coalesce(cardinality(ids),0) <> 1 THEN
      pendientes := pendientes + 1;
      RAISE WARNING 'FIX34: coincidencia ausente o ambigua para % / %; sin modificar.', r.nombre, r.comunidad;
      CONTINUE;
    END IF;
    objetivo := ids[1];
    UPDATE familia SET latitud = r.lat, longitud = r.lon
      WHERE id = objetivo AND latitud IS NULL AND longitud IS NULL;
    GET DIAGNOSTICS n = ROW_COUNT;
    IF n = 1 THEN actualizadas := actualizadas + 1;
    ELSIF EXISTS (SELECT 1 FROM familia WHERE id = objetivo AND latitud = r.lat AND longitud = r.lon) THEN
      existentes := existentes + 1;
    ELSE
      pendientes := pendientes + 1;
      RAISE WARNING 'FIX34: familia % tiene coordenadas distintas; conservar y revisar.', objetivo;
    END IF;
  END LOOP;
  RAISE NOTICE 'FIX34: % actualizadas, % ya correctas, % pendientes.', actualizadas, existentes, pendientes;
END $$;
DROP FUNCTION pg_temp.fix34_normalizar(text);
COMMIT;
