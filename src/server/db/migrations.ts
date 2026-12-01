import type { Db } from './index.js';
import { logger } from '../logger.js';

/**
 * Forward-only, ordered schema migrations. Never edit a migration that has shipped;
 * add a new one instead.
 */
const migrations: { version: number; name: string; sql: string }[] = [
  {
    version: 1,
    name: 'initial schema',
    sql: `
CREATE TABLE users (
  id            SERIAL PRIMARY KEY,
  email         TEXT NOT NULL CHECK (length(email) BETWEEN 3 AND 254),
  name          TEXT NOT NULL CHECK (length(btrim(name)) > 0),
  role          TEXT NOT NULL CHECK (role IN ('admin','editor','viewer')),
  password_hash TEXT NOT NULL,
  active        BOOLEAN NOT NULL DEFAULT TRUE,
  must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_login_at TIMESTAMPTZ
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(email));

CREATE TABLE sessions (
  id           TEXT PRIMARY KEY,               -- sha256(token); the raw token only lives in the cookie
  user_id      INT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  expires_at   TIMESTAMPTZ NOT NULL,
  last_seen_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  user_agent   TEXT NOT NULL DEFAULT '',
  ip           TEXT NOT NULL DEFAULT ''
);
CREATE INDEX sessions_user_idx ON sessions (user_id);

CREATE TABLE locations (
  id         SERIAL PRIMARY KEY,
  room       TEXT NOT NULL CHECK (length(btrim(room)) > 0),
  rack       TEXT NOT NULL DEFAULT '',
  shelf      TEXT NOT NULL DEFAULT '',
  bin        TEXT NOT NULL DEFAULT '',
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX locations_uq ON locations (lower(room), lower(rack), lower(shelf), lower(bin));

CREATE TABLE people (
  id         SERIAL PRIMARY KEY,
  name       TEXT NOT NULL CHECK (length(btrim(name)) > 0),
  email      TEXT NOT NULL DEFAULT '',
  active     BOOLEAN NOT NULL DEFAULT TRUE,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX people_name_uq ON people (lower(name));

-- Item IDs are never reused: each category has a monotonically increasing counter.
CREATE TABLE category_counters (
  category TEXT PRIMARY KEY CHECK (category IN ('ELE','HW','OFF')),
  next_val INT NOT NULL DEFAULT 1
);
INSERT INTO category_counters (category) VALUES ('ELE'),('HW'),('OFF');

CREATE TABLE images (
  id          UUID PRIMARY KEY,
  full_data   BYTEA NOT NULL,
  thumb_data  BYTEA NOT NULL,
  mime        TEXT NOT NULL,
  width       INT NOT NULL,
  height      INT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by  INT REFERENCES users(id)
);

CREATE TABLE items (
  id              SERIAL PRIMARY KEY,
  item_code       TEXT NOT NULL UNIQUE,
  category        TEXT NOT NULL CHECK (category IN ('ELE','HW','OFF')),
  name            TEXT NOT NULL CHECK (length(btrim(name)) > 0),
  image_id        UUID REFERENCES images(id),
  location_id     INT REFERENCES locations(id),
  vendor_name     TEXT NOT NULL DEFAULT '',
  procurement_url TEXT CHECK (procurement_url IS NULL OR procurement_url ~ '^https://[^[:space:]]+$'),
  qty_total       INT NOT NULL CHECK (qty_total >= 0),
  qty_not_working INT NOT NULL DEFAULT 0 CHECK (qty_not_working >= 0),
  is_consumable   BOOLEAN NOT NULL DEFAULT FALSE,
  notes           TEXT NOT NULL DEFAULT '',
  archived_at     TIMESTAMPTZ,
  archived_by     INT REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_by      INT REFERENCES users(id),
  updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_by      INT REFERENCES users(id),
  CONSTRAINT items_code_prefix CHECK (item_code LIKE category || '-%'),
  CONSTRAINT items_not_working_le_total CHECK (qty_not_working <= qty_total)
);
CREATE UNIQUE INDEX items_name_per_category_uq ON items (category, lower(name)) WHERE archived_at IS NULL;
CREATE INDEX items_category_idx ON items (category);

CREATE TABLE assignments (
  id              SERIAL PRIMARY KEY,
  item_id         INT NOT NULL REFERENCES items(id),
  person_id       INT NOT NULL REFERENCES people(id),
  qty             INT NOT NULL CHECK (qty > 0),
  issued_at       DATE NOT NULL,
  returned_at     DATE,
  returned_broken INT NOT NULL DEFAULT 0,
  note            TEXT NOT NULL DEFAULT '',
  return_note     TEXT NOT NULL DEFAULT '',
  issued_by       INT REFERENCES users(id),
  returned_by     INT REFERENCES users(id),
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT assignments_return_after_issue CHECK (returned_at IS NULL OR returned_at >= issued_at),
  CONSTRAINT assignments_broken_range CHECK (returned_broken >= 0 AND returned_broken <= qty),
  CONSTRAINT assignments_broken_only_when_returned CHECK (returned_at IS NOT NULL OR returned_broken = 0)
);
CREATE INDEX assignments_open_item_idx ON assignments (item_id) WHERE returned_at IS NULL;
CREATE INDEX assignments_person_idx ON assignments (person_id);
CREATE INDEX assignments_item_idx ON assignments (item_id);

CREATE TABLE stock_events (
  id                SERIAL PRIMARY KEY,
  item_id           INT NOT NULL REFERENCES items(id),
  kind              TEXT NOT NULL,
  delta_total       INT NOT NULL DEFAULT 0,
  delta_not_working INT NOT NULL DEFAULT 0,
  delta_in_use      INT NOT NULL DEFAULT 0,
  qty_total_after   INT NOT NULL,
  not_working_after INT NOT NULL,
  note              TEXT NOT NULL DEFAULT '',
  assignment_id     INT REFERENCES assignments(id),
  user_id           INT REFERENCES users(id),
  created_at        TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX stock_events_item_idx ON stock_events (item_id, created_at DESC);

CREATE TABLE audit_log (
  id         BIGSERIAL PRIMARY KEY,
  user_id    INT REFERENCES users(id),
  action     TEXT NOT NULL,
  entity     TEXT NOT NULL,
  entity_id  TEXT NOT NULL DEFAULT '',
  details    JSONB NOT NULL DEFAULT '{}'::jsonb,
  ip         TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX audit_log_created_idx ON audit_log (created_at DESC);

-- Validation rule 1, enforced by the database itself: In use + Not working <= Total.
CREATE FUNCTION check_item_quantities(p_item_id INT) RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  v_total INT; v_nw INT; v_in_use INT;
BEGIN
  SELECT qty_total, qty_not_working INTO v_total, v_nw FROM items WHERE id = p_item_id;
  SELECT COALESCE(SUM(qty), 0) INTO v_in_use FROM assignments WHERE item_id = p_item_id AND returned_at IS NULL;
  IF v_in_use + v_nw > v_total THEN
    RAISE EXCEPTION 'In use (%) + Not working (%) cannot be more than Total (%)', v_in_use, v_nw, v_total
      USING ERRCODE = 'check_violation';
  END IF;
END $$;

CREATE FUNCTION items_quantity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM check_item_quantities(NEW.id);
  RETURN NULL;
END $$;

CREATE FUNCTION assignments_quantity_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  PERFORM check_item_quantities(NEW.item_id);
  RETURN NULL;
END $$;

CREATE TRIGGER items_quantity_guard_trg AFTER INSERT OR UPDATE ON items
  FOR EACH ROW EXECUTE FUNCTION items_quantity_guard();
CREATE TRIGGER assignments_quantity_guard_trg AFTER INSERT OR UPDATE ON assignments
  FOR EACH ROW EXECUTE FUNCTION assignments_quantity_guard();

-- Validation rule 3: items are archived, never deleted, and their IDs never change.
CREATE FUNCTION items_immutable_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'Items cannot be deleted; archive them instead' USING ERRCODE = 'restrict_violation';
  END IF;
  IF NEW.item_code <> OLD.item_code OR NEW.category <> OLD.category THEN
    RAISE EXCEPTION 'Item ID and category cannot be changed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;
CREATE TRIGGER items_immutable_trg BEFORE UPDATE OR DELETE ON items
  FOR EACH ROW EXECUTE FUNCTION items_immutable_guard();

CREATE FUNCTION assignments_no_delete() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Assignment history cannot be deleted' USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER assignments_no_delete_trg BEFORE DELETE ON assignments
  FOR EACH ROW EXECUTE FUNCTION assignments_no_delete();
`,
  },
  {
    version: 2,
    name: 'allow deleting items, assignments and users',
    sql: `
-- Items may be deleted (with their history) once nothing is issued; IDs are still never reused.
CREATE OR REPLACE FUNCTION items_immutable_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF EXISTS (SELECT 1 FROM assignments WHERE item_id = OLD.id AND returned_at IS NULL) THEN
      RAISE EXCEPTION 'Record the returns before deleting this item' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN OLD;
  END IF;
  IF NEW.item_code <> OLD.item_code OR NEW.category <> OLD.category THEN
    RAISE EXCEPTION 'Item ID and category cannot be changed' USING ERRCODE = 'restrict_violation';
  END IF;
  RETURN NEW;
END $$;

DROP TRIGGER assignments_no_delete_trg ON assignments;
DROP FUNCTION assignments_no_delete();

ALTER TABLE assignments DROP CONSTRAINT assignments_item_id_fkey,
  ADD CONSTRAINT assignments_item_id_fkey FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE;
ALTER TABLE stock_events DROP CONSTRAINT stock_events_item_id_fkey,
  ADD CONSTRAINT stock_events_item_id_fkey FOREIGN KEY (item_id) REFERENCES items(id) ON DELETE CASCADE;
ALTER TABLE stock_events DROP CONSTRAINT stock_events_assignment_id_fkey,
  ADD CONSTRAINT stock_events_assignment_id_fkey FOREIGN KEY (assignment_id) REFERENCES assignments(id) ON DELETE SET NULL;

-- Deleting a user keeps everything they recorded; only the "by" attribution becomes empty.
ALTER TABLE images DROP CONSTRAINT images_created_by_fkey,
  ADD CONSTRAINT images_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE items DROP CONSTRAINT items_archived_by_fkey,
  ADD CONSTRAINT items_archived_by_fkey FOREIGN KEY (archived_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE items DROP CONSTRAINT items_created_by_fkey,
  ADD CONSTRAINT items_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE items DROP CONSTRAINT items_updated_by_fkey,
  ADD CONSTRAINT items_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE assignments DROP CONSTRAINT assignments_issued_by_fkey,
  ADD CONSTRAINT assignments_issued_by_fkey FOREIGN KEY (issued_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE assignments DROP CONSTRAINT assignments_returned_by_fkey,
  ADD CONSTRAINT assignments_returned_by_fkey FOREIGN KEY (returned_by) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE stock_events DROP CONSTRAINT stock_events_user_id_fkey,
  ADD CONSTRAINT stock_events_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
ALTER TABLE audit_log DROP CONSTRAINT audit_log_user_id_fkey,
  ADD CONSTRAINT audit_log_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL;
`,
  },
  {
    version: 3,
    name: 'owner (dev) role',
    sql: `
ALTER TABLE users DROP CONSTRAINT users_role_check,
  ADD CONSTRAINT users_role_check CHECK (role IN ('dev','admin','editor','viewer'));
`,
  },
];

export async function migrate(db: Db): Promise<void> {
  await db.exec(`CREATE TABLE IF NOT EXISTS schema_migrations (
    version INT PRIMARY KEY, name TEXT NOT NULL, applied_at TIMESTAMPTZ NOT NULL DEFAULT now())`);
  for (const m of migrations) {
    await db.tx(async (q) => {
      // Serialise concurrent app instances starting at once.
      await q.query('SELECT pg_advisory_xact_lock(724100)');
      const done = await q.query('SELECT 1 FROM schema_migrations WHERE version = $1', [m.version]);
      if (done.rows.length) return;
      logger.info(`applying migration ${m.version}: ${m.name}`);
      await q.exec(m.sql);
      await q.query('INSERT INTO schema_migrations (version, name) VALUES ($1, $2)', [m.version, m.name]);
    });
  }
}
