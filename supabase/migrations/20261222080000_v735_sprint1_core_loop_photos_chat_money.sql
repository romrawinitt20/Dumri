-- v7.35 (Sprint 1): Core Order Loop, Proof Photos, 3-Channel Chat Push, Merchant 10-Min Timeout Auto-Cancel,
-- Pending Slip & Refund Status, No-Show Crash/Financial Fix, Rider Cancel Requeue & Payout Slip Storage RLS.

-- ============================================================================
-- 1. fn_merchant_set_order_status: Decouple ready_for_pickup from rider_assigned
-- ============================================================================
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

  SELECT u.status, mp.is_verified, mp.shop_name
    INTO v_user_status, v_verified, v_shop_name
  FROM public.users u
  JOIN public.merchant_profiles mp ON mp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid()
  FOR UPDATE OF u, mp;

  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR v_verified IS DISTINCT FROM true THEN
    RAISE EXCEPTION 'บัญชีร้านค้ายังไม่ผ่านการอนุมัติหรือไม่พร้อมใช้งาน' USING ERRCODE = '42501';
  END IF;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND merchant_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบออเดอร์นี้หรือออเดอร์ไม่ได้เป็นของร้านคุณ' USING ERRCODE = '42501';
  END IF;

  IF p_new = 'merchant_accepted' THEN
    IF v_o.status <> 'placed'::public.order_status THEN
      RAISE EXCEPTION 'รับออเดอร์ได้เฉพาะออเดอร์ที่รอร้านยืนยัน';
    END IF;
    IF v_o.payment_method <> 'cash'::public.payment_method AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;

    UPDATE public.orders
    SET status = 'merchant_accepted'::public.order_status,
        accepted_at = now()
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id,
      'order'::public.notif_type,
      'ร้านค้ารับออเดอร์แล้ว',
      'ร้านค้ากำลังเตรียมออเดอร์ของคุณ',
      p_order_id,
      jsonb_build_object(
        'event', 'merchant_accepted',
        'order_id', p_order_id,
        'order_no', v_o.order_no,
        'status', 'merchant_accepted',
        'target_app_variant', 'customer'
      )
    );

  ELSIF p_new = 'merchant_rejected' THEN
    IF v_o.status <> 'placed'::public.order_status THEN
      RAISE EXCEPTION 'ปฏิเสธได้เฉพาะออเดอร์ที่ยังรอร้านยืนยัน';
    END IF;
    IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
      RAISE EXCEPTION 'กรุณาระบุเหตุผลการปฏิเสธ 3 ถึง 500 ตัวอักษร' USING ERRCODE = '22023';
    END IF;

    UPDATE public.orders
    SET status = 'merchant_rejected'::public.order_status,
        cancel_reason = v_reason,
        cancelled_by = v_me,
        cancelled_at = now()
    WHERE id = p_order_id;

    UPDATE public.payments
    SET status = 'rejected', paid_at = NULL
    WHERE order_id = p_order_id AND status = 'pending';

    SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb)
    INTO v_restore_payload
    FROM public.order_items oi
    WHERE oi.order_id = p_order_id AND oi.item_id IS NOT NULL;
    IF jsonb_array_length(v_restore_payload) > 0 THEN
      PERFORM public.fn_restore_menu_item_stock(v_restore_payload);
    END IF;

    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id,
      'order'::public.notif_type,
      'ร้านค้าไม่สามารถรับออเดอร์ได้',
      'เหตุผล: ' || v_reason || CASE WHEN v_o.payment_status = 'paid'::public.payment_status
        THEN ' หากชำระเงินแล้ว กรุณากดขอคืนเงินในหน้าออเดอร์ได้ทันที' ELSE '' END,
      p_order_id,
      jsonb_build_object(
        'event', 'merchant_rejected',
        'order_id', p_order_id,
        'order_no', v_o.order_no,
        'status', 'merchant_rejected',
        'target_app_variant', 'customer'
      )
    );

    PERFORM public.fn_log('MERCHANT_REJECT_ORDER', 'order', p_order_id,
      COALESCE(v_o.order_no, p_order_id::text) || ' : ' || v_reason);

  ELSIF p_new = 'preparing' THEN
    IF v_o.status NOT IN ('placed'::public.order_status, 'merchant_accepted'::public.order_status) THEN
      RAISE EXCEPTION 'เริ่มเตรียมอาหารได้เฉพาะออเดอร์ที่รอร้านรับหรือรับออเดอร์แล้วเท่านั้น';
    END IF;
    IF v_o.status = 'placed'::public.order_status
       AND v_o.payment_method <> 'cash'::public.payment_method
       AND v_o.payment_status <> 'paid'::public.payment_status THEN
      RAISE EXCEPTION 'ต้องยืนยันการชำระเงินก่อนรับออเดอร์';
    END IF;

    UPDATE public.orders
    SET status = 'preparing'::public.order_status,
        accepted_at = COALESCE(accepted_at, now())
    WHERE id = p_order_id;

    INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
    VALUES (
      v_o.customer_id,
      'order'::public.notif_type,
      'ร้านค้ากำลังเตรียมอาหาร',
      'ร้านค้ารับออเดอร์และเริ่มเตรียมอาหารให้คุณแล้ว',
      p_order_id,
      jsonb_build_object(
        'event', 'order_preparing',
        'order_id', p_order_id,
        'order_no', v_o.order_no,
        'status', 'preparing',
        'target_app_variant', 'customer'
      )
    );

  ELSIF p_new = 'ready_for_pickup' THEN
    IF v_o.status = 'rider_assigned'::public.order_status THEN
      IF v_o.ready_at IS NOT NULL THEN
        RAISE EXCEPTION 'แจ้งอาหารพร้อมรับไปแล้ว';
      END IF;

      -- Decoupled kitchen readiness: keep rider_assigned while stamping ready_at & alerting assigned rider
      UPDATE public.orders
      SET ready_at = now()
      WHERE id = p_order_id;

      IF v_o.rider_id IS NOT NULL THEN
        INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
        VALUES (
          v_o.rider_id,
          'order'::public.notif_type,
          '🍽️ อาหารทำเสร็จแล้ว พร้อมรับที่ร้าน',
          'ออเดอร์ ' || COALESCE(v_o.order_no, '#' || p_order_id::text) ||
            COALESCE(' ร้าน ' || NULLIF(btrim(v_shop_name), ''), '') || ' ทำเสร็จแล้ว เข้ารับได้เลย',
          p_order_id,
          jsonb_build_object(
            'event', 'rider_food_ready',
            'order_id', p_order_id,
            'order_no', v_o.order_no,
            'shop_name', COALESCE(v_shop_name, ''),
            'channel_id', 'dumri-orders-alert-v2',
            'target_app_variant', 'rider'
          )
        );
      END IF;

      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (
        v_o.customer_id,
        'order'::public.notif_type,
        'อาหารพร้อมรับแล้ว',
        'ร้านค้าเตรียมอาหารเสร็จแล้ว ไรเดอร์กำลังเข้ารับอาหาร',
        p_order_id,
        jsonb_build_object(
          'event', 'order_ready_for_pickup',
          'order_id', p_order_id,
          'order_no', v_o.order_no,
          'status', 'ready_for_pickup',
          'target_app_variant', 'customer'
        )
      );
    ELSIF v_o.status = 'preparing'::public.order_status THEN
      UPDATE public.orders
      SET status = 'ready_for_pickup'::public.order_status,
          ready_at = now()
      WHERE id = p_order_id;

      INSERT INTO public.notifications(user_id, type, title, body, order_id, data)
      VALUES (
        v_o.customer_id,
        'order'::public.notif_type,
        'อาหารพร้อมรับแล้ว',
        'ร้านค้าเตรียมอาหารเสร็จแล้ว',
        p_order_id,
        jsonb_build_object(
          'event', 'order_ready_for_pickup',
          'order_id', p_order_id,
          'order_no', v_o.order_no,
          'status', 'ready_for_pickup',
          'target_app_variant', 'customer'
        )
      );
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
    VALUES (
      v_o.customer_id,
      'order'::public.notif_type,
      'รับอาหารสำเร็จแล้ว',
      'ขอบคุณที่ใช้บริการ DUMRI',
      p_order_id,
      jsonb_build_object(
        'event', 'order_delivered',
        'order_id', p_order_id,
        'order_no', v_o.order_no,
        'status', 'delivered',
        'target_app_variant', 'customer'
      )
    );
  END IF;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_merchant_set_order_status(bigint, public.order_status, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_merchant_set_order_status(bigint, public.order_status, text) TO authenticated;

-- ============================================================================
-- 2. fn_order_detail: Expose has_pending_payment, latest_payment_status, refund_status
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
 RETURNS jsonb
 LANGUAGE sql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name', COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address),
      'shop_phone', COALESCE(NULLIF(btrim(m.phone), ''), mu.phone),
      'shop_slug', m.shop_slug,
      'merchant_avatar_url', COALESCE(NULLIF(btrim(mu.avatar_url), ''), NULLIF(btrim(m.cover_url), '')),
      'rider_name', ru.full_name,
      'rider_phone', ru.phone,
      'rider_plate', rp.vehicle_plate,
      'rider_model', rp.vehicle_model,
      'rider_avatar_url', ru.avatar_url,
      'rider_rating_avg', COALESCE(rp.rating_avg, 0),
      'rider_rating_count', COALESCE(rp.rating_count, 0),
      'customer_name', COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri'),
      'customer_phone', COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone),
      'customer_avatar_url', cu.avatar_url,
      'has_review', EXISTS (SELECT 1 FROM public.reviews WHERE order_id = o.id),
      'has_pending_payment', EXISTS (SELECT 1 FROM public.payments p WHERE p.order_id = o.id AND p.status = 'pending'),
      'latest_payment_status', (SELECT p.status FROM public.payments p WHERE p.order_id = o.id ORDER BY p.id DESC LIMIT 1),
      'refund_status', (SELECT rr.status FROM public.refund_requests rr WHERE rr.order_id = o.id ORDER BY rr.id DESC LIMIT 1),
      'items', COALESCE((
        SELECT jsonb_agg(jsonb_build_object(
          'item_name', oi.item_name,
          'quantity', oi.quantity,
          'line_total', oi.line_total,
          'note', oi.note,
          'options', COALESCE((
            SELECT jsonb_agg(oo.option_name)
            FROM public.order_item_options oo
            WHERE oo.order_item_id = oi.id
          ), '[]'::jsonb)
        ))
        FROM public.order_items oi
        WHERE oi.order_id = o.id
      ), '[]'::jsonb)
    )
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  LEFT JOIN public.rider_profiles rp ON rp.user_id = o.rider_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  WHERE o.id = p_order_id
    AND (
      o.customer_id = public.fn_my_user_id()
      OR o.merchant_id = public.fn_my_user_id()
      OR o.rider_id = public.fn_my_user_id()
      OR public.fn_my_role() = 'admin'
    );
$function$;

REVOKE ALL ON FUNCTION public.fn_order_detail(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_order_detail(bigint) TO authenticated;

-- ============================================================================
-- 3. 3-Channel Order Chat Notification Trigger (AFTER INSERT on order_chat_messages)
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_trg_order_chat_notify()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_order public.orders%ROWTYPE;
  v_recipient_id bigint := NULL;
  v_target_variant text := NULL;
  v_reply_target text := NULL;
  v_sender_label text := 'คู่สนทนา';
  v_preview text;
BEGIN
  IF NEW.sender_role = 'system' THEN
    RETURN NEW;
  END IF;

  SELECT * INTO v_order FROM public.orders WHERE id = NEW.order_id;
  IF NOT FOUND THEN
    RETURN NEW;
  END IF;

  IF NEW.chat_channel = 'customer_rider' THEN
    IF NEW.sender_role = 'customer' THEN
      v_recipient_id := v_order.rider_id;
      v_target_variant := 'rider';
      v_reply_target := 'customer';
      v_sender_label := 'ลูกค้า';
    ELSIF NEW.sender_role = 'rider' THEN
      v_recipient_id := v_order.customer_id;
      v_target_variant := 'customer';
      v_reply_target := 'rider';
      v_sender_label := 'ไรเดอร์';
    END IF;
  ELSIF NEW.chat_channel = 'customer_merchant' THEN
    IF NEW.sender_role = 'customer' THEN
      v_recipient_id := v_order.merchant_id;
      v_target_variant := 'merchant';
      v_reply_target := 'customer';
      v_sender_label := 'ลูกค้า';
    ELSIF NEW.sender_role = 'merchant' THEN
      v_recipient_id := v_order.customer_id;
      v_target_variant := 'customer';
      v_reply_target := 'merchant';
      v_sender_label := 'ร้านค้า';
    END IF;
  ELSIF NEW.chat_channel = 'rider_merchant' THEN
    IF NEW.sender_role = 'rider' THEN
      v_recipient_id := v_order.merchant_id;
      v_target_variant := 'merchant';
      v_reply_target := 'rider';
      v_sender_label := 'ไรเดอร์';
    ELSIF NEW.sender_role = 'merchant' THEN
      v_recipient_id := v_order.rider_id;
      v_target_variant := 'rider';
      v_reply_target := 'merchant';
      v_sender_label := 'ร้านค้า';
    END IF;
  END IF;

  IF v_recipient_id IS NULL OR v_recipient_id = NEW.sender_user_id THEN
    RETURN NEW;
  END IF;

  v_preview := CASE
    WHEN NULLIF(btrim(COALESCE(NEW.message, '')), '') IS NOT NULL THEN left(btrim(NEW.message), 140)
    WHEN NULLIF(btrim(COALESCE(NEW.image_url, '')), '') IS NOT NULL THEN '📷 ส่งรูปภาพใหม่'
    ELSE 'มีข้อความใหม่'
  END;

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_recipient_id,
    'system'::public.notif_type,
    '💬 ข้อความใหม่จาก' || v_sender_label || ' (' || COALESCE(v_order.order_no, '#' || NEW.order_id::text) || ')',
    v_preview,
    NEW.order_id,
    jsonb_build_object(
      'event', 'order_chat_message',
      'order_id', NEW.order_id,
      'order_no', v_order.order_no,
      'chat_channel', NEW.chat_channel,
      'target', v_reply_target,
      'sender_role', NEW.sender_role,
      'sender_name', NEW.sender_name,
      'target_app_variant', v_target_variant
    )
  );

  RETURN NEW;
EXCEPTION
  WHEN OTHERS THEN
    RETURN NEW;
END;
$function$;

DROP TRIGGER IF EXISTS trg_order_chat_notify ON public.order_chat_messages;
CREATE TRIGGER trg_order_chat_notify
  AFTER INSERT ON public.order_chat_messages
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_trg_order_chat_notify();

REVOKE ALL ON FUNCTION public.fn_trg_order_chat_notify() FROM PUBLIC, anon, authenticated;

-- ============================================================================
-- 4. Merchant 10-Min Timeout Auto-Cancel + Auto Refund Request Queue
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_auto_cancel_unaccepted_orders()
 RETURNS integer
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_rec RECORD;
  v_paid_payment_id bigint;
  v_paid_amount numeric(12,2);
  v_restore_payload jsonb;
  v_cancelled integer := 0;
  v_order_no text;
  v_refund_queued boolean;
BEGIN
  IF NOT pg_try_advisory_xact_lock(73510001) THEN
    RETURN 0;
  END IF;

  FOR v_rec IN
    SELECT
      o.id,
      o.order_no,
      o.customer_id,
      o.merchant_id,
      o.payment_method,
      o.payment_status,
      o.total_amount
    FROM public.orders o
    WHERE o.status = 'placed'::public.order_status
      AND o.merchant_id IS NOT NULL
      AND (
        o.payment_method = 'cash'::public.payment_method
        OR o.payment_status = 'paid'::public.payment_status
      )
      AND (
        COALESCE(o.is_scheduled, false) = false
        OR o.merchant_scheduled_notified_at IS NOT NULL
      )
      AND now() >= COALESCE(
        o.merchant_scheduled_notified_at,
        o.merchant_alert_at,
        (SELECT MAX(p.paid_at) FROM public.payments p WHERE p.order_id = o.id AND p.status = 'paid'),
        o.placed_at
      ) + interval '10 minutes'
    ORDER BY o.placed_at ASC
    LIMIT 50
    FOR UPDATE OF o SKIP LOCKED
  LOOP
    v_order_no := COALESCE(v_rec.order_no, '#' || v_rec.id::text);
    v_refund_queued := false;

    UPDATE public.orders
    SET status = 'cancelled'::public.order_status,
        cancel_reason = 'ร้านค้าไม่ได้กดรับออเดอร์ภายใน 10 นาที (ระบบยกเลิกอัตโนมัติ)',
        cancelled_at = now()
    WHERE id = v_rec.id
      AND status = 'placed'::public.order_status;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    SELECT COALESCE(jsonb_agg(jsonb_build_object('menu_item_id', oi.item_id, 'qty', oi.quantity)), '[]'::jsonb)
      INTO v_restore_payload
    FROM public.order_items oi
    WHERE oi.order_id = v_rec.id AND oi.item_id IS NOT NULL;
    IF jsonb_array_length(v_restore_payload) > 0 THEN
      PERFORM public.fn_restore_menu_item_stock(v_restore_payload);
    END IF;

    IF v_rec.payment_method <> 'cash'::public.payment_method
       AND v_rec.payment_status = 'paid'::public.payment_status THEN
      SELECT p.id, p.amount
        INTO v_paid_payment_id, v_paid_amount
      FROM public.payments p
      WHERE p.order_id = v_rec.id AND p.status = 'paid'
      ORDER BY p.paid_at DESC NULLS LAST, p.id DESC
      LIMIT 1;

      IF v_paid_payment_id IS NOT NULL
         AND NOT EXISTS (SELECT 1 FROM public.refund_requests rr WHERE rr.order_id = v_rec.id) THEN
        INSERT INTO public.refund_requests (order_id, payment_id, customer_id, amount, reason)
        VALUES (
          v_rec.id,
          v_paid_payment_id,
          v_rec.customer_id,
          COALESCE(v_paid_amount, v_rec.total_amount),
          'ร้านค้าไม่ได้กดรับออเดอร์ภายใน 10 นาที (ระบบสร้างคำขอคืนเงินอัตโนมัติ)'
        );
        v_refund_queued := true;
      END IF;
    END IF;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_rec.customer_id,
      'order'::public.notif_type,
      '⏰ ออเดอร์ถูกยกเลิกอัตโนมัติ (ร้านไม่กดรับใน 10 นาที)',
      'ออเดอร์ ' || v_order_no ||
        CASE WHEN v_refund_queued
          THEN ' ถูกยกเลิกอัตโนมัติ และระบบส่งคำขอคืนเงินให้แอดมินเรียบร้อยแล้ว'
          ELSE ' ถูกยกเลิกอัตโนมัติเนื่องจากร้านไม่กดรับภายใน 10 นาที'
        END,
      v_rec.id,
      jsonb_build_object(
        'event', 'order_timeout_cancelled',
        'order_id', v_rec.id,
        'order_no', v_rec.order_no,
        'refund_queued', v_refund_queued,
        'target_app_variant', 'customer'
      )
    );

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_rec.merchant_id,
      'system'::public.notif_type,
      '⏰ ออเดอร์หมดเวลารอรับ (10 นาที)',
      'ออเดอร์ ' || v_order_no || ' ถูกยกเลิกอัตโนมัติเนื่องจากไม่มีการกดรับภายใน 10 นาที และคืนสต็อกแล้ว',
      v_rec.id,
      jsonb_build_object(
        'event', 'order_timeout_cancelled',
        'order_id', v_rec.id,
        'order_no', v_rec.order_no,
        'target_app_variant', 'merchant'
      )
    );

    v_cancelled := v_cancelled + 1;
  END LOOP;

  RETURN v_cancelled;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_auto_cancel_unaccepted_orders() FROM PUBLIC, anon, authenticated;

DO $$
DECLARE
  v_job_id bigint;
BEGIN
  SELECT jobid INTO v_job_id FROM cron.job WHERE jobname = 'dumri-merchant-timeout-cancel-1m' LIMIT 1;
  IF v_job_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_job_id);
  END IF;
  PERFORM cron.schedule('dumri-merchant-timeout-cancel-1m', '* * * * *', 'SELECT public.fn_auto_cancel_unaccepted_orders();');
END $$;

-- ============================================================================
-- 5. fn_admin_verify_payment: Notify Customer on Approve & Reject
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_admin_verify_payment(p_payment_id bigint, p_ok boolean)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('payments.verify');
  v_payment public.payments%ROWTYPE;
  v_order public.orders%ROWTYPE;
  v_order_no text;
BEGIN
  IF v_me IS NULL THEN RAISE EXCEPTION 'forbidden: admin role required' USING ERRCODE='42501'; END IF;
  IF p_payment_id IS NULL OR p_ok IS NULL THEN RAISE EXCEPTION 'ข้อมูลตรวจสอบการชำระเงินไม่ครบ' USING ERRCODE='22023'; END IF;
  SELECT * INTO v_payment FROM public.payments WHERE id=p_payment_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบรายการชำระเงิน'; END IF;
  SELECT * INTO v_order FROM public.orders WHERE id=v_payment.order_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบออเดอร์ที่ผูกกับรายการชำระเงิน'; END IF;
  IF v_payment.status <> 'pending' THEN RAISE EXCEPTION 'รายการชำระเงินนี้ถูกตรวจสอบไปแล้ว'; END IF;
  v_order_no := COALESCE(v_order.order_no, '#' || v_order.id::text);

  IF p_ok THEN
    IF v_order.status IN ('cancelled'::public.order_status,'merchant_rejected'::public.order_status,'delivered'::public.order_status) THEN
      RAISE EXCEPTION 'ไม่สามารถยืนยันการชำระเงินของออเดอร์ที่ยกเลิก ร้านปฏิเสธ หรือส่งสำเร็จแล้ว';
    END IF;
    IF v_order.payment_method='cash'::public.payment_method THEN RAISE EXCEPTION 'ออเดอร์เงินสดไม่ควรยืนยันผ่านรายการโอนเงิน'; END IF;
    IF v_payment.method IS DISTINCT FROM v_order.payment_method THEN RAISE EXCEPTION 'วิธีชำระเงินไม่ตรงกับออเดอร์'; END IF;
    IF v_order.payment_status <> 'unpaid'::public.payment_status THEN RAISE EXCEPTION 'สถานะการชำระเงินของออเดอร์ไม่ใช่รอชำระ'; END IF;

    IF v_payment.payment_part='full' THEN
      IF round(v_payment.amount,2)<>round(v_order.total_amount,2) OR v_order.payment_plan<>'full' THEN
        RAISE EXCEPTION 'ยอดชำระหรือแผนการชำระเงินไม่ตรงกับออเดอร์';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      UPDATE public.orders SET payment_status='paid'::public.payment_status,
        status=CASE WHEN status='pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END
      WHERE id=v_order.id;
    ELSIF v_payment.payment_part='deposit' THEN
      IF v_order.payment_plan<>'deposit' OR round(v_payment.amount,2)<>round(v_order.total_amount/2,2) THEN
        RAISE EXCEPTION 'ยอดมัดจำไม่ตรงกับออเดอร์';
      END IF;
      IF EXISTS(SELECT 1 FROM public.payments WHERE order_id=v_order.id AND payment_part='deposit' AND status='paid') THEN
        RAISE EXCEPTION 'ออเดอร์นี้ชำระมัดจำแล้ว';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
    ELSIF v_payment.payment_part='balance' THEN
      IF v_order.payment_plan<>'deposit'
        OR round(v_payment.amount,2)<>round(v_order.total_amount - round(v_order.total_amount/2,2),2)
        OR NOT EXISTS(SELECT 1 FROM public.payments WHERE order_id=v_order.id AND payment_part='deposit' AND status='paid') THEN
        RAISE EXCEPTION 'ยอดคงเหลือไม่ถูกต้อง หรือยังไม่ยืนยันมัดจำ';
      END IF;
      UPDATE public.payments SET status='paid',verified_by=v_me,paid_at=now() WHERE id=p_payment_id;
      UPDATE public.orders SET payment_status='paid'::public.payment_status,
        status=CASE WHEN status='pending_payment'::public.order_status THEN 'placed'::public.order_status ELSE status END
      WHERE id=v_order.id;
    ELSE
      RAISE EXCEPTION 'ประเภทการชำระเงินไม่ถูกต้อง';
    END IF;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_order.customer_id,
      'payment'::public.notif_type,
      '✅ แอดมินยืนยันยอดโอนแล้ว',
      'ออเดอร์ ' || v_order_no || ' ยอด ฿' || round(v_payment.amount, 2)::text || ' ยืนยันการชำระเงินเรียบร้อย ระบบส่งออเดอร์ให้ร้านแล้ว',
      v_order.id,
      jsonb_build_object(
        'event', 'payment_approved',
        'order_id', v_order.id,
        'order_no', v_order.order_no,
        'target_app_variant', 'customer'
      )
    );
  ELSE
    UPDATE public.payments SET status='rejected',verified_by=v_me,paid_at=NULL WHERE id=p_payment_id;

    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_order.customer_id,
      'payment'::public.notif_type,
      '❌ สลิปโอนเงินไม่ผ่านการตรวจสอบ',
      'ออเดอร์ ' || v_order_no || ' กรุณาตรวจสอบยอดโอนและแนบหลักฐานสลิปโอนเงินใหม่อีกครั้ง',
      v_order.id,
      jsonb_build_object(
        'event', 'payment_rejected',
        'order_id', v_order.id,
        'order_no', v_order.order_no,
        'target_app_variant', 'customer'
      )
    );
  END IF;

  PERFORM public.fn_log(CASE WHEN p_ok THEN 'VERIFY_PAYMENT' ELSE 'REJECT_PAYMENT' END,
    'payment',p_payment_id,'ออเดอร์ ID '||v_order.id||' งวด '||v_payment.payment_part);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_verify_payment(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_verify_payment(bigint, boolean) TO authenticated;

-- ============================================================================
-- 6. fn_rider_cancel_job_with_reason: Non-food requeue to 'placed' + Notify
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_rider_cancel_job_with_reason(p_order_id bigint, p_reason text)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_o public.orders%ROWTYPE;
  v_next_status public.order_status;
  v_order_no text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'forbidden: rider login required' USING ERRCODE = '42501';
  END IF;
  IF length(v_reason) < 3 OR length(v_reason) > 500 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการยกเลิกงานอย่างน้อย 3 ตัวอักษร' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND rider_id = v_me
  FOR UPDATE;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบงานที่อยู่ในความดูแลของคุณ';
  END IF;
  IF v_o.status NOT IN ('rider_assigned'::public.order_status) THEN
    RAISE EXCEPTION 'สามารถยกเลิกเพื่อส่งต่องานได้เฉพาะก่อนรับอาหารออกจากร้านเท่านั้น หากมีเหตุฉุกเฉินกรุณาติดต่อแอดมิน';
  END IF;

  IF COALESCE(v_o.service_type, 'food') IN ('ride', 'parcel', 'express', 'mart') THEN
    v_next_status := 'placed'::public.order_status;
  ELSIF v_o.ready_at IS NOT NULL THEN
    v_next_status := 'ready_for_pickup'::public.order_status;
  ELSE
    v_next_status := 'preparing'::public.order_status;
  END IF;

  UPDATE public.orders
  SET rider_id = NULL,
      status = v_next_status,
      cancel_reason = 'ไรเดอร์ขอยกเลิกงานและส่งต่อให้ไรเดอร์ท่านอื่น: ' || v_reason
  WHERE id = p_order_id;

  v_order_no := COALESCE(v_o.order_no, '#' || p_order_id::text);

  INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
  VALUES (
    v_o.customer_id,
    'system'::public.notif_type,
    '🔄 กำลังจัดหาไรเดอร์ท่านใหม่',
    'ออเดอร์ ' || v_order_no || ' ไรเดอร์เดิมติดเหตุจำเป็น ระบบกำลังส่งต่อให้ไรเดอร์ท่านอื่นเข้ารับทันที',
    p_order_id,
    jsonb_build_object(
      'event', 'rider_cancelled_requeued',
      'order_id', p_order_id,
      'order_no', v_o.order_no,
      'target_app_variant', 'customer'
    )
  );

  IF v_o.merchant_id IS NOT NULL THEN
    INSERT INTO public.notifications (user_id, type, title, body, order_id, data)
    VALUES (
      v_o.merchant_id,
      'system'::public.notif_type,
      '🔄 เปลี่ยนไรเดอร์เข้ารับออเดอร์',
      'ออเดอร์ ' || v_order_no || ' ไรเดอร์เดิมขอยกเลิก ระบบกำลังจัดหาไรเดอร์ท่านใหม่เข้ารับอาหาร',
      p_order_id,
      jsonb_build_object(
        'event', 'rider_cancelled_requeued',
        'order_id', p_order_id,
        'order_no', v_o.order_no,
        'target_app_variant', 'merchant'
      )
    );
  END IF;

  PERFORM public.fn_log('RIDER_CANCEL_REQUEUE', 'order', p_order_id, 'ไรเดอร์ ID ' || v_me || ' ยกเลิกส่งต่องาน: ' || v_reason);

  RETURN jsonb_build_object(
    'ok', true,
    'order_id', p_order_id,
    'requeued_status', v_next_status::text
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_cancel_job_with_reason(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_cancel_job_with_reason(bigint, text) TO authenticated;

-- ============================================================================
-- 7. fn_rider_complete_no_show_return: Fix 'wallet' enum crash + Cash Food inversion
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_rider_complete_no_show_return(
  p_order_id bigint,
  p_return_photo_url text,
  p_rider_lat double precision,
  p_rider_lng double precision,
  p_call_count integer DEFAULT 3,
  p_waited_seconds integer DEFAULT 600
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_role public.user_role := public.fn_my_role();
  v_verified boolean := false;
  v_user_status public.user_status;
  v_o public.orders%ROWTYPE;
  v_shop_lat numeric;
  v_shop_lng numeric;
  v_dist_km numeric;
  v_photo text := btrim(COALESCE(p_return_photo_url, ''));
  v_rider_fee numeric(12,2) := 0;
  v_rider_food numeric(12,2) := 0;
  v_merchant_comp numeric(12,2) := 0;
  v_collected numeric(12,2) := 0;
  v_total_payout numeric(12,2) := 0;
  v_net_impact numeric(12,2) := 0;
  v_claim_id bigint;
  v_claim_code text;
  v_reason text;
BEGIN
  IF auth.uid() IS NULL OR v_me IS NULL OR v_role IS DISTINCT FROM 'rider'::public.user_role THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบด้วยบัญชีไรเดอร์ที่ยืนยันตัวตนแล้ว' USING ERRCODE = '42501';
  END IF;

  SELECT u.status, rp.is_verified
    INTO v_user_status, v_verified
  FROM public.users u
  JOIN public.rider_profiles rp ON rp.user_id = u.id
  WHERE u.id = v_me AND u.auth_uid = auth.uid();
  IF NOT FOUND OR v_user_status IS DISTINCT FROM 'active'::public.user_status OR COALESCE(v_verified, false) = false THEN
    RAISE EXCEPTION 'บัญชีไรเดอร์ยังไม่พร้อมให้บริการ' USING ERRCODE = '42501';
  END IF;

  IF p_order_id IS NULL THEN
    RAISE EXCEPTION 'ไม่พบรหัสออเดอร์' USING ERRCODE = '22023';
  END IF;
  IF COALESCE(p_call_count, 0) < 3 OR COALESCE(p_waited_seconds, 0) < 600 THEN
    RAISE EXCEPTION 'ต้องโทรหาลูกค้าอย่างน้อย 3 สายและรอ ณ จุดส่งครบ 10 นาที (600 วินาที)' USING ERRCODE = '22023';
  END IF;
  IF v_photo = '' OR (v_photo !~ '/storage/v1/object/(public|sign)/delivery-proofs/' AND v_photo !~ '^[0-9]+/') THEN
    RAISE EXCEPTION 'หลักฐานรูปคืนอาหารต้องอัปโหลดผ่านระบบถ่ายภาพของแอปเท่านั้น' USING ERRCODE = '22023';
  END IF;
  IF p_rider_lat IS NULL OR p_rider_lng IS NULL
     OR NOT (p_rider_lat BETWEEN -90 AND 90)
     OR NOT (p_rider_lng BETWEEN -180 AND 180) THEN
    RAISE EXCEPTION 'พิกัด GPS ไม่ถูกต้อง กรุณาเปิด GPS จริงก่อนทำรายการ' USING ERRCODE = '22023';
  END IF;

  SELECT * INTO v_o
  FROM public.orders
  WHERE id = p_order_id AND rider_id = v_me
  FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบงานนี้หรือไม่ได้รับมอบหมายให้คุณ' USING ERRCODE = '42501';
  END IF;
  IF v_o.status NOT IN ('picked_up'::public.order_status, 'delivering'::public.order_status) THEN
    RAISE EXCEPTION 'สถานะออเดอร์นี้ไม่สามารถทำรายการคืนสินค้าได้' USING ERRCODE = '22023';
  END IF;

  IF now() < COALESCE(v_o.picked_up_at, v_o.placed_at) + interval '10 minutes' THEN
    RAISE EXCEPTION 'ต้องรอครบ 10 นาทีจริงนับจากเวลารับอาหารก่อนจึงจะส่งคืนร้านและเบิกเคลมได้' USING ERRCODE = '22023';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.platform_claim_payouts
    WHERE order_id = v_o.id AND claim_type = 'no_show_return_shop'
  ) THEN
    RAISE EXCEPTION 'ออเดอร์นี้บันทึกการเคลมไปแล้ว' USING ERRCODE = '23505';
  END IF;

  SELECT COALESCE(v_o.pickup_lat, mp.lat), COALESCE(v_o.pickup_lng, mp.lng)
    INTO v_shop_lat, v_shop_lng
  FROM public.merchant_profiles mp
  WHERE mp.user_id = v_o.merchant_id;

  IF v_shop_lat IS NULL OR v_shop_lng IS NULL THEN
    v_shop_lat := v_o.pickup_lat;
    v_shop_lng := v_o.pickup_lng;
  END IF;

  IF v_shop_lat IS NOT NULL AND v_shop_lng IS NOT NULL THEN
    v_dist_km := public.fn_distance_km(v_shop_lat, v_shop_lng, p_rider_lat::numeric, p_rider_lng::numeric);
    IF v_dist_km > 0.25 THEN
      RAISE EXCEPTION 'พิกัด GPS ของคุณยังไม่ถึงร้านค้า (ห่าง % กม. • ต้องอยู่ภายใน 250 เมตร)', round(v_dist_km, 2)
        USING ERRCODE = '22023';
    END IF;
  END IF;

  v_rider_fee := GREATEST(0, COALESCE(v_o.rider_payout, v_o.delivery_fee, 0))::numeric(12,2);

  -- Cash Food pickup at shop is cashless (rider credit is only debited upon delivered),
  -- so on no-show cancellation: Rider did NOT advance food cash (v_rider_food = 0, gets 100% delivery fee),
  -- and Merchant receives food compensation for cooking the order.
  IF v_o.payment_method = 'cash'::public.payment_method AND COALESCE(v_o.service_type, 'food') = 'food' THEN
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := 0;
  ELSIF v_o.payment_method = 'cash'::public.payment_method THEN
    v_rider_food := LEAST(500, GREATEST(0, COALESCE(v_o.subtotal, 0)))::numeric(12,2);
    v_merchant_comp := 0;
    v_collected := 0;
  ELSIF v_o.payment_status = 'paid'::public.payment_status THEN
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := GREATEST(0, COALESCE(v_o.total_amount, 0))::numeric(12,2);
  ELSE
    v_rider_food := 0;
    v_merchant_comp := GREATEST(0, COALESCE(v_o.merchant_payout, ROUND(COALESCE(v_o.subtotal, 0) - COALESCE(v_o.gp_amount, 0), 2)))::numeric(12,2);
    v_collected := 0;
  END IF;

  v_total_payout := ROUND(v_rider_fee + v_rider_food + v_merchant_comp, 2);
  v_net_impact := ROUND(v_collected - v_total_payout, 2);

  v_claim_code := 'CLM-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));
  v_reason := format(
    'ลูกค้าไม่รับสายครบ %s สาย และรอครบ %s นาที (GPS ถึงร้าน + รูปถ่ายยืนยันแล้ว • เลขเคลม %s)',
    p_call_count,
    GREATEST(10, floor(p_waited_seconds / 60.0)::int),
    v_claim_code
  );

  INSERT INTO public.platform_claim_payouts (
    claim_code, claim_date, order_id, order_no, claim_type, fault_party,
    payment_collected_by_platform, rider_id, rider_delivery_fee_comp, rider_food_reimbursement,
    merchant_id, merchant_food_payout_comp, customer_refund_amount, evidence_photo_url,
    reason, status, created_by
  ) VALUES (
    v_claim_code, (now() AT TIME ZONE 'Asia/Bangkok')::date, v_o.id, v_o.order_no, 'no_show_return_shop', 'customer',
    v_collected, v_me, v_rider_fee, v_rider_food,
    v_o.merchant_id, v_merchant_comp, 0, v_photo,
    v_reason, 'credited', v_me
  )
  RETURNING id INTO v_claim_id;

  UPDATE public.orders
  SET status = 'cancelled'::public.order_status,
      return_shop_photo_url = v_photo,
      cancelled_by = v_me,
      cancelled_at = now(),
      gp_excluded = true,
      gp_exclusion_reason = 'Customer no-show return to shop',
      cancel_reason = v_reason
  WHERE id = v_o.id;

  IF v_net_impact < 0 THEN
    INSERT INTO public.platform_financial_ledger (
      order_id, account_code, entry_type, amount, description, created_by
    ) VALUES (
      v_o.id, 'platform_wallet', 'claim_payout', ROUND(ABS(v_net_impact), 2),
      format('จ่ายเคลมลูกค้าไม่รับของ (%s) ออเดอร์ #%s — ค่ารอบไรเดอร์ ฿%s / คืนทุนไรเดอร์ ฿%s / ค่าอาหารร้าน ฿%s',
        v_claim_code, COALESCE(v_o.order_no, v_o.id::text), v_rider_fee, v_rider_food, v_merchant_comp),
      v_me
    );
  END IF;

  IF (v_rider_fee + v_rider_food) > 0 THEN
    PERFORM public.fn_notify(
      v_me, 'payment'::public.notif_type, '💰 ได้รับเงินเคลม/ค่ารอบเข้ากระเป๋าแล้ว',
      format('ออเดอร์ #%s (%s): ค่ารอบ ฿%s + คืนทุน ฿%s รวม ฿%s เข้ากระเป๋าเงินแล้ว (ถอนได้พรุ่งนี้หลัง 00:00 น.)',
        COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_rider_fee, v_rider_food, ROUND(v_rider_fee + v_rider_food, 2)),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code, 'target_app_variant', 'rider')
    );
  END IF;

  IF v_merchant_comp > 0 AND v_o.merchant_id IS NOT NULL THEN
    PERFORM public.fn_notify(
      v_o.merchant_id, 'payment'::public.notif_type, '💰 ชดเชยค่าอาหารเข้ากระเป๋าร้านแล้ว',
      format('ออเดอร์ #%s (%s): ลูกค้าไม่รับของ ระบบโอนค่าอาหารชดเชย ฿%s เข้ากระเป๋าร้านค้าเรียบร้อยแล้ว',
        COALESCE(v_o.order_no, v_o.id::text), v_claim_code, v_merchant_comp),
      jsonb_build_object('order_id', v_o.id, 'claim_code', v_claim_code, 'target_app_variant', 'merchant')
    );
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'claim_id', v_claim_id,
    'claim_code', v_claim_code,
    'order_id', v_o.id,
    'rider_delivery_fee_comp', v_rider_fee,
    'rider_food_reimbursement', v_rider_food,
    'merchant_food_payout_comp', v_merchant_comp,
    'payment_collected_by_platform', v_collected,
    'total_claim_payout', v_total_payout,
    'platform_net_impact', v_net_impact
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_rider_complete_no_show_return(bigint, text, double precision, double precision, integer, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_rider_complete_no_show_return(bigint, text, double precision, double precision, integer, integer) TO authenticated;

-- ============================================================================
-- 8. fn_admin_record_claim_payout: Fix 'wallet' enum crash + Null partner guards + Customer notify
-- ============================================================================
CREATE OR REPLACE FUNCTION public.fn_admin_record_claim_payout(
  p_order_id bigint DEFAULT NULL::bigint,
  p_order_no text DEFAULT NULL::text,
  p_complaint_id bigint DEFAULT NULL::bigint,
  p_claim_type text DEFAULT 'wrong_or_damaged_food'::text,
  p_fault_party text DEFAULT 'platform'::text,
  p_rider_id bigint DEFAULT NULL::bigint,
  p_rider_delivery_fee_comp numeric DEFAULT 0,
  p_rider_food_reimbursement numeric DEFAULT 0,
  p_merchant_id bigint DEFAULT NULL::bigint,
  p_merchant_food_payout_comp numeric DEFAULT 0,
  p_customer_refund_amount numeric DEFAULT 0,
  p_payment_collected numeric DEFAULT 0,
  p_reason text DEFAULT ''::text
)
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
DECLARE
  v_admin_id bigint := public.fn_my_user_id();
  v_order public.orders%ROWTYPE;
  v_has_order boolean := false;
  v_order_id bigint := p_order_id;
  v_order_no text := NULLIF(btrim(COALESCE(p_order_no, '')), '');
  v_rider_id bigint := p_rider_id;
  v_merchant_id bigint := p_merchant_id;
  v_rider_fee numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_rider_delivery_fee_comp, 0)), 2);
  v_rider_food numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_rider_food_reimbursement, 0)), 2);
  v_merchant_comp numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_merchant_food_payout_comp, 0)), 2);
  v_cust_refund numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_customer_refund_amount, 0)), 2);
  v_collected numeric(12,2) := ROUND(GREATEST(0, COALESCE(p_payment_collected, 0)), 2);
  v_total_payout numeric(12,2);
  v_net_impact numeric(12,2);
  v_reason text := btrim(COALESCE(p_reason, ''));
  v_claim_id bigint;
  v_claim_code text;
  v_claim_type text := COALESCE(NULLIF(btrim(p_claim_type), ''), 'wrong_or_damaged_food');
  v_fault_party text := COALESCE(NULLIF(btrim(p_fault_party), ''), 'platform');
BEGIN
  IF auth.uid() IS NULL OR v_admin_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนทำรายการ' USING ERRCODE = '42501';
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.admin_profiles ap
    WHERE ap.user_id = v_admin_id AND ap.sub_role = 'investor'
  ) THEN
    RAISE EXCEPTION 'บัญชีผู้ถือหุ้นไม่มีสิทธิ์สั่งจ่ายเงินเคลมหรือชดเชย' USING ERRCODE = '42501';
  END IF;

  IF NOT (
    public.fn_is_admin()
    OR public.fn_has_admin_permission('refunds.resolve')
    OR public.fn_has_admin_permission('complaints.manage')
  ) THEN
    RAISE EXCEPTION 'ไม่มีสิทธิ์บันทึกการจ่ายเคลมหรือชดเชยพาร์ทเนอร์' USING ERRCODE = '42501';
  END IF;

  IF length(v_reason) < 3 OR length(v_reason) > 1000 THEN
    RAISE EXCEPTION 'กรุณาระบุเหตุผลการจ่ายเคลม 3–1,000 ตัวอักษร' USING ERRCODE = '22023';
  END IF;
  IF v_claim_type NOT IN ('no_show_return_shop','wrong_or_damaged_food','rider_fault_comp','merchant_fault_comp','platform_goodwill','mart_fraud_comp','other_claim') THEN
    RAISE EXCEPTION 'ประเภทการเคลมไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_fault_party NOT IN ('customer','merchant','rider','platform','shared') THEN
    RAISE EXCEPTION 'ผู้รับผิดชอบไม่ถูกต้อง' USING ERRCODE = '22023';
  END IF;
  IF v_rider_fee > 50000 OR v_rider_food > 50000 OR v_merchant_comp > 50000 OR v_cust_refund > 50000 OR v_collected > 100000 THEN
    RAISE EXCEPTION 'ยอดเงินเกินขอบเขตที่ระบบอนุญาตต่อรายการ' USING ERRCODE = '22023';
  END IF;

  v_total_payout := ROUND(v_rider_fee + v_rider_food + v_merchant_comp + v_cust_refund, 2);
  IF v_total_payout <= 0 THEN
    RAISE EXCEPTION 'ยอดเงินจ่ายเคลมรวมต้องมากกว่า 0 บาท' USING ERRCODE = '22023';
  END IF;

  IF v_order_id IS NOT NULL THEN
    SELECT * INTO v_order FROM public.orders WHERE id = v_order_id;
    v_has_order := FOUND;
  ELSIF v_order_no IS NOT NULL THEN
    SELECT * INTO v_order FROM public.orders WHERE order_no = v_order_no LIMIT 1;
    v_has_order := FOUND;
  END IF;

  IF NOT public.fn_is_admin() AND (NOT v_has_order OR v_total_payout > 500) THEN
    RAISE EXCEPTION 'การจ่ายเคลมเกิน 500 บาทหรือไม่มีหมายเลขออเดอร์อ้างอิง สงวนสิทธิ์เฉพาะ Super Admin เท่านั้น' USING ERRCODE = '42501';
  END IF;

  IF v_has_order THEN
    v_order_id := v_order.id;
    v_order_no := COALESCE(v_order_no, v_order.order_no);
    v_rider_id := COALESCE(v_rider_id, v_order.rider_id);
    v_merchant_id := COALESCE(v_merchant_id, v_order.merchant_id);
  END IF;

  IF (v_rider_fee + v_rider_food) > 0 AND v_rider_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุรหัสไรเดอร์หรือหมายเลขออเดอร์ที่มีไรเดอร์ก่อนสั่งจ่ายเงินชดเชยไรเดอร์' USING ERRCODE = '22023';
  END IF;
  IF v_merchant_comp > 0 AND v_merchant_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุรหัสร้านค้าหรือหมายเลขออเดอร์ที่มีร้านค้าก่อนสั่งจ่ายเงินชดเชยร้านค้า' USING ERRCODE = '22023';
  END IF;

  v_net_impact := ROUND(v_collected - v_total_payout, 2);
  v_claim_code := 'CLM-' || to_char(now() AT TIME ZONE 'Asia/Bangkok', 'YYYYMMDD') || '-' || upper(substr(md5(random()::text || clock_timestamp()::text), 1, 6));

  INSERT INTO public.platform_claim_payouts (
    claim_code, claim_date, order_id, order_no, complaint_id, claim_type, fault_party,
    payment_collected_by_platform, rider_id, rider_delivery_fee_comp, rider_food_reimbursement,
    merchant_id, merchant_food_payout_comp, customer_refund_amount, reason, status, created_by
  ) VALUES (
    v_claim_code, (now() AT TIME ZONE 'Asia/Bangkok')::date, v_order_id, v_order_no, p_complaint_id, v_claim_type, v_fault_party,
    v_collected, v_rider_id, v_rider_fee, v_rider_food,
    v_merchant_id, v_merchant_comp, v_cust_refund, v_reason, 'credited', v_admin_id
  )
  RETURNING id INTO v_claim_id;

  IF v_net_impact < 0 THEN
    INSERT INTO public.platform_financial_ledger (
      order_id, account_code, entry_type, amount, description, created_by
    ) VALUES (
      v_order_id, 'platform_wallet', 'claim_payout', ROUND(ABS(v_net_impact), 2),
      format('จ่ายเคลม/เยียวยา (%s) %s — %s', v_claim_code, COALESCE(v_order_no, 'ไม่ระบุออเดอร์'), v_reason),
      v_admin_id
    );
  END IF;

  IF (v_rider_fee + v_rider_food) > 0 AND v_rider_id IS NOT NULL THEN
    PERFORM public.fn_notify(
      v_rider_id, 'payment'::public.notif_type, '💰 ได้รับเงินชดเชย/เคลมเข้ากระเป๋า',
      format('เลขเคลม %s: ค่ารอบ ฿%s + คืนทุน ฿%s (%s)', v_claim_code, v_rider_fee, v_rider_food, v_reason),
      jsonb_build_object('claim_id', v_claim_id, 'claim_code', v_claim_code, 'target_app_variant', 'rider')
    );
  END IF;

  IF v_merchant_comp > 0 AND v_merchant_id IS NOT NULL THEN
    PERFORM public.fn_notify(
      v_merchant_id, 'payment'::public.notif_type, '💰 ได้รับค่าอาหารชดเชย/เคลมเข้ากระเป๋าร้าน',
      format('เลขเคลม %s: ยอดชดเชย ฿%s (%s)', v_claim_code, v_merchant_comp, v_reason),
      jsonb_build_object('claim_id', v_claim_id, 'claim_code', v_claim_code, 'target_app_variant', 'merchant')
    );
  END IF;

  IF v_cust_refund > 0 AND v_has_order AND v_order.customer_id IS NOT NULL THEN
    PERFORM public.fn_notify(
      v_order.customer_id, 'payment'::public.notif_type, '💰 อนุมัติเงินคืน/เยียวยาแล้ว',
      format('เลขเคลม %s: ยอดคืนเงิน ฿%s (%s)', v_claim_code, v_cust_refund, v_reason),
      jsonb_build_object('order_id', v_order.id, 'claim_id', v_claim_id, 'claim_code', v_claim_code, 'target_app_variant', 'customer')
    );
  END IF;

  PERFORM public.fn_log(
    'CLAIM_PAYOUT_RECORDED', 'claim_payout', v_claim_id,
    format('%s | %s | Payout=฿%s | NetImpact=฿%s | %s', v_claim_code, v_claim_type, v_total_payout, v_net_impact, v_reason)
  );

  RETURN jsonb_build_object(
    'ok', true,
    'id', v_claim_id,
    'claim_code', v_claim_code,
    'total_claim_payout', v_total_payout,
    'platform_net_impact', v_net_impact
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_record_claim_payout(bigint, text, bigint, text, text, bigint, numeric, numeric, bigint, numeric, numeric, numeric, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_record_claim_payout(bigint, text, bigint, text, text, bigint, numeric, numeric, bigint, numeric, numeric, numeric, text) TO authenticated;

-- ============================================================================
-- 9. Storage RLS: Allow Merchant & Rider to view their OWN admin payout slips
-- ============================================================================
ALTER POLICY "Customers and admins read payment slips" ON storage.objects
USING (
  bucket_id = 'payment-slips'
  AND (
    public.fn_my_role() = 'admin'::public.user_role
    OR (
      array_length(storage.foldername(name), 1) >= 2
      AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
    )
    OR (
      array_length(storage.foldername(name), 1) >= 2
      AND (storage.foldername(name))[1] = 'admin-payouts'
      AND EXISTS (
        SELECT 1
        FROM public.withdrawal_requests wr
        WHERE wr.id::text = (storage.foldername(name))[2]
          AND wr.requester_id = public.fn_my_user_id()
      )
    )
  )
);
