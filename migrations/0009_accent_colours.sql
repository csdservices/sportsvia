-- Branding colours are limited to six that don't clash with status colours.
-- Any organisation using another colour goes back to the default (Light green).
UPDATE organisations SET accent_color = NULL
 WHERE accent_color IS NOT NULL AND accent_color NOT IN ('#1e66f5', '#c8f55a', '#4cc3ff', '#1b3a8c', '#14a39a', '#64748b');
