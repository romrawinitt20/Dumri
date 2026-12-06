CREATE OR REPLACE FUNCTION public.fn_admin_assign_rider(p_order_id bigint, p_rider_id bigint)
 RETURNS void
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'public'
AS $function$
      BEGIN
        IF NOT fn_is_admin() THEN
          RAISE EXCEPTION 'ACCESS_DENIED: ฟังก์ชันนี้สำหรับแอดมินเท่านั้น';
        END IF;
        PERFORM public.fn_admin_assign_rider_raw(p_order_id, p_rider_id);
      END; $function$
;
