-- ============================================================================
-- DUMRI v7.38 — High & UI/Dropdown Audit Fixes (Items #7, #8, #9, #10)
-- 1. Sub-Admin RBAC Helper (`fn_is_non_investor_admin`) & RLS Least-Privilege
-- 2. Admin Audit Log RPCs (`fn_admin_append_audit_log`, `fn_admin_list_audit_logs`)
-- 3. `fn_get_app_usage_report` Union with Real Orders/Laundry + Area Scope + Effective Open Shops
-- 4. Scoped `fn_notify_active_admins` (Exclude Investors from SOS) & Atomic `fn_admin_resolve_complaint_with_claim`
-- 5. DB-Persisted Merchant Review Replies (`fn_merchant_reply_review`, `fn_get_merchant_reviews_v2`, `fn_order_detail.review_rating`)
-- 6. DB-Persisted Merchant `auto_accept_orders`, `owner_pin_hash`, and `option_group_templates`
-- ============================================================================

-- ----------------------------------------------------------------------------
-- 1. SUB-ADMIN RBAC HELPER & LEAST-PRIVILEGE RLS TIGHTENING (ITEM #9)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_is_non_investor_admin()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.admin_profiles ap ON ap.user_id = u.id
    WHERE u.auth_uid = auth.uid()
      AND u.role = 'admin'::public.user_role
      AND u.status = 'active'::public.user_status
      AND ap.is_active = true
      AND (
        ap.admin_level = 'owner'
        OR COALESCE(ap.sub_role, '') IN ('super_admin', 'area_supervisor', 'verifier', 'support')
      )
      AND COALESCE(ap.sub_role, '') <> 'investor'
  );
$function$;

REVOKE ALL ON FUNCTION public.fn_is_non_investor_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_is_non_investor_admin() TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_has_admin_permission(p_permission text)
RETURNS boolean
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_sub_role text;
  v_admin_level text;
  v_permissions jsonb;
BEGIN
  IF auth.uid() IS NULL OR p_permission IS NULL OR length(btrim(p_permission)) = 0 THEN
    RETURN false;
  END IF;

  SELECT COALESCE(ap.sub_role, ''), COALESCE(ap.admin_level, ''), COALESCE(ap.permissions, '{}'::jsonb)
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
    IF p_permission NOT IN ('admins.manage_area', 'users.verify', 'payments.verify', 'complaints.manage', 'usage.read', 'orders.view') THEN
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

REVOKE ALL ON FUNCTION public.fn_has_admin_permission(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_has_admin_permission(text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_can_manage_phone_bans()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('complaints.manage');
$function$;

REVOKE ALL ON FUNCTION public.fn_can_manage_phone_bans() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_can_manage_phone_bans() TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_list_partner_change_requests(
  p_partner_role text DEFAULT NULL,
  p_status text DEFAULT 'pending',
  p_limit integer DEFAULT 100
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_role text := NULLIF(lower(btrim(COALESCE(p_partner_role, ''))), '');
  v_status text := NULLIF(lower(btrim(COALESCE(p_status, ''))), '');
  v_limit integer := GREATEST(1, LEAST(250, COALESCE(p_limit, 100)));
BEGIN
  IF NOT (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('users.verify')) THEN
    RAISE EXCEPTION 'เฉพาะแอดมินที่ได้รับสิทธิ์ตรวจสอบเท่านั้น' USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(row_to_json(r)::jsonb ORDER BY r.created_at DESC)
    FROM (
      SELECT *
      FROM public.partner_profile_change_requests
      WHERE (v_role IS NULL OR v_role = 'all' OR partner_role = v_role)
        AND (v_status IS NULL OR v_status = 'all' OR status = v_status)
      ORDER BY created_at DESC
      LIMIT v_limit
    ) r
  ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_list_partner_change_requests(text, text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_partner_change_requests(text, text, integer) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_resolve_partner_change_request(
  p_request_id bigint,
  p_approve boolean,
  p_reject_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('users.verify');
  v_admin_name text := 'Admin';
  v_req public.partner_profile_change_requests%ROWTYPE;
  v_rd jsonb;
  v_reason text := btrim(COALESCE(p_reject_reason, ''));
  v_new_phone text;
  v_new_name text;
  v_support_path text;
BEGIN
  IF NOT public.fn_is_non_investor_admin() THEN
    RAISE EXCEPTION 'เฉพาะแอดมินเท่านั้นที่สามารถอนุมัติการแก้ไขข้อมูลสำคัญได้' USING ERRCODE = '42501';
  END IF;
  IF p_request_id IS NULL OR p_approve IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลการพิจารณาคำขอไม่ครบถ้วน' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(NULLIF(btrim(full_name), ''), 'Admin #' || v_me::text)
    INTO v_admin_name
  FROM public.users WHERE id = v_me;

  SELECT * INTO v_req
  FROM public.partner_profile_change_requests
  WHERE id = p_request_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบคำขอแก้ไขข้อมูลนี้' USING ERRCODE = 'P0002';
  END IF;
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'คำขอนี้ได้รับการพิจารณาไปแล้ว' USING ERRCODE = '22023';
  END IF;

  v_rd := COALESCE(v_req.requested_data, '{}'::jsonb);

  IF NOT p_approve THEN
    IF length(v_reason) < 3 THEN
      RAISE EXCEPTION 'กรุณาระบุเหตุผลที่ไม่อนุมัติอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023';
    END IF;

    UPDATE public.partner_profile_change_requests
    SET status = 'rejected',
        rejection_reason = v_reason,
        reviewed_by = v_me,
        reviewed_by_name = v_admin_name,
        reviewed_at = now(),
        updated_at = now()
    WHERE id = p_request_id;

    INSERT INTO public.notifications (user_id, type, title, body, data)
    VALUES (
      v_req.partner_user_id,
      'approval'::public.notif_type,
      '❌ คำขอแก้ไขข้อมูลสำคัญไม่ผ่านการอนุมัติ',
      'รหัสคำขอ ' || v_req.request_code || ' ไม่อนุมัติเนื่องจาก: ' || v_reason,
      jsonb_build_object(
        'event', 'partner_profile_edit_rejected',
        'request_id', p_request_id,
        'request_code', v_req.request_code,
        'reason', v_reason,
        'target_app_variant', v_req.partner_role
      )
    );

    PERFORM public.fn_log('REJECT_PARTNER_EDIT', v_req.partner_role, v_req.partner_user_id, v_req.request_code || ': ' || left(v_reason, 200));
    RETURN jsonb_build_object('ok', true, 'id', p_request_id, 'status', 'rejected');
  END IF;

  IF v_req.partner_role = 'merchant' THEN
    v_new_name := NULLIF(btrim(COALESCE(v_rd->>'owner_name', '')), '');
    v_new_phone := NULLIF(public.fn_normalize_thai_phone(COALESCE(v_rd->>'phone', '')), '');

    UPDATE public.merchant_profiles mp
    SET phone = COALESCE(v_new_phone, mp.phone),
        bank_name = COALESCE(NULLIF(btrim(v_rd->>'bank_name'), ''), mp.bank_name),
        bank_account = COALESCE(NULLIF(btrim(v_rd->>'bank_account'), ''), mp.bank_account),
        bank_account_name = COALESCE(NULLIF(btrim(v_rd->>'bank_account_name'), ''), mp.bank_account_name),
        address_text = COALESCE(NULLIF(btrim(v_rd->>'address_text'), ''), mp.address_text),
        lat = CASE
          WHEN (v_rd ? 'lat') AND NULLIF(btrim(v_rd->>'lat'), '') IS NOT NULL AND (v_rd->>'lat')::numeric <> 0
          THEN (v_rd->>'lat')::numeric
          ELSE mp.lat
        END,
        lng = CASE
          WHEN (v_rd ? 'lng') AND NULLIF(btrim(v_rd->>'lng'), '') IS NOT NULL AND (v_rd->>'lng')::numeric <> 0
          THEN (v_rd->>'lng')::numeric
          ELSE mp.lng
        END
    WHERE mp.user_id = v_req.partner_user_id;
  ELSE
    v_new_name := NULLIF(btrim(COALESCE(v_rd->>'full_name', '')), '');
    v_new_phone := NULLIF(public.fn_normalize_thai_phone(COALESCE(v_rd->>'phone', '')), '');

    UPDATE public.rider_profiles rp
    SET license_no = COALESCE(NULLIF(btrim(v_rd->>'license_no'), ''), rp.license_no),
        vehicle_plate = COALESCE(NULLIF(btrim(v_rd->>'vehicle_plate'), ''), rp.vehicle_plate),
        vehicle_type = COALESCE(NULLIF(btrim(v_rd->>'vehicle_type'), ''), rp.vehicle_type),
        vehicle_model = COALESCE(NULLIF(btrim(v_rd->>'vehicle_model'), ''), rp.vehicle_model),
        bank_name = COALESCE(NULLIF(btrim(v_rd->>'bank_name'), ''), rp.bank_name),
        bank_account = COALESCE(NULLIF(btrim(v_rd->>'bank_account'), ''), rp.bank_account),
        bank_account_name = COALESCE(NULLIF(btrim(v_rd->>'bank_account_name'), ''), rp.bank_account_name),
        vehicle_photo_url = COALESCE(NULLIF(btrim(v_rd->>'vehicle_photo_url'), ''), rp.vehicle_photo_url)
    WHERE rp.user_id = v_req.partner_user_id;
  END IF;

  UPDATE public.users u
  SET full_name = COALESCE(v_new_name, u.full_name),
      phone = CASE
        WHEN v_new_phone IS NOT NULL AND length(v_new_phone) >= 9
             AND NOT EXISTS (
               SELECT 1 FROM public.users u2
               WHERE u2.id <> u.id AND u2.role = u.role AND u2.phone = v_new_phone
             )
        THEN v_new_phone
        ELSE u.phone
      END,
      updated_at = now()
  WHERE u.id = v_req.partner_user_id;

  FOR v_support_path IN
    SELECT DISTINCT val
    FROM unnest(ARRAY[
      NULLIF(btrim(COALESCE(v_rd->>'supporting_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'driver_license_photo_url', '')), ''),
      NULLIF(btrim(COALESCE(v_rd->>'passbook_photo_url', '')), '')
    ]) AS val
    WHERE val IS NOT NULL AND val !~* '^https?://' AND val !~* '^file://'
  LOOP
    INSERT INTO public.storage_cleanup_queue (bucket_id, object_path, reason)
    VALUES ('kyc-documents', v_support_path, 'rule_16a_partner_edit_approved')
    ON CONFLICT DO NOTHING;
  END LOOP;

  UPDATE public.partner_profile_change_requests
  SET status = 'approved',
      reviewed_by = v_me,
      reviewed_by_name = v_admin_name,
      reviewed_at = now(),
      updated_at = now()
  WHERE id = p_request_id;

  INSERT INTO public.notifications (user_id, type, title, body, data)
  VALUES (
    v_req.partner_user_id,
    'approval'::public.notif_type,
    '✅ อนุมัติการแก้ไขข้อมูลสำคัญเรียบร้อยแล้ว',
    'รหัสคำขอ ' || v_req.request_code || ' ได้รับการอนุมัติจากแอดมินแล้ว ข้อมูลใหม่มีผลใช้งานทันที',
    jsonb_build_object(
      'event', 'partner_profile_edit_approved',
      'request_id', p_request_id,
      'request_code', v_req.request_code,
      'target_app_variant', v_req.partner_role
    )
  );

  PERFORM public.fn_log('APPROVE_PARTNER_EDIT', v_req.partner_role, v_req.partner_user_id, v_req.request_code);
  RETURN jsonb_build_object('ok', true, 'id', p_request_id, 'status', 'approved');
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_resolve_partner_change_request(bigint, boolean, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_resolve_partner_change_request(bigint, boolean, text) TO authenticated;

-- Tighten RLS policies in-place via ALTER POLICY
ALTER POLICY "Partners read own profile change requests"
  ON public.partner_profile_change_requests
  TO authenticated
  USING (
    partner_user_id = public.fn_my_user_id()
    OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('users.verify'))
  );

ALTER POLICY "Customers and admins read payment slips"
  ON storage.objects
  TO authenticated
  USING (
    bucket_id = 'payment-slips'
    AND (
      public.fn_is_admin()
      OR (
        public.fn_is_non_investor_admin()
        AND (
          public.fn_has_admin_permission('payments.verify')
          OR public.fn_has_admin_permission('finance.read')
          OR public.fn_has_admin_permission('refunds.resolve')
        )
      )
      OR (
        array_length(storage.foldername(name), 1) >= 2
        AND (storage.foldername(name))[1] = public.fn_my_user_id()::text
      )
      OR (
        array_length(storage.foldername(name), 1) >= 2
        AND (storage.foldername(name))[1] = 'admin-payouts'
        AND EXISTS (
          SELECT 1
          FROM public.withdrawal_requests wr
          WHERE wr.id::text = (storage.foldername(objects.name))[2]
            AND wr.requester_id = public.fn_my_user_id()
        )
      )
    )
  );

ALTER POLICY "Customers and admins update payment slips"
  ON storage.objects
  TO authenticated
  USING (
    bucket_id = 'payment-slips'
    AND (
      public.fn_is_admin()
      OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('payments.verify'))
      OR (
        array_length(storage.foldername(name), 1) = 2
        AND (storage.foldername(name))[1] = public.fn_my_user_id()::text
      )
    )
  )
  WITH CHECK (
    bucket_id = 'payment-slips'
    AND (
      public.fn_is_admin()
      OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('payments.verify'))
      OR (
        array_length(storage.foldername(name), 1) = 2
        AND (storage.foldername(name))[1] = public.fn_my_user_id()::text
      )
    )
  );

ALTER POLICY "staff_admin_read_payments"
  ON public.payments
  TO authenticated
  USING (
    public.fn_is_admin()
    OR (
      public.fn_is_non_investor_admin()
      AND (
        public.fn_has_admin_permission('payments.verify')
        OR public.fn_has_admin_permission('finance.read')
        OR public.fn_has_admin_permission('refunds.resolve')
      )
    )
  );

ALTER POLICY "Merchants manage own laundry tiers"
  ON public.laundry_machine_tiers
  TO authenticated
  USING ((merchant_id = public.fn_my_user_id()) OR public.fn_is_admin())
  WITH CHECK ((merchant_id = public.fn_my_user_id()) OR public.fn_is_admin());

ALTER POLICY "Owners or admins update laundromat spots"
  ON public.laundromat_spots
  TO authenticated
  USING (
    (owner_merchant_id = public.fn_my_user_id())
    OR public.fn_is_admin()
    OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('users.verify'))
  )
  WITH CHECK (
    (owner_merchant_id = public.fn_my_user_id())
    OR public.fn_is_admin()
    OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('users.verify'))
  );

ALTER POLICY "Restrict laundromat spot owner forgery"
  ON public.laundromat_spots
  TO authenticated
  WITH CHECK (
    public.fn_is_admin()
    OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('users.verify'))
    OR (
      public.fn_my_role() = 'merchant'::public.user_role
      AND (owner_merchant_id IS NULL OR owner_merchant_id = public.fn_my_user_id())
    )
  );

ALTER POLICY "Authorized users read sos_incidents"
  ON public.sos_incidents
  TO authenticated
  USING (
    reporter_user_id = public.fn_my_user_id()
    OR responder_user_id = public.fn_my_user_id()
    OR public.fn_is_admin()
    OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('complaints.manage'))
    OR (
      status = ANY (ARRAY['open'::text, 'accepted'::text, 'arrived'::text])
      AND incident_kind = 'accident'
      AND EXISTS (
        SELECT 1
        FROM public.community_providers cp
        WHERE cp.user_id = public.fn_my_user_id()
          AND cp.verification_status = 'approved'
          AND cp.provider_kind = ANY (ARRAY['rescue_volunteer'::text, 'both'::text])
      )
    )
  );

ALTER POLICY "Authorized users read sos_location_tracks"
  ON public.sos_location_tracks
  TO authenticated
  USING (
    user_id = public.fn_my_user_id()
    OR public.fn_is_admin()
    OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('complaints.manage'))
    OR EXISTS (
      SELECT 1
      FROM public.sos_incidents s
      WHERE s.id = sos_location_tracks.incident_id
        AND (s.reporter_user_id = public.fn_my_user_id() OR s.responder_user_id = public.fn_my_user_id())
    )
  );

ALTER POLICY "Participants and admins read community-sos-media"
  ON storage.objects
  TO authenticated
  USING (
    bucket_id = 'community-sos-media'
    AND (
      (storage.foldername(name))[1] = public.fn_my_user_id()::text
      OR public.fn_is_admin()
      OR (public.fn_is_non_investor_admin() AND public.fn_has_admin_permission('complaints.manage'))
      OR EXISTS (
        SELECT 1
        FROM public.community_job_agreements a
        WHERE (a.customer_id = public.fn_my_user_id() OR a.provider_user_id = public.fn_my_user_id())
          AND (
            a.before_photo_path = objects.name
            OR a.after_photo_path = objects.name
            OR objects.name LIKE (a.customer_id::text || '/agreement_' || a.id::text || '_%')
            OR objects.name LIKE (a.provider_user_id::text || '/agreement_' || a.id::text || '_%')
          )
      )
      OR EXISTS (
        SELECT 1
        FROM public.sos_incidents s
        WHERE s.photo_path = objects.name
          AND (
            s.reporter_user_id = public.fn_my_user_id()
            OR s.responder_user_id = public.fn_my_user_id()
            OR (
              s.status = ANY (ARRAY['open'::text, 'accepted'::text, 'arrived'::text])
              AND EXISTS (
                SELECT 1
                FROM public.community_providers cp
                WHERE cp.user_id = public.fn_my_user_id()
                  AND cp.verification_status = 'approved'
                  AND cp.provider_kind = ANY (ARRAY['rescue_volunteer'::text, 'both'::text])
              )
            )
          )
      )
    )
  );

-- ----------------------------------------------------------------------------
-- 2. ADMIN AUDIT LOG RPCS (ITEM #7)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_admin_append_audit_log(
  p_action text,
  p_target_type text DEFAULT NULL,
  p_target_id bigint DEFAULT NULL,
  p_details text DEFAULT NULL
)
RETURNS bigint
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_log_id bigint;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR NOT public.fn_is_non_investor_admin() THEN
    RETURN NULL;
  END IF;

  INSERT INTO public.admin_audit_logs (admin_id, action, target_type, target_id, details)
  VALUES (
    v_me,
    left(COALESCE(NULLIF(btrim(p_action), ''), 'ADMIN_ACTION'), 200),
    left(COALESCE(NULLIF(btrim(p_target_type), ''), 'system'), 100),
    p_target_id,
    left(COALESCE(p_details, ''), 2000)
  )
  RETURNING id INTO v_log_id;

  RETURN v_log_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_append_audit_log(text, text, bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_append_audit_log(text, text, bigint, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_list_audit_logs(p_limit integer DEFAULT 200)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_limit integer := GREATEST(1, LEAST(500, COALESCE(p_limit, 200)));
BEGIN
  IF NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'เฉพาะ Super Admin เท่านั้นที่ดูบันทึกตรวจสอบระบบทั้งหมดได้' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'admin_logs', COALESCE((
      SELECT jsonb_agg(row_to_json(a)::jsonb ORDER BY a.created_at DESC)
      FROM (
        SELECT al.id, al.admin_id, u.full_name AS admin_name, al.action, al.target_type, al.target_id, al.details, al.created_at
        FROM public.admin_audit_logs al
        LEFT JOIN public.users u ON u.id = al.admin_id
        ORDER BY al.created_at DESC
        LIMIT v_limit
      ) a
    ), '[]'::jsonb),
    'system_logs', COALESCE((
      SELECT jsonb_agg(row_to_json(s)::jsonb ORDER BY s.created_at DESC)
      FROM (
        SELECT sl.id, sl.admin_id, u.full_name AS admin_name, sl.action, sl.target_type, sl.target_id, sl.ip_address, sl.created_at
        FROM public.audit_logs sl
        LEFT JOIN public.users u ON u.id = sl.admin_id
        ORDER BY sl.created_at DESC
        LIMIT v_limit
      ) s
    ), '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_list_audit_logs(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_audit_logs(integer) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. APP USAGE REPORT UNION WITH REAL ORDERS/LAUNDRY + AREA SCOPE + EFFECTIVE OPEN SHOPS (ITEM #7)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_get_app_usage_report(
  p_period text DEFAULT 'monthly'::text,
  p_year integer DEFAULT NULL::integer,
  p_month integer DEFAULT NULL::integer
)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me             bigint := public.fn_my_user_id();
  v_mode           text := lower(btrim(COALESCE(p_period, 'monthly')));
  v_today          date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
  v_year           integer := COALESCE(p_year, EXTRACT(YEAR FROM (now() AT TIME ZONE 'Asia/Bangkok'))::integer);
  v_month          integer := GREATEST(1, LEAST(12, COALESCE(p_month, EXTRACT(MONTH FROM (now() AT TIME ZONE 'Asia/Bangkok'))::integer)));
  v_start_date     date;
  v_end_date       date;
  v_scope_json     jsonb := NULL;
  v_scope_mode     text := 'all';
  v_zone_ids       integer[] := '{}'::integer[];
  v_prov_names     text[] := '{}'::text[];
  v_dist_names     text[] := '{}'::text[];
  v_use_scope      boolean := false;
  v_result         jsonb;
BEGIN
  PERFORM public.fn_assert_admin_permission('usage.read');

  -- Load caller area_scope if non-super_admin
  SELECT to_jsonb(ap)->'area_scope'
    INTO v_scope_json
  FROM public.admin_profiles ap
  WHERE ap.user_id = v_me
    AND ap.is_active = true
    AND ap.admin_level <> 'owner'
    AND COALESCE(ap.sub_role, '') <> 'super_admin'
  LIMIT 1;

  IF v_scope_json IS NOT NULL AND jsonb_typeof(v_scope_json) = 'object' THEN
    v_scope_mode := COALESCE(v_scope_json->>'mode', 'all');
    IF v_scope_mode <> 'all' THEN
      SELECT COALESCE(array_agg((x)::integer), '{}'::integer[])
        INTO v_zone_ids
      FROM jsonb_array_elements_text(COALESCE(v_scope_json->'zone_ids', '[]'::jsonb)) AS x
      WHERE x ~ '^[0-9]+$';

      SELECT COALESCE(array_agg(btrim(x)), '{}'::text[])
        INTO v_prov_names
      FROM jsonb_array_elements_text(COALESCE(v_scope_json->'province_names', '[]'::jsonb)) AS x
      WHERE length(btrim(x)) > 0;

      SELECT COALESCE(array_agg(btrim(x)), '{}'::text[])
        INTO v_dist_names
      FROM jsonb_array_elements_text(COALESCE(v_scope_json->'district_names', '[]'::jsonb)) AS x
      WHERE length(btrim(x)) > 0;

      IF cardinality(v_zone_ids) > 0 OR cardinality(v_prov_names) > 0 OR cardinality(v_dist_names) > 0 THEN
        v_use_scope := true;
      END IF;
    END IF;
  END IF;

  IF v_mode NOT IN ('daily', 'monthly', 'yearly') THEN v_mode := 'monthly'; END IF;

  IF v_mode = 'daily' THEN
    IF v_year = EXTRACT(YEAR FROM v_today)::integer AND v_month = EXTRACT(MONTH FROM v_today)::integer THEN
      v_end_date := v_today; v_start_date := v_today - 29;
    ELSE
      v_end_date := (make_date(v_year, v_month, 1) + interval '1 month - 1 day')::date;
      v_start_date := v_end_date - 29;
    END IF;
  ELSIF v_mode = 'yearly' THEN
    v_start_date := make_date(v_year, 1, 1); v_end_date := make_date(v_year, 12, 31);
  ELSE
    v_start_date := make_date(v_year, v_month, 1);
    v_end_date := (v_start_date + interval '1 month - 1 day')::date;
  END IF;

  WITH eligible_users AS MATERIALIZED (
    SELECT
      u.id,
      u.role,
      (u.created_at AT TIME ZONE 'Asia/Bangkok')::date AS created_date
    FROM public.users u
    LEFT JOIN public.merchant_profiles mp ON mp.user_id = u.id AND u.role = 'merchant'::public.user_role
    LEFT JOIN public.rider_profiles rp ON rp.user_id = u.id AND u.role = 'rider'::public.user_role
    WHERE u.status = 'active'::public.user_status
      AND COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
      AND (
        u.role = 'customer'::public.user_role
        OR (u.role = 'rider'::public.user_role AND COALESCE(rp.is_verified, false) = true)
        OR (u.role = 'merchant'::public.user_role AND COALESCE(mp.is_verified, false) = true)
      )
      AND (
        NOT v_use_scope
        OR (
          u.role = 'merchant'::public.user_role AND (
            (cardinality(v_zone_ids) > 0 AND mp.zone_id = ANY(v_zone_ids))
            OR EXISTS (SELECT 1 FROM unnest(v_dist_names) dn WHERE COALESCE(mp.address_text, '') ILIKE '%' || dn || '%')
            OR (cardinality(v_dist_names) = 0 AND EXISTS (SELECT 1 FROM unnest(v_prov_names) pn WHERE COALESCE(mp.address_text, '') ILIKE '%' || pn || '%'))
          )
        )
        OR (
          u.role = 'rider'::public.user_role AND (
            (cardinality(v_zone_ids) > 0 AND rp.zone_id = ANY(v_zone_ids))
            OR EXISTS (SELECT 1 FROM unnest(v_dist_names) dn WHERE COALESCE(rp.zone, '') ILIKE '%' || dn || '%')
            OR (cardinality(v_dist_names) = 0 AND EXISTS (SELECT 1 FROM unnest(v_prov_names) pn WHERE COALESCE(rp.zone, '') ILIKE '%' || pn || '%'))
          )
        )
        OR (
          u.role = 'customer'::public.user_role AND (
            EXISTS (
              SELECT 1 FROM public.addresses ad
              WHERE ad.user_id = u.id
                AND (
                  EXISTS (SELECT 1 FROM unnest(v_dist_names) dn WHERE COALESCE(ad.address_text, '') ILIKE '%' || dn || '%')
                  OR (cardinality(v_dist_names) = 0 AND EXISTS (SELECT 1 FROM unnest(v_prov_names) pn WHERE COALESCE(ad.address_text, '') ILIKE '%' || pn || '%'))
                )
            )
            OR EXISTS (
              SELECT 1 FROM public.orders ord
              WHERE ord.customer_id = u.id
                AND (
                  EXISTS (SELECT 1 FROM unnest(v_dist_names) dn WHERE (COALESCE(ord.drop_address, '') || ' ' || COALESCE(ord.pickup_address, '')) ILIKE '%' || dn || '%')
                  OR (cardinality(v_dist_names) = 0 AND EXISTS (SELECT 1 FROM unnest(v_prov_names) pn WHERE (COALESCE(ord.drop_address, '') || ' ' || COALESCE(ord.pickup_address, '')) ILIKE '%' || pn || '%'))
                )
            )
          )
        )
      )
  ),
  raw_activity AS (
    SELECT a.usage_date, a.app_type, a.user_id, GREATEST(COALESCE(a.open_count, 1), 1)::integer AS ping_cnt, 0::integer AS ord_cnt
    FROM public.app_usage_daily_active a
    JOIN eligible_users eu ON eu.id = a.user_id AND eu.role::text = a.app_type
    WHERE a.usage_date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (o.placed_at AT TIME ZONE 'Asia/Bangkok')::date, 'customer', o.customer_id, 0, 1
    FROM public.orders o
    JOIN eligible_users eu ON eu.id = o.customer_id AND eu.role = 'customer'::public.user_role
    WHERE o.status <> 'pending_payment'::public.order_status
      AND (o.placed_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (o.placed_at AT TIME ZONE 'Asia/Bangkok')::date, 'merchant', o.merchant_id, 0, 1
    FROM public.orders o
    JOIN eligible_users eu ON eu.id = o.merchant_id AND eu.role = 'merchant'::public.user_role
    WHERE o.merchant_id IS NOT NULL
      AND o.status <> 'pending_payment'::public.order_status
      AND (o.placed_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (COALESCE(o.delivered_at, o.picked_up_at, o.accepted_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date, 'rider', o.rider_id, 0, 1
    FROM public.orders o
    JOIN eligible_users eu ON eu.id = o.rider_id AND eu.role = 'rider'::public.user_role
    WHERE o.rider_id IS NOT NULL
      AND o.status <> 'pending_payment'::public.order_status
      AND (COALESCE(o.delivered_at, o.picked_up_at, o.accepted_at, o.placed_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date, 'customer', lo.customer_id, 0, 1
    FROM public.laundry_orders lo
    JOIN eligible_users eu ON eu.id = lo.customer_id AND eu.role = 'customer'::public.user_role
    WHERE (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date, 'merchant', lo.merchant_id, 0, 1
    FROM public.laundry_orders lo
    JOIN eligible_users eu ON eu.id = lo.merchant_id AND eu.role = 'merchant'::public.user_role
    WHERE lo.merchant_id IS NOT NULL
      AND (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date, 'rider', lo.leg1_rider_id, 0, 1
    FROM public.laundry_orders lo
    JOIN eligible_users eu ON eu.id = lo.leg1_rider_id AND eu.role = 'rider'::public.user_role
    WHERE lo.leg1_rider_id IS NOT NULL
      AND (lo.created_at AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)

    UNION ALL
    SELECT (COALESCE(lo.completed_at, lo.updated_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date, 'rider', lo.leg2_rider_id, 0, 1
    FROM public.laundry_orders lo
    JOIN eligible_users eu ON eu.id = lo.leg2_rider_id AND eu.role = 'rider'::public.user_role
    WHERE lo.leg2_rider_id IS NOT NULL
      AND (COALESCE(lo.completed_at, lo.updated_at, lo.created_at) AT TIME ZONE 'Asia/Bangkok')::date BETWEEN LEAST(v_start_date, v_today) AND GREATEST(v_end_date, v_today)
  ),
  usage_events AS MATERIALIZED (
    SELECT
      usage_date,
      app_type,
      user_id,
      GREATEST(COALESCE(SUM(ping_cnt), 0), COALESCE(SUM(ord_cnt), 0), 1)::integer AS open_count
    FROM raw_activity
    GROUP BY usage_date, app_type, user_id
  ),
  tot_reg AS (
    SELECT jsonb_build_object(
      'total', COUNT(*),
      'customer', COUNT(*) FILTER (WHERE role = 'customer'::public.user_role),
      'rider', COUNT(*) FILTER (WHERE role = 'rider'::public.user_role),
      'merchant', COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role)
    ) AS val FROM eligible_users
  ),
  per_act AS (
    SELECT jsonb_build_object(
      'total', COUNT(DISTINCT (app_type, user_id)),
      'customer', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer'),
      'rider', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider'),
      'merchant', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant')
    ) AS val FROM usage_events WHERE usage_date BETWEEN v_start_date AND v_end_date
  ),
  per_new AS (
    SELECT jsonb_build_object(
      'total', COUNT(*),
      'customer', COUNT(*) FILTER (WHERE role = 'customer'::public.user_role),
      'rider', COUNT(*) FILTER (WHERE role = 'rider'::public.user_role),
      'merchant', COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role)
    ) AS val FROM eligible_users WHERE created_date BETWEEN v_start_date AND v_end_date
  ),
  per_opens AS (
    SELECT jsonb_build_object(
      'total', COALESCE(SUM(open_count), 0),
      'customer', COALESCE(SUM(open_count) FILTER (WHERE app_type = 'customer'), 0),
      'rider', COALESCE(SUM(open_count) FILTER (WHERE app_type = 'rider'), 0),
      'merchant', COALESCE(SUM(open_count) FILTER (WHERE app_type = 'merchant'), 0)
    ) AS val FROM usage_events WHERE usage_date BETWEEN v_start_date AND v_end_date
  ),
  td_dau AS (
    SELECT jsonb_build_object(
      'total', COUNT(DISTINCT (app_type, user_id)),
      'customer', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer'),
      'rider', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider'),
      'merchant', COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant')
    ) AS val FROM usage_events WHERE usage_date = v_today
  ),
  onl_now AS (
    SELECT jsonb_build_object(
      'riders_online', (
        SELECT COUNT(*)
        FROM public.rider_profiles rp
        JOIN eligible_users eu ON eu.id = rp.user_id AND eu.role = 'rider'::public.user_role
        WHERE rp.is_online = true
      ),
      'open_merchants', (
        SELECT COUNT(*)
        FROM public.merchant_profiles mp
        JOIN eligible_users eu ON eu.id = mp.user_id AND eu.role = 'merchant'::public.user_role
        WHERE public.fn_effective_merchant_is_open(mp.user_id, mp.is_open, mp.manual_override_state, mp.manual_override_window_key) = true
      )
    ) AS val
  ),
  pend_unv AS (
    SELECT jsonb_build_object(
      'total', COUNT(*),
      'rider', COUNT(*) FILTER (WHERE u.role = 'rider'::public.user_role),
      'merchant', COUNT(*) FILTER (WHERE u.role = 'merchant'::public.user_role)
    ) AS val
    FROM public.users u
    WHERE COALESCE(u.full_name, '') NOT LIKE '[บัญชีถูกลบ%'
      AND (
        (u.role = 'rider'::public.user_role AND (
          u.status = 'pending'::public.user_status
          OR (u.status = 'active'::public.user_status AND NOT EXISTS (SELECT 1 FROM public.rider_profiles rp WHERE rp.user_id = u.id AND rp.is_verified = true))
        ))
        OR (u.role = 'merchant'::public.user_role AND (
          u.status = 'pending'::public.user_status
          OR (u.status = 'active'::public.user_status AND NOT EXISTS (SELECT 1 FROM public.merchant_profiles mp WHERE mp.user_id = u.id AND mp.is_verified = true))
        ))
      )
  ),
  yearly_series AS (
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'bucket_key', format('%s-%s', v_year, lpad(months.m::text, 2, '0')),
        'label', format('%s/%s', lpad(months.m::text, 2, '0'), v_year + 543),
        'customer_active', COALESCE(act.customer_active, 0), 'rider_active', COALESCE(act.rider_active, 0),
        'merchant_active', COALESCE(act.merchant_active, 0), 'total_active', COALESCE(act.total_active, 0),
        'customer_new', COALESCE(sgn.customer_new, 0), 'rider_new', COALESCE(sgn.rider_new, 0),
        'merchant_new', COALESCE(sgn.merchant_new, 0), 'total_new', COALESCE(sgn.total_new, 0),
        'total_opens', COALESCE(act.total_opens, 0)
      ) ORDER BY months.m ASC
    ), '[]'::jsonb) AS val
    FROM (SELECT generate_series(1, 12) AS m WHERE v_mode = 'yearly') months
    LEFT JOIN (
      SELECT EXTRACT(MONTH FROM usage_date)::integer AS m,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer') AS customer_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider') AS rider_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant') AS merchant_active,
        COUNT(DISTINCT (app_type, user_id)) AS total_active,
        COALESCE(SUM(open_count), 0) AS total_opens
      FROM usage_events WHERE usage_date BETWEEN v_start_date AND v_end_date GROUP BY 1
    ) act ON act.m = months.m
    LEFT JOIN (
      SELECT EXTRACT(MONTH FROM created_date)::integer AS m,
        COUNT(*) FILTER (WHERE role = 'customer'::public.user_role) AS customer_new,
        COUNT(*) FILTER (WHERE role = 'rider'::public.user_role) AS rider_new,
        COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role) AS merchant_new,
        COUNT(*) AS total_new
      FROM eligible_users WHERE created_date BETWEEN v_start_date AND v_end_date GROUP BY 1
    ) sgn ON sgn.m = months.m
  ),
  daily_series AS (
    SELECT COALESCE(jsonb_agg(
      jsonb_build_object(
        'bucket_key', to_char(days.d, 'YYYY-MM-DD'), 'label', to_char(days.d, 'DD/MM'),
        'customer_active', COALESCE(act.customer_active, 0), 'rider_active', COALESCE(act.rider_active, 0),
        'merchant_active', COALESCE(act.merchant_active, 0), 'total_active', COALESCE(act.total_active, 0),
        'customer_new', COALESCE(sgn.customer_new, 0), 'rider_new', COALESCE(sgn.rider_new, 0),
        'merchant_new', COALESCE(sgn.merchant_new, 0), 'total_new', COALESCE(sgn.total_new, 0),
        'total_opens', COALESCE(act.total_opens, 0)
      ) ORDER BY days.d DESC
    ), '[]'::jsonb) AS val
    FROM (SELECT generate_series(v_start_date, v_end_date, interval '1 day')::date AS d WHERE v_mode <> 'yearly') days
    LEFT JOIN (
      SELECT usage_date AS d,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'customer') AS customer_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'rider') AS rider_active,
        COUNT(DISTINCT user_id) FILTER (WHERE app_type = 'merchant') AS merchant_active,
        COUNT(DISTINCT (app_type, user_id)) AS total_active,
        COALESCE(SUM(open_count), 0) AS total_opens
      FROM usage_events WHERE usage_date BETWEEN v_start_date AND v_end_date GROUP BY 1
    ) act ON act.d = days.d
    LEFT JOIN (
      SELECT created_date AS d,
        COUNT(*) FILTER (WHERE role = 'customer'::public.user_role) AS customer_new,
        COUNT(*) FILTER (WHERE role = 'rider'::public.user_role) AS rider_new,
        COUNT(*) FILTER (WHERE role = 'merchant'::public.user_role) AS merchant_new,
        COUNT(*) AS total_new
      FROM eligible_users WHERE created_date BETWEEN v_start_date AND v_end_date GROUP BY 1
    ) sgn ON sgn.d = days.d
  )
  SELECT jsonb_build_object(
    'period', jsonb_build_object(
      'mode', v_mode, 'year', v_year, 'month', v_month,
      'start_date', to_char(v_start_date, 'YYYY-MM-DD'), 'end_date', to_char(v_end_date, 'YYYY-MM-DD')
    ),
    'summary', jsonb_build_object(
      'total_registered', tot_reg.val,
      'period_active_users', per_act.val,
      'period_new_signups', per_new.val,
      'period_total_opens', per_opens.val,
      'today_dau', td_dau.val,
      'online_now', onl_now.val,
      'pending_unverified', pend_unv.val
    ),
    'series', CASE WHEN v_mode = 'yearly' THEN yearly_series.val ELSE daily_series.val END,
    'generated_at', now()
  )
  INTO v_result
  FROM tot_reg, per_act, per_new, per_opens, td_dau, onl_now, pend_unv, yearly_series, daily_series;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_get_app_usage_report(text, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_app_usage_report(text, integer, integer) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. SCOPED SOS ADMIN NOTIFICATIONS & ATOMIC COMPLAINT + CLAIM RESOLUTION (ITEM #8)
-- ----------------------------------------------------------------------------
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
  v_is_sos boolean := (
    lower(COALESCE(p_data->>'event', '')) LIKE '%sos%'
    OR lower(COALESCE(p_data->>'action_url', '')) LIKE '%community-sos%'
  );
  v_allow_investor boolean := (NOT v_is_sos) AND (p_permission IN ('users.verify', 'complaints.manage'));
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

CREATE OR REPLACE FUNCTION public.fn_admin_resolve_complaint_with_claim(
  p_complaint_id bigint,
  p_status public.complaint_status,
  p_resolution text,
  p_refund numeric DEFAULT 0,
  p_order_id bigint DEFAULT NULL,
  p_order_no text DEFAULT NULL,
  p_claim_type text DEFAULT 'wrong_or_damaged_food',
  p_fault_party text DEFAULT 'platform',
  p_rider_id bigint DEFAULT NULL,
  p_rider_delivery_fee_comp numeric DEFAULT 0,
  p_rider_food_reimbursement numeric DEFAULT 0,
  p_merchant_id bigint DEFAULT NULL,
  p_merchant_food_payout_comp numeric DEFAULT 0,
  p_payment_collected numeric DEFAULT 0,
  p_claim_reason text DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_total_claim numeric(12,2) := ROUND(
    GREATEST(0, COALESCE(p_refund, 0)) +
    GREATEST(0, COALESCE(p_rider_delivery_fee_comp, 0)) +
    GREATEST(0, COALESCE(p_rider_food_reimbursement, 0)) +
    GREATEST(0, COALESCE(p_merchant_food_payout_comp, 0)),
    2
  );
  v_claim_res jsonb := NULL;
  v_resolve_res jsonb;
BEGIN
  IF NOT public.fn_has_admin_permission('complaints.manage') THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์จัดการเรื่องร้องเรียน' USING ERRCODE = '42501';
  END IF;

  -- 1. If resolving with > 0 compensation/refund, execute claim payout FIRST in the same transaction.
  --    If unauthorized (e.g. investor, >500 THB for sub-admin, missing order/partner), it raises & rolls back cleanly!
  IF p_status = 'resolved'::public.complaint_status AND v_total_claim > 0 THEN
    v_claim_res := public.fn_admin_record_claim_payout(
      p_order_id := p_order_id,
      p_order_no := p_order_no,
      p_complaint_id := p_complaint_id,
      p_claim_type := COALESCE(NULLIF(btrim(p_claim_type), ''), 'wrong_or_damaged_food'),
      p_fault_party := COALESCE(NULLIF(btrim(p_fault_party), ''), 'platform'),
      p_rider_id := p_rider_id,
      p_rider_delivery_fee_comp := GREATEST(0, COALESCE(p_rider_delivery_fee_comp, 0)),
      p_rider_food_reimbursement := GREATEST(0, COALESCE(p_rider_food_reimbursement, 0)),
      p_merchant_id := p_merchant_id,
      p_merchant_food_payout_comp := GREATEST(0, COALESCE(p_merchant_food_payout_comp, 0)),
      p_customer_refund_amount := GREATEST(0, COALESCE(p_refund, 0)),
      p_payment_collected := GREATEST(0, COALESCE(p_payment_collected, 0)),
      p_reason := COALESCE(NULLIF(btrim(p_claim_reason), ''), NULLIF(btrim(p_resolution), ''), 'ชดเชยตามผลการพิจารณาเรื่องร้องเรียน')
    );
  END IF;

  -- 2. Resolve complaint only AFTER claim payout succeeds
  v_resolve_res := public.fn_complaint_resolve(
    p_complaint_id := p_complaint_id,
    p_status := p_status,
    p_resolution := p_resolution,
    p_refund := GREATEST(0, COALESCE(p_refund, 0))
  );

  IF COALESCE((v_resolve_res->>'ok')::boolean, false) = false THEN
    RAISE EXCEPTION '%', COALESCE(v_resolve_res->>'error', 'ไม่สามารถปิดเคสร้องเรียนได้') USING ERRCODE = '22023';
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'complaint_id', p_complaint_id,
    'claim', v_claim_res
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_resolve_complaint_with_claim(
  bigint, public.complaint_status, text, numeric, bigint, text, text, text, bigint, numeric, numeric, bigint, numeric, numeric, text
) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_resolve_complaint_with_claim(
  bigint, public.complaint_status, text, numeric, bigint, text, text, text, bigint, numeric, numeric, bigint, numeric, numeric, text
) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. MERCHANT REVIEW REPLIES, REVIEW RATING ON ORDER DETAIL, AUTO-ACCEPT, OWNER PIN & OPTION TEMPLATES (ITEM #10)
-- ----------------------------------------------------------------------------
ALTER TABLE public.reviews
  ADD COLUMN IF NOT EXISTS merchant_reply text,
  ADD COLUMN IF NOT EXISTS merchant_replied_at timestamptz;

ALTER TABLE public.merchant_profiles
  ADD COLUMN IF NOT EXISTS auto_accept_orders boolean NOT NULL DEFAULT false,
  ADD COLUMN IF NOT EXISTS owner_pin_hash text,
  ADD COLUMN IF NOT EXISTS option_group_templates jsonb NOT NULL DEFAULT '[]'::jsonb;

CREATE OR REPLACE FUNCTION public.fn_merchant_reply_review(
  p_review_id bigint,
  p_reply text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_clean text := btrim(COALESCE(p_reply, ''));
  v_rev public.reviews%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนตอบกลับรีวิว' USING ERRCODE = '42501';
  END IF;
  IF length(v_clean) < 1 OR length(v_clean) > 1000 THEN
    RAISE EXCEPTION 'กรุณาพิมพ์ข้อความตอบกลับ 1–1,000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_rev
  FROM public.reviews
  WHERE id = p_review_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบรายการรีวิวนี้' USING ERRCODE = 'P0002';
  END IF;
  IF v_rev.target_type <> 'merchant' OR (v_rev.target_id <> v_me AND NOT public.fn_is_admin()) THEN
    RAISE EXCEPTION 'คุณไม่มีสิทธิ์ตอบกลับรีวิวของร้านอื่น' USING ERRCODE = '42501';
  END IF;

  UPDATE public.reviews
  SET merchant_reply = v_clean,
      merchant_replied_at = now()
  WHERE id = p_review_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', p_review_id,
    'merchant_reply', v_clean,
    'merchant_replied_at', now()
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_merchant_reply_review(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_merchant_reply_review(bigint, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_get_merchant_reviews_v2(p_merchant_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
BEGIN
  IF v_me IS NULL THEN
    RAISE EXCEPTION 'NOT_AUTHENTICATED' USING ERRCODE = '42501';
  END IF;
  IF p_merchant_id IS NULL OR (v_me <> p_merchant_id AND NOT public.fn_is_admin()) THEN
    RAISE EXCEPTION 'FORBIDDEN' USING ERRCODE = '42501';
  END IF;

  RETURN COALESCE((
    SELECT jsonb_agg(row_to_json(t)::jsonb ORDER BY t.created_at DESC)
    FROM (
      SELECT
        r.id,
        r.order_id,
        o.order_no,
        r.customer_id,
        COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า #' || COALESCE(r.customer_id::text, '-')) AS customer_name,
        cu.avatar_url AS customer_avatar_url,
        r.rating,
        r.comment,
        r.tags,
        r.photo_url,
        r.merchant_reply,
        r.merchant_replied_at,
        r.created_at,
        COALESCE((
          SELECT jsonb_agg(jsonb_build_object('item_name', oi.item_name, 'quantity', oi.quantity))
          FROM public.order_items oi
          WHERE oi.order_id = r.order_id
        ), '[]'::jsonb) AS ordered_items
      FROM public.reviews r
      LEFT JOIN public.users cu ON cu.id = r.customer_id
      LEFT JOIN public.orders o ON o.id = r.order_id
      WHERE r.target_type = 'merchant'
        AND r.target_id = p_merchant_id
        AND COALESCE(r.is_hidden, false) = false
      ORDER BY r.created_at DESC
      LIMIT 200
    ) t
  ), '[]'::jsonb);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_get_merchant_reviews_v2(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_merchant_reviews_v2(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_merchant_get_owner_pin_hash(p_merchant_id bigint)
RETURNS text
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_hash text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR (v_me <> p_merchant_id AND NOT public.fn_is_admin()) THEN
    RETURN NULL;
  END IF;
  SELECT mp.owner_pin_hash INTO v_hash
  FROM public.merchant_profiles mp
  WHERE mp.user_id = p_merchant_id;
  RETURN v_hash;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_merchant_get_owner_pin_hash(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_merchant_get_owner_pin_hash(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_merchant_set_owner_pin_hash(
  p_merchant_id bigint,
  p_pin_hash text
)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_clean text := NULLIF(btrim(COALESCE(p_pin_hash, '')), '');
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR (v_me <> p_merchant_id AND NOT public.fn_is_admin()) THEN
    RAISE EXCEPTION 'เฉพาะเจ้าของร้านเท่านั้นที่เปลี่ยนรหัส PIN ได้' USING ERRCODE = '42501';
  END IF;
  UPDATE public.merchant_profiles
  SET owner_pin_hash = v_clean
  WHERE user_id = p_merchant_id;
  RETURN FOUND;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_merchant_set_owner_pin_hash(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_merchant_set_owner_pin_hash(bigint, text) TO authenticated;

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
      'rider_name', ru.full_name,
      'rider_phone', ru.phone,
      'rider_plate', rp.vehicle_plate,
      'rider_model', rp.vehicle_model,
      'rider_avatar_url', ru.avatar_url,
      'rider_rating_avg', COALESCE(rp.rating_avg, 0),
      'rider_rating_count', COALESCE(rp.rating_count, 0),
      'customer_name', COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri'),
      'customer_phone', COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone),
      'customer_avatar_url', cu.avatar_url,
      'is_approaching', (o.approaching_at IS NOT NULL),
      'approaching_at', o.approaching_at,
      'has_review', EXISTS (SELECT 1 FROM public.reviews WHERE order_id = o.id),
      'review_rating', (
        SELECT COALESCE(
          MAX(rv.rating) FILTER (WHERE rv.target_type = 'merchant'),
          MAX(rv.rating)
        )
        FROM public.reviews rv
        WHERE rv.order_id = o.id
      ),
      'has_pending_payment', EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = o.id AND p.status = 'pending'),
      'latest_payment_status', (SELECT p.status FROM public.payments p WHERE p.order_id = o.id ORDER BY p.id DESC LIMIT 1),
      'refund_status', (SELECT rr.status FROM public.refund_requests rr WHERE rr.order_id = o.id ORDER BY rr.id DESC LIMIT 1),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'item_name', oi.item_name,
          'quantity', oi.quantity,
          'line_total', oi.line_total,
          'note', oi.note,
          'options', COALESCE((
            SELECT jsonb_agg(oo.option_name)
            FROM public.order_item_options oo
            WHERE oo.order_item_id = oi.id
          ), '[]'::jsonb)
        ))
        FROM public.order_items oi
        WHERE oi.order_id = o.id
      ), '[]'::jsonb)
    )
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  LEFT JOIN public.rider_profiles rp ON rp.user_id = o.rider_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  WHERE o.id = p_order_id
    AND (
      o.customer_id = public.fn_my_user_id()
      OR o.merchant_id = public.fn_my_user_id()
      OR o.rider_id = public.fn_my_user_id()
      OR public.fn_my_role() = 'admin'
    );
$function$;

REVOKE ALL ON FUNCTION public.fn_order_detail(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_order_detail(bigint) TO authenticated;
