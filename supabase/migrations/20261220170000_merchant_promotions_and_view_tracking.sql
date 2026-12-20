-- DUMRI Option 1: Merchant-Funded Promotions on Live Supabase + Accurate View Tracking
-- + Server-Authoritative Auto-Discount in fn_place_food_order_v2 (100% Rider Delivery Fee Intact)
-- + 30-Day View Log Retention inside fn_run_daily_db_maintenance()

-- 1. merchant_promotions table
CREATE TABLE IF NOT EXISTS public.merchant_promotions (
  id bigserial PRIMARY KEY,
  merchant_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  title text NOT NULL,
  description text NOT NULL DEFAULT '',
  promo_type text NOT NULL CHECK (
    promo_type IN (
      'item_special_price',
      'min_spend_discount',
      'percent_discount',
      'fixed_discount',
      'buy_x_get_free'
    )
  ),
  discount_value numeric(10,2) NOT NULL DEFAULT 0 CHECK (discount_value >= 0),
  min_order_amount numeric(10,2) NOT NULL DEFAULT 0 CHECK (min_order_amount >= 0),
  target_menu_ids bigint[] NOT NULL DEFAULT '{}'::bigint[],
  free_item_name text,
  is_active boolean NOT NULL DEFAULT true,
  starts_at timestamptz,
  ends_at timestamptz,
  view_count integer NOT NULL DEFAULT 0,
  unique_viewer_count integer NOT NULL DEFAULT 0,
  order_used_count integer NOT NULL DEFAULT 0,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_merchant_promotions_merchant_active
  ON public.merchant_promotions (merchant_id, is_active, created_at DESC);

ALTER TABLE public.merchant_promotions ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='merchant_promotions' AND policyname='Anyone reads active merchant promotions') THEN
    CREATE POLICY "Anyone reads active merchant promotions"
      ON public.merchant_promotions FOR SELECT
      USING (
        is_active = true
        AND (starts_at IS NULL OR starts_at <= now())
        AND (ends_at IS NULL OR ends_at >= now())
      );
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='merchant_promotions' AND policyname='Merchants read own promotions') THEN
    CREATE POLICY "Merchants read own promotions"
      ON public.merchant_promotions FOR SELECT TO authenticated
      USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='merchant_promotions' AND policyname='Merchants insert own promotions') THEN
    CREATE POLICY "Merchants insert own promotions"
      ON public.merchant_promotions FOR INSERT TO authenticated
      WITH CHECK (merchant_id = public.fn_my_user_id() AND public.fn_my_role() = 'merchant'::public.user_role);
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='merchant_promotions' AND policyname='Merchants update own promotions') THEN
    CREATE POLICY "Merchants update own promotions"
      ON public.merchant_promotions FOR UPDATE TO authenticated
      USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin())
      WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_policies WHERE schemaname='public' AND tablename='merchant_promotions' AND policyname='Merchants delete own promotions') THEN
    CREATE POLICY "Merchants delete own promotions"
      ON public.merchant_promotions FOR DELETE TO authenticated
      USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
  END IF;
END $$;

-- Protect analytics counters from direct client tampering
CREATE OR REPLACE FUNCTION public.fn_guard_merchant_promo_counters()
RETURNS trigger
LANGUAGE plpgsql
SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF COALESCE(current_setting('dumri.allow_promo_counter_update', true), '') <> '1' THEN
      NEW.view_count := 0;
      NEW.unique_viewer_count := 0;
      NEW.order_used_count := 0;
    END IF;
  ELSIF TG_OP = 'UPDATE' THEN
    IF COALESCE(current_setting('dumri.allow_promo_counter_update', true), '') <> '1' THEN
      NEW.view_count := OLD.view_count;
      NEW.unique_viewer_count := OLD.unique_viewer_count;
      NEW.order_used_count := OLD.order_used_count;
    END IF;
    NEW.updated_at := now();
  END IF;
  RETURN NEW;
END;
$function$;

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_trigger WHERE tgname = 'trg_guard_merchant_promo_counters') THEN
    CREATE TRIGGER trg_guard_merchant_promo_counters
      BEFORE INSERT OR UPDATE ON public.merchant_promotions
      FOR EACH ROW EXECUTE FUNCTION public.fn_guard_merchant_promo_counters();
  END IF;
END $$;

-- 2. Daily view deduplication/audit table (auto-pruned after 30 days)
CREATE TABLE IF NOT EXISTS public.merchant_promotion_views (
  id bigserial PRIMARY KEY,
  promotion_id bigint NOT NULL REFERENCES public.merchant_promotions(id) ON DELETE CASCADE,
  merchant_id bigint NOT NULL,
  viewer_user_id bigint NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  view_date_bkk date NOT NULL DEFAULT ((now() AT TIME ZONE 'Asia/Bangkok')::date),
  tap_count integer NOT NULL DEFAULT 1,
  last_viewed_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (promotion_id, viewer_user_id, view_date_bkk)
);

CREATE INDEX IF NOT EXISTS idx_merchant_promo_views_date
  ON public.merchant_promotion_views (view_date_bkk);
CREATE INDEX IF NOT EXISTS idx_merchant_promo_views_promo_viewer
  ON public.merchant_promotion_views (promotion_id, viewer_user_id);

ALTER TABLE public.merchant_promotion_views ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.merchant_promotion_views FROM PUBLIC, anon, authenticated;

-- 3. Order columns for merchant-funded promotion auditability
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS merchant_promotion_id bigint REFERENCES public.merchant_promotions(id) ON DELETE SET NULL;
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS merchant_discount_amount numeric(10,2) NOT NULL DEFAULT 0;
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS merchant_promotion_title text;
ALTER TABLE public.orders
  ADD COLUMN IF NOT EXISTS merchant_free_item_name text;

-- 4. RPC: Track promotion view (anti-self-view + 30s throttle)
CREATE OR REPLACE FUNCTION public.fn_track_promotion_view(p_promotion_id bigint)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_uid bigint := public.fn_uid();
  v_promo public.merchant_promotions%ROWTYPE;
  v_today date := (now() AT TIME ZONE 'Asia/Bangkok')::date;
  v_last_view timestamptz;
  v_seen_before boolean := false;
  v_views integer := 0;
  v_uniques integer := 0;
BEGIN
  IF v_uid IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'skipped', 'unauthenticated');
  END IF;

  SELECT * INTO v_promo
    FROM public.merchant_promotions
   WHERE id = p_promotion_id
     AND is_active = true
     AND (starts_at IS NULL OR starts_at <= now())
     AND (ends_at IS NULL OR ends_at >= now());

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'skipped', 'inactive');
  END IF;

  IF v_uid = v_promo.merchant_id THEN
    RETURN jsonb_build_object(
      'ok', true,
      'skipped', 'self_view',
      'view_count', v_promo.view_count,
      'unique_viewer_count', v_promo.unique_viewer_count
    );
  END IF;

  SELECT last_viewed_at INTO v_last_view
    FROM public.merchant_promotion_views
   WHERE promotion_id = p_promotion_id
     AND viewer_user_id = v_uid
     AND view_date_bkk = v_today;

  IF v_last_view IS NOT NULL AND v_last_view > now() - interval '30 seconds' THEN
    RETURN jsonb_build_object(
      'ok', true,
      'skipped', 'throttled',
      'view_count', v_promo.view_count,
      'unique_viewer_count', v_promo.unique_viewer_count
    );
  END IF;

  SELECT EXISTS (
    SELECT 1 FROM public.merchant_promotion_views
     WHERE promotion_id = p_promotion_id
       AND viewer_user_id = v_uid
  ) INTO v_seen_before;

  INSERT INTO public.merchant_promotion_views (
    promotion_id, merchant_id, viewer_user_id, view_date_bkk, tap_count, last_viewed_at
  ) VALUES (
    p_promotion_id, v_promo.merchant_id, v_uid, v_today, 1, now()
  )
  ON CONFLICT (promotion_id, viewer_user_id, view_date_bkk) DO UPDATE
    SET tap_count = public.merchant_promotion_views.tap_count + 1,
        last_viewed_at = now();

  PERFORM set_config('dumri.allow_promo_counter_update', '1', true);

  UPDATE public.merchant_promotions
     SET view_count = view_count + 1,
         unique_viewer_count = unique_viewer_count + CASE WHEN v_seen_before THEN 0 ELSE 1 END
   WHERE id = p_promotion_id
   RETURNING view_count, unique_viewer_count INTO v_views, v_uniques;

  RETURN jsonb_build_object(
    'ok', true,
    'view_count', v_views,
    'unique_viewer_count', v_uniques
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_track_promotion_view(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_track_promotion_view(bigint) TO authenticated;

-- 5. RPC: Calculate best merchant-funded promotion discount for cart items
CREATE OR REPLACE FUNCTION public.fn_calc_merchant_promo_discount(
  p_merchant_id bigint,
  p_items jsonb,
  p_subtotal numeric
)
RETURNS TABLE(
  promotion_id bigint,
  discount_amount numeric,
  promo_title text,
  free_item_name text
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_sub numeric := GREATEST(0, COALESCE(p_subtotal, 0));
  v_p public.merchant_promotions%ROWTYPE;
  v_cand_disc numeric;
  v_cand_gift text;
  v_best_id bigint := NULL;
  v_best_disc numeric := 0;
  v_best_title text := NULL;
  v_best_gift text := NULL;
  v_item_disc numeric;
BEGIN
  IF p_merchant_id IS NULL OR v_sub <= 0 THEN
    RETURN;
  END IF;

  FOR v_p IN
    SELECT * FROM public.merchant_promotions
     WHERE merchant_id = p_merchant_id
       AND is_active = true
       AND (starts_at IS NULL OR starts_at <= now())
       AND (ends_at IS NULL OR ends_at >= now())
     ORDER BY created_at DESC, id DESC
  LOOP
    v_cand_disc := 0;
    v_cand_gift := NULL;

    IF v_p.promo_type = 'item_special_price' THEN
      IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' AND COALESCE(array_length(v_p.target_menu_ids, 1), 0) > 0 THEN
        SELECT COALESCE(SUM(
          LEAST(mi.price, GREATEST(0, v_p.discount_value))
          * GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::int, 1)))
        ), 0)
          INTO v_item_disc
          FROM jsonb_array_elements(p_items) AS elem
          JOIN public.menu_items mi
            ON mi.id = (CASE WHEN (elem->>'item_id') ~ '^[0-9]+$' THEN (elem->>'item_id')::bigint ELSE NULL END)
           AND mi.merchant_id = p_merchant_id
         WHERE mi.id = ANY(v_p.target_menu_ids);
        v_cand_disc := LEAST(v_sub, ROUND(COALESCE(v_item_disc, 0), 2));
      END IF;
    ELSIF v_p.promo_type IN ('min_spend_discount', 'fixed_discount') THEN
      IF v_sub >= GREATEST(0, COALESCE(v_p.min_order_amount, 0)) THEN
        v_cand_disc := LEAST(v_sub, ROUND(GREATEST(0, COALESCE(v_p.discount_value, 0)), 2));
      END IF;
    ELSIF v_p.promo_type = 'percent_discount' THEN
      IF v_sub >= GREATEST(0, COALESCE(v_p.min_order_amount, 0)) THEN
        v_cand_disc := LEAST(v_sub, ROUND(v_sub * LEAST(100, GREATEST(0, COALESCE(v_p.discount_value, 0))) / 100.0, 2));
      END IF;
    ELSIF v_p.promo_type = 'buy_x_get_free' THEN
      IF v_sub >= GREATEST(0, COALESCE(v_p.min_order_amount, 0)) THEN
        v_cand_gift := NULLIF(btrim(COALESCE(v_p.free_item_name, '')), '');
      END IF;
    END IF;

    IF v_cand_disc > v_best_disc OR (v_best_id IS NULL AND v_cand_gift IS NOT NULL) THEN
      v_best_id := v_p.id;
      v_best_disc := v_cand_disc;
      v_best_title := v_p.title;
      v_best_gift := v_cand_gift;
    END IF;
  END LOOP;

  IF v_best_id IS NOT NULL AND (v_best_disc > 0 OR v_best_gift IS NOT NULL) THEN
    RETURN QUERY SELECT v_best_id, v_best_disc, v_best_title, v_best_gift;
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_calc_merchant_promo_discount(bigint, jsonb, numeric) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_calc_merchant_promo_discount(bigint, jsonb, numeric) TO authenticated;

-- 6. Server-authoritative merchant discount inside fn_place_food_order_v2 (exact 12-param signature preserved)
CREATE OR REPLACE FUNCTION public.fn_place_food_order_v2(
  p_merchant_id bigint,
  p_address_id bigint,
  p_items jsonb,
  p_payment_method payment_method,
  p_note text DEFAULT NULL::text,
  p_delivery_mode text DEFAULT 'delivery'::text,
  p_drop_lat numeric DEFAULT NULL::numeric,
  p_drop_lng numeric DEFAULT NULL::numeric,
  p_drop_address text DEFAULT NULL::text,
  p_drop_detail text DEFAULT NULL::text,
  p_contact_phone text DEFAULT NULL::text,
  p_scheduled_for timestamp with time zone DEFAULT NULL::timestamp with time zone
)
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
  v_has_delivered BOOLEAN := false;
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
  IF auth.uid() IS NULL OR v_cust IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนสั่งซื้อ' USING ERRCODE = '42501';
  END IF;

  SELECT u.phone INTO v_user_phone
  FROM public.users u
  WHERE u.id = v_cust AND u.auth_uid = auth.uid() AND u.status = 'active'::public.user_status;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีลูกค้ายังไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(cp.is_blacklisted, false) INTO v_is_blacklisted
  FROM public.customer_profiles cp
  WHERE cp.user_id = v_cust;

  IF v_is_blacklisted THEN
    RAISE EXCEPTION 'บัญชีนี้ถูกระงับสิทธิ์การสั่งซื้อ กรุณาติดต่อแอดมิน DUMRI' USING ERRCODE = '42501';
  END IF;

  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า' USING ERRCODE = '22023';
  END IF;
  IF p_payment_method = 'card'::public.payment_method THEN
    RAISE EXCEPTION 'การชำระด้วยบัตรยังไม่เปิดให้บริการ กรุณาเลือกโอนเงินหรือพร้อมเพย์';
  END IF;
  IF v_is_pickup AND p_payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ออเดอร์รับเองที่ร้านต้องชำระผ่านพร้อมเพย์ QR ล่วงหน้าเท่านั้น';
  END IF;

  IF v_is_scheduled THEN
    IF p_scheduled_for < now() + INTERVAL '55 minutes' THEN
      RAISE EXCEPTION 'กรุณาเลือกเวลาสั่งล่วงหน้าอย่างน้อย 60 นาทีจากเวลาปัจจุบัน'
        USING ERRCODE = '22023';
    END IF;
    IF p_scheduled_for > now() + INTERVAL '72 hours' THEN
      RAISE EXCEPTION 'สามารถสั่งล่วงหน้าได้สูงสุดไม่เกิน 72 ชั่วโมง'
        USING ERRCODE = '22023';
    END IF;
    v_rider_dispatch_at := p_scheduled_for - INTERVAL '40 minutes';
    v_merchant_alert_at := p_scheduled_for - INTERVAL '55 minutes';
  END IF;

  SELECT * INTO m FROM public.merchant_profiles WHERE user_id = p_merchant_id;
  IF NOT FOUND OR NOT m.is_verified THEN
    RAISE EXCEPTION 'ไม่พบร้านค้าที่ผ่านการยืนยัน';
  END IF;
  IF NOT m.is_open AND NOT v_is_scheduled THEN
    RAISE EXCEPTION 'ขณะนี้ร้านปิดทำการ ไม่สามารถสั่งซื้อได้';
  END IF;

  IF v_is_pickup THEN
    v_drop_lat := m.lat;
    v_drop_lng := m.lng;
    v_drop_addr := 'รับอาหารเองที่ร้าน: ' || COALESCE(m.shop_name, '');
    v_drop_detail := NULL;
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  ELSIF p_address_id IS NOT NULL AND p_address_id > 0 AND p_address_id <> 999999 THEN
    SELECT * INTO a FROM public.addresses WHERE id = p_address_id AND user_id = v_cust;
    IF FOUND THEN
      v_drop_lat := a.lat;
      v_drop_lng := a.lng;
      v_drop_addr := a.address_text;
      v_drop_detail := a.detail;
      v_contact_phone := COALESCE(NULLIF(btrim(a.contact_phone), ''), NULLIF(btrim(p_contact_phone), ''), v_user_phone);
    END IF;
  END IF;

  IF v_drop_lat IS NULL OR v_drop_lng IS NULL THEN
    IF p_drop_lat IS NULL OR p_drop_lng IS NULL THEN
      RAISE EXCEPTION 'กรุณาระบุตำแหน่งหรือที่อยู่จัดส่งก่อนยืนยันคำสั่งซื้อ' USING ERRCODE = '22023';
    END IF;
    v_drop_lat := p_drop_lat;
    v_drop_lng := p_drop_lng;
    v_drop_addr := COALESCE(NULLIF(btrim(p_drop_address), ''), 'ตำแหน่งจัดส่ง GPS ปัจจุบัน');
    v_drop_detail := NULLIF(btrim(COALESCE(p_drop_detail, '')), '');
    v_contact_phone := COALESCE(NULLIF(btrim(p_contact_phone), ''), v_user_phone);
  END IF;

  v_norm_user_phone := public.fn_normalize_thai_phone(v_user_phone);
  v_norm_addr_phone := public.fn_normalize_thai_phone(v_contact_phone);

  SELECT * INTO v_ban
  FROM public.banned_phones bp
  WHERE bp.is_banned = true
    AND (
      (v_norm_user_phone <> '' AND bp.normalized_phone = v_norm_user_phone)
      OR (v_norm_addr_phone <> '' AND bp.normalized_phone = v_norm_addr_phone)
    )
  LIMIT 1;

  IF FOUND THEN
    RAISE EXCEPTION 'เบอร์โทรศัพท์ % ถูกระงับการใช้งาน (กฎข้อ 26) หากต้องการอุทธรณ์กรุณาติดต่อแอดมิน DUMRI', v_ban.display_phone
      USING ERRCODE = '42501';
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext(p_merchant_id::text));

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'menu_item_id', (elem->>'item_id')::bigint,
    'qty', GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::integer, 1)))
  )), '[]'::jsonb)
  INTO v_stock_payload
  FROM jsonb_array_elements(p_items) AS elem
  WHERE (elem->>'item_id') ~ '^[0-9]+$'
    AND EXISTS (
      SELECT 1 FROM public.menu_items mi
      WHERE mi.id = (elem->>'item_id')::bigint AND mi.merchant_id = p_merchant_id
    );

  v_stock_res := public.fn_deduct_menu_item_stock(v_stock_payload);
  IF COALESCE((v_stock_res->>'ok')::boolean, false) = false THEN
    RAISE EXCEPTION '%', COALESCE(v_stock_res->>'message', 'สินค้าในร้านมีจำนวนไม่เพียงพอ')
      USING ERRCODE = '22023';
  END IF;

  v_ver := COALESCE((SELECT value::INTEGER FROM public.app_settings WHERE key = 'pricing_version'), 1);

  IF NOT v_is_pickup THEN
    v_dist := public.fn_distance_km(m.lat, m.lng, v_drop_lat, v_drop_lng);
    IF v_dist > 25 THEN
      RAISE EXCEPTION 'อยู่นอกพื้นที่ให้บริการของร้าน (เกิน 25 กม. — ระยะจริง % กม.) กรุณาปักหมุดภายในระยะ 25 กม. หรือเปลี่ยนเป็นรับเองที่ร้าน', v_dist
        USING ERRCODE = '22023';
    END IF;
    v_fee := public.fn_delivery_fee(v_dist, v_ver);
  END IF;

  v_sub := public.fn_calc_subtotal(p_merchant_id, p_items);

  -- Server-authoritative merchant-funded promotion (100% rider delivery fee intact, GP calculated after discount)
  SELECT * INTO v_promo
    FROM public.fn_calc_merchant_promo_discount(p_merchant_id, p_items, v_sub)
   LIMIT 1;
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
    v_pre_vat := v_net_sub;
    v_vat_amt := 0;
    v_food_total := v_net_sub;
  END IF;

  v_total := ROUND(v_food_total + v_fee + v_pf, 2);

  IF p_payment_method = 'cash'::public.payment_method THEN
    IF v_total > 500 THEN
      RAISE EXCEPTION 'ยอดสั่งซื้อเกิน 500 บาท ไม่อนุญาตให้ชำระด้วยเงินสด กรุณาเลือกพร้อมเพย์หรือโอนเงิน';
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
      RAISE EXCEPTION 'ลูกค้าใหม่ที่ยังไม่เคยมีประวัติสั่งซื้อสำเร็จ บังคับชำระผ่านพร้อมเพย์ QR เท่านั้น';
    END IF;
  END IF;

  v_gp := public.fn_get_merchant_monthly_gp_rate(p_merchant_id, now());
  v_gp_amt := ROUND(v_pre_vat * v_gp / 100.0, 2);
  v_status := CASE
    WHEN p_payment_method = 'cash'::public.payment_method THEN 'placed'::public.order_status
    ELSE 'pending_payment'::public.order_status
  END;

  v_final_note := NULLIF(trim(COALESCE(p_note, '')), '');
  IF v_promo_gift IS NOT NULL THEN
    v_final_note := CASE
      WHEN v_final_note IS NULL THEN '[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
      ELSE v_final_note || E'\n[🎁 โปรแถมฟรี: ' || v_promo_gift || ']'
    END;
  END IF;

  INSERT INTO public.orders (
    customer_id, merchant_id, service_type, delivery_mode, status,
    pickup_lat, pickup_lng, pickup_address,
    drop_lat, drop_lng, drop_address, drop_detail, contact_phone,
    distance_km, pricing_version, delivery_fee, subtotal, platform_fee,
    total_amount, gp_percent, gp_amount, merchant_payout, rider_payout,
    payment_method, payment_status, note,
    vat_enabled, vat_rate, vat_mode, pre_vat_subtotal, vat_amount,
    merchant_tax_id, merchant_tax_name, merchant_tax_branch,
    is_scheduled, scheduled_for, merchant_alert_at, rider_dispatch_at,
    merchant_promotion_id, merchant_discount_amount, merchant_promotion_title, merchant_free_item_name
  ) VALUES (
    v_cust, p_merchant_id, 'food', CASE WHEN v_is_pickup THEN 'pickup' ELSE 'delivery' END, v_status,
    m.lat, m.lng, m.address_text,
    v_drop_lat, v_drop_lng, v_drop_addr, v_drop_detail, v_contact_phone,
    v_dist, v_ver, v_fee, v_net_sub, v_pf,
    v_total, v_gp, v_gp_amt, ROUND(v_food_total - v_gp_amt, 2), v_fee,
    p_payment_method, 'unpaid'::public.payment_status, v_final_note,
    COALESCE(m.vat_enabled, false), COALESCE(m.vat_rate, 0), COALESCE(m.vat_mode, 'exclusive'),
    v_pre_vat, v_vat_amt, m.tax_id, m.tax_registered_name, m.tax_branch_code,
    v_is_scheduled, p_scheduled_for, v_merchant_alert_at, v_rider_dispatch_at,
    v_promo_id, v_promo_discount, v_promo_title, v_promo_gift
  )
  RETURNING id INTO v_order_id;

  IF v_promo_id IS NOT NULL THEN
    PERFORM set_config('dumri.allow_promo_counter_update', '1', true);
    UPDATE public.merchant_promotions
       SET order_used_count = order_used_count + 1
     WHERE id = v_promo_id;
  END IF;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    SELECT mi.name, mi.price INTO v_name, v_price
    FROM public.menu_items mi
    WHERE mi.id = (it->>'item_id')::BIGINT AND mi.merchant_id = p_merchant_id;
    IF NOT FOUND THEN
      RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า';
    END IF;
    v_qty := GREATEST(1, LEAST(99, COALESCE((it->>'quantity')::INTEGER, 1)));
    SELECT COALESCE(SUM(o.extra_price), 0) INTO v_extra
    FROM public.options o
    JOIN public.option_groups og ON og.id = o.group_id
    WHERE og.item_id = (it->>'item_id')::BIGINT
      AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));

    INSERT INTO public.order_items (order_id, item_id, item_name, unit_price, quantity, line_total, note)
    VALUES (v_order_id, (it->>'item_id')::BIGINT, v_name, v_price, v_qty, ROUND((v_price + v_extra) * v_qty, 2), NULLIF(it->>'note', ''))
    RETURNING id INTO v_oi_id;

    INSERT INTO public.order_item_options (order_item_id, option_name, extra_price)
    SELECT v_oi_id, o.name, o.extra_price
    FROM public.options o
    JOIN public.option_groups og ON og.id = o.group_id
    WHERE og.item_id = (it->>'item_id')::BIGINT
      AND o.id IN (SELECT value::BIGINT FROM jsonb_array_elements_text(COALESCE(it->'option_ids', '[]'::jsonb)) AS x(value));
  END LOOP;

  IF v_is_scheduled THEN
    PERFORM public.fn_notify(
      p_merchant_id,
      'order',
      '📅 มีออเดอร์สั่งล่วงหน้าใหม่',
      'นัดรับ ' || to_char(p_scheduled_for AT TIME ZONE 'Asia/Bangkok', 'DD/MM HH24:MI') ||
        ' น. (แจ้งเตรียมก่อน ' || to_char(v_merchant_alert_at AT TIME ZONE 'Asia/Bangkok', 'HH24:MI') ||
        ' น.) • ฿' || round(v_food_total)::TEXT,
      jsonb_build_object(
        'order_id', v_order_id,
        'is_scheduled', true,
        'scheduled_for', p_scheduled_for
      )
    );
  ELSE
    PERFORM public.fn_notify(
      p_merchant_id,
      'order',
      CASE WHEN v_is_pickup THEN 'มีออเดอร์รับเองที่ร้านใหม่' ELSE 'มีออเดอร์ใหม่เข้ามา' END,
      'ยอดสั่งซื้อ ' || round(v_food_total)::TEXT || ' บาท',
      jsonb_build_object('order_id', v_order_id)
    );
  END IF;

  RETURN v_order_id;
END;
$function$;

-- 7. Prune merchant_promotion_views > 30 days inside daily maintenance (counters on merchant_promotions remain intact)
CREATE OR REPLACE FUNCTION public.fn_run_daily_db_maintenance()
RETURNS jsonb LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'pg_catalog', 'public' AS $function$
DECLARE
  v_cron_deleted int := 0;
  v_net_deleted int := 0;
  v_hq_logs_deleted int := 0;
  v_notif_deleted int := 0;
  v_login_attempts_deleted int := 0;
  v_print_jobs_deleted int := 0;
  v_webhook_logs_deleted int := 0;
  v_sos_tracks_deleted int := 0;
  v_laundry_logs_deleted int := 0;
  v_promo_views_deleted int := 0;
BEGIN
  BEGIN
    DELETE FROM cron.job_run_details WHERE start_time < now() - interval '3 days';
    GET DIAGNOSTICS v_cron_deleted = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN v_cron_deleted := -1; END;

  BEGIN
    DELETE FROM net._http_response WHERE created < now() - interval '3 days';
    GET DIAGNOSTICS v_net_deleted = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN v_net_deleted := -1; END;

  DELETE FROM public.hq_autopilot_logs WHERE created_at < now() - interval '7 days';
  GET DIAGNOSTICS v_hq_logs_deleted = ROW_COUNT;

  DELETE FROM public.notifications
   WHERE (COALESCE(is_read, false) = true AND COALESCE(read_at, created_at) < now() - interval '14 days')
      OR created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_notif_deleted = ROW_COUNT;

  DELETE FROM public.auth_login_attempts
   WHERE COALESCE(last_attempt_at, first_failed_at) < now() - interval '14 days';
  GET DIAGNOSTICS v_login_attempts_deleted = ROW_COUNT;

  DELETE FROM public.merchant_print_jobs
   WHERE status IN ('printed', 'completed', 'failed', 'cancelled')
     AND created_at < now() - interval '14 days';
  GET DIAGNOSTICS v_print_jobs_deleted = ROW_COUNT;

  DELETE FROM public.merchant_pos_webhook_logs WHERE created_at < now() - interval '14 days';
  GET DIAGNOSTICS v_webhook_logs_deleted = ROW_COUNT;

  DELETE FROM public.sos_location_tracks t
   WHERE t.recorded_at < now() - interval '14 days'
     AND NOT EXISTS (
       SELECT 1 FROM public.sos_incidents si
        WHERE si.id = t.incident_id
          AND (COALESCE(si.legal_hold, false) = true OR si.status NOT IN ('resolved', 'cancelled'))
     );
  GET DIAGNOSTICS v_sos_tracks_deleted = ROW_COUNT;

  DELETE FROM public.laundry_status_logs l
   WHERE l.created_at < now() - interval '30 days'
     AND EXISTS (
       SELECT 1 FROM public.laundry_orders lo
        WHERE lo.id = l.laundry_order_id
          AND lo.status IN ('completed', 'cancelled')
          AND COALESCE(lo.completed_at, lo.updated_at, lo.created_at) < now() - interval '30 days'
     );
  GET DIAGNOSTICS v_laundry_logs_deleted = ROW_COUNT;

  DELETE FROM public.merchant_promotion_views
   WHERE view_date_bkk < ((now() AT TIME ZONE 'Asia/Bangkok')::date - 30);
  GET DIAGNOSTICS v_promo_views_deleted = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true, 'ran_at', now(),
    'deleted', jsonb_build_object(
      'cron_job_run_details', v_cron_deleted,
      'net_http_response', v_net_deleted,
      'hq_autopilot_logs', v_hq_logs_deleted,
      'notifications', v_notif_deleted,
      'auth_login_attempts', v_login_attempts_deleted,
      'merchant_print_jobs', v_print_jobs_deleted,
      'merchant_pos_webhook_logs', v_webhook_logs_deleted,
      'sos_location_tracks', v_sos_tracks_deleted,
      'laundry_status_logs', v_laundry_logs_deleted,
      'merchant_promotion_views', v_promo_views_deleted
    )
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_run_daily_db_maintenance() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_run_daily_db_maintenance() TO service_role;
