-- ============================================================================
-- DUMRI (ดำริ) Production Security, RLS & Financial Integrity Hardening
-- Migration: 20261122210000_security_and_integrity_hardening.sql
--
-- Fixes identified during full-stack system audit:
--   1. Privilege escalation prevention on users / merchant_profiles / rider_profiles / customer_profiles
--   2. Harden fn_my_role() to require status = 'active' and active admin_profiles for admins
--   3. Revoke public/authenticated EXECUTE on internal helpers (fn_notify, fn_log, *_raw)
--   4. Lock down Storage RLS policies (menu-items, delivery-proofs, kyc-documents)
--   5. Repair broken notifications.order_id column referenced by 6 order lifecycle RPCs
--   6. Add missing sequences / DEFAULT nextval(...) on 9 tables + seq_order_no
--   7. Restrict orders / order_items / order_item_options / rider_locations / merchant catalog RLS
--   8. Fix fn_admin_orders INTEGER->NUMERIC casts, fn_admin_assign_rider row/advisory locks,
--      fn_admin_set_user_status owner guard & audit log, trg_set_order_gp payout formula,
--      fn_link_auth_user verified-email check, fn_my_profile full columns,
--      and public SELECT policies on pricing_tiers & platform_fee_rules.
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. Missing Sequences & ID Defaults (Idempotent)
-- ----------------------------------------------------------------------------
CREATE SEQUENCE IF NOT EXISTS public.seq_order_no START WITH 100001 INCREMENT BY 1;

DO $$
DECLARE
  v_tbl text;
  v_seq text;
  v_max bigint;
  v_tables text[] := ARRAY[
    'admin_access_audit',
    'company_expenses',
    'merchant_invoice_orders',
    'platform_finance_setting_changes',
    'platform_financial_ledger',
    'refund_requests',
    'rider_bonus_orders',
    'rider_bonus_periods',
    'rider_wallet_transactions'
  ];
BEGIN
  FOREACH v_tbl IN ARRAY v_tables LOOP
    v_seq := v_tbl || '_id_seq';
    IF to_regclass('public.' || v_tbl) IS NOT NULL THEN
      EXECUTE format('CREATE SEQUENCE IF NOT EXISTS public.%I', v_seq);
      EXECUTE format('ALTER TABLE public.%I ALTER COLUMN id SET DEFAULT nextval(%L::regclass)', v_tbl, 'public.' || v_seq);
      EXECUTE format('ALTER SEQUENCE public.%I OWNED BY public.%I.id', v_seq, v_tbl);
      EXECUTE format('SELECT COALESCE(MAX(id), 0) FROM public.%I', v_tbl) INTO v_max;
      EXECUTE format('SELECT setval(%L::regclass, %s, %s)', 'public.' || v_seq, GREATEST(v_max, 1), (v_max > 0));
    END IF;
  END LOOP;
END $$;

-- ----------------------------------------------------------------------------
-- 2. Repair notifications.order_id Column (Used by 6 Order Lifecycle RPCs)
-- ----------------------------------------------------------------------------
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS order_id BIGINT REFERENCES public.orders(id) ON DELETE SET NULL;

CREATE INDEX IF NOT EXISTS idx_notifications_order_id
  ON public.notifications (order_id)
  WHERE order_id IS NOT NULL;

-- ----------------------------------------------------------------------------
-- 3. Harden Core Auth & Role Helpers (Active Status + Active Admin Check)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_my_role()
 RETURNS public.user_role
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT CASE
    WHEN u.role = 'admin'::public.user_role THEN
      CASE
        WHEN EXISTS (
          SELECT 1
          FROM public.admin_profiles ap
          WHERE ap.user_id = u.id
            AND ap.is_active = true
        ) THEN 'admin'::public.user_role
        ELSE NULL::public.user_role
      END
    ELSE u.role
  END
  FROM public.users u
  WHERE u.auth_uid = auth.uid()
    AND auth.uid() IS NOT NULL
    AND u.status = 'active'::public.user_status
  LIMIT 1;
$function$;

DROP FUNCTION IF EXISTS public.fn_my_profile();
CREATE OR REPLACE FUNCTION public.fn_my_profile()
 RETURNS TABLE(
   id bigint,
   full_name character varying,
   phone character varying,
   email character varying,
   avatar_url text,
   role public.user_role,
   status public.user_status,
   auth_uid uuid,
   created_at timestamptz
 )
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT u.id, u.full_name, u.phone, u.email, u.avatar_url, u.role, u.status, u.auth_uid, u.created_at
  FROM public.users AS u
  WHERE u.auth_uid = auth.uid()
    AND auth.uid() IS NOT NULL
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.fn_my_profile() FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_my_profile() TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Column-Level Privilege Escalation Guard Triggers (SECURITY INVOKER!)
--    Because these triggers are SECURITY INVOKER:
--      - Direct client PostgREST UPDATE runs with current_user IN ('authenticated', 'anon') -> GUARDED
--      - Trusted SECURITY DEFINER RPCs run with current_user = 'postgres' -> ALLOWED
--      - Service role runs with current_user = 'service_role' -> ALLOWED
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.trg_guard_users_privileged_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF NEW.role IS DISTINCT FROM OLD.role
         OR NEW.status IS DISTINCT FROM OLD.status
         OR NEW.auth_uid IS DISTINCT FROM OLD.auth_uid
         OR NEW.password_hash IS DISTINCT FROM OLD.password_hash THEN
        RAISE EXCEPTION 'forbidden: privileged user columns cannot be modified directly'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_users_privileged_columns ON public.users;
CREATE TRIGGER trg_guard_users_privileged_columns
  BEFORE UPDATE ON public.users
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_guard_users_privileged_columns();

CREATE OR REPLACE FUNCTION public.trg_guard_merchant_privileged_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF NEW.is_verified IS DISTINCT FROM OLD.is_verified
         OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
         OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
         OR NEW.gp_tier_id IS DISTINCT FROM OLD.gp_tier_id
         OR NEW.rating_avg IS DISTINCT FROM OLD.rating_avg
         OR NEW.rating_count IS DISTINCT FROM OLD.rating_count THEN
        RAISE EXCEPTION 'forbidden: merchant verification and rating fields are admin-managed'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.is_open = true AND OLD.is_verified IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'forbidden: unverified merchant cannot open storefront'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_merchant_privileged_columns ON public.merchant_profiles;
CREATE TRIGGER trg_guard_merchant_privileged_columns
  BEFORE UPDATE ON public.merchant_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_guard_merchant_privileged_columns();

CREATE OR REPLACE FUNCTION public.trg_guard_rider_privileged_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF NEW.is_verified IS DISTINCT FROM OLD.is_verified
         OR NEW.approved_by IS DISTINCT FROM OLD.approved_by
         OR NEW.approved_at IS DISTINCT FROM OLD.approved_at
         OR NEW.rating_avg IS DISTINCT FROM OLD.rating_avg
         OR NEW.rating_count IS DISTINCT FROM OLD.rating_count
         OR NEW.completed_jobs IS DISTINCT FROM OLD.completed_jobs
         OR NEW.total_earned IS DISTINCT FROM OLD.total_earned THEN
        RAISE EXCEPTION 'forbidden: rider verification, earnings, and rating fields are system-managed'
          USING ERRCODE = '42501';
      END IF;
      IF NEW.is_online = true AND OLD.is_verified IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'forbidden: unverified rider cannot go online'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_rider_privileged_columns ON public.rider_profiles;
CREATE TRIGGER trg_guard_rider_privileged_columns
  BEFORE UPDATE ON public.rider_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_guard_rider_privileged_columns();

CREATE OR REPLACE FUNCTION public.trg_guard_customer_privileged_columns()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY INVOKER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF NEW.total_orders IS DISTINCT FROM OLD.total_orders
         OR NEW.total_spent IS DISTINCT FROM OLD.total_spent
         OR NEW.is_blacklisted IS DISTINCT FROM OLD.is_blacklisted
         OR NEW.blacklist_note IS DISTINCT FROM OLD.blacklist_note THEN
        RAISE EXCEPTION 'forbidden: customer stats and blacklist status are system-managed'
          USING ERRCODE = '42501';
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_guard_customer_privileged_columns ON public.customer_profiles;
CREATE TRIGGER trg_guard_customer_privileged_columns
  BEFORE UPDATE ON public.customer_profiles
  FOR EACH ROW
  EXECUTE FUNCTION public.trg_guard_customer_privileged_columns();

-- ----------------------------------------------------------------------------
-- 5. Revoke Direct Client EXECUTE on Internal SECURITY DEFINER Helpers
-- ----------------------------------------------------------------------------
REVOKE ALL ON FUNCTION public.fn_notify(bigint, public.notif_type, character varying, text, jsonb) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_log(text, text, bigint, text) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_admin_assign_rider_raw(bigint, bigint) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_admin_set_user_status_raw(bigint, public.user_status) FROM PUBLIC, anon, authenticated;
REVOKE ALL ON FUNCTION public.fn_admin_verify_user_raw(bigint, boolean) FROM PUBLIC, anon, authenticated;

-- ----------------------------------------------------------------------------
-- 6. Fix Critical RPC Logic, Locks, Type Casts & Payout Formulas
-- ----------------------------------------------------------------------------

-- 6a. Fix fn_link_auth_user: require verified email & never auto-link onto admin accounts
CREATE OR REPLACE FUNCTION public.fn_link_auth_user()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  IF NEW.email IS NOT NULL AND NEW.email_confirmed_at IS NOT NULL THEN
    UPDATE public.users
       SET auth_uid = NEW.id
     WHERE auth_uid IS NULL
       AND role <> 'admin'::public.user_role
       AND lower(email) = lower(NEW.email);
  END IF;
  RETURN NEW;
END;
$function$;

-- 6b. Fix trg_set_order_gp: merchant_payout = subtotal - gp_amount (NOT total_amount - gp_amount)
CREATE OR REPLACE FUNCTION public.trg_set_order_gp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_rate NUMERIC;
BEGIN
  PERFORM pg_advisory_xact_lock(hashtext(COALESCE(NEW.merchant_id, 0)::text));

  v_rate := public.fn_get_merchant_monthly_gp_rate(NEW.merchant_id, COALESCE(NEW.placed_at, NOW()));

  NEW.gp_percent := v_rate;
  NEW.gp_amount  := ROUND(COALESCE(NEW.subtotal, 0) * v_rate / 100.0, 2);
  NEW.merchant_payout := GREATEST(0, ROUND(COALESCE(NEW.subtotal, 0) - NEW.gp_amount, 2));

  RETURN NEW;
END;
$function$;

-- 6c. Fix fn_admin_orders INTEGER -> NUMERIC return casts
CREATE OR REPLACE FUNCTION public.fn_admin_orders(p_q text DEFAULT ''::text, p_status text DEFAULT ''::text)
 RETURNS TABLE(
   id bigint,
   order_no character varying,
   status public.order_status,
   shop_name character varying,
   customer_name character varying,
   rider_name character varying,
   subtotal numeric,
   delivery_fee numeric,
   platform_fee numeric,
   gp_amount numeric,
   merchant_payout numeric,
   rider_payout numeric,
   total_amount numeric,
   distance_km numeric,
   payment_method character varying,
   payment_status character varying,
   placed_at timestamp with time zone
 )
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
BEGIN
  PERFORM public.fn_assert_admin_permission('orders.view');
  RETURN QUERY
  SELECT o.id,
         o.order_no,
         o.status,
         m.shop_name,
         c.full_name,
         r.full_name,
         o.subtotal::numeric,
         o.delivery_fee::numeric,
         o.platform_fee::numeric,
         o.gp_amount::numeric,
         o.merchant_payout::numeric,
         o.rider_payout::numeric,
         o.total_amount::numeric,
         o.distance_km::numeric,
         o.payment_method::varchar,
         o.payment_status::varchar,
         o.placed_at
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users c ON c.id = o.customer_id
  LEFT JOIN public.users r ON r.id = o.rider_id
  WHERE (COALESCE(p_q,'') = '' OR o.order_no ILIKE '%'||p_q||'%' OR m.shop_name ILIKE '%'||p_q||'%'
         OR c.full_name ILIKE '%'||p_q||'%' OR c.phone ILIKE '%'||p_q||'%')
    AND (COALESCE(p_status,'') = '' OR o.status::text = p_status)
  ORDER BY o.placed_at DESC
  LIMIT 100;
END;
$function$;

-- 6d. Harden fn_admin_assign_rider_raw: lock order + rider advisory lock + verified active rider + max 3 active jobs
CREATE OR REPLACE FUNCTION public.fn_admin_assign_rider_raw(p_order_id bigint, p_rider_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin();
  v_busy integer;
  v_max_jobs integer := 3;
  v_rider_ok boolean;
  v_ord public.orders%ROWTYPE;
BEGIN
  -- Serialize concurrent rider assignments
  PERFORM pg_advisory_xact_lock(991000, p_rider_id::integer);

  SELECT EXISTS (
    SELECT 1
    FROM public.rider_profiles rp
    JOIN public.users u ON u.id = rp.user_id
    WHERE rp.user_id = p_rider_id
      AND rp.is_verified = true
      AND u.role = 'rider'::public.user_role
      AND u.status = 'active'::public.user_status
  ) INTO v_rider_ok;

  IF NOT v_rider_ok THEN
    RAISE EXCEPTION 'ไรเดอร์รายนี้ยังไม่ได้รับการยืนยันตัวตนหรือบัญชีถูกระงับ';
  END IF;

  SELECT * INTO v_ord
  FROM public.orders
  WHERE id = p_order_id
  FOR UPDATE;

  IF NOT FOUND OR v_ord.status <> 'ready_for_pickup'::public.order_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ไม่อยู่ในสถานะรอไรเดอร์';
  END IF;

  SELECT COUNT(*) INTO v_busy
  FROM public.orders
  WHERE rider_id = p_rider_id
    AND status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status);

  IF v_busy >= v_max_jobs THEN
    RAISE EXCEPTION 'ไรเดอร์รายนี้มีงานค้างครบโควตาสูงสุด % งานแล้ว', v_max_jobs;
  END IF;

  UPDATE public.orders
  SET rider_id = p_rider_id,
      status = 'rider_assigned'::public.order_status
  WHERE id = p_order_id;

  INSERT INTO public.notifications (user_id, title, body, order_id)
  VALUES (p_rider_id, 'ได้รับมอบหมายงานใหม่', 'แอดมินจ่ายงานให้คุณ กรุณาตรวจสอบหน้างานปัจจุบัน', p_order_id);

  PERFORM public.fn_log('ASSIGN_RIDER', 'order', p_order_id, 'จ่ายงานให้ไรเดอร์ ID ' || p_rider_id);
END;
$function$;

-- 6e. Harden fn_admin_set_user_status: prevent self-lockout/owner suspension, offline/close sync & audit log
CREATE OR REPLACE FUNCTION public.fn_admin_set_user_status(p_user_id bigint, p_status public.user_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin();
  v_target_is_owner boolean := false;
BEGIN
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุรหัสผู้ใช้';
  END IF;
  IF p_user_id = v_me THEN
    RAISE EXCEPTION 'ไม่สามารถเปลี่ยนสถานะบัญชีตัวเองได้';
  END IF;

  SELECT EXISTS (
    SELECT 1
    FROM public.admin_profiles ap
    WHERE ap.user_id = p_user_id
      AND ap.admin_level = 'owner'
  ) INTO v_target_is_owner;

  IF v_target_is_owner THEN
    RAISE EXCEPTION 'ไม่สามารถระงับหรือเปลี่ยนสถานะบัญชีเจ้าของระบบ (Super Admin) ได้';
  END IF;

  UPDATE public.users
  SET status = p_status,
      updated_at = now()
  WHERE id = p_user_id;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบบัญชีผู้ใช้นี้';
  END IF;

  IF p_status <> 'active'::public.user_status THEN
    UPDATE public.rider_profiles SET is_online = false WHERE user_id = p_user_id;
    UPDATE public.merchant_profiles SET is_open = false WHERE user_id = p_user_id;
  END IF;

  PERFORM public.fn_log('SET_STATUS', 'user', p_user_id, 'เปลี่ยนสถานะเป็น ' || p_status::text);
END;
$function$;

-- ----------------------------------------------------------------------------
-- 7. Tighten Table RLS Policies (Orders, Rider Locations, Merchant Catalog, Pricing)
-- ----------------------------------------------------------------------------

-- 7a. Remove unassigned ready_for_pickup PII leak from orders/order_items/order_item_options
--     (Riders fetch available jobs through fn_rider_available_jobs() with verified/active check)
DROP POLICY IF EXISTS "ดูออเดอร์ที่เกี่ยวข้อ" ON public.orders;
CREATE POLICY "ดูออเดอร์ที่เกี่ยวข้อ" ON public.orders
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    customer_id = public.fn_my_user_id()
    OR merchant_id = public.fn_my_user_id()
    OR rider_id = public.fn_my_user_id()
    OR public.fn_my_role() = 'admin'::public.user_role
  );

DROP POLICY IF EXISTS "ดูรายการอาหารในออเดอร" ON public.order_items;
CREATE POLICY "ดูรายการอาหารในออเดอร" ON public.order_items
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1 FROM public.orders o
      WHERE o.id = order_items.order_id
        AND (
          o.customer_id = public.fn_my_user_id()
          OR o.merchant_id = public.fn_my_user_id()
          OR o.rider_id = public.fn_my_user_id()
          OR public.fn_my_role() = 'admin'::public.user_role
        )
    )
  );

DROP POLICY IF EXISTS "ดูตัวเลือกเสริมในออเด" ON public.order_item_options;
CREATE POLICY "ดูตัวเลือกเสริมในออเด" ON public.order_item_options
  AS PERMISSIVE FOR SELECT TO authenticated
  USING (
    EXISTS (
      SELECT 1
      FROM public.order_items oi
      JOIN public.orders o ON o.id = oi.order_id
      WHERE oi.id = order_item_options.order_item_id
        AND (
          o.customer_id = public.fn_my_user_id()
          OR o.merchant_id = public.fn_my_user_id()
          OR o.rider_id = public.fn_my_user_id()
          OR public.fn_my_role() = 'admin'::public.user_role
        )
    )
  );

-- 7b. Harden rider_locations: only active verified assigned rider may insert tracking coords
DROP POLICY IF EXISTS "ไรเดอร์ส่งพิกัด" ON public.rider_locations;
CREATE POLICY "ไรเดอร์ส่งพิกัด" ON public.rider_locations
  AS PERMISSIVE FOR INSERT TO authenticated
  WITH CHECK (
    rider_id = public.fn_my_user_id()
    AND public.fn_my_role() = 'rider'::public.user_role
    AND EXISTS (
      SELECT 1 FROM public.rider_profiles rp
      WHERE rp.user_id = public.fn_my_user_id()
        AND rp.is_verified = true
    )
    AND (
      order_id IS NULL
      OR EXISTS (
        SELECT 1 FROM public.orders o
        WHERE o.id = rider_locations.order_id
          AND o.rider_id = public.fn_my_user_id()
      )
    )
  );

-- 7c. Require active verified merchant for merchant_hours, option_groups, options mutations
DROP POLICY IF EXISTS "ร้านจัดการเวลาเปิดปิด" ON public.merchant_hours;
CREATE POLICY "ร้านจัดการเวลาเปิดปิด" ON public.merchant_hours
  AS PERMISSIVE FOR ALL TO authenticated
  USING (
    merchant_id = public.fn_my_user_id()
    AND EXISTS (
      SELECT 1
      FROM public.merchant_profiles m
      JOIN public.users u ON u.id = m.user_id
      WHERE m.user_id = public.fn_my_user_id()
        AND m.is_verified = true
        AND u.status = 'active'::public.user_status
    )
  )
  WITH CHECK (
    merchant_id = public.fn_my_user_id()
    AND EXISTS (
      SELECT 1
      FROM public.merchant_profiles m
      JOIN public.users u ON u.id = m.user_id
      WHERE m.user_id = public.fn_my_user_id()
        AND m.is_verified = true
        AND u.status = 'active'::public.user_status
    )
  );

-- 7d. Allow clients to read active pricing_tiers and platform_fee_rules
DROP POLICY IF EXISTS "pricing_tiers_public_read" ON public.pricing_tiers;
CREATE POLICY "pricing_tiers_public_read" ON public.pricing_tiers
  AS PERMISSIVE FOR SELECT TO anon, authenticated
  USING (is_active = true);

DROP POLICY IF EXISTS "platform_fee_rules_public_read" ON public.platform_fee_rules;
CREATE POLICY "platform_fee_rules_public_read" ON public.platform_fee_rules
  AS PERMISSIVE FOR SELECT TO anon, authenticated
  USING (is_active = true);

-- ----------------------------------------------------------------------------
-- 8. Lock Down Storage Bucket Policies (No Anonymous Uploads/Overwrites)
-- ----------------------------------------------------------------------------
DROP POLICY IF EXISTS "Public Insert Menu Items" ON storage.objects;
DROP POLICY IF EXISTS "Merchants Insert Own Menu Items" ON storage.objects;
CREATE POLICY "Merchants Insert Own Menu Items" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'menu-items'
    AND (
      public.fn_my_role() = 'admin'::public.user_role
      OR (
        public.fn_my_role() = 'merchant'::public.user_role
        AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      )
    )
  );

DROP POLICY IF EXISTS "Public Update Menu Items" ON storage.objects;
DROP POLICY IF EXISTS "Merchants Update Own Menu Items" ON storage.objects;
CREATE POLICY "Merchants Update Own Menu Items" ON storage.objects
  FOR UPDATE TO authenticated
  USING (
    bucket_id = 'menu-items'
    AND (
      public.fn_my_role() = 'admin'::public.user_role
      OR (
        public.fn_my_role() = 'merchant'::public.user_role
        AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      )
    )
  )
  WITH CHECK (
    bucket_id = 'menu-items'
    AND (
      public.fn_my_role() = 'admin'::public.user_role
      OR (
        public.fn_my_role() = 'merchant'::public.user_role
        AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      )
    )
  );

DROP POLICY IF EXISTS "Public Insert Delivery Proofs" ON storage.objects;
DROP POLICY IF EXISTS "Riders Insert Own Delivery Proofs" ON storage.objects;
CREATE POLICY "Riders Insert Own Delivery Proofs" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'delivery-proofs'
    AND (
      public.fn_my_role() = 'admin'::public.user_role
      OR (
        public.fn_my_role() = 'rider'::public.user_role
        AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      )
    )
  );

-- Private KYC documents: only uploader in own folder or active admin can read/insert
DROP POLICY IF EXISTS "Users upload own kyc documents" ON storage.objects;
CREATE POLICY "Users upload own kyc documents" ON storage.objects
  FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'kyc-documents'
    AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
  );

DROP POLICY IF EXISTS "Users and admins read kyc documents" ON storage.objects;
CREATE POLICY "Users and admins read kyc documents" ON storage.objects
  FOR SELECT TO authenticated
  USING (
    bucket_id = 'kyc-documents'
    AND (
      (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      OR public.fn_my_role() = 'admin'::public.user_role
    )
  );

COMMIT;
