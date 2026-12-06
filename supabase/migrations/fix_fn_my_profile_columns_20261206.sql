-- Fix fn_my_profile() to return phone, email, avatar_url, created_at alongside id, full_name, role, status, auth_uid
-- Root cause: previously omitted phone/email/avatar_url caused AuthContext hydration to wipe user phone to "" on reload/OAuth

DROP FUNCTION IF EXISTS public.fn_my_profile();

CREATE OR REPLACE FUNCTION public.fn_my_profile()
RETURNS TABLE(
  id bigint,
  full_name character varying,
  phone character varying,
  email character varying,
  role public.user_role,
  status public.user_status,
  avatar_url text,
  auth_uid uuid,
  created_at timestamp with time zone
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    u.id,
    u.full_name,
    u.phone,
    u.email,
    u.role,
    u.status,
    u.avatar_url,
    u.auth_uid,
    u.created_at
  FROM public.users AS u
  WHERE u.auth_uid = auth.uid()
    AND auth.uid() IS NOT NULL
  LIMIT 1
$function$;

GRANT EXECUTE ON FUNCTION public.fn_my_profile() TO authenticated, anon;
