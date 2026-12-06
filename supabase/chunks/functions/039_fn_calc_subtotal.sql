CREATE OR REPLACE FUNCTION public.fn_calc_subtotal(p_merchant_id bigint, p_items jsonb)
 RETURNS numeric
 LANGUAGE plpgsql
 STABLE SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  it jsonb;
  v_item_id bigint;
  v_price numeric;
  v_extra numeric;
  v_qty integer;
  v_sum numeric := 0;
  v_option_ids jsonb;
  v_option_count integer;
  v_distinct_option_count integer;
  g record;
  v_selected_count integer;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RAISE EXCEPTION 'ไม่มีรายการอาหารในตะกร้า';
  END IF;

  FOR it IN SELECT value FROM jsonb_array_elements(p_items) AS x(value) LOOP
    IF jsonb_typeof(it) <> 'object' OR NULLIF(it->>'item_id','') IS NULL THEN
      RAISE EXCEPTION 'รูปแบบรายการอาหารไม่ถูกต้อง';
    END IF;

    v_item_id := (it->>'item_id')::bigint;
    v_qty := COALESCE((it->>'quantity')::integer, 1);
    IF v_qty < 1 OR v_qty > 99 THEN
      RAISE EXCEPTION 'จำนวนอาหารต้องอยู่ระหว่าง 1 ถึง 99';
    END IF;

    SELECT mi.price INTO v_price
    FROM public.menu_items mi
    WHERE mi.id = v_item_id
      AND mi.merchant_id = p_merchant_id
      AND mi.is_available = true;

    IF NOT FOUND THEN
      RAISE EXCEPTION 'มีเมนูที่ไม่พร้อมจำหน่ายอยู่ในตะกร้า';
    END IF;

    v_option_ids := COALESCE(it->'option_ids', '[]'::jsonb);
    IF jsonb_typeof(v_option_ids) <> 'array' THEN
      RAISE EXCEPTION 'รูปแบบตัวเลือกอาหารไม่ถูกต้อง';
    END IF;

    SELECT COUNT(*)::integer,
           COUNT(DISTINCT value::bigint)::integer
      INTO v_option_count, v_distinct_option_count
    FROM jsonb_array_elements_text(v_option_ids) AS x(value);

    IF v_option_count <> v_distinct_option_count THEN
      RAISE EXCEPTION 'ไม่สามารถเลือกตัวเลือกเดิมซ้ำได้';
    END IF;

    IF EXISTS (
      SELECT 1
      FROM jsonb_array_elements_text(v_option_ids) AS x(value)
      LEFT JOIN public.options o ON o.id = x.value::bigint
      LEFT JOIN public.option_groups og ON og.id = o.group_id
      WHERE o.id IS NULL OR og.id IS NULL OR og.item_id <> v_item_id
    ) THEN
      RAISE EXCEPTION 'มีตัวเลือกที่ไม่ตรงกับเมนูอาหารนี้';
    END IF;

    FOR g IN
      SELECT og.id, og.name, og.min_select, og.max_select, og.is_required
      FROM public.option_groups og
      WHERE og.item_id = v_item_id
    LOOP
      SELECT COUNT(*)::integer INTO v_selected_count
      FROM public.options o
      WHERE o.group_id = g.id
        AND o.id IN (
          SELECT value::bigint
          FROM jsonb_array_elements_text(v_option_ids) AS x(value)
        );

      IF v_selected_count < GREATEST(COALESCE(g.min_select,0), CASE WHEN g.is_required THEN 1 ELSE 0 END) THEN
        RAISE EXCEPTION 'กรุณาเลือกตัวเลือกให้ครบในกลุ่ม: %', g.name;
      END IF;

      IF g.max_select IS NOT NULL AND v_selected_count > g.max_select THEN
        RAISE EXCEPTION 'เลือกตัวเลือกเกินจำนวนที่กำหนดในกลุ่ม: %', g.name;
      END IF;
    END LOOP;

    SELECT COALESCE(SUM(o.extra_price),0) INTO v_extra
    FROM public.options o
    WHERE o.id IN (
      SELECT value::bigint
      FROM jsonb_array_elements_text(v_option_ids) AS x(value)
    );

    v_sum := v_sum + (v_price + v_extra) * v_qty;
  END LOOP;

  RETURN ROUND(v_sum, 2);
END;
$function$
;
