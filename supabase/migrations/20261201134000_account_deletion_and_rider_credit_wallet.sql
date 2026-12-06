-- 1. Public Account Deletion Requests (Google Play Store /delete-account web URL)
CREATE TABLE IF NOT EXISTS public.account_deletion_requests (
  id bigserial PRIMARY KEY,
  request_code text NOT NULL UNIQUE,
  phone text,
  email text,
  role text NOT NULL DEFAULT 'unknown',
  reason text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'processing', 'completed', 'rejected')),
  resolved_by bigint,
  resolved_at timestamptz,
  admin_note text,
  created_at timestamptz NOT NULL DEFAULT now()
);

ALTER TABLE public.account_deletion_requests ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'account_deletion_requests'
      AND policyname = 'admin_manage_account_deletion_requests'
  ) THEN
    CREATE POLICY "admin_manage_account_deletion_requests"
      ON public.account_deletion_requests
      FOR ALL
      TO authenticated
      USING (public.fn_is_admin())
      WITH CHECK (public.fn_is_admin());
  END IF;
END $$;

-- 2. Rider Credit Top-Up Requests (PromptPay QR + Anti-Duplicate Slip Hash)
CREATE TABLE IF NOT EXISTS public.rider_credit_topup_requests (
  id bigserial PRIMARY KEY,
  request_code text NOT NULL UNIQUE,
  rider_id bigint NOT NULL REFERENCES public.users(id) ON DELETE RESTRICT,
  rider_name text,
  rider_phone text,
  amount numeric(12,2) NOT NULL CHECK (amount > 0 AND amount <= 50000),
  slip_url text NOT NULL,
  slip_hash text NOT NULL UNIQUE,
  bank_trans_ref text,
  status text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'approved', 'rejected')),
  reject_reason text,
  reviewed_by bigint REFERENCES public.users(id),
  reviewed_at timestamptz,
  wallet_tx_id bigint,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_rider_credit_topups_rider ON public.rider_credit_topup_requests (rider_id, created_at DESC);
CREATE INDEX IF NOT EXISTS idx_rider_credit_topups_status ON public.rider_credit_topup_requests (status, created_at DESC);

ALTER TABLE public.rider_credit_topup_requests ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'rider_credit_topup_requests'
      AND policyname = 'rider_read_own_credit_topups'
  ) THEN
    CREATE POLICY "rider_read_own_credit_topups"
      ON public.rider_credit_topup_requests
      FOR SELECT
      TO authenticated
      USING (rider_id = public.fn_my_user_id() OR public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'rider_credit_topup_requests'
      AND policyname = 'admin_manage_credit_topups'
  ) THEN
    CREATE POLICY "admin_manage_credit_topups"
      ON public.rider_credit_topup_requests
      FOR ALL
      TO authenticated
      USING (public.fn_is_admin())
      WITH CHECK (public.fn_is_admin());
  END IF;
END $$;

-- 3. Pure Deterministic Helper: Required Rider Credit for Cash Orders
CREATE OR REPLACE FUNCTION public.fn_required_rider_cash_credit(
  p_service_type text,
  p_subtotal numeric,
  p_platform_fee numeric,
  p_payment_method text
) RETURNS numeric
LANGUAGE plpgsql
IMMUTABLE
AS $$
DECLARE
  v_pm text := lower(COALESCE(p_payment_method, 'promptpay'));
  v_svc text := lower(COALESCE(p_service_type, 'food'));
  v_fee numeric(12,2) := GREATEST(ROUND(COALESCE(p_platform_fee, 2), 2), 0);
  v_sub numeric(12,2) := GREATEST(ROUND(COALESCE(p_subtotal, 0), 2), 0);
BEGIN
  IF v_pm <> 'cash' THEN
    RETURN 0::numeric;
  END IF;
  IF v_svc IN ('ride', 'mart') THEN
    RETURN v_fee;
  END IF;
  RETURN ROUND(v_sub + v_fee, 2);
END;
$$;

-- 4. Upgrade fn_rider_accept_job to enforce Credit Wallet check on Cash orders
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
  v_required_credit numeric(12,2) := 0;
  v_credit_balance numeric(12,2) := 0;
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

  v_required_credit := public.fn_required_rider_cash_credit(
    v_o.service_type,
    v_o.subtotal,
    v_o.platform_fee,
    v_o.payment_method::text
  );

  IF v_required_credit > 0 THEN
    SELECT COALESCE(a.balance, 0) INTO v_credit_balance
    FROM public.rider_wallet_accounts a
    WHERE a.rider_id = v_me;
    v_credit_balance := COALESCE(v_credit_balance, 0);

    IF v_credit_balance < v_required_credit THEN
      RAISE EXCEPTION 'ยอดเครดิตในกระเป๋ารับงานไม่เพียงพอสำหรับงานเงินสดนี้ (ต้องมีอย่างน้อย ฿% คงเหลือ ฿%) กรุณาเติมเครดิตหรือโยกเงินจากกระเป๋ารายได้ก่อนรับงาน',
        v_required_credit, v_credit_balance
        USING ERRCODE = 'P0001';
    END IF;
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

-- 5. Idempotent Automatic Cash Order Credit Settlement Trigger on Order Completion
CREATE OR REPLACE FUNCTION public.fn_settle_cash_order_credit_trg()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $$
DECLARE
  v_deduct numeric(12,2);
  v_ref text;
  v_new_balance numeric(12,2);
BEGIN
  IF NEW.status = 'delivered'::public.order_status
     AND OLD.status IS DISTINCT FROM 'delivered'::public.order_status
     AND NEW.payment_method = 'cash'::public.payment_method
     AND NEW.rider_id IS NOT NULL THEN

    v_deduct := public.fn_required_rider_cash_credit(
      NEW.service_type,
      NEW.subtotal,
      NEW.platform_fee,
      NEW.payment_method::text
    );

    IF v_deduct > 0 THEN
      v_ref := 'cash_settle_order_' || NEW.id::text;

      IF NOT EXISTS (
        SELECT 1 FROM public.rider_wallet_transactions
        WHERE rider_id = NEW.rider_id AND external_reference = v_ref
      ) THEN
        INSERT INTO public.rider_wallet_accounts (rider_id, balance)
        VALUES (NEW.rider_id, 0)
        ON CONFLICT (rider_id) DO NOTHING;

        UPDATE public.rider_wallet_accounts
        SET balance = balance - v_deduct,
            updated_at = now()
        WHERE rider_id = NEW.rider_id
        RETURNING balance INTO v_new_balance;

        INSERT INTO public.rider_wallet_transactions (
          rider_id, order_id, transaction_type, amount, balance_after,
          description, created_by, external_reference
        ) VALUES (
          NEW.rider_id,
          NEW.id,
          'cash_order_gp_debit',
          -v_deduct,
          v_new_balance,
          'หักเครดิตปิดงานเงินสด ออเดอร์ #' || COALESCE(NEW.order_no, NEW.id::text) || ' (สำรองจ่ายร้าน+ค่าระบบลูกค้า)',
          NEW.rider_id,
          v_ref
        );
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE OR REPLACE TRIGGER trg_settle_cash_order_credit
  AFTER UPDATE OF status ON public.orders
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_settle_cash_order_credit_trg();
