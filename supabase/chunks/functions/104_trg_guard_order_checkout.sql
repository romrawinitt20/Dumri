CREATE OR REPLACE FUNCTION public.trg_guard_order_checkout()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_merchant_status public.user_status;
  v_verified boolean;
  v_open boolean;
BEGIN
  IF TG_OP = 'INSERT' THEN
    SELECT u.status, mp.is_verified, mp.is_open
      INTO v_merchant_status, v_verified, v_open
    FROM public.users u
    JOIN public.merchant_profiles mp ON mp.user_id = u.id
    WHERE u.id = NEW.merchant_id;

    IF NOT FOUND OR v_merchant_status IS DISTINCT FROM 'active'::public.user_status
       OR v_verified IS DISTINCT FROM true OR v_open IS DISTINCT FROM true THEN
      RAISE EXCEPTION 'ร้านค้านี้ยังไม่พร้อมรับออเดอร์' USING ERRCODE = '23514';
    END IF;

    IF NEW.payment_method = 'cash'::public.payment_method
       AND round(NEW.total_amount, 2) > 500 THEN
      RAISE EXCEPTION 'ยอดออเดอร์เกิน 500 บาท ต้องชำระด้วยการโอนเงินหรือพร้อมเพย์' USING ERRCODE = '23514';
    END IF;

    IF NEW.payment_method <> 'cash'::public.payment_method
       AND NEW.payment_status <> 'unpaid'::public.payment_status THEN
      RAISE EXCEPTION 'ออเดอร์ที่ไม่ใช่เงินสดต้องเริ่มจากสถานะรอชำระเงิน' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$
;
