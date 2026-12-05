-- "Get ready" reminders for people whose role hasn't started yet and who don't have everything:
-- one as soon as they're linked, then 14, 7, 3 and 1 days before, and on the start day.
CREATE TABLE start_reminder_marks (
  appointment_id  TEXT NOT NULL,
  mark            TEXT NOT NULL,
  sent_on         TEXT NOT NULL,
  PRIMARY KEY (appointment_id, mark)
);
