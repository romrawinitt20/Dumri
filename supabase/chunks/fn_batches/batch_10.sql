SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.fn_rider_set_status(p_order_id bigint, p_new order_status)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public', 'pg_temp'
AS $function$
DECLARE
  v_o public.orders%ROWTYPE;
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_order_seq integer;
  v_gp numeric;
  v_gp_amt numeric;
  v_month_start timestamptz;
  v_next_month timestamptz;
  v_wallet_balance numeric(12,2);
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;

  v_me := public.fn_my_user_id();
  v_role := public.fn_my_role();
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider role required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_new IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และสถานะใหม่' USING ERRCODE = '22023';
  END IF;
  IF p_new NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status, 'delivered'::public.order_status) THEN
    RAISE EXCEPTION 'ไรเดอร์ไม่สามารถเปลี่ยนสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;

  SELECT u.status, rp.is_verified INTO v_user_status, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;
  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND rider_id = v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ'; END IF;

  IF p_new = 'picked_up' AND v_o.status <> 'rider_assigned'::public.order_status THEN
    RAISE EXCEPTION 'รับอาหารได้หลังจากรับงานแล้วเท่านั้น';
  END IF;
  IF p_new = 'delivering' AND v_o.status <> 'picked_up'::public.order_status THEN
    RAISE EXCEPTION 'ต้องรับอาหารจากร้านก่อน';
  END IF;
  IF p_new = 'delivered' AND v_o.status <> 'delivering'::public.order_status THEN
    RAISE EXCEPTION 'ต้องเริ่มจัดส่งก่อนจึงจะกดส่งสำเร็จได้';
  END IF;
  IF p_new = 'delivered' AND v_o.payment_method <> 'cash'::public.payment_method
     AND v_o.payment_status <> 'paid'::public.payment_status THEN
    RAISE EXCEPTION 'ออเดอร์นี้ยังไม่ได้รับการยืนยันการชำระเงิน';
  END IF;

  IF p_new = 'delivered' THEN
    PERFORM pg_advisory_xact_lock(hashtext('merchant_gp:' || v_o.merchant_id::text));
  END IF;

  UPDATE public.orders
  SET status = p_new,
      delivered_at = CASE WHEN p_new = 'delivered' THEN now() ELSE delivered_at END,
      payment_status = CASE
        WHEN p_new = 'delivered' AND payment_method = 'cash'::public.payment_method
          THEN 'paid'::public.payment_status
        ELSE payment_status
      END
  WHERE id = p_order_id;

  IF p_new = 'delivered' THEN
    v_month_start := date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
    v_next_month := (date_trunc('month', now() AT TIME ZONE 'Asia/Bangkok') + interval '1 month') AT TIME ZONE 'Asia/Bangkok';

    SELECT COUNT(*)::integer + 1 INTO v_order_seq
    FROM public.orders
    WHERE merchant_id = v_o.merchant_id AND id <> p_order_id
      AND status = 'delivered'::public.order_status
      AND payment_status = 'paid'::public.payment_status
      AND delivered_at >= v_month_start AND delivered_at < v_next_month
      AND gp_excluded = false;

    IF NOT v_o.gp_excluded THEN
      SELECT gp_percent INTO v_gp FROM public.gp_tiers
      WHERE is_active AND min_monthly_orders <= v_order_seq
      ORDER BY min_monthly_orders DESC LIMIT 1;
      IF v_gp IS NULL THEN
        SELECT gp_percent INTO v_gp FROM public.gp_tiers
        WHERE is_active ORDER BY min_monthly_orders ASC LIMIT 1;
      END IF;
      v_gp := COALESCE(v_gp, 5.00);
      v_gp_amt := ROUND(v_o.subtotal * v_gp / 100, 2);

      UPDATE public.orders SET gp_percent = v_gp, gp_amount = v_gp_amt,
        merchant_payout = ROUND(subtotal - v_gp_amt, 2)
      WHERE id = p_order_id;

      IF v_o.payment_method = 'cash'::public.payment_method AND v_gp_amt > 0 THEN
        INSERT INTO public.rider_wallet_accounts(rider_id, balance)
        VALUES (v_me, 0) ON CONFLICT (rider_id) DO NOTHING;
        SELECT balance INTO v_wallet_balance FROM public.rider_wallet_accounts
        WHERE rider_id = v_me FOR UPDATE;

        IF NOT EXISTS (
          SELECT 1 FROM public.rider_wallet_transactions
          WHERE order_id = p_order_id AND transaction_type = 'cash_order_gp_debit'
        ) THEN
          UPDATE public.rider_wallet_accounts
          SET balance = balance - ROUND(v_gp_amt, 2), updated_at = now()
          WHERE rider_id = v_me RETURNING balance INTO v_wallet_balance;
          INSERT INTO public.rider_wallet_transactions
            (rider_id, order_id, transaction_type, amount, balance_after, description)
          VALUES
            (v_me, p_order_id, 'cash_order_gp_debit', -ROUND(v_gp_amt, 2), v_wallet_balance,
             'หักเฉพาะ GP ที่ไรเดอร์ต้องนำส่งจากออเดอร์เงินสด')
          ON CONFLICT DO NOTHING;
        END IF;
      END IF;
    END IF;

    UPDATE public.rider_profiles
    SET total_earned = total_earned + v_o.rider_payout,
        completed_jobs = completed_jobs + 1
    WHERE user_id = v_me;
  END IF;

  INSERT INTO public.notifications (user_id, title, body, order_id)
  VALUES (
    v_o.customer_id, 'อัปเดตออเดอร์ ' || v_o.order_no,
    CASE p_new WHEN 'picked_up' THEN 'ไรเดอร์รับอาหารแล้ว กำลังไปส่ง'
      WHEN 'delivering' THEN 'ไรเดอร์กำลังเดินทางถึงคุณ'
      ELSE 'ส่งสำเร็จแล้ว ขอบคุณที่ใช้บริการ Dumri' END,
    p_order_id
  );
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_stats()
 RETURNS TABLE(today_jobs integer, today_earn numeric, week_earn numeric, month_earn numeric, total_earn numeric, rating_avg numeric)
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  WITH me AS (SELECT fn_my_user_id() AS uid)
  SELECT
    COUNT(*) FILTER (WHERE o.delivered_at >= CURRENT_DATE)::INT,
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= CURRENT_DATE),0),
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= date_trunc('week', now())),0),
    COALESCE(SUM(o.rider_payout) FILTER (WHERE o.delivered_at >= date_trunc('month', now())),0),
    COALESCE(SUM(o.rider_payout),0),
    (SELECT r.rating_avg FROM rider_profiles r, me WHERE r.user_id = me.uid)
  FROM orders o, me
  WHERE o.rider_id = me.uid AND o.status = 'delivered';
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_wallet_history(p_limit integer DEFAULT 50)
 RETURNS TABLE(id bigint, order_id bigint, transaction_type text, amount numeric, balance_after numeric, description text, created_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_limit integer := LEAST(GREATEST(COALESCE(p_limit,50),1),100);
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น';
  END IF;

  RETURN QUERY
  SELECT t.id, t.order_id, t.transaction_type, t.amount,
         t.balance_after, t.description, t.created_at
  FROM public.rider_wallet_transactions t
  WHERE t.rider_id = v_me
  ORDER BY t.created_at DESC, t.id DESC
  LIMIT v_limit;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_rider_wallet_summary()
 RETURNS TABLE(rider_id bigint, balance numeric, updated_at timestamp with time zone)
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น';
  END IF;

  RETURN QUERY
  SELECT v_me, COALESCE(a.balance, 0::numeric), COALESCE(a.updated_at, now())
  FROM (SELECT 1) seed
  LEFT JOIN public.rider_wallet_accounts a ON a.rider_id = v_me;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_single_default_address()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.is_default THEN
    UPDATE addresses SET is_default = false
     WHERE user_id = NEW.user_id AND id <> NEW.id;
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_submit_payment(p_order_id bigint, p_method payment_method, p_slip_url text)
 RETURNS bigint
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_o public.orders%ROWTYPE;
  v_payment_id bigint;
  v_slip text := btrim(COALESCE(p_slip_url,''));
  v_part text;
  v_amount numeric;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'customer'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: customer login required' USING ERRCODE='42501';
  END IF;
  IF p_order_id IS NULL OR p_method IS NULL THEN RAISE EXCEPTION 'ข้อมูลการชำระเงินไม่ครบ' USING ERRCODE='22023'; END IF;
  IF p_method NOT IN ('transfer'::public.payment_method,'promptpay'::public.payment_method) THEN
    RAISE EXCEPTION 'ขณะนี้รองรับการส่งหลักฐานโอนเงินหรือพร้อมเพย์เท่านั้น' USING ERRCODE='22023';
  END IF;
  IF length(v_slip)<5 OR length(v_slip)>500 THEN RAISE EXCEPTION 'กรุณาแนบหลักฐานการชำระเงินที่ถูกต้อง' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_o FROM public.orders WHERE id=p_order_id AND customer_id=v_me FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์นี้'; END IF;
  IF v_o.status NOT IN ('pending_payment'::public.order_status,'placed'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่รองรับการส่งหลักฐานชำระเงิน';
  END IF;
  IF v_o.payment_method IS DISTINCT FROM p_method THEN RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์'; END IF;
  IF v_o.payment_status='paid'::public.payment_status THEN RAISE EXCEPTION 'ออเดอร์นี้ชำระครบแล้ว'; END IF;
  IF v_o.payment_plan='deposit' THEN
    IF EXISTS (SELECT 1 FROM public.payments WHERE order_id=p_order_id AND payment_part='deposit' AND status='paid') THEN
      v_part := 'balance';
      v_amount := round(v_o.total_amount - round(v_o.total_amount/2,2),2);
    ELSE
      v_part := 'deposit';
      v_amount := round(v_o.total_amount/2,2);
    END IF;
  ELSE
    v_part := 'full';
    v_amount := round(v_o.total_amount,2);
  END IF;
  IF EXISTS (SELECT 1 FROM public.payments WHERE order_id=p_order_id AND payment_part=v_part AND status IN ('pending','paid')) THEN
    RAISE EXCEPTION 'งวดนี้มีรายการชำระเงินที่กำลังตรวจสอบหรือชำระแล้ว';
  END IF;
  IF v_slip !~ ('^' || v_me::text || '/' || p_order_id::text || '/[^/]+$') THEN
    RAISE EXCEPTION 'ตำแหน่งไฟล์หลักฐานไม่ถูกต้อง' USING ERRCODE='22023';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM storage.objects so WHERE so.bucket_id='payment-slips' AND so.name=v_slip) THEN
    RAISE EXCEPTION 'ไม่พบไฟล์หลักฐานในระบบ กรุณาอัปโหลดใหม่' USING ERRCODE='22023';
  END IF;
  INSERT INTO public.payments(order_id,method,amount,status,slip_url,payment_part)
  VALUES(p_order_id,p_method,v_amount,'pending',v_slip,v_part) RETURNING id INTO v_payment_id;
  PERFORM public.fn_log('SUBMIT_PAYMENT','payment',v_payment_id,
    'ส่งหลักฐานงวด '||v_part||' สำหรับออเดอร์ '||COALESCE(v_o.order_no,p_order_id::text));
  RETURN v_payment_id;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_submit_review(p_order_id bigint, p_merchant_rating smallint DEFAULT NULL::smallint, p_merchant_comment text DEFAULT NULL::text, p_rider_rating smallint DEFAULT NULL::smallint, p_rider_comment text DEFAULT NULL::text, p_tags text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_o RECORD; v_n INT := 0;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  SELECT * INTO v_o FROM orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  END IF;
  IF v_o.customer_id <> v_me THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER');
  END IF;
  IF v_o.status <> 'delivered' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_DELIVERED');
  END IF;

  IF p_merchant_rating IS NOT NULL AND v_o.merchant_id IS NOT NULL THEN
    INSERT INTO reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'merchant', v_o.merchant_id,
            p_merchant_rating, p_merchant_comment, COALESCE(p_tags,'{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    PERFORM fn_notify(v_o.merchant_id, 'order', 'ได้รับรีวิวใหม่',
      'ลูกค้าให้ ' || p_merchant_rating || ' ดาว',
      jsonb_build_object('order_id', p_order_id));
  END IF;

  IF p_rider_rating IS NOT NULL AND v_o.rider_id IS NOT NULL THEN
    INSERT INTO reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (p_order_id, v_me, 'rider', v_o.rider_id,
            p_rider_rating, p_rider_comment, COALESCE(p_tags,'{}'))
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating, comment = EXCLUDED.comment, tags = EXCLUDED.tags;
    v_n := v_n + 1;
    PERFORM fn_notify(v_o.rider_id, 'order', 'ได้รับรีวิวใหม่',
      'ลูกค้าให้ ' || p_rider_rating || ' ดาว',
      jsonb_build_object('order_id', p_order_id));
  END IF;

  RETURN jsonb_build_object('ok', true, 'saved', v_n);
END; $function$;

CREATE OR REPLACE FUNCTION public.fn_sync_platform_order_finance()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
  v_old_wallet numeric(12,2) := 0;
  v_old_tax numeric(12,2) := 0;
  v_old_pending numeric(12,2) := 0;
  v_old_gp numeric(12,2) := 0;
  v_desired_gp numeric(12,2) := 0;
  v_desired_wallet numeric(12,2) := 0;
  v_desired_tax numeric(12,2) := 0;
  v_desired_pending numeric(12,2) := 0;
  v_tax_percent numeric(5,2);
  v_wallet_delta numeric(12,2);
  v_tax_delta numeric(12,2);
  v_pending_delta numeric(12,2);
  v_entry_type text;
BEGIN
  IF NEW.status = 'delivered'::public.order_status
     AND NEW.payment_status = 'paid'::public.payment_status
     AND NEW.gp_excluded = false THEN
    v_desired_gp := GREATEST(ROUND(COALESCE(NEW.gp_amount, 0), 2), 0);
  END IF;

  SELECT tax_reserve_percent INTO v_tax_percent
  FROM public.platform_finance_settings WHERE id = 1;

  IF v_tax_percent IS NULL THEN
    v_desired_pending := v_desired_gp;
  ELSE
    v_desired_tax := ROUND(v_desired_gp * v_tax_percent / 100, 2);
    v_desired_wallet := v_desired_gp - v_desired_tax;
  END IF;

  INSERT INTO public.platform_order_financials(order_id)
  VALUES (NEW.id)
  ON CONFLICT (order_id) DO NOTHING;

  SELECT gp_recorded, wallet_recorded, tax_reserve_recorded, unallocated_recorded
    INTO v_old_gp, v_old_wallet, v_old_tax, v_old_pending
  FROM public.platform_order_financials
  WHERE order_id = NEW.id
  FOR UPDATE;

  v_wallet_delta := v_desired_wallet - v_old_wallet;
  v_tax_delta := v_desired_tax - v_old_tax;
  v_pending_delta := v_desired_pending - v_old_pending;

  v_entry_type := CASE
    WHEN v_desired_gp < v_old_gp THEN 'gp_reversal'
    WHEN v_old_gp = 0 THEN 'gp_allocation'
    ELSE 'allocation_adjustment'
  END;

  IF v_wallet_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'platform_wallet', v_entry_type, v_wallet_delta,
      CASE WHEN v_wallet_delta < 0 THEN 'ปรับลด/กลับรายการ GP ของออเดอร์' ELSE 'จัดสรร GP เข้าเงินบริษัท' END);
  END IF;

  IF v_tax_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'tax_reserve', v_entry_type, v_tax_delta,
      CASE WHEN v_tax_delta < 0 THEN 'ปรับลดเงินสำรองภาษีของออเดอร์' ELSE 'จัดสรรเงินสำรองภาษีจาก GP' END);
  END IF;

  IF v_pending_delta <> 0 THEN
    INSERT INTO public.platform_financial_ledger(order_id, account_code, entry_type, amount, description)
    VALUES (NEW.id, 'gp_pending_allocation', v_entry_type, v_pending_delta,
      CASE WHEN v_pending_delta < 0 THEN 'ปรับลด GP ที่รอจัดสรร' ELSE 'พัก GP ไว้รอตั้งค่าสำรองภาษี' END);
  END IF;

  UPDATE public.platform_order_financials
  SET gp_recorded = v_desired_gp,
      wallet_recorded = v_desired_wallet,
      tax_reserve_recorded = v_desired_tax,
      unallocated_recorded = v_desired_pending,
      last_synced_at = now()
  WHERE order_id = NEW.id;

  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_touch_login()
 RETURNS void
 LANGUAGE sql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  UPDATE public.users
  SET last_login_at = now()
  WHERE auth_uid = auth.uid()
    AND auth.uid() IS NOT NULL;
$function$;

CREATE OR REPLACE FUNCTION public.fn_uid()
 RETURNS bigint
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
  SELECT id FROM public.users WHERE auth_uid = auth.uid() LIMIT 1;
$function$;

