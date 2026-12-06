DROP TRIGGER IF EXISTS trg_default_address ON public.addresses;
CREATE TRIGGER trg_default_address AFTER INSERT OR UPDATE ON public.addresses FOR EACH ROW EXECUTE FUNCTION fn_single_default_address();

DROP TRIGGER IF EXISTS trg_validate_menu_item_category_owner ON public.menu_items;
CREATE TRIGGER trg_validate_menu_item_category_owner BEFORE INSERT OR UPDATE OF merchant_id, category_id ON public.menu_items FOR EACH ROW EXECUTE FUNCTION fn_validate_menu_item_category_owner();

DROP TRIGGER IF EXISTS trg_guard_high_value_cash_order ON public.orders;
CREATE TRIGGER trg_guard_high_value_cash_order BEFORE INSERT OR UPDATE OF total_amount, payment_method ON public.orders FOR EACH ROW EXECUTE FUNCTION fn_guard_high_value_cash_order();

DROP TRIGGER IF EXISTS trg_guard_order_checkout ON public.orders;
CREATE TRIGGER trg_guard_order_checkout BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION trg_guard_order_checkout();

DROP TRIGGER IF EXISTS trg_guard_rider_delivery_transition ON public.orders;
CREATE TRIGGER trg_guard_rider_delivery_transition BEFORE UPDATE OF status ON public.orders FOR EACH ROW EXECUTE FUNCTION trg_guard_rider_delivery_transition();

DROP TRIGGER IF EXISTS trg_log_status ON public.orders;
CREATE TRIGGER trg_log_status AFTER UPDATE ON public.orders FOR EACH ROW EXECUTE FUNCTION fn_log_status();

DROP TRIGGER IF EXISTS trg_order_no ON public.orders;
CREATE TRIGGER trg_order_no BEFORE INSERT ON public.orders FOR EACH ROW EXECUTE FUNCTION fn_gen_order_no();

DROP TRIGGER IF EXISTS trg_sync_platform_order_finance ON public.orders;
CREATE TRIGGER trg_sync_platform_order_finance AFTER INSERT OR UPDATE OF status, payment_status, gp_amount, gp_excluded, subtotal, delivered_at ON public.orders FOR EACH ROW EXECUTE FUNCTION fn_sync_platform_order_finance();

DROP TRIGGER IF EXISTS trg_resync_platform_finance_on_tax_change ON public.platform_finance_settings;
CREATE TRIGGER trg_resync_platform_finance_on_tax_change AFTER UPDATE OF tax_reserve_percent ON public.platform_finance_settings FOR EACH ROW WHEN ((old.tax_reserve_percent IS DISTINCT FROM new.tax_reserve_percent)) EXECUTE FUNCTION fn_resync_platform_finance_on_tax_change();

DROP TRIGGER IF EXISTS trg_review_sync_rating ON public.reviews;
CREATE TRIGGER trg_review_sync_rating AFTER INSERT OR DELETE OR UPDATE ON public.reviews FOR EACH ROW EXECUTE FUNCTION fn_review_sync_rating();

