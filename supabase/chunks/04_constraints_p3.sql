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
