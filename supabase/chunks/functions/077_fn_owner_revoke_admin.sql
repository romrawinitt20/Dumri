CREATE OR REPLACE FUNCTION public.fn_owner_revoke_admin(p_user_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner bigint := public.fn_assert_owner();
  v_old_permissions jsonb;
BEGIN
  IF p_user_id IS NULL OR p_user_id = v_owner OR p_user_id = 1 THEN
    RAISE EXCEPTION 'ไม่สามารถถอดสิทธิ์เจ้าของระบบได้' USING ERRCODE = '42501';
  END IF;

  SELECT permissions INTO v_old_permissions
  FROM public.admin_profiles
  WHERE user_id = p_user_id AND admin_level <> 'owner' AND is_active = true
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบแอดมินที่ยังมีสิทธิ์ใช้งาน' USING ERRCODE = 'P0002';
  END IF;

  UPDATE public.admin_profiles SET is_active = false WHERE user_id = p_user_id;
  -- Revoke admin access but keep the account usable as a regular customer.
  UPDATE public.users
  SET role = 'customer'::public.user_role,
      status = 'active'::public.user_status,
      updated_at = now()
  WHERE id = p_user_id AND role = 'admin'::public.user_role;

  INSERT INTO public.admin_access_audit(actor_id,target_user_id,action,old_permissions,new_permissions)
  VALUES (v_owner,p_user_id,'ADMIN_REVOKED',v_old_permissions,NULL);
END;
$function$
;
