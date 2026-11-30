-- 1. Extend club_invitations for Student Invitation Centre lifecycle
ALTER TABLE public.club_invitations
  ADD COLUMN IF NOT EXISTS personal_message text NOT NULL DEFAULT '',
  ADD COLUMN IF NOT EXISTS declined_at timestamptz,
  ADD COLUMN IF NOT EXISTS revoked_by uuid REFERENCES public.users(id) ON DELETE SET NULL;

ALTER TABLE public.club_invitations
  DROP CONSTRAINT IF EXISTS chk_club_invitations_status;

ALTER TABLE public.club_invitations
  ADD CONSTRAINT chk_club_invitations_status
  CHECK (status IN ('pending', 'accepted', 'declined', 'expired', 'revoked'));

CREATE INDEX IF NOT EXISTS idx_club_invitations_lower_email_status_expires
  ON public.club_invitations (lower(invitee_email), status, expires_at DESC);

-- 2. Deduplication key on notifications for idempotent batch fan-out
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS dedupe_key text;

CREATE UNIQUE INDEX IF NOT EXISTS uq_notifications_user_dedupe_key
  ON public.notifications (user_id, dedupe_key)
  WHERE dedupe_key IS NOT NULL;

-- 3. Announcements table with strict audience constraints & 24-hour expiry
CREATE TABLE IF NOT EXISTS public.announcements (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  publisher_id uuid NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  publisher_name text NOT NULL,
  publisher_role text NOT NULL,
  audience_type text NOT NULL,
  club_id uuid REFERENCES public.clubs(id) ON DELETE SET NULL,
  event_id uuid REFERENCES public.events(id) ON DELETE SET NULL,
  title text NOT NULL,
  body_sanitized text NOT NULL,
  priority text NOT NULL DEFAULT 'normal',
  is_pinned boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'draft',
  published_at timestamptz,
  expires_at timestamptz,
  deleted_at timestamptz,
  deleted_by uuid REFERENCES public.users(id) ON DELETE SET NULL,
  delete_reason text NOT NULL DEFAULT '',
  version integer NOT NULL DEFAULT 1,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_announcements_audience_type
    CHECK (audience_type IN ('all_students', 'event_registrants')),
  CONSTRAINT chk_announcements_priority
    CHECK (priority IN ('normal', 'high', 'urgent')),
  CONSTRAINT chk_announcements_status
    CHECK (status IN ('draft', 'published', 'unpublished', 'archived', 'expired', 'deleted')),
  CONSTRAINT chk_announcements_event_audience_ref
    CHECK (
      (audience_type = 'all_students' AND event_id IS NULL)
      OR (audience_type = 'event_registrants' AND event_id IS NOT NULL)
    ),
  CONSTRAINT chk_announcements_24h_expiry
    CHECK (
      published_at IS NULL
      OR expires_at = published_at + INTERVAL '24 hours'
    )
);

CREATE INDEX IF NOT EXISTS idx_announcements_active_feed
  ON public.announcements (status, expires_at DESC, is_pinned DESC, published_at DESC)
  WHERE status = 'published';

CREATE INDEX IF NOT EXISTS idx_announcements_event_active
  ON public.announcements (event_id, status, expires_at DESC)
  WHERE event_id IS NOT NULL;

CREATE INDEX IF NOT EXISTS idx_announcements_club_created
  ON public.announcements (club_id, created_at DESC)
  WHERE club_id IS NOT NULL;

-- 4. Per-user announcement read receipts
CREATE TABLE IF NOT EXISTS public.announcement_read_receipts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  announcement_id uuid NOT NULL REFERENCES public.announcements(id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  read_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT uq_announcement_read_receipt UNIQUE (announcement_id, user_id)
);

CREATE INDEX IF NOT EXISTS idx_announcement_read_receipts_user
  ON public.announcement_read_receipts (user_id, read_at DESC);

-- 5. User notification preferences
CREATE TABLE IF NOT EXISTS public.notification_preferences (
  user_id uuid PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  in_app_announcements boolean NOT NULL DEFAULT true,
  in_app_invitations boolean NOT NULL DEFAULT true,
  push_announcements boolean NOT NULL DEFAULT true,
  push_invitations boolean NOT NULL DEFAULT true,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- 6. PWA Web Push subscriptions (multi-device per account)
CREATE TABLE IF NOT EXISTS public.push_subscriptions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  endpoint text NOT NULL UNIQUE,
  p256dh text NOT NULL,
  auth text NOT NULL,
  user_agent text NOT NULL DEFAULT '',
  is_active boolean NOT NULL DEFAULT true,
  last_delivered_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_push_subscriptions_user_active
  ON public.push_subscriptions (user_id, is_active)
  WHERE is_active = true;

-- 7. Durable database-backed notification outbox (keyset-batched, lock-safe)
CREATE TABLE IF NOT EXISTS public.notification_outbox (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  kind text NOT NULL,
  entity_id uuid NOT NULL,
  audience_type text NOT NULL,
  event_id uuid REFERENCES public.events(id) ON DELETE SET NULL,
  status text NOT NULL DEFAULT 'pending',
  cursor_user_id uuid,
  processed_count integer NOT NULL DEFAULT 0,
  attempt_count integer NOT NULL DEFAULT 0,
  next_retry_at timestamptz NOT NULL DEFAULT now(),
  last_error text NOT NULL DEFAULT '',
  completed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT chk_notification_outbox_status
    CHECK (status IN ('pending', 'processing', 'completed', 'cancelled', 'failed'))
);

CREATE INDEX IF NOT EXISTS idx_notification_outbox_poll
  ON public.notification_outbox (status, next_retry_at ASC)
  WHERE status IN ('pending', 'processing');

CREATE INDEX IF NOT EXISTS idx_notification_outbox_entity
  ON public.notification_outbox (entity_id, status);

-- 8. Enable Row-Level Security & least-privilege grants for campusverse_app
ALTER TABLE public.announcements ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.announcement_read_receipts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_preferences ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.push_subscriptions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notification_outbox ENABLE ROW LEVEL SECURITY;

GRANT SELECT, INSERT, UPDATE ON public.announcements TO campusverse_app;
GRANT SELECT, INSERT, DELETE ON public.announcement_read_receipts TO campusverse_app;
GRANT SELECT, INSERT, UPDATE ON public.notification_preferences TO campusverse_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON public.push_subscriptions TO campusverse_app;
GRANT SELECT, INSERT, UPDATE ON public.notification_outbox TO campusverse_app;