-- Two questions asked when setting up a role: paid or volunteer, and whether it involves working with children.
-- They drive the Working with Children Check suggestion (paid or volunteer check). NULL = not answered yet.
ALTER TABLE positions ADD COLUMN paid TEXT;            -- 'paid' or 'volunteer'
ALTER TABLE positions ADD COLUMN with_children INTEGER; -- 1 yes, 0 no
