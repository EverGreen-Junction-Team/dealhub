-- 154_support_attachments.sql — files and links on a Support Hub post.
--
-- A person raising or replying to a request can attach screenshots, screen
-- recordings, PDFs and documents (uploaded in the Support Hub tab), or links
-- (a Loom, a YouTube video, a Drive file). A Claude, through the EGJ MCP,
-- can only send links: the MCP carries no file bytes.
--
-- TWO STEPS FOR A FILE. The tab uploads first (POST /api/support/uploads)
-- and gets an id back; the post or request is then written with those ids.
-- Until then the row has no post_id. An upload that is never posted is
-- removed with its file after a day (services/supportFiles.js).
--
-- Posts are never edited, and neither are their attachments.
--
-- The bytes live on this box under SUPPORT_FILES_DIR (default
-- data/support-files), never in the database, and are only served through a
-- signed link (/api/media/support-file) that lasts a day.

CREATE TABLE IF NOT EXISTS support_attachments (
  location_id        TEXT        NOT NULL,
  id                 UUID        NOT NULL DEFAULT gen_random_uuid(),
  post_id            TEXT,                            -- POSTn; null until posted
  kind               TEXT        NOT NULL CHECK (kind IN ('file', 'link')),
  name               TEXT        NOT NULL,            -- the file's name, or the link's label
  content_type       TEXT,                            -- files only
  bytes              BIGINT,                          -- files only
  storage_key        TEXT,                            -- files only: <location>/<id>.<ext>
  url                TEXT,                            -- links only
  created_by_id      TEXT,
  created_by_name    TEXT,
  created_by_email   TEXT,
  created_by_side    TEXT        CHECK (created_by_side IN ('ej', 'client')),
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),
  PRIMARY KEY (location_id, id),
  FOREIGN KEY (location_id, post_id) REFERENCES support_posts (location_id, record_id),
  CHECK ((kind = 'file') = (storage_key IS NOT NULL)),
  CHECK ((kind = 'link') = (url IS NOT NULL))
);
CREATE INDEX IF NOT EXISTS support_attachments_post ON support_attachments (location_id, post_id);
CREATE INDEX IF NOT EXISTS support_attachments_unposted ON support_attachments (location_id, created_at)
  WHERE post_id IS NULL;

COMMENT ON TABLE support_attachments IS 'Support Hub: files and links on a post. Files are on disk; post_id is null until posted.';

ALTER TABLE support_attachments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS tenant_iso ON support_attachments;
CREATE POLICY tenant_iso ON support_attachments
  USING (location_id = current_setting('app.location_id', true));
