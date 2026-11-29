-- Geographic column + index. Only exact/city/admin1 precision rows have
-- coordinates; country-level or unknown locations stay NULL by design.
CREATE EXTENSION IF NOT EXISTS postgis;

ALTER TABLE event_locations
  ADD COLUMN geog geography(Point, 4326)
  GENERATED ALWAYS AS (
    CASE WHEN latitude IS NOT NULL
         THEN ST_SetSRID(ST_MakePoint(longitude, latitude), 4326)::geography END
  ) STORED;

CREATE INDEX event_locations_geog_idx ON event_locations USING gist (geog);
