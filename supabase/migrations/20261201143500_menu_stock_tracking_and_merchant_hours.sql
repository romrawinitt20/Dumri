-- Additive Migration: Optional Menu Stock Tracking + Atomic Stock Deduct/Restore RPCs + Merchant 7-Day Open Toggle
-- Safe, idempotent, zero DROP/DELETE statements.

-- 1. Optional Stock Tracking columns on public.menu_items
ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS track_stock boolean NOT NULL DEFAULT false;

ALTER TABLE public.menu_items
  ADD COLUMN IF NOT EXISTS stock_quantity integer;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_constraint
    WHERE conname = 'menu_items_stock_quantity_check'
  ) THEN
    ALTER TABLE public.menu_items
      ADD CONSTRAINT menu_items_stock_quantity_check
      CHECK (stock_quantity IS NULL OR stock_quantity >= 0);
  END IF;
END $$;

CREATE INDEX IF NOT EXISTS idx_menu_items_merchant_stock
  ON public.menu_items (merchant_id, track_stock, stock_quantity);

-- 2. Merchant 7-day schedule open/closed flag on public.merchant_hours
ALTER TABLE public.merchant_hours
  ADD COLUMN IF NOT EXISTS is_open boolean NOT NULL DEFAULT true;

CREATE INDEX IF NOT EXISTS idx_merchant_hours_merchant_weekday
  ON public.merchant_hours (merchant_id, weekday);

-- 3. Atomic Row-Locked Stock Deduction RPC
-- Aggregates duplicate menu_item_id entries (e.g. same drink with different options),
-- locks rows in deterministic ID order (deadlock-free), validates ALL items before deducting,
-- and auto-marks is_available = false when remaining stock reaches 0.
CREATE OR REPLACE FUNCTION public.fn_deduct_menu_item_stock(p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_rec record;
  v_row record;
  v_current integer;
  v_new_qty integer;
  v_updated jsonb := '[]'::jsonb;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'updated', '[]'::jsonb);
  END IF;

  -- Pass 1: Lock rows in sorted menu_item_id order and validate availability before any writes
  FOR v_rec IN
    SELECT
      (elem->>'menu_item_id')::bigint AS item_id,
      SUM(GREATEST(COALESCE((elem->>'qty')::integer, 0), 0))::integer AS req_qty
    FROM jsonb_array_elements(p_items) AS elem
    WHERE (elem->>'menu_item_id') ~ '^[0-9]+$'
      AND COALESCE((elem->>'qty')::integer, 0) > 0
    GROUP BY (elem->>'menu_item_id')::bigint
    ORDER BY (elem->>'menu_item_id')::bigint ASC
  LOOP
    SELECT id, name, track_stock, stock_quantity, is_available
      INTO v_row
      FROM public.menu_items
      WHERE id = v_rec.item_id
      FOR UPDATE;

    IF NOT FOUND THEN
      CONTINUE;
    END IF;

    IF COALESCE(v_row.track_stock, false) THEN
      v_current := COALESCE(v_row.stock_quantity, 0);
      IF v_current < v_rec.req_qty THEN
        RETURN jsonb_build_object(
          'ok', false,
          'error', 'insufficient_stock',
          'item_id', v_row.id,
          'item_name', v_row.name,
          'available', v_current,
          'requested', v_rec.req_qty,
          'message', format('เมนู "%s" คงเหลือเพียง %s รายการ (คุณสั่ง %s รายการ)', v_row.name, v_current, v_rec.req_qty)
        );
      END IF;
    END IF;
  END LOOP;

  -- Pass 2: All tracked items have sufficient stock; apply deductions atomically
  FOR v_rec IN
    SELECT
      (elem->>'menu_item_id')::bigint AS item_id,
      SUM(GREATEST(COALESCE((elem->>'qty')::integer, 0), 0))::integer AS req_qty
    FROM jsonb_array_elements(p_items) AS elem
    WHERE (elem->>'menu_item_id') ~ '^[0-9]+$'
      AND COALESCE((elem->>'qty')::integer, 0) > 0
    GROUP BY (elem->>'menu_item_id')::bigint
    ORDER BY (elem->>'menu_item_id')::bigint ASC
  LOOP
    SELECT id, name, track_stock, stock_quantity, is_available
      INTO v_row
      FROM public.menu_items
      WHERE id = v_rec.item_id;

    IF NOT FOUND OR NOT COALESCE(v_row.track_stock, false) THEN
      CONTINUE;
    END IF;

    v_new_qty := GREATEST(COALESCE(v_row.stock_quantity, 0) - v_rec.req_qty, 0);

    UPDATE public.menu_items
      SET stock_quantity = v_new_qty,
          is_available = CASE WHEN v_new_qty = 0 THEN false ELSE is_available END
      WHERE id = v_row.id;

    v_updated := v_updated || jsonb_build_object(
      'item_id', v_row.id,
      'remaining', v_new_qty,
      'is_available', CASE WHEN v_new_qty = 0 THEN false ELSE v_row.is_available END
    );
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'updated', v_updated);
END;
$$;

-- 4. Atomic Stock Restoration RPC (when order cancelled before prep or merchant rejected)
CREATE OR REPLACE FUNCTION public.fn_restore_menu_item_stock(p_items jsonb)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_rec record;
  v_row record;
  v_prev_qty integer;
  v_new_qty integer;
  v_restored jsonb := '[]'::jsonb;
BEGIN
  IF p_items IS NULL OR jsonb_typeof(p_items) <> 'array' OR jsonb_array_length(p_items) = 0 THEN
    RETURN jsonb_build_object('ok', true, 'restored', '[]'::jsonb);
  END IF;

  FOR v_rec IN
    SELECT
      (elem->>'menu_item_id')::bigint AS item_id,
      SUM(GREATEST(COALESCE((elem->>'qty')::integer, 0), 0))::integer AS add_qty
    FROM jsonb_array_elements(p_items) AS elem
    WHERE (elem->>'menu_item_id') ~ '^[0-9]+$'
      AND COALESCE((elem->>'qty')::integer, 0) > 0
    GROUP BY (elem->>'menu_item_id')::bigint
    ORDER BY (elem->>'menu_item_id')::bigint ASC
  LOOP
    SELECT id, track_stock, stock_quantity, is_available
      INTO v_row
      FROM public.menu_items
      WHERE id = v_rec.item_id
      FOR UPDATE;

    IF NOT FOUND OR NOT COALESCE(v_row.track_stock, false) THEN
      CONTINUE;
    END IF;

    v_prev_qty := COALESCE(v_row.stock_quantity, 0);
    v_new_qty := v_prev_qty + v_rec.add_qty;

    UPDATE public.menu_items
      SET stock_quantity = v_new_qty,
          is_available = CASE WHEN v_prev_qty = 0 AND v_new_qty > 0 THEN true ELSE is_available END
      WHERE id = v_row.id;

    v_restored := v_restored || jsonb_build_object(
      'item_id', v_row.id,
      'stock_quantity', v_new_qty,
      'is_available', CASE WHEN v_prev_qty = 0 AND v_new_qty > 0 THEN true ELSE v_row.is_available END
    );
  END LOOP;

  RETURN jsonb_build_object('ok', true, 'restored', v_restored);
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_deduct_menu_item_stock(jsonb) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.fn_restore_menu_item_stock(jsonb) TO authenticated, service_role;
