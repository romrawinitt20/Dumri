CREATE OR REPLACE FUNCTION public.fn_owner_upsert_admin(p_user_id bigint, p_permissions jsonb, p_admin_level text DEFAULT 'staff'::text)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_owner bigint := public.fn_assert_owner();
  v_old_permissions jsonb;
  v_role public.user_role;
  v_status public.user_status;
  v_level text := lower(btrim(COALESCE(p_admin_level,'staff')));
  v_allowed text[] := ARRAY['users.verify','payments.verify','refunds.view','refunds.resolve','orders.view','orders.cancel','finance.read','finance.expenses.manage'];
  v_key text;
BEGIN
  IF p_user_id IS NULL OR p_user_id = v_owner THEN
    RAISE EXCEPTION 'ไม่สามารถเพิ่มหรือแก้ไขสิทธิ์เจ้าของระบบผ่านเมนูนี้ได้' USING ERRCODE = '22023';
  END IF;
  IF v_level <> 'staff' THEN
    RAISE EXCEPTION 'ระดับที่สร้างได้ต้องเป็น staff; สิทธิ์ owner มีได้เพียงเจ้าของระบบ' USING ERRCODE = '22023';
  END IF;
  IF p_permissions IS NULL OR jsonb_typeof(p_permissions) <> 'object' THEN
    RAISE EXCEPTION 'สิทธิ์ต้องอยู่ในรูปแบบ JSON object' USING ERRCODE = '22023';
  END IF;
  IF p_permissions ? 'all' THEN
    RAISE EXCEPTION 'ห้ามกำหนดสิทธิ์ all ให้พนักงาน' USING ERRCODE = '42501';
  END IF;
  FOR v_key IN SELECT jsonb_object_keys(p_permissions)
  LOOP
    IF NOT (v_key = ANY(v_allowed)) THEN
      RAISE EXCEPTION 'ไม่รู้จักสิทธิ์: %', v_key USING ERRCODE = '22023';
    END IF;
    IF jsonb_typeof(p_permissions->v_key) <> 'boolean' THEN
      RAISE EXCEPTION 'ค่าสิทธิ์ต้องเป็น true/false: %', v_key USING ERRCODE = '22023';
    END IF;
  END LOOP;

  SELECT role, status INTO v_role, v_status
  FROM public.users
  WHERE id = p_user_id AND auth_uid IS NOT NULL
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบผู้ใช้ที่เชื่อมกับระบบเข้าสู่ระบบแล้ว' USING ERRCODE = 'P0002';
  END IF;
  IF v_role NOT IN ('customer'::public.user_role, 'admin'::public.user_role) THEN
    RAISE EXCEPTION 'เพิ่มแอดมินได้เฉพาะบัญชีลูกค้าหรือบัญชีแอดมินเดิม เพื่อไม่กระทบโปรไฟล์ร้าน/ไรเดอร์' USING ERRCODE = '22023';
  END IF;
  IF v_status IN ('banned'::public.user_status) THEN
    RAISE EXCEPTION 'ไม่สามารถให้สิทธิ์แอดมินแก่บัญชีที่ถูกแบน' USING ERRCODE = '42501';
  END IF;

  SELECT permissions INTO v_old_permissions
  FROM public.admin_profiles WHERE user_id = p_user_id;

  UPDATE public.users
  SET role = 'admin'::public.user_role, status = 'active'::public.user_status, updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.admin_profiles(user_id, admin_level, permissions, is_active)
  VALUES (p_user_id, 'staff', p_permissions, true)
  ON CONFLICT (user_id) DO UPDATE
  SET admin_level = 'staff', permissions = EXCLUDED.permissions, is_active = true;

  INSERT INTO public.admin_access_audit(actor_id,target_user_id,action,old_permissions,new_permissions)
  VALUES (
    v_owner,p_user_id,
    CASE WHEN v_old_permissions IS NULL THEN 'ADMIN_GRANTED' ELSE 'ADMIN_PERMISSIONS_UPDATED' END,
    v_old_permissions,p_permissions
  );
END;
$function$
;
