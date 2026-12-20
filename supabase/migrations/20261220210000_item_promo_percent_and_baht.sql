-- Migration: Support both Baht ('baht') and Percent ('percent') discounts on merchant item_special_price promotions
-- Version: 20261220210000

ALTER TABLE public.merchant_promotions
  ADD COLUMN IF NOT EXISTS discount_unit text NOT NULL DEFAULT 'baht';

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
    FROM pg_constraint
    WHERE conrelid = 'public.merchant_promotions'::regclass
      AND conname = 'merchant_promotions_discount_unit_check'
  ) THEN
    ALTER TABLE public.merchant_promotions
      ADD CONSTRAINT merchant_promotions_discount_unit_check
      CHECK (discount_unit IN ('baht', 'percent'));
  END IF;
END $$;

-- Backfill percent_discount rows cleanly to 'percent'
UPDATE public.merchant_promotions
   SET discount_unit = 'percent'
 WHERE promo_type = 'percent_discount'
   AND discount_unit <> 'percent';

CREATE OR REPLACE FUNCTION public.fn_calc_merchant_promo_discount(
  p_merchant_id bigint,
  p_items jsonb,
  p_subtotal numeric
)
RETURNS TABLE(promotion_id bigint, discount_amount numeric, promo_title text, free_item_name text)
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_sub numeric := GREATEST(0, COALESCE(p_subtotal, 0));
  v_p public.merchant_promotions%ROWTYPE;
  v_cand_disc numeric;
  v_cand_gift text;
  v_best_id bigint := NULL;
  v_best_disc numeric := 0;
  v_best_title text := NULL;
  v_best_gift text := NULL;
  v_item_disc numeric;
BEGIN
  IF p_merchant_id IS NULL OR v_sub <= 0 THEN RETURN; END IF;
  FOR v_p IN
    SELECT * FROM public.merchant_promotions
     WHERE merchant_id = p_merchant_id AND is_active = true
       AND (starts_at IS NULL OR starts_at <= now())
       AND (ends_at IS NULL OR ends_at >= now())
     ORDER BY created_at DESC, id DESC
  LOOP
    v_cand_disc := 0; v_cand_gift := NULL;
    IF v_p.promo_type = 'item_special_price' THEN
      IF p_items IS NOT NULL AND jsonb_typeof(p_items) = 'array' AND COALESCE(array_length(v_p.target_menu_ids, 1), 0) > 0 THEN
        SELECT COALESCE(SUM(
          CASE
            WHEN COALESCE(v_p.discount_unit, 'baht') = 'percent' THEN
              LEAST(mi.price, ROUND(mi.price * LEAST(100, GREATEST(0, COALESCE(v_p.discount_value, 0))) / 100.0, 2))
            ELSE
              LEAST(mi.price, GREATEST(0, COALESCE(v_p.discount_value, 0)))
          END
          * GREATEST(1, LEAST(99, COALESCE((elem->>'quantity')::int, 1)))
        ), 0) INTO v_item_disc
          FROM jsonb_array_elements(p_items) AS elem
          JOIN public.menu_items mi
            ON mi.id = (CASE WHEN (elem->>'item_id') ~ '^[0-9]+$' THEN (elem->>'item_id')::bigint ELSE NULL END)
           AND mi.merchant_id = p_merchant_id
         WHERE mi.id = ANY(v_p.target_menu_ids);
        v_cand_disc := LEAST(v_sub, ROUND(COALESCE(v_item_disc, 0), 2));
      END IF;
    ELSIF v_p.promo_type IN ('min_spend_discount', 'fixed_discount') THEN
      IF v_sub >= GREATEST(0, COALESCE(v_p.min_order_amount, 0)) THEN
        v_cand_disc := LEAST(v_sub, ROUND(GREATEST(0, COALESCE(v_p.discount_value, 0)), 2));
      END IF;
    ELSIF v_p.promo_type = 'percent_discount' THEN
      IF v_sub >= GREATEST(0, COALESCE(v_p.min_order_amount, 0)) THEN
        v_cand_disc := LEAST(v_sub, ROUND(v_sub * LEAST(100, GREATEST(0, COALESCE(v_p.discount_value, 0))) / 100.0, 2));
      END IF;
    ELSIF v_p.promo_type = 'buy_x_get_free' THEN
      IF v_sub >= GREATEST(0, COALESCE(v_p.min_order_amount, 0)) THEN
        v_cand_gift := NULLIF(btrim(COALESCE(v_p.free_item_name, '')), '');
      END IF;
    END IF;
    IF v_cand_disc > v_best_disc OR (v_best_id IS NULL AND v_cand_gift IS NOT NULL) THEN
      v_best_id := v_p.id; v_best_disc := v_cand_disc; v_best_title := v_p.title; v_best_gift := v_cand_gift;
    END IF;
  END LOOP;
  IF v_best_id IS NOT NULL AND (v_best_disc > 0 OR v_best_gift IS NOT NULL) THEN
    RETURN QUERY SELECT v_best_id, v_best_disc, v_best_title, v_best_gift;
  END IF;
END;
$function$;
