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
$function$
;
