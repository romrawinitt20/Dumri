-- ============================================================================
-- v7.90:
--   1. Alter order_items.item_id FK -> ON DELETE SET NULL so merchants can
--      delete menu items that were ordered historically without breaking past
--      order records.
--   2. Founder Rule #26 Update: Customer no-show phone ban now triggers ONLY
--      on 3 CONSECUTIVE no-shows (consecutive_no_shows >= 3). Each no-show
--      sends an explicit customer warning notification (1/3, 2/3, 3/3 ban).
--      Any successful order delivery in between resets consecutive_no_shows
--      to 0 via AFTER UPDATE trigger on public.orders & public.laundry_orders.
--      Admin manual ban stays immediate; Admin unban resets streak to 0.
--   3. Express/Parcel (merchant_id IS NULL) support inside
--      fn_rider_complete_no_show_return (pickup_lat/pickup_lng return check
--      and parcel payout handling).
-- ============================================================================

-- 1. Allow deleting menu_items safely while preserving historical order_items
ALTER TABLE public.order_items DROP CONSTRAINT IF EXISTS order_items_item_id_fkey;
ALTER TABLE public.order_items
  ADD CONSTRAINT order_items_item_id_fkey
  FOREIGN KEY (item_id) REFERENCES public.menu_items(id) ON DELETE SET NULL;

-- 2. Track consecutive customer no-shows & warning audit logs
ALTER TABLE public.banned_phones
  ADD COLUMN IF NOT EXISTS consecutive_no_shows integer NOT NULL DEFAULT 0
    CONSTRAINT banned_phones_consecutive_no_shows_nonneg CHECK (consecutive_no_shows >= 0),
  ADD COLUMN IF NOT EXISTS last_no_show_at timestamptz;

ALTER TABLE public.banned_phone_audit_logs
  DROP CONSTRAINT IF EXISTS banned_phone_audit_logs_action_check;
ALTER TABLE public.banned_phone_audit_logs
  ADD CONSTRAINT banned_phone_audit_logs_action_check
  CHECK (action IN ('ban', 'unban', 'clear_cash_restriction', 'no_show_warning'));

-- 3. Authoritative Rule #26 return-to-origin claim + 3-consecutive no-show ban
CREATE OR REPLACE FUNCTION public.fn_rider_complete_no_show_return(
  p_order_id bigint,
  p_return_photo_url text,
  p_rider_lat double precision,
  p_rider_lng double precision,
  p_call_count integer DEFAULT 3,
  p_waited_seconds integer DEFAULT 600
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_verified boolean := false;
  v_user_status public.user_status;
  v_rider_name text := 'Rider';
  v_o public.orders%ROWTYPE;
  v_cust_phone text;
  v_norm_ban_phone text;
  v_disp_ban_phone text;
  v_shop_lat numeric;
  v_shop_lng numeric;
  v_dist_km numeric;
  v_photo text := btrim(COALESCE(p_return_photo_url, ''));
  v_rel_photo text := '';
  v_earliest_pickup_at timestamptz;
  v_rider_fee numeric(12,2) := 0;
  v_rider_food numeric(12,2) := 0;
  v_merchant_comp numeric(12,2) := 0;
  v_collected numeric(12,2) := 0;
  v_total_payout numeric(12,2) := 0;
  v_net_impact numeric(12,2) := 0;
  v_claim_id bigint;
  v_claim_code text;
  v_reason text;
  v_prev public.banned_phones%ROWTYPE;
  v_has_prev boolean := false;
  v_streak integer := 0;
  v_should_ban boolean := false;
  v_warn_title text;
  v_warn_body text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบด้วยบัญชีไรเดอร์ที่ยืนยันตัวตนแล้ว' USING ERRCODE = '42501';
  END IF;
  SELECT u.status, COALESCE(NULLIF(btrim(u.full_name), ''), 'Rider #' || v_me::text), rp.is_verified
  INTO v_user_status, v_rider_name, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid();
  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR COALESCE(v_verified, false) = false THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL THEN RAISE EXCEPTION 'ไม่พบรหัสออเดอร์' USING ERRCODE = '22023'; END IF;
  IF COALESCE(p_call_count, 0) < 3 OR COALESCE(p_waited_seconds, 0) < 600 THEN
    RAISE EXCEPTION 'ต้องโทรหาลูกค้าอย่างน้อย 3 สายและรอ ณ จุดส่งครบ 10 นาที (600 วินาที)' USING ERRCODE = '22023';
  END IF;
  IF v_photo = '' OR position('..' in v_photo) > 0 OR NOT public.fn_is_trusted_media_url(v_photo) THEN
    RAISE EXCEPTION 'หลักฐานรูปคืนอาหารต้องอัปโหลดผ่านระบบถ่ายภาพของแอปเท่านั้น' USING ERRCODE = '22023';
  END IF;

  IF v_photo ~ '/storage/v1/object/(public|sign|authenticated)/delivery-proofs/' THEN
    v_rel_photo := regexp_replace(
      split_part(v_photo, '?', 1),
      '^.*/storage/v1/object/(public|sign|authenticated)/delivery-proofs/',
      ''
    );
  ELSIF v_photo !~* '^https?://' THEN
    v_rel_photo := ltrim(split_part(v_photo, '?', 1), '/');
  END IF;

  IF v_rel_photo = ''
     OR split_part(v_rel_photo, '/', 1) <> v_me::text
     OR NOT EXISTS (
       SELECT 1 FROM storage.objects so
       WHERE so.bucket_id = 'delivery-proofs'
         AND so.name = v_rel_photo
         AND (storage.foldername(so.name))[1] = v_me::text
     ) THEN
    RAISE EXCEPTION 'ไม่พบไฟล์รูปถ่ายหลักฐานคืนอาหารของไรเดอร์ในระบบจัดเก็บ กรุณาถ่ายรูปคืนร้านใหม่อีกครั้ง'
      USING ERRCODE = '22023';
  END IF;

  IF p_rider_lat IS NULL OR p_rider_lng IS NULL OR NOT (p_rider_lat BETWEEN -90 AND 90) OR NOT (p_rider_lng BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'พิกัด GPS ไม่ถูกต้อง กรุณาเปิด GPS จริงก่อนทำรายการ' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ' USING ERRCODE = '42501'; END IF;
  IF v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่สามารถทำรายการคืนสินค้าได้' USING ERRCODE = '22023';
  END IF;

  IF v_o.bundle_group_id IS NOT NULL THEN
    SELECT MIN(COALESCE(bo.picked_up_at, bo.placed_at))
      INTO v_earliest_pickup_at
    FROM public.orders bo
    WHERE bo.bundle_group_id = v_o.bundle_group_id
      AND bo.rider_id = v_me;
  ELSE
    v_earliest_pickup_at := COALESCE(v_o.picked_up_at, v_o.placed_at);
  END IF;

  IF now() < COALESCE(v_earliest_pickup_at, v_o.picked_up_at, v_o.placed_at) + interval '10 minutes' THEN
    RAISE EXCEPTION 'ต้องรอครบ 10 นาทีจริงนับจากเวลารับอาหารก่อนจึงจะส่งคืนร้านและเบิกเคลมได้' USING ERRCODE = '22023';
  END IF;
  IF EXISTS (SELECT 1 FROM public.platform_claim_payouts WHERE order_id = v_o.id AND claim_type = 'no_show_return_shop') THEN
    RAISE EXCEPTION 'ออเดอร์นี้บันทึกการเคลมไปแล้ว' USING ERRCODE = '23505';
  END IF;

  IF v_o.merchant_id IS NOT NULL THEN
    SELECT COALESCE(v_o.pickup_lat, mp.lat), COALESCE(v_o.pickup_lng, mp.lng)
    INTO v_shop_lat, v_shop_lng
    FROM public.merchant_profiles mp WHERE mp.user_id = v_o.merchant_id;
  END IF;
  IF v_shop_lat IS NULL OR v_shop_lng IS NULL THEN
    v_shop_lat := v_o.pickup_lat;
    v_shop_lng := v_o.pickup_lng;
  END IF;

  IF v_o.drop_lat IS NOT NULL AND v_o.drop_lng IS NOT NULL
     AND (v_shop_lat IS NULL OR v_shop_lng IS NULL OR public.fn_distance_km(v_shop_lat, v_shop_lng, v_o.drop_lat, v_o.drop_lng) > 0.35) THEN
    IF NOT EXISTS (
      SELECT 1
      FROM public.rider_locations rl
      WHERE rl.rider_id = v_me
        AND (
          rl.order_id = v_o.id
          OR rl.order_id IS NULL
          OR (
            v_o.bundle_group_id IS NOT NULL
            AND rl.order_id IN (
              SELECT bo.id FROM public.orders bo WHERE bo.bundle_group_id = v_o.bundle_group_id
            )
          )
        )
        AND rl.recorded_at >= COALESCE(v_earliest_pickup_at, v_o.picked_up_at, v_o.accepted_at, v_o.placed_at) - interval '2 minutes'
        AND public.fn_distance_km(v_o.drop_lat, v_o.drop_lng, rl.lat::numeric, rl.lng::numeric) <= 0.40
    ) THEN
      RAISE EXCEPTION 'ไม่พบประวัติพิกัด GPS ว่าไรเดอร์เดินทางไปถึงจุดส่งลูกค้าจริง (รัศมี 400 เมตร) ตามกฎข้อ 26 ไม่สามารถเบิกเคลมคืนร้านได้'
        USING ERRCODE = '22023';
    END IF;
  END IF;

  IF v_shop_lat IS NOT NULL AND v_shop_lng IS NOT NULL THEN
    v_dist_km := public.fn_distance_km(v_shop_lat, v_shop_lng, p_rider_lat::numeric, p_rider_lng::numeric);
    IF v_dist_km > 0.25 THEN
      RAISE EXCEPTION 'พิกัด GPS ของคุณยังไม่ถึงร้านค้าหรือจุดรับต้นทาง (ห่าง % กม. • ต้องอยู่ภายใน 250 เมตร)', round(v_dist_km, 2) USING ERRCODE = '22023';
    END IF;
  END IF;

  v_rider_fee := GREATEST(0, COALESCE(v_o.rider_payout, v_o.delivery_fee, 0))::numeric(12,2);

  IF v_o.merchant_id IS NULL AND COALESCE(v_o.service_type, '') IN ('parcel', 'express') THEN
    v_rider_food := 0;
    v_merchant_comp := 0;
    v_collected := CASE
      WHEN v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status = 'paid'::public.payment_status
        THEN GREATEST(0, COALESCE(v_o.total_amount, 0))::numeric(12,2)
      ELSE 0
    END;
  ELSIF v_o.payment_method = 'cash'::public.payment_method AND COALESCE(v_o.service_type, 'food') = 'food' THEN
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := 0;
  ELSIF v_o.payment_method = 'cash'::public.payment_method THEN
    v_rider_food := LEAST(500, GREATEST(0, COALESCE(v_o.subtotal, 0)))::numeric(12,2);
    v_merchant_comp := 0;
    v_collected := 0;
  ELSIF v_o.payment_status = 'paid'::public.payment_status THEN
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := GREATEST(0, COALESCE(v_o.total_amount, 0))::numeric(12,2);
  ELSE
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := 0;
  END IF;

  v_total_payout := ROUND(v_rider_fee + v_rider_food + v_merchant_comp, 2);
  v_net_impact := ROUND(v_collected - v_total_payout, 2);
  v_claim_code := 'CLM-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
  v_reason := format('ลูกค้าไม่รับสายครบ %s สาย และรอครบ %s นาที (GPS ถึงจุดส่ง + GPS ถึงร้าน/จุดรับ + รูปถ่ายยืนยันแล้ว • เลขเคลม %s)', p_call_count, GREATEST(10, floor(p_waited_seconds / 60.0)::int), v_claim_code);

  INSERT INTO public.platform_claim_payouts (
    claim_code, claim_date, order_id, order_no, claim_type, fault_party,
    payment_collected_by_platform, rider_id, rider_delivery_fee_comp, rider_food_reimbursement,
    merchant_id, merchant_food_payout_comp, customer_refund_amount, evidence_photo_url, reason, status, created_by
  ) VALUES (
    v_claim_code, (now() AT TIME ZONE 'Asia/Bangkok')::date, v_o.id, v_o.order_no, 'no_show_return_shop', 'customer',
    v_collected, v_me, v_rider_fee, v_rider_food,
    v_o.merchant_id, v_merchant_comp, 0, v_photo, v_reason, 'credited', v_me
  ) RETURNING id INTO v_claim_id;

  UPDATE public.orders
  SET status = 'cancelled'::public.order_status,
      return_shop_photo_url = v_photo,
      cancelled_by = v_me,
      cancelled_at = now(),
      gp_excluded = true,
      gp_exclusion_reason = 'Customer no-show return to shop',
      cancel_reason = v_reason
  WHERE id = v_o.id;

  SELECT COALESCE(NULLIF(btrim(v_o.contact_phone), ''), u.phone)
  INTO v_cust_phone
  FROM public.users u
  WHERE u.id = v_o.customer_id;

  v_norm_ban_phone := public.fn_normalize_thai_phone(COALESCE(v_cust_phone, v_o.contact_phone, ''));
  IF v_norm_ban_phone <> '' AND length(v_norm_ban_phone) >= 9 THEN
    v_disp_ban_phone := COALESCE(NULLIF(btrim(v_cust_phone), ''), v_norm_ban_phone);

    SELECT * INTO v_prev
    FROM public.banned_phones
    WHERE normalized_phone = v_norm_ban_phone
    FOR UPDATE;
    v_has_prev := FOUND;

    IF v_has_prev AND COALESCE(v_prev.is_banned, false) = true THEN
      v_streak := GREATEST(3, COALESCE(v_prev.consecutive_no_shows, 3) + 1);
      v_should_ban := true;
    ELSE
      v_streak := CASE WHEN v_has_prev THEN COALESCE(v_prev.consecutive_no_shows, 0) + 1 ELSE 1 END;
      v_should_ban := (v_streak >= 3);
    END IF;

    IF v_should_ban THEN
      INSERT INTO public.banned_phones (
        normalized_phone, display_phone, is_banned, cash_restricted, ban_count,
        consecutive_no_shows, last_no_show_at,
        last_order_no, last_reason, banned_at, banned_by_name, updated_at
      ) VALUES (
        v_norm_ban_phone, v_disp_ban_phone, true, true, 1,
        v_streak, now(),
        COALESCE(v_o.order_no, '#' || v_o.id::text), v_reason, now(), v_rider_name, now()
      )
      ON CONFLICT (normalized_phone) DO UPDATE
      SET display_phone = EXCLUDED.display_phone,
          is_banned = true,
          cash_restricted = true,
          consecutive_no_shows = v_streak,
          last_no_show_at = now(),
          ban_count = COALESCE(public.banned_phones.ban_count, 0) + (CASE WHEN COALESCE(public.banned_phones.is_banned, false) THEN 0 ELSE 1 END),
          last_order_no = EXCLUDED.last_order_no,
          last_reason = EXCLUDED.last_reason,
          banned_at = CASE WHEN COALESCE(public.banned_phones.is_banned, false) THEN COALESCE(public.banned_phones.banned_at, now()) ELSE now() END,
          banned_by_name = EXCLUDED.banned_by_name,
          updated_at = now();

      UPDATE public.customer_profiles
      SET is_blacklisted = true
      WHERE user_id IN (
        SELECT id FROM public.users
        WHERE public.fn_normalize_thai_phone(phone) = v_norm_ban_phone
           OR (v_o.customer_id IS NOT NULL AND id = v_o.customer_id)
      );

      INSERT INTO public.banned_phone_audit_logs (
        action, normalized_phone, display_phone, order_no, reason,
        acted_by_admin_id, acted_by_name
      ) VALUES (
        'ban', v_norm_ban_phone, v_disp_ban_phone, COALESCE(v_o.order_no, '#' || v_o.id::text),
        format('แบนเบอร์อัตโนมัติ (ไม่รับสินค้าติดต่อกันครบ %s/3 ครั้ง) — %s', v_streak, v_reason),
        NULL, v_rider_name
      );
    ELSE
      INSERT INTO public.banned_phones (
        normalized_phone, display_phone, is_banned, cash_restricted, ban_count,
        consecutive_no_shows, last_no_show_at,
        last_order_no, last_reason, updated_at
      ) VALUES (
        v_norm_ban_phone, v_disp_ban_phone, false, false, 0,
        v_streak, now(),
        COALESCE(v_o.order_no, '#' || v_o.id::text), v_reason, now()
      )
      ON CONFLICT (normalized_phone) DO UPDATE
      SET display_phone = EXCLUDED.display_phone,
          is_banned = false,
          consecutive_no_shows = v_streak,
          last_no_show_at = now(),
          last_order_no = EXCLUDED.last_order_no,
          last_reason = EXCLUDED.last_reason,
          updated_at = now();

      INSERT INTO public.banned_phone_audit_logs (
        action, normalized_phone, display_phone, order_no, reason,
        acted_by_admin_id, acted_by_name
      ) VALUES (
        'no_show_warning', v_norm_ban_phone, v_disp_ban_phone, COALESCE(v_o.order_no, '#' || v_o.id::text),
        format('แจ้งเตือนไม่รับสินค้าติดต่อกัน ครั้งที่ %s/3 — %s', v_streak, v_reason),
        NULL, v_rider_name
      );
    END IF;

    IF v_o.customer_id IS NOT NULL THEN
      IF v_streak = 1 THEN
        v_warn_title := '⚠️ แจ้งเตือนไม่รับสินค้า (ครั้งที่ 1/3 ติดต่อกัน)';
        v_warn_body := format('ออเดอร์ #%s: ไรเดอร์โทรติดต่อไม่ได้ครบ %s สายและรอครบ 10 นาที หากไม่รับสินค้าติดต่อกันครบ 3 ครั้ง เบอร์โทรศัพท์จะถูกระงับการใช้งานตามกฎข้อ 26 (หากรับสินค้าสำเร็จในรอบถัดไป ระบบจะรีเซ็ตการนับเป็น 0)', COALESCE(v_o.order_no, v_o.id::text), p_call_count);
      ELSIF v_streak = 2 THEN
        v_warn_title := '⚠️ แจ้งเตือนครั้งสำคัญ: ไม่รับสินค้าติดต่อกัน ครั้งที่ 2/3';
        v_warn_body := format('ออเดอร์ #%s: คุณไม่รับสินค้าติดต่อกันเป็นครั้งที่ 2/3 แล้ว หากไม่รับสินค้าในครั้งถัดไปติดต่อกันเป็นครั้งที่ 3 เบอร์โทรศัพท์นี้จะถูกระงับการใช้งานทันที', COALESCE(v_o.order_no, v_o.id::text));
      ELSE
        v_warn_title := '🚫 ระงับการใช้งานเบอร์โทรศัพท์ (ไม่รับสินค้าครบ 3 ครั้งติดต่อกัน)';
        v_warn_body := format('ออเดอร์ #%s: เบอร์โทรศัพท์ของคุณถูกระงับการใช้งานเนื่องจากไม่รับสินค้าติดต่อกันครบ 3 ครั้งตามกฎข้อ 26 กรุณาติดต่อฝ่ายสนับสนุน DUMRI หากต้องการยื่นเรื่องปลดระงับ', COALESCE(v_o.order_no, v_o.id::text));
      END IF;

      PERFORM public.fn_notify(
        v_o.customer_id,
        'order'::public.notif_type,
        v_warn_title,
        v_warn_body,
        jsonb_build_object(
          'order_id', v_o.id,
          'event', CASE WHEN v_should_ban THEN 'phone_banned_3_consecutive' ELSE 'no_show_warning' END,
          'consecutive_no_shows', v_streak,
          'no_show_ban_threshold', 3,
          'target_app_variant', 'customer'
        )
      );
    END IF;
  END IF;

  IF v_net_impact < 0 THEN
    INSERT INTO public.platform_financial_ledger (order_id, account_code, entry_type, amount, description, created_by)
    VALUES (v_o.id, 'platform_wallet', 'claim_payout', ROUND(ABS(v_net_impact), 2),
      format('จ่ายเคลมลูกค้าไม่รับของ (%s) ออเดอร์ #%s — ค่ารอบไรเดอร์ ฿%s / คืนทุนไรเดอร์ ฿%s / ค่าอาหารร้าน ฿%s', v_claim_code, COALESCE(v_o.order_no, v_o.id::text), v_rider_fee, v_rider_food, v_merchant_comp), v_me);
  END IF;

  IF (v_rider_fee + v_rider_food) > 0 THEN
    PERFORM public.fn_notify(v_me, 'payment'::public.notif_type, '💰 ได้รับเงินเคลม/ค่ารอบเข้ากระเป๋าแล้ว',
      format('ออเดอร์ #%s (%s): ค่ารอบ ฿%s + คืนทุนค่าอาหาร ฿%s รวม ฿%s เข้ากระเป๋าเงินแล้ว (ถอนได้พรุ่งนี้หลัง 00:00 น.)', COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_rider_fee, v_rider_food, ROUND(v_rider_fee + v_rider_food, 2)),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code, 'target_app_variant', 'rider'));
  END IF;

  IF v_merchant_comp > 0 AND v_o.merchant_id IS NOT NULL THEN
    PERFORM public.fn_notify(v_o.merchant_id, 'payment'::public.notif_type, '💰 ชดเชยค่าอาหารเข้ากระเป๋าร้านแล้ว',
      format('ออเดอร์ #%s (%s): ลูกค้าไม่รับของ ระบบโอนค่าอาหารชดเชย ฿%s เข้ากระเป๋าร้านค้าเรียบร้อยแล้ว', COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_merchant_comp),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code, 'target_app_variant', 'merchant'));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'claim_id', v_claim_id,
    'claim_code', v_claim_code,
    'order_id', v_o.id,
    'phone_banned', v_should_ban,
    'consecutive_no_shows', v_streak,
    'no_show_ban_threshold', 3,
    'rider_delivery_fee_comp', v_rider_fee,
    'rider_food_reimbursement', v_rider_food,
    'merchant_food_payout_comp', v_merchant_comp,
    'payment_collected_by_platform', v_collected,
    'total_claim_payout', v_total_payout,
    'platform_net_impact', v_net_impact
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_complete_no_show_return(bigint, text, double precision, double precision, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_complete_no_show_return(bigint, text, double precision, double precision, integer, integer) TO authenticated;

-- 4. Defense-in-depth: older Rider OTA bundles calling fn_ban_customer_phone directly
--    cannot prematurely ban before 3 consecutive no-shows. Admin manual ban remains immediate.
CREATE OR REPLACE FUNCTION public.fn_ban_customer_phone(
  p_phone text,
  p_order_no text DEFAULT NULL::text,
  p_reason text DEFAULT NULL::text,
  p_order_id bigint DEFAULT NULL::bigint
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = pg_catalog, public, pg_temp
AS $fn$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_is_admin_mgr boolean := public.fn_can_manage_phone_bans();
  v_actor_name text := 'ระบบอัตโนมัติ';
  v_norm text := public.fn_normalize_thai_phone(p_phone);
  v_order_contact_norm text := '';
  v_order_cust_norm text := '';
  v_order_no_actual text := NULL;
  v_reason text := btrim(COALESCE(p_reason, 'ไม่รับสินค้าติดต่อกันครบ 3 ครั้ง'));
  v_rec public.banned_phones%ROWTYPE;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนทำรายการ' USING ERRCODE = '42501';
  END IF;

  IF NOT v_is_admin_mgr THEN
    IF p_order_id IS NULL THEN
      RAISE EXCEPTION 'กรุณาระบุรหัสออเดอร์ที่ได้รับมอบหมายเพื่อดำเนินการแบน' USING ERRCODE = '42501';
    END IF;

    SELECT
      public.fn_normalize_thai_phone(o.contact_phone),
      public.fn_normalize_thai_phone(cu.phone),
      o.order_no
      INTO v_order_contact_norm, v_order_cust_norm, v_order_no_actual
    FROM public.orders o
    JOIN public.users ru ON ru.id = v_me
    LEFT JOIN public.users cu ON cu.id = o.customer_id
    WHERE o.id = p_order_id
      AND o.rider_id = v_me
      AND ru.role = 'rider'::public.user_role
      AND ru.status = 'active'::public.user_status
      AND o.status IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'cancelled'::public.order_status);

    IF NOT FOUND THEN
      RAISE EXCEPTION 'ไม่มีสิทธิ์ระงับเบอร์โทรนี้ (เฉพาะแอดมินหรือไรเดอร์ผู้รับผิดชอบออเดอร์เท่านั้น)'
        USING ERRCODE = '42501';
    END IF;

    IF v_norm = '' OR (v_norm <> v_order_contact_norm AND v_norm <> v_order_cust_norm) THEN
      RAISE EXCEPTION 'เบอร์โทรที่ระบุไม่ตรงกับเบอร์ลูกค้าของออเดอร์นี้ (ป้องกันการแบนผิดบุคคล)'
        USING ERRCODE = '42501';
    END IF;

    SELECT * INTO v_rec
    FROM public.banned_phones
    WHERE normalized_phone = v_norm;

    IF NOT FOUND OR (COALESCE(v_rec.is_banned, false) = false AND COALESCE(v_rec.consecutive_no_shows, 0) < 3) THEN
      RETURN jsonb_build_object(
        'ok', true,
        'normalized_phone', v_norm,
        'display_phone', COALESCE(v_rec.display_phone, btrim(p_phone)),
        'is_banned', false,
        'ban_count', COALESCE(v_rec.ban_count, 0),
        'consecutive_no_shows', COALESCE(v_rec.consecutive_no_shows, 0),
        'deferred_until_3_consecutive', true
      );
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
    consecutive_no_shows, last_no_show_at,
    last_order_no, last_reason, banned_at, banned_by_admin_id, banned_by_name,
    unbanned_at, unbanned_by_admin_id, unbanned_by_name, unban_reason, updated_at
  ) VALUES (
    v_norm, btrim(p_phone), true, false, 1,
    3, now(),
    COALESCE(v_order_no_actual, NULLIF(btrim(COALESCE(p_order_no, '')), '')), v_reason, now(),
    CASE WHEN v_is_admin_mgr THEN v_me ELSE NULL END, v_actor_name,
    NULL, NULL, NULL, NULL, now()
  )
  ON CONFLICT (normalized_phone) DO UPDATE SET
    display_phone = EXCLUDED.display_phone,
    is_banned = true,
    ban_count = public.banned_phones.ban_count + 1,
    consecutive_no_shows = GREATEST(3, COALESCE(public.banned_phones.consecutive_no_shows, 0)),
    last_no_show_at = now(),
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

  UPDATE public.customer_profiles
  SET is_blacklisted = true
  WHERE user_id IN (
    SELECT id FROM public.users WHERE public.fn_normalize_thai_phone(phone) = v_norm
  );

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
    'ban_count', v_rec.ban_count,
    'consecutive_no_shows', v_rec.consecutive_no_shows
  );
END;
$fn$;

REVOKE ALL ON FUNCTION public.fn_ban_customer_phone(text, text, text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_ban_customer_phone(text, text, text, bigint) TO authenticated;

-- 5. Reset consecutive_no_shows = 0 whenever ANY order or laundry order is delivered
CREATE OR REPLACE FUNCTION public.fn_trg_reset_consecutive_no_shows_on_delivery()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_norm_contact text := '';
  v_norm_user text := '';
BEGIN
  v_norm_contact := public.fn_normalize_thai_phone(COALESCE(to_jsonb(NEW)->>'contact_phone', ''));
  IF (to_jsonb(NEW)->>'customer_id') IS NOT NULL THEN
    SELECT public.fn_normalize_thai_phone(u.phone)
      INTO v_norm_user
    FROM public.users u
    WHERE u.id = (to_jsonb(NEW)->>'customer_id')::bigint;
  END IF;

  IF COALESCE(v_norm_contact, '') <> '' OR COALESCE(v_norm_user, '') <> '' THEN
    UPDATE public.banned_phones
    SET consecutive_no_shows = 0,
        updated_at = now()
    WHERE normalized_phone IN (
      NULLIF(v_norm_contact, ''),
      NULLIF(v_norm_user, '')
    )
      AND is_banned = false
      AND consecutive_no_shows > 0;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_trg_reset_consecutive_no_shows_on_delivery() FROM PUBLIC, anon, authenticated;

DROP TRIGGER IF EXISTS trg_reset_consecutive_no_shows_on_delivery ON public.orders;
CREATE TRIGGER trg_reset_consecutive_no_shows_on_delivery
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW
  WHEN (NEW.status = 'delivered'::public.order_status AND OLD.status IS DISTINCT FROM 'delivered'::public.order_status)
  EXECUTE FUNCTION public.fn_trg_reset_consecutive_no_shows_on_delivery();

DROP TRIGGER IF EXISTS trg_reset_consecutive_no_shows_on_laundry_delivery ON public.laundry_orders;
CREATE TRIGGER trg_reset_consecutive_no_shows_on_laundry_delivery
  AFTER UPDATE OF status ON public.laundry_orders
  FOR EACH ROW
  WHEN (NEW.status = 'delivered' AND OLD.status IS DISTINCT FROM 'delivered')
  EXECUTE FUNCTION public.fn_trg_reset_consecutive_no_shows_on_delivery();

-- 6. Admin unban resets consecutive_no_shows = 0 & list RPC exposes warning_phones + streak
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
      consecutive_no_shows = 0,
      unbanned_at = now(),
      unbanned_by_admin_id = v_me,
      unbanned_by_name = v_admin_name,
      unban_reason = v_reason,
      updated_at = now()
  WHERE normalized_phone = v_norm
  RETURNING * INTO v_rec;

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
    'consecutive_no_shows', 0,
    'unbanned_by', v_admin_name
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_unban_phone(text, text, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_unban_phone(text, text, boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_list_banned_phones(p_audit_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_limit integer := GREATEST(1, LEAST(300, COALESCE(p_audit_limit, 100)));
BEGIN
  IF NOT public.fn_can_manage_phone_bans() THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์ดูรายการเบอร์โทรศัพท์ที่ถูกระงับ' USING ERRCODE = '42501';
  END IF;

  RETURN jsonb_build_object(
    'banned_phones', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'phone', COALESCE(NULLIF(bp.display_phone, ''), bp.normalized_phone),
        'normalizedPhone', bp.normalized_phone,
        'orderNo', COALESCE(bp.last_order_no, '-'),
        'bannedAt', COALESCE(bp.banned_at, bp.updated_at, bp.created_at),
        'reason', COALESCE(bp.last_reason, 'ไม่รับสินค้าติดต่อกันครบ 3 ครั้ง'),
        'bannedBy', COALESCE(bp.banned_by_name, 'ระบบอัตโนมัติ'),
        'banCount', COALESCE(bp.ban_count, 1),
        'consecutiveNoShows', COALESCE(bp.consecutive_no_shows, 0)
      ) ORDER BY COALESCE(bp.banned_at, bp.updated_at) DESC)
      FROM public.banned_phones bp
      WHERE bp.is_banned = true
    ), '[]'::jsonb),
    'warning_phones', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'phone', COALESCE(NULLIF(bp.display_phone, ''), bp.normalized_phone),
        'normalizedPhone', bp.normalized_phone,
        'orderNo', COALESCE(bp.last_order_no, '-'),
        'lastNoShowAt', COALESCE(bp.last_no_show_at, bp.updated_at, bp.created_at),
        'reason', COALESCE(bp.last_reason, 'ไม่รับสาย/ไม่มารับสินค้า ณ จุดส่ง'),
        'consecutiveNoShows', COALESCE(bp.consecutive_no_shows, 0)
      ) ORDER BY COALESCE(bp.last_no_show_at, bp.updated_at) DESC)
      FROM public.banned_phones bp
      WHERE bp.is_banned = false AND COALESCE(bp.consecutive_no_shows, 0) > 0
    ), '[]'::jsonb),
    'cash_restricted_phones', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'phone', COALESCE(NULLIF(bp.display_phone, ''), bp.normalized_phone),
        'normalizedPhone', bp.normalized_phone,
        'reason', COALESCE(bp.unban_reason, bp.last_reason, 'ปลดแบนแบบบังคับชำระพร้อมเพย์ QR เท่านั้น'),
        'restrictedAt', COALESCE(bp.unbanned_at, bp.updated_at, bp.created_at),
        'actedByAdminName', COALESCE(bp.unbanned_by_name, 'Admin'),
        'consecutiveNoShows', COALESCE(bp.consecutive_no_shows, 0)
      ) ORDER BY COALESCE(bp.unbanned_at, bp.updated_at) DESC)
      FROM public.banned_phones bp
      WHERE bp.is_banned = false AND bp.cash_restricted = true
    ), '[]'::jsonb),
    'audit_logs', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', 'BANLOG-' || al.id::text,
        'action', al.action,
        'phone', COALESCE(NULLIF(al.display_phone, ''), al.normalized_phone),
        'normalizedPhone', al.normalized_phone,
        'orderNo', al.order_no,
        'reason', COALESCE(al.reason, '-'),
        'requirePromptPayOnly', al.require_promptpay_only,
        'actedByAdminId', al.acted_by_admin_id,
        'actedByAdminName', COALESCE(al.acted_by_name, 'Admin'),
        'actedAt', al.acted_at
      ) ORDER BY al.acted_at DESC)
      FROM (
        SELECT * FROM public.banned_phone_audit_logs
        ORDER BY acted_at DESC
        LIMIT v_limit
      ) al
    ), '[]'::jsonb)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_list_banned_phones(integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_list_banned_phones(integer) TO authenticated;
