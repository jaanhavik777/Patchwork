ALTER TABLE patch DROP CONSTRAINT patch_site_id_check;
ALTER TABLE patch ALTER COLUMN site_id TYPE varchar(300);
