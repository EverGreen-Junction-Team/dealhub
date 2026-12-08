-- 155_support_attachments_ghl_media.sql — Support Hub files live in GHL.
--
-- A file attached to a Support Hub post is now uploaded to the sub-account's
-- own GHL Media Library (a "Support Hub" folder), not kept on this box. The
-- row keeps GHL's file id (to remove an upload nobody posted) and the URL GHL
-- answered with, which is what the tab shows and plays.
--
-- A file from before this change still has its storage_key and is still
-- served from disk through the signed link, so both shapes are allowed:
--   link                      url
--   file kept by GHL          ghl_file_id and url
--   file kept on disk (old)   storage_key

ALTER TABLE support_attachments ADD COLUMN IF NOT EXISTS ghl_file_id TEXT;

ALTER TABLE support_attachments DROP CONSTRAINT IF EXISTS support_attachments_check;
ALTER TABLE support_attachments DROP CONSTRAINT IF EXISTS support_attachments_check1;
ALTER TABLE support_attachments DROP CONSTRAINT IF EXISTS support_attachments_link_shape;
ALTER TABLE support_attachments DROP CONSTRAINT IF EXISTS support_attachments_file_shape;

ALTER TABLE support_attachments ADD CONSTRAINT support_attachments_link_shape
  CHECK (kind <> 'link' OR (url IS NOT NULL AND storage_key IS NULL AND ghl_file_id IS NULL));
ALTER TABLE support_attachments ADD CONSTRAINT support_attachments_file_shape
  CHECK (kind <> 'file' OR storage_key IS NOT NULL OR (ghl_file_id IS NOT NULL AND url IS NOT NULL));

COMMENT ON COLUMN support_attachments.ghl_file_id IS 'Files: the id GHL gave the upload in the sub-account Media Library.';
COMMENT ON TABLE support_attachments IS 'Support Hub: files and links on a post. Files are in the sub-account GHL Media Library; post_id is null until posted.';
