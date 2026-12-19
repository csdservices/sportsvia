-- WA WWC Cards show a notice number (e.g. 123 456). Card covers paid, unpaid and volunteer work in WA
-- and the Christmas and Cocos (Keeling) Islands.
UPDATE qualification_types SET
  evidence = 'A photo of the front of your WA Working with Children Card showing your name, notice number and expiry date. If your card hasn''t arrived, attach your application receipt.'
WHERE id IN ('wwcc_paid_wa', 'wwcc_volunteer_wa');
