-- ============================================================================
-- Migration: 20261201161500_fix_storage_and_merchant_profile_rls.sql
-- Purpose:
--   1. Align storage.objects RLS across all 5 buckets (avatars, kyc-documents,
--      delivery-proofs, payment-slips, menu-items) so verified active Admins
--      (fn_my_role() = 'admin') and rightful resource owners can INSERT & UPDATE
--      (required for Supabase Storage upsert: true) without weakening tenant
--      isolation.
--   2. Add missing INSERT/Admin UPDATE policies on merchant_profiles,
--      menu_items, and rider_profiles so saving uploaded logos, covers,
--      storefront_image_url, and menus persists reliably to live Supabase.
-- Strictly additive migration (non-destructive, idempotent).
-- ============================================================================

-- 1) storage.objects: avatars (Admin INSERT + UPDATE)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Admins upload any avatars'
  ) THEN
    CREATE POLICY "Admins upload any avatars"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'avatars'
        AND public.fn_my_role() = 'admin'::public.user_role
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Admins update any avatars'
  ) THEN
    CREATE POLICY "Admins update any avatars"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'avatars'
        AND public.fn_my_role() = 'admin'::public.user_role
      )
      WITH CHECK (
        bucket_id = 'avatars'
        AND public.fn_my_role() = 'admin'::public.user_role
      );
  END IF;
END $$;

-- 2) storage.objects: kyc-documents (Admin INSERT + Owner/Admin UPDATE for upsert)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Admins upload any kyc documents'
  ) THEN
    CREATE POLICY "Admins upload any kyc documents"
      ON storage.objects
      FOR INSERT
      TO authenticated
      WITH CHECK (
        bucket_id = 'kyc-documents'
        AND public.fn_my_role() = 'admin'::public.user_role
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users and admins update kyc documents'
  ) THEN
    CREATE POLICY "Users and admins update kyc documents"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'kyc-documents'
        AND (
          ((storage.foldername(name))[1] = (public.fn_my_user_id())::text)
          OR (public.fn_my_role() = 'admin'::public.user_role)
        )
      )
      WITH CHECK (
        bucket_id = 'kyc-documents'
        AND (
          ((storage.foldername(name))[1] = (public.fn_my_user_id())::text)
          OR (public.fn_my_role() = 'admin'::public.user_role)
        )
      );
  END IF;
END $$;

-- 3) storage.objects: delivery-proofs (Rider/Admin UPDATE for upsert)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Users and admins update delivery proofs'
  ) THEN
    CREATE POLICY "Users and admins update delivery proofs"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'delivery-proofs'
        AND (
          (public.fn_my_role() = 'admin'::public.user_role)
          OR (
            public.fn_my_role() = 'rider'::public.user_role
            AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
          )
        )
      )
      WITH CHECK (
        bucket_id = 'delivery-proofs'
        AND (
          (public.fn_my_role() = 'admin'::public.user_role)
          OR (
            public.fn_my_role() = 'rider'::public.user_role
            AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
          )
        )
      );
  END IF;
END $$;

-- 4) storage.objects: payment-slips (Customer/Admin UPDATE for upsert)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'storage' AND tablename = 'objects' AND policyname = 'Customers and admins update payment slips'
  ) THEN
    CREATE POLICY "Customers and admins update payment slips"
      ON storage.objects
      FOR UPDATE
      TO authenticated
      USING (
        bucket_id = 'payment-slips'
        AND (
          (public.fn_my_role() = 'admin'::public.user_role)
          OR (
            array_length(storage.foldername(name), 1) = 2
            AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
          )
        )
      )
      WITH CHECK (
        bucket_id = 'payment-slips'
        AND (
          (public.fn_my_role() = 'admin'::public.user_role)
          OR (
            array_length(storage.foldername(name), 1) = 2
            AND (storage.foldername(name))[1] = (public.fn_my_user_id())::text
          )
        )
      );
  END IF;
END $$;

-- 5) public.merchant_profiles: Owner/Admin INSERT + Admin UPDATE
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'merchant_profiles' AND policyname = 'ร้านและแอดมินสร้างโปรไฟล์ร้านค้าได้'
  ) THEN
    CREATE POLICY "ร้านและแอดมินสร้างโปรไฟล์ร้านค้าได้"
      ON public.merchant_profiles
      FOR INSERT
      TO authenticated
      WITH CHECK (
        (user_id = public.fn_my_user_id())
        OR (public.fn_my_role() = 'admin'::public.user_role)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'merchant_profiles' AND policyname = 'แอดมินแก้ไขโปรไฟล์ร้านค้าได้'
  ) THEN
    CREATE POLICY "แอดมินแก้ไขโปรไฟล์ร้านค้าได้"
      ON public.merchant_profiles
      FOR UPDATE
      TO authenticated
      USING (public.fn_my_role() = 'admin'::public.user_role)
      WITH CHECK (public.fn_my_role() = 'admin'::public.user_role);
  END IF;
END $$;

-- 6) public.menu_items: Admin full management policy (matches menu-items bucket Admin access)
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'menu_items' AND policyname = 'แอดมินจัดการเมนูร้านค้าได้'
  ) THEN
    CREATE POLICY "แอดมินจัดการเมนูร้านค้าได้"
      ON public.menu_items
      FOR ALL
      TO authenticated
      USING (public.fn_my_role() = 'admin'::public.user_role)
      WITH CHECK (public.fn_my_role() = 'admin'::public.user_role);
  END IF;
END $$;

-- 7) public.rider_profiles: Owner/Admin INSERT + Admin UPDATE
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'rider_profiles' AND policyname = 'rider_self_or_admin_insert'
  ) THEN
    CREATE POLICY "rider_self_or_admin_insert"
      ON public.rider_profiles
      FOR INSERT
      TO authenticated
      WITH CHECK (
        (user_id = public.fn_my_user_id())
        OR (public.fn_my_role() = 'admin'::public.user_role)
      );
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'rider_profiles' AND policyname = 'admin_update_rider_profiles'
  ) THEN
    CREATE POLICY "admin_update_rider_profiles"
      ON public.rider_profiles
      FOR UPDATE
      TO authenticated
      USING (public.fn_my_role() = 'admin'::public.user_role)
      WITH CHECK (public.fn_my_role() = 'admin'::public.user_role);
  END IF;
END $$;
