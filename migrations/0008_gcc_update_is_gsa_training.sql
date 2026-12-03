-- The GCC Annual Compliance Update is GSA's own training, not a formal qualification.
-- GSA records completions itself; staff no longer upload it and SportsVIA doesn't check it.
UPDATE qualification_types
   SET kind = 'training', category = 'Staff training',
       expiry_rule = '{"type":"years_from_issue","years":1}',
       evidence = 'GSA’s annual compliance update. GSA records completions.',
       note = NULL
 WHERE id = 'gcc_annual_update';

-- Uploads still waiting for a SportsVIA check are no longer needed
UPDATE qualification_records SET status = 'withdrawn', updated_at = datetime('now')
 WHERE qual_type_id = 'gcc_annual_update' AND status = 'submitted' AND source = 'staff';
