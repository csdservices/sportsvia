-- Which details each qualification asks for (required / optional / hidden); NULL = the defaults
ALTER TABLE qualification_types ADD COLUMN fields TEXT;
