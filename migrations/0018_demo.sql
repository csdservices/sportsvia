-- Demo organisation and its made-up people (never emailed, can't sign in)
ALTER TABLE organisations ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;
ALTER TABLE people ADD COLUMN is_demo INTEGER NOT NULL DEFAULT 0;
