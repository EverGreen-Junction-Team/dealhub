-- 151 · Operations hub: saved column mappings for file imports.
--
-- Importing order lines from a file (a job's Orders & deliveries tab) asks
-- which column of the file is which field. The answer is kept per
-- sub-account and per kind of import, so the next file from the same
-- system is already mapped:  { "order": { "PO No.": "po_number", … } }.

ALTER TABLE ops_settings ADD COLUMN IF NOT EXISTS import_mappings JSONB NOT NULL DEFAULT '{}'::jsonb;
