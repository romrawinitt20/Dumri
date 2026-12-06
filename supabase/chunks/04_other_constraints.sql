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
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_qualifying_order_count_check') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_qualifying_order_count_check CHECK ((qualifying_order_count >= 0));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_transactions_transaction_type_check') THEN
    ALTER TABLE rider_wallet_transactions ADD CONSTRAINT rider_wallet_transactions_transaction_type_check CHECK ((transaction_type = ANY (ARRAY['cash_order_gp_debit'::text, 'manual_adjustment'::text, 'wallet_topup'::text, 'gp_reversal'::text])));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_transactions_amount_check') THEN
    ALTER TABLE rider_wallet_transactions ADD CONSTRAINT rider_wallet_transactions_amount_check CHECK ((amount <> (0)::numeric));
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'addresses_user_id_fkey') THEN
    ALTER TABLE addresses ADD CONSTRAINT addresses_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_access_audit_target_user_id_fkey') THEN
    ALTER TABLE admin_access_audit ADD CONSTRAINT admin_access_audit_target_user_id_fkey FOREIGN KEY (target_user_id) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_access_audit_actor_id_fkey') THEN
    ALTER TABLE admin_access_audit ADD CONSTRAINT admin_access_audit_actor_id_fkey FOREIGN KEY (actor_id) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_audit_logs_admin_id_fkey') THEN
    ALTER TABLE admin_audit_logs ADD CONSTRAINT admin_audit_logs_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'admin_profiles_user_id_fkey') THEN
    ALTER TABLE admin_profiles ADD CONSTRAINT admin_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'audit_logs_admin_id_fkey') THEN
    ALTER TABLE audit_logs ADD CONSTRAINT audit_logs_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_reviewed_by_fkey') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_reviewed_by_fkey FOREIGN KEY (reviewed_by) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'company_expenses_created_by_fkey') THEN
    ALTER TABLE company_expenses ADD CONSTRAINT company_expenses_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaint_messages_sender_id_fkey') THEN
    ALTER TABLE complaint_messages ADD CONSTRAINT complaint_messages_sender_id_fkey FOREIGN KEY (sender_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaint_messages_complaint_id_fkey') THEN
    ALTER TABLE complaint_messages ADD CONSTRAINT complaint_messages_complaint_id_fkey FOREIGN KEY (complaint_id) REFERENCES complaints(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_reporter_id_fkey') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_reporter_id_fkey FOREIGN KEY (reporter_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_against_id_fkey') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_against_id_fkey FOREIGN KEY (against_id) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_assigned_to_fkey') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_assigned_to_fkey FOREIGN KEY (assigned_to) REFERENCES users(id) ON DELETE SET NULL;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_order_id_fkey') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE SET NULL;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'customer_profiles_user_id_fkey') THEN
    ALTER TABLE customer_profiles ADD CONSTRAINT customer_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_categories_merchant_id_fkey') THEN
    ALTER TABLE menu_categories ADD CONSTRAINT menu_categories_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_items_merchant_id_fkey') THEN
    ALTER TABLE menu_items ADD CONSTRAINT menu_items_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'menu_items_category_id_fkey') THEN
    ALTER TABLE menu_items ADD CONSTRAINT menu_items_category_id_fkey FOREIGN KEY (category_id) REFERENCES menu_categories(id) ON DELETE SET NULL;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_hours_merchant_id_fkey') THEN
    ALTER TABLE merchant_hours ADD CONSTRAINT merchant_hours_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_order_id_fkey') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_invoice_id_fkey') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_invoice_id_fkey FOREIGN KEY (invoice_id) REFERENCES merchant_invoices(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_merchant_id_fkey') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoices_merchant_id_fkey') THEN
    ALTER TABLE merchant_invoices ADD CONSTRAINT merchant_invoices_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_user_id_fkey') THEN
    ALTER TABLE merchant_profiles ADD CONSTRAINT merchant_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_approved_by_fkey') THEN
    ALTER TABLE merchant_profiles ADD CONSTRAINT merchant_profiles_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_gp_tier_id_fkey') THEN
    ALTER TABLE merchant_profiles ADD CONSTRAINT merchant_profiles_gp_tier_id_fkey FOREIGN KEY (gp_tier_id) REFERENCES gp_tiers(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_zone_id_fkey') THEN
    ALTER TABLE merchant_profiles ADD CONSTRAINT merchant_profiles_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE SET NULL;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'notifications_user_id_fkey') THEN
    ALTER TABLE notifications ADD CONSTRAINT notifications_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'option_groups_item_id_fkey') THEN
    ALTER TABLE option_groups ADD CONSTRAINT option_groups_item_id_fkey FOREIGN KEY (item_id) REFERENCES menu_items(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'options_group_id_fkey') THEN
    ALTER TABLE options ADD CONSTRAINT options_group_id_fkey FOREIGN KEY (group_id) REFERENCES option_groups(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_assignments_order_id_fkey') THEN
    ALTER TABLE order_assignments ADD CONSTRAINT order_assignments_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_assignments_rider_id_fkey') THEN
    ALTER TABLE order_assignments ADD CONSTRAINT order_assignments_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_item_options_order_item_id_fkey') THEN
    ALTER TABLE order_item_options ADD CONSTRAINT order_item_options_order_item_id_fkey FOREIGN KEY (order_item_id) REFERENCES order_items(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_item_id_fkey') THEN
    ALTER TABLE order_items ADD CONSTRAINT order_items_item_id_fkey FOREIGN KEY (item_id) REFERENCES menu_items(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_items_order_id_fkey') THEN
    ALTER TABLE order_items ADD CONSTRAINT order_items_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_status_history_changed_by_fkey') THEN
    ALTER TABLE order_status_history ADD CONSTRAINT order_status_history_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'order_status_history_order_id_fkey') THEN
    ALTER TABLE order_status_history ADD CONSTRAINT order_status_history_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_customer_id_fkey') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_cancelled_by_fkey') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_cancelled_by_fkey FOREIGN KEY (cancelled_by) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_rider_id_fkey') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_merchant_id_fkey') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_merchant_id_fkey FOREIGN KEY (merchant_id) REFERENCES merchant_profiles(user_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_verified_by_fkey') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_verified_by_fkey FOREIGN KEY (verified_by) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'payments_order_id_fkey') THEN
    ALTER TABLE payments ADD CONSTRAINT payments_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_setting_changes_changed_by_fkey') THEN
    ALTER TABLE platform_finance_setting_changes ADD CONSTRAINT platform_finance_setting_changes_changed_by_fkey FOREIGN KEY (changed_by) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_finance_settings_updated_by_fkey') THEN
    ALTER TABLE platform_finance_settings ADD CONSTRAINT platform_finance_settings_updated_by_fkey FOREIGN KEY (updated_by) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_financial_ledger_created_by_fkey') THEN
    ALTER TABLE platform_financial_ledger ADD CONSTRAINT platform_financial_ledger_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_financial_ledger_order_id_fkey') THEN
    ALTER TABLE platform_financial_ledger ADD CONSTRAINT platform_financial_ledger_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'platform_order_financials_order_id_fkey') THEN
    ALTER TABLE platform_order_financials ADD CONSTRAINT platform_order_financials_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_customer_id_fkey') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_order_id_fkey') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_resolved_by_fkey') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_resolved_by_fkey FOREIGN KEY (resolved_by) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'refund_requests_payment_id_fkey') THEN
    ALTER TABLE refund_requests ADD CONSTRAINT refund_requests_payment_id_fkey FOREIGN KEY (payment_id) REFERENCES payments(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_target_id_fkey') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_target_id_fkey FOREIGN KEY (target_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_order_id_fkey') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_customer_id_fkey') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_customer_id_fkey FOREIGN KEY (customer_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_bonus_period_id_fkey') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_bonus_period_id_fkey FOREIGN KEY (bonus_period_id) REFERENCES rider_bonus_periods(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_rider_id_fkey') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_order_id_fkey') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_rider_id_fkey') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_paid_by_fkey') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_paid_by_fkey FOREIGN KEY (paid_by) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_periods_created_by_fkey') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT rider_bonus_periods_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_locations_rider_id_fkey') THEN
    ALTER TABLE rider_locations ADD CONSTRAINT rider_locations_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_locations_order_id_fkey') THEN
    ALTER TABLE rider_locations ADD CONSTRAINT rider_locations_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_profiles_approved_by_fkey') THEN
    ALTER TABLE rider_profiles ADD CONSTRAINT rider_profiles_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_profiles_user_id_fkey') THEN
    ALTER TABLE rider_profiles ADD CONSTRAINT rider_profiles_user_id_fkey FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_profiles_zone_id_fkey') THEN
    ALTER TABLE rider_profiles ADD CONSTRAINT rider_profiles_zone_id_fkey FOREIGN KEY (zone_id) REFERENCES zones(id) ON DELETE SET NULL;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_accounts_rider_id_fkey') THEN
    ALTER TABLE rider_wallet_accounts ADD CONSTRAINT rider_wallet_accounts_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_transactions_created_by_fkey') THEN
    ALTER TABLE rider_wallet_transactions ADD CONSTRAINT rider_wallet_transactions_created_by_fkey FOREIGN KEY (created_by) REFERENCES users(id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_transactions_rider_id_fkey') THEN
    ALTER TABLE rider_wallet_transactions ADD CONSTRAINT rider_wallet_transactions_rider_id_fkey FOREIGN KEY (rider_id) REFERENCES rider_profiles(user_id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_wallet_transactions_order_id_fkey') THEN
    ALTER TABLE rider_wallet_transactions ADD CONSTRAINT rider_wallet_transactions_order_id_fkey FOREIGN KEY (order_id) REFERENCES orders(id) ON DELETE RESTRICT;
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'complaints_ticket_code_key') THEN
    ALTER TABLE complaints ADD CONSTRAINT complaints_ticket_code_key UNIQUE (ticket_code);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_invoice_orders_order_id_key') THEN
    ALTER TABLE merchant_invoice_orders ADD CONSTRAINT merchant_invoice_orders_order_id_key UNIQUE (order_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'merchant_profiles_shop_slug_key') THEN
    ALTER TABLE merchant_profiles ADD CONSTRAINT merchant_profiles_shop_slug_key UNIQUE (shop_slug);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'orders_order_no_key') THEN
    ALTER TABLE orders ADD CONSTRAINT orders_order_no_key UNIQUE (order_no);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'reviews_order_id_target_type_key') THEN
    ALTER TABLE reviews ADD CONSTRAINT reviews_order_id_target_type_key UNIQUE (order_id, target_type);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_bonus_orders_order_id_key') THEN
    ALTER TABLE rider_bonus_orders ADD CONSTRAINT rider_bonus_orders_order_id_key UNIQUE (order_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'uq_rider_bonus_period') THEN
    ALTER TABLE rider_bonus_periods ADD CONSTRAINT uq_rider_bonus_period UNIQUE (rider_id, period_start, period_end);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'rider_profiles_national_id_key') THEN
    ALTER TABLE rider_profiles ADD CONSTRAINT rider_profiles_national_id_key UNIQUE (national_id);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_phone_key') THEN
    ALTER TABLE users ADD CONSTRAINT users_phone_key UNIQUE (phone);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_auth_uid_key') THEN
    ALTER TABLE users ADD CONSTRAINT users_auth_uid_key UNIQUE (auth_uid);
  END IF;
END $$;
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE conname = 'users_email_key') THEN
    ALTER TABLE users ADD CONSTRAINT users_email_key UNIQUE (email);
  END IF;
END $$;
