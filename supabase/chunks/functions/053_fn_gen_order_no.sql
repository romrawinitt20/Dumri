CREATE OR REPLACE FUNCTION public.fn_gen_order_no()
 RETURNS trigger
 LANGUAGE plpgsql
AS $function$
BEGIN
  IF NEW.order_no IS NULL OR NEW.order_no = '' THEN
    NEW.order_no := 'DR' || to_char(now() AT TIME ZONE 'Asia/Bangkok','YYMMDD')
                    || '-' || lpad(nextval('seq_order_no')::TEXT, 6, '0');
  END IF;
  RETURN NEW;
END;
$function$
;
