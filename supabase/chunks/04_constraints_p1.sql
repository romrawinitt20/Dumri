DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_access_audit_action_check') THEN
    ALTER TABLE admin_access_audit ADD CONSTRAINT admin_access_audit_action_check CHECK ((action = ANY (ARRAY['ADMIN_GRANTED'::text, 'ADMIN_PERMISSIONS_UPDATED'::text, 'ADMIN_REVOKED'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_note_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_note_check CHECK (((note IS NULL) OR (length(note) <= 2000)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_check CHECK ((((status = 'submitted'::text) AND (reviewed_by IS NULL) AND (reviewed_at IS NULL)) OR ((status = ANY (ARRAY['approved'::text, 'rejected'::text])) AND (reviewed_by IS NOT NULL) AND (reviewed_at IS NOT NULL))));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_review_note_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_review_note_check CHECK (((review_note IS NULL) OR (length(review_note) <= 1000)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_reference_no_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_reference_no_check CHECK (((reference_no IS NULL) OR (length(reference_no) <= 200)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_vendor_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_vendor_check CHECK (((vendor IS NULL) OR (length(vendor) <= 200)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_status_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_status_check CHECK ((status = ANY (ARRAY['submitted'::text, 'approved'::text, 'rejected'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_amount_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_amount_check CHECK (((amount > (0)::numeric) AND (amount <= (100000000)::numeric)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_category_check') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_category_check CHECK (((length(btrim(category)) >= 2) AND (length(btrim(category)) <= 100)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_priority_check') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_priority_check CHECK (((priority >= 1) AND (priority <= 3)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_items_price_check') THEN
    ALTER TABLE menu_items ADD CONSTRAINT menu_items_price_check CHECK ((price >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_hours_weekday_check') THEN
    ALTER TABLE merchant_hours ADD CONSTRAINT merchant_hours_weekday_check CHECK (((weekday >= 0) AND (weekday <= 6)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_order_subtotal_check') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_order_subtotal_check CHECK ((order_subtotal >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_gp_amount_check') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_gp_amount_check CHECK ((gp_amount >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_merchant_payout_check') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_merchant_payout_check CHECK ((merchant_payout >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_gp_percent_check') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_gp_percent_check CHECK (((gp_percent >= (0)::numeric) AND (gp_percent <= (100)::numeric)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_quantity_check') THEN
    ALTER TABLE order_items ADD CONSTRAINT order_items_quantity_check CHECK ((quantity > 0));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_subtotal_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_subtotal_check CHECK ((subtotal >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_distance_km_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_distance_km_check CHECK ((distance_km >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_delivery_fee_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_delivery_fee_check CHECK ((delivery_fee >= 0));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_payment_plan_check') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_payment_plan_check CHECK ((payment_plan = ANY (ARRAY['full'::text, 'deposit'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'chk_rider_full_payout') THEN
    ALTER TABLE orders ADD CONSTRAINT chk_rider_full_payout CHECK ((rider_payout = delivery_fee));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_payment_part_check') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_payment_part_check CHECK ((payment_part = ANY (ARRAY['full'::text, 'deposit'::text, 'balance'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_setting_cha_qualifying_orders_reprocesse_check') THEN
    ALTER TABLE platform_finance_setting_changes ADD CONSTRAINT platform_finance_setting_cha_qualifying_orders_reprocesse_check CHECK ((qualifying_orders_reprocessed >= 0));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_settings_tax_reserve_percent_check') THEN
    ALTER TABLE platform_finance_settings ADD CONSTRAINT platform_finance_settings_tax_reserve_percent_check CHECK (((tax_reserve_percent IS NULL) OR ((tax_reserve_percent >= (0)::numeric) AND (tax_reserve_percent <= (100)::numeric))));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_settings_id_check') THEN
    ALTER TABLE platform_finance_settings ADD CONSTRAINT platform_finance_settings_id_check CHECK ((id = 1));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_financial_ledger_amount_check') THEN
    ALTER TABLE platform_financial_ledger ADD CONSTRAINT platform_financial_ledger_amount_check CHECK ((amount <> (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_financial_ledger_account_code_check') THEN
    ALTER TABLE platform_financial_ledger ADD CONSTRAINT platform_financial_ledger_account_code_check CHECK ((account_code = ANY (ARRAY['platform_wallet'::text, 'tax_reserve'::text, 'gp_pending_allocation'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_financial_ledger_entry_type_check') THEN
    ALTER TABLE platform_financial_ledger ADD CONSTRAINT platform_financial_ledger_entry_type_check CHECK ((entry_type = ANY (ARRAY['gp_allocation'::text, 'gp_reversal'::text, 'allocation_adjustment'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_order_financials_gp_recorded_check') THEN
    ALTER TABLE platform_order_financials ADD CONSTRAINT platform_order_financials_gp_recorded_check CHECK ((gp_recorded >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_order_financials_tax_reserve_recorded_check') THEN
    ALTER TABLE platform_order_financials ADD CONSTRAINT platform_order_financials_tax_reserve_recorded_check CHECK ((tax_reserve_recorded >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_order_financials_unallocated_recorded_check') THEN
    ALTER TABLE platform_order_financials ADD CONSTRAINT platform_order_financials_unallocated_recorded_check CHECK ((unallocated_recorded >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_order_financials_wallet_recorded_check') THEN
    ALTER TABLE platform_order_financials ADD CONSTRAINT platform_order_financials_wallet_recorded_check CHECK ((wallet_recorded >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_reason_check') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_reason_check CHECK (((length(btrim(reason)) >= 3) AND (length(btrim(reason)) <= 500)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_resolution_consistency') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_resolution_consistency CHECK ((((status = 'requested'::text) AND (resolved_at IS NULL) AND (resolved_by IS NULL) AND (external_reference IS NULL)) OR ((status = 'rejected'::text) AND (resolved_at IS NOT NULL) AND (resolved_by IS NOT NULL)) OR ((status = 'refunded'::text) AND (resolved_at IS NOT NULL) AND (resolved_by IS NOT NULL) AND (external_reference IS NOT NULL) AND (length(btrim(external_reference)) >= 5))));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_status_check') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_status_check CHECK ((status = ANY (ARRAY['requested'::text, 'refunded'::text, 'rejected'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_amount_check') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_amount_check CHECK ((amount > (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_rating_check') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_rating_check CHECK (((rating >= 1) AND (rating <= 5)));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_order_total_check') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_order_total_check CHECK ((order_total >= (100)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_bonus_amount_check') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_bonus_amount_check CHECK ((bonus_amount = 0.50));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_daily_order_number_check') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_daily_order_number_check CHECK ((daily_order_number > 20));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_period_paid_fields') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_period_paid_fields CHECK ((((status = 'draft'::text) AND (paid_at IS NULL) AND (paid_by IS NULL)) OR ((status = 'paid'::text) AND (paid_at IS NOT NULL) AND (paid_by IS NOT NULL) AND (payout_reference IS NOT NULL))));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_bonus_amount_check') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_bonus_amount_check CHECK ((bonus_amount >= (0)::numeric));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_status_check') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_status_check CHECK ((status = ANY (ARRAY['draft'::text, 'paid'::text])));
  END IF;
END $$;

DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_period_dates_valid') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_period_dates_valid CHECK ((period_end >= period_start));
  END IF;
END $$;
