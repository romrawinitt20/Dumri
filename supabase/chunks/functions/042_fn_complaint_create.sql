CREATE OR REPLACE FUNCTION public.fn_complaint_create(p_subject character varying, p_detail text, p_category complaint_category DEFAULT 'other'::complaint_category, p_order_id bigint DEFAULT NULL::bigint, p_against_id bigint DEFAULT NULL::bigint, p_images text[] DEFAULT '{}'::text[])
 RETURNS jsonb
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE v_me BIGINT := fn_uid(); v_code VARCHAR(20); v_id BIGINT;
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  -- อ้างออเดอร์ได้เฉพาะออเดอร์ที่ตัวเองเกี่ยวข้องจริง
  IF p_order_id IS NOT NULL AND NOT EXISTS (
       SELECT 1 FROM orders
       WHERE id = p_order_id
         AND v_me IN (customer_id, merchant_id, rider_id)
     ) THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER');
  END IF;

  v_code := 'DR-' || to_char(now(),'YYMMDD') || '-' ||
            lpad((floor(random()*10000))::TEXT, 4, '0');

  INSERT INTO complaints (ticket_code, order_id, reporter_id, against_id,
                          category, subject, detail, images)
  VALUES (v_code, p_order_id, v_me, p_against_id,
          p_category, p_subject, p_detail, COALESCE(p_images,'{}'))
  RETURNING id INTO v_id;

  INSERT INTO complaint_messages (complaint_id, sender_id, message, images)
  VALUES (v_id, v_me, p_detail, COALESCE(p_images,'{}'));

  PERFORM fn_notify(v_me, 'complaint', 'รับเรื่องร้องเรียนแล้ว',
    'เลขที่ตั๋ว ' || v_code || ' ทีมงานกำลังตรวจสอบให้ครับ',
    jsonb_build_object('complaint_id', v_id, 'ticket_code', v_code));

  RETURN jsonb_build_object('ok', true, 'id', v_id, 'ticket_code', v_code);
END; $function$
;
