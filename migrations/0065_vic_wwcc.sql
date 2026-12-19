-- Victoria: card shows CARD NO. (e.g. 234567A-01), EXPIRY and TYPE (EMPLOYEE or VOLUNTEER). Organisations
-- must check the status before the person starts (seeing the card isn't enough) and confirm the person has added
-- the organisation in Service Victoria. A lodged application being assessed lets someone start.
UPDATE qualification_types SET
  evidence = 'A photo of your Working with Children Check card (or digital card in the Service Victoria app) showing your name, card no., expiry and type (Employee or Volunteer). Still waiting? Attach your application receipt.',
  note = 'Victoria. Organisations check status on the Service Victoria status checker before the person starts (seeing the card isn''t enough), confirm the person added the organisation, and record them in WWC Connect. Valid 5 years.'
WHERE id IN ('wwcc_paid_vic', 'wwcc_volunteer_vic');
