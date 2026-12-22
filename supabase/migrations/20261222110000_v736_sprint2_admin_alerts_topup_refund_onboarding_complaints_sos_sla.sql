-- v7.36 (Sprint 2): Admin Central Push/Realtime Alerts, Rider Top-Up Notifications & Incoming Transfer History,
-- Admin Customer Refund Queue, Cross-Device Onboarding/Revision Loop, DB-First Complaints & SOS Notifications,
-- Cross-Device Approaching, Admin Radio Dispatch & Server-Side Rider SLA Reassignment.

-- 1. Schema additions
ALTER TABLE public.users
  ADD COLUMN IF NOT EXISTS application_revision_reason text,
  ADD COLUMN IF NOT EXISTS application_revision_requested_at timestamptz;

ALTER TABLE public.rider_credit_topup_requests
  ADD COLUMN IF NOT EXISTS verification_mode text NOT NULL DEFAULT 'manual_admin',
  ADD COLUMN IF NOT EXISTS verified_provider text;

ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS approaching_at timestamptz;

-- 2. Internal helper: Fan out notifications to active permission-matched admins (target_app_variant = 'admin')
CREATE OR REPLACE FUNCTION public.fn_notify_active_admins(
  p_permission text,
  p_type public.notif_type,
  p_title text,
  p_body text,
  p_order_id bigint DEFAULT NULL::bigint,
  p_data jsonb DEFAULT '{}'::jsonb
)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_count integer := 0;
  v_allow_investor boolean := p_permission IN ('users.verify', 'complaints.manage');
BEGIN
  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  SELECT
    ap.user_id,
    p_type,
    p_title,
    p_body,
    p_order_id,
    COALESCE(p_data, '{}'::jsonb) || jsonb_build_object('target_app_variant', 'admin')
  FROM public.admin_profiles ap
  JOIN public.users u ON u.id = ap.user_id
  WHERE ap.is_active = true
    AND u.status = 'active'::public.user_status
    AND u.role = 'admin'::public.user_role
    AND (
      ap.admin_level = 'owner'
      OR ap.sub_role = 'super_admin'
      OR (
        (v_allow_investor OR COALESCE(ap.sub_role, '') <> 'investor')
        AND (
          COALESCE(ap.permissions->>p_permission, 'false') = 'true'
          OR (p_permission IN ('refunds.resolve', 'payments.verify', 'topups.review') AND ap.sub_role = 'finance')
          OR (p_permission = 'complaints.manage' AND ap.sub_role IN ('support', 'area_supervisor'))
          OR (p_permission = 'users.verify' AND ap.sub_role IN ('verifier', 'area_supervisor'))
        )
      )
    );
  GET DIAGNOSTICS v_count = ROW_COUNT;
  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_notify_active_admins(text, public.notif_type, text, text, bigint, jsonb) FROM PUBLIC, anon, authenticated;

-- 3. Onboarding / Revision Status & Partner Application RPCs
CREATE OR REPLACE FUNCTION public.fn_my_application_status()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_u public.users%ROWTYPE;
  v_notifs jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;
  SELECT * INTO v_u FROM public.users WHERE id = v_uid;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'USER_NOT_FOUND');
  END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', n.id,
    'type', n.type::text,
    'title', n.title,
    'body', n.body,
    'data', n.data,
    'is_read', n.is_read,
    'created_at', n.created_at
  ) ORDER BY n.created_at DESC), '[]'::jsonb)
  INTO v_notifs
  FROM (
    SELECT * FROM public.notifications
    WHERE user_id = v_uid
    ORDER BY created_at DESC
    LIMIT 20
  ) n;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_u.id,
    'role', v_u.role::text,
    'status', v_u.status::text,
    'application_revision_reason', v_u.application_revision_reason,
    'application_revision_requested_at', v_u.application_revision_requested_at,
    'notifications', v_notifs
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_my_application_status() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_my_application_status() TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_request_application_revision(p_user_id bigint, p_reason text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('users.verify');
  v_role public.user_role;
  v_status public.user_status;
  v_reason text := btrim(COALESCE(p_reason, ''));
BEGIN
  IF p_user_id IS NULL THEN RAISE EXCEPTION 'กรุณาระบุรหัสผู้สมัคร' USING ERRCODE = '22023'; END IF;
  IF length(v_reason) < 3 THEN RAISE EXCEPTION 'กรุณาระบุเหตุผลหรือสิ่งที่ต้องการให้แก้ไขอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023'; END IF;
  SELECT role, status INTO v_role, v_status FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบบัญชีผู้สมัครรายนี้' USING ERRCODE = 'P0002'; END IF;
  IF v_role NOT IN ('merchant'::public.user_role, 'rider'::public.user_role) THEN RAISE EXCEPTION 'แจ้งแก้ไขได้เฉพาะใบสมัครร้านค้าหรือไรเดอร์เท่านั้น' USING ERRCODE = '22023'; END IF;
  IF v_status <> 'pending'::public.user_status THEN RAISE EXCEPTION 'ใบสมัครนี้ไม่อยู่ในสถานะรอตรวจสอบแล้ว' USING ERRCODE = '22023'; END IF;

  UPDATE public.users
  SET application_revision_reason = v_reason,
      application_revision_requested_at = now(),
      updated_at = now()
  WHERE id = p_user_id;

  INSERT INTO public.notifications(user_id, type, title, body, data)
  VALUES (
    p_user_id,
    'approval'::public.notif_type,
    '⚠️ ขอให้แก้ไขข้อมูลใบสมัคร',
    'ผู้ตรวจสอบแจ้งให้แก้ไขข้อมูลใบสมัคร: ' || v_reason || ' กรุณาแก้ไขและส่งเอกสารใหม่',
    jsonb_build_object(
      'event', 'application_revision_requested',
      'reason', v_reason,
      'target_app_variant', v_role::text
    )
  );

  PERFORM public.fn_log('REQUEST_REVISION', v_role::text, p_user_id, left(v_reason, 240));
  RETURN jsonb_build_object('ok', true, 'user_id', p_user_id, 'role', v_role::text, 'reason', v_reason, 'requested_by', v_me);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_request_application_revision(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_request_application_revision(bigint, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_verify_user(p_user_id bigint, p_approve boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('users.verify');
  v_role public.user_role;
BEGIN
  IF p_user_id IS NULL OR p_approve IS NULL THEN RAISE EXCEPTION 'ข้อมูลอนุมัติไม่ครบ' USING ERRCODE = '22023'; END IF;
  SELECT role INTO v_role FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบผู้ใช้รายนี้'; END IF;
  IF v_role IS NULL OR v_role NOT IN ('merchant'::public.user_role, 'rider'::public.user_role) THEN RAISE EXCEPTION 'อนุมัติได้เฉพาะร้านอาหารหรือไรเดอร์'; END IF;
  IF p_approve THEN
    IF v_role = 'merchant'::public.user_role THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles WHERE user_id = p_user_id) THEN RAISE EXCEPTION 'ร้านต้องกรอกข้อมูลร้านก่อนอนุมัติ'; END IF;
    ELSIF v_role = 'rider'::public.user_role THEN
      IF NOT EXISTS (SELECT 1 FROM public.rider_profiles WHERE user_id = p_user_id) THEN RAISE EXCEPTION 'ผู้ส่งอาหารต้องกรอกข้อมูลก่อนอนุมัติ'; END IF;
    END IF;
    UPDATE public.users
    SET status = 'active'::public.user_status,
        application_revision_reason = NULL,
        application_revision_requested_at = NULL,
        updated_at = now()
    WHERE id = p_user_id;
    IF v_role = 'merchant'::public.user_role THEN UPDATE public.merchant_profiles SET is_verified = true WHERE user_id = p_user_id;
    ELSE UPDATE public.rider_profiles SET is_verified = true WHERE user_id = p_user_id; END IF;
    PERFORM public.fn_internal_enqueue_and_clear_user_kyc(p_user_id, 'rule_16a_approve');
    INSERT INTO public.notifications(user_id, type, title, body, data)
    VALUES (
      p_user_id,
      'approval'::public.notif_type,
      '🎉 บัญชีได้รับการอนุมัติแล้ว',
      'ยินดีต้อนรับสู่ Dumri เริ่มใช้งานได้ทันที (ระบบได้ลบรูปเอกสารส่วนตัวออกเพื่อความปลอดภัยแล้ว)',
      jsonb_build_object('event', 'application_approved', 'target_app_variant', v_role::text)
    );
  ELSE
    UPDATE public.users
    SET status = 'suspended'::public.user_status,
        application_revision_reason = NULL,
        application_revision_requested_at = NULL,
        updated_at = now()
    WHERE id = p_user_id;
    PERFORM public.fn_internal_enqueue_and_clear_user_kyc(p_user_id, 'rule_16a_reject');
    INSERT INTO public.notifications(user_id, type, title, body, data)
    VALUES (
      p_user_id,
      'approval'::public.notif_type,
      '❌ บัญชีไม่ผ่านการตรวจสอบ',
      'กรุณาติดต่อผู้ดูแลระบบเพื่อขอข้อมูลเพิ่มเติม (ระบบได้ลบรูปเอกสารส่วนตัวออกเพื่อความปลอดภัยแล้ว)',
      jsonb_build_object('event', 'application_rejected', 'target_app_variant', v_role::text)
    );
  END IF;
  PERFORM public.fn_log(CASE WHEN p_approve THEN 'APPROVE' ELSE 'REJECT' END, v_role::text, p_user_id, 'ตรวจสอบสมาชิกใหม่และลบเอกสาร KYC ตาม Rule 16A');
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_verify_user(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_verify_user(bigint, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_link_partner_application(p_role text, p_full_name text, p_phone text, p_email text DEFAULT NULL::text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_auth_uid uuid := auth.uid();
  v_clean_phone text := regexp_replace(coalesce(btrim(p_phone), ''), '[^0-9]', '', 'g');
  v_clean_name text := btrim(coalesce(p_full_name, ''));
  v_clean_email text := NULLIF(lower(btrim(coalesce(p_email, ''))), '');
  v_target_role public.user_role;
  v_existing public.users%ROWTYPE;
  v_was_revision boolean := false;
BEGIN
  IF v_auth_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนส่งใบสมัครพาร์ทเนอร์' USING ERRCODE = '42501'; END IF;
  IF p_role NOT IN ('merchant', 'rider') THEN RAISE EXCEPTION 'อนุญาตเฉพาะการสมัครบัญชีร้านค้า (merchant) หรือไรเดอร์ (rider) เท่านั้น' USING ERRCODE = '42501'; END IF;
  v_target_role := p_role::public.user_role;
  IF length(v_clean_name) < 2 THEN RAISE EXCEPTION 'กรุณาระบุชื่อ-นามสกุลจริงให้ถูกต้อง' USING ERRCODE = '22023'; END IF;
  IF length(v_clean_phone) < 9 OR length(v_clean_phone) > 15 THEN RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง (กรุณากรอก 9-15 หลัก)' USING ERRCODE = '22023'; END IF;

  SELECT * INTO v_existing FROM public.users WHERE auth_uid = v_auth_uid LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบบัญชีผู้ใช้ที่เชื่อมต่ออยู่ กรุณาเข้าสู่ระบบใหม่อีกครั้ง' USING ERRCODE = 'P0002'; END IF;
  IF v_existing.id = 1 OR v_existing.role = 'admin'::public.user_role THEN RAISE EXCEPTION 'บัญชีผู้ดูแลระบบไม่สามารถใช้สมัครพาร์ทเนอร์ร่วมกันได้ กรุณากรอกเบอร์โทรศัพท์และรหัสผ่านเพื่อสร้างบัญชีพาร์ทเนอร์แยกต่างหาก' USING ERRCODE = '42501'; END IF;
  IF v_existing.role <> v_target_role THEN RAISE EXCEPTION 'บัญชีที่เข้าสู่ระบบอยู่เป็นบัญชีประเภทอื่น กรุณากรอกเบอร์โทรศัพท์และรหัสผ่านเพื่อสร้างบัญชีใหม่' USING ERRCODE = '42501'; END IF;
  IF v_existing.status IN ('suspended'::public.user_status, 'banned'::public.user_status) THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับหรือไม่ผ่านคุณสมบัติ ไม่สามารถส่งใบสมัครซ้ำได้ กรุณาติดต่อผู้ดูแลระบบ' USING ERRCODE = '42501';
  END IF;
  IF EXISTS (SELECT 1 FROM public.users u WHERE u.phone = v_clean_phone AND u.role = v_target_role AND u.id <> v_existing.id) THEN RAISE EXCEPTION 'หมายเลขโทรศัพท์นี้มีบัญชีประเภทนี้อยู่แล้ว' USING ERRCODE = '23505'; END IF;
  IF v_clean_email IS NOT NULL AND EXISTS (SELECT 1 FROM public.users u WHERE lower(u.email) = v_clean_email AND u.role = v_target_role AND u.id <> v_existing.id) THEN RAISE EXCEPTION 'อีเมลนี้มีบัญชีประเภทนี้อยู่แล้ว' USING ERRCODE = '23505'; END IF;

  v_was_revision := (v_existing.application_revision_reason IS NOT NULL);

  UPDATE public.users
  SET full_name = v_clean_name,
      phone = v_clean_phone,
      email = COALESCE(v_clean_email, email),
      role = v_target_role,
      status = CASE WHEN role = v_target_role AND status = 'active'::public.user_status THEN 'active'::public.user_status ELSE 'pending'::public.user_status END,
      application_revision_reason = NULL,
      application_revision_requested_at = NULL,
      updated_at = now()
  WHERE id = v_existing.id;

  IF v_target_role = 'rider'::public.user_role THEN
    INSERT INTO public.rider_profiles (user_id, national_id, vehicle_type, vehicle_plate, bank_name, bank_account, is_online, is_verified, zone, rating_avg, rating_count, completed_jobs, total_earned)
    VALUES (v_existing.id, '0000000000000', 'รถจักรยานยนต์', 'รอระบุทะเบียน', 'รอระบุธนาคาร', 'รอระบุเลขบัญชี', false, false, 'ทุกโซนทั่วประเทศ (ไม่จำกัดพื้นที่)', 0, 0, 0, 0)
    ON CONFLICT (user_id) DO NOTHING;
    INSERT INTO public.rider_wallet_accounts (rider_id, balance) VALUES (v_existing.id, 0.00) ON CONFLICT (rider_id) DO NOTHING;
  ELSIF v_target_role = 'merchant'::public.user_role THEN
    INSERT INTO public.merchant_profiles (user_id, shop_name, shop_slug, phone, address_text, lat, lng, is_open, is_verified, zone_id, rating_avg, rating_count)
    VALUES (v_existing.id, v_clean_name, 'shop-' || v_existing.id || '-' || floor(random() * 8999 + 1000)::text, v_clean_phone, 'รอระบุที่อยู่ร้าน', 16.9688, 103.2185, false, false, NULL, 0, 0)
    ON CONFLICT (user_id) DO NOTHING;
  END IF;

  PERFORM public.fn_notify_active_admins(
    'users.verify',
    'approval'::public.notif_type,
    CASE
      WHEN v_target_role = 'merchant'::public.user_role AND v_was_revision THEN '📝 ร้านค้าส่งเอกสารแก้ไขใหม่รออนุมัติ'
      WHEN v_target_role = 'merchant'::public.user_role THEN '🏪 มีร้านค้าใหม่สมัครรออนุมัติ'
      WHEN v_was_revision THEN '📝 ไรเดอร์ส่งเอกสารแก้ไขใหม่รออนุมัติ'
      ELSE '🛵 มีไรเดอร์ใหม่สมัครรออนุมัติ'
    END,
    v_clean_name || ' (' || v_clean_phone || ') ส่งใบสมัครเรียบร้อย กรุณาตรวจสอบเอกสารและอนุมัติ',
    NULL,
    jsonb_build_object(
      'event', CASE WHEN v_target_role = 'merchant'::public.user_role THEN 'admin_merchant_application' ELSE 'admin_rider_application' END,
      'applicant_user_id', v_existing.id,
      'applicant_role', v_target_role::text,
      'action_url', CASE WHEN v_target_role = 'merchant'::public.user_role THEN '/(admin)/verify?tab=merchants' ELSE '/(admin)/verify?tab=riders' END
    )
  );
  RETURN v_existing.id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_link_partner_application(text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_link_partner_application(text, text, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_pending_details()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE v_result jsonb;
BEGIN
  PERFORM public.fn_assert_admin_permission('users.verify');
  SELECT COALESCE(jsonb_agg(row_obj ORDER BY created_at ASC), '[]'::jsonb) INTO v_result
  FROM (
    SELECT u.created_at,
      jsonb_build_object(
        'user_id', u.id, 'full_name', u.full_name, 'phone', u.phone, 'email', COALESCE(u.email, ''),
        'role', u.role::text,
        'status', CASE WHEN u.application_revision_reason IS NOT NULL THEN 'needs_revision' ELSE u.status::text END,
        'rejection_reason', u.application_revision_reason, 'rejected_at', u.application_revision_requested_at,
        'application_revision_reason', u.application_revision_reason, 'application_revision_requested_at', u.application_revision_requested_at,
        'created_at', u.created_at,
        'is_phone_banned', (bp.normalized_phone IS NOT NULL), 'phone_ban_reason', COALESCE(bp.last_reason, ''), 'phone_ban_count', COALESCE(bp.ban_count, 0),
        'other_roles', COALESCE((SELECT jsonb_agg(u2.role::text ORDER BY u2.role) FROM public.users u2 WHERE u.phone ~ '^[0-9]{9,15}$' AND u2.phone = u.phone AND u2.id <> u.id), '[]'::jsonb),
        'title', COALESCE(m.shop_name, u.full_name),
        'info', CASE WHEN u.role = 'merchant'::public.user_role THEN 'หมวด: ' || COALESCE(m.category, '-') || ' · ' || COALESCE(m.address_text, '-') ELSE 'บัตร ' || COALESCE(r.national_id, r.id_card, '-') || ' · ' || COALESCE(r.vehicle_model, r.vehicle_type, '-') || ' (' || COALESCE(r.vehicle_plate, '-') || ') · โซน ' || COALESCE(r.zone, '-') END,
        'bank_name', COALESCE(m.bank_name, r.bank_name, ''), 'bank_account', COALESCE(m.bank_account, r.bank_account, ''), 'bank_account_name', COALESCE(m.bank_account_name, r.bank_account_name, ''),
        'bank', trim(both ' ' from (COALESCE(m.bank_name, r.bank_name, '-') || ' (' || COALESCE(m.bank_account, r.bank_account, '-') || ')')),
        'national_id', COALESCE(m.national_id, r.national_id, r.id_card, ''), 'id_card', COALESCE(m.national_id, r.national_id, r.id_card, ''),
        'storefront_image_url', COALESCE(m.storefront_image_url, m.cover_url),
        'id_card_photo_url', COALESCE(m.id_card_photo_url, r.id_card_photo_url), 'passbook_photo_url', COALESCE(m.passbook_photo_url, r.passbook_photo_url),
        'driver_license_photo_url', r.driver_license_photo_url, 'vehicle_photo_url', r.vehicle_photo_url,
        'gps_lat', m.lat, 'gps_lng', m.lng, 'detected_address', m.address_text,
        'zone', r.zone, 'zone_id', COALESCE(m.zone_id, r.zone_id),
        'license_no', r.license_no, 'vehicle_type', r.vehicle_type, 'vehicle_plate', r.vehicle_plate, 'vehicle_model', r.vehicle_model,
        'motorcycle_plate', r.motorcycle_plate, 'motorcycle_model', r.motorcycle_model, 'motorcycle_photo_url', r.motorcycle_photo_url,
        'motorcycle_license_no', r.motorcycle_license_no, 'motorcycle_license_photo_url', r.motorcycle_license_photo_url,
        'car_plate', r.car_plate, 'car_model', r.car_model, 'car_photo_url', r.car_photo_url,
        'car_license_no', r.car_license_no, 'car_license_photo_url', r.car_license_photo_url,
        'merchant_profile', CASE WHEN u.role = 'merchant'::public.user_role AND m.user_id IS NOT NULL THEN to_jsonb(m) ELSE NULL END,
        'rider_profile', CASE WHEN u.role = 'rider'::public.user_role AND r.user_id IS NOT NULL THEN to_jsonb(r) ELSE NULL END
      ) AS row_obj
    FROM public.users u
    LEFT JOIN public.merchant_profiles m ON m.user_id = u.id
    LEFT JOIN public.rider_profiles r ON r.user_id = u.id
    LEFT JOIN public.banned_phones bp ON bp.normalized_phone = regexp_replace(coalesce(u.phone, ''), '[^0-9]', '', 'g') AND bp.is_banned = true
    WHERE u.status = 'pending'::public.user_status
      AND ((u.role = 'merchant'::public.user_role AND m.user_id IS NOT NULL AND NULLIF(btrim(COALESCE(m.shop_name, '')), '') IS NOT NULL AND COALESCE(btrim(m.address_text), '') NOT IN ('', 'รอระบุที่อยู่ร้าน'))
        OR (u.role = 'rider'::public.user_role AND r.user_id IS NOT NULL AND ((NULLIF(btrim(COALESCE(r.vehicle_plate, '')), '') IS NOT NULL AND btrim(r.vehicle_plate) <> 'รอระบุทะเบียน') OR NULLIF(btrim(COALESCE(r.motorcycle_plate, '')), '') IS NOT NULL OR NULLIF(btrim(COALESCE(r.car_plate, '')), '') IS NOT NULL OR NULLIF(btrim(COALESCE(r.license_no, '')), '') IS NOT NULL)))
  ) sub;
  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_pending_details() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_pending_details() TO authenticated;

-- 4. Rider Top-Up Approval RPC with structured target_app_variant data
CREATE OR REPLACE FUNCTION public.fn_service_approve_rider_topup(
  p_topup_id bigint, p_decision text, p_reviewer_id bigint,
  p_reject_reason text DEFAULT NULL::text, p_bank_trans_ref text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_req public.rider_credit_topup_requests%ROWTYPE;
  v_credit_amt numeric(12,2);
  v_next_bal numeric(12,2);
  v_tx_id bigint;
  v_now timestamptz := now();
  v_ref text;
BEGIN
  IF p_decision NOT IN ('approved', 'rejected') THEN RAISE EXCEPTION 'decision must be approved or rejected' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_req FROM public.rider_credit_topup_requests WHERE id = p_topup_id FOR UPDATE;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status_code', 404, 'error', 'ไม่พบคำขอเติมเครดิตนี้'); END IF;
  IF v_req.status <> 'pending' THEN RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', 'คำขอนี้ถูกดำเนินการไปแล้ว (สถานะ: ' || v_req.status || ')'); END IF;

  IF p_decision = 'rejected' THEN
    UPDATE public.rider_credit_topup_requests
    SET status = 'rejected', reject_reason = COALESCE(NULLIF(btrim(p_reject_reason), ''), 'สลิปไม่ถูกต้องหรือไม่พบยอดเงินโอนเข้าบัญชี'), reviewed_by = p_reviewer_id, reviewed_at = v_now
    WHERE id = p_topup_id AND status = 'pending';

    INSERT INTO public.notifications(user_id, type, title, body, data)
    VALUES (v_req.rider_id, 'payment'::public.notif_type, '❌ คำขอเติมเงินรับงานไม่ผ่านการอนุมัติ',
      'คำขอ ' || v_req.request_code || ' (฿' || to_char(v_req.amount, 'FM999,999,990.00') || ') ถูกปฏิเสธ: ' || COALESCE(NULLIF(btrim(p_reject_reason), ''), 'กรุณาตรวจสอบสลิปและส่งใหม่อีกครั้ง'),
      jsonb_build_object('event', 'rider_topup_rejected', 'topup_id', p_topup_id, 'request_code', v_req.request_code, 'target_app_variant', 'rider'));
    RETURN jsonb_build_object('ok', true, 'id', p_topup_id, 'status', 'rejected');
  END IF;

  v_ref := COALESCE(NULLIF(btrim(p_bank_trans_ref), ''), NULLIF(btrim(v_req.bank_trans_ref), ''));
  IF v_ref IS NOT NULL THEN
    PERFORM pg_advisory_xact_lock(hashtext('slip_ref:' || v_ref));
    IF EXISTS (SELECT 1 FROM public.payments WHERE bank_trans_ref = v_ref AND status IN ('pending', 'paid'))
       OR EXISTS (SELECT 1 FROM public.verified_standalone_slips WHERE bank_trans_ref = v_ref)
       OR EXISTS (SELECT 1 FROM public.rider_credit_topup_requests WHERE bank_trans_ref = v_ref AND status = 'approved' AND id <> p_topup_id) THEN
      RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', 'สลิปอ้างอิงนี้ถูกใช้งานไปแล้วในระบบ');
    END IF;
  END IF;

  v_credit_amt := ROUND(GREATEST(0, COALESCE(v_req.amount, 0)), 2);
  UPDATE public.rider_credit_topup_requests SET status = 'approved', bank_trans_ref = COALESCE(v_ref, v_req.bank_trans_ref), reviewed_by = p_reviewer_id, reviewed_at = v_now WHERE id = p_topup_id AND status = 'pending';
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', 'คำขอนี้ถูกอนุมัติไปแล้ว'); END IF;

  INSERT INTO public.rider_wallet_accounts (rider_id, balance, negative_since, updated_at)
  VALUES (v_req.rider_id, v_credit_amt, NULL, v_now)
  ON CONFLICT (rider_id) DO UPDATE
    SET balance = ROUND(public.rider_wallet_accounts.balance + v_credit_amt, 2),
        negative_since = CASE WHEN ROUND(public.rider_wallet_accounts.balance + v_credit_amt, 2) >= 0 THEN NULL ELSE public.rider_wallet_accounts.negative_since END,
        updated_at = v_now
  RETURNING balance INTO v_next_bal;

  INSERT INTO public.rider_wallet_transactions (rider_id, order_id, transaction_type, amount, balance_after, description, created_by, external_reference)
  VALUES (v_req.rider_id, NULL, 'wallet_topup', v_credit_amt, v_next_bal, 'เติมเงินรับงานผ่านพร้อมเพย์ (' || v_req.request_code || ')' || CASE WHEN v_ref IS NOT NULL THEN ' อ้างอิง ' || v_ref ELSE '' END, p_reviewer_id, v_req.request_code)
  RETURNING id INTO v_tx_id;

  UPDATE public.rider_credit_topup_requests SET wallet_tx_id = v_tx_id WHERE id = p_topup_id;

  INSERT INTO public.notifications(user_id, type, title, body, data)
  VALUES (v_req.rider_id, 'payment'::public.notif_type, '✅ เติมเงินรับงานสำเร็จ +฿' || to_char(v_credit_amt, 'FM999,999,990.00'),
    'คำขอ ' || v_req.request_code || ' ได้รับอนุมัติแล้ว ยอดคงเหลือ ฿' || to_char(v_next_bal, 'FM999,999,990.00'),
    jsonb_build_object('event', 'rider_topup_approved', 'topup_id', p_topup_id, 'request_code', v_req.request_code, 'new_balance', v_next_bal, 'target_app_variant', 'rider'));

  RETURN jsonb_build_object('ok', true, 'id', p_topup_id, 'status', 'approved', 'newCreditBalance', v_next_bal, 'walletTxId', v_tx_id);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_service_approve_rider_topup(bigint, text, bigint, text, text) FROM PUBLIC, anon, authenticated;

-- 5. Admin Customer Refund Queue RPCs & Notifications
CREATE OR REPLACE FUNCTION public.fn_admin_list_refund_requests_v2(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE v_result jsonb;
BEGIN
  PERFORM public.fn_assert_admin_permission('refunds.view');
  IF p_status IS NOT NULL AND p_status NOT IN ('requested', 'refunded', 'rejected') THEN RAISE EXCEPTION 'สถานะคำขอคืนเงินไม่ถูกต้อง' USING ERRCODE = '22023'; END IF;
  IF p_limit IS NULL OR p_limit < 1 OR p_limit > 200 THEN RAISE EXCEPTION 'จำนวนรายการต้องอยู่ระหว่าง 1 ถึง 200' USING ERRCODE = '22023'; END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'refund_id', rr.id, 'order_id', rr.order_id, 'order_no', o.order_no, 'order_status', o.status::text,
    'shop_name', COALESCE(NULLIF(btrim(mp.shop_name), ''), o.pickup_address, 'ร้านค้า'),
    'payment_id', rr.payment_id, 'payment_method', o.payment_method::text,
    'customer_id', rr.customer_id, 'customer_name', COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri'),
    'customer_phone', COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone, ''),
    'amount', rr.amount, 'reason', rr.reason, 'refund_status', rr.status,
    'requested_at', rr.requested_at, 'resolved_at', rr.resolved_at,
    'resolved_by', rr.resolved_by, 'resolved_by_name', ru.full_name,
    'external_reference', rr.external_reference, 'admin_note', rr.admin_note
  ) ORDER BY rr.requested_at DESC, rr.id DESC), '[]'::jsonb)
  INTO v_result
  FROM (SELECT * FROM public.refund_requests WHERE p_status IS NULL OR status = p_status ORDER BY requested_at DESC, id DESC LIMIT p_limit) rr
  JOIN public.orders o ON o.id = rr.order_id
  JOIN public.users cu ON cu.id = rr.customer_id
  LEFT JOIN public.merchant_profiles mp ON mp.user_id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = rr.resolved_by;
  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_list_refund_requests_v2(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_refund_requests_v2(text, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_customer_request_refund(p_order_id bigint, p_reason text)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_customer_id bigint := public.fn_my_user_id();
  v_order public.orders%ROWTYPE;
  v_payment public.payments%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason,''));
  v_refund_id bigint;
  v_order_no text;
BEGIN
  IF v_customer_id IS NULL OR public.fn_my_role() IS DISTINCT FROM 'customer'::public.user_role THEN RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501'; END IF;
  IF p_order_id IS NULL OR length(v_reason) < 3 OR length(v_reason) > 500 THEN RAISE EXCEPTION 'กรุณาระบุออเดอร์และเหตุผล 3–500 ตัวอักษร' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id = p_order_id AND customer_id = v_customer_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_order.payment_status <> 'paid'::public.payment_status OR v_order.payment_method = 'cash'::public.payment_method THEN RAISE EXCEPTION 'ขอคืนเงินได้เฉพาะออเดอร์ที่ชำระแบบไม่ใช่เงินสดและสถานะชำระแล้ว'; END IF;
  IF v_order.status NOT IN ('cancelled'::public.order_status,'merchant_rejected'::public.order_status) THEN RAISE EXCEPTION 'ออเดอร์ต้องถูกยกเลิกหรือร้านค้าปฏิเสธก่อนจึงขอคืนเงินได้'; END IF;
  SELECT * INTO v_payment FROM public.payments WHERE order_id = p_order_id AND status = 'paid' ORDER BY paid_at DESC NULLS LAST, id DESC LIMIT 1 FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการชำระเงินจริงที่ยืนยันแล้ว'; END IF;
  IF EXISTS (SELECT 1 FROM public.refund_requests WHERE order_id = p_order_id AND status = 'requested') THEN RAISE EXCEPTION 'ออเดอร์นี้มีคำขอคืนเงินรอดำเนินการอยู่แล้ว'; END IF;

  INSERT INTO public.refund_requests(order_id, payment_id, customer_id, amount, reason)
  VALUES (p_order_id, v_payment.id, v_customer_id, v_payment.amount, v_reason)
  RETURNING id INTO v_refund_id;

  v_order_no := COALESCE(v_order.order_no, '#' || p_order_id::text);
  PERFORM public.fn_notify_active_admins('refunds.resolve', 'payment'::public.notif_type,
    '💸 ลูกค้าแจ้งขอคืนเงิน ฿' || to_char(v_payment.amount, 'FM999,999,990.00'),
    'ออเดอร์ ' || v_order_no || ' — ' || left(v_reason, 120), p_order_id,
    jsonb_build_object('event', 'admin_refund_requested', 'refund_id', v_refund_id, 'order_id', p_order_id, 'order_no', v_order.order_no, 'amount', v_payment.amount, 'action_url', '/(admin)/ledger?tab=refunds'));
  PERFORM public.fn_log('REFUND_REQUEST', 'refund_request', v_refund_id, 'ลูกค้าขอคืนเงินออเดอร์ ' || v_order_no);
  RETURN v_refund_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_customer_request_refund(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_customer_request_refund(bigint, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_resolve_refund(p_refund_id bigint, p_refunded boolean, p_external_reference text DEFAULT NULL::text, p_note text DEFAULT NULL::text)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_assert_admin_permission('refunds.resolve');
  v_refund public.refund_requests%ROWTYPE;
  v_order_no text;
  v_reference text := btrim(COALESCE(p_external_reference,''));
  v_note text := btrim(COALESCE(p_note,''));
BEGIN
  IF p_refund_id IS NULL OR p_refunded IS NULL THEN RAISE EXCEPTION 'ข้อมูลการดำเนินการคืนเงินไม่ครบ' USING ERRCODE = '22023'; END IF;
  IF length(v_note) > 1000 THEN RAISE EXCEPTION 'หมายเหตุยาวเกิน 1000 ตัวอักษร' USING ERRCODE = '22023'; END IF;
  SELECT * INTO v_refund FROM public.refund_requests WHERE id = p_refund_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบคำขอคืนเงิน'; END IF;
  IF v_refund.status <> 'requested' THEN RAISE EXCEPTION 'คำขอคืนเงินนี้ถูกดำเนินการไปแล้ว'; END IF;
  SELECT COALESCE(order_no, '#' || id::text) INTO v_order_no FROM public.orders WHERE id = v_refund.order_id;

  IF p_refunded THEN
    IF length(v_reference) < 5 OR length(v_reference) > 250 THEN RAISE EXCEPTION 'ต้องบันทึกเลขอ้างอิงการโอนคืนเงินที่ตรวจสอบย้อนหลังได้ (อย่างน้อย 5 ตัวอักษร)'; END IF;
    UPDATE public.refund_requests SET status = 'refunded', resolved_at = now(), resolved_by = v_admin_id, external_reference = v_reference, admin_note = NULLIF(v_note,'') WHERE id = p_refund_id;
    UPDATE public.payments SET status = 'refunded' WHERE id = v_refund.payment_id AND status = 'paid';
    IF NOT FOUND THEN RAISE EXCEPTION 'สถานะรายการชำระเงินเปลี่ยนไปแล้ว ไม่สามารถบันทึกคืนเงินได้'; END IF;
    UPDATE public.orders SET payment_status = 'refunded'::public.payment_status WHERE id = v_refund.order_id AND payment_status = 'paid'::public.payment_status;
    IF NOT FOUND THEN RAISE EXCEPTION 'สถานะออเดอร์ไม่ตรงกับรายการชำระเงิน'; END IF;
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (v_refund.customer_id, 'payment'::public.notif_type, '💰 โอนเงินคืนเรียบร้อยแล้ว ฿' || to_char(v_refund.amount, 'FM999,999,990.00'),
      'ออเดอร์ ' || COALESCE(v_order_no, '#' || v_refund.order_id::text) || ' โอนคืนเงินแล้ว อ้างอิง: ' || v_reference, v_refund.order_id,
      jsonb_build_object('event', 'refund_completed', 'refund_id', p_refund_id, 'order_id', v_refund.order_id, 'external_reference', v_reference, 'target_app_variant', 'customer'));
    PERFORM public.fn_log('REFUND_RECORDED', 'refund_request', p_refund_id, 'บันทึกคืนเงินภายนอกแล้ว เลขอ้างอิง: ' || v_reference);
  ELSE
    IF length(v_note) < 3 THEN RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธอย่างน้อย 3 ตัวอักษร'; END IF;
    UPDATE public.refund_requests SET status = 'rejected', resolved_at = now(), resolved_by = v_admin_id, admin_note = v_note WHERE id = p_refund_id;
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (v_refund.customer_id, 'payment'::public.notif_type, '⚠️ คำขอคืนเงินไม่ผ่านเกณฑ์',
      'ออเดอร์ ' || COALESCE(v_order_no, '#' || v_refund.order_id::text) || ' เหตุผล: ' || v_note, v_refund.order_id,
      jsonb_build_object('event', 'refund_rejected', 'refund_id', p_refund_id, 'order_id', v_refund.order_id, 'target_app_variant', 'customer'));
    PERFORM public.fn_log('REFUND_REJECTED', 'refund_request', p_refund_id, v_note);
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_resolve_refund(bigint, boolean, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_resolve_refund(bigint, boolean, text, text) TO authenticated;

-- 6. DB-First Complaints RPCs & Notifications
CREATE OR REPLACE FUNCTION public.fn_complaint_list(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_is_admin boolean := public.fn_has_admin_permission('complaints.manage');
  v_lim integer := GREATEST(1, LEAST(COALESCE(p_limit, 100), 200));
  v_result jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN RAISE EXCEPTION 'forbidden: login required' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id, 'ticket_code', c.ticket_code, 'order_id', c.order_id, 'order_no', o.order_no,
    'reporter_id', c.reporter_id, 'reporter_name', COALESCE(NULLIF(btrim(ru.full_name), ''), 'ผู้ใช้งาน Dumri'),
    'reporter_phone', COALESCE(ru.phone, ''), 'reporter_role', ru.role::text,
    'against_id', c.against_id, 'against_name', au.full_name, 'against_phone', au.phone, 'against_role', au.role::text,
    'merchant_id', o.merchant_id, 'merchant_name', mp.shop_name, 'merchant_phone', COALESCE(NULLIF(btrim(mp.phone), ''), mu.phone),
    'rider_id', o.rider_id, 'rider_name', rdu.full_name, 'rider_phone', rdu.phone,
    'zone_id', mp.zone_id, 'address_text', COALESCE(o.drop_address, mp.address_text),
    'lat', COALESCE(o.drop_lat, mp.lat), 'lng', COALESCE(o.drop_lng, mp.lng),
    'category', c.category::text, 'subject', c.subject, 'detail', c.detail,
    'images', COALESCE(to_jsonb(c.images), '[]'::jsonb), 'status', c.status::text, 'priority', c.priority,
    'assigned_to', c.assigned_to, 'assigned_to_name', asu.full_name,
    'resolution', c.resolution, 'refund_amount', COALESCE(c.refund_amount, 0),
    'resolved_at', c.resolved_at, 'created_at', c.created_at, 'updated_at', c.updated_at,
    'messages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cm.id::text, 'complaint_id', cm.complaint_id, 'sender_id', cm.sender_id,
        'sender_name', COALESCE(NULLIF(btrim(su.full_name), ''), 'เจ้าหน้าที่ Dumri'),
        'sender_role', COALESCE(su.role::text, 'admin'),
        'message', cm.message, 'images', COALESCE(to_jsonb(cm.images), '[]'::jsonb),
        'is_internal', cm.is_internal, 'created_at', cm.created_at
      ) ORDER BY cm.created_at ASC, cm.id ASC)
      FROM public.complaint_messages cm
      LEFT JOIN public.users su ON su.id = cm.sender_id
      WHERE cm.complaint_id = c.id AND (v_is_admin OR COALESCE(cm.is_internal, false) = false)
    ), '[]'::jsonb)
  ) ORDER BY CASE WHEN c.status = 'open'::public.complaint_status THEN 0 WHEN c.status = 'in_progress'::public.complaint_status THEN 1 ELSE 2 END, c.priority ASC, c.updated_at DESC), '[]'::jsonb)
  INTO v_result
  FROM (SELECT * FROM public.complaints WHERE (v_is_admin OR reporter_id = v_me) AND (p_status IS NULL OR p_status = 'all' OR status::text = p_status) ORDER BY updated_at DESC, id DESC LIMIT v_lim) c
  LEFT JOIN public.users ru ON ru.id = c.reporter_id
  LEFT JOIN public.users au ON au.id = c.against_id
  LEFT JOIN public.users asu ON asu.id = c.assigned_to
  LEFT JOIN public.orders o ON o.id = c.order_id
  LEFT JOIN public.merchant_profiles mp ON mp.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users rdu ON rdu.id = o.rider_id;
  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_complaint_list(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_complaint_list(text, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_complaint_create(p_subject character varying, p_detail text, p_category public.complaint_category DEFAULT 'other'::public.complaint_category, p_order_id bigint DEFAULT NULL::bigint, p_against_id bigint DEFAULT NULL::bigint, p_images text[] DEFAULT '{}'::text[])
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_me_role text;
  v_me_name text;
  v_code varchar(20);
  v_id bigint;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED'); END IF;
  IF p_order_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.orders WHERE id = p_order_id AND v_me IN (customer_id, merchant_id, rider_id)) THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER'); END IF;
  SELECT role::text, COALESCE(NULLIF(btrim(full_name), ''), 'ผู้ใช้งาน') INTO v_me_role, v_me_name FROM public.users WHERE id = v_me;
  v_code := 'DR-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYMMDD') || '-' || lpad((floor(random()*10000))::text, 4, '0');
  INSERT INTO public.complaints (ticket_code, order_id, reporter_id, against_id, category, subject, detail, images)
  VALUES (v_code, p_order_id, v_me, p_against_id, p_category, btrim(p_subject), btrim(p_detail), COALESCE(p_images, '{}'))
  RETURNING id INTO v_id;
  INSERT INTO public.complaint_messages (complaint_id, sender_id, message, images) VALUES (v_id, v_me, btrim(p_detail), COALESCE(p_images, '{}'));
  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (v_me, 'complaint'::public.notif_type, 'รับเรื่องร้องเรียนแล้ว (' || v_code || ')', 'ทีมงานได้รับเรื่อง "' || left(btrim(p_subject), 80) || '" แล้ว กำลังตรวจสอบให้ครับ', p_order_id,
    jsonb_build_object('event', 'complaint_received', 'complaint_id', v_id, 'ticket_code', v_code, 'target_app_variant', COALESCE(v_me_role, 'customer')));
  PERFORM public.fn_notify_active_admins('complaints.manage', 'complaint'::public.notif_type, '🎧 เรื่องร้องเรียนใหม่ (' || v_code || ')', v_me_name || ': ' || left(btrim(p_subject), 100), p_order_id,
    jsonb_build_object('event', 'admin_complaint_new', 'complaint_id', v_id, 'ticket_code', v_code, 'action_url', '/(admin)/complaints'));
  RETURN jsonb_build_object('ok', true, 'id', v_id, 'ticket_code', v_code);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_complaint_create(character varying, text, public.complaint_category, bigint, bigint, text[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_complaint_create(character varying, text, public.complaint_category, bigint, bigint, text[]) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_complaint_assign(p_complaint_id bigint, p_priority smallint DEFAULT NULL::smallint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_admin_name text;
  v_code varchar(20);
  v_reporter bigint;
  v_reporter_role text;
BEGIN
  IF NOT public.fn_has_admin_permission('complaints.manage') THEN RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED'); END IF;
  SELECT COALESCE(NULLIF(btrim(full_name), ''), 'เจ้าหน้าที่ Dumri') INTO v_admin_name FROM public.users WHERE id = v_me;
  UPDATE public.complaints SET assigned_to = v_me, priority = COALESCE(p_priority, priority), status = CASE WHEN status = 'open'::public.complaint_status THEN 'in_progress'::public.complaint_status ELSE status END, updated_at = now()
  WHERE id = p_complaint_id RETURNING ticket_code, reporter_id INTO v_code, v_reporter;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND'); END IF;
  INSERT INTO public.complaint_messages (complaint_id, sender_id, message, is_internal) VALUES (p_complaint_id, v_me, v_admin_name || ' รับเรื่องเพื่อประสานงานและแก้ไขปัญหาแล้ว', false);
  SELECT role::text INTO v_reporter_role FROM public.users WHERE id = v_reporter;
  IF v_reporter IS NOT NULL AND v_reporter <> v_me THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (v_reporter, 'complaint'::public.notif_type, '🎧 เจ้าหน้าที่รับเรื่อง ' || v_code || ' แล้ว', v_admin_name || ' กำลังตรวจสอบและประสานงานแก้ไขปัญหาให้คุณ',
      jsonb_build_object('event', 'complaint_assigned', 'complaint_id', p_complaint_id, 'ticket_code', v_code, 'target_app_variant', COALESCE(v_reporter_role, 'customer')));
  END IF;
  RETURN jsonb_build_object('ok', true, 'ticket_code', v_code);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_complaint_assign(bigint, smallint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_complaint_assign(bigint, smallint) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_complaint_reply(p_complaint_id bigint, p_message text, p_images text[] DEFAULT '{}'::text[], p_internal boolean DEFAULT false)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_admin boolean := public.fn_has_admin_permission('complaints.manage');
  v_owner bigint;
  v_owner_role text;
  v_status public.complaint_status;
  v_assigned bigint;
  v_code varchar(20);
  v_internal boolean;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED'); END IF;
  IF p_message IS NULL OR length(btrim(p_message)) = 0 THEN RETURN jsonb_build_object('ok', false, 'error', 'EMPTY_MESSAGE'); END IF;
  SELECT reporter_id, status, assigned_to, ticket_code INTO v_owner, v_status, v_assigned, v_code FROM public.complaints WHERE id = p_complaint_id;
  IF NOT FOUND OR NOT (v_admin OR v_owner = v_me) THEN RETURN jsonb_build_object('ok', false, 'error', 'NOT_FOUND_OR_DENIED'); END IF;
  IF NOT v_admin AND v_status IN ('resolved'::public.complaint_status,'rejected'::public.complaint_status,'closed'::public.complaint_status) THEN RETURN jsonb_build_object('ok', false, 'error', 'CASE_CLOSED'); END IF;
  v_internal := v_admin AND COALESCE(p_internal, false);
  INSERT INTO public.complaint_messages (complaint_id, sender_id, message, images, is_internal) VALUES (p_complaint_id, v_me, btrim(p_message), COALESCE(p_images, '{}'), v_internal);
  UPDATE public.complaints SET status = CASE WHEN v_admin AND status = 'open'::public.complaint_status THEN 'in_progress'::public.complaint_status ELSE status END, assigned_to = CASE WHEN v_admin AND assigned_to IS NULL THEN v_me ELSE assigned_to END, updated_at = now() WHERE id = p_complaint_id;

  IF NOT v_internal THEN
    IF v_admin AND v_owner <> v_me THEN
      SELECT role::text INTO v_owner_role FROM public.users WHERE id = v_owner;
      INSERT INTO public.notifications (user_id, type, title, body, data)
      VALUES (v_owner, 'complaint'::public.notif_type, '💬 เจ้าหน้าที่ตอบกลับเคส ' || v_code, left(btrim(p_message), 120),
        jsonb_build_object('event', 'complaint_reply', 'complaint_id', p_complaint_id, 'ticket_code', v_code, 'target_app_variant', COALESCE(v_owner_role, 'customer')));
    ELSIF NOT v_admin THEN
      IF v_assigned IS NOT NULL THEN
        INSERT INTO public.notifications (user_id, type, title, body, data)
        VALUES (v_assigned, 'complaint'::public.notif_type, '💬 ผู้ร้องเรียนตอบกลับเคส ' || v_code, left(btrim(p_message), 120),
          jsonb_build_object('event', 'admin_complaint_reply', 'complaint_id', p_complaint_id, 'ticket_code', v_code, 'target_app_variant', 'admin', 'action_url', '/(admin)/complaints'));
      ELSE
        PERFORM public.fn_notify_active_admins('complaints.manage', 'complaint'::public.notif_type, '💬 ผู้ร้องเรียนตอบกลับเคส ' || v_code, left(btrim(p_message), 120), NULL,
          jsonb_build_object('event', 'admin_complaint_reply', 'complaint_id', p_complaint_id, 'ticket_code', v_code, 'action_url', '/(admin)/complaints'));
      END IF;
    END IF;
  END IF;
  RETURN jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_complaint_reply(bigint, text, text[], boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_complaint_reply(bigint, text, text[], boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_complaint_resolve(p_complaint_id bigint, p_status public.complaint_status, p_resolution text, p_refund numeric DEFAULT 0)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_reporter bigint;
  v_reporter_role text;
  v_code varchar(20);
  v_clean_res text := btrim(COALESCE(p_resolution, ''));
BEGIN
  IF NOT public.fn_has_admin_permission('complaints.manage') THEN RETURN jsonb_build_object('ok', false, 'error', 'ACCESS_DENIED'); END IF;
  IF p_status NOT IN ('resolved'::public.complaint_status,'rejected'::public.complaint_status,'closed'::public.complaint_status) THEN RETURN jsonb_build_object('ok', false, 'error', 'BAD_STATUS'); END IF;
  UPDATE public.complaints SET status = p_status, resolution = v_clean_res, refund_amount = GREATEST(COALESCE(p_refund, 0), 0), assigned_to = COALESCE(assigned_to, v_me), resolved_at = now(), updated_at = now()
  WHERE id = p_complaint_id RETURNING reporter_id, ticket_code INTO v_reporter, v_code;
  IF NOT FOUND THEN RETURN jsonb_build_object('ok', false, 'error', 'COMPLAINT_NOT_FOUND'); END IF;
  INSERT INTO public.complaint_messages (complaint_id, sender_id, message, is_internal) VALUES (p_complaint_id, v_me, 'สรุปผลการดำเนินการ: ' || COALESCE(NULLIF(v_clean_res, ''), '-'), false);
  SELECT role::text INTO v_reporter_role FROM public.users WHERE id = v_reporter;
  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (v_reporter, 'complaint'::public.notif_type, '✅ เรื่องร้องเรียน ' || v_code || ' ได้ข้อสรุปแล้ว', COALESCE(NULLIF(v_clean_res, ''), 'ทีมงานดำเนินการเรียบร้อยแล้ว'),
    jsonb_build_object('event', 'complaint_resolved', 'complaint_id', p_complaint_id, 'ticket_code', v_code, 'refund', GREATEST(COALESCE(p_refund, 0), 0), 'target_app_variant', COALESCE(v_reporter_role, 'customer')));
  RETURN jsonb_build_object('ok', true);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_complaint_resolve(bigint, public.complaint_status, text, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_complaint_resolve(bigint, public.complaint_status, text, numeric) TO authenticated;

-- 7. SOS Full-Lifecycle Notifications
CREATE OR REPLACE FUNCTION public.fn_sos_create_incident(
  p_incident_kind text, p_is_bystander boolean, p_is_silent_mode boolean, p_description text, p_photo_path text,
  p_vehicle_count_estimate integer, p_injured_count_estimate integer, p_province_code text, p_district_code text,
  p_address_text text, p_lat double precision, p_lng double precision, p_device_id text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_user RECORD;
  v_flag_key text := CASE WHEN p_incident_kind = 'crime_police' THEN 'SOS_CRIME_POLICE' ELSE 'SOS_ACCIDENT_MODULE' END;
  v_clean_desc text := btrim(COALESCE(p_description, ''));
  v_clean_photo text := NULLIF(btrim(COALESCE(p_photo_path, '')), '');
  v_point extensions.geography(Point, 4326);
  v_incident_id bigint;
  v_code text;
  v_nearby_volunteers integer := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนแจ้งเหตุ SOS'; END IF;
  SELECT * INTO v_user FROM public.users WHERE id = v_uid;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบบัญชีผู้ใช้'; END IF;
  IF EXISTS (SELECT 1 FROM public.community_user_sanctions s WHERE s.is_active = TRUE AND s.sanction_type = 'sos_false_alarm_ban' AND (s.banned_until IS NULL OR s.banned_until > NOW()) AND (s.user_id = v_uid OR (p_device_id IS NOT NULL AND s.device_id = p_device_id) OR (v_user.phone IS NOT NULL AND s.phone = v_user.phone))) THEN
    RAISE EXCEPTION 'บัญชีหรืออุปกรณ์นี้ถูกระงับสิทธิ์ใช้งาน SOS เนื่องจากการแจ้งเหตุเท็จ';
  END IF;
  IF NOT public.fn_phase2_is_feature_enabled(v_flag_key, p_province_code, p_district_code) THEN RAISE EXCEPTION 'ระบบแจ้งเหตุฉุกเฉินยังไม่เปิดให้บริการในพื้นที่นี้'; END IF;
  IF v_clean_desc = '' AND v_clean_photo IS NULL THEN RAISE EXCEPTION 'กรุณาระบุรายละเอียดเหตุการณ์หรือถ่ายภาพอย่างน้อย 1 อย่างก่อนส่ง SOS'; END IF;

  v_point := extensions.ST_SetSRID(extensions.ST_MakePoint(p_lng, p_lat), 4326)::extensions.geography;
  v_code := 'SOS-' || to_char(NOW() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || lpad((floor(random() * 9000) + 1000)::int::text, 4, '0');

  INSERT INTO public.sos_incidents (
    incident_code, reporter_user_id, reporter_phone, reporter_device_id, incident_kind, is_bystander, is_silent_mode,
    description, photo_path, vehicle_count_estimate, injured_count_estimate, province_code, district_code, address_text,
    lat, lng, location_geog, search_radius_meters, ai_triage_status, ai_severity, ai_summary_th, voice_brief_th, pdpa_expires_at
  ) VALUES (
    v_code, v_uid, v_user.phone, NULLIF(btrim(COALESCE(p_device_id, '')), ''), COALESCE(NULLIF(p_incident_kind, ''), 'accident'),
    COALESCE(p_is_bystander, FALSE), COALESCE(p_is_silent_mode, FALSE), v_clean_desc, v_clean_photo, p_vehicle_count_estimate, p_injured_count_estimate,
    COALESCE(p_province_code, ''), COALESCE(p_district_code, ''), COALESCE(p_address_text, ''), p_lat, p_lng, v_point,
    10000, 'fallback_direct', CASE WHEN COALESCE(p_injured_count_estimate, 0) >= 2 THEN 'critical' ELSE 'high' END,
    COALESCE(NULLIF(v_clean_desc, ''), 'แจ้งเหตุฉุกเฉินพร้อมภาพถ่ายจากจุดเกิดเหตุ'),
    'แจ้งเหตุฉุกเฉินดำริ บริเวณ ' || COALESCE(NULLIF(p_address_text, ''), 'พิกัด GPS ผู้แจ้ง'), NOW() + INTERVAL '90 days'
  ) RETURNING id INTO v_incident_id;

  INSERT INTO public.sos_location_tracks (incident_id, user_id, lat, lng) VALUES (v_incident_id, v_uid, p_lat, p_lng);

  INSERT INTO public.notifications (user_id, type, title, body, data)
  SELECT cp.user_id, 'system'::public.notif_type, '🚨 แจ้งเหตุฉุกเฉิน SOS ใกล้คุณ (' || v_code || ')',
    COALESCE(NULLIF(p_address_text, ''), 'พิกัด GPS ผู้แจ้ง') || ' — ' || COALESCE(NULLIF(left(v_clean_desc, 100), ''), 'มีเหตุฉุกเฉินต้องการความช่วยเหลือ'),
    jsonb_build_object('event', 'sos_nearby_alert', 'incident_id', v_incident_id, 'incident_code', v_code, 'target_app_variant', 'customer')
  FROM public.community_providers cp
  WHERE cp.verification_status = 'approved' AND cp.is_online = TRUE AND cp.provider_kind IN ('rescue_volunteer', 'both')
    AND cp.user_id <> v_uid AND cp.base_geog IS NOT NULL AND extensions.ST_DWithin(cp.base_geog, v_point, 10000);
  GET DIAGNOSTICS v_nearby_volunteers = ROW_COUNT;

  PERFORM public.fn_notify_active_admins('complaints.manage', 'system'::public.notif_type, '🚨 แจ้งเหตุฉุกเฉิน SOS ใหม่ (' || v_code || ')',
    COALESCE(NULLIF(p_address_text, ''), 'พิกัด GPS') || ' • ' || COALESCE(NULLIF(left(v_clean_desc, 100), ''), 'แนบภาพจุดเกิดเหตุ') || ' (อาสาในรัศมี 10 กม.: ' || v_nearby_volunteers || ' คน)',
    NULL, jsonb_build_object('event', 'admin_sos_new', 'incident_id', v_incident_id, 'incident_code', v_code, 'action_url', '/(admin)/community-sos'));

  RETURN jsonb_build_object('id', v_incident_id, 'incident_code', v_code, 'nearby_online_volunteers', v_nearby_volunteers);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_sos_create_incident(text, boolean, boolean, text, text, integer, integer, text, text, text, double precision, double precision, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_sos_create_incident(text, boolean, boolean, text, text, integer, integer, text, text, text, double precision, double precision, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_sos_expand_radius_if_due(p_incident_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_sos RECORD;
  v_elapsed double precision;
  v_expanded boolean := FALSE;
  v_nearby integer := 0;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบเคส SOS'; END IF;
  IF v_sos.reporter_user_id <> v_uid AND NOT public.fn_my_role() = 'admin'::public.user_role THEN RAISE EXCEPTION 'ไม่มีสิทธิ์อัปเดตเคส SOS นี้'; END IF;
  v_elapsed := EXTRACT(EPOCH FROM (NOW() - v_sos.created_at));
  IF v_sos.status = 'open' AND v_elapsed >= 120 AND v_sos.search_radius_meters < 30000 THEN
    UPDATE public.sos_incidents SET search_radius_meters = 30000, expanded_at = NOW(), admin_alerted_timeout_at = COALESCE(admin_alerted_timeout_at, NOW()) WHERE id = v_sos.id;
    v_expanded := TRUE;
    INSERT INTO public.notifications (user_id, type, title, body, data)
    SELECT cp.user_id, 'system'::public.notif_type, '🚨 ขยายรัศมีฉุกเฉิน SOS 30 กม. (' || v_sos.incident_code || ')',
      COALESCE(NULLIF(v_sos.address_text, ''), 'พิกัด GPS ผู้แจ้ง') || ' — ยังไม่มีผู้รับเคส ต้องการอาสาสมัครด่วน',
      jsonb_build_object('event', 'sos_nearby_alert', 'incident_id', v_sos.id, 'incident_code', v_sos.incident_code, 'target_app_variant', 'customer')
    FROM public.community_providers cp
    WHERE cp.verification_status = 'approved' AND cp.is_online = TRUE AND cp.provider_kind IN ('rescue_volunteer', 'both')
      AND cp.user_id <> v_sos.reporter_user_id AND cp.base_geog IS NOT NULL AND v_sos.location_geog IS NOT NULL
      AND extensions.ST_DWithin(cp.base_geog, v_sos.location_geog, 30000) AND NOT extensions.ST_DWithin(cp.base_geog, v_sos.location_geog, 10000);
    PERFORM public.fn_notify_active_admins('complaints.manage', 'system'::public.notif_type, '⚠️ SOS เกิน 2 นาที ยังไม่มีผู้รับเคส (' || v_sos.incident_code || ')',
      'ขยายรัศมีเป็น 30 กม. แล้ว กรุณาตรวจสอบและประสานงาน 1669/191 ทันที', NULL,
      jsonb_build_object('event', 'admin_sos_timeout', 'incident_id', v_sos.id, 'incident_code', v_sos.incident_code, 'action_url', '/(admin)/community-sos'));
  END IF;
  SELECT COUNT(*)::int INTO v_nearby FROM public.community_providers cp WHERE cp.verification_status = 'approved' AND cp.is_online = TRUE AND cp.provider_kind IN ('rescue_volunteer', 'both') AND cp.base_geog IS NOT NULL AND v_sos.location_geog IS NOT NULL AND extensions.ST_DWithin(cp.base_geog, v_sos.location_geog, CASE WHEN v_expanded THEN 30000 ELSE v_sos.search_radius_meters END);
  RETURN jsonb_build_object('expanded', v_expanded, 'search_radius_meters', CASE WHEN v_expanded THEN 30000 ELSE v_sos.search_radius_meters END, 'nearby_online_volunteers', v_nearby);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_sos_expand_radius_if_due(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_sos_expand_radius_if_due(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_sos_responder_action(p_incident_id bigint, p_action text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_sos RECORD;
  v_is_volunteer boolean := FALSE;
  v_is_sos_admin boolean := FALSE;
  v_resp_sec integer;
  v_resp_name text;
  v_title text;
  v_body text;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT EXISTS (SELECT 1 FROM public.community_providers cp WHERE cp.user_id = v_uid AND cp.verification_status = 'approved' AND cp.provider_kind IN ('rescue_volunteer', 'both')) INTO v_is_volunteer;
  v_is_sos_admin := public.fn_is_admin() OR public.fn_has_admin_permission('complaints.manage');
  IF NOT v_is_volunteer AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'เฉพาะอาสาสมัครกู้ชีพที่ผ่านการอนุมัติหรือแอดมินฝ่ายร้องเรียนเท่านั้นที่ตอบรับเคส SOS ได้'; END IF;
  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบเคส SOS'; END IF;
  SELECT COALESCE(NULLIF(btrim(full_name), ''), 'เจ้าหน้าที่กู้ชีพ') INTO v_resp_name FROM public.users WHERE id = v_uid;

  IF p_action = 'accept' THEN
    IF v_sos.status <> 'open' THEN RAISE EXCEPTION 'เคสนี้ถูกรับงานหรือปิดไปแล้ว'; END IF;
    UPDATE public.sos_incidents SET status = 'accepted', responder_user_id = v_uid, accepted_at = NOW() WHERE id = v_sos.id;
    v_title := '🚑 รับเคส SOS แล้ว (' || v_sos.incident_code || ')'; v_body := v_resp_name || ' รับเรื่องและกำลังเดินทางเข้าช่วยเหลือคุณแล้ว';
  ELSIF p_action = 'arrive' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    v_resp_sec := GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_sos.created_at)))::int);
    UPDATE public.sos_incidents SET status = 'arrived', arrived_at = NOW(), response_seconds = v_resp_sec WHERE id = v_sos.id;
    v_title := '📍 ผู้ช่วยเหลือถึงจุดเกิดเหตุแล้ว (' || v_sos.incident_code || ')'; v_body := v_resp_name || ' เดินทางถึงจุดเกิดเหตุแล้ว';
  ELSIF p_action = 'resolve' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    UPDATE public.sos_incidents SET status = 'resolved', resolved_at = NOW(), response_seconds = COALESCE(response_seconds, GREATEST(0, FLOOR(EXTRACT(EPOCH FROM (NOW() - v_sos.created_at)))::int)) WHERE id = v_sos.id;
    v_title := '✅ ปิดเคส SOS เรียบร้อย (' || v_sos.incident_code || ')'; v_body := 'ดำเนินการช่วยเหลือเสร็จสิ้นแล้ว';
  ELSIF p_action = 'false_alarm' THEN
    IF v_sos.responder_user_id IS DISTINCT FROM v_uid AND NOT v_is_sos_admin THEN RAISE EXCEPTION 'คุณไม่ได้เป็นผู้รับเคสนี้'; END IF;
    UPDATE public.sos_incidents SET status = 'false_alarm', resolved_at = NOW(), legal_hold = TRUE WHERE id = v_sos.id;
    v_title := '⚠️ เคส SOS ถูกบันทึกเป็นเหตุไม่พบเหตุ/แจ้งเท็จ (' || v_sos.incident_code || ')'; v_body := 'เจ้าหน้าที่ตรวจสอบแล้วไม่พบเหตุการณ์ตามที่แจ้ง';
  ELSE RAISE EXCEPTION 'คำสั่งไม่ถูกต้อง'; END IF;

  IF v_sos.reporter_user_id IS NOT NULL AND v_sos.reporter_user_id <> v_uid THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (v_sos.reporter_user_id, 'system'::public.notif_type, v_title, v_body,
      jsonb_build_object('event', 'sos_status_update', 'incident_id', v_sos.id, 'incident_code', v_sos.incident_code, 'action', p_action, 'target_app_variant', 'customer'));
  END IF;
  RETURN jsonb_build_object('ok', TRUE, 'action', p_action);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_sos_responder_action(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_sos_responder_action(bigint, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_sos_cancel_after_call(p_incident_id bigint, p_called_responder_directly boolean, p_reason text DEFAULT ''::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_uid bigint := public.fn_my_user_id();
  v_sos RECORD;
BEGIN
  IF v_uid IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ'; END IF;
  SELECT * INTO v_sos FROM public.sos_incidents WHERE id = p_incident_id FOR UPDATE;
  IF NOT FOUND OR v_sos.reporter_user_id <> v_uid THEN RAISE EXCEPTION 'ไม่พบเคส SOS ของคุณ'; END IF;
  IF v_sos.status IN ('resolved', 'cancelled', 'false_alarm') THEN RAISE EXCEPTION 'เคสนี้ปิดไปแล้ว'; END IF;
  IF v_sos.status IN ('accepted', 'arrived') AND COALESCE(p_called_responder_directly, FALSE) IS DISTINCT FROM TRUE THEN RAISE EXCEPTION 'มีอาสาสมัครกำลังเข้าช่วยเหลือ กรุณากดโทรตรงติดต่อผู้รับเคสก่อนยืนยันยกเลิก'; END IF;
  UPDATE public.sos_incidents SET status = 'cancelled', cancelled_via_direct_call = COALESCE(p_called_responder_directly, FALSE), cancel_reason = COALESCE(p_reason, ''), resolved_at = NOW() WHERE id = v_sos.id;
  IF v_sos.responder_user_id IS NOT NULL AND v_sos.responder_user_id <> v_uid THEN
    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (v_sos.responder_user_id, 'system'::public.notif_type, 'ℹ️ ผู้แจ้งขอยกเลิกเคส SOS (' || v_sos.incident_code || ')',
      COALESCE(NULLIF(btrim(p_reason), ''), 'ผู้แจ้งยืนยันยกเลิกเหตุฉุกเฉินหลังติดต่อประสานงานแล้ว'),
      jsonb_build_object('event', 'sos_cancelled', 'incident_id', v_sos.id, 'incident_code', v_sos.incident_code, 'target_app_variant', 'customer'));
  END IF;
  RETURN jsonb_build_object('status', 'cancelled');
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_sos_cancel_after_call(bigint, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_sos_cancel_after_call(bigint, boolean, text) TO authenticated;

-- 8. Cross-Device Approaching, Admin Radio Dispatch & Server-Side SLA Reassignment Cron
CREATE OR REPLACE FUNCTION public.fn_rider_notify_approaching(p_order_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_o public.orders%ROWTYPE;
  v_already boolean := false;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501'; END IF;
  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้ในความดูแลของคุณ'; END IF;
  IF v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'rider_assigned'::public.order_status) THEN RETURN jsonb_build_object('ok', false, 'reason', 'ORDER_NOT_ACTIVE'); END IF;
  v_already := (v_o.approaching_at IS NOT NULL);
  UPDATE public.orders SET approaching_at = COALESCE(approaching_at, now()) WHERE id = p_order_id;
  IF NOT v_already AND v_o.customer_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (v_o.customer_id, 'order'::public.notif_type, '🛵 ไรเดอร์ใกล้ถึงจุดส่งแล้ว (อีก ~2 นาที)',
      'ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text) || ' ไรเดอร์กำลังจะถึงหน้าบ้าน กรุณาเตรียมรับอาหารและเปิดแผนที่ติดตามสด', p_order_id,
      jsonb_build_object('event', 'rider_approaching', 'order_id', p_order_id, 'order_no', v_o.order_no, 'target_app_variant', 'customer'));
  END IF;
  RETURN jsonb_build_object('ok', true, 'already_notified', v_already);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_notify_approaching(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_notify_approaching(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_send_rider_dispatch(p_rider_id bigint, p_message text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_msg text := btrim(COALESCE(p_message, ''));
  v_admin_name text;
  v_notif_id bigint;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN RAISE EXCEPTION 'forbidden: login required' USING ERRCODE = '42501'; END IF;
  IF NOT (public.fn_is_admin() OR public.fn_has_admin_permission('orders.manage') OR public.fn_has_admin_permission('complaints.manage')) THEN RAISE EXCEPTION 'ไม่มีสิทธิ์ส่งข้อความวิทยุสื่อสารถึงไรเดอร์' USING ERRCODE = '42501'; END IF;
  IF p_rider_id IS NULL OR length(v_msg) < 2 OR length(v_msg) > 500 THEN RAISE EXCEPTION 'กรุณาระบุไรเดอร์และข้อความ 2–500 ตัวอักษร' USING ERRCODE = '22023'; END IF;
  SELECT COALESCE(NULLIF(btrim(full_name), ''), 'ศูนย์ควบคุม Dumri Admin') INTO v_admin_name FROM public.users WHERE id = v_me;
  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (p_rider_id, 'system'::public.notif_type, '📢 ข้อความจากศูนย์ควบคุม DUMRI', v_msg,
    jsonb_build_object('event', 'admin_dispatch', 'sender', v_admin_name, 'target_app_variant', 'rider'))
  RETURNING id INTO v_notif_id;
  PERFORM public.fn_log('ADMIN_RIDER_DISPATCH', 'rider', p_rider_id, left(v_msg, 200));
  RETURN jsonb_build_object('ok', true, 'notification_id', v_notif_id, 'sender', v_admin_name);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_send_rider_dispatch(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_send_rider_dispatch(bigint, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_auto_reassign_stale_rider_orders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_rec RECORD;
  v_next_status public.order_status;
  v_order_no text;
  v_count integer := 0;
BEGIN
  IF NOT pg_try_advisory_xact_lock(73610001) THEN RETURN 0; END IF;
  FOR v_rec IN
    SELECT o.id, o.order_no, o.service_type, o.rider_id, o.customer_id, o.merchant_id, o.ready_at, o.accepted_at, o.placed_at
    FROM public.orders o
    WHERE o.status = 'rider_assigned'::public.order_status AND o.rider_id IS NOT NULL AND o.picked_up_at IS NULL AND COALESCE(o.is_scheduled, false) = false
      AND ((o.ready_at IS NOT NULL AND now() >= o.ready_at + interval '15 minutes') OR (o.ready_at IS NULL AND now() >= COALESCE(o.accepted_at, o.placed_at) + interval '25 minutes'))
    ORDER BY o.placed_at ASC LIMIT 30 FOR UPDATE OF o SKIP LOCKED
  LOOP
    v_order_no := COALESCE(v_rec.order_no, '#' || v_rec.id::text);
    IF COALESCE(v_rec.service_type, 'food') IN ('ride', 'parcel', 'express', 'mart') THEN v_next_status := 'placed'::public.order_status;
    ELSIF v_rec.ready_at IS NOT NULL THEN v_next_status := 'ready_for_pickup'::public.order_status;
    ELSE v_next_status := 'preparing'::public.order_status; END IF;

    UPDATE public.orders SET rider_id = NULL, status = v_next_status WHERE id = v_rec.id AND status = 'rider_assigned'::public.order_status;
    IF NOT FOUND THEN CONTINUE; END IF;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (v_rec.rider_id, 'system'::public.notif_type, '⏰ ระบบตัดงานส่งต่อไรเดอร์ท่านอื่น (' || v_order_no || ')', 'ไม่ได้ยืนยันรับสินค้าภายในเวลาที่กำหนด ระบบคืนงานเข้าคิวกลางอัตโนมัติเพื่อรักษาเวลาจัดส่ง', v_rec.id, jsonb_build_object('event', 'rider_sla_reassigned', 'order_id', v_rec.id, 'order_no', v_rec.order_no, 'target_app_variant', 'rider'));
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (v_rec.customer_id, 'system'::public.notif_type, '🔄 กำลังจัดหาไรเดอร์ที่ใกล้กว่าให้คุณ', 'ออเดอร์ ' || v_order_no || ' ระบบส่งต่อให้ไรเดอร์ท่านใหม่เข้ารับอาหารแทนเพื่อความรวดเร็วครับ', v_rec.id, jsonb_build_object('event', 'rider_cancelled_requeued', 'order_id', v_rec.id, 'order_no', v_rec.order_no, 'target_app_variant', 'customer'));
    IF v_rec.merchant_id IS NOT NULL THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (v_rec.merchant_id, 'system'::public.notif_type, '🔄 ระบบเปลี่ยนไรเดอร์เข้ารับออเดอร์ ' || v_order_no, 'ไรเดอร์เดิมล่าช้าเกินกำหนด ระบบกำลังจัดหาไรเดอร์ท่านใหม่เข้ารับอาหารแทน', v_rec.id, jsonb_build_object('event', 'rider_cancelled_requeued', 'order_id', v_rec.id, 'order_no', v_rec.order_no, 'target_app_variant', 'merchant'));
    END IF;
    v_count := v_count + 1;
  END LOOP;
  RETURN v_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_auto_reassign_stale_rider_orders() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id FROM cron.job WHERE jobname = 'dumri-rider-sla-reassign-2m' LIMIT 1;
  IF v_job_id IS NOT NULL THEN PERFORM cron.unschedule(v_job_id); END IF;
  PERFORM cron.schedule('dumri-rider-sla-reassign-2m', '*/2 * * * *', 'SELECT public.fn_auto_reassign_stale_rider_orders();');
END $$;

-- 9. Expose is_approaching/approaching_at in fn_order_detail + admin notify on auto-timeout refund + Realtime tables
CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name', COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address),
      'shop_phone', COALESCE(NULLIF(btrim(m.phone), ''), mu.phone),
      'shop_slug', m.shop_slug,
      'merchant_avatar_url', COALESCE(NULLIF(btrim(mu.avatar_url), ''), NULLIF(btrim(m.cover_url), '')),
      'rider_name', ru.full_name, 'rider_phone', ru.phone, 'rider_plate', rp.vehicle_plate, 'rider_model', rp.vehicle_model,
      'rider_avatar_url', ru.avatar_url, 'rider_rating_avg', COALESCE(rp.rating_avg, 0), 'rider_rating_count', COALESCE(rp.rating_count, 0),
      'customer_name', COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri'), 'customer_phone', COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone), 'customer_avatar_url', cu.avatar_url,
      'is_approaching', (o.approaching_at IS NOT NULL), 'approaching_at', o.approaching_at,
      'has_review', EXISTS (SELECT 1 FROM public.reviews WHERE order_id = o.id),
      'has_pending_payment', EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = o.id AND p.status = 'pending'),
      'latest_payment_status', (SELECT p.status FROM public.payments p WHERE p.order_id = o.id ORDER BY p.id DESC LIMIT 1),
      'refund_status', (SELECT rr.status FROM public.refund_requests rr WHERE rr.order_id = o.id ORDER BY rr.id DESC LIMIT 1),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'item_name', oi.item_name, 'quantity', oi.quantity, 'line_total', oi.line_total, 'note', oi.note,
          'options', COALESCE((SELECT jsonb_agg(oo.option_name) FROM public.order_item_options oo WHERE oo.order_item_id = oi.id), '[]'::jsonb)
        ))
        FROM public.order_items oi WHERE oi.order_id = o.id
      ), '[]'::jsonb)
    )
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  LEFT JOIN public.rider_profiles rp ON rp.user_id = o.rider_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  WHERE o.id = p_order_id
    AND (o.customer_id = public.fn_my_user_id() OR o.merchant_id = public.fn_my_user_id() OR o.rider_id = public.fn_my_user_id() OR public.fn_my_role() = 'admin');
$function$;

REVOKE ALL ON FUNCTION public.fn_order_detail(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_order_detail(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_auto_cancel_unaccepted_orders()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_rec RECORD; v_paid_payment_id bigint; v_paid_amount numeric(12,2);
  v_restore_payload jsonb; v_cancelled integer := 0; v_order_no text; v_refund_queued boolean;
BEGIN
  IF NOT pg_try_advisory_xact_lock(73510001) THEN RETURN 0; END IF;
  FOR v_rec IN
    SELECT o.id, o.order_no, o.customer_id, o.merchant_id, o.payment_method, o.payment_status, o.total_amount
    FROM public.orders o
    WHERE o.status = 'placed'::public.order_status AND o.merchant_id IS NOT NULL
      AND (o.payment_method = 'cash'::public.payment_method OR o.payment_status = 'paid'::public.payment_status)
      AND (COALESCE(o.is_scheduled, false) = false OR o.merchant_scheduled_notified_at IS NOT NULL)
      AND now() >= COALESCE(o.merchant_scheduled_notified_at, o.merchant_alert_at, (SELECT MAX(p.paid_at) FROM public.payments p WHERE p.order_id = o.id AND p.status = 'paid'), o.placed_at) + interval '10 minutes'
    ORDER BY o.placed_at ASC LIMIT 50 FOR UPDATE OF o SKIP LOCKED
  LOOP
    v_order_no := COALESCE(v_rec.order_no, '#' || v_rec.id::text); v_refund_queued := false;
    UPDATE public.orders SET status = 'cancelled'::public.order_status, cancel_reason = 'ร้านค้าไม่ได้กดรับออเดอร์ภายใน 10 นาที (ระบบยกเลิกอัตโนมัติ)', cancelled_at = now() WHERE id = v_rec.id AND status = 'placed'::public.order_status;
    IF NOT FOUND THEN CONTINUE; END IF;
    SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb) INTO v_restore_payload FROM public.order_items oi WHERE oi.order_id = v_rec.id AND oi.item_id IS NOT NULL;
    IF jsonb_array_length(v_restore_payload) > 0 THEN PERFORM public.fn_restore_menu_item_stock(v_restore_payload); END IF;
    IF v_rec.payment_method <> 'cash'::public.payment_method AND v_rec.payment_status = 'paid'::public.payment_status THEN
      SELECT p.id, p.amount INTO v_paid_payment_id, v_paid_amount FROM public.payments p WHERE p.order_id = v_rec.id AND p.status = 'paid' ORDER BY p.paid_at DESC NULLS LAST, p.id DESC LIMIT 1;
      IF v_paid_payment_id IS NOT NULL AND NOT EXISTS (SELECT 1 FROM public.refund_requests rr WHERE rr.order_id = v_rec.id) THEN
        INSERT INTO public.refund_requests (order_id, payment_id, customer_id, amount, reason) VALUES (v_rec.id, v_paid_payment_id, v_rec.customer_id, COALESCE(v_paid_amount, v_rec.total_amount), 'ร้านค้าไม่ได้กดรับออเดอร์ภายใน 10 นาที (ระบบสร้างคำขอคืนเงินอัตโนมัติ)');
        v_refund_queued := true;
        PERFORM public.fn_notify_active_admins('refunds.resolve', 'payment'::public.notif_type, '💸 คิวคืนเงินอัตโนมัติ ฿' || to_char(COALESCE(v_paid_amount, v_rec.total_amount), 'FM999,999,990.00'),
          'ออเดอร์ ' || v_order_no || ' ร้านไม่กดรับเกิน 10 นาที — กรุณาโอนคืนลูกค้าและบันทึกเลขอ้างอิง', v_rec.id,
          jsonb_build_object('event', 'admin_refund_requested', 'order_id', v_rec.id, 'order_no', v_rec.order_no, 'amount', COALESCE(v_paid_amount, v_rec.total_amount), 'action_url', '/(admin)/ledger?tab=refunds'));
      END IF;
    END IF;
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (v_rec.customer_id, 'order'::public.notif_type, '⏰ ออเดอร์ถูกยกเลิกอัตโนมัติ (ร้านไม่กดรับใน 10 นาที)', 'ออเดอร์ ' || v_order_no || CASE WHEN v_refund_queued THEN ' ถูกยกเลิกอัตโนมัติ และระบบส่งคำขอคืนเงินให้แอดมินเรียบร้อยแล้ว' ELSE ' ถูกยกเลิกอัตโนมัติเนื่องจากร้านไม่กดรับภายใน 10 นาที' END, v_rec.id, jsonb_build_object('event', 'order_timeout_cancelled', 'order_id', v_rec.id, 'order_no', v_rec.order_no, 'refund_queued', v_refund_queued, 'target_app_variant', 'customer'));
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (v_rec.merchant_id, 'system'::public.notif_type, '⏰ ออเดอร์หมดเวลารอรับ (10 นาที)', 'ออเดอร์ ' || v_order_no || ' ถูกยกเลิกอัตโนมัติเนื่องจากไม่มีการกดรับภายใน 10 นาที และคืนสต็อกแล้ว', v_rec.id, jsonb_build_object('event', 'order_timeout_cancelled', 'order_id', v_rec.id, 'order_no', v_rec.order_no, 'target_app_variant', 'merchant'));
    v_cancelled := v_cancelled + 1;
  END LOOP;
  RETURN v_cancelled;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_auto_cancel_unaccepted_orders() FROM PUBLIC, anon, authenticated;

DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.rider_credit_topup_requests; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.refund_requests; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
DO $$ BEGIN ALTER PUBLICATION supabase_realtime ADD TABLE public.complaints; EXCEPTION WHEN duplicate_object THEN NULL; END $$;
