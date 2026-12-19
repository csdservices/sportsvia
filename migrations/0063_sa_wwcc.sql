-- SA: no card. Staff give their Screening Reference Number (SRN) and their outcome email. Organisations must verify
-- in the Screening SA organisation portal (a Certificate of Interrogation: sighting the email isn't enough) and
-- register an interest so they're told of changes. The certificate is uploaded against the step.
ALTER TABLE wwcc_steps ADD COLUMN file_key TEXT;
ALTER TABLE wwcc_steps ADD COLUMN file_type TEXT;
ALTER TABLE wwcc_steps ADD COLUMN file_name TEXT;
UPDATE qualification_types SET
  evidence = 'Your Working with Children Check outcome email from the DHS Screening Unit (a screenshot or PDF) showing your name, your Screening Reference Number (SRN) and that you were cleared. SA doesn''t issue a card.',
  note = 'SA DHS Screening Unit. No card: the SRN identifies the check. Organisations must verify it in the Screening SA organisation portal (Certificate of Interrogation) and register an interest. Valid 5 years.'
WHERE id IN ('wwcc_paid_sa', 'wwcc_volunteer_sa');
