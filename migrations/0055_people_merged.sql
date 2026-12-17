-- Data clean-up: a duplicate account merged into another; signing in with its email opens the kept one
ALTER TABLE people ADD COLUMN merged_into TEXT;
