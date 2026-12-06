CREATE OR REPLACE FUNCTION public.fn_guard_high_value_cash_order()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.total_amount > 500 AND NEW.payment_method = 'cash'::public.payment_method THEN
    RAISE EXCEPTION 'ออเดอร์ยอดรวมเกิน 500 บาท ต้องชำระผ่านการโอน/ช่องทางออนไลน์ก่อน ไม่รองรับเงินสดปลายทาง';
  END IF;
  RETURN NEW;
END;
$function$
;
