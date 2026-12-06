-- Option 1: Supabase Native Brain (0฿ Zero-Gemini) + Antigravity Command Bridge
-- Idempotent mirror of public.hq_antigravity_queue + Super Admin RLS + Realtime publication

CREATE TABLE IF NOT EXISTS public.hq_antigravity_queue (
  id TEXT PRIMARY KEY,
  dept_key TEXT NOT NULL DEFAULT 'cto',
  dept_name TEXT NOT NULL DEFAULT '',
  command_text TEXT NOT NULL,
  intent_detected TEXT NOT NULL DEFAULT 'deep_analysis',
  native_reply_summary TEXT NOT NULL DEFAULT '',
  context_snapshot JSONB NOT NULL DEFAULT '{}'::jsonb,
  status TEXT NOT NULL DEFAULT 'pending',
  antigravity_reply TEXT,
  actions_taken JSONB NOT NULL DEFAULT '[]'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  answered_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_hq_antigravity_queue_status_created
  ON public.hq_antigravity_queue (status, created_at DESC);

ALTER TABLE public.hq_antigravity_queue ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'hq_antigravity_queue'
      AND policyname = 'super_admin_manage_antigravity_queue'
  ) THEN
    CREATE POLICY super_admin_manage_antigravity_queue
      ON public.hq_antigravity_queue
      FOR ALL
      USING (
        EXISTS (
          SELECT 1
          FROM public.users u
          JOIN public.admin_profiles ap ON ap.user_id = u.id
          WHERE u.auth_uid = auth.uid()
            AND u.role = 'admin'::public.user_role
            AND u.status = 'active'::public.user_status
            AND ap.is_active = true
            AND (
              ap.admin_level::text = 'owner'
              OR COALESCE((ap.permissions ->> 'all')::boolean, false) = true
            )
        )
      );
  END IF;
END $$;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_publication_tables
    WHERE pubname = 'supabase_realtime'
      AND schemaname = 'public'
      AND tablename = 'hq_antigravity_queue'
  ) THEN
    ALTER PUBLICATION supabase_realtime ADD TABLE public.hq_antigravity_queue;
  END IF;
END $$;
