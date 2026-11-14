-- device_contact_id is intentionally NOT stored in Supabase: address-book ids are
-- assigned per device/platform and are meaningless on other devices (issue #16).
-- It lives only in the local IndexedDB of each device.
ALTER TABLE contacts ADD COLUMN IF NOT EXISTS deleted_at TIMESTAMPTZ;
CREATE INDEX IF NOT EXISTS contacts_deleted_at_idx ON contacts(deleted_at);
