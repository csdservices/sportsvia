-- Staff can add a mobile number to their details. Organisations they are
-- linked to can see it, so they can contact them.
ALTER TABLE people ADD COLUMN phone TEXT;
