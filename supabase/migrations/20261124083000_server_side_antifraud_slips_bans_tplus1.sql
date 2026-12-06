-- ============================================================================
-- DUMRI (ดำริ) Server-Side Anti-Fraud, Slip Uniqueness, Phone Bans & T+1 Settlement
-- Migration: 20261124083000_server_side_antifraud_slips_bans_tplus1.sql
--
-- Closes direct-API bypass loopholes in PostgreSQL / Supabase:
--   1. Thai phone normalizer (06x/066/08x/09x, landlines 02/03x/042/043/05x/07x,
--      +66, +660 typo, 0066, omitted leading 0, Thai numerals ๐-๙)
--   2. public.banned_phones & public.banned_phone_audit_logs with strict RLS +
--      Admin Unban (owner/super_admin/support only, mandatory reason, audit trail,
--      optional PromptPay-QR-only probation)
--   3. UNIQUE partial indexes on public.payments (slip_hash & bank_trans_ref) +
--      hardened fn_submit_payment preventing PromptPay slip replay across orders
--   4. Hardened fn_place_order & fn_place_order_with_plan enforcing:
--      - Banned phone blocking (both account phone & delivery contact phone)
--      - Cash <= 500 THB cap (Food)
--      - Rule #25/#26 Option C: New food customer (0 delivered orders) -> PromptPay QR only
--      - Unban PromptPay-only probation enforcement
--   5. Rule #24 T+1 Daily Settlement (Asia/Bangkok midnight 00:00 น.):
--      public.withdrawal_requests + fn_get_t_plus_one_summary + fn_request_withdrawal +
--      fn_admin_resolve_withdrawal with advisory locks (zero double-withdraw)
--   6. Rule #26 & Atomic Dispatch: fn_rider_accept_job (max 3 active jobs, row lock)
--      + fn_rider_cancel_job_with_reason (mandatory reason, auto-requeue to next rider)
-- ============================================================================

BEGIN;

-- Ensure notifications.order_id exists on live DB for order lifecycle & auto-verify alerts
ALTER TABLE public.notifications
  ADD COLUMN IF NOT EXISTS order_id BIGINT REFERENCES public.orders(id) ON DELETE SET NULL;

-- ----------------------------------------------------------------------------
-- 1. Thai Phone Normalization & Validation Functions (Covers ALL NBTC Prefixes)
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_normalize_thai_phone(p_phone text)
 RETURNS text
 LANGUAGE plpgsql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_arabic text;
  v_digits text;
  v_rest text;
BEGIN
  IF p_phone IS NULL THEN
    RETURN '';
  END IF;

  -- Convert Thai numerals (๐-๙) to Arabic (0-9) and strip all non-digits
  v_arabic := translate(p_phone, '๐๑๒๓๔๕๖๗๘๙', '0123456789');
  v_digits := regexp_replace(v_arabic, '[^0-9]', '', 'g');

  IF v_digits = '' THEN
    RETURN '';
  END IF;

  -- Strip international exit prefix "0066..." -> "66..."
  IF left(v_digits, 4) = '0066' AND length(v_digits) >= 12 THEN
    v_digits := substr(v_digits, 3);
  END IF;

  -- Handle "+660..." / "660..." typo (user kept leading 0 after +66)
  IF left(v_digits, 3) = '660' AND length(v_digits) IN (11, 12) THEN
    RETURN substr(v_digits, 3);
  END IF;

  -- Handle "+66..." / "66..." without leading 0
  IF left(v_digits, 2) = '66' THEN
    v_rest := substr(v_digits, 3);
    -- Mobile 06x / 08x / 09x (66 + 9 digits = 11 digits)
    IF length(v_rest) = 9 AND v_rest ~ '^[689]' THEN
      RETURN '0' || v_rest;
    END IF;
    -- Landline 02 / 03x / 04x (042/043) / 05x / 07x (66 + 8 digits = 10 digits)
    IF length(v_rest) = 8 AND v_rest ~ '^[23457]' THEN
      RETURN '0' || v_rest;
    END IF;
    IF length(v_digits) IN (10, 11) THEN
      RETURN '0' || v_rest;
    END IF;
  END IF;

  -- Omitted leading 0 on Thai mobile (9 digits starting with 6, 8, or 9 — including 066)
  IF length(v_digits) = 9 AND v_digits ~ '^[689]' THEN
    RETURN '0' || v_digits;
  END IF;

  -- Omitted leading 0 on Thai landline (8 digits starting with 2, 3, 4, 5, or 7)
  IF length(v_digits) = 8 AND v_digits ~ '^[23457]' THEN
    RETURN '0' || v_digits;
  END IF;

  RETURN v_digits;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_is_valid_thai_phone(p_phone text)
 RETURNS boolean
 LANGUAGE sql
 IMMUTABLE
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT (
    public.fn_normalize_thai_phone(p_phone) ~ '^0[689][0-9]{8}$'
    OR public.fn_normalize_thai_phone(p_phone) ~ '^0[23457][0-9]{7}$'
  );
$function$;

REVOKE ALL ON FUNCTION public.fn_normalize_thai_phone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_normalize_thai_phone(text) TO authenticated, anon;
REVOKE ALL ON FUNCTION public.fn_is_valid_thai_phone(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.fn_is_valid_thai_phone(text) TO authenticated, anon;

-- ----------------------------------------------------------------------------
-- 2. Banned Phones & Immutable Audit Log Tables + Admin Unban RPCs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.banned_phones (
  normalized_phone VARCHAR(20) PRIMARY KEY,
  display_phone VARCHAR(30) NOT NULL,
  is_banned BOOLEAN NOT NULL DEFAULT true,
  cash_restricted BOOLEAN NOT NULL DEFAULT false,
  ban_count INTEGER NOT NULL DEFAULT 1 CHECK (ban_count >= 0),
  last_order_no VARCHAR(40),
  last_reason TEXT NOT NULL,
  banned_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  banned_by_admin_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  banned_by_name VARCHAR(120) NOT NULL DEFAULT 'ระบบอัตโนมัติ (กฎข้อ 26)',
  unbanned_at TIMESTAMPTZ,
  unbanned_by_admin_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  unbanned_by_name VARCHAR(120),
  unban_reason TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_banned_phones_active
  ON public.banned_phones (normalized_phone)
  WHERE is_banned = true;

CREATE INDEX IF NOT EXISTS idx_banned_phones_cash_restricted
  ON public.banned_phones (normalized_phone)
  WHERE cash_restricted = true;

CREATE TABLE IF NOT EXISTS public.banned_phone_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  action VARCHAR(32) NOT NULL CHECK (action IN ('ban', 'unban', 'clear_cash_restriction')),
  normalized_phone VARCHAR(20) NOT NULL,
  display_phone VARCHAR(30) NOT NULL,
  order_no VARCHAR(40),
  reason TEXT NOT NULL,
  require_promptpay_only BOOLEAN,
  acted_by_admin_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  acted_by_name VARCHAR(120) NOT NULL,
  acted_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_banned_phone_audit_phone_time
  ON public.banned_phone_audit_logs (normalized_phone, acted_at DESC);

ALTER TABLE public.banned_phones ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.banned_phone_audit_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS banned_phones_admin_select ON public.banned_phones;
CREATE POLICY banned_phones_admin_select
  ON public.banned_phones
  FOR SELECT
  TO authenticated
  USING (public.fn_is_admin());

DROP POLICY IF EXISTS banned_phone_audit_admin_select ON public.banned_phone_audit_logs;
CREATE POLICY banned_phone_audit_admin_select
  ON public.banned_phone_audit_logs
  FOR SELECT
  TO authenticated
  USING (public.fn_is_admin());

-- Internal helper: verifies caller is an active Owner / Super Admin / Support Admin
CREATE OR REPLACE FUNCTION public.fn_can_manage_phone_bans()
 RETURNS boolean
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.admin_profiles ap ON ap.user_id = u.id
    WHERE u.auth_uid = auth.uid()
      AND auth.uid() IS NOT NULL
      AND u.role = 'admin'::public.user_role
      AND u.status = 'active'::public.user_status
      AND ap.is_active = true
      AND (
        lower(COALESCE(ap.admin_level, '')) IN ('owner', 'super_admin', 'support')
        OR lower(COALESCE(ap.permissions->>'sub_role', '')) IN ('owner', 'super_admin', 'support')
        OR COALESCE((ap.permissions->>'handle_complaints')::boolean, false) = true
      )
  );
$function$;

REVOKE ALL ON FUNCTION public.fn_can_manage_phone_bans() FROM PUBLIC, anon, authenticated;

-- RPC: Ban a customer phone (callable by active owner/super_admin/support OR assigned rider on Rule #26 return)
CREATE OR REPLACE FUNCTION public.fn_ban_customer_phone(
  p_phone text,
  p_order_no text DEFAULT NULL,
  p_reason text DEFAULT NULL,
  p_order_id bigint DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_is_admin_mgr boolean := public.fn_can_manage_phone_bans();
  v_is_assigned_rider boolean := false;
  v_actor_name text := 'ระบบอัตโนมัติ (กฎข้อ 26)';
  v_norm text := public.fn_normalize_thai_phone(p_phone);
  v_reason text := btrim(COALESCE(p_reason, 'ไม่รับสายครบ 3 สายและไม่มารับสินค้า (กฎข้อ 26)'));
  v_rec public.banned_phones%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนทำรายการ' USING ERRCODE = '42501';
  END IF;

  IF NOT v_is_admin_mgr THEN
    -- Allow assigned active rider only when referencing their own active delivery order
    IF p_order_id IS NOT NULL THEN
      SELECT EXISTS (
        SELECT 1
        FROM public.orders o
        JOIN public.users u ON u.id = v_me
        WHERE o.id = p_order_id
          AND o.rider_id = v_me
          AND u.role = 'rider'::public.user_role
          AND u.status = 'active'::public.user_status
          AND o.status IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'cancelled'::public.order_status)
      ) INTO v_is_assigned_rider;
    END IF;

    IF NOT v_is_assigned_rider THEN
      RAISE EXCEPTION 'ไม่มีสิทธิ์ระงับเบอร์โทรนี้ (เฉพาะแอดมินหรือไรเดอร์ผู้รับผิดชอบออเดอร์เท่านั้น)'
        USING ERRCODE = '42501';
    END IF;
  END IF;

  IF length(v_norm) < 9 OR length(v_norm) > 10 THEN
    RAISE EXCEPTION 'กรุณาระบุเบอร์โทรศัพท์ให้ถูกต้อง (9–10 หลัก)' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการแบนอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(NULLIF(btrim(full_name), ''), v_actor_name)
    INTO v_actor_name
  FROM public.users
  WHERE id = v_me;

  INSERT INTO public.banned_phones (
    normalized_phone, display_phone, is_banned, cash_restricted, ban_count,
    last_order_no, last_reason, banned_at, banned_by_admin_id, banned_by_name,
    unbanned_at, unbanned_by_admin_id, unbanned_by_name, unban_reason, updated_at
  ) VALUES (
    v_norm, btrim(p_phone), true, false, 1,
    NULLIF(btrim(COALESCE(p_order_no, '')), ''), v_reason, now(),
    CASE WHEN v_is_admin_mgr THEN v_me ELSE NULL END, v_actor_name,
    NULL, NULL, NULL, NULL, now()
  )
  ON CONFLICT (normalized_phone) DO UPDATE SET
    display_phone = EXCLUDED.display_phone,
    is_banned = true,
    ban_count = public.banned_phones.ban_count + 1,
    last_order_no = COALESCE(EXCLUDED.last_order_no, public.banned_phones.last_order_no),
    last_reason = EXCLUDED.last_reason,
    banned_at = now(),
    banned_by_admin_id = EXCLUDED.banned_by_admin_id,
    banned_by_name = EXCLUDED.banned_by_name,
    unbanned_at = NULL,
    unbanned_by_admin_id = NULL,
    unbanned_by_name = NULL,
    unban_reason = NULL,
    updated_at = now()
  RETURNING * INTO v_rec;

  INSERT INTO public.banned_phone_audit_logs (
    action, normalized_phone, display_phone, order_no, reason,
    acted_by_admin_id, acted_by_name
  ) VALUES (
    'ban', v_norm, v_rec.display_phone, v_rec.last_order_no, v_reason,
    CASE WHEN v_is_admin_mgr THEN v_me ELSE NULL END, v_actor_name
  );

  RETURN jsonb_build_object(
    'ok', true,
    'normalized_phone', v_rec.normalized_phone,
    'display_phone', v_rec.display_phone,
    'is_banned', v_rec.is_banned,
    'ban_count', v_rec.ban_count
  );
END;
$function$;

-- RPC: Admin Unban (strictly active Owner / Super Admin / Support + mandatory reason + Audit Log)
CREATE OR REPLACE FUNCTION public.fn_admin_unban_phone(
  p_phone text,
  p_reason text,
  p_require_promptpay_only boolean DEFAULT true
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_admin_name text := 'Admin';
  v_norm text := public.fn_normalize_thai_phone(p_phone);
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_probation boolean := COALESCE(p_require_promptpay_only, true);
  v_rec public.banned_phones%ROWTYPE;
BEGIN
  IF NOT public.fn_can_manage_phone_bans() THEN
    RAISE EXCEPTION 'เฉพาะ Super Admin หรือแอดมินรับเรื่องร้องเรียน (Support) ที่เปิดใช้งานอยู่เท่านั้นที่สามารถปลดแบนเบอร์ได้'
      USING ERRCODE = '42501';
  END IF;

  IF length(v_norm) < 9 OR length(v_norm) > 10 THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ไม่ถูกต้อง กรุณาตรวจสอบอีกครั้ง' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 3 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการปลดแบนอย่างน้อย 3 ตัวอักษรเพื่อบันทึกประวัติตรวจสอบ'
      USING ERRCODE = '22023';
  END IF;

  SELECT COALESCE(NULLIF(btrim(full_name), ''), 'Admin')
    INTO v_admin_name
  FROM public.users
  WHERE id = v_me;

  SELECT * INTO v_rec
  FROM public.banned_phones
  WHERE normalized_phone = v_norm
  FOR UPDATE;

  IF NOT FOUND OR v_rec.is_banned IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'ไม่พบเบอร์ % ในรายการที่กำลังถูกแบน', p_phone;
  END IF;

  UPDATE public.banned_phones
  SET is_banned = false,
      cash_restricted = v_probation,
      unbanned_at = now(),
      unbanned_by_admin_id = v_me,
      unbanned_by_name = v_admin_name,
      unban_reason = v_reason,
      updated_at = now()
  WHERE normalized_phone = v_norm
  RETURNING * INTO v_rec;

  -- Also lift customer_profiles.is_blacklisted for any user matching this normalized phone
  UPDATE public.customer_profiles cp
  SET is_blacklisted = false,
      blacklist_note = 'ปลดแบนโดย ' || v_admin_name || ': ' || v_reason
  FROM public.users u
  WHERE cp.user_id = u.id
    AND public.fn_normalize_thai_phone(u.phone) = v_norm
    AND cp.is_blacklisted = true;

  INSERT INTO public.banned_phone_audit_logs (
    action, normalized_phone, display_phone, order_no, reason,
    require_promptpay_only, acted_by_admin_id, acted_by_name
  ) VALUES (
    'unban', v_norm, v_rec.display_phone, v_rec.last_order_no, v_reason,
    v_probation, v_me, v_admin_name
  );

  RETURN jsonb_build_object(
    'ok', true,
    'normalized_phone', v_rec.normalized_phone,
    'display_phone', v_rec.display_phone,
    'is_banned', false,
    'cash_restricted', v_probation,
    'unbanned_by', v_admin_name
  );
END;
$function$;

-- RPC: Admin Clears PromptPay-Only Probation After Unban
CREATE OR REPLACE FUNCTION public.fn_admin_clear_cash_restriction(
  p_phone text,
  p_reason text DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_admin_name text := 'Admin';
  v_norm text := public.fn_normalize_thai_phone(p_phone);
  v_reason text := btrim(COALESCE(NULLIF(p_reason, ''), 'แอดมินปลดล็อกสิทธิ์ชำระเงินสดคืนให้ตามปกติ'));
  v_rec public.banned_phones%ROWTYPE;
BEGIN
  IF NOT public.fn_can_manage_phone_bans() THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์ปลดล็อกเงื่อนไขชำระเงินสด' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(NULLIF(btrim(full_name), ''), 'Admin')
    INTO v_admin_name
  FROM public.users
  WHERE id = v_me;

  UPDATE public.banned_phones
  SET cash_restricted = false,
      updated_at = now()
  WHERE normalized_phone = v_norm
    AND cash_restricted = true
  RETURNING * INTO v_rec;

  IF FOUND THEN
    INSERT INTO public.banned_phone_audit_logs (
      action, normalized_phone, display_phone, order_no, reason,
      require_promptpay_only, acted_by_admin_id, acted_by_name
    ) VALUES (
      'clear_cash_restriction', v_norm, v_rec.display_phone, v_rec.last_order_no, v_reason,
      false, v_me, v_admin_name
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'normalized_phone', v_norm, 'cash_restricted', false);
END;
$function$;

-- RPC: Read Phone Ban / Probation Status (Safe Authenticated Check)
CREATE OR REPLACE FUNCTION public.fn_check_phone_status(p_phone text)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_norm text := public.fn_normalize_thai_phone(p_phone);
  v_rec public.banned_phones%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนตรวจสอบสถานะ' USING ERRCODE = '42501';
  END IF;

  IF length(v_norm) < 9 THEN
    RETURN jsonb_build_object('normalized_phone', v_norm, 'is_banned', false, 'cash_restricted', false, 'ban_count', 0);
  END IF;

  SELECT * INTO v_rec FROM public.banned_phones WHERE normalized_phone = v_norm;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('normalized_phone', v_norm, 'is_banned', false, 'cash_restricted', false, 'ban_count', 0);
  END IF;

  RETURN jsonb_build_object(
    'normalized_phone', v_rec.normalized_phone,
    'is_banned', v_rec.is_banned,
    'cash_restricted', v_rec.cash_restricted,
    'ban_count', v_rec.ban_count,
    'last_order_no', v_rec.last_order_no,
    'last_reason', v_rec.last_reason
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_ban_customer_phone(text, text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ban_customer_phone(text, text, text, bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.fn_admin_unban_phone(text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_unban_phone(text, text, boolean) TO authenticated;
REVOKE ALL ON FUNCTION public.fn_admin_clear_cash_restriction(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_clear_cash_restriction(text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.fn_check_phone_status(text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_check_phone_status(text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 3. Duplicate PromptPay Slip Prevention (UNIQUE Indexes + Hardened fn_submit_payment)
-- ----------------------------------------------------------------------------
ALTER TABLE public.payments
  ADD COLUMN IF NOT EXISTS slip_hash TEXT,
  ADD COLUMN IF NOT EXISTS bank_trans_ref TEXT,
  ADD COLUMN IF NOT EXISTS verified_provider TEXT,
  ADD COLUMN IF NOT EXISTS verified_at TIMESTAMPTZ;

-- Database-level uniqueness across all active (pending/paid) payments prevents slip replay
-- even under concurrent multi-device requests or direct Supabase API calls.
CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_slip_hash_active
  ON public.payments (slip_hash)
  WHERE slip_hash IS NOT NULL AND status IN ('pending', 'paid');

CREATE UNIQUE INDEX IF NOT EXISTS uq_payments_bank_trans_ref_active
  ON public.payments (bank_trans_ref)
  WHERE bank_trans_ref IS NOT NULL AND status IN ('pending', 'paid');

-- Drop old 3-arg signature cleanly so 5-arg function with defaults handles both old & new callers
DROP FUNCTION IF EXISTS public.fn_submit_payment(bigint, public.payment_method, text);

CREATE OR REPLACE FUNCTION public.fn_submit_payment(
  p_order_id bigint,
  p_method public.payment_method,
  p_slip_url text,
  p_slip_hash text DEFAULT NULL,
  p_bank_trans_ref text DEFAULT NULL
)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_o public.orders%ROWTYPE;
  v_payment_id bigint;
  v_slip text := btrim(COALESCE(p_slip_url, ''));
  v_slip_hash text := NULLIF(btrim(COALESCE(p_slip_hash, '')), '');
  v_trans_ref text := NULLIF(btrim(COALESCE(p_bank_trans_ref, '')), '');
  v_dup_order_id bigint;
  v_part text;
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_method IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลการชำระเงินไม่ครบ' USING ERRCODE = '22023';
  END IF;
  IF p_method NOT IN ('transfer'::public.payment_method, 'promptpay'::public.payment_method) THEN
    RAISE EXCEPTION 'ขณะนี้รองรับการส่งหลักฐานโอนเงินหรือพร้อมเพย์เท่านั้น' USING ERRCODE = '22023';
  END IF;
  IF length(v_slip) < 5 OR length(v_slip) > 500 THEN
    RAISE EXCEPTION 'กรุณาแนบหลักฐานการชำระเงินที่ถูกต้อง' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND customer_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้';
  END IF;
  IF v_o.status NOT IN ('pending_payment'::public.order_status, 'placed'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่รองรับการส่งหลักฐานชำระเงิน';
  END IF;
  IF v_o.payment_method IS DISTINCT FROM p_method THEN
    RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์';
  END IF;
  IF v_o.payment_status = 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ชำระครบแล้ว';
  END IF;

  IF v_o.payment_plan = 'deposit' THEN
    IF EXISTS (SELECT 1 FROM public.payments WHERE order_id = p_order_id AND payment_part = 'deposit' AND status = 'paid') THEN
      v_part := 'balance';
      v_amount := round(v_o.total_amount - round(v_o.total_amount / 2, 2), 2);
    ELSE
      v_part := 'deposit';
      v_amount := round(v_o.total_amount / 2, 2);
    END IF;
  ELSE
    v_part := 'full';
    v_amount := round(v_o.total_amount, 2);
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.payments
    WHERE order_id = p_order_id AND payment_part = v_part AND status IN ('pending', 'paid')
  ) THEN
    RAISE EXCEPTION 'งวดนี้มีรายการชำระเงินที่กำลังตรวจสอบหรือชำระแล้ว';
  END IF;

  IF v_slip !~ ('^' || v_me::text || '/' || p_order_id::text || '/[^/]+$') THEN
    RAISE EXCEPTION 'ตำแหน่งไฟล์หลักฐานไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects so WHERE so.bucket_id = 'payment-slips' AND so.name = v_slip) THEN
    RAISE EXCEPTION 'ไม่พบไฟล์หลักฐานในระบบ กรุณาอัปโหลดใหม่' USING ERRCODE = '22023';
  END IF;

  -- Explicit duplicate check before insert for friendly Thai error message
  IF v_slip_hash IS NOT NULL THEN
    SELECT p.order_id INTO v_dup_order_id
    FROM public.payments p
    WHERE p.slip_hash = v_slip_hash
      AND p.status IN ('pending', 'paid')
      AND p.order_id <> p_order_id
    LIMIT 1;
    IF v_dup_order_id IS NOT NULL THEN
      RAISE EXCEPTION 'ตรวจพบการใช้รูปสลิปซ้ำกับคำสั่งซื้ออื่น (#%) ระบบปฏิเสธเพื่อป้องกันการโอนซ้ำ กรุณาแนบสลิปโอนเงินฉบับจริง', v_dup_order_id
        USING ERRCODE = '23505';
    END IF;
  END IF;

  IF v_trans_ref IS NOT NULL THEN
    SELECT p.order_id INTO v_dup_order_id
    FROM public.payments p
    WHERE p.bank_trans_ref = v_trans_ref
      AND p.status IN ('pending', 'paid')
      AND p.order_id <> p_order_id
    LIMIT 1;
    IF v_dup_order_id IS NOT NULL THEN
      RAISE EXCEPTION 'ตรวจพบการใช้รหัสอ้างอิงสลิปธนาคารซ้ำกับคำสั่งซื้ออื่น (#%) ระบบปฏิเสธเพื่อป้องกันการโอนซ้ำ', v_dup_order_id
        USING ERRCODE = '23505';
    END IF;
  END IF;

  BEGIN
    INSERT INTO public.payments (order_id, method, amount, status, slip_url, payment_part, slip_hash, bank_trans_ref)
    VALUES (p_order_id, p_method, v_amount, 'pending', v_slip, v_part, v_slip_hash, v_trans_ref)
    RETURNING id INTO v_payment_id;
  EXCEPTION WHEN unique_violation THEN
    RAISE EXCEPTION 'ตรวจพบการใช้รูปสลิปซ้ำกับคำสั่งซื้ออื่น ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ กรุณาแนบสลิปโอนเงินฉบับจริง'
      USING ERRCODE = '23505';
  END;

  PERFORM public.fn_log(
    'SUBMIT_PAYMENT',
    'payment',
    v_payment_id,
    'ส่งหลักฐานงวด ' || v_part || ' สำหรับออเดอร์ ' || COALESCE(v_o.order_no, p_order_id::text)
  );
  RETURN v_payment_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_submit_payment(bigint, public.payment_method, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_submit_payment(bigint, public.payment_method, text, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 4. Hardened fn_place_order & fn_place_order_with_plan
--    Server-side enforcement of:
--      - Banned phone blocking (06x/08x/09x/02/042/043/+66/+660/Thai digits)
--      - Cash <= 500 THB cap
--      - Rule #25/#26 Option C: New food customer (0 delivered orders) -> QR only
--      - Unban PromptPay-only probation blocking cash
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_place_order(
  p_merchant_id bigint,
  p_address_id bigint,
  p_items jsonb,
  p_payment_method public.payment_method,
  p_note text
)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust bigint := public.fn_uid();
  v_user_phone text;
  v_norm_user_phone text;
  v_norm_addr_phone text;
  v_ban public.banned_phones%ROWTYPE;
  v_has_delivered boolean := false;
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_dist numeric;
  v_fee integer;
  v_sub numeric;
  v_pf integer;
  v_gp numeric;
  v_gp_amt numeric;
  v_ver integer;
  v_status public.order_status;
  v_order_id bigint;
  v_oi_id bigint;
  it jsonb;
  v_price numeric;
  v_name varchar;
  v_qty integer;
  v_extra numeric;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  SELECT u.phone INTO v_user_phone
  FROM public.users u
  WHERE u.id = v_cust
    AND u.auth_uid = auth.uid()
    AND u.role = 'customer'::public.user_role
    AND u.status = 'active'::public.user_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า หรือรูปแบบตะกร้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method IS NULL THEN
    RAISE EXCEPTION 'กรุณาเลือกวิธีชำระเงิน' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN
    RAISE EXCEPTION 'หมายเหตุยาวเกิน 1000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.customer_profiles
    WHERE user_id = v_cust AND is_blacklisted
  ) THEN
    RAISE EXCEPTION 'บัญชีของคุณถูกระงับการสั่งซื้อ (แบล็คลิสต์)' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO m
  FROM public.merchant_profiles
  WHERE user_id = p_merchant_id;

  IF NOT FOUND OR NOT m.is_verified THEN
    RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน';
  END IF;
  IF NOT m.is_open THEN
    RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ ไม่สามารถสั่งซื้อได้';
  END IF;

  SELECT * INTO a
  FROM public.addresses
  WHERE id = p_address_id AND user_id = v_cust;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบที่อยู่จัดส่งของบัญชีนี้';
  END IF;

  -- Security Check #1: Server-side Banned Phone Guard (Anti-Ghost-Ban)
  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := public.fn_normalize_thai_phone(a.contact_phone);

  SELECT * INTO v_ban
  FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND (
      (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)
    )
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งานเนื่องจากประวัติไม่มารับสินค้า/ไม่รับสาย (แบล็คลิสต์ • กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));

  v_ver := COALESCE(
    (SELECT value::integer FROM public.app_settings WHERE key = 'pricing_version'),
    1
  );
  v_dist := public.fn_distance_km(m.lat, m.lng, a.lat, a.lng);
  v_fee := public.fn_delivery_fee(v_dist, v_ver);
  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);
  v_pf := public.fn_platform_fee(v_sub);

  -- Strict Cash Rules (Rule #25 & #26 Option C + Unban Probation)
  IF p_payment_method = 'cash'::public.payment_method THEN
    IF round(v_sub + v_fee + v_pf, 2) > 500 THEN
      RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์หรือโอนเงิน';
    END IF;

    -- Block cash if unbanned under PromptPay-only probation
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND (
          (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)
        )
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้';
    END IF;

    -- Rule #25 & #26 (Option C): New food customers with zero delivered orders must pay PromptPay QR
    SELECT EXISTS (
      SELECT 1 FROM public.orders prev
      WHERE prev.status = 'delivered'::public.order_status
        AND (
          prev.customer_id = v_cust
          OR (v_norm_user_phone <> '' AND public.fn_normalize_thai_phone(prev.contact_phone) = v_norm_user_phone)
        )
    ) INTO v_has_delivered;

    IF NOT v_has_delivered THEN
      RAISE EXCEPTION 'ลูกค้าใหม่ที่ยังไม่เคยมีประวัติสั่งซื้อสำเร็จ บังคับชำระผ่านพร้อมเพย์ QR เท่านั้น (ปลดล็อกเงินสดอัตโนมัติหลังรับของสำเร็จ 1 ครั้ง)';
    END IF;
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := round(v_sub * v_gp / 100, 2);

  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method
      THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  INSERT INTO public.orders (
    customer_id, merchant_id, status,
    pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee,
    total_amount, gp_percent, gp_amount, merchant_payout, rider_payout,
    payment_method, payment_status, note
  ) VALUES (
    v_cust, p_merchant_id, v_status,
    m.lat, m.lng, m.address_text,
    a.lat, a.lng, a.address_text, a.detail,
    COALESCE(a.contact_phone, v_user_phone),
    v_dist, v_ver, v_fee, v_sub, v_pf,
    round(v_sub + v_fee + v_pf, 2), v_gp, v_gp_amt,
    round(v_sub - v_gp_amt, 2), v_fee,
    p_payment_method, 'unpaid'::public.payment_status, NULLIF(trim(p_note), '')
  )
  RETURNING id INTO v_order_id;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name, mi.price INTO v_name, v_price
    FROM public.menu_items mi
    WHERE mi.id = (it->>'item_id')::bigint
      AND mi.merchant_id = p_merchant_id
      AND mi.is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า';
    END IF;

    v_qty := COALESCE((it->>'quantity')::integer, 1);
    IF v_qty < 1 OR v_qty > 99 THEN
      RAISE EXCEPTION 'จำนวนอาหารต้องอยู่ระหว่าง 1 ถึง 99' USING ERRCODE = '22023';
    END IF;

    SELECT COALESCE(SUM(o.extra_price), 0) INTO v_extra
    FROM public.options o
    WHERE o.id IN (
      SELECT value::bigint
      FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value)
    );

    INSERT INTO public.order_items (
      order_id, item_id, item_name, unit_price, quantity, line_total, note
    ) VALUES (
      v_order_id, (it->>'item_id')::bigint, v_name, v_price, v_qty,
      round((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', '')
    )
    RETURNING id INTO v_oi_id;

    INSERT INTO public.order_item_options(order_item_id, option_name, extra_price)
    SELECT v_oi_id, o.name, o.extra_price
    FROM public.options o
    WHERE o.id IN (
      SELECT value::bigint
      FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value)
    );
  END LOOP;

  PERFORM public.fn_notify(
    p_merchant_id,
    'order',
    'มีออเดอร์ใหม่เข้ามา',
    'ยอดสั่งซื้อ ' || round(v_sub)::text || ' บาท',
    jsonb_build_object('order_id', v_order_id)
  );

  RETURN v_order_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_place_order_with_plan(
  p_merchant_id bigint,
  p_address_id bigint,
  p_items jsonb,
  p_payment_method public.payment_method,
  p_note text,
  p_payment_plan text DEFAULT 'full'::text
)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust bigint := public.fn_uid();
  v_user_phone text;
  v_norm_user_phone text;
  v_norm_addr_phone text;
  v_ban public.banned_phones%ROWTYPE;
  v_has_delivered boolean := false;
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_dist numeric;
  v_fee integer;
  v_sub numeric;
  v_pf integer;
  v_gp numeric;
  v_gp_amt numeric;
  v_ver integer;
  v_status public.order_status;
  v_order_id bigint;
  v_oi_id bigint;
  it jsonb;
  v_price numeric;
  v_name varchar;
  v_qty integer;
  v_extra numeric;
  v_total numeric;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  SELECT u.phone INTO v_user_phone
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid()
    AND u.role = 'customer'::public.user_role
    AND u.status = 'active'::public.user_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า หรือรูปแบบตะกร้าไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method IS NULL THEN RAISE EXCEPTION 'กรุณาเลือกวิธีชำระเงิน' USING ERRCODE = '22023'; END IF;
  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์';
  END IF;
  IF p_payment_plan IS NULL OR p_payment_plan NOT IN ('full', 'deposit') THEN
    RAISE EXCEPTION 'รูปแบบการชำระเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF p_note IS NOT NULL AND length(p_note) > 1000 THEN
    RAISE EXCEPTION 'หมายเหตุยาวเกิน 1000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.customer_profiles WHERE user_id = v_cust AND is_blacklisted) THEN
    RAISE EXCEPTION 'บัญชีของคุณถูกระงับการสั่งซื้อ (แบล็คลิสต์)' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO m FROM public.merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND OR NOT m.is_verified THEN RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน'; END IF;
  IF NOT m.is_open THEN RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ ไม่สามารถสั่งซื้อได้'; END IF;

  SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบที่อยู่จัดส่งของบัญชีนี้'; END IF;

  -- Security Check #1: Server-side Banned Phone Guard
  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := public.fn_normalize_thai_phone(a.contact_phone);

  SELECT * INTO v_ban
  FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND (
      (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)
    )
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งานเนื่องจากประวัติไม่มารับสินค้า/ไม่รับสาย (แบล็คลิสต์ • กฎข้อ 26)', v_ban.display_phone
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));
  v_ver := COALESCE((SELECT value::integer FROM public.app_settings WHERE key = 'pricing_version'), 1);
  v_dist := public.fn_distance_km(m.lat, m.lng, a.lat, a.lng);
  v_fee := public.fn_delivery_fee(v_dist, v_ver);
  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);
  v_pf := public.fn_platform_fee(v_sub);
  v_total := round(v_sub + v_fee + v_pf, 2);

  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_total > 500 THEN
      RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ต้องชำระด้วยการโอนเงินหรือพร้อมเพย์';
    END IF;
    IF p_payment_plan <> 'full' THEN
      RAISE EXCEPTION 'ออเดอร์เงินสดไม่รองรับการแบ่งชำระ';
    END IF;
    IF EXISTS (
      SELECT 1 FROM public.banned_phones bp
      WHERE bp.cash_restricted = true
        AND (
          (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
          OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)
        )
    ) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้';
    END IF;

    SELECT EXISTS (
      SELECT 1 FROM public.orders prev
      WHERE prev.status = 'delivered'::public.order_status
        AND (
          prev.customer_id = v_cust
          OR (v_norm_user_phone <> '' AND public.fn_normalize_thai_phone(prev.contact_phone) = v_norm_user_phone)
        )
    ) INTO v_has_delivered;

    IF NOT v_has_delivered THEN
      RAISE EXCEPTION 'ลูกค้าใหม่ที่ยังไม่เคยมีประวัติสั่งซื้อสำเร็จ บังคับชำระผ่านพร้อมเพย์ QR เท่านั้น (ปลดล็อกเงินสดอัตโนมัติหลังรับของสำเร็จ 1 ครั้ง)';
    END IF;
  END IF;

  IF p_payment_plan = 'deposit' AND v_total <= 500 THEN
    RAISE EXCEPTION 'มัดจำ 50%% ใช้ได้เฉพาะออเดอร์ที่ยอดรวมเกิน 500 บาท';
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := round(v_sub * v_gp / 100, 2);
  v_status := CASE WHEN p_payment_method = 'cash'::public.payment_method
    THEN 'placed'::public.order_status ELSE 'pending_payment'::public.order_status END;

  INSERT INTO public.orders (
    customer_id, merchant_id, status, pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, drop_detail, contact_phone, distance_km,
    pricing_version, delivery_fee, subtotal, platform_fee, total_amount, gp_percent,
    gp_amount, merchant_payout, rider_payout, payment_method, payment_status, payment_plan, note
  ) VALUES (
    v_cust, p_merchant_id, v_status, m.lat, m.lng, m.address_text,
    a.lat, a.lng, a.address_text, a.detail,
    COALESCE(a.contact_phone, v_user_phone),
    v_dist, v_ver, v_fee, v_sub, v_pf, v_total, v_gp, v_gp_amt,
    round(v_sub - v_gp_amt, 2), v_fee, p_payment_method, 'unpaid'::public.payment_status,
    p_payment_plan, NULLIF(trim(p_note), '')
  ) RETURNING id INTO v_order_id;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name, mi.price INTO v_name, v_price FROM public.menu_items mi
    WHERE mi.id = (it->>'item_id')::bigint AND mi.merchant_id = p_merchant_id AND mi.is_available = true;
    IF NOT FOUND THEN RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า'; END IF;
    v_qty := COALESCE((it->>'quantity')::integer, 1);
    IF v_qty < 1 OR v_qty > 99 THEN RAISE EXCEPTION 'จำนวนอาหารต้องอยู่ระหว่าง 1 ถึง 99' USING ERRCODE = '22023'; END IF;
    SELECT COALESCE(SUM(o.extra_price), 0) INTO v_extra
    FROM public.options o
    WHERE o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
    INSERT INTO public.order_items(order_id, item_id, item_name, unit_price, quantity, line_total, note)
    VALUES(v_order_id, (it->>'item_id')::bigint, v_name, v_price, v_qty,
      round((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', '')) RETURNING id INTO v_oi_id;
    INSERT INTO public.order_item_options(order_item_id, option_name, extra_price)
    SELECT v_oi_id, o.name, o.extra_price FROM public.options o
    WHERE o.id IN (SELECT value::bigint FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
  END LOOP;

  PERFORM public.fn_notify(p_merchant_id, 'order', 'มีออเดอร์ใหม่เข้ามา',
    'ยอดสั่งซื้อ ' || round(v_sub)::text || ' บาท', jsonb_build_object('order_id', v_order_id));
  RETURN v_order_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_place_order(bigint, bigint, jsonb, public.payment_method, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_place_order(bigint, bigint, jsonb, public.payment_method, text) TO authenticated;
REVOKE ALL ON FUNCTION public.fn_place_order_with_plan(bigint, bigint, jsonb, public.payment_method, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_place_order_with_plan(bigint, bigint, jsonb, public.payment_method, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 5. Rule #24 T+1 Daily Settlement (Asia/Bangkok 00:00 น.) & Withdrawal RPCs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.withdrawal_requests (
  id BIGSERIAL PRIMARY KEY,
  request_code VARCHAR(40) NOT NULL UNIQUE,
  requester_type VARCHAR(16) NOT NULL CHECK (requester_type IN ('rider', 'merchant')),
  requester_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  requester_name VARCHAR(120) NOT NULL,
  requester_phone VARCHAR(30),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount > 0),
  bank_name VARCHAR(120) NOT NULL,
  account_number VARCHAR(60) NOT NULL,
  account_holder_name VARCHAR(120) NOT NULL,
  status VARCHAR(20) NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'completed', 'rejected')),
  transfer_ref VARCHAR(120),
  transfer_slip_url TEXT,
  reject_reason TEXT,
  admin_note TEXT,
  approved_by_admin_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  resolved_at TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_withdrawal_requests_requester
  ON public.withdrawal_requests (requester_type, requester_id, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_withdrawal_requests_status
  ON public.withdrawal_requests (status, created_at DESC);

ALTER TABLE public.withdrawal_requests ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS withdrawal_requests_select_own_or_admin ON public.withdrawal_requests;
CREATE POLICY withdrawal_requests_select_own_or_admin
  ON public.withdrawal_requests
  FOR SELECT
  TO authenticated
  USING (
    requester_id = public.fn_my_user_id()
    OR public.fn_is_admin()
  );

-- RPC: Compute Rule #24 T+1 Summary (Thailand Asia/Bangkok midnight cutoff)
CREATE OR REPLACE FUNCTION public.fn_get_t_plus_one_summary(
  p_requester_type text,
  p_requester_id bigint DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_target_id bigint := COALESCE(p_requester_id, v_me);
  v_today_start timestamptz := date_trunc('day', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
  v_total_balance numeric := 0;
  v_today_unsettled numeric := 0;
  v_withdrawable numeric := 0;
  v_locked_today numeric := 0;
  v_today_count integer := 0;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนตรวจสอบยอดถอน' USING ERRCODE = '42501';
  END IF;
  IF p_requester_type NOT IN ('rider', 'merchant') THEN
    RAISE EXCEPTION 'ประเภทบัญชีถอนเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_target_id <> v_me AND NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'ไม่สามารถดูยอดเงินของบัญชีอื่นได้' USING ERRCODE = '42501';
  END IF;

  IF p_requester_type = 'rider' THEN
    SELECT COALESCE(balance, 0) INTO v_total_balance
    FROM public.rider_wallet_accounts
    WHERE rider_id = v_target_id;

    SELECT COALESCE(SUM(o.rider_payout), 0), COUNT(*)
      INTO v_today_unsettled, v_today_count
    FROM public.orders o
    WHERE o.rider_id = v_target_id
      AND o.status = 'delivered'::public.order_status
      AND o.payment_method <> 'cash'::public.payment_method
      AND o.payment_status = 'paid'::public.payment_status
      AND COALESCE(o.delivered_at, o.placed_at) >= v_today_start;
  ELSE
    -- Merchant settled online balance = delivered non-cash paid merchant_payout minus non-rejected withdrawals
    SELECT GREATEST(0, COALESCE(
      (SELECT SUM(o.merchant_payout)
       FROM public.orders o
       WHERE o.merchant_id = v_target_id
         AND o.status = 'delivered'::public.order_status
         AND o.payment_method <> 'cash'::public.payment_method
         AND o.payment_status = 'paid'::public.payment_status),
      0
    ) - COALESCE(
      (SELECT SUM(w.amount)
       FROM public.withdrawal_requests w
       WHERE w.requester_type = 'merchant'
         AND w.requester_id = v_target_id
         AND w.status IN ('pending', 'completed')),
      0
    )) INTO v_total_balance;

    SELECT COALESCE(SUM(o.merchant_payout), 0), COUNT(*)
      INTO v_today_unsettled, v_today_count
    FROM public.orders o
    WHERE o.merchant_id = v_target_id
      AND o.status = 'delivered'::public.order_status
      AND o.payment_method <> 'cash'::public.payment_method
      AND o.payment_status = 'paid'::public.payment_status
      AND COALESCE(o.delivered_at, o.placed_at) >= v_today_start;
  END IF;

  v_total_balance := GREATEST(0, ROUND(COALESCE(v_total_balance, 0), 2));
  v_today_unsettled := GREATEST(0, ROUND(COALESCE(v_today_unsettled, 0), 2));
  v_withdrawable := GREATEST(0, ROUND(v_total_balance - v_today_unsettled, 2));
  v_locked_today := GREATEST(0, ROUND(v_total_balance - v_withdrawable, 2));

  RETURN jsonb_build_object(
    'total_balance', v_total_balance,
    'withdrawable_amount', v_withdrawable,
    'locked_today_amount', v_locked_today,
    'today_order_count', v_today_count,
    'bangkok_cutoff_at', v_today_start
  );
END;
$function$;

-- RPC: Atomic T+1 Withdrawal Request (Rider & Merchant)
CREATE OR REPLACE FUNCTION public.fn_request_withdrawal(
  p_requester_type text,
  p_amount numeric,
  p_bank_name text,
  p_account_number text,
  p_account_holder_name text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_user public.users%ROWTYPE;
  v_amount numeric := ROUND(COALESCE(p_amount, 0), 2);
  v_summary jsonb;
  v_withdrawable numeric;
  v_locked_today numeric;
  v_total_bal numeric;
  v_new_rider_bal numeric;
  v_code text;
  v_req_id bigint;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนแจ้งถอนเงิน' USING ERRCODE = '42501';
  END IF;
  IF p_requester_type NOT IN ('rider', 'merchant') THEN
    RAISE EXCEPTION 'ประเภทผู้ขอถอนเงินไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF (p_requester_type = 'rider' AND v_role IS DISTINCT FROM 'rider'::public.user_role)
     OR (p_requester_type = 'merchant' AND v_role IS DISTINCT FROM 'merchant'::public.user_role) THEN
    RAISE EXCEPTION 'บทบาทบัญชีไม่ตรงกับประเภทคำขอถอนเงิน' USING ERRCODE = '42501';
  END IF;
  IF v_amount <= 0 THEN
    RAISE EXCEPTION 'จำนวนเงินที่ขอถอนต้องมากกว่า 0 บาท' USING ERRCODE = '22023';
  END IF;
  IF btrim(COALESCE(p_bank_name, '')) = ''
     OR btrim(COALESCE(p_account_number, '')) = ''
     OR btrim(COALESCE(p_account_holder_name, '')) = '' THEN
    RAISE EXCEPTION 'กรุณาระบุชื่อธนาคาร เลขบัญชี และชื่อบัญชีให้ครบถ้วน' USING ERRCODE = '22023';
  END IF;

  -- Serialize concurrent withdrawal requests per user to prevent double-spend drain
  PERFORM pg_advisory_xact_lock(hashtext('withdraw:' || p_requester_type || ':' || v_me::text));

  SELECT * INTO v_user FROM public.users WHERE id = v_me AND status = 'active'::public.user_status;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  v_summary := public.fn_get_t_plus_one_summary(p_requester_type, v_me);
  v_total_bal := (v_summary->>'total_balance')::numeric;
  v_withdrawable := (v_summary->>'withdrawable_amount')::numeric;
  v_locked_today := (v_summary->>'locked_today_amount')::numeric;

  IF v_amount > v_withdrawable THEN
    IF v_locked_today > 0 AND v_amount <= v_total_bal THEN
      RAISE EXCEPTION 'ตามกฎสรุปรายวัน (T+1): ยอดพร้อมถอนก่อนสรุปรายวันคือ ฿% (ยอดของวันนี้ ฿% จะปลดล็อกให้ถอนได้ในวันพรุ่งนี้หลัง 00:00 น.)',
        v_withdrawable, v_locked_today
        USING ERRCODE = 'P0001';
    END IF;
    RAISE EXCEPTION 'ยอดเงินพร้อมถอนไม่เพียงพอ (พร้อมถอน ฿% / ยอดรวม ฿%)', v_withdrawable, v_total_bal
      USING ERRCODE = 'P0001';
  END IF;

  v_code := 'WD-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

  IF p_requester_type = 'rider' THEN
    UPDATE public.rider_wallet_accounts
    SET balance = ROUND(balance - v_amount, 2),
        updated_at = now()
    WHERE rider_id = v_me
      AND balance >= v_amount
    RETURNING balance INTO v_new_rider_bal;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ยอดเงินในกระเป๋าไรเดอร์ไม่เพียงพอ';
    END IF;

    INSERT INTO public.rider_wallet_transactions (
      rider_id, transaction_type, amount, balance_after, description, created_by, external_reference
    ) VALUES (
      v_me, 'withdrawal_reserve', -v_amount, v_new_rider_bal,
      'กันยอดคำขอถอนเงิน ' || v_code, v_me, v_code
    );
  END IF;

  INSERT INTO public.withdrawal_requests (
    request_code, requester_type, requester_id, requester_name, requester_phone,
    amount, bank_name, account_number, account_holder_name, status
  ) VALUES (
    v_code, p_requester_type, v_me, v_user.full_name, v_user.phone,
    v_amount, btrim(p_bank_name), btrim(p_account_number), btrim(p_account_holder_name), 'pending'
  ) RETURNING id INTO v_req_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_req_id,
    'request_code', v_code,
    'amount', v_amount,
    'status', 'pending'
  );
END;
$function$;

-- RPC: Owner / Super Admin Resolves Withdrawal (Approve or Reject with Atomic Refund)
CREATE OR REPLACE FUNCTION public.fn_admin_resolve_withdrawal(
  p_withdrawal_id bigint,
  p_action text,
  p_transfer_ref text DEFAULT NULL,
  p_transfer_slip_url text DEFAULT NULL,
  p_note text DEFAULT NULL
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_is_super boolean := false;
  v_req public.withdrawal_requests%ROWTYPE;
  v_new_bal numeric;
BEGIN
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.admin_profiles ap ON ap.user_id = u.id
    WHERE u.id = v_me
      AND u.auth_uid = auth.uid()
      AND u.role = 'admin'::public.user_role
      AND u.status = 'active'::public.user_status
      AND ap.is_active = true
      AND (
        lower(COALESCE(ap.admin_level, '')) IN ('owner', 'super_admin')
        OR lower(COALESCE(ap.permissions->>'sub_role', '')) IN ('owner', 'super_admin')
      )
  ) INTO v_is_super;

  IF NOT v_is_super THEN
    RAISE EXCEPTION 'เฉพาะ Super Admin (เจ้าของระบบ) เท่านั้นที่สามารถอนุมัติหรือปฏิเสธคำขอถอนเงินได้'
      USING ERRCODE = '42501';
  END IF;

  IF p_action NOT IN ('approve', 'reject') THEN
    RAISE EXCEPTION 'คำสั่งดำเนินการไม่ถูกต้อง (approve หรือ reject เท่านั้น)' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_req
  FROM public.withdrawal_requests
  WHERE id = p_withdrawal_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบรายการคำขอถอนเงินนี้';
  END IF;
  IF v_req.status <> 'pending' THEN
    RAISE EXCEPTION 'รายการนี้ถูกดำเนินการไปแล้ว (สถานะ: %)', v_req.status;
  END IF;

  IF p_action = 'approve' THEN
    UPDATE public.withdrawal_requests
    SET status = 'completed',
        transfer_ref = NULLIF(btrim(COALESCE(p_transfer_ref, '')), ''),
        transfer_slip_url = NULLIF(btrim(COALESCE(p_transfer_slip_url, '')), ''),
        admin_note = NULLIF(btrim(COALESCE(p_note, '')), ''),
        approved_by_admin_id = v_me,
        resolved_at = now()
    WHERE id = p_withdrawal_id;

    PERFORM public.fn_notify(
      v_req.requester_id,
      'payment',
      'โอนเงินถอน ฿' || v_req.amount::text || ' สำเร็จแล้ว',
      'Super Admin โอนเงินคำขอ ' || v_req.request_code || ' เรียบร้อยแล้ว',
      jsonb_build_object('withdrawal_id', v_req.id, 'request_code', v_req.request_code)
    );
  ELSE
    UPDATE public.withdrawal_requests
    SET status = 'rejected',
        reject_reason = COALESCE(NULLIF(btrim(COALESCE(p_note, '')), ''), 'ข้อมูลบัญชีไม่ถูกต้อง'),
        approved_by_admin_id = v_me,
        resolved_at = now()
    WHERE id = p_withdrawal_id;

    -- Atomically refund rider wallet if rejected
    IF v_req.requester_type = 'rider' THEN
      UPDATE public.rider_wallet_accounts
      SET balance = ROUND(balance + v_req.amount, 2),
          updated_at = now()
      WHERE rider_id = v_req.requester_id
      RETURNING balance INTO v_new_bal;

      INSERT INTO public.rider_wallet_transactions (
        rider_id, transaction_type, amount, balance_after, description, created_by, external_reference
      ) VALUES (
        v_req.requester_id, 'withdrawal_refund', v_req.amount, COALESCE(v_new_bal, v_req.amount),
        'คืนยอดจากการปฏิเสธคำขอถอน ' || v_req.request_code, v_me, v_req.request_code
      );
    END IF;

    PERFORM public.fn_notify(
      v_req.requester_id,
      'payment',
      'คำขอถอนเงิน ฿' || v_req.amount::text || ' ไม่ได้รับอนุมัติ',
      'ระบบคืนยอดกลับเข้ากระเป๋าของคุณแล้ว (' || v_req.request_code || ')',
      jsonb_build_object('withdrawal_id', v_req.id, 'request_code', v_req.request_code)
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'id', v_req.id, 'action', p_action);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_get_t_plus_one_summary(text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_t_plus_one_summary(text, bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.fn_request_withdrawal(text, numeric, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_request_withdrawal(text, numeric, text, text, text) TO authenticated;
REVOKE ALL ON FUNCTION public.fn_admin_resolve_withdrawal(bigint, text, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_resolve_withdrawal(bigint, text, text, text, text) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Atomic Rider Accept (Max 3 Concurrent Jobs) & Rule #26 Rider Cancel Requeue
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rider_accept_job(p_order_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_user_status public.user_status;
  v_verified boolean;
  v_is_online boolean;
  v_o public.orders%ROWTYPE;
  v_busy integer;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL
     OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุงานที่ต้องการรับ' USING ERRCODE = '22023';
  END IF;

  SELECT u.status, rp.is_verified, rp.is_online
    INTO v_user_status, v_verified, v_is_online
  FROM public.users u
  JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;

  IF NOT FOUND
     OR v_user_status IS DISTINCT FROM 'active'::public.user_status
     OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ'
      USING ERRCODE = '42501';
  END IF;

  IF v_is_online IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'กรุณาเปิดรับงานก่อนรับออเดอร์' USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_accept:' || v_me::text));

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้'; END IF;

  IF v_o.status NOT IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
     OR v_o.rider_id IS NOT NULL THEN
    RAISE EXCEPTION 'งานนี้ไม่พร้อมรับ หรือมีไรเดอร์ท่านอื่นรับไปแล้ว';
  END IF;

  IF v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'งานนี้ยังไม่ได้ยืนยันการชำระเงิน';
  END IF;

  SELECT count(*) INTO v_busy
  FROM public.orders
  WHERE rider_id = v_me
    AND status IN ('rider_assigned'::public.order_status,
                   'picked_up'::public.order_status,
                   'delivering'::public.order_status);
  IF v_busy >= 3 THEN
    RAISE EXCEPTION 'คุณมีงานค้างในคิวครบสูงสุด 3 งานแล้ว กรุณาปิดงานเดิมก่อนรับงานใหม่';
  END IF;

  UPDATE public.orders
  SET rider_id = v_me, status = 'rider_assigned'::public.order_status
  WHERE id = p_order_id
    AND status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
    AND rider_id IS NULL;
  IF NOT FOUND THEN RAISE EXCEPTION 'งานนี้ถูกไรเดอร์ท่านอื่นรับไปแล้ว'; END IF;

  INSERT INTO public.notifications (user_id, title, body, order_id)
  VALUES
    (v_o.customer_id, 'ไรเดอร์รับงานแล้ว', 'ไรเดอร์กำลังเดินทางไปรับอาหารที่ร้าน', p_order_id),
    (v_o.merchant_id, 'ไรเดอร์รับงานแล้ว', 'มีไรเดอร์รับงานจัดส่งออเดอร์นี้แล้ว', p_order_id);

  PERFORM public.fn_log('RIDER_ACCEPT_JOB', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' รับงาน');
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_cancel_job_with_reason(
  p_order_id bigint,
  p_reason text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_o public.orders%ROWTYPE;
  v_next_status public.order_status;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;
  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการยกเลิกงานอย่างน้อย 3 ตัวอักษร (กฎข้อ 26)' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND rider_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบงานที่อยู่ในความดูแลของคุณ';
  END IF;
  IF v_o.status NOT IN ('rider_assigned'::public.order_status) THEN
    RAISE EXCEPTION 'สามารถยกเลิกเพื่อส่งต่องานได้เฉพาะก่อนรับอาหารออกจากร้านเท่านั้น หากมีเหตุฉุกเฉินกรุณาติดต่อแอดมิน';
  END IF;

  v_next_status := CASE
    WHEN v_o.ready_at IS NOT NULL THEN 'ready_for_pickup'::public.order_status
    ELSE 'preparing'::public.order_status
  END;

  UPDATE public.orders
  SET rider_id = NULL,
      status = v_next_status,
      cancel_reason = 'ไรเดอร์ขอยกเลิกงานและส่งต่อให้ไรเดอร์ท่านอื่น: ' || v_reason
  WHERE id = p_order_id;

  PERFORM public.fn_log('RIDER_CANCEL_REQUEUE', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' ยกเลิกส่งต่องาน: ' || v_reason);

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', p_order_id,
    'requeued_status', v_next_status::text
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_accept_job(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_accept_job(bigint) TO authenticated;
REVOKE ALL ON FUNCTION public.fn_rider_cancel_job_with_reason(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_cancel_job_with_reason(bigint, text) TO authenticated;

COMMIT;
