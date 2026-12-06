CREATE OR REPLACE FUNCTION public.trg_set_order_gp()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
DECLARE
    v_rate NUMERIC;
BEGIN
    -- กันออเดอร์ของร้านเดียวกันเข้าพร้อมกันแล้วได้ลำดับซ้ำ
    PERFORM pg_advisory_xact_lock(hashtext(NEW.merchant_id::text));

    -- ดึงเรต GP ตามลำดับออเดอร์ในเดือนนี้ (ใช้เวลาจาก placed_at หรือเวลาปัจจุบัน)
    v_rate := public.fn_get_merchant_monthly_gp_rate(NEW.merchant_id, COALESCE(NEW.placed_at, NOW()));

    -- บันทึกค่าลงในคอลัมน์จริงของตาราง orders
    NEW.gp_percent := v_rate;
    NEW.gp_amount  := ROUND(COALESCE(NEW.subtotal, 0) * v_rate / 100.0, 2);
    
    -- คำนวณยอดเงินโอนให้ร้านค้าอัตโนมัติด้วย (ยอดรวมสุทธิ - ค่า GP)
    IF NEW.total_amount IS NOT NULL THEN
        NEW.merchant_payout := NEW.total_amount - NEW.gp_amount;
    END IF;

    RETURN NEW;
END;
$function$
;
