-- v7.55: Pillar 2 financial NUMERIC NaN and non-negative CHECK constraints
-- Zero-destructive additive migration (idempotent via pg_constraint lookup)

DO $$
DECLARE
  v_rec record;
  v_con_name text;
BEGIN
  -- Unsigned non-negative financial columns: NULL allowed (if column nullable), finite, >= 0
  FOR v_rec IN
    SELECT * FROM (VALUES
      ('payments', 'amount'),
      ('withdrawal_requests', 'amount'),
      ('refund_requests', 'amount'),
      ('rider_credit_topup_requests', 'amount'),
      ('rider_wallet_accounts', 'balance'),
      ('rider_bonus_accounts', 'available_balance'),
      ('rider_bonus_orders', 'bonus_amount'),
      ('rider_bonus_periods', 'bonus_amount'),
      ('orders', 'merchant_platform_fee'),
      ('orders', 'vat_amount'),
      ('orders', 'merchant_discount_amount'),
      ('orders', 'coin_discount_amount'),
      ('orders', 'bundle_hop_fee'),
      ('order_items', 'unit_price'),
      ('order_item_options', 'extra_price'),
      ('laundry_orders', 'detergent_unit_price'),
      ('laundry_orders', 'softener_unit_price'),
      ('laundry_orders', 'wash_coin_fee'),
      ('laundry_orders', 'dry_coin_fee'),
      ('laundry_orders', 'service_fee'),
      ('laundry_orders', 'leg1_delivery_fee'),
      ('laundry_orders', 'leg2_delivery_fee'),
      ('laundry_orders', 'customer_platform_fee'),
      ('laundry_orders', 'merchant_platform_fee'),
      ('system_operating_expenses', 'amount'),
      ('company_expenses', 'amount'),
      ('platform_claim_payouts', 'rider_delivery_fee_comp'),
      ('platform_claim_payouts', 'merchant_food_payout_comp'),
      ('platform_claim_payouts', 'customer_refund_amount'),
      ('platform_claim_payouts', 'total_claim_payout'),
      ('verified_standalone_slips', 'amount'),
      ('merchant_promotions', 'min_order_amount'),
      ('merchant_invoices', 'gp_amount'),
      ('merchant_invoice_orders', 'gp_amount'),
      ('daily_earnings_statements', 'vat_amount'),
      ('daily_earnings_statements', 'gp_amount'),
      ('complaints', 'refund_amount'),
      ('platform_tariff_audit_logs', 'customer_fee_amount'),
      ('platform_tariff_audit_logs', 'merchant_flat_fee'),
      ('platform_tariff_audit_logs', 'ride_platform_fee')
    ) AS t(tbl, col)
  LOOP
    v_con_name := left('chk_v755_nn_' || v_rec.tbl || '_' || v_rec.col, 63);
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = v_rec.tbl AND column_name = v_rec.col
    ) AND NOT EXISTS (
      SELECT 1 FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
      WHERE nsp.nspname = 'public' AND rel.relname = v_rec.tbl AND con.conname = v_con_name
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%I IS NULL OR (%I <> ''NaN''::numeric AND %I >= 0))',
        v_rec.tbl, v_con_name, v_rec.col, v_rec.col, v_rec.col
      );
    END IF;
  END LOOP;

  -- signed-ledger-delta columns: allow negative adjustments/deltas, forbid NaN
  FOR v_rec IN
    SELECT * FROM (VALUES
      ('platform_financial_ledger', 'amount'),
      ('rider_wallet_transactions', 'amount'),
      ('rider_wallet_transactions', 'balance_after'),
      ('rider_bonus_events', 'amount'),
      ('rider_bonus_events', 'balance_after'),
      ('merchant_invoices', 'merchant_payout'),
      ('merchant_invoice_orders', 'merchant_payout'),
      ('daily_earnings_statements', 'net_payout')
    ) AS t(tbl, col)
  LOOP
    v_con_name := left('chk_v755_fin_' || v_rec.tbl || '_' || v_rec.col, 63);
    IF EXISTS (
      SELECT 1 FROM information_schema.columns
      WHERE table_schema = 'public' AND table_name = v_rec.tbl AND column_name = v_rec.col
    ) AND NOT EXISTS (
      SELECT 1 FROM pg_constraint con
      JOIN pg_class rel ON rel.oid = con.conrelid
      JOIN pg_namespace nsp ON nsp.oid = rel.relnamespace
      WHERE nsp.nspname = 'public' AND rel.relname = v_rec.tbl AND con.conname = v_con_name
    ) THEN
      EXECUTE format(
        'ALTER TABLE public.%I ADD CONSTRAINT %I CHECK (%I IS NULL OR %I <> ''NaN''::numeric)',
        v_rec.tbl, v_con_name, v_rec.col, v_rec.col
      );
    END IF;
  END LOOP;
END;
$$;
