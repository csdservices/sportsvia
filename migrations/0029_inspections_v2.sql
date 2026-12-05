-- Inspections, second round: QR codes, due-by times, out of service, scans and timed alerts.
ALTER TABLE equipment ADD COLUMN qr_token TEXT;
ALTER TABLE equipment ADD COLUMN due_time TEXT;               -- 'HH:MM' (Brisbane) for daily checks
ALTER TABLE equipment ADD COLUMN out_of_service_at TEXT;
ALTER TABLE equipment ADD COLUMN out_of_service_note TEXT;
ALTER TABLE equipment ADD COLUMN out_of_service_by TEXT;
CREATE UNIQUE INDEX idx_equipment_qr ON equipment(qr_token) WHERE qr_token IS NOT NULL;
ALTER TABLE inspections ADD COLUMN scanned INTEGER NOT NULL DEFAULT 0;  -- opened from the QR code on the equipment
CREATE TABLE check_alerts (
  equipment_id TEXT NOT NULL,
  period       TEXT NOT NULL,
  kind         TEXT NOT NULL,   -- 'soon' (reminder before the due time) or 'overdue'
  sent_at      TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (equipment_id, period, kind)
);
