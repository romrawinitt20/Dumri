-- v7.68: Full-System Audit Hardening, Call/Chat Participant Phone Fixes,
-- RLS Helper InitPlan Optimization, 34 FK Indexes, Duplicate Index Removal,
-- and Live Decommission of Retired Dumri HQ Tables (Rule #52)

-- ---------------------------------------------------------------------------
-- 1. RLS Helper Functions: wrap (SELECT auth.uid()) for Postgres InitPlan
--    and enforce safe search_path TO 'pg_catalog', 'public'
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_my_user_id()
RETURNS bigint
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT id FROM public.users WHERE auth_uid = (SELECT auth.uid()) LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.fn_my_user_id() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_my_user_id() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_uid()
RETURNS bigint
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT id FROM public.users WHERE auth_uid = (SELECT auth.uid()) LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.fn_uid() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_uid() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_my_role()
RETURNS public.user_role
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT CASE
    WHEN u.role = 'admin'::public.user_role THEN
      CASE
        WHEN EXISTS (
          SELECT 1
          FROM public.admin_profiles ap
          WHERE ap.user_id = u.id
            AND ap.is_active = true
            AND COALESCE(ap.sub_role, '') <> 'investor'
        ) THEN 'admin'::public.user_role
        ELSE NULL::public.user_role
      END
    ELSE u.role
  END
  FROM public.users u
  WHERE u.auth_uid = (SELECT auth.uid())
    AND (SELECT auth.uid()) IS NOT NULL
    AND u.status = 'active'::public.user_status
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.fn_my_role() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_my_role() TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_is_admin()
RETURNS boolean
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT EXISTS (
    SELECT 1
    FROM public.users u
    JOIN public.admin_profiles ap ON ap.user_id = u.id
    WHERE u.auth_uid = (SELECT auth.uid())
      AND u.role = 'admin'::public.user_role
      AND u.status = 'active'::public.user_status
      AND ap.is_active = true
      AND ap.admin_level = 'owner'
      AND COALESCE(ap.permissions->>'all', 'false') = 'true'
  );
$function$;
REVOKE ALL ON FUNCTION public.fn_is_admin() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_is_admin() TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 2. fn_get_orders_participant_meta: add customer_phone + sub-admin read RBAC
-- ---------------------------------------------------------------------------

DROP FUNCTION IF EXISTS public.fn_get_orders_participant_meta(bigint[]);

CREATE FUNCTION public.fn_get_orders_participant_meta(p_order_ids bigint[])
RETURNS TABLE(
  order_id bigint,
  shop_name text,
  shop_address text,
  shop_phone text,
  shop_lat numeric,
  shop_lng numeric,
  merchant_avatar_url text,
  rider_name text,
  rider_phone text,
  rider_plate text,
  rider_model text,
  rider_avatar_url text,
  rider_rating_avg numeric,
  rider_rating_count integer,
  customer_name text,
  customer_avatar_url text,
  customer_phone text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    o.id AS order_id,
    COALESCE(NULLIF(btrim(m.shop_name), ''), o.pickup_address) AS shop_name,
    COALESCE(NULLIF(btrim(m.address_text), ''), o.pickup_address) AS shop_address,
    COALESCE(NULLIF(btrim(m.phone), ''), mu.phone) AS shop_phone,
    m.lat AS shop_lat,
    m.lng AS shop_lng,
    COALESCE(NULLIF(btrim(mu.avatar_url), ''), NULLIF(btrim(m.cover_url), '')) AS merchant_avatar_url,
    ru.full_name AS rider_name,
    ru.phone AS rider_phone,
    rp.vehicle_plate AS rider_plate,
    rp.vehicle_model AS rider_model,
    ru.avatar_url AS rider_avatar_url,
    COALESCE(rp.rating_avg, 0)::numeric AS rider_rating_avg,
    COALESCE(rp.rating_count, 0)::integer AS rider_rating_count,
    COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri') AS customer_name,
    cu.avatar_url AS customer_avatar_url,
    COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone) AS customer_phone
  FROM public.orders o
  LEFT JOIN public.merchant_profiles m ON m.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users ru ON ru.id = o.rider_id
  LEFT JOIN public.rider_profiles rp ON rp.user_id = o.rider_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  WHERE o.id = ANY(COALESCE(p_order_ids, ARRAY[]::bigint[]))
    AND (
      o.customer_id = public.fn_my_user_id()
      OR o.merchant_id = public.fn_my_user_id()
      OR o.rider_id = public.fn_my_user_id()
      OR public.fn_can_admin_read_orders()
    );
$function$;
REVOKE ALL ON FUNCTION public.fn_get_orders_participant_meta(bigint[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_orders_participant_meta(bigint[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 3. fn_get_laundry_orders_participant_meta: hydrate shop/customer/rider phones
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_get_laundry_orders_participant_meta(p_laundry_order_ids bigint[])
RETURNS TABLE(
  laundry_order_id bigint,
  shop_name text,
  shop_phone text,
  customer_name text,
  customer_phone text,
  leg1_rider_name text,
  leg1_rider_phone text,
  leg1_rider_plate text,
  leg2_rider_name text,
  leg2_rider_phone text,
  leg2_rider_plate text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
  SELECT
    lo.id AS laundry_order_id,
    NULLIF(btrim(mp.shop_name), '') AS shop_name,
    COALESCE(NULLIF(btrim(mp.phone), ''), mu.phone) AS shop_phone,
    COALESCE(NULLIF(btrim(lo.customer_name), ''), NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri') AS customer_name,
    COALESCE(NULLIF(btrim(lo.customer_phone), ''), cu.phone) AS customer_phone,
    r1u.full_name AS leg1_rider_name,
    r1u.phone AS leg1_rider_phone,
    r1p.vehicle_plate AS leg1_rider_plate,
    r2u.full_name AS leg2_rider_name,
    r2u.phone AS leg2_rider_phone,
    r2p.vehicle_plate AS leg2_rider_plate
  FROM public.laundry_orders lo
  LEFT JOIN public.merchant_profiles mp ON mp.user_id = lo.merchant_id
  LEFT JOIN public.users mu ON mu.id = lo.merchant_id
  LEFT JOIN public.users cu ON cu.id = lo.customer_id
  LEFT JOIN public.users r1u ON r1u.id = lo.leg1_rider_id
  LEFT JOIN public.rider_profiles r1p ON r1p.user_id = lo.leg1_rider_id
  LEFT JOIN public.users r2u ON r2u.id = lo.leg2_rider_id
  LEFT JOIN public.rider_profiles r2p ON r2p.user_id = lo.leg2_rider_id
  WHERE lo.id = ANY(COALESCE(p_laundry_order_ids, ARRAY[]::bigint[]))
    AND (
      lo.customer_id = public.fn_my_user_id()
      OR lo.merchant_id = public.fn_my_user_id()
      OR lo.leg1_rider_id = public.fn_my_user_id()
      OR lo.leg2_rider_id = public.fn_my_user_id()
      OR public.fn_can_admin_read_orders()
    );
$function$;
REVOKE ALL ON FUNCTION public.fn_get_laundry_orders_participant_meta(bigint[]) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_laundry_orders_participant_meta(bigint[]) TO authenticated, service_role;

-- ---------------------------------------------------------------------------
-- 4. Phone fallbacks in public directory RPCs, fn_complaint_list customer info,
--    and fn_order_detail surviving multi-shop bundle rider info
-- ---------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.fn_list_public_merchants(p_limit integer DEFAULT 50, p_only_open boolean DEFAULT false)
RETURNS TABLE(
  user_id bigint,
  shop_name character varying,
  shop_slug character varying,
  category character varying,
  description text,
  phone character varying,
  address_text text,
  lat numeric,
  lng numeric,
  zone_id bigint,
  cover_url text,
  storefront_image_url text,
  is_open boolean,
  is_verified boolean,
  prep_time_min integer,
  rating_avg numeric,
  rating_count integer,
  vat_enabled boolean,
  vat_rate numeric,
  vat_mode text,
  tax_id text,
  tax_registered_name text,
  tax_branch_code text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH evaluated AS (
    SELECT
      mp.user_id, mp.shop_name, mp.shop_slug, mp.category, mp.description,
      COALESCE(NULLIF(btrim(mp.phone), ''), u.phone)::character varying AS phone,
      mp.address_text, mp.lat, mp.lng, mp.zone_id,
      mp.cover_url, mp.storefront_image_url,
      public.fn_effective_merchant_is_open(mp.user_id, mp.is_open, mp.manual_override_state, mp.manual_override_window_key) AS eff_is_open,
      mp.is_verified,
      mp.prep_time_min, mp.rating_avg, mp.rating_count,
      mp.vat_enabled, mp.vat_rate, mp.vat_mode,
      mp.tax_id, mp.tax_registered_name, mp.tax_branch_code
    FROM public.merchant_profiles mp
    LEFT JOIN public.users u ON u.id = mp.user_id
    WHERE mp.is_verified = true
      AND COALESCE(mp.business_type, 'food') = 'food'
  )
  SELECT
    e.user_id, e.shop_name, e.shop_slug, e.category, e.description,
    e.phone, e.address_text, e.lat, e.lng, e.zone_id,
    e.cover_url, e.storefront_image_url, e.eff_is_open AS is_open, e.is_verified,
    e.prep_time_min, e.rating_avg, e.rating_count,
    e.vat_enabled, e.vat_rate, e.vat_mode,
    e.tax_id, e.tax_registered_name, e.tax_branch_code
  FROM evaluated e
  WHERE (NOT COALESCE(p_only_open, false) OR e.eff_is_open = true)
  ORDER BY e.eff_is_open DESC, e.rating_avg DESC NULLS LAST, e.user_id ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
$function$;
REVOKE ALL ON FUNCTION public.fn_list_public_merchants(integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_list_public_merchants(integer, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_get_public_merchant(p_merchant_id bigint)
RETURNS TABLE(
  user_id bigint,
  shop_name character varying,
  shop_slug character varying,
  category character varying,
  description text,
  phone character varying,
  address_text text,
  lat numeric,
  lng numeric,
  zone_id bigint,
  cover_url text,
  storefront_image_url text,
  is_open boolean,
  is_verified boolean,
  prep_time_min integer,
  rating_avg numeric,
  rating_count integer,
  vat_enabled boolean,
  vat_rate numeric,
  vat_mode text,
  tax_id text,
  tax_registered_name text,
  tax_branch_code text
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  SELECT
    mp.user_id, mp.shop_name, mp.shop_slug, mp.category, mp.description,
    COALESCE(NULLIF(btrim(mp.phone), ''), u.phone)::character varying AS phone,
    mp.address_text, mp.lat, mp.lng, mp.zone_id,
    mp.cover_url, mp.storefront_image_url,
    public.fn_effective_merchant_is_open(mp.user_id, mp.is_open, mp.manual_override_state, mp.manual_override_window_key) AS is_open,
    mp.is_verified,
    mp.prep_time_min, mp.rating_avg, mp.rating_count,
    mp.vat_enabled, mp.vat_rate, mp.vat_mode,
    mp.tax_id, mp.tax_registered_name, mp.tax_branch_code
  FROM public.merchant_profiles mp
  LEFT JOIN public.users u ON u.id = mp.user_id
  WHERE mp.user_id = p_merchant_id
    AND (mp.is_verified = true OR mp.user_id = public.fn_my_user_id() OR public.fn_my_role() = 'admin'::public.user_role)
  LIMIT 1;
$function$;
REVOKE ALL ON FUNCTION public.fn_get_public_merchant(bigint) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_get_public_merchant(bigint) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_list_public_laundry_providers(p_limit integer DEFAULT 50, p_only_open boolean DEFAULT false)
RETURNS TABLE(
  user_id bigint,
  shop_name character varying,
  category character varying,
  description text,
  phone character varying,
  address_text text,
  lat numeric,
  lng numeric,
  zone_id bigint,
  is_open boolean,
  is_verified boolean,
  rating_avg numeric,
  rating_count integer,
  laundry_provider_mode text,
  laundromat_spot_id bigint,
  spot_name text,
  spot_management_mode text,
  detergent_sachet_price numeric,
  softener_sachet_price numeric,
  laundry_supports_fold boolean,
  tiers jsonb
)
LANGUAGE sql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $function$
  WITH evaluated AS (
    SELECT
      mp.user_id,
      mp.shop_name,
      mp.category,
      mp.description,
      COALESCE(NULLIF(btrim(mp.phone), ''), u.phone)::character varying AS phone,
      mp.address_text,
      COALESCE(ls.lat, mp.lat) AS lat,
      COALESCE(ls.lng, mp.lng) AS lng,
      COALESCE(ls.zone_id, mp.zone_id) AS zone_id,
      public.fn_effective_merchant_is_open(mp.user_id, mp.is_open, mp.manual_override_state, mp.manual_override_window_key) AS eff_is_open,
      mp.is_verified,
      mp.rating_avg,
      mp.rating_count,
      COALESCE(mp.laundry_provider_mode, ls.management_mode, 'open_self_service') AS laundry_provider_mode,
      mp.laundromat_spot_id,
      ls.name AS spot_name,
      ls.management_mode AS spot_management_mode,
      COALESCE(mp.detergent_sachet_price, 5) AS detergent_sachet_price,
      COALESCE(mp.softener_sachet_price, 5) AS softener_sachet_price,
      COALESCE(mp.laundry_supports_fold, true) AS laundry_supports_fold,
      COALESCE(
        (
          SELECT jsonb_agg(
            jsonb_build_object(
              'id', t.id,
              'tier_code', t.tier_code,
              'label', t.label,
              'max_weight_kg', t.max_weight_kg,
              'wash_price', t.wash_price,
              'wash_duration_min', t.wash_duration_min,
              'dry_price', t.dry_price,
              'dry_duration_min', t.dry_duration_min,
              'sort_order', t.sort_order
            ) ORDER BY t.sort_order ASC, t.max_weight_kg ASC
          )
          FROM public.laundry_machine_tiers t
          WHERE t.merchant_id = mp.user_id AND t.is_active = true
        ),
        '[]'::jsonb
      ) AS tiers
    FROM public.merchant_profiles mp
    LEFT JOIN public.users u ON u.id = mp.user_id
    LEFT JOIN public.laundromat_spots ls ON ls.id = mp.laundromat_spot_id
    WHERE mp.is_verified = true
      AND mp.business_type = 'laundry'
  )
  SELECT
    e.user_id, e.shop_name, e.category, e.description, e.phone, e.address_text,
    e.lat, e.lng, e.zone_id, e.eff_is_open AS is_open, e.is_verified,
    e.rating_avg, e.rating_count, e.laundry_provider_mode, e.laundromat_spot_id,
    e.spot_name, e.spot_management_mode, e.detergent_sachet_price, e.softener_sachet_price,
    e.laundry_supports_fold, e.tiers
  FROM evaluated e
  WHERE (NOT COALESCE(p_only_open, false) OR e.eff_is_open = true)
  ORDER BY e.eff_is_open DESC, e.rating_avg DESC NULLS LAST, e.user_id ASC
  LIMIT GREATEST(1, LEAST(COALESCE(p_limit, 50), 200));
$function$;
REVOKE ALL ON FUNCTION public.fn_list_public_laundry_providers(integer, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_list_public_laundry_providers(integer, boolean) TO authenticated, service_role;

CREATE OR REPLACE FUNCTION public.fn_complaint_list(p_status text DEFAULT NULL::text, p_limit integer DEFAULT 100)
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_my_user_id();
  v_is_admin boolean := public.fn_has_admin_permission('complaints.manage');
  v_lim integer := GREATEST(1, LEAST(COALESCE(p_limit, 100), 200));
  v_result jsonb;
BEGIN
  IF (SELECT auth.uid()) IS NULL OR v_me IS NULL THEN
    RAISE EXCEPTION 'forbidden: login required' USING ERRCODE = '42501';
  END IF;

  SELECT COALESCE(jsonb_agg(jsonb_build_object(
    'id', c.id,
    'ticket_code', c.ticket_code,
    'order_id', c.order_id,
    'order_no', o.order_no,
    'reporter_id', c.reporter_id,
    'reporter_name', COALESCE(NULLIF(btrim(ru.full_name), ''), 'ผู้ใช้งาน Dumri'),
    'reporter_phone', COALESCE(ru.phone, ''),
    'reporter_role', ru.role::text,
    'against_id', c.against_id,
    'against_name', au.full_name,
    'against_phone', au.phone,
    'against_role', au.role::text,
    'customer_id', o.customer_id,
    'customer_name', COALESCE(NULLIF(btrim(cu.full_name), ''), 'ลูกค้า Dumri'),
    'customer_phone', COALESCE(NULLIF(btrim(o.contact_phone), ''), cu.phone),
    'merchant_id', o.merchant_id,
    'merchant_name', mp.shop_name,
    'merchant_phone', COALESCE(NULLIF(btrim(mp.phone), ''), mu.phone),
    'rider_id', o.rider_id,
    'rider_name', rdu.full_name,
    'rider_phone', rdu.phone,
    'zone_id', mp.zone_id,
    'address_text', COALESCE(o.drop_address, mp.address_text),
    'lat', COALESCE(o.drop_lat, mp.lat),
    'lng', COALESCE(o.drop_lng, mp.lng),
    'category', c.category::text,
    'subject', c.subject,
    'detail', c.detail,
    'images', COALESCE(to_jsonb(c.images), '[]'::jsonb),
    'status', c.status::text,
    'priority', c.priority,
    'assigned_to', c.assigned_to,
    'assigned_to_name', asu.full_name,
    'resolution', c.resolution,
    'refund_amount', COALESCE(c.refund_amount, 0),
    'resolved_at', c.resolved_at,
    'created_at', c.created_at,
    'updated_at', c.updated_at,
    'messages', COALESCE((
      SELECT jsonb_agg(jsonb_build_object(
        'id', cm.id::text,
        'complaint_id', cm.complaint_id,
        'sender_id', cm.sender_id,
        'sender_name', COALESCE(NULLIF(btrim(su.full_name), ''), 'เจ้าหน้าที่ Dumri'),
        'sender_role', COALESCE(su.role::text, 'admin'),
        'message', cm.message,
        'images', COALESCE(to_jsonb(cm.images), '[]'::jsonb),
        'is_internal', cm.is_internal,
        'created_at', cm.created_at
      ) ORDER BY cm.created_at ASC, cm.id ASC)
      FROM public.complaint_messages cm
      LEFT JOIN public.users su ON su.id = cm.sender_id
      WHERE cm.complaint_id = c.id
        AND (v_is_admin OR COALESCE(cm.is_internal, false) = false)
    ), '[]'::jsonb)
  ) ORDER BY
    CASE WHEN c.status = 'open'::public.complaint_status THEN 0 WHEN c.status = 'in_progress'::public.complaint_status THEN 1 ELSE 2 END,
    c.priority ASC,
    c.updated_at DESC
  ), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT * FROM public.complaints
    WHERE (v_is_admin OR reporter_id = v_me)
      AND (p_status IS NULL OR p_status = 'all' OR status::text = p_status)
    ORDER BY updated_at DESC, id DESC
    LIMIT v_lim
  ) c
  LEFT JOIN public.users ru ON ru.id = c.reporter_id
  LEFT JOIN public.users au ON au.id = c.against_id
  LEFT JOIN public.users asu ON asu.id = c.assigned_to
  LEFT JOIN public.orders o ON o.id = c.order_id
  LEFT JOIN public.users cu ON cu.id = o.customer_id
  LEFT JOIN public.merchant_profiles mp ON mp.user_id = o.merchant_id
  LEFT JOIN public.users mu ON mu.id = o.merchant_id
  LEFT JOIN public.users rdu ON rdu.id = o.rider_id;

  RETURN v_result;
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_complaint_list(text, integer) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_complaint_list(text, integer) TO authenticated, service_role;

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
            'item_name', COALESCE(NULLIF(btrim(si->>'name'), ''), NULLIF(btrim(si->>'item_name'), ''), 'สินค้าฝากซื้อ'),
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

-- ---------------------------------------------------------------------------
-- 5. Add covering indexes for all 34 unindexed foreign keys + drop 2 duplicates
-- ---------------------------------------------------------------------------

CREATE INDEX IF NOT EXISTS idx_community_agreement_messages_sender_id ON public.community_agreement_messages (sender_id);
CREATE INDEX IF NOT EXISTS idx_community_customer_strikes_customer_id ON public.community_customer_strikes (customer_id);
CREATE INDEX IF NOT EXISTS idx_community_customer_strikes_reporter_id ON public.community_customer_strikes (reported_by_provider_user_id);
CREATE INDEX IF NOT EXISTS idx_community_job_agreements_provider_id ON public.community_job_agreements (provider_id);
CREATE INDEX IF NOT EXISTS idx_community_job_agreements_provider_user_id ON public.community_job_agreements (provider_user_id);
CREATE INDEX IF NOT EXISTS idx_community_providers_approved_by ON public.community_providers (approved_by);
CREATE INDEX IF NOT EXISTS idx_community_user_sanctions_created_by ON public.community_user_sanctions (created_by);
CREATE INDEX IF NOT EXISTS idx_dumri_coin_ledger_created_by ON public.dumri_coin_policy_and_ledger (created_by);
CREATE INDEX IF NOT EXISTS idx_dumri_coin_ledger_order_id ON public.dumri_coin_policy_and_ledger (order_id);
CREATE INDEX IF NOT EXISTS idx_dumri_coin_ledger_user_id ON public.dumri_coin_policy_and_ledger (user_id);
CREATE INDEX IF NOT EXISTS idx_laundromat_spots_owner_merchant_id ON public.laundromat_spots (owner_merchant_id);
CREATE INDEX IF NOT EXISTS idx_laundry_orders_laundromat_spot_id ON public.laundry_orders (laundromat_spot_id);
CREATE INDEX IF NOT EXISTS idx_laundry_orders_ledger_order_id ON public.laundry_orders (ledger_order_id);
CREATE INDEX IF NOT EXISTS idx_laundry_refund_requests_customer_id ON public.laundry_refund_requests (customer_id);
CREATE INDEX IF NOT EXISTS idx_laundry_refund_requests_laundry_order_id ON public.laundry_refund_requests (laundry_order_id);
CREATE INDEX IF NOT EXISTS idx_laundry_refund_requests_resolved_by ON public.laundry_refund_requests (resolved_by);
CREATE INDEX IF NOT EXISTS idx_laundry_status_logs_actor_user_id ON public.laundry_status_logs (actor_user_id);
CREATE INDEX IF NOT EXISTS idx_merchant_pos_webhook_logs_order_id ON public.merchant_pos_webhook_logs (order_id);
CREATE INDEX IF NOT EXISTS idx_merchant_print_jobs_order_id ON public.merchant_print_jobs (order_id);
CREATE INDEX IF NOT EXISTS idx_merchant_promotion_views_viewer_user_id ON public.merchant_promotion_views (viewer_user_id);
CREATE INDEX IF NOT EXISTS idx_merchant_shop_views_viewer_user_id ON public.merchant_shop_views (viewer_user_id);
CREATE INDEX IF NOT EXISTS idx_merchant_staff_audit_logs_actor_staff_id ON public.merchant_staff_audit_logs (actor_staff_id);
CREATE INDEX IF NOT EXISTS idx_merchant_staff_audit_logs_branch_id ON public.merchant_staff_audit_logs (branch_id);
CREATE INDEX IF NOT EXISTS idx_partner_profile_change_requests_reviewed_by ON public.partner_profile_change_requests (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_platform_claim_payouts_complaint_id ON public.platform_claim_payouts (complaint_id);
CREATE INDEX IF NOT EXISTS idx_platform_claim_payouts_created_by ON public.platform_claim_payouts (created_by);
CREATE INDEX IF NOT EXISTS idx_platform_tariff_audit_logs_changed_by ON public.platform_tariff_audit_logs (changed_by_user_id);
CREATE INDEX IF NOT EXISTS idx_rider_bonus_events_order_id ON public.rider_bonus_events (order_id);
CREATE INDEX IF NOT EXISTS idx_rider_credit_topup_requests_reviewed_by ON public.rider_credit_topup_requests (reviewed_by);
CREATE INDEX IF NOT EXISTS idx_rider_wallet_accounts_credit_limit_updated_by ON public.rider_wallet_accounts (credit_limit_updated_by);
CREATE INDEX IF NOT EXISTS idx_sos_incidents_responder_user_id ON public.sos_incidents (responder_user_id);
CREATE INDEX IF NOT EXISTS idx_sos_location_tracks_user_id ON public.sos_location_tracks (user_id);
CREATE INDEX IF NOT EXISTS idx_system_feature_flag_audit_logs_changed_by ON public.system_feature_flag_audit_logs (changed_by);
CREATE INDEX IF NOT EXISTS idx_system_feature_flags_updated_by ON public.system_feature_flags (updated_by);

DROP INDEX IF EXISTS public.uq_community_strikes_agreement_id;
DROP INDEX IF EXISTS public.idx_users_auth_uid;

-- ---------------------------------------------------------------------------
-- 6. Apply retired Dumri HQ DB cleanup on live Supabase (Rule #52)
-- ---------------------------------------------------------------------------

DO $$
BEGIN
  IF EXISTS (
    SELECT 1
    FROM cron.job
    WHERE jobname = 'dumri-autonomous-enterprise-24x7'
  ) THEN
    PERFORM cron.unschedule('dumri-autonomous-enterprise-24x7');
  END IF;
EXCEPTION
  WHEN OTHERS THEN
    RAISE NOTICE 'cron.unschedule notice: %', SQLERRM;
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_run_daily_db_maintenance()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_cron_deleted int := 0;
  v_net_deleted int := 0;
  v_notif_deleted int := 0;
  v_login_attempts_deleted int := 0;
  v_print_jobs_deleted int := 0;
  v_webhook_logs_deleted int := 0;
  v_sos_tracks_deleted int := 0;
  v_laundry_logs_deleted int := 0;
  v_promo_views_deleted int := 0;
BEGIN
  BEGIN
    DELETE FROM cron.job_run_details WHERE start_time < now() - interval '3 days';
    GET DIAGNOSTICS v_cron_deleted = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    v_cron_deleted := -1;
  END;

  BEGIN
    DELETE FROM net._http_response WHERE created < now() - interval '3 days';
    GET DIAGNOSTICS v_net_deleted = ROW_COUNT;
  EXCEPTION WHEN OTHERS THEN
    v_net_deleted := -1;
  END;

  DELETE FROM public.notifications
  WHERE (COALESCE(is_read, false) = true AND COALESCE(read_at, created_at) < now() - interval '14 days')
     OR created_at < now() - interval '30 days';
  GET DIAGNOSTICS v_notif_deleted = ROW_COUNT;

  DELETE FROM public.auth_login_attempts
  WHERE COALESCE(last_attempt_at, first_failed_at) < now() - interval '14 days';
  GET DIAGNOSTICS v_login_attempts_deleted = ROW_COUNT;

  DELETE FROM public.merchant_print_jobs
  WHERE status IN ('printed', 'completed', 'failed', 'cancelled')
    AND created_at < now() - interval '14 days';
  GET DIAGNOSTICS v_print_jobs_deleted = ROW_COUNT;

  DELETE FROM public.merchant_pos_webhook_logs
  WHERE created_at < now() - interval '14 days';
  GET DIAGNOSTICS v_webhook_logs_deleted = ROW_COUNT;

  DELETE FROM public.sos_location_tracks t
  WHERE t.recorded_at < now() - interval '14 days'
    AND NOT EXISTS (
      SELECT 1
      FROM public.sos_incidents si
      WHERE si.id = t.incident_id
        AND (COALESCE(si.legal_hold, false) = true OR si.status NOT IN ('resolved', 'cancelled'))
    );
  GET DIAGNOSTICS v_sos_tracks_deleted = ROW_COUNT;

  DELETE FROM public.laundry_status_logs l
  WHERE l.created_at < now() - interval '30 days'
    AND EXISTS (
      SELECT 1
      FROM public.laundry_orders lo
      WHERE lo.id = l.laundry_order_id
        AND lo.status IN ('completed', 'cancelled')
        AND COALESCE(lo.completed_at, lo.updated_at, lo.created_at) < now() - interval '30 days'
    );
  GET DIAGNOSTICS v_laundry_logs_deleted = ROW_COUNT;

  DELETE FROM public.merchant_promotion_views
  WHERE view_date_bkk < ((now() AT TIME ZONE 'Asia/Bangkok')::date - 30);
  GET DIAGNOSTICS v_promo_views_deleted = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'ran_at', now(),
    'deleted', jsonb_build_object(
      'cron_job_run_details', v_cron_deleted,
      'net_http_response', v_net_deleted,
      'notifications', v_notif_deleted,
      'auth_login_attempts', v_login_attempts_deleted,
      'merchant_print_jobs', v_print_jobs_deleted,
      'merchant_pos_webhook_logs', v_webhook_logs_deleted,
      'sos_location_tracks', v_sos_tracks_deleted,
      'laundry_status_logs', v_laundry_logs_deleted,
      'merchant_promotion_views', v_promo_views_deleted
    )
  );
END;
$function$;
REVOKE ALL ON FUNCTION public.fn_run_daily_db_maintenance() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_run_daily_db_maintenance() TO service_role;

DROP TABLE IF EXISTS public.hq_antigravity_queue CASCADE;
DROP TABLE IF EXISTS public.hq_autopilot_logs CASCADE;
DROP TABLE IF EXISTS public.hq_ceo_directives CASCADE;
DROP TABLE IF EXISTS public.hq_ceo_escalations CASCADE;
DROP TABLE IF EXISTS public.hq_department_learnings CASCADE;
DROP TABLE IF EXISTS public.hq_project_knowledge CASCADE;
DROP TABLE IF EXISTS public.hq_tasks CASCADE;
DROP TABLE IF EXISTS public.hq_training_playbooks CASCADE;
