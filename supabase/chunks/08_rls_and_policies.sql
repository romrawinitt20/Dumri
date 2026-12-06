ALTER TABLE public.addresses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_access_audit ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.admin_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.app_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.audit_logs ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.company_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaint_messages ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.complaints ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.customer_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.gp_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_categories ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.menu_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_hours ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_invoice_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.merchant_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.option_groups ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_assignments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_item_options ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_items ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.order_status_history ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_fee_rules ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_finance_setting_changes ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_finance_settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_financial_ledger ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.platform_order_financials ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.pricing_tiers ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.refund_requests ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.reviews ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_bonus_orders ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_bonus_periods ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_locations ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_profiles ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_wallet_accounts ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.rider_wallet_transactions ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.users ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.zones ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "จัดการที่อยู่ตัวเอง" ON public.addresses;
CREATE POLICY "จัดการที่อยู่ตัวเอง" ON public.addresses
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((user_id = fn_my_user_id()))
  WITH CHECK ((user_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "แอดมินอ่าน log" ON public.admin_audit_logs;
CREATE POLICY "แอดมินอ่าน log" ON public.admin_audit_logs
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((fn_my_role() = 'admin'::user_role))
;

DROP POLICY IF EXISTS "cmsg_select_own" ON public.complaint_messages;
CREATE POLICY "cmsg_select_own" ON public.complaint_messages
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((fn_is_admin() OR ((is_internal = false) AND (complaint_id IN ( SELECT complaints.id
   FROM complaints
  WHERE (complaints.reporter_id = fn_uid()))))))
;

DROP POLICY IF EXISTS "complaint_select_own" ON public.complaints;
CREATE POLICY "complaint_select_own" ON public.complaints
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((reporter_id = fn_uid()) OR fn_is_admin()))
;

DROP POLICY IF EXISTS "โปรไฟล์ลูกค้าของตัวเอ" ON public.customer_profiles;
CREATE POLICY "โปรไฟล์ลูกค้าของตัวเอ" ON public.customer_profiles
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING (((user_id = fn_my_user_id()) OR (fn_my_role() = 'admin'::user_role)))
  WITH CHECK ((user_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "gp_tiers_auth_read" ON public.gp_tiers;
CREATE POLICY "gp_tiers_auth_read" ON public.gp_tiers
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "ร้านลบหมวดหมู่ของตัวเ" ON public.menu_categories;
CREATE POLICY "ร้านลบหมวดหมู่ของตัวเ" ON public.menu_categories
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING ((merchant_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "ร้านเพิ่มหมวดหมู่ของต" ON public.menu_categories;
CREATE POLICY "ร้านเพิ่มหมวดหมู่ของต" ON public.menu_categories
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK ((merchant_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "ร้านแก้ไขหมวดหมู่ของต" ON public.menu_categories;
CREATE POLICY "ร้านแก้ไขหมวดหมู่ของต" ON public.menu_categories
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((merchant_id = fn_my_user_id()))
  WITH CHECK ((merchant_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "อ่านหมวดหมู่เมนู" ON public.menu_categories;
CREATE POLICY "อ่านหมวดหมู่เมนู" ON public.menu_categories
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "ร้านลบเมนูของตัวเองที" ON public.menu_items;
CREATE POLICY "ร้านลบเมนูของตัวเองที" ON public.menu_items
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING (((merchant_id = fn_my_user_id()) AND (EXISTS ( SELECT 1
   FROM (merchant_profiles m
     JOIN users u ON ((u.id = m.user_id)))
  WHERE ((m.user_id = fn_my_user_id()) AND (m.is_verified = true) AND (u.status = 'active'::user_status))))))
;

DROP POLICY IF EXISTS "ร้านเพิ่มเมนูของตัวเอ" ON public.menu_items;
CREATE POLICY "ร้านเพิ่มเมนูของตัวเอ" ON public.menu_items
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK (((merchant_id = fn_my_user_id()) AND (EXISTS ( SELECT 1
   FROM (merchant_profiles m
     JOIN users u ON ((u.id = m.user_id)))
  WHERE ((m.user_id = fn_my_user_id()) AND (m.is_verified = true) AND (u.status = 'active'::user_status))))))
;

DROP POLICY IF EXISTS "ร้านแก้ไขเมนูของตัวเอ" ON public.menu_items;
CREATE POLICY "ร้านแก้ไขเมนูของตัวเอ" ON public.menu_items
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING (((merchant_id = fn_my_user_id()) AND (EXISTS ( SELECT 1
   FROM (merchant_profiles m
     JOIN users u ON ((u.id = m.user_id)))
  WHERE ((m.user_id = fn_my_user_id()) AND (m.is_verified = true) AND (u.status = 'active'::user_status))))))
  WITH CHECK (((merchant_id = fn_my_user_id()) AND (EXISTS ( SELECT 1
   FROM (merchant_profiles m
     JOIN users u ON ((u.id = m.user_id)))
  WHERE ((m.user_id = fn_my_user_id()) AND (m.is_verified = true) AND (u.status = 'active'::user_status))))))
;

DROP POLICY IF EXISTS "อ่านเมนูอาหาร" ON public.menu_items;
CREATE POLICY "อ่านเมนูอาหาร" ON public.menu_items
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "ร้านจัดการเวลาเปิดปิด" ON public.merchant_hours;
CREATE POLICY "ร้านจัดการเวลาเปิดปิด" ON public.merchant_hours
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((merchant_id = fn_my_user_id()))
  WITH CHECK ((merchant_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "อ่านเวลาเปิดปิด" ON public.merchant_hours;
CREATE POLICY "อ่านเวลาเปิดปิด" ON public.merchant_hours
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "invoice_own_read" ON public.merchant_invoices;
CREATE POLICY "invoice_own_read" ON public.merchant_invoices
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((merchant_id = fn_uid()) OR fn_is_admin()))
;

DROP POLICY IF EXISTS "ดูร้านที่อนุมัติแล้ว" ON public.merchant_profiles;
CREATE POLICY "ดูร้านที่อนุมัติแล้ว" ON public.merchant_profiles
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((is_verified = true) OR (user_id = fn_my_user_id()) OR (fn_my_role() = 'admin'::user_role)))
;

DROP POLICY IF EXISTS "ร้านแก้ไขร้านตัวเอง" ON public.merchant_profiles;
CREATE POLICY "ร้านแก้ไขร้านตัวเอง" ON public.merchant_profiles
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((user_id = fn_my_user_id()))
  WITH CHECK ((user_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "notif_select_own" ON public.notifications;
CREATE POLICY "notif_select_own" ON public.notifications
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((user_id = fn_uid()))
;

DROP POLICY IF EXISTS "notif_update_own" ON public.notifications;
CREATE POLICY "notif_update_own" ON public.notifications
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((user_id = fn_uid()))
  WITH CHECK ((user_id = fn_uid()))
;

DROP POLICY IF EXISTS "ร้านลบกลุ่มตัวเลือกขอ" ON public.option_groups;
CREATE POLICY "ร้านลบกลุ่มตัวเลือกขอ" ON public.option_groups
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM menu_items mi
  WHERE ((mi.id = option_groups.item_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "ร้านเพิ่มกลุ่มตัวเลือ" ON public.option_groups;
CREATE POLICY "ร้านเพิ่มกลุ่มตัวเลือ" ON public.option_groups
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK ((EXISTS ( SELECT 1
   FROM menu_items mi
  WHERE ((mi.id = option_groups.item_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "ร้านแก้ไขกลุ่มตัวเลือ" ON public.option_groups;
CREATE POLICY "ร้านแก้ไขกลุ่มตัวเลือ" ON public.option_groups
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM menu_items mi
  WHERE ((mi.id = option_groups.item_id) AND (mi.merchant_id = fn_my_user_id())))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM menu_items mi
  WHERE ((mi.id = option_groups.item_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "อ่านกลุ่มตัวเลือก" ON public.option_groups;
CREATE POLICY "อ่านกลุ่มตัวเลือก" ON public.option_groups
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "ร้านลบตัวเลือกของตัวเ" ON public.options;
CREATE POLICY "ร้านลบตัวเลือกของตัวเ" ON public.options
  AS PERMISSIVE
  FOR DELETE
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM (option_groups g
     JOIN menu_items mi ON ((mi.id = g.item_id)))
  WHERE ((g.id = options.group_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "ร้านเพิ่มตัวเลือกของต" ON public.options;
CREATE POLICY "ร้านเพิ่มตัวเลือกของต" ON public.options
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (option_groups g
     JOIN menu_items mi ON ((mi.id = g.item_id)))
  WHERE ((g.id = options.group_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "ร้านแก้ไขตัวเลือกของต" ON public.options;
CREATE POLICY "ร้านแก้ไขตัวเลือกของต" ON public.options
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM (option_groups g
     JOIN menu_items mi ON ((mi.id = g.item_id)))
  WHERE ((g.id = options.group_id) AND (mi.merchant_id = fn_my_user_id())))))
  WITH CHECK ((EXISTS ( SELECT 1
   FROM (option_groups g
     JOIN menu_items mi ON ((mi.id = g.item_id)))
  WHERE ((g.id = options.group_id) AND (mi.merchant_id = fn_my_user_id())))))
;

DROP POLICY IF EXISTS "อ่านตัวเลือก" ON public.options;
CREATE POLICY "อ่านตัวเลือก" ON public.options
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (true)
;

DROP POLICY IF EXISTS "oa_related_read" ON public.order_assignments;
CREATE POLICY "oa_related_read" ON public.order_assignments
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((fn_is_admin() OR (rider_id = fn_uid()) OR (EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_assignments.order_id) AND ((o.customer_id = fn_uid()) OR (o.merchant_id = fn_uid())))))))
;

DROP POLICY IF EXISTS "ดูตัวเลือกเสริมในออเด" ON public.order_item_options;
CREATE POLICY "ดูตัวเลือกเสริมในออเด" ON public.order_item_options
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM (order_items oi
     JOIN orders o ON ((o.id = oi.order_id)))
  WHERE ((oi.id = order_item_options.order_item_id) AND ((o.customer_id = fn_my_user_id()) OR (o.merchant_id = fn_my_user_id()) OR (o.rider_id = fn_my_user_id()) OR ((fn_my_role() = 'rider'::user_role) AND (o.status = 'ready_for_pickup'::order_status) AND (o.rider_id IS NULL)) OR (fn_my_role() = 'admin'::user_role))))))
;

DROP POLICY IF EXISTS "ดูรายการอาหารในออเดอร" ON public.order_items;
CREATE POLICY "ดูรายการอาหารในออเดอร" ON public.order_items
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_items.order_id) AND ((o.customer_id = fn_my_user_id()) OR (o.merchant_id = fn_my_user_id()) OR (o.rider_id = fn_my_user_id()) OR ((fn_my_role() = 'rider'::user_role) AND (o.status = 'ready_for_pickup'::order_status) AND (o.rider_id IS NULL)) OR (fn_my_role() = 'admin'::user_role))))))
;

DROP POLICY IF EXISTS "osh_related_read" ON public.order_status_history;
CREATE POLICY "osh_related_read" ON public.order_status_history
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING ((fn_is_admin() OR (EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = order_status_history.order_id) AND ((o.customer_id = fn_uid()) OR (o.merchant_id = fn_uid()) OR (o.rider_id = fn_uid())))))))
;

DROP POLICY IF EXISTS "ดูออเดอร์ที่เกี่ยวข้อ" ON public.orders;
CREATE POLICY "ดูออเดอร์ที่เกี่ยวข้อ" ON public.orders
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((customer_id = fn_my_user_id()) OR (merchant_id = fn_my_user_id()) OR (rider_id = fn_my_user_id()) OR ((fn_my_role() = 'rider'::user_role) AND (status = 'ready_for_pickup'::order_status) AND (rider_id IS NULL)) OR (fn_my_role() = 'admin'::user_role)))
;

DROP POLICY IF EXISTS "แอดมินจัดการ payment" ON public.payments;
CREATE POLICY "แอดมินจัดการ payment" ON public.payments
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((fn_my_role() = 'admin'::user_role))
  WITH CHECK ((fn_my_role() = 'admin'::user_role))
;

DROP POLICY IF EXISTS "review_select_public" ON public.reviews;
CREATE POLICY "review_select_public" ON public.reviews
  AS PERMISSIVE
  FOR SELECT
  TO anon,authenticated
  USING ((is_hidden = false))
;

DROP POLICY IF EXISTS "อ่านพิกัดไรเดอร์" ON public.rider_locations;
CREATE POLICY "อ่านพิกัดไรเดอร์" ON public.rider_locations
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((rider_id = fn_my_user_id()) OR (fn_my_role() = 'admin'::user_role) OR (EXISTS ( SELECT 1
   FROM orders o
  WHERE ((o.id = rider_locations.order_id) AND (o.customer_id = fn_my_user_id()))))))
;

DROP POLICY IF EXISTS "ไรเดอร์ส่งพิกัด" ON public.rider_locations;
CREATE POLICY "ไรเดอร์ส่งพิกัด" ON public.rider_locations
  AS PERMISSIVE
  FOR INSERT
  TO authenticated
  WITH CHECK ((rider_id = fn_my_user_id()))
;

DROP POLICY IF EXISTS "rider_self_read" ON public.rider_profiles;
CREATE POLICY "rider_self_read" ON public.rider_profiles
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((user_id = fn_uid()) OR fn_is_admin()))
;

DROP POLICY IF EXISTS "rider_self_update" ON public.rider_profiles;
CREATE POLICY "rider_self_update" ON public.rider_profiles
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((user_id = fn_uid()))
  WITH CHECK ((user_id = fn_uid()))
;

DROP POLICY IF EXISTS "อ่านข้อมูลตัวเองได้" ON public.users;
CREATE POLICY "อ่านข้อมูลตัวเองได้" ON public.users
  AS PERMISSIVE
  FOR SELECT
  TO authenticated
  USING (((auth_uid = ( SELECT auth.uid() AS uid)) OR (fn_my_role() = 'admin'::user_role)))
;

DROP POLICY IF EXISTS "แก้ไขข้อมูลตัวเองได้" ON public.users;
CREATE POLICY "แก้ไขข้อมูลตัวเองได้" ON public.users
  AS PERMISSIVE
  FOR UPDATE
  TO authenticated
  USING ((auth_uid = ( SELECT auth.uid() AS uid)))
  WITH CHECK ((auth_uid = ( SELECT auth.uid() AS uid)))
;

DROP POLICY IF EXISTS "แอดมินแก้ users" ON public.users;
CREATE POLICY "แอดมินแก้ users" ON public.users
  AS PERMISSIVE
  FOR ALL
  TO authenticated
  USING ((fn_my_role() = 'admin'::user_role))
  WITH CHECK ((fn_my_role() = 'admin'::user_role))
;

DROP POLICY IF EXISTS "zones_public_read" ON public.zones;
CREATE POLICY "zones_public_read" ON public.zones
  AS PERMISSIVE
  FOR SELECT
  TO anon,authenticated
  USING (true)
;

