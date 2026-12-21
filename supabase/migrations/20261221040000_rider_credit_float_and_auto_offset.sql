-- DUMRI v7.22: Option 1 Hybrid Rider Credit Wallet
-- 1) Emergency negative float limit (default -300 THB, trusted -500 THB after 20 completed jobs, admin-configurable)
-- 2) Instant ฿0 transfer of ALL earnings INCLUDING today's PromptPay earnings into Credit Wallet
-- 3) 3-layer auto-settlement & debt lock:
--    - Layer 1: UI debt banner + exact PromptPay QR repayment (min ฿1 when negative) + SlipOK auto-verify
--    - Layer 2: Auto-Offset from next delivered PromptPay order's rider_payout + block external bank withdrawal while balance < 0
--    - Layer 3: Reserve active cash queue orders against float + block cash jobs when exhausted + 24h overdue online lock (fn_rider_set_online, trg_guard_rider_privileged_columns, fn_rider_accept_job, pg_cron auto-offline)
-- 4) Audit catch fix: Include delivered cash FOOD orders in merchant T+1 wallet payout (settled via rider credit wallet)

-- ---------------------------------------------------------------------------
-- 1. Schema Upgrades
-- ---------------------------------------------------------------------------
ALTER TABLE public.rider_wallet_accounts
  ADD COLUMN IF NOT EXISTS credit_limit_override numeric(12,2),
  ADD COLUMN IF NOT EXISTS negative_since timestamptz,
  ADD COLUMN IF NOT EXISTS credit_limit_updated_by bigint REFERENCES public.users(id),
  ADD COLUMN IF NOT EXISTS credit_limit_updated_at timestamptz;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.rider_wallet_accounts'::regclass
      AND conname = 'rider_wallet_accounts_credit_limit_override_check'
  ) THEN
    ALTER TABLE public.rider_wallet_accounts
      ADD CONSTRAINT rider_wallet_accounts_credit_limit_override_check
      CHECK (credit_limit_override IS NULL OR (credit_limit_override >= 0 AND credit_limit_override <= 5000));
  END IF;
END $$;

UPDATE public.rider_wallet_accounts
SET negative_since = COALESCE(negative_since, updated_at, now())
WHERE balance < 0 AND negative_since IS NULL;

ALTER TABLE public.rider_wallet_transactions
  DROP CONSTRAINT IF EXISTS rider_wallet_transactions_transaction_type_check;

ALTER TABLE public.rider_wallet_transactions
  ADD CONSTRAINT rider_wallet_transactions_transaction_type_check
  CHECK (
    transaction_type = ANY (
      ARRAY[
        'cash_order_gp_debit'::text,
        'manual_adjustment'::text,
        'wallet_topup'::text,
        'gp_reversal'::text,
        'earnings_auto_offset'::text,
        'earnings_manual_transfer'::text
      ]
    )
  );

-- Ensure platform_finance_settings_v1 carries Option 1 policy defaults without overwriting existing keys
UPDATE public.app_settings
SET value = (
  COALESCE(
    CASE WHEN pg_typeof(value)::text = 'jsonb' THEN value::jsonb ELSE NULLIF(btrim(value::text), '')::jsonb END,
    '{}'::jsonb
  )
  || jsonb_build_object(
    'rider_default_negative_limit',
      COALESCE((CASE WHEN pg_typeof(value)::text = 'jsonb' THEN value::jsonb ELSE NULLIF(btrim(value::text), '')::jsonb END->>'rider_default_negative_limit')::numeric, 300),
    'rider_trusted_negative_limit',
      COALESCE((CASE WHEN pg_typeof(value)::text = 'jsonb' THEN value::jsonb ELSE NULLIF(btrim(value::text), '')::jsonb END->>'rider_trusted_negative_limit')::numeric, 500),
    'rider_trusted_min_jobs',
      COALESCE((CASE WHEN pg_typeof(value)::text = 'jsonb' THEN value::jsonb ELSE NULLIF(btrim(value::text), '')::jsonb END->>'rider_trusted_min_jobs')::integer, 20),
    'rider_debt_lock_hours',
      COALESCE((CASE WHEN pg_typeof(value)::text = 'jsonb' THEN value::jsonb ELSE NULLIF(btrim(value::text), '')::jsonb END->>'rider_debt_lock_hours')::integer, 24),
    'driver_credit_limit',
      COALESCE((CASE WHEN pg_typeof(value)::text = 'jsonb' THEN value::jsonb ELSE NULLIF(btrim(value::text), '')::jsonb END->>'rider_default_negative_limit')::numeric, 300)
  )
)::text
WHERE key = 'platform_finance_settings_v1';

-- ---------------------------------------------------------------------------
-- 2. Core Policy Evaluator (internal + authenticated self-wrapper)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_rider_credit_policy(p_rider_id bigint)
RETURNS TABLE(
  balance numeric(12,2),
  negative_limit numeric(12,2),
  active_cash_reserved numeric(12,2),
  effective_available_credit numeric(12,2),
  debt_amount numeric(12,2),
  negative_since timestamptz,
  debt_overdue_at timestamptz,
  is_debt_overdue boolean,
  is_cash_blocked boolean,
  lock_hours integer,
  completed_jobs integer,
  is_custom_limit boolean,
  default_negative_limit numeric(12,2),
  trusted_negative_limit numeric(12,2),
  trusted_min_jobs integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_raw_cfg text;
  v_cfg jsonb := '{}'::jsonb;
  v_default_limit numeric(12,2) := 300;
  v_trusted_limit numeric(12,2) := 500;
  v_trusted_min_jobs integer := 20;
  v_lock_hours integer := 24;
  v_is_verified boolean := false;
  v_completed_jobs integer := 0;
  v_balance numeric(12,2) := 0;
  v_override numeric(12,2) := NULL;
  v_neg_since timestamptz := NULL;
  v_neg_limit numeric(12,2) := 0;
  v_reserved numeric(12,2) := 0;
  v_effective numeric(12,2) := 0;
  v_debt numeric(12,2) := 0;
  v_overdue_at timestamptz := NULL;
  v_is_overdue boolean := false;
BEGIN
  SELECT value::text INTO v_raw_cfg
  FROM public.app_settings
  WHERE key = 'platform_finance_settings_v1'
  LIMIT 1;

  BEGIN
    IF v_raw_cfg IS NOT NULL AND btrim(v_raw_cfg) <> '' THEN
      v_cfg := v_raw_cfg::jsonb;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_cfg := '{}'::jsonb;
  END;

  v_default_limit := LEAST(2000, GREATEST(0, ROUND(COALESCE((v_cfg->>'rider_default_negative_limit')::numeric, 300), 2)));
  v_trusted_limit := LEAST(5000, GREATEST(v_default_limit, ROUND(COALESCE((v_cfg->>'rider_trusted_negative_limit')::numeric, 500), 2)));
  v_trusted_min_jobs := LEAST(500, GREATEST(1, COALESCE((v_cfg->>'rider_trusted_min_jobs')::integer, 20)));
  v_lock_hours := LEAST(168, GREATEST(6, COALESCE((v_cfg->>'rider_debt_lock_hours')::integer, 24)));

  SELECT COALESCE(rp.is_verified, false), COALESCE(rp.completed_jobs, 0)
    INTO v_is_verified, v_completed_jobs
  FROM public.rider_profiles rp
  WHERE rp.user_id = p_rider_id;

  SELECT
    COALESCE(wa.balance, 0),
    wa.credit_limit_override,
    wa.negative_since
  INTO v_balance, v_override, v_neg_since
  FROM public.rider_wallet_accounts wa
  WHERE wa.rider_id = p_rider_id;

  v_balance := ROUND(COALESCE(v_balance, 0), 2);
  v_is_verified := COALESCE(v_is_verified, false);
  v_completed_jobs := COALESCE(v_completed_jobs, 0);

  IF NOT v_is_verified THEN
    v_neg_limit := 0;
  ELSIF v_override IS NOT NULL THEN
    v_neg_limit := LEAST(5000, GREATEST(0, ROUND(v_override, 2)));
  ELSIF v_completed_jobs >= v_trusted_min_jobs THEN
    v_neg_limit := v_trusted_limit;
  ELSE
    v_neg_limit := v_default_limit;
  END IF;

  SELECT COALESCE(
    SUM(
      public.fn_required_rider_cash_credit(
        o.service_type,
        o.subtotal,
        o.platform_fee,
        o.payment_method::text
      )
    ),
    0
  )::numeric(12,2)
  INTO v_reserved
  FROM public.orders o
  WHERE o.rider_id = p_rider_id
    AND o.payment_method = 'cash'::public.payment_method
    AND o.status IN (
      'rider_assigned'::public.order_status,
      'picked_up'::public.order_status,
      'delivering'::public.order_status
    );

  v_reserved := ROUND(COALESCE(v_reserved, 0), 2);
  v_effective := ROUND(v_balance + v_neg_limit - v_reserved, 2);
  v_debt := GREATEST(0, ROUND(-v_balance, 2));

  IF v_balance < 0 AND v_neg_since IS NOT NULL THEN
    v_overdue_at := v_neg_since + make_interval(hours => v_lock_hours);
    v_is_overdue := now() >= v_overdue_at;
  ELSE
    v_overdue_at := NULL;
    v_is_overdue := false;
  END IF;

  RETURN QUERY SELECT
    v_balance,
    v_neg_limit,
    v_reserved,
    v_effective,
    v_debt,
    CASE WHEN v_balance < 0 THEN v_neg_since ELSE NULL END,
    v_overdue_at,
    v_is_overdue,
    (v_is_overdue OR v_effective <= 0),
    v_lock_hours,
    v_completed_jobs,
    (v_override IS NOT NULL),
    v_default_limit,
    v_trusted_limit,
    v_trusted_min_jobs;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_credit_policy(bigint) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_get_my_rider_credit_policy()
RETURNS TABLE(
  balance numeric(12,2),
  negative_limit numeric(12,2),
  active_cash_reserved numeric(12,2),
  effective_available_credit numeric(12,2),
  debt_amount numeric(12,2),
  negative_since timestamptz,
  debt_overdue_at timestamptz,
  is_debt_overdue boolean,
  is_cash_blocked boolean,
  lock_hours integer,
  completed_jobs integer,
  is_custom_limit boolean,
  default_negative_limit numeric(12,2),
  trusted_negative_limit numeric(12,2),
  trusted_min_jobs integer
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น' USING ERRCODE = '42501';
  END IF;
  RETURN QUERY SELECT * FROM public.fn_rider_credit_policy(v_me);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_get_my_rider_credit_policy() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_my_rider_credit_policy() TO authenticated;

-- ---------------------------------------------------------------------------
-- 3. Upgrade fn_compute_rider_earnings_summary & fn_get_t_plus_one_summary
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_compute_rider_earnings_summary(p_rider_id bigint)
RETURNS TABLE(
  total_balance numeric,
  withdrawable_amount numeric,
  locked_today_amount numeric,
  today_order_count integer,
  bangkok_cutoff_at timestamp with time zone
)
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_today_start timestamptz := date_trunc('day', now() AT TIME ZONE 'Asia/Bangkok') AT TIME ZONE 'Asia/Bangkok';
  v_orders_promptpay numeric(14,2) := 0;
  v_orders_bonus numeric(14,2) := 0;
  v_laundry_leg1 numeric(14,2) := 0;
  v_laundry_leg2 numeric(14,2) := 0;
  v_claim_total numeric(14,2) := 0;
  v_total_gross numeric(14,2) := 0;
  v_already_withdrawn numeric(14,2) := 0;
  v_today_internal_transfers numeric(14,2) := 0;
  v_today_orders_promptpay numeric(14,2) := 0;
  v_today_orders_count integer := 0;
  v_today_laundry_leg1 numeric(14,2) := 0;
  v_today_laundry_leg1_count integer := 0;
  v_today_laundry_leg2 numeric(14,2) := 0;
  v_today_laundry_leg2_count integer := 0;
  v_today_claim_total numeric(14,2) := 0;
  v_today_claim_count integer := 0;
  v_today_unsettled numeric(14,2) := 0;
  v_today_unsettled_net numeric(14,2) := 0;
  v_today_bonus_before numeric(14,2) := 0;
  v_total_balance numeric(14,2) := 0;
  v_withdrawable numeric(14,2) := 0;
  v_locked numeric(14,2) := 0;
BEGIN
  SELECT
    COALESCE(SUM(CASE
      WHEN o.payment_method <> 'cash'::public.payment_method
       AND o.payment_status = 'paid'::public.payment_status
      THEN COALESCE(o.rider_payout, 0) ELSE 0 END), 0),
    FLOOR(COUNT(*) FILTER (WHERE COALESCE(o.subtotal, 0) >= 100) / 2.0),
    FLOOR(COUNT(*) FILTER (
      WHERE COALESCE(o.subtotal, 0) >= 100
        AND COALESCE(o.delivered_at, o.placed_at) < v_today_start
    ) / 2.0),
    COALESCE(SUM(CASE
      WHEN o.payment_method <> 'cash'::public.payment_method
       AND o.payment_status = 'paid'::public.payment_status
       AND COALESCE(o.delivered_at, o.placed_at) >= v_today_start
      THEN COALESCE(o.rider_payout, 0) ELSE 0 END), 0),
    COUNT(*) FILTER (
      WHERE o.payment_method <> 'cash'::public.payment_method
        AND o.payment_status = 'paid'::public.payment_status
        AND COALESCE(o.delivered_at, o.placed_at) >= v_today_start
    )::integer
  INTO
    v_orders_promptpay,
    v_orders_bonus,
    v_today_bonus_before,
    v_today_orders_promptpay,
    v_today_orders_count
  FROM public.orders o
  WHERE o.rider_id = p_rider_id
    AND o.status = 'delivered'::public.order_status
    AND COALESCE(o.gp_exclusion_reason, '') <> 'DUMRI Laundry GP 0% pass-through';

  SELECT
    COALESCE(SUM(lo.leg1_delivery_fee), 0),
    COALESCE(SUM(CASE WHEN COALESCE(lo.paid_at, lo.updated_at) >= v_today_start THEN lo.leg1_delivery_fee ELSE 0 END), 0),
    COUNT(*) FILTER (WHERE COALESCE(lo.paid_at, lo.updated_at) >= v_today_start)::integer
  INTO v_laundry_leg1, v_today_laundry_leg1, v_today_laundry_leg1_count
  FROM public.laundry_orders lo
  WHERE lo.leg1_rider_id = p_rider_id
    AND lo.payment_status = 'paid'
    AND lo.leg1_status = 'delivered';

  SELECT
    COALESCE(SUM(lo.leg2_delivery_fee), 0),
    COALESCE(SUM(CASE WHEN COALESCE(lo.completed_at, lo.updated_at) >= v_today_start THEN lo.leg2_delivery_fee ELSE 0 END), 0),
    COUNT(*) FILTER (WHERE COALESCE(lo.completed_at, lo.updated_at) >= v_today_start)::integer
  INTO v_laundry_leg2, v_today_laundry_leg2, v_today_laundry_leg2_count
  FROM public.laundry_orders lo
  WHERE lo.leg2_rider_id = p_rider_id
    AND lo.payment_status = 'paid'
    AND lo.status = 'completed';

  SELECT
    COALESCE(SUM(cp.rider_delivery_fee_comp + cp.rider_food_reimbursement), 0),
    COALESCE(SUM(CASE
      WHEN cp.created_at >= v_today_start
      THEN cp.rider_delivery_fee_comp + cp.rider_food_reimbursement
      ELSE 0
    END), 0),
    COUNT(*) FILTER (
      WHERE cp.created_at >= v_today_start
        AND (cp.rider_delivery_fee_comp + cp.rider_food_reimbursement) > 0
    )::integer
  INTO v_claim_total, v_today_claim_total, v_today_claim_count
  FROM public.platform_claim_payouts cp
  WHERE cp.rider_id = p_rider_id
    AND cp.status = 'credited';

  SELECT COALESCE(SUM(w.amount), 0)
  INTO v_already_withdrawn
  FROM public.withdrawal_requests w
  WHERE w.requester_type = 'rider'
    AND w.requester_id = p_rider_id
    AND w.status IN ('pending', 'completed');

  -- Internal transfers today (E2C-* manual transfer or AOFF-* auto-offset) consume today's locked portion FIRST
  -- so yesterday's T+1 withdrawable earnings remain intact while external bank withdrawals (WD-*) cannot bypass T+1.
  SELECT COALESCE(SUM(w.amount), 0)
  INTO v_today_internal_transfers
  FROM public.withdrawal_requests w
  WHERE w.requester_type = 'rider'
    AND w.requester_id = p_rider_id
    AND w.status = 'completed'
    AND w.created_at >= v_today_start
    AND (w.request_code LIKE 'E2C-%' OR w.request_code LIKE 'AOFF-%');

  v_total_gross := ROUND(v_orders_promptpay + v_orders_bonus + v_laundry_leg1 + v_laundry_leg2 + v_claim_total, 2);
  v_total_balance := GREATEST(0, ROUND(v_total_gross - v_already_withdrawn, 2));
  v_today_unsettled := GREATEST(
    0,
    ROUND(
      v_today_orders_promptpay
      + GREATEST(0, v_orders_bonus - v_today_bonus_before)
      + v_today_laundry_leg1
      + v_today_laundry_leg2
      + v_today_claim_total,
      2
    )
  );
  v_today_unsettled_net := GREATEST(0, ROUND(v_today_unsettled - v_today_internal_transfers, 2));
  v_withdrawable := GREATEST(0, ROUND(v_total_balance - v_today_unsettled_net, 2));
  v_locked := GREATEST(0, ROUND(v_total_balance - v_withdrawable, 2));

  RETURN QUERY SELECT
    v_total_balance,
    v_withdrawable,
    v_locked,
    (v_today_orders_count + v_today_laundry_leg1_count + v_today_laundry_leg2_count + v_today_claim_count)::integer,
    v_today_start;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_compute_rider_earnings_summary(bigint) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_get_t_plus_one_summary(p_requester_type text, p_requester_id bigint DEFAULT NULL::bigint)
RETURNS jsonb
LANGUAGE plpgsql
STABLE
SECURITY DEFINER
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
  v_claim_total numeric := 0;
  v_today_claim numeric := 0;
  v_today_claim_count integer := 0;
  v_r_summary record;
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
    SELECT * INTO v_r_summary FROM public.fn_compute_rider_earnings_summary(v_target_id);
    v_total_balance := COALESCE(v_r_summary.total_balance, 0);
    v_withdrawable := COALESCE(v_r_summary.withdrawable_amount, 0);
    v_locked_today := COALESCE(v_r_summary.locked_today_amount, 0);
    v_today_count := COALESCE(v_r_summary.today_order_count, 0);
    v_today_start := COALESCE(v_r_summary.bangkok_cutoff_at, v_today_start);
  ELSE
    SELECT
      COALESCE(SUM(cp.merchant_food_payout_comp), 0),
      COALESCE(SUM(CASE WHEN cp.created_at >= v_today_start THEN cp.merchant_food_payout_comp ELSE 0 END), 0),
      COUNT(*) FILTER (WHERE cp.created_at >= v_today_start AND cp.merchant_food_payout_comp > 0)::integer
    INTO v_claim_total, v_today_claim, v_today_claim_count
    FROM public.platform_claim_payouts cp
    WHERE cp.merchant_id = v_target_id
      AND cp.status = 'credited';

    -- Cash FOOD orders are settled cashless at the shop via Rider Credit Wallet and paid out to merchants T+1
    SELECT GREATEST(0, COALESCE(
      (SELECT SUM(o.merchant_payout)
       FROM public.orders o
       WHERE o.merchant_id = v_target_id
         AND o.status = 'delivered'::public.order_status
         AND (o.payment_method <> 'cash'::public.payment_method OR COALESCE(o.service_type, 'food') = 'food')
         AND o.payment_status = 'paid'::public.payment_status),
      0
    ) + v_claim_total - COALESCE(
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
      AND (o.payment_method <> 'cash'::public.payment_method OR COALESCE(o.service_type, 'food') = 'food')
      AND o.payment_status = 'paid'::public.payment_status
      AND COALESCE(o.delivered_at, o.placed_at) >= v_today_start;

    v_today_unsettled := GREATEST(0, ROUND(COALESCE(v_today_unsettled, 0) + v_today_claim, 2));
    v_today_count := COALESCE(v_today_count, 0) + COALESCE(v_today_claim_count, 0);
    v_total_balance := GREATEST(0, ROUND(COALESCE(v_total_balance, 0), 2));
    v_withdrawable := GREATEST(0, ROUND(v_total_balance - v_today_unsettled, 2));
    v_locked_today := GREATEST(0, ROUND(v_total_balance - v_withdrawable, 2));
  END IF;

  RETURN jsonb_build_object(
    'total_balance', v_total_balance,
    'withdrawable_amount', v_withdrawable,
    'locked_today_amount', v_locked_today,
    'today_order_count', v_today_count,
    'bangkok_cutoff_at', v_today_start
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_get_t_plus_one_summary(text, bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_t_plus_one_summary(text, bigint) TO authenticated;

-- ---------------------------------------------------------------------------
-- 4. Upgrade fn_service_transfer_rider_earnings_to_credit (allow TODAY's earnings)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_service_transfer_rider_earnings_to_credit(
  p_rider_id bigint,
  p_amount numeric,
  p_actor_name text DEFAULT NULL::text,
  p_actor_phone text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_amt numeric(12,2) := ROUND(COALESCE(p_amount, 0), 2);
  v_rider_status public.user_status;
  v_available numeric(12,2) := 0;
  v_transfer_ref text;
  v_next_bal numeric(12,2);
  v_now timestamptz := now();
  v_name text := COALESCE(NULLIF(btrim(p_actor_name), ''), 'ไรเดอร์ #' || p_rider_id::text);
  v_phone text := COALESCE(btrim(p_actor_phone), '');
BEGIN
  IF v_amt <= 0 OR v_amt > 50000 THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 400, 'error', 'จำนวนเงินที่ต้องการโยกต้องมากกว่า 0 และไม่เกิน ฿50,000 บาทครับ');
  END IF;

  PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || p_rider_id::text));

  SELECT status INTO v_rider_status FROM public.users WHERE id = p_rider_id;
  IF NOT FOUND OR v_rider_status IS DISTINCT FROM 'active'::public.user_status THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 403, 'error', 'บัญชีไรเดอร์ไม่พร้อมใช้งานหรือถูกระงับสิทธิ์');
  END IF;

  -- Option 1: allow transferring ALL settled earnings INCLUDING TODAY's PromptPay earnings (0฿ fee, funds stay inside DUMRI)
  SELECT COALESCE(s.total_balance, 0)
    INTO v_available
  FROM public.fn_compute_rider_earnings_summary(p_rider_id) s;

  IF v_amt > v_available THEN
    RETURN jsonb_build_object(
      'ok', false,
      'status_code', 409,
      'code', 'INSUFFICIENT_EARNINGS',
      'availableEarnings', v_available,
      'error', 'ยอดกระเป๋ารายได้คงเหลือไม่เพียงพอ (พร้อมโยกรวมค่ารอบวันนี้ ฿' || to_char(v_available, 'FM999,999,990.00') || ')'
    );
  END IF;

  v_transfer_ref := 'E2C-' || to_char(v_now, 'YYMMDDHH24MISS') || '-' || substr(md5(random()::text), 1, 4);

  INSERT INTO public.withdrawal_requests (
    request_code, requester_type, requester_id, requester_name, requester_phone,
    amount, bank_name, account_number, account_holder_name,
    status, transfer_ref, admin_note, resolved_at
  ) VALUES (
    v_transfer_ref, 'rider', p_rider_id, v_name, v_phone,
    v_amt, 'โยกเข้ากระเป๋าเครดิตรับงาน DUMRI (ฟรี 0฿)', 'CREDIT-' || p_rider_id::text, v_name,
    'completed', v_transfer_ref, 'โอนย้ายภายในจากกระเป๋ารายได้ (รวมค่ารอบวันนี้) เข้ากระเป๋าเครดิตรับงานทันที (0฿)', v_now
  );

  INSERT INTO public.rider_wallet_accounts (rider_id, balance, negative_since, updated_at)
  VALUES (p_rider_id, v_amt, NULL, v_now)
  ON CONFLICT (rider_id) DO UPDATE
    SET balance = ROUND(public.rider_wallet_accounts.balance + v_amt, 2),
        negative_since = CASE
          WHEN ROUND(public.rider_wallet_accounts.balance + v_amt, 2) >= 0 THEN NULL
          ELSE public.rider_wallet_accounts.negative_since
        END,
        updated_at = v_now
  RETURNING balance INTO v_next_bal;

  INSERT INTO public.rider_wallet_transactions (
    rider_id, order_id, transaction_type, amount, balance_after,
    description, created_by, external_reference
  ) VALUES (
    p_rider_id, NULL, 'earnings_manual_transfer', v_amt, v_next_bal,
    'โยกเงินจากกระเป๋ารายได้ (รวมค่ารอบวันนี้) เข้าเครดิตรับงานทันที (ฟรี 0฿ • ' || v_transfer_ref || ')',
    p_rider_id, 'earnings_to_credit_' || v_transfer_ref
  );

  RETURN jsonb_build_object(
    'ok', true,
    'transferRef', v_transfer_ref,
    'transferredAmount', v_amt,
    'newCreditBalance', v_next_bal,
    'remainingEarnings', GREATEST(0, ROUND(v_available - v_amt, 2))
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_service_transfer_rider_earnings_to_credit(bigint, numeric, text, text) FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 5. Upgrade fn_request_withdrawal (block rider external withdrawal while credit < 0)
-- ---------------------------------------------------------------------------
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
  v_rider_credit_bal numeric(12,2) := 0;
  v_code text;
  v_req_id bigint;
  v_is_verified boolean := false;
  v_prof_bank_name text := '';
  v_prof_bank_account text := '';
  v_prof_holder_name text := '';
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

  PERFORM pg_advisory_xact_lock(hashtext(p_requester_type || '_ledger:' || v_me::text));

  SELECT * INTO v_user FROM public.users WHERE id = v_me AND status = 'active'::public.user_status;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'บัญชีไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  IF p_requester_type = 'rider' THEN
    SELECT COALESCE(wa.balance, 0) INTO v_rider_credit_bal
    FROM public.rider_wallet_accounts wa
    WHERE wa.rider_id = v_me;

    IF COALESCE(v_rider_credit_bal, 0) < 0 THEN
      RAISE EXCEPTION 'ไม่สามารถถอนเงินรายได้ได้ เนื่องจากมียอดเงินสดค้างส่งคืนระบบ ฿% กรุณาเคลียร์ยอดเครดิต (โอนผ่าน QR หรือโยกจากรายได้) ให้เป็น ฿0 ก่อนถอนเงิน',
        ROUND(ABS(v_rider_credit_bal), 2)
        USING ERRCODE = 'P0001';
    END IF;

    SELECT rp.is_verified,
           btrim(COALESCE(rp.bank_name, '')),
           btrim(COALESCE(rp.bank_account, '')),
           btrim(COALESCE(rp.bank_account_name, ''))
      INTO v_is_verified, v_prof_bank_name, v_prof_bank_account, v_prof_holder_name
    FROM public.rider_profiles rp
    WHERE rp.user_id = v_me;
  ELSE
    SELECT mp.is_verified,
           btrim(COALESCE(mp.bank_name, '')),
           btrim(COALESCE(mp.bank_account, '')),
           btrim(COALESCE(mp.bank_account_name, ''))
      INTO v_is_verified, v_prof_bank_name, v_prof_bank_account, v_prof_holder_name
    FROM public.merchant_profiles mp
    WHERE mp.user_id = v_me;
  END IF;

  IF NOT COALESCE(v_is_verified, false) THEN
    RAISE EXCEPTION 'บัญชีของคุณยังไม่ผ่านการยืนยันตัวตน (KYC) จึงยังไม่สามารถถอนเงินได้' USING ERRCODE = '42501';
  END IF;
  IF v_prof_bank_name = '' OR v_prof_bank_name = 'รอระบุธนาคาร'
     OR v_prof_bank_account = '' OR v_prof_bank_account = 'รอระบุเลขบัญชี' THEN
    RAISE EXCEPTION 'กรุณาตั้งค่าและยืนยันบัญชีธนาคารรับเงินกับแอดมินก่อนแจ้งถอนเงิน' USING ERRCODE = '22023';
  END IF;

  v_prof_holder_name := COALESCE(NULLIF(v_prof_holder_name, ''), NULLIF(btrim(COALESCE(v_user.full_name, '')), ''), 'พาร์ทเนอร์ DUMRI');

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

  INSERT INTO public.withdrawal_requests (
    request_code, requester_type, requester_id, requester_name, requester_phone,
    amount, bank_name, account_number, account_holder_name, status
  ) VALUES (
    v_code, p_requester_type, v_me, v_user.full_name, v_user.phone,
    v_amount, v_prof_bank_name, v_prof_bank_account, v_prof_holder_name, 'pending'
  ) RETURNING id INTO v_req_id;

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_req_id,
    'request_code', v_code,
    'amount', v_amount,
    'bank_name', v_prof_bank_name,
    'account_number', v_prof_bank_account,
    'account_holder_name', v_prof_holder_name,
    'status', 'pending'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_request_withdrawal(text, numeric, text, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_request_withdrawal(text, numeric, text, text, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 6. Upgrade fn_settle_cash_order_credit_trg (Cash Debit + PromptPay Auto-Offset)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_settle_cash_order_credit_trg()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_deduct numeric(12,2);
  v_cur_bal numeric(12,2);
  v_offset_amt numeric(12,2);
  v_new_balance numeric(12,2);
  v_ref text;
  v_aoff_code text;
  v_name text;
  v_phone text;
BEGIN
  IF NEW.status = 'delivered'::public.order_status
     AND OLD.status IS DISTINCT FROM 'delivered'::public.order_status
     AND NEW.rider_id IS NOT NULL THEN

    PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || NEW.rider_id::text));

    -- Branch A: Cash order delivered -> deduct subtotal + customer platform fee from rider credit wallet
    IF NEW.payment_method = 'cash'::public.payment_method THEN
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
          INSERT INTO public.rider_wallet_accounts (rider_id, balance, negative_since)
          VALUES (NEW.rider_id, 0, NULL)
          ON CONFLICT (rider_id) DO NOTHING;

          UPDATE public.rider_wallet_accounts
          SET balance = ROUND(balance - v_deduct, 2),
              negative_since = CASE
                WHEN ROUND(balance - v_deduct, 2) < 0 THEN COALESCE(negative_since, now())
                ELSE NULL
              END,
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

          IF v_new_balance < 0 THEN
            INSERT INTO public.notifications (user_id, type, title, body, order_id)
            VALUES (
              NEW.rider_id,
              'payment'::public.notif_type,
              '⚠️ ยอดเงินสดค้างส่งคืนระบบ ฿' || to_char(ABS(v_new_balance), 'FM999,999,990.00'),
              'กรุณาโอนคืนผ่าน QR พร้อมเพย์ โยกจากกระเป๋ารายได้ หรือรับงานพร้อมเพย์เพื่อหักกลบอัตโนมัติภายใน 24 ชม. (หากเกินกำหนดระบบจะปิดรับงานชั่วคราว)',
              NEW.id
            );
          END IF;
        END IF;
      END IF;

    -- Branch B: Paid PromptPay order delivered -> Auto-Offset rider's negative credit balance immediately
    ELSIF NEW.payment_status = 'paid'::public.payment_status
          AND COALESCE(NEW.rider_payout, 0) > 0 THEN
      INSERT INTO public.rider_wallet_accounts (rider_id, balance, negative_since)
      VALUES (NEW.rider_id, 0, NULL)
      ON CONFLICT (rider_id) DO NOTHING;

      SELECT balance INTO v_cur_bal
      FROM public.rider_wallet_accounts
      WHERE rider_id = NEW.rider_id
      FOR UPDATE;

      IF COALESCE(v_cur_bal, 0) < 0 THEN
        v_ref := 'auto_offset_order_' || NEW.id::text;

        IF NOT EXISTS (
          SELECT 1 FROM public.rider_wallet_transactions
          WHERE rider_id = NEW.rider_id AND external_reference = v_ref
        ) THEN
          v_offset_amt := ROUND(LEAST(ABS(v_cur_bal), COALESCE(NEW.rider_payout, 0)), 2);

          IF v_offset_amt > 0 THEN
            SELECT COALESCE(NULLIF(btrim(u.full_name), ''), 'ไรเดอร์ #' || NEW.rider_id::text),
                   COALESCE(btrim(u.phone), '')
              INTO v_name, v_phone
            FROM public.users u
            WHERE u.id = NEW.rider_id;

            v_aoff_code := 'AOFF-' || NEW.id::text || '-' || to_char(now(), 'YYMMDDHH24MISS');

            INSERT INTO public.withdrawal_requests (
              request_code, requester_type, requester_id, requester_name, requester_phone,
              amount, bank_name, account_number, account_holder_name,
              status, transfer_ref, admin_note, resolved_at
            ) VALUES (
              v_aoff_code, 'rider', NEW.rider_id, COALESCE(v_name, 'ไรเดอร์ #' || NEW.rider_id::text), COALESCE(v_phone, ''),
              v_offset_amt, 'หักกลบยอดค้างส่งเครดิตอัตโนมัติ (Auto-Offset)', 'CREDIT-' || NEW.rider_id::text,
              COALESCE(v_name, 'ไรเดอร์ #' || NEW.rider_id::text),
              'completed', v_aoff_code, 'หักกลบจากค่ารอบงานพร้อมเพย์ #' || COALESCE(NEW.order_no, NEW.id::text), now()
            );

            UPDATE public.rider_wallet_accounts
            SET balance = ROUND(balance + v_offset_amt, 2),
                negative_since = CASE
                  WHEN ROUND(balance + v_offset_amt, 2) >= 0 THEN NULL
                  ELSE negative_since
                END,
                updated_at = now()
            WHERE rider_id = NEW.rider_id
            RETURNING balance INTO v_new_balance;

            INSERT INTO public.rider_wallet_transactions (
              rider_id, order_id, transaction_type, amount, balance_after,
              description, created_by, external_reference
            ) VALUES (
              NEW.rider_id,
              NEW.id,
              'earnings_auto_offset',
              v_offset_amt,
              v_new_balance,
              'หักกลบยอดค้างส่งอัตโนมัติจากค่ารอบงานพร้อมเพย์ #' || COALESCE(NEW.order_no, NEW.id::text),
              NEW.rider_id,
              v_ref
            );

            INSERT INTO public.notifications (user_id, type, title, body, order_id)
            VALUES (
              NEW.rider_id,
              'payment'::public.notif_type,
              CASE
                WHEN v_new_balance >= 0 THEN '✅ หักกลบยอดค้างส่งครบแล้ว!'
                ELSE '🔄 หักกลบยอดค้างส่งอัตโนมัติ +฿' || to_char(v_offset_amt, 'FM999,999,990.00')
              END,
              CASE
                WHEN v_new_balance >= 0 THEN
                  'ระบบหักกลบค่ารอบงาน #' || COALESCE(NEW.order_no, NEW.id::text) || ' จำนวน ฿' || to_char(v_offset_amt, 'FM999,999,990.00') || ' เรียบร้อยแล้ว เครดิตคงเหลือ ฿' || to_char(v_new_balance, 'FM999,999,990.00')
                ELSE
                  'ระบบหักกลบค่ารอบงาน #' || COALESCE(NEW.order_no, NEW.id::text) || ' จำนวน ฿' || to_char(v_offset_amt, 'FM999,999,990.00') || ' คงเหลือค้างส่ง ฿' || to_char(ABS(v_new_balance), 'FM999,999,990.00')
              END,
              NEW.id
            );
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;

  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_settle_cash_order_credit_trg() FROM PUBLIC, anon, authenticated;

-- ---------------------------------------------------------------------------
-- 7. Maintain negative_since across Top-Up & Admin Adjustment RPCs
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_service_approve_rider_topup(
  p_topup_id bigint,
  p_decision text,
  p_reviewer_id bigint,
  p_reject_reason text DEFAULT NULL::text,
  p_bank_trans_ref text DEFAULT NULL::text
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
BEGIN
  IF p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'decision must be approved or rejected' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_req
  FROM public.rider_credit_topup_requests
  WHERE id = p_topup_id
  FOR UPDATE;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 404, 'error', 'ไม่พบคำขอเติมเครดิตนี้');
  END IF;

  IF v_req.status <> 'pending' THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', 'คำขอนี้ถูกดำเนินการไปแล้ว (สถานะ: ' || v_req.status || ')');
  END IF;

  IF p_decision = 'rejected' THEN
    UPDATE public.rider_credit_topup_requests
    SET status = 'rejected',
        reject_reason = COALESCE(NULLIF(btrim(p_reject_reason), ''), 'สลิปไม่ถูกต้องหรือไม่พบยอดเงินโอนเข้าบัญชี'),
        reviewed_by = p_reviewer_id,
        reviewed_at = v_now
    WHERE id = p_topup_id AND status = 'pending';

    INSERT INTO public.notifications(user_id, type, title, body)
    VALUES (
      v_req.rider_id,
      'payment'::public.notif_type,
      '❌ คำขอเติมเครดิตไม่ผ่านการอนุมัติ',
      'คำขอ ' || v_req.request_code || ' (฿' || to_char(v_req.amount, 'FM999,999,990.00') || ') ถูกปฏิเสธ: ' ||
        COALESCE(NULLIF(btrim(p_reject_reason), ''), 'กรุณาตรวจสอบสลิปและส่งใหม่อีกครั้ง')
    );

    RETURN jsonb_build_object('ok', true, 'id', p_topup_id, 'status', 'rejected');
  END IF;

  v_credit_amt := ROUND(GREATEST(0, COALESCE(v_req.amount, 0)), 2);

  UPDATE public.rider_credit_topup_requests
  SET status = 'approved',
      bank_trans_ref = COALESCE(NULLIF(btrim(p_bank_trans_ref), ''), v_req.bank_trans_ref),
      reviewed_by = p_reviewer_id,
      reviewed_at = v_now
  WHERE id = p_topup_id AND status = 'pending';

  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'status_code', 409, 'error', 'คำขอนี้ถูกอนุมัติไปแล้ว');
  END IF;

  INSERT INTO public.rider_wallet_accounts (rider_id, balance, negative_since, updated_at)
  VALUES (v_req.rider_id, v_credit_amt, NULL, v_now)
  ON CONFLICT (rider_id) DO UPDATE
    SET balance = ROUND(public.rider_wallet_accounts.balance + v_credit_amt, 2),
        negative_since = CASE
          WHEN ROUND(public.rider_wallet_accounts.balance + v_credit_amt, 2) >= 0 THEN NULL
          ELSE public.rider_wallet_accounts.negative_since
        END,
        updated_at = v_now
  RETURNING balance INTO v_next_bal;

  INSERT INTO public.rider_wallet_transactions (
    rider_id, order_id, transaction_type, amount, balance_after,
    description, created_by, external_reference
  ) VALUES (
    v_req.rider_id,
    NULL,
    'wallet_topup',
    v_credit_amt,
    v_next_bal,
    'เติมเครดิตรับงานผ่านพร้อมเพย์ (' || v_req.request_code || ')' ||
      CASE WHEN NULLIF(btrim(p_bank_trans_ref), '') IS NOT NULL THEN ' อ้างอิง ' || btrim(p_bank_trans_ref) ELSE '' END,
    p_reviewer_id,
    v_req.request_code
  )
  RETURNING id INTO v_tx_id;

  UPDATE public.rider_credit_topup_requests
  SET wallet_tx_id = v_tx_id
  WHERE id = p_topup_id;

  INSERT INTO public.notifications(user_id, type, title, body)
  VALUES (
    v_req.rider_id,
    'payment'::public.notif_type,
    '✅ เติมเครดิตสำเร็จ +฿' || to_char(v_credit_amt, 'FM999,999,990.00'),
    'คำขอ ' || v_req.request_code || ' ได้รับอนุมัติแล้ว ยอดเครดิตรับงานคงเหลือ ฿' || to_char(v_next_bal, 'FM999,999,990.00')
  );

  RETURN jsonb_build_object(
    'ok', true,
    'id', p_topup_id,
    'status', 'approved',
    'newCreditBalance', v_next_bal,
    'walletTxId', v_tx_id
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_service_approve_rider_topup(bigint, text, bigint, text, text) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_record_rider_wallet_topup(
  p_rider_id bigint,
  p_amount numeric,
  p_reference text,
  p_note text DEFAULT NULL::text
)
RETURNS TABLE(rider_id bigint, balance numeric, transaction_id bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_balance numeric(12,2);
  v_tx_id bigint;
  v_reference text := btrim(COALESCE(p_reference,''));
  v_note text := btrim(COALESCE(p_note,''));
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;

  IF p_rider_id IS NULL OR p_amount IS NULL OR p_amount <= 0 OR p_amount > 100000 THEN
    RAISE EXCEPTION 'ยอดเติมเงินต้องมากกว่า 0 และไม่เกิน 100000 บาท' USING ERRCODE = '22023';
  END IF;

  IF length(v_reference) < 3 OR length(v_reference) > 200 THEN
    RAISE EXCEPTION 'เลขอ้างอิงต้องมีความยาว 3 ถึง 200 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF length(v_note) > 500 THEN
    RAISE EXCEPTION 'หมายเหตุต้องไม่เกิน 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  IF NOT EXISTS (
    SELECT 1
    FROM public.rider_profiles rp
    JOIN public.users u ON u.id = rp.user_id
    WHERE rp.user_id = p_rider_id
      AND u.role = 'rider'::public.user_role
  ) THEN
    RAISE EXCEPTION 'ไม่พบไรเดอร์';
  END IF;

  INSERT INTO public.rider_wallet_accounts(rider_id, balance, negative_since)
  VALUES (p_rider_id, 0, NULL)
  ON CONFLICT (rider_id) DO NOTHING;

  SELECT a.balance INTO v_balance
  FROM public.rider_wallet_accounts a
  WHERE a.rider_id = p_rider_id
  FOR UPDATE;

  UPDATE public.rider_wallet_accounts a
  SET balance = ROUND(a.balance + ROUND(p_amount,2), 2),
      negative_since = CASE
        WHEN ROUND(a.balance + ROUND(p_amount,2), 2) >= 0 THEN NULL
        ELSE a.negative_since
      END,
      updated_at = now()
  WHERE a.rider_id = p_rider_id
  RETURNING a.balance INTO v_balance;

  INSERT INTO public.rider_wallet_transactions(
    rider_id, order_id, transaction_type, amount, balance_after,
    description, created_by, external_reference
  )
  VALUES (
    p_rider_id, NULL, 'wallet_topup', ROUND(p_amount,2), v_balance,
    CASE WHEN v_note = '' THEN 'บันทึกเติมเงินโดยแอดมิน อ้างอิง: ' || v_reference
         ELSE 'บันทึกเติมเงินโดยแอดมิน อ้างอิง: ' || v_reference || ' | ' || v_note
    END,
    v_me, v_reference
  )
  RETURNING id INTO v_tx_id;

  RETURN QUERY SELECT p_rider_id, v_balance, v_tx_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_record_rider_wallet_topup(bigint, numeric, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_record_rider_wallet_topup(bigint, numeric, text, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_adjust_rider_wallet(
  p_rider_id bigint,
  p_amount numeric,
  p_reason text
)
RETURNS TABLE(rider_id bigint, balance numeric, transaction_id bigint)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_balance numeric(12,2);
  v_tx_id bigint;
  v_reason text := btrim(COALESCE(p_reason,''));
BEGIN
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE = '42501';
  END IF;
  IF p_rider_id IS NULL OR p_amount IS NULL OR p_amount = 0 OR abs(p_amount) > 100000 THEN
    RAISE EXCEPTION 'invalid wallet adjustment' USING ERRCODE = '22023';
  END IF;
  IF length(v_reason) < 8 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'เหตุผลต้องมีความยาว 8 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF NOT EXISTS (
    SELECT 1 FROM public.rider_profiles rp
    JOIN public.users u ON u.id = rp.user_id
    WHERE rp.user_id = p_rider_id AND u.role = 'rider'::public.user_role
  ) THEN
    RAISE EXCEPTION 'ไม่พบไรเดอร์';
  END IF;

  INSERT INTO public.rider_wallet_accounts(rider_id, balance, negative_since)
  VALUES (p_rider_id, 0, NULL)
  ON CONFLICT (rider_id) DO NOTHING;

  SELECT a.balance INTO v_balance
  FROM public.rider_wallet_accounts a
  WHERE a.rider_id = p_rider_id
  FOR UPDATE;

  UPDATE public.rider_wallet_accounts
  SET balance = ROUND(balance + ROUND(p_amount,2), 2),
      negative_since = CASE
        WHEN ROUND(balance + ROUND(p_amount,2), 2) >= 0 THEN NULL
        ELSE COALESCE(negative_since, now())
      END,
      updated_at = now()
  WHERE rider_wallet_accounts.rider_id = p_rider_id
  RETURNING rider_wallet_accounts.balance INTO v_balance;

  INSERT INTO public.rider_wallet_transactions(
    rider_id, order_id, transaction_type, amount, balance_after, description, created_by
  )
  VALUES (
    p_rider_id, NULL, 'manual_adjustment', ROUND(p_amount,2), v_balance, v_reason, v_me
  )
  RETURNING id INTO v_tx_id;

  RETURN QUERY SELECT p_rider_id, v_balance, v_tx_id;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_adjust_rider_wallet(bigint, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_adjust_rider_wallet(bigint, numeric, text) TO authenticated;

-- ---------------------------------------------------------------------------
-- 8. Guard Job Acceptance, Online Toggle, Direct Table Updates & Available Jobs
-- ---------------------------------------------------------------------------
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
  v_policy record;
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

  -- Consistent lock ordering to prevent races on concurrent cash job accepts
  PERFORM pg_advisory_xact_lock(hashtext('rider_accept:' || v_me::text));
  PERFORM pg_advisory_xact_lock(hashtext('rider_ledger:' || v_me::text));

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

  SELECT * INTO v_policy FROM public.fn_rider_credit_policy(v_me);

  IF COALESCE(v_policy.is_debt_overdue, false) THEN
    RAISE EXCEPTION 'บัญชีถูกล็อกชั่วคราวเนื่องจากมียอดเงินสดค้างส่ง ฿% เกิน % ชั่วโมง กรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกจากกระเป๋ารายได้เพื่อปลดล็อกทันที',
      v_policy.debt_amount, v_policy.lock_hours
      USING ERRCODE = 'P0001';
  END IF;

  v_required_credit := public.fn_required_rider_cash_credit(
    v_o.service_type,
    v_o.subtotal,
    v_o.platform_fee,
    v_o.payment_method::text
  );

  IF v_required_credit > 0 AND COALESCE(v_policy.effective_available_credit, 0) < v_required_credit THEN
    RAISE EXCEPTION 'วงเงินรับงานเงินสดไม่เพียงพอ (งานนี้ใช้ ฿% | เครดิต ฿% + วงเงินฉุกเฉิน ฿% - งานเงินสดค้าง ฿% = ใช้ได้ ฿%) กรุณาเติมเครดิตผ่าน QR โยกจากรายได้ หรือรับงานพร้อมเพย์เพื่อหักกลบก่อนครับ',
      v_required_credit,
      v_policy.balance,
      v_policy.negative_limit,
      v_policy.active_cash_reserved,
      v_policy.effective_available_credit
      USING ERRCODE = 'P0001';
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

REVOKE ALL ON FUNCTION public.fn_rider_accept_job(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_accept_job(bigint) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_rider_set_online(p_is_online boolean)
RETURNS boolean
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_status public.user_status;
  v_verified boolean;
  v_policy record;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR public.fn_my_role() IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'เฉพาะไรเดอร์ที่เข้าสู่ระบบเท่านั้น' USING ERRCODE = '42501';
  END IF;
  IF p_is_online IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุสถานะออนไลน์' USING ERRCODE = '22023';
  END IF;
  SELECT u.status, rp.is_verified INTO v_status, v_verified
  FROM public.users u JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, rp;
  IF NOT FOUND OR v_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่ได้รับอนุมัติหรือไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  IF p_is_online THEN
    SELECT * INTO v_policy FROM public.fn_rider_credit_policy(v_me);
    IF COALESCE(v_policy.is_debt_overdue, false) THEN
      RAISE EXCEPTION 'บัญชีถูกล็อกชั่วคราวเนื่องจากมียอดเงินสดค้างส่ง ฿% เกิน % ชั่วโมง กรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกจากกระเป๋ารายได้เพื่อปลดล็อกทันที',
        v_policy.debt_amount, v_policy.lock_hours
        USING ERRCODE = 'P0001';
    END IF;
  END IF;

  IF NOT p_is_online AND EXISTS (
    SELECT 1 FROM public.orders o WHERE o.rider_id = v_me
      AND o.status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status)
  ) THEN
    RAISE EXCEPTION 'ยังมีงานที่กำลังดำเนินการ กรุณาส่งงานให้เสร็จก่อนปิดสถานะออนไลน์';
  END IF;
  UPDATE public.rider_profiles SET is_online = p_is_online WHERE user_id = v_me;
  PERFORM public.fn_log(CASE WHEN p_is_online THEN 'RIDER_ONLINE' ELSE 'RIDER_OFFLINE' END, 'rider', v_me, CASE WHEN p_is_online THEN 'ไรเดอร์เปิดรับงาน' ELSE 'ไรเดอร์ปิดรับงาน' END);
  RETURN p_is_online;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_set_online(boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_set_online(boolean) TO authenticated;

CREATE OR REPLACE FUNCTION public.trg_guard_rider_privileged_columns()
RETURNS trigger
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_user_role public.user_role;
  v_policy record;
BEGIN
  IF current_user IN ('authenticated', 'anon') THEN
    IF NOT public.fn_is_admin() THEN
      IF TG_OP = 'INSERT' THEN
        SELECT role INTO v_user_role FROM public.users WHERE id = NEW.user_id;
        IF v_user_role IS DISTINCT FROM 'rider'::public.user_role THEN
          RAISE EXCEPTION 'forbidden: only rider accounts can create rider profiles' USING ERRCODE = '42501';
        END IF;
        NEW.is_verified := false;
        NEW.is_online := false;
        NEW.approved_by := NULL;
        NEW.approved_at := NULL;
        NEW.rating_avg := 0;
        NEW.rating_count := 0;
        NEW.completed_jobs := 0;
        NEW.total_earned := 0;
      ELSIF TG_OP = 'UPDATE' THEN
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
        IF OLD.is_verified = true AND (
           NEW.bank_name IS DISTINCT FROM OLD.bank_name
           OR NEW.bank_account IS DISTINCT FROM OLD.bank_account
           OR NEW.bank_account_name IS DISTINCT FROM OLD.bank_account_name
           OR NEW.national_id IS DISTINCT FROM OLD.national_id
           OR NEW.id_card IS DISTINCT FROM OLD.id_card
           OR NEW.license_no IS DISTINCT FROM OLD.license_no
           OR NEW.vehicle_plate IS DISTINCT FROM OLD.vehicle_plate
           OR NEW.motorcycle_plate IS DISTINCT FROM OLD.motorcycle_plate
           OR NEW.car_plate IS DISTINCT FROM OLD.car_plate
           OR NEW.motorcycle_license_no IS DISTINCT FROM OLD.motorcycle_license_no
           OR NEW.car_license_no IS DISTINCT FROM OLD.car_license_no
           OR NEW.id_card_photo_url IS DISTINCT FROM OLD.id_card_photo_url
           OR NEW.driver_license_photo_url IS DISTINCT FROM OLD.driver_license_photo_url
           OR NEW.passbook_photo_url IS DISTINCT FROM OLD.passbook_photo_url
        ) THEN
          RAISE EXCEPTION 'forbidden: verified rider KYC and bank details require admin approval'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.is_online = true AND OLD.is_verified IS DISTINCT FROM true THEN
          RAISE EXCEPTION 'forbidden: unverified rider cannot go online'
            USING ERRCODE = '42501';
        END IF;
        IF NEW.is_online = true AND OLD.is_online IS DISTINCT FROM true THEN
          SELECT * INTO v_policy FROM public.fn_rider_credit_policy(NEW.user_id);
          IF COALESCE(v_policy.is_debt_overdue, false) THEN
            RAISE EXCEPTION 'บัญชีถูกล็อกชั่วคราวเนื่องจากมียอดเงินสดค้างส่ง ฿% เกิน % ชั่วโมง กรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกจากกระเป๋ารายได้เพื่อปลดล็อกทันที',
              v_policy.debt_amount, v_policy.lock_hours
              USING ERRCODE = 'P0001';
          END IF;
        END IF;
      END IF;
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

REVOKE ALL ON FUNCTION public.trg_guard_rider_privileged_columns() FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_rider_available_jobs()
RETURNS TABLE(
  id bigint,
  order_no character varying,
  shop_name character varying,
  shop_address text,
  shop_lat numeric,
  shop_lng numeric,
  drop_zone text,
  distance_km numeric,
  rider_payout numeric,
  total_amount numeric,
  payment_method character varying,
  item_count integer,
  ready_at timestamp with time zone
)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT o.id, o.order_no, m.shop_name, m.address_text, m.lat, m.lng,
         split_part(o.drop_address, ' ', 1) || ' (พื้นที่ส่ง)',
         o.distance_km, o.rider_payout, o.total_amount, o.payment_method::varchar,
         (SELECT COUNT(*)::INT FROM public.order_items oi WHERE oi.order_id = o.id),
         COALESCE(o.ready_at, o.accepted_at, o.placed_at)
  FROM public.orders o
  JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  JOIN public.users rider_user ON rider_user.id = public.fn_my_user_id()
  JOIN public.rider_profiles rp ON rp.user_id = rider_user.id
  CROSS JOIN LATERAL public.fn_rider_credit_policy(rider_user.id) pol
  WHERE auth.uid() IS NOT NULL
    AND public.fn_my_role() = 'rider'::public.user_role
    AND rider_user.auth_uid = auth.uid()
    AND rider_user.role = 'rider'::public.user_role
    AND rider_user.status = 'active'::public.user_status
    AND rp.is_verified = true
    AND rp.is_online = true
    AND pol.is_debt_overdue = false
    AND COALESCE(o.delivery_mode, 'delivery') = 'delivery'
    AND o.status IN ('preparing'::public.order_status, 'ready_for_pickup'::public.order_status)
    AND o.rider_id IS NULL
    AND (
      COALESCE(o.is_scheduled, false) = false
      OR (o.rider_dispatch_at IS NOT NULL AND now() >= o.rider_dispatch_at)
      OR o.rider_scheduled_dispatched_at IS NOT NULL
    )
    AND (
      o.payment_method = 'cash'::public.payment_method
      OR o.payment_status = 'paid'::public.payment_status
    )
    AND (
      o.payment_method <> 'cash'::public.payment_method
      OR pol.effective_available_credit >= public.fn_required_rider_cash_credit(
        o.service_type,
        o.subtotal,
        o.platform_fee,
        o.payment_method::text
      )
    )
  ORDER BY COALESCE(o.ready_at, o.accepted_at, o.placed_at) ASC;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_available_jobs() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_available_jobs() TO authenticated;

-- ---------------------------------------------------------------------------
-- 9. Auto-Offline Cron for Overdue Riders (>24h negative balance)
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_sync_overdue_rider_debt_locks()
RETURNS integer
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_rec record;
  v_locked_count integer := 0;
BEGIN
  FOR v_rec IN
    SELECT rp.user_id, pol.debt_amount, pol.lock_hours
    FROM public.rider_profiles rp
    CROSS JOIN LATERAL public.fn_rider_credit_policy(rp.user_id) pol
    WHERE rp.is_verified = true
      AND rp.is_online = true
      AND pol.is_debt_overdue = true
      AND NOT EXISTS (
        SELECT 1 FROM public.orders o
        WHERE o.rider_id = rp.user_id
          AND o.status IN ('rider_assigned'::public.order_status, 'picked_up'::public.order_status, 'delivering'::public.order_status)
      )
  LOOP
    UPDATE public.rider_profiles
    SET is_online = false
    WHERE user_id = v_rec.user_id AND is_online = true;

    IF FOUND THEN
      v_locked_count := v_locked_count + 1;
      INSERT INTO public.notifications (user_id, type, title, body)
      VALUES (
        v_rec.user_id,
        'payment'::public.notif_type,
        '🔒 ปิดรับงานชั่วคราว — ค้างส่งเงินสดเกิน ' || v_rec.lock_hours || ' ชม.',
        'มียอดเงินสดค้างส่งคืนระบบ ฿' || to_char(v_rec.debt_amount, 'FM999,999,990.00') || ' กรุณาโอนคืนผ่าน QR พร้อมเพย์ หรือโยกจากกระเป๋ารายได้เพื่อปลดล็อกเปิดรับงานทันที'
      );
      PERFORM public.fn_log('RIDER_DEBT_AUTO_LOCK', 'rider', v_rec.user_id, 'ปิดรับงานอัตโนมัติเนื่องจากค้างส่งเงินสด ฿' || v_rec.debt_amount || ' เกิน ' || v_rec.lock_hours || ' ชม.');
    END IF;
  END LOOP;

  RETURN v_locked_count;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_sync_overdue_rider_debt_locks() FROM PUBLIC, anon, authenticated;

DO $$
BEGIN
  IF EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'pg_cron') THEN
    BEGIN
      PERFORM cron.unschedule('dumri-lock-overdue-rider-debt');
    EXCEPTION WHEN OTHERS THEN
      NULL;
    END;
    PERFORM cron.schedule(
      'dumri-lock-overdue-rider-debt',
      '*/15 * * * *',
      $cron$SELECT public.fn_sync_overdue_rider_debt_locks();$cron$
    );
  END IF;
END $$;

-- ---------------------------------------------------------------------------
-- 10. Admin RPCs: Per-Rider Credit Limit Override & Global Policy Settings
-- ---------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_admin_set_rider_credit_limit(
  p_rider_id bigint,
  p_credit_limit numeric,
  p_reason text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_admin record;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_limit numeric(12,2) := CASE WHEN p_credit_limit IS NULL THEN NULL ELSE ROUND(p_credit_limit, 2) END;
  v_policy record;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin login required' USING ERRCODE = '42501';
  END IF;

  SELECT admin_level, sub_role, is_active INTO v_admin
  FROM public.admin_profiles
  WHERE user_id = v_me;

  IF NOT FOUND
     OR v_admin.is_active IS DISTINCT FROM true
     OR COALESCE(v_admin.sub_role, '') = 'investor'
     OR NOT (COALESCE(v_admin.admin_level, '') = 'owner' OR COALESCE(v_admin.sub_role, '') IN ('super_admin', 'finance')) THEN
    RAISE EXCEPTION 'forbidden: owner or finance admin required' USING ERRCODE = '42501';
  END IF;

  IF p_rider_id IS NULL OR NOT EXISTS (
    SELECT 1 FROM public.rider_profiles rp
    JOIN public.users u ON u.id = rp.user_id
    WHERE rp.user_id = p_rider_id AND u.role = 'rider'::public.user_role
  ) THEN
    RAISE EXCEPTION 'ไม่พบบัญชีไรเดอร์นี้' USING ERRCODE = '22023';
  END IF;

  IF v_limit IS NOT NULL AND (v_limit < 0 OR v_limit > 5000) THEN
    RAISE EXCEPTION 'วงเงินติดลบต้องอยู่ระหว่าง ฿0 ถึง ฿5,000 บาท (หรือเว้นว่างเพื่อใช้ค่าตามระดับปกติ)' USING ERRCODE = '22023';
  END IF;

  IF length(v_reason) < 3 OR length(v_reason) > 300 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลในการปรับวงเงิน (3–300 ตัวอักษร)' USING ERRCODE = '22023';
  END IF;

  INSERT INTO public.rider_wallet_accounts (
    rider_id, balance, credit_limit_override, credit_limit_updated_by, credit_limit_updated_at, updated_at
  )
  VALUES (p_rider_id, 0, v_limit, v_me, now(), now())
  ON CONFLICT (rider_id) DO UPDATE
    SET credit_limit_override = v_limit,
        credit_limit_updated_by = v_me,
        credit_limit_updated_at = now(),
        updated_at = now();

  SELECT * INTO v_policy FROM public.fn_rider_credit_policy(p_rider_id);

  PERFORM public.fn_log(
    'ADMIN_SET_RIDER_CREDIT_LIMIT',
    'rider',
    p_rider_id,
    CASE WHEN v_limit IS NULL THEN 'รีเซ็ตวงเงินติดลบเป็นค่าตามระดับปกติ (-฿' || v_policy.negative_limit || ')'
         ELSE 'ปรับวงเงินติดลบเฉพาะบุคคลเป็น -฿' || v_limit
    END || ' | เหตุผล: ' || v_reason
  );

  INSERT INTO public.notifications (user_id, type, title, body)
  VALUES (
    p_rider_id,
    'payment'::public.notif_type,
    '💳 อัปเดตวงเงินเครดิตติดลบฉุกเฉิน',
    CASE WHEN v_limit IS NULL THEN 'วงเงินรับงานเงินสดของคุณถูกปรับกลับเป็นระดับปกติ: -฿' || to_char(v_policy.negative_limit, 'FM999,990.00')
         ELSE 'แอดมินปรับวงเงินติดลบฉุกเฉินของคุณเป็น: -฿' || to_char(v_limit, 'FM999,990.00')
    END || ' (' || v_reason || ')'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'riderId', p_rider_id,
    'creditLimitOverride', v_limit,
    'effectiveNegativeLimit', v_policy.negative_limit,
    'effectiveAvailableCredit', v_policy.effective_available_credit
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_set_rider_credit_limit(bigint, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_set_rider_credit_limit(bigint, numeric, text) TO authenticated;

CREATE OR REPLACE FUNCTION public.fn_admin_update_rider_credit_policy(
  p_default_limit numeric,
  p_trusted_limit numeric,
  p_trusted_min_jobs integer,
  p_lock_hours integer
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_admin record;
  v_raw_cfg text;
  v_cfg jsonb := '{}'::jsonb;
  v_def numeric(12,2) := ROUND(COALESCE(p_default_limit, 300), 2);
  v_trust numeric(12,2) := ROUND(COALESCE(p_trusted_limit, 500), 2);
  v_jobs integer := COALESCE(p_trusted_min_jobs, 20);
  v_hours integer := COALESCE(p_lock_hours, 24);
  v_next_cfg jsonb;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'admin'::public.user_role OR NOT public.fn_is_admin() THEN
    RAISE EXCEPTION 'forbidden: admin login required' USING ERRCODE = '42501';
  END IF;

  SELECT admin_level, sub_role, is_active INTO v_admin
  FROM public.admin_profiles
  WHERE user_id = v_me;

  IF NOT FOUND
     OR v_admin.is_active IS DISTINCT FROM true
     OR COALESCE(v_admin.sub_role, '') = 'investor'
     OR NOT (COALESCE(v_admin.admin_level, '') = 'owner' OR COALESCE(v_admin.sub_role, '') IN ('super_admin', 'finance')) THEN
    RAISE EXCEPTION 'forbidden: owner or finance admin required' USING ERRCODE = '42501';
  END IF;

  IF v_def < 0 OR v_def > 2000 THEN
    RAISE EXCEPTION 'วงเงินเริ่มต้นต้องอยู่ระหว่าง ฿0 ถึง ฿2,000 บาท' USING ERRCODE = '22023';
  END IF;
  IF v_trust < v_def OR v_trust > 5000 THEN
    RAISE EXCEPTION 'วงเงินไรเดอร์ประจำต้องไม่น้อยกว่าวงเงินเริ่มต้น และไม่เกิน ฿5,000 บาท' USING ERRCODE = '22023';
  END IF;
  IF v_jobs < 1 OR v_jobs > 500 THEN
    RAISE EXCEPTION 'จำนวนงานขั้นต่ำต้องอยู่ระหว่าง 1 ถึง 500 รอบ' USING ERRCODE = '22023';
  END IF;
  IF v_hours < 6 OR v_hours > 168 THEN
    RAISE EXCEPTION 'ระยะเวลาล็อกบัญชีเมื่อค้างส่งต้องอยู่ระหว่าง 6 ถึง 168 ชั่วโมง' USING ERRCODE = '22023';
  END IF;

  SELECT value::text INTO v_raw_cfg
  FROM public.app_settings
  WHERE key = 'platform_finance_settings_v1'
  LIMIT 1;

  BEGIN
    IF v_raw_cfg IS NOT NULL AND btrim(v_raw_cfg) <> '' THEN
      v_cfg := v_raw_cfg::jsonb;
    END IF;
  EXCEPTION WHEN OTHERS THEN
    v_cfg := '{}'::jsonb;
  END;

  v_next_cfg := v_cfg || jsonb_build_object(
    'rider_default_negative_limit', v_def,
    'rider_trusted_negative_limit', v_trust,
    'rider_trusted_min_jobs', v_jobs,
    'rider_debt_lock_hours', v_hours,
    'driver_credit_limit', v_def,
    'updated_at', now()
  );

  INSERT INTO public.app_settings (key, value)
  VALUES ('platform_finance_settings_v1', v_next_cfg::text)
  ON CONFLICT (key) DO UPDATE
    SET value = EXCLUDED.value;

  PERFORM public.fn_log(
    'ADMIN_UPDATE_RIDER_CREDIT_POLICY',
    'setting',
    0,
    'ตั้งค่าวงเงินเครดิตติดลบ: เริ่มต้น -฿' || v_def || ' | ประจำ -฿' || v_trust || ' (' || v_jobs || ' งาน) | ล็อก ' || v_hours || ' ชม.'
  );

  RETURN jsonb_build_object(
    'ok', true,
    'defaultNegativeLimit', v_def,
    'trustedNegativeLimit', v_trust,
    'trustedMinJobs', v_jobs,
    'lockHours', v_hours
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_update_rider_credit_policy(numeric, numeric, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_update_rider_credit_policy(numeric, numeric, integer, integer) TO authenticated;
