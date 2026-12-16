-- Working with Children cards: Paid or Volunteer (QLD Blue Card: P or V printed on the card)
ALTER TABLE qualification_records ADD COLUMN card_type TEXT; -- 'paid' | 'volunteer'
