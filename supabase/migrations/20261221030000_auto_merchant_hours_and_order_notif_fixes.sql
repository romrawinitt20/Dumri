-- Migration: 20261221030000_auto_merchant_hours_and_order_notif_fixes.sql
-- 1. Server-side Bangkok-time auto-open/close store hours (works even when merchant app is closed).
-- 2. Window-scoped manual override columns on merchant_profiles + 5-min pg_cron sync + merchant_hours trigger.
-- 3. Dynamic effective is_open in fn_list_public_merchants, fn_get_public_merchant, and fn_place_food_order_v2.
-- 4. Notify merchant ONLY when order is actionable (cash=placed immediately; promptpay after payment verified).
-- 5. Notify active admins immediately when a PromptPay slip enters pending review in fn_submit_payment.

-- 1A. Window-scoped manual override columns on public.merchant_profiles
ALTER TABLE public.merchant_profiles
  ADD COLUMN IF NOT EXISTS manual_override_state text,
  ADD COLUMN IF NOT EXISTS manual_override_window_key text;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_manual_override_state_check'
  ) THEN
    ALTER TABLE public.merchant_profiles
      ADD CONSTRAINT merchant_profiles_manual_override_state_check
      CHECK (manual_override_state IS NULL OR manual_override_state IN ('open', 'closed'));
  END IF;
END $$;

-- 1B. Evaluate merchant operating hours in Asia/Bangkok (UTC+7), matching MerchantHoursService parity
CREATE OR REPLACE FUNCTION public.fn_eval_merchant_schedule_bkk(
  p_merchant_id bigint,
  p_now timestamptz DEFAULT now()
)
RETURNS TABLE(is_within_hours boolean, window_key text)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_bkk timestamp := timezone('Asia/Bangkok', COALESCE(p_now, now()));
  v_date_key text := to_char(v_bkk, 'YYYY-MM-DD');
  v_dow smallint := EXTRACT(DOW FROM v_bkk)::smallint;
  v_prev_dow smallint := ((EXTRACT(DOW FROM v_bkk)::integer + 6) % 7)::smallint;
  v_now_min integer := (EXTRACT(HOUR FROM v_bkk)::integer * 60) + EXTRACT(MINUTE FROM v_bkk)::integer;

  v_y_is_open boolean := true;
  v_y_open time := '08:00:00'::time;
  v_y_close time := '17:00:00'::time;
  v_y_open_min integer;
  v_y_close_min integer;
  v_y_range text;

  v_t_is_open boolean := true;
  v_t_open time := '08:00:00'::time;
  v_t_close time := '17:00:00'::time;
  v_t_open_min integer;
  v_t_close_min integer;
  v_t_open_hhmm text;
  v_t_close_hhmm text;
  v_t_range text;
BEGIN
  -- 1. Check overnight spillover from yesterday (e.g. 18:00 - 02:00 at 01:15)
  SELECT mh.is_open, mh.open_time, mh.close_time
    INTO v_y_is_open, v_y_open, v_y_close
  FROM public.merchant_hours mh
  WHERE mh.merchant_id = p_merchant_id AND mh.weekday = v_prev_dow
  LIMIT 1;
  IF NOT FOUND THEN
    v_y_is_open := true;
    v_y_open := '08:00:00'::time;
    v_y_close := '17:00:00'::time;
  END IF;

  v_y_open_min := (EXTRACT(HOUR FROM v_y_open)::integer * 60) + EXTRACT(MINUTE FROM v_y_open)::integer;
  v_y_close_min := (EXTRACT(HOUR FROM v_y_close)::integer * 60) + EXTRACT(MINUTE FROM v_y_close)::integer;
  IF COALESCE(v_y_is_open, true) AND v_y_open_min > v_y_close_min AND v_now_min < v_y_close_min THEN
    v_y_range := to_char(v_y_open, 'HH24:MI') || ' - ' || to_char(v_y_close, 'HH24:MI');
    RETURN QUERY SELECT true, v_date_key || ':overnight_prev:' || v_y_range;
    RETURN;
  END IF;

  -- 2. Today schedule (default missing weekday row to open 08:00-17:00 matching app defaults)
  SELECT mh.is_open, mh.open_time, mh.close_time
    INTO v_t_is_open, v_t_open, v_t_close
  FROM public.merchant_hours mh
  WHERE mh.merchant_id = p_merchant_id AND mh.weekday = v_dow
  LIMIT 1;
  IF NOT FOUND THEN
    v_t_is_open := true;
    v_t_open := '08:00:00'::time;
    v_t_close := '17:00:00'::time;
  END IF;

  IF NOT COALESCE(v_t_is_open, true) THEN
    RETURN QUERY SELECT false, v_date_key || ':day_off';
    RETURN;
  END IF;

  v_t_open_min := (EXTRACT(HOUR FROM v_t_open)::integer * 60) + EXTRACT(MINUTE FROM v_t_open)::integer;
  v_t_close_min := (EXTRACT(HOUR FROM v_t_close)::integer * 60) + EXTRACT(MINUTE FROM v_t_close)::integer;
  v_t_open_hhmm := to_char(v_t_open, 'HH24:MI');
  v_t_close_hhmm := to_char(v_t_close, 'HH24:MI');
  v_t_range := v_t_open_hhmm || ' - ' || v_t_close_hhmm;

  IF v_t_open_min < v_t_close_min THEN
    IF v_now_min >= v_t_open_min AND v_now_min < v_t_close_min THEN
      RETURN QUERY SELECT true, v_date_key || ':open:' || v_t_range;
      RETURN;
    END IF;
  ELSIF v_t_open_min > v_t_close_min THEN
    IF v_now_min >= v_t_open_min THEN
      RETURN QUERY SELECT true, v_date_key || ':open:' || v_t_range;
      RETURN;
    END IF;
  ELSE
    -- Equal open/close (e.g. 00:00 - 00:00) = open 24h
    RETURN QUERY SELECT true, v_date_key || ':open:' || v_t_range;
    RETURN;
  END IF;

  IF v_now_min < v_t_open_min THEN
    RETURN QUERY SELECT false, v_date_key || ':closed:before_' || v_t_open_hhmm;
  ELSE
    RETURN QUERY SELECT false, v_date_key || ':closed:after_' || v_t_close_hhmm;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_eval_merchant_schedule_bkk(bigint, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_eval_merchant_schedule_bkk(bigint, timestamptz) TO authenticated;

-- 1C. Effective open state considering current-window manual override
CREATE OR REPLACE FUNCTION public.fn_effective_merchant_is_open(
  p_merchant_id bigint,
  p_is_open boolean,
  p_override_state text,
  p_override_window text,
  p_now timestamptz DEFAULT now()
)
RETURNS boolean
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_eval record;
BEGIN
  SELECT * INTO v_eval FROM public.fn_eval_merchant_schedule_bkk(p_merchant_id, p_now) LIMIT 1;
  IF p_override_window IS NOT NULL AND p_override_window = v_eval.window_key THEN
    IF p_override_state = 'closed' THEN
      RETURN false;
    ELSIF p_override_state = 'open' THEN
      RETURN true;
    END IF;
  END IF;
  RETURN COALESCE(v_eval.is_within_hours, COALESCE(p_is_open, false));
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_effective_merchant_is_open(bigint, boolean, text, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_effective_merchant_is_open(bigint, boolean, text, text, timestamptz) TO authenticated;

-- 1D. Upgrade fn_merchant_set_open(boolean) to store window-scoped manual override on server
CREATE OR REPLACE FUNCTION public.fn_merchant_set_open(p_is_open boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_id bigint;
  v_verified boolean;
  v_eval record;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบ';
  END IF;
  IF public.fn_my_role() <> 'merchant'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะบัญชีร้านค้าเท่านั้นที่เปลี่ยนสถานะร้านได้';
  END IF;
  v_user_id := public.fn_my_user_id();
  IF v_user_id IS NULL THEN
    RAISE EXCEPTION 'ไม่พบบัญชีผู้ใช้';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.users u
    WHERE u.id = v_user_id AND u.status = 'active'::public.user_status
  ) THEN
    RAISE EXCEPTION 'บัญชีร้านค้ายังไม่ได้รับอนุมัติหรือไม่ได้เปิดใช้งาน';
  END IF;
  SELECT m.is_verified INTO v_verified
  FROM public.merchant_profiles m WHERE m.user_id = v_user_id;
  IF COALESCE(v_verified, false) = false THEN
    RAISE EXCEPTION 'ร้านค้ายังไม่ได้รับการอนุมัติ';
  END IF;

  SELECT * INTO v_eval FROM public.fn_eval_merchant_schedule_bkk(v_user_id, now()) LIMIT 1;

  IF p_is_open = COALESCE(v_eval.is_within_hours, false) THEN
    UPDATE public.merchant_profiles
    SET is_open = p_is_open,
        manual_override_state = NULL,
        manual_override_window_key = NULL
    WHERE user_id = v_user_id;
  ELSE
    UPDATE public.merchant_profiles
    SET is_open = p_is_open,
        manual_override_state = CASE WHEN p_is_open THEN 'open' ELSE 'closed' END,
        manual_override_window_key = v_eval.window_key
    WHERE user_id = v_user_id;
  END IF;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบข้อมูลร้านค้า';
  END IF;
  RETURN p_is_open;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_merchant_set_open(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_merchant_set_open(boolean) TO authenticated;

-- 1E. Sync merchant_profiles.is_open from schedule (cron + trigger internal only)
CREATE OR REPLACE FUNCTION public.fn_sync_merchants_scheduled_open(p_merchant_id bigint DEFAULT NULL)
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_rec record;
  v_eval record;
  v_target_open boolean;
  v_next_state text;
  v_next_window text;
  v_updated integer := 0;
BEGIN
  FOR v_rec IN
    SELECT mp.user_id, mp.is_open, mp.manual_override_state, mp.manual_override_window_key
    FROM public.merchant_profiles mp
    WHERE mp.is_verified = true
      AND (p_merchant_id IS NULL OR mp.user_id = p_merchant_id)
  LOOP
    SELECT * INTO v_eval FROM public.fn_eval_merchant_schedule_bkk(v_rec.user_id, now()) LIMIT 1;

    IF v_rec.manual_override_window_key IS NOT NULL AND v_rec.manual_override_window_key = v_eval.window_key THEN
      v_next_state := v_rec.manual_override_state;
      v_next_window := v_rec.manual_override_window_key;
      v_target_open := (v_rec.manual_override_state = 'open');
    ELSE
      v_next_state := NULL;
      v_next_window := NULL;
      v_target_open := COALESCE(v_eval.is_within_hours, false);
    END IF;

    IF v_rec.is_open IS DISTINCT FROM v_target_open
       OR v_rec.manual_override_state IS DISTINCT FROM v_next_state
       OR v_rec.manual_override_window_key IS DISTINCT FROM v_next_window THEN
      UPDATE public.merchant_profiles
      SET is_open = v_target_open,
          manual_override_state = v_next_state,
          manual_override_window_key = v_next_window
      WHERE user_id = v_rec.user_id;
      v_updated := v_updated + 1;
    END IF;
  END LOOP;

  RETURN v_updated;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_sync_merchants_scheduled_open(bigint) FROM PUBLIC, anon, authenticated;

-- 1F. Trigger on merchant_hours to clear stale override and sync is_open immediately when hours change
CREATE OR REPLACE FUNCTION public.fn_trg_merchant_hours_sync_open()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_mid bigint := COALESCE(NEW.merchant_id, OLD.merchant_id);
BEGIN
  IF v_mid IS NOT NULL THEN
    UPDATE public.merchant_profiles
    SET manual_override_state = NULL,
        manual_override_window_key = NULL
    WHERE user_id = v_mid;
    PERFORM public.fn_sync_merchants_scheduled_open(v_mid);
  END IF;
  RETURN COALESCE(NEW, OLD);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_merchant_hours_sync_open() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_merchant_hours_sync_open ON public.merchant_hours;
CREATE TRIGGER trg_merchant_hours_sync_open
  AFTER INSERT OR UPDATE OR DELETE ON public.merchant_hours
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_trg_merchant_hours_sync_open();

-- 1G. Schedule 5-min pg_cron sync so merchant_profiles.is_open stays up-to-date even when app is closed
DO $$
DECLARE
  v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id FROM cron.job WHERE jobname = 'dumri-sync-merchant-hours' LIMIT 1;
  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;
  PERFORM cron.schedule(
    'dumri-sync-merchant-hours',
    '*/5 * * * *',
    $cron$SELECT public.fn_sync_merchants_scheduled_open();$cron$
  );
END $$;

-- Sync all verified merchants immediately upon migration
SELECT public.fn_sync_merchants_scheduled_open();

-- 1H. Upgrade public directory RPCs to expose real-time effective is_open (preserving exact signatures & grants)
CREATE OR REPLACE FUNCTION public.fn_list_public_merchants(p_limit integer DEFAULT 50, p_only_open boolean DEFAULT false)
RETURNS TABLE(user_id bigint, shop_name character varying, shop_slug character varying, category character varying, description text, phone character varying, address_text text, lat numeric, lng numeric, zone_id bigint, cover_url text, storefront_image_url text, is_open boolean, is_verified boolean, prep_time_min integer, rating_avg numeric, rating_count integer, vat_enabled boolean, vat_rate numeric, vat_mode text, tax_id text, tax_registered_name text, tax_branch_code text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH evaluated AS (
    SELECT
      mp.user_id, mp.shop_name, mp.shop_slug, mp.category, mp.description,
      mp.phone, mp.address_text, mp.lat, mp.lng, mp.zone_id,
      mp.cover_url, mp.storefront_image_url,
      public.fn_effective_merchant_is_open(mp.user_id, mp.is_open, mp.manual_override_state, mp.manual_override_window_key) AS eff_is_open,
      mp.is_verified,
      mp.prep_time_min, mp.rating_avg, mp.rating_count,
      mp.vat_enabled, mp.vat_rate, mp.vat_mode,
      mp.tax_id, mp.tax_registered_name, mp.tax_branch_code
    FROM public.merchant_profiles mp
    WHERE mp.is_verified = true
      AND COALESCE(mp.business_type, 'food') = 'food'
  )
  SELECT
    e.user_id, e.shop_name, e.shop_slug, e.category, e.description,
    e.phone, e.address_text, e.lat, e.lng, e.zone_id,
    e.cover_url, e.storefront_image_url, e.eff_is_open AS is_open, e.is_verified,
    e.prep_time_min, e.rating_avg, e.rating_count,
    e.vat_enabled, e.vat_rate, e.vat_mode,
    e.tax_id, e.tax_registered_name, e.tax_branch_code
  FROM evaluated e
  WHERE (NOT COALESCE(p_only_open, false) OR e.eff_is_open = true)
  ORDER BY e.eff_is_open DESC, e.rating_avg DESC NULLS LAST, e.user_id ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
$function$;

REVOKE ALL ON FUNCTION public.fn_list_public_merchants(integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_list_public_merchants(integer, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_get_public_merchant(p_merchant_id bigint)
RETURNS TABLE(user_id bigint, shop_name character varying, shop_slug character varying, category character varying, description text, phone character varying, address_text text, lat numeric, lng numeric, zone_id bigint, cover_url text, storefront_image_url text, is_open boolean, is_verified boolean, prep_time_min integer, rating_avg numeric, rating_count integer, vat_enabled boolean, vat_rate numeric, vat_mode text, tax_id text, tax_registered_name text, tax_branch_code text)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT
    mp.user_id, mp.shop_name, mp.shop_slug, mp.category, mp.description,
    mp.phone, mp.address_text, mp.lat, mp.lng, mp.zone_id,
    mp.cover_url, mp.storefront_image_url,
    public.fn_effective_merchant_is_open(mp.user_id, mp.is_open, mp.manual_override_state, mp.manual_override_window_key) AS is_open,
    mp.is_verified,
    mp.prep_time_min, mp.rating_avg, mp.rating_count,
    mp.vat_enabled, mp.vat_rate, mp.vat_mode,
    mp.tax_id, mp.tax_registered_name, mp.tax_branch_code
  FROM public.merchant_profiles mp
  WHERE mp.user_id = p_merchant_id
    AND (mp.is_verified = true OR mp.user_id = public.fn_my_user_id() OR public.fn_my_role() = 'admin'::public.user_role)
  LIMIT 1;
$function$;

REVOKE ALL ON FUNCTION public.fn_get_public_merchant(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_public_merchant(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_place_food_order_v2(p_merchant_id bigint, p_address_id bigint, p_items jsonb, p_payment_method payment_method, p_note text DEFAULT NULL::text, p_delivery_mode text DEFAULT 'delivery'::text, p_drop_lat numeric DEFAULT NULL::numeric, p_drop_lng numeric DEFAULT NULL::numeric, p_drop_address text DEFAULT NULL::text, p_drop_detail text DEFAULT NULL::text, p_contact_phone text DEFAULT NULL::text, p_scheduled_for timestamp with time zone DEFAULT NULL::timestamp with time zone)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_cust BIGINT := public.fn_uid();
  v_user_phone TEXT;
  v_is_blacklisted BOOLEAN := false;
  v_norm_user_phone TEXT;
  v_norm_addr_phone TEXT;
  v_ban public.banned_phones%ROWTYPE;
  m public.merchant_profiles%ROWTYPE;
  a public.addresses%ROWTYPE;
  v_is_pickup BOOLEAN := (lower(COALESCE(p_delivery_mode, 'delivery')) = 'pickup');
  v_is_scheduled BOOLEAN := (p_scheduled_for IS NOT NULL);
  v_merchant_alert_at TIMESTAMPTZ := NULL;
  v_rider_dispatch_at TIMESTAMPTZ := NULL;
  v_drop_lat NUMERIC;
  v_drop_lng NUMERIC;
  v_drop_addr TEXT;
  v_drop_detail TEXT;
  v_contact_phone TEXT;
  v_dist NUMERIC := 0;
  v_fee INTEGER := 0;
  v_sub NUMERIC;
  v_promo record;
  v_promo_id BIGINT := NULL;
  v_promo_discount NUMERIC := 0;
  v_promo_title TEXT := NULL;
  v_promo_gift TEXT := NULL;
  v_net_sub NUMERIC;
  v_final_note TEXT;
  v_pre_vat NUMERIC;
  v_vat_amt NUMERIC := 0;
  v_food_total NUMERIC;
  v_pf INTEGER;
  v_gp NUMERIC;
  v_gp_amt NUMERIC;
  v_ver INTEGER;
  v_total NUMERIC;
  v_status public.order_status;
  v_order_id BIGINT;
  v_oi_id BIGINT;
  it JSONB;
  v_price NUMERIC;
  v_name VARCHAR;
  v_qty INTEGER;
  v_extra NUMERIC;
  v_stock_payload JSONB;
  v_stock_res JSONB;
BEGIN
  IF auth.uid() IS NULL OR v_cust IS NULL THEN RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501'; END IF;
  SELECT u.phone INTO v_user_phone FROM public.users u WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;
  IF NOT FOUND THEN RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501'; END IF;
  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted FROM public.customer_profiles cp WHERE cp.user_id = v_cust;
  IF v_is_blacklisted THEN RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การสั่งซื้อ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501'; END IF;
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า' USING ERRCODE = '22023'; END IF;
  IF p_payment_method = 'card'::public.payment_method THEN RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์'; END IF;
  IF v_is_pickup AND p_payment_method = 'cash'::public.payment_method THEN RAISE EXCEPTION 'ออเดอร์รับเองที่ร้านต้องชำระผ่านพร้อมเพย์ QR ล่วงหน้าเท่านั้น'; END IF;
  IF v_is_scheduled THEN
    IF p_scheduled_for < now() + INTERVAL '55 minutes' THEN RAISE EXCEPTION 'กรุณาเลือกเวลาสั่งล่วงหน้าอย่างน้อย 60 นาทีจากเวลาปัจจุบัน' USING ERRCODE = '22023'; END IF;
    IF p_scheduled_for > now() + INTERVAL '72 hours' THEN RAISE EXCEPTION 'สามารถสั่งล่วงหน้าได้สูงสุดไม่เกิน 72 ชั่วโมง' USING ERRCODE = '22023'; END IF;
    v_rider_dispatch_at := p_scheduled_for - INTERVAL '40 minutes';
    v_merchant_alert_at := p_scheduled_for - INTERVAL '55 minutes';
  END IF;
  SELECT * INTO m FROM public.merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND OR NOT m.is_verified THEN RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน'; END IF;
  IF NOT public.fn_effective_merchant_is_open(m.user_id, m.is_open, m.manual_override_state, m.manual_override_window_key) AND NOT v_is_scheduled THEN RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ ไม่สามารถสั่งซื้อได้'; END IF;
  IF v_is_pickup THEN
    v_drop_lat := m.lat; v_drop_lng := m.lng;
    v_drop_addr := 'รับอาหารเองที่ร้าน: ' || COALESCE(m.shop_name, '');
    v_drop_detail := NULL;
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  ELSIF p_address_id IS NOT NULL AND p_address_id > 0 AND p_address_id <> 999999 THEN
    SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
    IF FOUND THEN
      v_drop_lat := a.lat; v_drop_lng := a.lng; v_drop_addr := a.address_text; v_drop_detail := a.detail;
      v_contact_phone := COALESCE(NULLIF(btrim(a.contact_phone), ''), NULLIF(btrim(p_contact_phone), ''), v_user_phone);
    END IF;
  END IF;
  IF v_drop_lat IS NULL OR v_drop_lng IS NULL THEN
    IF p_drop_lat IS NULL OR p_drop_lng IS NULL THEN RAISE EXCEPTION 'กรุณาระบุตำแหน่งหรือที่อยู่จัดส่งก่อนยืนยันคำสั่งซื้อ' USING ERRCODE = '22023'; END IF;
    v_drop_lat := p_drop_lat; v_drop_lng := p_drop_lng;
    v_drop_addr := COALESCE(NULLIF(btrim(p_drop_address), ''), 'ตำแหน่งจัดส่ง GPS ปัจจุบัน');
    v_drop_detail := NULLIF(btrim(COALESCE(p_drop_detail, '')), '');
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  END IF;
  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := public.fn_normalize_thai_phone(v_contact_phone);
  SELECT * INTO v_ban FROM public.banned_phones bp
   WHERE bp.is_banned = true
     AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
       OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)) LIMIT 1;
  IF FOUND THEN RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone USING ERRCODE = '42501'; END IF;
  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));
  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'menu_item_id', (elem->>'item_id')::bigint,
    'qty', GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::integer, 1)))
  )), '[]'::jsonb) INTO v_stock_payload
  FROM jsonb_array_elements(p_items) AS elem
  WHERE (elem->>'item_id') ~ '^[0-9]+$'
    AND EXISTS (SELECT 1 FROM public.menu_items mi WHERE mi.id = (elem->>'item_id')::bigint AND mi.merchant_id = p_merchant_id);
  v_stock_res := public.fn_deduct_menu_item_stock(v_stock_payload);
  IF COALESCE((v_stock_res->>'ok')::boolean, false) = false THEN
    RAISE EXCEPTION '%', COALESCE(v_stock_res->>'message', 'สินค้าในร้านมีจำนวนไม่เพียงพอ') USING ERRCODE = '22023';
  END IF;
  v_ver := COALESCE((SELECT value::INTEGER FROM public.app_settings WHERE key = 'pricing_version'), 1);
  IF NOT v_is_pickup THEN
    v_dist := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist > 25 THEN RAISE EXCEPTION 'อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม. — ระยะจริง % กม.) กรุณาปักหมุดภายในระยะ 25 กม. หรือเปลี่ยนเป็นรับเองที่ร้าน', v_dist USING ERRCODE = '22023'; END IF;
    v_fee := public.fn_delivery_fee(v_dist, v_ver);
  END IF;
  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);
  SELECT * INTO v_promo FROM public.fn_calc_merchant_promo_discount(p_merchant_id, p_items, v_sub) LIMIT 1;
  IF FOUND THEN
    v_promo_id := v_promo.promotion_id;
    v_promo_discount := LEAST(v_sub, GREATEST(0, ROUND(COALESCE(v_promo.discount_amount, 0), 2)));
    v_promo_title := v_promo.promo_title;
    v_promo_gift := v_promo.free_item_name;
  END IF;
  v_net_sub := ROUND(GREATEST(0, v_sub - v_promo_discount), 2);
  v_pf := public.fn_platform_fee(v_net_sub);
  IF COALESCE(m.vat_enabled, false) = true AND COALESCE(m.vat_rate, 0) > 0 THEN
    IF COALESCE(m.vat_mode, 'exclusive') = 'inclusive' THEN
      v_pre_vat := ROUND(v_net_sub / (1 + (m.vat_rate / 100.0)), 2);
      v_vat_amt := ROUND(v_net_sub - v_pre_vat, 2);
      v_food_total := v_net_sub;
    ELSE
      v_pre_vat := v_net_sub;
      v_vat_amt := ROUND(v_net_sub * (m.vat_rate / 100.0), 2);
      v_food_total := ROUND(v_net_sub + v_vat_amt, 2);
    END IF;
  ELSE
    v_pre_vat := v_net_sub; v_vat_amt := 0; v_food_total := v_net_sub;
  END IF;
  v_total := ROUND(v_food_total + v_fee + v_pf, 2);
  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_total > 500 THEN RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์หรือโอนเงิน'; END IF;
    IF EXISTS (SELECT 1 FROM public.banned_phones bp WHERE bp.cash_restricted = true AND ((v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone) OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone))) THEN
      RAISE EXCEPTION 'เบอร์โทรนี้ได้รับการปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น ไม่สามารถสั่งแบบเงินสดได้';
    END IF;
  END IF;
  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
  v_status := CASE WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status ELSE 'pending_payment'::public.order_status END;
  v_final_note := NULLIF(trim(COALESCE(p_note, '')), '');
  IF v_promo_gift IS NOT NULL THEN
    v_final_note := CASE WHEN v_final_note IS NULL THEN '[🎁 โปรแถมฟรี: ' || v_promo_gift || ']' ELSE v_final_note || E'\n[🎁 โปรแถมฟรี: ' || v_promo_gift || ']' END;
  END IF;
  INSERT INTO public.orders (
    customer_id, merchant_id, service_type, delivery_mode, status,
    pickup_lat, pickup_lng, pickup_address, drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee, total_amount, gp_percent, gp_amount,
    merchant_payout, rider_payout, payment_method, payment_status, note,
    vat_enabled, vat_rate, vat_mode, pre_vat_subtotal, vat_amount,
    merchant_tax_id, merchant_tax_name, merchant_tax_branch,
    is_scheduled, scheduled_for, merchant_alert_at, rider_dispatch_at,
    merchant_promotion_id, merchant_discount_amount, merchant_promotion_title, merchant_free_item_name
  ) VALUES (
    v_cust, p_merchant_id, 'food', CASE WHEN v_is_pickup THEN 'pickup' ELSE 'delivery' END, v_status,
    m.lat, m.lng, m.address_text, v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
    v_dist, v_ver, v_fee, v_net_sub, v_pf, v_total, v_gp, v_gp_amt,
    ROUND(v_food_total - v_gp_amt, 2), v_fee, p_payment_method, 'unpaid'::public.payment_status, v_final_note,
    COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
    v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code,
    v_is_scheduled, p_scheduled_for, v_merchant_alert_at, v_rider_dispatch_at,
    v_promo_id, v_promo_discount, v_promo_title, v_promo_gift
  ) RETURNING id INTO v_order_id;
  IF v_promo_id IS NOT NULL THEN
    PERFORM set_config('dumri.allow_promo_counter_update', '1', true);
    UPDATE public.merchant_promotions SET order_used_count = order_used_count + 1 WHERE id = v_promo_id;
  END IF;
  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name, mi.price INTO v_name, v_price FROM public.menu_items mi WHERE mi.id = (it->>'item_id')::BIGINT AND mi.merchant_id = p_merchant_id;
    IF NOT FOUND THEN RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า'; END IF;
    v_qty := GREATEST(1, LEAST(99, COALESCE((it->>'quantity')::INTEGER, 1)));
    SELECT COALESCE(SUM(o.extra_price), 0) INTO v_extra FROM public.options o JOIN public.option_groups og ON og.id = o.group_id
     WHERE og.item_id = (it->>'item_id')::BIGINT AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
    INSERT INTO public.order_items (order_id, item_id, item_name, unit_price, quantity, line_total, note)
    VALUES (v_order_id, (it->>'item_id')::BIGINT, v_name, v_price, v_qty, ROUND((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', '')) RETURNING id INTO v_oi_id;
    INSERT INTO public.order_item_options (order_item_id, option_name, extra_price)
    SELECT v_oi_id, o.name, o.extra_price FROM public.options o JOIN public.option_groups og ON og.id = o.group_id
     WHERE og.item_id = (it->>'item_id')::BIGINT AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
  END LOOP;
  -- Notify merchant ONLY once the order is actionable (cash = placed immediately; promptpay stays silent until paid via fn_trg_orders_notify_events)
  IF v_status = 'placed'::public.order_status THEN
    IF v_is_scheduled THEN
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        p_merchant_id,
        'order'::public.notif_type,
        '📅 มีออเดอร์สั่งล่วงหน้าใหม่',
        'นัดรับ ' || to_char(p_scheduled_for AT TIME ZONE 'Asia/Bangkok', 'DD/MM HH24:MI') || ' น. (แจ้งเตรียมก่อน ' || to_char(v_merchant_alert_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') || ' น.) • ฿' || round(v_food_total)::TEXT,
        v_order_id,
        jsonb_build_object('event', 'merchant_new_order_scheduled', 'order_id', v_order_id, 'is_scheduled', true, 'scheduled_for', p_scheduled_for, 'total_amount', v_total, 'subtotal', v_net_sub, 'channel_id', 'dumri-orders-alert-v2', 'target_app_variant', 'merchant')
      );
    ELSE
      INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
      VALUES (
        p_merchant_id,
        'order'::public.notif_type,
        CASE WHEN v_is_pickup THEN 'มีออเดอร์รับเองที่ร้านใหม่' ELSE 'มีออเดอร์ใหม่เข้ามา (เงินสด)' END,
        'ยอดสั่งซื้อ ' || round(v_food_total)::TEXT || ' บาท',
        v_order_id,
        jsonb_build_object('event', 'merchant_new_order_cash', 'order_id', v_order_id, 'total_amount', v_total, 'subtotal', v_net_sub, 'channel_id', 'dumri-orders-alert-v2', 'target_app_variant', 'merchant')
      );
    END IF;
  END IF;
  RETURN v_order_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_place_food_order_v2(bigint, bigint, jsonb, public.payment_method, text, text, numeric, numeric, text, text, text, timestamptz) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_place_food_order_v2(bigint, bigint, jsonb, public.payment_method, text, text, numeric, numeric, text, text, text, timestamptz) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_submit_payment(p_order_id bigint, p_method payment_method, p_slip_url text, p_slip_hash text, p_bank_trans_ref text)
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

  -- Notify active admins immediately when a PromptPay slip waits for manual review
  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  SELECT
    u.id,
    'payment'::public.notif_type,
    '🧾 มีสลิปรอตรวจสอบยอด',
    'ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text) || ' ยอด ฿' || round(v_amount)::text || ' รอแอดมินยืนยันสลิป',
    p_order_id,
    jsonb_build_object(
      'event', 'admin_pending_slip',
      'order_id', p_order_id,
      'payment_id', v_payment_id,
      'amount', v_amount,
      'target_app_variant', 'admin'
    )
  FROM public.users u
  JOIN public.admin_profiles ap ON ap.user_id = u.id
  WHERE u.role = 'admin'::public.user_role
    AND u.status = 'active'::public.user_status
    AND ap.is_active = true
    AND ap.admin_level IN ('owner', 'super_admin', 'finance', 'support')
  ORDER BY u.id ASC
  LIMIT 10;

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
