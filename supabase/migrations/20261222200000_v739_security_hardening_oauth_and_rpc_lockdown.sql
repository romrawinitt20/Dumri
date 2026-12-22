-- ============================================================================
-- DUMRI v7.39 — Deep Security Audit Hardening & OAuth Pre-Takeover Lockdown
-- 1. Track cryptographic verification timestamps (`email_verified_at`, `phone_verified_at`)
--    on `public.users` and reset them in `trg_guard_users_privileged_columns` whenever
--    a non-admin client modifies `email` or `phone` directly.
-- 2. Revoke EXECUTE on unused/internal SECURITY DEFINER functions:
--    - `fn_phone_exists(character varying)` (prevents user/admin phone enumeration)
--    - `fn_auth_login_v2(text, text)` (retires legacy role-blind login wrapper)
--    - `fn_guard_order_chat_immutable()` (removes trigger RPC exposure to `anon`/`authenticated`)
-- 3. Revoke `anon` EXECUTE on `fn_get_popular_mart_places(integer)` (signed-in users only).
-- 4. Tighten `storage.objects` SELECT policies on `avatars`, `review-photos`, and `menu-items`
--    to `TO authenticated` owner/admin to block anonymous bucket directory listing
--    (direct `/storage/v1/object/public/...` image URLs continue working unchanged).
-- ============================================================================

ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS email_verified_at timestamptz DEFAULT NULL,
  ADD COLUMN IF NOT EXISTS phone_verified_at timestamptz DEFAULT NULL;

-- Backfill `email_verified_at` ONLY for accounts already linked to a confirmed Google OAuth identity in `auth.users`
UPDATE public.users u
SET email_verified_at = COALESCE(au.email_confirmed_at, now())
FROM auth.users au
WHERE u.auth_uid = au.id
  AND u.email IS NOT NULL
  AND lower(btrim(u.email)) = lower(btrim(COALESCE(au.email, '')))
  AND au.email_confirmed_at IS NOT NULL
  AND EXISTS (
    SELECT 1
    FROM auth.identities ai
    WHERE ai.user_id = au.id
      AND ai.provider = 'google'
  )
  AND u.email_verified_at IS NULL;

-- Backfill `phone_verified_at` ONLY for accounts already linked to a phone-confirmed `auth.users` identity
UPDATE public.users u
SET phone_verified_at = COALESCE(au.phone_confirmed_at, now())
FROM auth.users au
WHERE u.auth_uid = au.id
  AND au.phone_confirmed_at IS NOT NULL
  AND u.phone_verified_at IS NULL;

CREATE OR REPLACE FUNCTION public.trg_guard_users_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    IF OLD.id = 1 THEN
      RAISE EXCEPTION 'forbidden: founder super admin id=1 cannot be deleted' USING ERRCODE = '42501';
    END IF;
    IF current_user IN ('authenticated', 'anon') THEN
      IF OLD.role = 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
        RAISE EXCEPTION 'forbidden: user deletion restricted and admin accounts cannot be deleted' USING ERRCODE = '42501';
      END IF;
    END IF;
    RETURN OLD;
  END IF;

  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF TG_OP = 'INSERT' THEN
        IF NEW.role = 'admin'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: cannot self-assign admin role' USING ERRCODE = '42501';
        END IF;
        NEW.email_verified_at := NULL;
        NEW.phone_verified_at := NULL;
      ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.id = 1 OR OLD.role = 'admin'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: admin account protected' USING ERRCODE = '42501';
        END IF;
        IF NEW.role IS DISTINCT FROM OLD.role
           OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.auth_uid IS DISTINCT FROM OLD.auth_uid
           OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
          RAISE EXCEPTION 'forbidden: privileged user columns cannot be modified directly' USING ERRCODE = '42501';
        END IF;

        -- Clients cannot self-verify email/phone; changing email or phone resets verification state
        IF NEW.email IS DISTINCT FROM OLD.email THEN
          NEW.email_verified_at := NULL;
        ELSE
          NEW.email_verified_at := OLD.email_verified_at;
        END IF;

        IF NEW.phone IS DISTINCT FROM OLD.phone THEN
          IF EXISTS (
            SELECT 1 FROM public.banned_phones bp
            WHERE bp.normalized_phone IN (
              public.fn_normalize_thai_phone(COALESCE(OLD.phone, '')),
              public.fn_normalize_thai_phone(COALESCE(NEW.phone, ''))
            )
            AND (bp.is_banned = true OR bp.cash_restricted = true)
          ) THEN
            RAISE EXCEPTION 'ไม่สามารถเปลี่ยนเบอร์โทรศัพท์ได้เนื่องจากเบอร์อยู่ภายใต้เงื่อนไขระงับหรือบังคับชำระพร้อมเพย์ QR กรุณาติดต่อฝ่ายสนับสนุน'
              USING ERRCODE = '42501';
          END IF;
          NEW.phone_verified_at := NULL;
        ELSE
          NEW.phone_verified_at := OLD.phone_verified_at;
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_guard_users_privileged_columns() FROM PUBLIC, anon, authenticated;

-- Lock down unused / over-exposed SECURITY DEFINER functions
REVOKE ALL ON FUNCTION public.fn_phone_exists(character varying) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_auth_login_v2(text, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_guard_order_chat_immutable() FROM PUBLIC, anon, authenticated;

REVOKE ALL ON FUNCTION public.fn_get_popular_mart_places(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_popular_mart_places(integer) TO authenticated;

-- Tighten storage.objects SELECT policies to prevent anonymous directory listing (.list())
-- while keeping direct `/storage/v1/object/public/...` asset URLs working 100%
ALTER POLICY "Public read avatars"
  ON storage.objects
  TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (
      (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      OR public.fn_is_non_investor_admin()
    )
  );

ALTER POLICY "Public read review photos"
  ON storage.objects
  TO authenticated
  USING (
    bucket_id = 'review-photos'
    AND (
      (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      OR public.fn_is_non_investor_admin()
    )
  );

ALTER POLICY "Public Access Menu Items"
  ON storage.objects
  TO authenticated
  USING (
    bucket_id = 'menu-items'
    AND (
      (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      OR public.fn_is_non_investor_admin()
    )
  );
