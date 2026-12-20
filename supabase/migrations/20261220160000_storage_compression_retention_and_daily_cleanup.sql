-- DUMRI Option 1: Storage Compression Limits, Review Photos Bucket, Rule 16A KYC Auto-Delete,
-- 30-Day Media Cleanup Queue, and Daily 03:00 BKK DB/Log Maintenance

-- 1. Tighten Storage bucket file_size_limit values (from 5-10 MB down to 512 KB - 2 MB)
UPDATE storage.buckets SET file_size_limit = 1048576 WHERE id = 'avatars';              -- 1 MB
UPDATE storage.buckets SET file_size_limit = 1572864 WHERE id = 'delivery-proofs';      -- 1.5 MB
UPDATE storage.buckets SET file_size_limit = 2097152 WHERE id = 'menu-items';           -- 2 MB
UPDATE storage.buckets SET file_size_limit = 2097152 WHERE id = 'payment-slips';        -- 2 MB
UPDATE storage.buckets SET file_size_limit = 2097152 WHERE id = 'kyc-documents';        -- 2 MB
UPDATE storage.buckets SET file_size_limit = 2097152 WHERE id = 'community-sos-media';  -- 2 MB

-- Create permanent ultra-compressed review-photos bucket (max 512 KB per photo)
INSERT INTO storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
VALUES (
  'review-photos',
  'review-photos',
  true,
  524288,
  ARRAY['image/jpeg', 'image/png', 'image/webp']
)
ON CONFLICT (id) DO UPDATE SET
  public = EXCLUDED.public,
  file_size_limit = EXCLUDED.file_size_limit,
  allowed_mime_types = EXCLUDED.allowed_mime_types;

-- Storage RLS policies for review-photos + owner DELETE policies to allow replacing old files cleanly
DROP POLICY IF EXISTS "Public read review photos" ON storage.objects;
CREATE POLICY "Public read review photos"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'review-photos');

DROP POLICY IF EXISTS "Users upload own review photos" ON storage.objects;
CREATE POLICY "Users upload own review photos"
  ON storage.objects FOR INSERT TO authenticated
  WITH CHECK (
    bucket_id = 'review-photos'
    AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
  );

DROP POLICY IF EXISTS "Users update own review photos" ON storage.objects;
CREATE POLICY "Users update own review photos"
  ON storage.objects FOR UPDATE TO authenticated
  USING (
    bucket_id = 'review-photos'
    AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
  )
  WITH CHECK (
    bucket_id = 'review-photos'
    AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
  );

DROP POLICY IF EXISTS "Users delete own review photos" ON storage.objects;
CREATE POLICY "Users delete own review photos"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'review-photos'
    AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
  );

DROP POLICY IF EXISTS "Users delete own avatars" ON storage.objects;
CREATE POLICY "Users delete own avatars"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'avatars'
    AND (
      (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      OR public.fn_is_admin()
    )
  );

DROP POLICY IF EXISTS "Merchants delete own menu-items" ON storage.objects;
CREATE POLICY "Merchants delete own menu-items"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'menu-items'
    AND (
      public.fn_my_role() = 'admin'::public.user_role
      OR (
        public.fn_my_role() = 'merchant'::public.user_role
        AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
      )
    )
  );

DROP POLICY IF EXISTS "Admins delete kyc-documents for Rule 16A" ON storage.objects;
CREATE POLICY "Admins delete kyc-documents for Rule 16A"
  ON storage.objects FOR DELETE TO authenticated
  USING (
    bucket_id = 'kyc-documents'
    AND (public.fn_is_admin() OR public.fn_has_admin_permission('users.verify'))
  );

-- 2. Ultra-compressed permanent review photo column + fn_submit_review_v2 (keeps 6-arg fn_submit_review intact for old builds)
ALTER TABLE public.reviews ADD COLUMN IF NOT EXISTS photo_url text;

CREATE OR REPLACE FUNCTION public.fn_submit_review_v2(
  p_order_id bigint,
  p_merchant_rating smallint DEFAULT NULL::smallint,
  p_merchant_comment text DEFAULT NULL::text,
  p_rider_rating smallint DEFAULT NULL::smallint,
  p_rider_comment text DEFAULT NULL::text,
  p_tags text[] DEFAULT '{}'::text[],
  p_photo_url text DEFAULT NULL::text
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_uid();
  v_o record;
  v_n int := 0;
  v_clean_photo text := NULLIF(btrim(COALESCE(p_photo_url, '')), '');
BEGIN
  IF v_me IS NULL THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_AUTHENTICATED');
  END IF;

  SELECT * INTO v_o FROM public.orders WHERE id = p_order_id;
  IF NOT FOUND THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_FOUND');
  END IF;
  IF v_o.customer_id <> v_me THEN
    RETURN jsonb_build_object('ok', false, 'error', 'NOT_YOUR_ORDER');
  END IF;
  IF v_o.status <> 'delivered' THEN
    RETURN jsonb_build_object('ok', false, 'error', 'ORDER_NOT_DELIVERED');
  END IF;

  IF p_merchant_rating IS NOT NULL AND v_o.merchant_id IS NOT NULL THEN
    INSERT INTO public.reviews (order_id, customer_id, target_type, target_id, rating, comment, tags, photo_url)
    VALUES (
      p_order_id,
      v_me,
      'merchant',
      v_o.merchant_id,
      p_merchant_rating,
      p_merchant_comment,
      COALESCE(p_tags, '{}'),
      v_clean_photo
    )
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating,
          comment = EXCLUDED.comment,
          tags = EXCLUDED.tags,
          photo_url = COALESCE(EXCLUDED.photo_url, public.reviews.photo_url);
    v_n := v_n + 1;
    PERFORM public.fn_notify(
      v_o.merchant_id,
      'order',
      'ได้รับรีวิวใหม่',
      'ลูกค้าให้ ' || p_merchant_rating || ' ดาว',
      jsonb_build_object('order_id', p_order_id)
    );
  END IF;

  IF p_rider_rating IS NOT NULL AND v_o.rider_id IS NOT NULL THEN
    INSERT INTO public.reviews (order_id, customer_id, target_type, target_id, rating, comment, tags)
    VALUES (
      p_order_id,
      v_me,
      'rider',
      v_o.rider_id,
      p_rider_rating,
      p_rider_comment,
      COALESCE(p_tags, '{}')
    )
    ON CONFLICT (order_id, target_type) DO UPDATE
      SET rating = EXCLUDED.rating,
          comment = EXCLUDED.comment,
          tags = EXCLUDED.tags;
    v_n := v_n + 1;
    PERFORM public.fn_notify(
      v_o.rider_id,
      'order',
      'ได้รับรีวิวใหม่',
      'ลูกค้าให้ ' || p_rider_rating || ' ดาว',
      jsonb_build_object('order_id', p_order_id)
    );
  END IF;

  RETURN jsonb_build_object('ok', true, 'saved', v_n);
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_submit_review_v2(bigint, smallint, text, smallint, text, text[], text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_submit_review_v2(bigint, smallint, text, smallint, text, text[], text) TO authenticated;

-- 3. Storage Cleanup Queue & Path Extractor Helper
CREATE TABLE IF NOT EXISTS public.storage_cleanup_queue (
  id bigserial PRIMARY KEY,
  bucket_id text NOT NULL,
  object_path text NOT NULL,
  reason text NOT NULL DEFAULT 'rule_16a',
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_storage_cleanup_queue_bucket_created
  ON public.storage_cleanup_queue (bucket_id, created_at);

ALTER TABLE public.storage_cleanup_queue ENABLE ROW LEVEL SECURITY;
REVOKE ALL ON public.storage_cleanup_queue FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.fn_extract_storage_object_path(p_bucket text, p_raw text)
RETURNS text
LANGUAGE plpgsql
IMMUTABLE
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_val text := btrim(COALESCE(p_raw, ''));
  v_pub text := '/storage/v1/object/public/' || p_bucket || '/';
  v_sign text := '/storage/v1/object/sign/' || p_bucket || '/';
  v_idx int;
  v_out text := '';
BEGIN
  IF v_val = '' OR p_bucket IS NULL OR btrim(p_bucket) = '' THEN
    RETURN NULL;
  END IF;
  IF v_val LIKE 'data:%' OR v_val LIKE 'blob:%' OR v_val LIKE 'file:%' OR v_val LIKE 'DMR-KYC-%' THEN
    RETURN NULL;
  END IF;

  v_idx := strpos(v_val, v_pub);
  IF v_idx > 0 THEN
    v_out := substr(v_val, v_idx + length(v_pub));
  ELSE
    v_idx := strpos(v_val, v_sign);
    IF v_idx > 0 THEN
      v_out := substr(v_val, v_idx + length(v_sign));
    ELSIF v_val ~* '^https?://' THEN
      RETURN NULL;
    ELSE
      v_out := v_val;
    END IF;
  END IF;

  v_out := split_part(v_out, '?', 1);
  v_out := ltrim(v_out, '/');
  v_out := replace(v_out, '%20', ' ');
  IF v_out = '' OR strpos(v_out, '..') > 0 THEN
    RETURN NULL;
  END IF;
  RETURN v_out;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_extract_storage_object_path(text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_extract_storage_object_path(text, text) TO authenticated, service_role;

-- Internal helper to enqueue a user's KYC photo paths and clear DB columns
CREATE OR REPLACE FUNCTION public.fn_internal_enqueue_and_clear_user_kyc(p_user_id bigint, p_reason text DEFAULT 'rule_16a_verify')
RETURNS text[]
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_raw text[];
  v_paths text[] := ARRAY[]::text[];
  v_item text;
  v_extracted text;
  v_mp record;
  v_rp record;
BEGIN
  SELECT id_card_photo_url, passbook_photo_url
    INTO v_mp
    FROM public.merchant_profiles
   WHERE user_id = p_user_id;

  IF FOUND THEN
    v_raw := ARRAY[v_mp.id_card_photo_url, v_mp.passbook_photo_url];
    FOREACH v_item IN ARRAY v_raw LOOP
      v_extracted := public.fn_extract_storage_object_path('kyc-documents', v_item);
      IF v_extracted IS NOT NULL AND NOT (v_extracted = ANY(v_paths)) THEN
        v_paths := array_append(v_paths, v_extracted);
      END IF;
    END LOOP;

    UPDATE public.merchant_profiles
       SET id_card_photo_url = NULL,
           passbook_photo_url = NULL
     WHERE user_id = p_user_id
       AND (id_card_photo_url IS NOT NULL OR passbook_photo_url IS NOT NULL);
  END IF;

  SELECT id_card_photo_url, driver_license_photo_url, passbook_photo_url,
         vehicle_photo_url, motorcycle_photo_url, motorcycle_license_photo_url,
         car_photo_url, car_license_photo_url
    INTO v_rp
    FROM public.rider_profiles
   WHERE user_id = p_user_id;

  IF FOUND THEN
    v_raw := ARRAY[
      v_rp.id_card_photo_url,
      v_rp.driver_license_photo_url,
      v_rp.passbook_photo_url,
      v_rp.vehicle_photo_url,
      v_rp.motorcycle_photo_url,
      v_rp.motorcycle_license_photo_url,
      v_rp.car_photo_url,
      v_rp.car_license_photo_url
    ];
    FOREACH v_item IN ARRAY v_raw LOOP
      v_extracted := public.fn_extract_storage_object_path('kyc-documents', v_item);
      IF v_extracted IS NOT NULL AND NOT (v_extracted = ANY(v_paths)) THEN
        v_paths := array_append(v_paths, v_extracted);
      END IF;
    END LOOP;

    UPDATE public.rider_profiles
       SET id_card_photo_url = NULL,
           driver_license_photo_url = NULL,
           passbook_photo_url = NULL,
           vehicle_photo_url = NULL,
           motorcycle_photo_url = NULL,
           motorcycle_license_photo_url = NULL,
           car_photo_url = NULL,
           car_license_photo_url = NULL
     WHERE user_id = p_user_id
       AND (
         id_card_photo_url IS NOT NULL OR driver_license_photo_url IS NOT NULL
         OR passbook_photo_url IS NOT NULL OR vehicle_photo_url IS NOT NULL
         OR motorcycle_photo_url IS NOT NULL OR motorcycle_license_photo_url IS NOT NULL
         OR car_photo_url IS NOT NULL OR car_license_photo_url IS NOT NULL
       );
  END IF;

  FOREACH v_item IN ARRAY v_paths LOOP
    INSERT INTO public.storage_cleanup_queue (bucket_id, object_path, reason)
    VALUES ('kyc-documents', v_item, COALESCE(NULLIF(btrim(p_reason), ''), 'rule_16a_verify'));
  END LOOP;

  RETURN v_paths;
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_internal_enqueue_and_clear_user_kyc(bigint, text) FROM PUBLIC, anon, authenticated;

-- Admin RPC: Purge & return a user's KYC photo paths (both live profile columns and queued entries from fn_admin_verify_user)
CREATE OR REPLACE FUNCTION public.fn_admin_purge_user_kyc_photos(p_user_id bigint, p_reason text DEFAULT 'rule_16a_verify')
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_paths text[] := ARRAY[]::text[];
  v_queued text[] := ARRAY[]::text[];
  v_merged text[] := ARRAY[]::text[];
  v_p text;
BEGIN
  PERFORM public.fn_assert_admin_permission('users.verify');
  IF p_user_id IS NULL THEN
    RAISE EXCEPTION 'กรุณาระบุ user_id' USING ERRCODE = '22023';
  END IF;

  v_paths := public.fn_internal_enqueue_and_clear_user_kyc(p_user_id, p_reason);

  WITH drained AS (
    DELETE FROM public.storage_cleanup_queue
     WHERE bucket_id = 'kyc-documents'
       AND object_path LIKE (p_user_id::text || '/%')
    RETURNING object_path
  )
  SELECT COALESCE(array_agg(DISTINCT object_path), ARRAY[]::text[])
    INTO v_queued
    FROM drained;

  FOREACH v_p IN ARRAY (COALESCE(v_paths, ARRAY[]::text[]) || COALESCE(v_queued, ARRAY[]::text[])) LOOP
    IF v_p IS NOT NULL AND btrim(v_p) <> '' AND NOT (v_p = ANY(v_merged)) THEN
      v_merged := array_append(v_merged, v_p);
    END IF;
  END LOOP;

  IF COALESCE(array_length(v_merged, 1), 0) > 0 THEN
    PERFORM public.fn_log('RULE_16A_KYC_PURGE', 'kyc-documents', p_user_id, COALESCE(NULLIF(btrim(p_reason), ''), 'rule_16a_verify'));
  END IF;

  RETURN jsonb_build_object(
    'ok', true,
    'deleted_paths', to_jsonb(v_merged),
    'count', COALESCE(array_length(v_merged, 1), 0)
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_purge_user_kyc_photos(bigint, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_purge_user_kyc_photos(bigint, text) TO authenticated;

-- Rule 16A inside fn_admin_verify_user: automatically clear & queue KYC photos on BOTH approve and reject
CREATE OR REPLACE FUNCTION public.fn_admin_verify_user(p_user_id bigint, p_approve boolean)
RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_me bigint := public.fn_assert_admin_permission('users.verify');
  v_role public.user_role;
BEGIN
  IF p_user_id IS NULL OR p_approve IS NULL THEN
    RAISE EXCEPTION 'ข้อมูลอนุมัติไม่ครบ' USING ERRCODE = '22023';
  END IF;

  SELECT role INTO v_role FROM public.users WHERE id = p_user_id FOR UPDATE;
  IF NOT FOUND THEN
    RAISE EXCEPTION 'ไม่พบผู้ใช้รายนี้';
  END IF;

  IF v_role IS NULL OR v_role NOT IN ('merchant'::public.user_role, 'rider'::public.user_role) THEN
    RAISE EXCEPTION 'อนุมัติได้เฉพาะร้านอาหารหรือไรเดอร์';
  END IF;

  IF p_approve THEN
    IF v_role = 'merchant'::public.user_role THEN
      IF NOT EXISTS (SELECT 1 FROM public.merchant_profiles WHERE user_id = p_user_id) THEN
        RAISE EXCEPTION 'ร้านต้องกรอกข้อมูลร้านก่อนอนุมัติ';
      END IF;
    ELSIF v_role = 'rider'::public.user_role THEN
      IF NOT EXISTS (SELECT 1 FROM public.rider_profiles WHERE user_id = p_user_id) THEN
        RAISE EXCEPTION 'ผู้ส่งอาหารต้องกรอกข้อมูลก่อนอนุมัติ';
      END IF;
    END IF;

    UPDATE public.users
       SET status = 'active'::public.user_status,
           updated_at = now()
     WHERE id = p_user_id;

    IF v_role = 'merchant'::public.user_role THEN
      UPDATE public.merchant_profiles SET is_verified = true WHERE user_id = p_user_id;
    ELSE
      UPDATE public.rider_profiles SET is_verified = true WHERE user_id = p_user_id;
    END IF;

    PERFORM public.fn_internal_enqueue_and_clear_user_kyc(p_user_id, 'rule_16a_approve');

    INSERT INTO public.notifications(user_id, title, body)
    VALUES (p_user_id, 'บัญชีได้รับการอนุมัติแล้ว', 'ยินดีต้อนรับสู่ Dumri เริ่มใช้งานได้ทันที (ระบบได้ลบรูปเอกสารส่วนตัวออกเพื่อความปลอดภัยแล้ว)');
  ELSE
    UPDATE public.users
       SET status = 'suspended'::public.user_status,
           updated_at = now()
     WHERE id = p_user_id;

    PERFORM public.fn_internal_enqueue_and_clear_user_kyc(p_user_id, 'rule_16a_reject');

    INSERT INTO public.notifications(user_id, title, body)
    VALUES (p_user_id, 'บัญชีไม่ผ่านการตรวจสอบ', 'กรุณาติดต่อผู้ดูแลระบบเพื่อขอข้อมูลเพิ่มเติม (ระบบได้ลบรูปเอกสารส่วนตัวออกแล้ว)');
  END IF;

  PERFORM public.fn_log(
    CASE WHEN p_approve THEN 'APPROVE' ELSE 'REJECT' END,
    v_role::text,
    p_user_id,
    'ตรวจสอบสมาชิกใหม่และลบเอกสาร KYC ตาม Rule 16A'
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_verify_user(bigint, boolean) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_verify_user(bigint, boolean) TO authenticated;

-- Rule 16A inside fn_admin_review_community_provider: clear BOTH id_card_photo_path and selfie_photo_path on approve/reject/ban_deposit
CREATE OR REPLACE FUNCTION public.fn_admin_review_community_provider(p_provider_id bigint, p_decision text, p_reason text DEFAULT ''::text)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'public', 'extensions'
AS $function$
DECLARE
  v_admin_uid bigint := public.fn_assert_admin_permission('users.verify');
  v_cp record;
  v_old_id_photo text;
  v_old_selfie text;
  v_ext_id text;
  v_ext_selfie text;
BEGIN
  SELECT * INTO v_cp FROM public.community_providers WHERE id = p_provider_id FOR UPDATE;
  IF NOT FOUND THEN RAISE EXCEPTION 'ไม่พบโปรไฟล์ผู้ให้บริการ'; END IF;
  v_old_id_photo := v_cp.id_card_photo_path;
  v_old_selfie := v_cp.selfie_photo_path;

  v_ext_id := public.fn_extract_storage_object_path('kyc-documents', v_old_id_photo);
  v_ext_selfie := public.fn_extract_storage_object_path('kyc-documents', v_old_selfie);

  IF p_decision = 'approve' THEN
    UPDATE public.community_providers
    SET verification_status = 'approved',
        id_card_photo_path = NULL,
        selfie_photo_path = NULL,
        approved_by = v_admin_uid,
        approved_at = now(),
        rejection_reason = NULL
    WHERE id = v_cp.id;

    INSERT INTO public.notifications (user_id, title, body)
    VALUES (v_cp.user_id, 'อนุมัติโปรไฟล์บริการชุมชน/อาสาแล้ว', 'คุณสามารถเปิดสวิตช์ออนไลน์รับงานได้ทันที และระบบได้ลบรูปบัตรประชาชน/เซลฟี่ออกเพื่อความปลอดภัยแล้ว');
  ELSIF p_decision = 'reject' THEN
    UPDATE public.community_providers
    SET verification_status = 'rejected',
        id_card_photo_path = NULL,
        selfie_photo_path = NULL,
        rejection_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'เอกสารยังไม่ชัดเจน กรุณาส่งใหม่')
    WHERE id = v_cp.id;

    INSERT INTO public.notifications (user_id, title, body)
    VALUES (v_cp.user_id, 'โปรไฟล์ไม่ผ่านการตรวจสอบ', COALESCE(NULLIF(btrim(p_reason), ''), 'กรุณาแก้ไขเอกสารและส่งตรวจสอบใหม่ (ระบบได้ลบรูปเอกสารเดิมออกแล้ว)'));
  ELSIF p_decision = 'ban_deposit' THEN
    UPDATE public.community_providers
    SET verification_status = 'banned_deposit_violation',
        is_online = FALSE,
        id_card_photo_path = NULL,
        selfie_photo_path = NULL,
        rejection_reason = COALESCE(NULLIF(btrim(p_reason), ''), 'ละเมิดกฎเหล็กห้ามเก็บเงินมัดจำล่วงหน้า (ข้อ 24)')
    WHERE id = v_cp.id;

    INSERT INTO public.community_user_sanctions (
      user_id, phone, sanction_type, reason, strike_count, banned_until, is_active, created_by
    ) VALUES (
      v_cp.user_id, v_cp.phone, 'deposit_permanent_ban',
      COALESCE(NULLIF(btrim(p_reason), ''), 'เรียกเก็บมัดจำล่วงหน้า (ฝ่าฝืนกฎข้อ 24)'),
      1, NULL, TRUE, v_admin_uid
    );
  ELSE
    RAISE EXCEPTION 'คำสั่งตรวจสอบไม่ถูกต้อง';
  END IF;

  IF v_ext_id IS NOT NULL THEN
    INSERT INTO public.storage_cleanup_queue (bucket_id, object_path, reason)
    VALUES ('kyc-documents', v_ext_id, 'community_' || p_decision);
  END IF;
  IF v_ext_selfie IS NOT NULL AND v_ext_selfie IS DISTINCT FROM v_ext_id THEN
    INSERT INTO public.storage_cleanup_queue (bucket_id, object_path, reason)
    VALUES ('kyc-documents', v_ext_selfie, 'community_' || p_decision);
  END IF;

  RETURN jsonb_build_object(
    'ok', TRUE,
    'deleted_id_card_photo_path', v_old_id_photo,
    'deleted_selfie_photo_path', v_old_selfie
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_admin_review_community_provider(bigint, text, text) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.fn_admin_review_community_provider(bigint, text, text) TO authenticated;

-- 4. Daily SQL Log & Ephemeral DB Maintenance (Preserves 90-day Computer Crime Act logs & 5-year financials)
CREATE OR REPLACE FUNCTION public.fn_run_daily_db_maintenance()
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  v_cron_deleted int := 0;
  v_net_deleted int := 0;
  v_hq_logs_deleted int := 0;
  v_notif_deleted int := 0;
  v_login_attempts_deleted int := 0;
  v_print_jobs_deleted int := 0;
  v_webhook_logs_deleted int := 0;
  v_sos_tracks_deleted int := 0;
  v_laundry_logs_deleted int := 0;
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

  DELETE FROM public.hq_autopilot_logs
   WHERE created_at < now() - interval '7 days';
  GET DIAGNOSTICS v_hq_logs_deleted = ROW_COUNT;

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
       SELECT 1 FROM public.sos_incidents si
        WHERE si.id = t.incident_id
          AND (COALESCE(si.legal_hold, false) = true OR si.status NOT IN ('resolved', 'cancelled'))
     );
  GET DIAGNOSTICS v_sos_tracks_deleted = ROW_COUNT;

  DELETE FROM public.laundry_status_logs l
   WHERE l.created_at < now() - interval '30 days'
     AND EXISTS (
       SELECT 1 FROM public.laundry_orders lo
        WHERE lo.id = l.laundry_order_id
          AND lo.status IN ('completed', 'cancelled')
          AND COALESCE(lo.completed_at, lo.updated_at, lo.created_at) < now() - interval '30 days'
     );
  GET DIAGNOSTICS v_laundry_logs_deleted = ROW_COUNT;

  RETURN jsonb_build_object(
    'ok', true,
    'ran_at', now(),
    'deleted', jsonb_build_object(
      'cron_job_run_details', v_cron_deleted,
      'net_http_response', v_net_deleted,
      'hq_autopilot_logs', v_hq_logs_deleted,
      'notifications', v_notif_deleted,
      'auth_login_attempts', v_login_attempts_deleted,
      'merchant_print_jobs', v_print_jobs_deleted,
      'merchant_pos_webhook_logs', v_webhook_logs_deleted,
      'sos_location_tracks', v_sos_tracks_deleted,
      'laundry_status_logs', v_laundry_logs_deleted
    )
  );
END;
$function$;

REVOKE ALL ON FUNCTION public.fn_run_daily_db_maintenance() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_run_daily_db_maintenance() TO service_role;

-- Service-role helpers for Storage sweeping (expired delivery-proofs & orphan avatars)
CREATE OR REPLACE FUNCTION public.fn_list_orphan_or_expired_storage_objects(p_bucket text, p_older_than_days int DEFAULT 30)
RETURNS TABLE(object_name text, created_at timestamptz)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'storage'
AS $function$
  SELECT o.name, o.created_at
    FROM storage.objects o
   WHERE o.bucket_id = p_bucket
     AND o.created_at < now() - make_interval(days => GREATEST(COALESCE(p_older_than_days, 30), 1))
   ORDER BY o.created_at ASC
   LIMIT 500;
$function$;

REVOKE ALL ON FUNCTION public.fn_list_orphan_or_expired_storage_objects(text, int) FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_list_orphan_or_expired_storage_objects(text, int) TO service_role;

CREATE OR REPLACE FUNCTION public.fn_list_orphan_avatars()
RETURNS TABLE(object_name text)
LANGUAGE sql
STABLE
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'storage'
AS $function$
  SELECT o.name
    FROM storage.objects o
   WHERE o.bucket_id = 'avatars'
     AND o.created_at < now() - interval '1 hour'
     AND NOT EXISTS (
       SELECT 1 FROM public.users u
        WHERE u.avatar_url IS NOT NULL
          AND u.role <> 'customer'::public.user_role
          AND public.fn_extract_storage_object_path('avatars', u.avatar_url) = o.name
     )
   ORDER BY o.created_at ASC
   LIMIT 200;
$function$;

REVOKE ALL ON FUNCTION public.fn_list_orphan_avatars() FROM PUBLIC, anon, authenticated;
GRANT EXECUTE ON FUNCTION public.fn_list_orphan_avatars() TO service_role;

-- 5. Cron Schedule: Reduce dispatcher log churn by 80% (* * * * * -> */5 * * * *) and add daily 03:00 BKK cleanup
DO $$
DECLARE
  v_dispatcher_id bigint;
  v_cleanup_id bigint;
BEGIN
  SELECT jobid INTO v_dispatcher_id
    FROM cron.job
   WHERE jobname = 'dumri-scheduled-order-dispatcher'
   LIMIT 1;
  IF v_dispatcher_id IS NOT NULL THEN
    PERFORM cron.alter_job(job_id := v_dispatcher_id, schedule := '*/5 * * * *');
  END IF;

  SELECT jobid INTO v_cleanup_id
    FROM cron.job
   WHERE jobname = 'dumri-daily-cleanup-0300-bkk'
   LIMIT 1;
  IF v_cleanup_id IS NOT NULL THEN
    PERFORM cron.unschedule(v_cleanup_id);
  END IF;

  PERFORM cron.schedule(
    'dumri-daily-cleanup-0300-bkk',
    '0 20 * * *',
    $cron$
      SELECT net.http_post(
        url := 'https://yenzejmpdxbocgqpvogu.supabase.co/functions/v1/dumri-daily-cleanup',
        headers := jsonb_build_object(
          'Content-Type', 'application/json',
          'x-dumri-cron-key', COALESCE((SELECT decrypted_secret FROM vault.decrypted_secrets WHERE name = 'dumri_cron_key' LIMIT 1), '')
        ),
        body := jsonb_build_object('action', 'run_daily_cleanup', 'trigger', 'pg_cron_0300_bkk'),
        timeout_milliseconds := 60000
      );
    $cron$
  );
END $$;
