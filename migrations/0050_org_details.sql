-- About the organisation, asked when a free trial starts (and editable on the portal's Organisation page)
ALTER TABLE organisations ADD COLUMN industry TEXT;
ALTER TABLE organisations ADD COLUMN contact_email TEXT;
ALTER TABLE organisations ADD COLUMN contact_phone TEXT;
ALTER TABLE organisations ADD COLUMN team_size TEXT;
ALTER TABLE organisations ADD COLUMN heard_from TEXT;
