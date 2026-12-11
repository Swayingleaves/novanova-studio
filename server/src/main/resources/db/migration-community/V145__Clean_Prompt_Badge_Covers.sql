UPDATE prompt_library
SET cover_url = '', updated_at = CURRENT_TIMESTAMP
WHERE cover_url ILIKE '%img.shields.io%'
   OR cover_url ILIKE '%shields.io/badge%'
   OR cover_url ILIKE '%badgen.net%'
   OR cover_url ILIKE '%badge.fury.io%';
