-- Which passport holder shared SportsVIA with an organisation that then started a trial (from ?ref= on the website)
ALTER TABLE organisations ADD COLUMN referred_by TEXT; -- people.id
