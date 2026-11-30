ALTER TABLE public.clubs
  ADD COLUMN IF NOT EXISTS club_type text NOT NULL DEFAULT 'tech',
  ADD COLUMN IF NOT EXISTS website_url text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS linkedin_url text NOT NULL DEFAULT '';

UPDATE public.clubs
SET club_type = CASE
  WHEN category IN ('Technology', 'Robotics & Hardware') THEN 'tech'
  ELSE 'non_tech'
END
WHERE club_type = 'tech'
  AND category NOT IN ('Technology', 'Robotics & Hardware');

ALTER TABLE public.clubs
  DROP CONSTRAINT IF EXISTS chk_clubs_club_type;

ALTER TABLE public.clubs
  ADD CONSTRAINT chk_clubs_club_type
  CHECK (club_type IN ('tech', 'non_tech'));

CREATE INDEX IF NOT EXISTS idx_clubs_status_type_followers
  ON public.clubs (status, club_type, follower_count DESC);