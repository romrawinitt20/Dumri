-- DUMRI v7.99: Allow POS-accepted orders ('merchant_accepted') to transition directly to 'ready_for_pickup'
-- via fn_merchant_set_order_status, matching dumri-pos-gateway/index.ts:419 and app/(merchant)/orders.tsx UI.

CREATE OR REPLACE FUNCTION public.fn_merchant_set_order_status(
  p_order_id bigint,
  p_new public.order_status,
  p_reason text DEFAULT NULL::text
)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint;
  v_role public.user_role;
  v_user_status public.user_status;
  v_verified boolean;
  v_o public.orders%ROWTYPE;
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_restore_payload jsonb;
  v_shop_name text;
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'forbidden: merchant login required' USING ERRCODE = '42501';
  END IF;
  v_me := public.fn_my_user_id();
  v_role := public.fn_my_role();
  IF v_me IS NULL OR v_role IS DISTINCT FROM 'merchant'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: merchant role required' USING ERRCODE = '42501';
  END IF;
  IF p_order_id IS NULL OR p_new IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุออเดอร์และสถานะใหม่' USING ERRCODE = '22023';
  END IF;
  IF p_new NOT IN (
    'merchant_accepted'::public.order_status,
    'merchant_rejected'::public.order_status,
    'preparing'::public.order_status,
    'ready_for_pickup'::public.order_status,
    'delivered'::public.order_status
  ) THEN
    RAISE EXCEPTION 'ร้านค้าไม่สามารถเปลี่ยนเป็นสถานะนี้ได้' USING ERRCODE = '42501';
  END IF;

  SELECT u.status INTO v_user_status
  FROM public.users u
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE;

  SELECT mp.is_verified, mp.shop_name INTO v_verified, v_shop_name
  FROM public.merchant_profiles mp
  WHERE mp.user_id = v_me
  FOR UPDATE;

  IF v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีร้านค้ายังไม่ผ่านการอนุมัติหรือไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id AND merchant_id = v_me FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้หรือออเดอร์ไม่ได้เป็นของร้านคุณ' USING ERRCODE = '42501';
  END IF;

  IF p_new IN ('merchant_accepted'::public.order_status, 'preparing'::public.order_status)
     AND COALESCE(v_o.is_scheduled, false) = true
     AND v_o.merchant_alert_at IS NOT NULL
     AND now() < v_o.merchant_alert_at THEN
    RAISE EXCEPTION 'ออเดอร์สั่งล่วงหน้าจะเปิดให้กดรับและเริ่มเตรียมเวลา % น. (55 นาทีก่อนเวลานัดรับ)',
      to_char(v_o.merchant_alert_at AT TIME ZONE 'Asia/Bangkok', 'DD/MM HH24:MI')
      USING ERRCODE = '22023';
  END IF;

  IF p_new = 'merchant_accepted' THEN
    IF v_o.status <> 'placed'::public.order_status THEN RAISE EXCEPTION 'รับออเดอร์ได้เฉพาะออเดอร์ที่รอร้านยืนยัน'; END IF;
    IF v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;
    UPDATE public.orders SET status = 'merchant_accepted'::public.order_status, accepted_at = now() WHERE id = p_order_id;
    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'ร้านค้ารับออเดอร์แล้ว',
      'ร้าน ' || COALESCE(v_shop_name, '') || ' กำลังเตรียมออเดอร์ของคุณ', p_order_id,
      jsonb_build_object('event', 'merchant_accepted', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'merchant_accepted', 'target_app_variant', 'customer'));

  ELSIF p_new = 'merchant_rejected' THEN
    IF v_o.status <> 'placed'::public.order_status THEN RAISE EXCEPTION 'ปฏิเสธได้เฉพาะออเดอร์ที่ยังรอร้านยืนยัน'; END IF;
    IF length(v_reason) < 3 OR length(v_reason) > 500 THEN RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธ 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023'; END IF;
    UPDATE public.orders SET status = 'merchant_rejected'::public.order_status, cancel_reason = v_reason, cancelled_by = v_me, cancelled_at = now() WHERE id = p_order_id;
    UPDATE public.payments SET status = 'rejected', paid_at = NULL WHERE order_id = p_order_id AND status = 'pending';
    SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb)
      INTO v_restore_payload FROM public.order_items oi WHERE oi.order_id = p_order_id AND oi.item_id IS NOT NULL;
    IF jsonb_array_length(v_restore_payload) > 0 THEN PERFORM public.fn_restore_menu_item_stock(v_restore_payload); END IF;

    IF v_o.bundle_group_id IS NOT NULL THEN
      PERFORM public.fn_rebalance_bundle_on_suborder_cancel(
        v_o.bundle_group_id,
        p_order_id,
        'ร้าน "' || COALESCE(v_shop_name, '') || '" ปฏิเสธรับออเดอร์ในชุดสั่งพ่วง: ' || v_reason
      );
      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (v_o.customer_id, 'order'::public.notif_type,
        'ร้าน ' || COALESCE(v_shop_name, '') || ' ไม่สามารถรับออเดอร์ได้ (ร้านอื่นในชุดยังจัดส่งปกติ)',
        'เหตุผล: ' || v_reason || CASE WHEN v_o.payment_status = 'paid'::public.payment_status THEN ' • ระบบสร้างคิวคืนเงินเฉพาะส่วนร้านนี้ให้อัตโนมัติแล้ว' ELSE ' • ระบบหักยอดเก็บเงินสดของร้านนี้ออกให้อัตโนมัติแล้ว' END,
        p_order_id, jsonb_build_object('event', 'merchant_rejected', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'merchant_rejected', 'target_app_variant', 'customer'));
    ELSE
      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (v_o.customer_id, 'order'::public.notif_type, 'ร้านค้าไม่สามารถรับออเดอร์ได้',
        'เหตุผล: ' || v_reason || CASE WHEN v_o.payment_status = 'paid'::public.payment_status THEN ' หากชำระเงินแล้ว กรุณากดขอคืนเงินในหน้าออเดอร์ได้ทันที' ELSE '' END,
        p_order_id, jsonb_build_object('event', 'merchant_rejected', 'order_id', p_order_id, 'order_no', v_o.order_no, 'status', 'merchant_rejected', 'target_app_variant', 'customer'));
    END IF;
    PERFORM public.fn_log('MERCHANT_REJECT_ORDER', 'order', p_order_id, COALESCE(v_o.order_no, p_order_id::text) || ' : ' || v_reason);

  ELSIF p_new = 'preparing' THEN
    IF v_o.status NOT IN ('placed'::public.order_status, 'merchant_accepted'::public.order_status) THEN
      RAISE EXCEPTION 'เริ่มเตรียมอาหารได้เฉพาะออเดอร์ที่รอร้านรับหรือรับออเดอร์แล้วเท่านั้น';
    END IF;
    IF v_o.status = 'placed'::public.order_status AND v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;
    UPDATE public.orders SET status = 'preparing'::public.order_status, accepted_at = COALESCE(accepted_at, now()) WHERE id = p_order_id;
    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'ร้านค้ากำลังเตรียมอาหาร',
      'ร้าน ' || COALESCE(v_shop_name, '') || ' รับออเดอร์และเริ่มเตรียมอาหารให้คุณแล้ว', p_order_id,
      jsonb_build_object('event', 'order_preparing', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'preparing', 'target_app_variant', 'customer'));

  ELSIF p_new = 'ready_for_pickup' THEN
    IF v_o.status = 'rider_assigned'::public.order_status THEN
      IF v_o.ready_at IS NOT NULL THEN RAISE EXCEPTION 'แจ้งอาหารพร้อมรับไปแล้ว'; END IF;
      UPDATE public.orders SET ready_at = now() WHERE id = p_order_id;
      IF v_o.rider_id IS NOT NULL THEN
        INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
        VALUES (v_o.rider_id, 'order'::public.notif_type, '🍽️ อาหารทำเสร็จแล้ว พร้อมรับที่ร้าน',
          'ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text) || COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' ทำเสร็จแล้ว เข้ารับได้เลย',
          p_order_id, jsonb_build_object('event', 'rider_food_ready', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'shop_name', COALESCE(v_shop_name, ''), 'channel_id', 'dumri-orders-alert-v2', 'target_app_variant', 'rider'));
      END IF;
      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (v_o.customer_id, 'order'::public.notif_type, 'อาหารพร้อมรับแล้ว',
        'ร้าน ' || COALESCE(v_shop_name, '') || ' เตรียมอาหารเสร็จแล้ว ไรเดอร์กำลังเข้ารับอาหาร', p_order_id,
        jsonb_build_object('event', 'order_ready_for_pickup', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'ready_for_pickup', 'target_app_variant', 'customer'));
    ELSIF v_o.status IN ('preparing'::public.order_status, 'merchant_accepted'::public.order_status) THEN
      UPDATE public.orders SET status = 'ready_for_pickup'::public.order_status, ready_at = now() WHERE id = p_order_id;
      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (v_o.customer_id, 'order'::public.notif_type,
        CASE WHEN COALESCE(v_o.delivery_mode, 'delivery') = 'pickup' THEN '🛍️ อาหารทำเสร็จแล้ว มารับที่ร้านได้เลย!' ELSE 'อาหารพร้อมรับแล้ว' END,
        CASE WHEN COALESCE(v_o.delivery_mode, 'delivery') = 'pickup' THEN 'ร้าน ' || COALESCE(v_shop_name, '') || ' เตรียมอาหารเสร็จเรียบร้อยแล้ว เชิญรับที่หน้าร้านได้เลยครับ' ELSE 'ร้าน ' || COALESCE(v_shop_name, '') || ' เตรียมอาหารเสร็จแล้ว' END,
        p_order_id,
        jsonb_build_object('event', 'order_ready_for_pickup', 'order_id', p_order_id, 'order_no', v_o.order_no, 'bundle_group_id', v_o.bundle_group_id, 'status', 'ready_for_pickup', 'delivery_mode', COALESCE(v_o.delivery_mode, 'delivery'), 'target_app_variant', 'customer'));
    ELSE
      RAISE EXCEPTION 'แจ้งอาหารพร้อมรับได้หลังเริ่มเตรียมอาหารแล้วเท่านั้น';
    END IF;

  ELSIF p_new = 'delivered' THEN
    IF COALESCE(v_o.delivery_mode, 'delivery') <> 'pickup' THEN
      RAISE EXCEPTION 'ร้านค้าไม่สามารถกดส่งสำเร็จให้ออเดอร์จัดส่งโดยไรเดอร์ได้' USING ERRCODE = '42501';
    END IF;
    IF v_o.status <> 'ready_for_pickup'::public.order_status THEN
      RAISE EXCEPTION 'ลูกค้ารับอาหารได้เมื่อสถานะพร้อมรับเท่านั้น';
    END IF;
    IF v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ออเดอร์รับเองต้องยืนยันการชำระเงินก่อนส่งมอบ';
    END IF;
    UPDATE public.orders
    SET status = 'delivered'::public.order_status,
        delivered_at = now(),
        payment_status = CASE WHEN payment_method = 'cash'::public.payment_method THEN 'paid'::public.payment_status ELSE payment_status END
    WHERE id = p_order_id;
    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (v_o.customer_id, 'order'::public.notif_type, 'รับอาหารสำเร็จแล้ว', 'ขอบคุณที่ใช้บริการ DUMRI', p_order_id,
      jsonb_build_object('event', 'order_delivered', 'order_id', p_order_id, 'order_no', v_o.order_no, 'status', 'delivered', 'target_app_variant', 'customer'));
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_merchant_set_order_status(bigint, public.order_status, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_merchant_set_order_status(bigint, public.order_status, text) TO authenticated, service_role;
