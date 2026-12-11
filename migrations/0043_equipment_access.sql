-- How staff get to a piece of equipment (e.g. "Key at the front desk"), shown with its photo before they scan
ALTER TABLE equipment ADD COLUMN access_note TEXT;
