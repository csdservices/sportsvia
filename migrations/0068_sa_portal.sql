-- South Australia: the organisation registers with the Screening Unit and sets up its organisation portal
-- (https://organisationregistration.workerscreening.sa.gov.au). Recorded once per organisation.
ALTER TABLE organisations ADD COLUMN sa_portal_on TEXT;
ALTER TABLE organisations ADD COLUMN sa_portal_by TEXT;
ALTER TABLE organisations ADD COLUMN sa_portal_ref TEXT;
