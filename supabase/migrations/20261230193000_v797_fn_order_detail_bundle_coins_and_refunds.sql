-- DUMRI v7.97: Add missing multi-shop bundle discount, payment_method, and refund_status fields to fn_order_detail
-- Fixes multi-shop bundle receipt/coin desync & duplicate refund requests when viewing sibling stops or after cancelling stop 1.
-- Also removes legacy fallback label 'สินค้าฝากซื้อ' -> 'รายการสินค้า'.

CREATE OR REPLACE FUNCTION public.fn_order_detail(p_order_id bigint)
RETURNS jsonb
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT to_jsonb(o) ||
    jsonb_build_object(
      'shop_name', COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address),
      'shop_phone', COALESCE(NULLIF(btrim(m.phone), ''), mu.phone),
      'shop_slug', m.shop_slug,
      'merchant_avatar_url', COALESCE(NULLIF(btrim(mu.avatar_url), ''), NULLIF(btrim(m.cover_url), '')),
      'rider_id', COALESCE(o.rider_id, sbr.rider_id),
      'rider_name', COALESCE(ru.full_name, sbr.rider_name),
      'rider_phone', COALESCE(ru.phone, sbr.rider_phone),
      'rider_plate', COALESCE(rp.vehicle_plate, sbr.rider_plate),
      'rider_model', COALESCE(rp.vehicle_model, sbr.rider_model),
      'rider_avatar_url', COALESCE(ru.avatar_url, sbr.rider_avatar_url),
      'rider_rating_avg', COALESCE(rp.rating_avg, sbr.rider_rating_avg, 0),
      'rider_rating_count', COALESCE(rp.rating_count, sbr.rider_rating_count, 0),
      'customer_name', COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri'),
      'customer_phone', COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone),
      'customer_avatar_url', cu.avatar_url,
      'is_approaching', (o.approaching_at IS NOT NULL),
      'approaching_at', o.approaching_at,
      'has_review', EXISTS (SELECT 1 FROM public.reviews WHERE order_id = o.id),
      'review_rating', (
        SELECT COALESCE(MAX(rv.rating) FILTER (WHERE rv.target_type = 'merchant'), MAX(rv.rating))
        FROM public.reviews rv WHERE rv.order_id = o.id
      ),
      'has_pending_payment', EXISTS (
        SELECT 1 FROM public.payments p
        WHERE (
          p.order_id = o.id
          OR (o.bundle_group_id IS NOT NULL AND p.order_id IN (SELECT bo.id FROM public.orders bo WHERE bo.bundle_group_id = o.bundle_group_id))
        )
          AND p.status = 'pending'
      ),
      'latest_payment_status', (SELECT p.status FROM public.payments p WHERE p.order_id = o.id ORDER BY p.id DESC LIMIT 1),
      'refund_status', (SELECT rr.status FROM public.refund_requests rr WHERE rr.order_id = o.id ORDER BY rr.id DESC LIMIT 1),
      'bundle_payable_total', CASE
        WHEN o.bundle_group_id IS NOT NULL THEN (
          SELECT COALESCE(SUM(ROUND(bo.total_amount, 2)), ROUND(o.total_amount, 2))
          FROM public.orders bo
          WHERE bo.bundle_group_id = o.bundle_group_id
            AND bo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
        )
        ELSE ROUND(o.total_amount, 2)
      END,
      'bundle_orders', CASE
        WHEN o.bundle_group_id IS NOT NULL AND (
          o.customer_id = public.fn_my_user_id()
          OR o.rider_id = public.fn_my_user_id()
          OR sbr.rider_id = public.fn_my_user_id()
          OR public.fn_can_admin_read_orders()
        ) THEN (
          SELECT COALESCE(jsonb_agg(
            jsonb_build_object(
              'id', bo.id,
              'order_no', bo.order_no,
              'merchant_id', bo.merchant_id,
              'shop_name', COALESCE(NULLIF(btrim(bm.shop_name), ''), bo.pickup_address, 'ร้านค้า'),
              'shop_phone', COALESCE(NULLIF(btrim(bm.phone), ''), bmu.phone),
              'pickup_address', COALESCE(NULLIF(btrim(bm.address_text), ''), bo.pickup_address),
              'pickup_lat', COALESCE(bo.pickup_lat, bm.lat),
              'pickup_lng', COALESCE(bo.pickup_lng, bm.lng),
              'rider_id', bo.rider_id,
              'rider_name', bru.full_name,
              'rider_phone', bru.phone,
              'rider_plate', brp.vehicle_plate,
              'rider_model', brp.vehicle_model,
              'rider_avatar_url', bru.avatar_url,
              'bundle_sequence', COALESCE(bo.bundle_sequence, 1),
              'bundle_hop_distance_km', COALESCE(bo.bundle_hop_distance_km, 0),
              'bundle_hop_fee', COALESCE(bo.bundle_hop_fee, 0),
              'status', bo.status,
              'payment_status', bo.payment_status,
              'payment_method', bo.payment_method,
              'merchant_discount_amount', COALESCE(bo.merchant_discount_amount, 0),
              'coin_redeemed', COALESCE(bo.coin_redeemed, 0),
              'coin_discount_amount', COALESCE(bo.coin_discount_amount, 0),
              'refund_status', (SELECT rr.status FROM public.refund_requests rr WHERE rr.order_id = bo.id ORDER BY rr.id DESC LIMIT 1),
              'subtotal', bo.subtotal,
              'delivery_fee', bo.delivery_fee,
              'rider_payout', bo.rider_payout,
              'platform_fee', bo.platform_fee,
              'total_amount', bo.total_amount,
              'pickup_photo_url', bo.pickup_photo_url,
              'delivery_photo_url', bo.delivery_photo_url,
              'cancel_reason', bo.cancel_reason,
              'items', COALESCE((
                SELECT jsonb_agg(jsonb_build_object(
                  'item_name', boi.item_name,
                  'quantity', boi.quantity,
                  'line_total', boi.line_total,
                  'note', boi.note,
                  'options', COALESCE((SELECT jsonb_agg(boo.option_name) FROM public.order_item_options boo WHERE boo.order_item_id = boi.id), '[]'::jsonb)
                ))
                FROM public.order_items boi WHERE boi.order_id = bo.id
              ), '[]'::jsonb)
            ) ORDER BY COALESCE(bo.bundle_sequence, 1) ASC, bo.id ASC
          ), '[]'::jsonb)
          FROM public.orders bo
          LEFT JOIN public.merchant_profiles bm ON bm.user_id = bo.merchant_id
          LEFT JOIN public.users bmu ON bmu.id = bo.merchant_id
          LEFT JOIN public.users bru ON bru.id = bo.rider_id
          LEFT JOIN public.rider_profiles brp ON brp.user_id = bo.rider_id
          WHERE bo.bundle_group_id = o.bundle_group_id
        )
        ELSE '[]'::jsonb
      END,
      'items', COALESCE(
        (
          SELECT jsonb_agg(jsonb_build_object(
            'item_name', oi.item_name, 'quantity', oi.quantity, 'line_total', oi.line_total, 'note', oi.note,
            'options', COALESCE((SELECT jsonb_agg(oo.option_name) FROM public.order_item_options oo WHERE oo.order_item_id = oi.id), '[]'::jsonb)
          ))
          FROM public.order_items oi WHERE oi.order_id = o.id
        ),
        (
          SELECT jsonb_agg(jsonb_build_object(
            'item_name', COALESCE(NULLIF(btrim(si->>'name'), ''), NULLIF(btrim(si->>'item_name'), ''), 'รายการสินค้า'),
            'quantity', GREATEST(1, COALESCE(NULLIF(si->>'quantity', '')::numeric, NULLIF(si->>'qty', '')::numeric, 1))::int,
            'line_total', 0,
            'note', NULLIF(btrim(COALESCE(si->>'note', '')), ''),
            'options', '[]'::jsonb
          ))
          FROM jsonb_array_elements(CASE WHEN jsonb_typeof(o.shopping_items) = 'array' THEN o.shopping_items ELSE '[]'::jsonb END) si
        ),
        '[]'::jsonb
      )
    )
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  LEFT JOIN public.rider_profiles rp ON rp.user_id = o.rider_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  LEFT JOIN LATERAL (
    SELECT
      sbo.rider_id,
      sru.full_name AS rider_name,
      sru.phone AS rider_phone,
      srp.vehicle_plate AS rider_plate,
      srp.vehicle_model AS rider_model,
      sru.avatar_url AS rider_avatar_url,
      srp.rating_avg AS rider_rating_avg,
      srp.rating_count AS rider_rating_count
    FROM public.orders sbo
    LEFT JOIN public.users sru ON sru.id = sbo.rider_id
    LEFT JOIN public.rider_profiles srp ON srp.user_id = sbo.rider_id
    WHERE o.bundle_group_id IS NOT NULL
      AND o.rider_id IS NULL
      AND sbo.bundle_group_id = o.bundle_group_id
      AND sbo.rider_id IS NOT NULL
      AND sbo.status NOT IN ('cancelled'::public.order_status, 'merchant_rejected'::public.order_status)
    ORDER BY COALESCE(sbo.bundle_sequence, 1) ASC, sbo.id ASC
    LIMIT 1
  ) sbr ON true
  WHERE o.id = p_order_id
    AND (
      o.customer_id = public.fn_my_user_id()
      OR o.merchant_id = public.fn_my_user_id()
      OR o.rider_id = public.fn_my_user_id()
      OR sbr.rider_id = public.fn_my_user_id()
      OR public.fn_can_admin_read_orders()
    );
$function$;
REVOKE ALL ON FUNCTION public.fn_order_detail(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_order_detail(bigint) TO authenticated, service_role;
