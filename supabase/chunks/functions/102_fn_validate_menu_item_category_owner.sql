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
$function$
;
