-- ============================================================================
-- Fix: trg_guard_users_privileged_columns() must RETURN OLD on TG_OP = 'DELETE'
-- Previously, postgres/service_role skipped the authenticated/anon IF block and
-- hit RETURN NEW (which is NULL on DELETE), silently cancelling every DELETE
-- on public.users (including SQL Editor cleanup & Play Store Account Deletion).
-- ============================================================================

CREATE OR REPLACE FUNCTION public.trg_guard_users_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Never allow accidental deletion of Founder Super Admin id = 1
    IF OLD.id = 1 THEN
      RAISE EXCEPTION 'forbidden: founder super admin id=1 cannot be deleted'
        USING ERRCODE = '42501';
    END IF;
    IF current_user IN ('authenticated', 'anon') THEN
      IF OLD.role = 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
        RAISE EXCEPTION 'forbidden: user deletion restricted and admin accounts cannot be deleted'
          USING ERRCODE = '42501';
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
      ELSIF TG_OP = 'UPDATE' THEN
        IF OLD.id = 1 OR OLD.role = 'admin'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: admin account protected' USING ERRCODE = '42501';
        END IF;
        IF NEW.role IS DISTINCT FROM OLD.role
           OR NEW.status IS DISTINCT FROM OLD.status
           OR NEW.auth_uid IS DISTINCT FROM OLD.auth_uid
           OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
          RAISE EXCEPTION 'forbidden: privileged user columns cannot be modified directly'
            USING ERRCODE = '42501';
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;
