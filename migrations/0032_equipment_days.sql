-- Daily checks on chosen days only (e.g. closed on weekends): ISO weekdays as digits, Monday = 1 … Sunday = 7.
-- Empty means every day.
ALTER TABLE equipment ADD COLUMN days TEXT;
