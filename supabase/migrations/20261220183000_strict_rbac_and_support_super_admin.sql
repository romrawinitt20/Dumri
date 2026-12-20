-- DUMRI Strict Least-Privilege RBAC & Support Super-Admin (area_supervisor)
-- Migration: 20261220183000_strict_rbac_and_support_super_admin.sql
--
-- Goals:
-- 1. Recognize 'area_supervisor' (Support Super-Admin / หัวหน้าแอดมินพื้นที่) fail-closed
--    in fn_my_admin_profile, fn_owner_list_admins_v2, and fn_has_admin_permission.
-- 2. Enforce strict least-privilege defaults (no silent escalation to verifier/support or usage.read).
-- 3. Add fn_admin_request_application_revision(p_user_id, p_reason) so investors/verifiers can
--    request revisions on pending merchant/rider applications WITHOUT permanently suspending them.
-- 4. Add fn_admin_list_managed_admins() and fn_admin_list_managed_audit(p_limit) scoped to:
--      - owner (super_admin): all admins & audit entries
--      - area_supervisor (with admins.manage_area = true): self + subordinate verifier/support created by self

CREATE OR REPLACE FUNCTION public.fn_my_admin_profile()
 RETURNS TABLE(
   user_id bigint,
   full_name text,
   phone text,
   email text,
   admin_level text,
   sub_role text,
   permissions jsonb,
   area_scope jsonb,
   is_active boolean,
   account_status public.user_status,
   created_at timestamp with time zone,
   updated_at timestamp with time zone
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me BIGINT := public.fn_uid();
BEGIN
  IF v_me IS NULL THEN
    RETURN;
  END IF;
  RETURN QUERY
  SELECT
    u.id,
    u.full_name::TEXT,
    u.phone::TEXT,
    COALESCE(u.email, '')::TEXT,
    ap.admin_level::TEXT,
    CASE
      WHEN ap.admin_level = 'owner' THEN 'super_admin'
      WHEN ap.sub_role IN ('super_admin', 'area_supervisor', 'verifier', 'support', 'investor') THEN ap.sub_role
      ELSE COALESCE(ap.sub_role, '')
    END::TEXT,
    CASE
      WHEN ap.sub_role = 'investor' THEN jsonb_build_object(
        'investor.read', true,
        'usage.read', COALESCE(ap.permissions->>'usage.read', 'true') = 'true',
        'users.verify', COALESCE(ap.permissions->>'users.verify', 'false') = 'true',
        'complaints.manage', COALESCE(ap.permissions->>'complaints.manage', 'false') = 'true'
      )
      ELSE COALESCE(ap.permissions, '{}'::jsonb)
    END,
    COALESCE(ap.area_scope, '{"mode":"all"}'::jsonb),
    ap.is_active,
    u.status,
    u.created_at,
    COALESCE(ap.updated_at, u.updated_at)
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id = ap.user_id
  WHERE u.id = v_me AND u.role = 'admin'::public.user_role
  LIMIT 1;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_has_admin_permission(p_permission text)
 RETURNS boolean
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_sub_role    text;
  v_admin_level text;
  v_permissions jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_permission IS NULL OR length(btrim(p_permission)) = 0 THEN
    RETURN false;
  END IF;

  SELECT
    COALESCE(ap.sub_role, ''),
    COALESCE(ap.admin_level, ''),
    COALESCE(ap.permissions, '{}'::jsonb)
    INTO v_sub_role, v_admin_level, v_permissions
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.auth_uid = auth.uid()
    AND u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status
    AND ap.is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  IF v_admin_level = 'owner' OR (v_sub_role = 'super_admin' AND COALESCE(v_permissions->>'all', 'false') = 'true') THEN
    RETURN true;
  END IF;

  IF v_sub_role = 'investor' THEN
    IF p_permission NOT IN ('investor.read', 'usage.read', 'users.verify', 'complaints.manage') THEN
      RETURN false;
    END IF;
    IF p_permission IN ('investor.read', 'usage.read') THEN
      RETURN COALESCE(v_permissions->>p_permission, 'true') = 'true';
    END IF;
    RETURN COALESCE(v_permissions->>p_permission, 'false') = 'true';
  END IF;

  IF v_sub_role = 'area_supervisor' THEN
    IF p_permission NOT IN ('admins.manage_area', 'users.verify', 'complaints.manage', 'usage.read', 'orders.view') THEN
      RETURN false;
    END IF;
    RETURN COALESCE(v_permissions->>p_permission, 'false') = 'true';
  END IF;

  IF v_sub_role IN ('verifier', 'support') THEN
    IF p_permission NOT IN ('users.verify', 'complaints.manage', 'usage.read', 'payments.verify', 'orders.view', 'orders.cancel', 'refunds.view', 'refunds.resolve') THEN
      RETURN false;
    END IF;
    RETURN COALESCE(v_permissions->>p_permission, 'false') = 'true';
  END IF;

  RETURN false;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_owner_list_admins_v2()
 RETURNS TABLE(
   user_id bigint,
   full_name text,
   phone text,
   email text,
   admin_level text,
   sub_role text,
   permissions jsonb,
   area_scope jsonb,
   is_active boolean,
   account_status public.user_status,
   created_by_id bigint,
   created_at timestamp with time zone,
   updated_at timestamp with time zone
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  PERFORM public.fn_assert_owner();
  RETURN QUERY
  SELECT
    u.id,
    u.full_name::TEXT,
    u.phone::TEXT,
    COALESCE(u.email, '')::TEXT,
    ap.admin_level::TEXT,
    CASE
      WHEN ap.admin_level = 'owner' THEN 'super_admin'
      WHEN ap.sub_role IN ('super_admin', 'area_supervisor', 'verifier', 'support', 'investor') THEN ap.sub_role
      ELSE COALESCE(ap.sub_role, '')
    END::TEXT,
    ap.permissions,
    ap.area_scope,
    ap.is_active,
    u.status,
    ap.created_by_id,
    u.created_at,
    COALESCE(ap.updated_at, u.updated_at)
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id = ap.user_id
  ORDER BY
    CASE
      WHEN ap.admin_level = 'owner' THEN 0
      WHEN ap.sub_role = 'area_supervisor' THEN 1
      ELSE 2
    END,
    u.id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_admin_request_application_revision(
  p_user_id bigint,
  p_reason text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me     bigint := public.fn_assert_admin_permission('users.verify');
  v_role   public.user_role;
  v_status public.user_status;
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุรหัสผู้สมัคร' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลหรือสิ่งที่ต้องการให้แก้ไขอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT role, status
    INTO v_role, v_status
  FROM public.users
  WHERE id = p_user_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบบัญชีผู้สมัครรายนี้' USING ERRCODE = 'P0002';
  END IF;
  IF v_role NOT IN ('merchant'::public.user_role, 'rider'::public.user_role) THEN
    RAISE EXCEPTION 'แจ้งแก้ไขได้เฉพาะใบสมัครร้านค้าหรือไรเดอร์เท่านั้น' USING ERRCODE = '22023';
  END IF;
  IF v_status <> 'pending'::public.user_status THEN
    RAISE EXCEPTION 'ใบสมัครนี้ไม่อยู่ในสถานะรอตรวจสอบแล้ว' USING ERRCODE = '22023';
  END IF;

  UPDATE public.users
     SET updated_at = now()
   WHERE id = p_user_id;

  INSERT INTO public.notifications(user_id, title, body)
  VALUES (
    p_user_id,
    'ขอให้แก้ไขข้อมูลใบสมัคร',
    'ผู้ตรวจสอบแจ้งให้แก้ไขข้อมูลใบสมัคร: ' || v_reason || ' กรุณาแก้ไขและส่งเอกสารใหม่'
  );

  PERFORM public.fn_log('REQUEST_REVISION', v_role::text, p_user_id, left(v_reason, 240));

  RETURN jsonb_build_object(
    'ok', true,
    'user_id', p_user_id,
    'role', v_role::text,
    'reason', v_reason,
    'requested_by', v_me
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_request_application_revision(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_request_application_revision(bigint, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_list_managed_admins()
 RETURNS TABLE(
   user_id bigint,
   full_name text,
   phone text,
   email text,
   admin_level text,
   sub_role text,
   permissions jsonb,
   area_scope jsonb,
   is_active boolean,
   account_status public.user_status,
   created_by_id bigint,
   created_by_name text,
   created_at timestamp with time zone,
   updated_at timestamp with time zone
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_caller_id bigint;
  v_level     text;
  v_sub_role  text;
  v_perms     jsonb;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบผู้ดูแลระบบ' USING ERRCODE = '42501';
  END IF;

  SELECT u.id, COALESCE(ap.admin_level, ''), COALESCE(ap.sub_role, ''), COALESCE(ap.permissions, '{}'::jsonb)
    INTO v_caller_id, v_level, v_sub_role, v_perms
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.auth_uid = auth.uid()
    AND u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status
    AND ap.is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์ดูรายชื่อทีมแอดมิน' USING ERRCODE = '42501';
  END IF;

  IF v_level = 'owner' THEN
    RETURN QUERY
    SELECT
      u.id,
      u.full_name::TEXT,
      u.phone::TEXT,
      COALESCE(u.email, '')::TEXT,
      ap.admin_level::TEXT,
      CASE
        WHEN ap.admin_level = 'owner' THEN 'super_admin'
        WHEN ap.sub_role IN ('super_admin', 'area_supervisor', 'verifier', 'support', 'investor') THEN ap.sub_role
        ELSE COALESCE(ap.sub_role, '')
      END::TEXT,
      COALESCE(ap.permissions, '{}'::jsonb),
      COALESCE(ap.area_scope, '{"mode":"all"}'::jsonb),
      ap.is_active,
      u.status,
      ap.created_by_id,
      COALESCE(uc.full_name, CASE WHEN ap.admin_level = 'owner' THEN 'ระบบหลัก' ELSE 'Super Admin' END)::TEXT,
      u.created_at,
      COALESCE(ap.updated_at, u.updated_at)
    FROM public.admin_profiles ap
    JOIN public.users u ON u.id = ap.user_id
    LEFT JOIN public.users uc ON uc.id = ap.created_by_id
    ORDER BY
      CASE
        WHEN ap.admin_level = 'owner' THEN 0
        WHEN ap.sub_role = 'area_supervisor' THEN 1
        ELSE 2
      END,
      u.id;
    RETURN;
  END IF;

  IF v_sub_role = 'area_supervisor' AND COALESCE(v_perms->>'admins.manage_area', 'false') = 'true' THEN
    RETURN QUERY
    SELECT
      u.id,
      u.full_name::TEXT,
      u.phone::TEXT,
      COALESCE(u.email, '')::TEXT,
      ap.admin_level::TEXT,
      ap.sub_role::TEXT,
      COALESCE(ap.permissions, '{}'::jsonb),
      COALESCE(ap.area_scope, '{"mode":"districts"}'::jsonb),
      ap.is_active,
      u.status,
      ap.created_by_id,
      COALESCE(uc.full_name, 'Super Admin')::TEXT,
      u.created_at,
      COALESCE(ap.updated_at, u.updated_at)
    FROM public.admin_profiles ap
    JOIN public.users u ON u.id = ap.user_id
    LEFT JOIN public.users uc ON uc.id = ap.created_by_id
    WHERE u.id = v_caller_id
       OR (
         ap.admin_level <> 'owner'
         AND ap.sub_role IN ('verifier', 'support')
         AND ap.created_by_id = v_caller_id
       )
    ORDER BY
      CASE WHEN u.id = v_caller_id THEN 0 ELSE 1 END,
      u.id;
    RETURN;
  END IF;

  RAISE EXCEPTION 'ไม่มีสิทธิ์ดูรายชื่อทีมแอดมิน' USING ERRCODE = '42501';
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_list_managed_admins() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_managed_admins() TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_list_managed_audit(p_limit integer DEFAULT 100)
 RETURNS TABLE(
   id bigint,
   actor_id bigint,
   actor_name text,
   target_user_id bigint,
   target_name text,
   action text,
   old_summary text,
   new_summary text,
   created_at timestamp with time zone
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_caller_id bigint;
  v_level     text;
  v_sub_role  text;
  v_perms     jsonb;
  v_lim       integer := LEAST(GREATEST(COALESCE(p_limit, 100), 1), 300);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบผู้ดูแลระบบ' USING ERRCODE = '42501';
  END IF;

  SELECT u.id, COALESCE(ap.admin_level, ''), COALESCE(ap.sub_role, ''), COALESCE(ap.permissions, '{}'::jsonb)
    INTO v_caller_id, v_level, v_sub_role, v_perms
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.auth_uid = auth.uid()
    AND u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status
    AND ap.is_active = true
  LIMIT 1;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์ดูประวัติการจัดการแอดมิน' USING ERRCODE = '42501';
  END IF;

  IF v_level = 'owner' THEN
    RETURN QUERY
    SELECT
      a.id,
      a.actor_id,
      COALESCE(a.actor_name, ua.full_name::TEXT, 'Super Admin'),
      a.target_user_id,
      COALESCE(a.target_name, ut.full_name::TEXT, 'ผู้ดูแลระบบ #' || a.target_user_id::TEXT),
      a.action,
      a.old_summary,
      COALESCE(a.new_summary, a.new_permissions::TEXT),
      a.created_at
    FROM public.admin_access_audit a
    LEFT JOIN public.users ua ON ua.id = a.actor_id
    LEFT JOIN public.users ut ON ut.id = a.target_user_id
    ORDER BY a.created_at DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  IF v_sub_role = 'area_supervisor' AND COALESCE(v_perms->>'admins.manage_area', 'false') = 'true' THEN
    RETURN QUERY
    SELECT
      a.id,
      a.actor_id,
      COALESCE(a.actor_name, ua.full_name::TEXT, 'Support Super-Admin'),
      a.target_user_id,
      COALESCE(a.target_name, ut.full_name::TEXT, 'ผู้ดูแลระบบ #' || a.target_user_id::TEXT),
      a.action,
      a.old_summary,
      COALESCE(a.new_summary, a.new_permissions::TEXT),
      a.created_at
    FROM public.admin_access_audit a
    LEFT JOIN public.users ua ON ua.id = a.actor_id
    LEFT JOIN public.users ut ON ut.id = a.target_user_id
    WHERE a.actor_id = v_caller_id
       OR a.target_user_id IN (
         SELECT ap2.user_id
         FROM public.admin_profiles ap2
         WHERE ap2.created_by_id = v_caller_id
           AND ap2.sub_role IN ('verifier', 'support')
       )
    ORDER BY a.created_at DESC
    LIMIT v_lim;
    RETURN;
  END IF;

  RAISE EXCEPTION 'ไม่มีสิทธิ์ดูประวัติการจัดการแอดมิน' USING ERRCODE = '42501';
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_list_managed_audit(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_managed_audit(integer) TO authenticated;
