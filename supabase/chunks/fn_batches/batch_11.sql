SET check_function_bodies = false;

CREATE OR REPLACE FUNCTION public.fn_update_my_profile(p_full_name text, p_phone text, p_email text DEFAULT NULL::text, p_avatar_url text DEFAULT NULL::text)
 RETURNS TABLE(user_id bigint, full_name character varying, phone character varying, email character varying, avatar_url text)
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_full_name text := btrim(p_full_name);
  v_phone text := btrim(p_phone);
  v_email text := NULLIF(btrim(p_email), '');
  v_avatar text := NULLIF(btrim(p_avatar_url), '');
BEGIN
  IF auth.uid() IS NULL THEN
    RAISE EXCEPTION 'กรุณาเข้าสู่ระบบก่อนแก้ไขโปรไฟล์'
      USING ERRCODE = '42501';
  END IF;

  IF v_full_name IS NULL OR length(v_full_name) < 2 OR length(v_full_name) > 120 THEN
    RAISE EXCEPTION 'ชื่อต้องมีความยาว 2–120 ตัวอักษร'
      USING ERRCODE = '22023';
  END IF;

  IF v_phone IS NULL OR length(v_phone) < 9 OR length(v_phone) > 20 THEN
    RAISE EXCEPTION 'หมายเลขโทรศัพท์ไม่ถูกต้อง'
      USING ERRCODE = '22023';
  END IF;

  IF v_email IS NOT NULL AND
     (length(v_email) > 254 OR v_email !~* '^[A-Z0-9._%+\-]+@[A-Z0-9.\-]+\.[A-Z]{2,}$') THEN
    RAISE EXCEPTION 'รูปแบบอีเมลไม่ถูกต้อง'
      USING ERRCODE = '22023';
  END IF;

  IF v_avatar IS NOT NULL AND length(v_avatar) > 1000 THEN
    RAISE EXCEPTION 'ลิงก์รูปโปรไฟล์ยาวเกินกำหนด'
      USING ERRCODE = '22023';
  END IF;

  RETURN QUERY
  UPDATE public.users u
  SET full_name = v_full_name,
      phone = v_phone,
      email = v_email,
      avatar_url = v_avatar,
      updated_at = now()
  WHERE u.auth_uid = auth.uid()
  RETURNING u.id, u.full_name, u.phone, u.email, u.avatar_url;

  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบโปรไฟล์ที่เชื่อมกับบัญชีนี้'
      USING ERRCODE = 'P0002';
  END IF;
END;
$function$;

CREATE OR REPLACE FUNCTION public.fn_validate_menu_item_category_owner()
 RETURNS trigger
 LANGUAGE plpgsql
 SET search_path TO 'public'
AS $function$
BEGIN
  IF NEW.category_id IS NOT NULL AND NOT EXISTS (
    SELECT 1
    FROM public.menu_categories c
    WHERE c.id = NEW.category_id
      AND c.merchant_id = NEW.merchant_id
  ) THEN
    RAISE EXCEPTION 'CATEGORY_MERCHANT_MISMATCH: หมวดหมู่ต้องเป็นของร้านเดียวกับเมนู';
  END IF;
  RETURN NEW;
END;
$function$;

CREATE OR REPLACE FUNCTION public.rls_auto_enable()
 RETURNS event_trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog'
AS $function$
DECLARE
  cmd record;
BEGIN
  FOR cmd IN
    SELECT *
    FROM pg_event_trigger_ddl_commands()
    WHERE command_tag IN ('CREATE TABLE', 'CREATE TABLE AS', 'SELECT INTO')
      AND object_type IN ('table','partitioned table')
  LOOP
     IF cmd.schema_name IS NOT NULL AND cmd.schema_name IN ('public') AND cmd.schema_name NOT IN ('pg_catalog','information_schema') AND cmd.schema_name NOT LIKE 'pg_toast%' AND cmd.schema_name NOT LIKE 'pg_temp%' THEN
      BEGIN
        EXECUTE format('alter table if exists %s enable row level security', cmd.object_identity);
        RAISE LOG 'rls_auto_enable: enabled RLS on %', cmd.object_identity;
      EXCEPTION
        WHEN OTHERS THEN
          RAISE LOG 'rls_auto_enable: failed to enable RLS on %', cmd.object_identity;
      END;
     ELSE
        RAISE LOG 'rls_auto_enable: skip % (either system schema or not in enforced list: %.)', cmd.object_identity, cmd.schema_name;
     END IF;
  END LOOP;
END;
$function$;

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
$function$;

CREATE OR REPLACE FUNCTION public.trg_guard_rider_delivery_transition()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status THEN
    IF NEW.status = 'picked_up'::public.order_status AND OLD.status = 'rider_assigned'::public.order_status THEN
      NEW.picked_up_at := COALESCE(NEW.picked_up_at, now());
    ELSIF NEW.status = 'delivering'::public.order_status AND OLD.status = 'picked_up'::public.order_status THEN
      NEW.picked_up_at := COALESCE(NEW.picked_up_at, now());
    ELSIF NEW.status = 'delivered'::public.order_status AND OLD.status <> 'delivering'::public.order_status THEN
      RAISE EXCEPTION 'ต้องเริ่มจัดส่งก่อนจึงจะยืนยันส่งสำเร็จได้' USING ERRCODE = '23514';
    END IF;
  END IF;
  RETURN NEW;
END;
$function$;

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
$function$;

