-- Document icons: an organisation can give each document a colour and an emoji so staff can tell them apart at a glance.
ALTER TABLE org_documents ADD COLUMN icon_color TEXT;  -- one of the palette names in src/library.js
ALTER TABLE org_documents ADD COLUMN icon_emoji TEXT;
