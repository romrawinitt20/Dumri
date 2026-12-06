CREATE OR REPLACE FUNCTION public.fn_me()
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v JSONB;
BEGIN
  SELECT jsonb_build_object(
    'ok',          true,
    'id',          u.id,
    'full_name',   u.full_name,
    'email',       u.email,
    'role',        u.role,
    'is_admin',    (u.role = 'admin'),
    'is_rider',    EXISTS (SELECT 1 FROM rider_profiles    rp WHERE rp.user_id = u.id),
    'is_merchant', EXISTS (SELECT 1 FROM merchant_profiles mp WHERE mp.user_id = u.id),
    'unread',      (SELECT COUNT(*)::INT FROM notifications n
                     WHERE n.user_id = u.id AND n.is_read = false)
  ) INTO v
  FROM public.users u
  WHERE u.auth_uid = auth.uid();

  IF v IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_LINKED');
  END IF;
  RETURN v;
END; $function$
;
