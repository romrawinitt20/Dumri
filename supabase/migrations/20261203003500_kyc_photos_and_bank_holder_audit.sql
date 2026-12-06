-- ============================================================================
-- Migration: KYC Photo Storage & Separate Bank Account Holder Audit (Merchant + Rider)
-- Date: 2026-12-03
-- Non-destructive: ADD COLUMN IF NOT EXISTS + CREATE OR REPLACE FUNCTION + idempotent policies
-- ============================================================================

-- 1. Add missing KYC photo & separate bank_account_name columns on merchant_profiles
ALTER TABLE public.merchant_profiles
  ADD COLUMN IF NOT EXISTS bank_account_name text,
  ADD COLUMN IF NOT EXISTS national_id varchar(32),
  ADD COLUMN IF NOT EXISTS id_card_photo_url text,
  ADD COLUMN IF NOT EXISTS passbook_photo_url text;

-- 2. Add missing KYC photo, bank_account_name & dual-vehicle columns on rider_profiles
ALTER TABLE public.rider_profiles
  ADD COLUMN IF NOT EXISTS bank_account_name text,
  ADD COLUMN IF NOT EXISTS passbook_photo_url text,
  ADD COLUMN IF NOT EXISTS active_vehicle_type varchar(20),
  ADD COLUMN IF NOT EXISTS motorcycle_plate varchar(60),
  ADD COLUMN IF NOT EXISTS motorcycle_model text,
  ADD COLUMN IF NOT EXISTS motorcycle_photo_url text,
  ADD COLUMN IF NOT EXISTS motorcycle_license_no varchar(60),
  ADD COLUMN IF NOT EXISTS motorcycle_license_photo_url text,
  ADD COLUMN IF NOT EXISTS car_plate varchar(60),
  ADD COLUMN IF NOT EXISTS car_model text,
  ADD COLUMN IF NOT EXISTS car_photo_url text,
  ADD COLUMN IF NOT EXISTS car_license_no varchar(60),
  ADD COLUMN IF NOT EXISTS car_license_photo_url text;

-- 3. Allow WebP uploads in private kyc-documents bucket (Android/Chrome standard)
UPDATE storage.buckets
SET allowed_mime_types = ARRAY['image/jpeg', 'image/png', 'image/webp', 'application/pdf']
WHERE id = 'kyc-documents';

-- 4. Allow newly registered (pending) merchants to upload their own storefront verification photo
--    into menu-items/<own_user_id>/storefront_* without relaxing fn_my_role() active-status enforcement!
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'Pending merchants upload own storefront'
  ) THEN
    CREATE POLICY "Pending merchants upload own storefront"
    ON storage.objects
    FOR INSERT
    TO authenticated
    WITH CHECK (
      bucket_id = 'menu-items'
      AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      AND name LIKE ((public.fn_my_user_id())::text || '/storefront_%')
      AND EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.auth_uid = auth.uid()
          AND u.role = 'merchant'::public.user_role
      )
    );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects'
      AND policyname = 'Pending merchants update own storefront'
  ) THEN
    CREATE POLICY "Pending merchants update own storefront"
    ON storage.objects
    FOR UPDATE
    TO authenticated
    USING (
      bucket_id = 'menu-items'
      AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      AND name LIKE ((public.fn_my_user_id())::text || '/storefront_%')
      AND EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.auth_uid = auth.uid()
          AND u.role = 'merchant'::public.user_role
      )
    )
    WITH CHECK (
      bucket_id = 'menu-items'
      AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      AND name LIKE ((public.fn_my_user_id())::text || '/storefront_%')
      AND EXISTS (
        SELECT 1 FROM public.users u
        WHERE u.auth_uid = auth.uid()
          AND u.role = 'merchant'::public.user_role
      )
    );
  END IF;
END $$;

-- 5. Authenticated-only Admin RPC returning FULL pending merchant & rider details (photos, GPS, separate bank holder)
CREATE OR REPLACE FUNCTION public.fn_admin_pending_details()
RETURNS jsonb
LANGUAGE plpgsql
STABLE SECURITY DEFINER
SET search_path TO 'public', 'pg_catalog'
AS $function$
DECLARE
  v_result jsonb;
BEGIN
  PERFORM public.fn_assert_admin_permission('users.verify');

  SELECT COALESCE(jsonb_agg(row_obj ORDER BY created_at ASC), '[]'::jsonb)
  INTO v_result
  FROM (
    SELECT
      u.created_at,
      jsonb_build_object(
        'user_id', u.id,
        'full_name', u.full_name,
        'phone', u.phone,
        'email', COALESCE(u.email, ''),
        'role', u.role::text,
        'status', u.status::text,
        'created_at', u.created_at,
        'title', COALESCE(m.shop_name, u.full_name),
        'info', CASE
          WHEN u.role = 'merchant'::public.user_role THEN
            'หมวด: ' || COALESCE(m.category, '-') || ' · ' || COALESCE(m.address_text, '-')
          ELSE
            'บัตร ' || COALESCE(r.national_id, r.id_card, '-') || ' · ' ||
            COALESCE(r.vehicle_model, r.vehicle_type, '-') || ' (' || COALESCE(r.vehicle_plate, '-') || ')' ||
            ' · โซน ' || COALESCE(r.zone, '-')
        END,
        'bank_name', COALESCE(m.bank_name, r.bank_name, ''),
        'bank_account', COALESCE(m.bank_account, r.bank_account, ''),
        'bank_account_name', COALESCE(m.bank_account_name, r.bank_account_name, ''),
        'bank', trim(both ' ' from (COALESCE(m.bank_name, r.bank_name, '-') || ' (' || COALESCE(m.bank_account, r.bank_account, '-') || ')')),
        'national_id', COALESCE(m.national_id, r.national_id, r.id_card, ''),
        'id_card', COALESCE(m.national_id, r.national_id, r.id_card, ''),
        'storefront_image_url', COALESCE(m.storefront_image_url, m.cover_url),
        'id_card_photo_url', COALESCE(m.id_card_photo_url, r.id_card_photo_url),
        'passbook_photo_url', COALESCE(m.passbook_photo_url, r.passbook_photo_url),
        'driver_license_photo_url', r.driver_license_photo_url,
        'vehicle_photo_url', r.vehicle_photo_url,
        'gps_lat', m.lat,
        'gps_lng', m.lng,
        'detected_address', m.address_text,
        'zone', r.zone,
        'zone_id', COALESCE(m.zone_id, r.zone_id),
        'license_no', r.license_no,
        'vehicle_type', r.vehicle_type,
        'vehicle_plate', r.vehicle_plate,
        'vehicle_model', r.vehicle_model,
        'motorcycle_plate', r.motorcycle_plate,
        'motorcycle_model', r.motorcycle_model,
        'motorcycle_photo_url', r.motorcycle_photo_url,
        'motorcycle_license_no', r.motorcycle_license_no,
        'motorcycle_license_photo_url', r.motorcycle_license_photo_url,
        'car_plate', r.car_plate,
        'car_model', r.car_model,
        'car_photo_url', r.car_photo_url,
        'car_license_no', r.car_license_no,
        'car_license_photo_url', r.car_license_photo_url,
        'merchant_profile', CASE WHEN u.role = 'merchant'::public.user_role AND m.user_id IS NOT NULL THEN jsonb_build_object(
          'user_id', m.user_id,
          'shop_name', m.shop_name,
          'shop_slug', m.shop_slug,
          'category', m.category,
          'description', m.description,
          'phone', m.phone,
          'address_text', m.address_text,
          'lat', m.lat,
          'lng', m.lng,
          'zone_id', m.zone_id,
          'prep_time_min', m.prep_time_min,
          'bank_name', m.bank_name,
          'bank_account', m.bank_account,
          'bank_account_name', m.bank_account_name,
          'national_id', m.national_id,
          'storefront_image_url', COALESCE(m.storefront_image_url, m.cover_url),
          'id_card_photo_url', m.id_card_photo_url,
          'passbook_photo_url', m.passbook_photo_url,
          'vat_enabled', m.vat_enabled,
          'vat_rate', m.vat_rate,
          'vat_mode', m.vat_mode,
          'tax_id', m.tax_id,
          'tax_registered_name', m.tax_registered_name,
          'tax_branch_code', m.tax_branch_code
        ) ELSE NULL END,
        'rider_profile', CASE WHEN u.role = 'rider'::public.user_role AND r.user_id IS NOT NULL THEN jsonb_build_object(
          'user_id', r.user_id,
          'national_id', COALESCE(r.national_id, r.id_card),
          'license_no', r.license_no,
          'vehicle_type', r.vehicle_type,
          'active_vehicle_type', r.active_vehicle_type,
          'vehicle_plate', r.vehicle_plate,
          'vehicle_model', r.vehicle_model,
          'zone', r.zone,
          'zone_id', r.zone_id,
          'bank_name', r.bank_name,
          'bank_account', r.bank_account,
          'bank_account_name', r.bank_account_name,
          'id_card_photo_url', r.id_card_photo_url,
          'driver_license_photo_url', r.driver_license_photo_url,
          'vehicle_photo_url', r.vehicle_photo_url,
          'passbook_photo_url', r.passbook_photo_url,
          'motorcycle_plate', r.motorcycle_plate,
          'motorcycle_model', r.motorcycle_model,
          'motorcycle_photo_url', r.motorcycle_photo_url,
          'motorcycle_license_no', r.motorcycle_license_no,
          'motorcycle_license_photo_url', r.motorcycle_license_photo_url,
          'car_plate', r.car_plate,
          'car_model', r.car_model,
          'car_photo_url', r.car_photo_url,
          'car_license_no', r.car_license_no,
          'car_license_photo_url', r.car_license_photo_url
        ) ELSE NULL END
      ) AS row_obj
    FROM public.users u
    LEFT JOIN public.merchant_profiles m ON m.user_id = u.id
    LEFT JOIN public.rider_profiles r ON r.user_id = u.id
    WHERE u.status = 'pending'::public.user_status
      AND u.role IN ('merchant'::public.user_role, 'rider'::public.user_role)
  ) sub;

  RETURN v_result;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_pending_details() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_pending_details() TO authenticated, service_role;
