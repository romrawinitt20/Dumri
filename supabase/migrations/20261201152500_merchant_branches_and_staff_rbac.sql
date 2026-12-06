-- Additive Migration: Merchant Multi-Branch + Store-Scoped Staff RBAC + Audit Log
-- Strictly isolated to Merchant Store operations (ZERO access to DUMRI platform admin tables).
-- 100% additive, idempotent, ZERO DROP/DELETE statements.

-- 1. Merchant Branches (supports 1 primary branch + unlimited additional branches under one owner)
CREATE TABLE IF NOT EXISTS public.merchant_branches (
  id bigserial PRIMARY KEY,
  owner_merchant_id bigint NOT NULL REFERENCES public.merchant_profiles(user_id) ON DELETE CASCADE,
  branch_name text NOT NULL,
  branch_code text,
  address_text text,
  phone text,
  is_primary boolean NOT NULL DEFAULT false,
  is_open boolean NOT NULL DEFAULT true,
  prep_time_min integer NOT NULL DEFAULT 15 CHECK (prep_time_min >= 1 AND prep_time_min <= 180),
  auto_accept_orders boolean NOT NULL DEFAULT false,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'pending_approval', 'closed')),
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_merchant_branches_owner
  ON public.merchant_branches (owner_merchant_id, is_primary DESC, id ASC);

ALTER TABLE public.merchant_branches ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'merchant_branches'
      AND policyname = 'merchant_owner_manage_branches'
  ) THEN
    CREATE POLICY "merchant_owner_manage_branches"
      ON public.merchant_branches
      FOR ALL
      TO authenticated
      USING (owner_merchant_id = public.fn_my_user_id() OR public.fn_is_admin())
      WITH CHECK (owner_merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
  END IF;
END $$;

-- 2. Merchant Staff RBAC Table (Strictly scoped to Store Operations only)
CREATE TABLE IF NOT EXISTS public.merchant_staff (
  id bigserial PRIMARY KEY,
  owner_merchant_id bigint NOT NULL REFERENCES public.merchant_profiles(user_id) ON DELETE CASCADE,
  staff_name text NOT NULL,
  staff_phone text NOT NULL,
  staff_email text,
  pin_hash text NOT NULL,
  role_preset text NOT NULL CHECK (role_preset IN ('manager', 'supervisor', 'staff')),
  branch_scope text NOT NULL DEFAULT 'all' CHECK (branch_scope IN ('all', 'selected')),
  allowed_branch_ids bigint[] NOT NULL DEFAULT '{}'::bigint[],
  permissions jsonb NOT NULL DEFAULT '{}'::jsonb,
  status text NOT NULL DEFAULT 'active' CHECK (status IN ('invited', 'active', 'suspended')),
  created_by_name text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_merchant_staff_owner_phone
  ON public.merchant_staff (owner_merchant_id, staff_phone);

CREATE INDEX IF NOT EXISTS idx_merchant_staff_owner_status
  ON public.merchant_staff (owner_merchant_id, status);

ALTER TABLE public.merchant_staff ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'merchant_staff'
      AND policyname = 'merchant_owner_manage_staff'
  ) THEN
    CREATE POLICY "merchant_owner_manage_staff"
      ON public.merchant_staff
      FOR ALL
      TO authenticated
      USING (owner_merchant_id = public.fn_my_user_id() OR public.fn_is_admin())
      WITH CHECK (owner_merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
  END IF;
END $$;

-- 3. Store-Scoped Staff Action Audit Log
CREATE TABLE IF NOT EXISTS public.merchant_staff_audit_logs (
  id bigserial PRIMARY KEY,
  owner_merchant_id bigint NOT NULL REFERENCES public.merchant_profiles(user_id) ON DELETE CASCADE,
  actor_type text NOT NULL CHECK (actor_type IN ('owner', 'staff')),
  actor_staff_id bigint REFERENCES public.merchant_staff(id) ON DELETE SET NULL,
  actor_name text NOT NULL,
  branch_id bigint REFERENCES public.merchant_branches(id) ON DELETE SET NULL,
  action text NOT NULL,
  details jsonb NOT NULL DEFAULT '{}'::jsonb,
  created_at timestamptz NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_merchant_staff_audit_owner_time
  ON public.merchant_staff_audit_logs (owner_merchant_id, created_at DESC);

ALTER TABLE public.merchant_staff_audit_logs ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'merchant_staff_audit_logs'
      AND policyname = 'merchant_owner_read_insert_audit'
  ) THEN
    CREATE POLICY "merchant_owner_read_insert_audit"
      ON public.merchant_staff_audit_logs
      FOR ALL
      TO authenticated
      USING (owner_merchant_id = public.fn_my_user_id() OR public.fn_is_admin())
      WITH CHECK (owner_merchant_id = public.fn_my_user_id() OR public.fn_is_admin());
  END IF;
END $$;

-- 4. Server-Authoritative Permission Verification RPC
-- Permanently denies owner-only financial/destructive actions for ANY staff member.
CREATE OR REPLACE FUNCTION public.fn_verify_merchant_staff_permission(
  p_owner_merchant_id bigint,
  p_staff_id bigint,
  p_permission_key text,
  p_branch_id bigint DEFAULT NULL
)
RETURNS jsonb
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_staff record;
  v_allowed boolean := false;
BEGIN
  -- Owner-only hard lock: NEVER grantable to staff under any role or JSON override
  IF p_permission_key IN ('access_wallet_withdraw', 'edit_bank_account', 'delete_store', 'manage_owner') THEN
    IF p_staff_id IS NULL THEN
      RETURN jsonb_build_object('allowed', true, 'reason', 'owner');
    END IF;
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'owner_only_locked',
      'message', 'สิทธิ์นี้สงวนไว้สำหรับเจ้าของร้านเท่านั้น พนักงานไม่สามารถดำเนินการได้'
    );
  END IF;

  -- If no staff_id is supplied, caller is acting as owner
  IF p_staff_id IS NULL THEN
    RETURN jsonb_build_object('allowed', true, 'reason', 'owner');
  END IF;

  SELECT * INTO v_staff
  FROM public.merchant_staff
  WHERE id = p_staff_id
    AND owner_merchant_id = p_owner_merchant_id;

  IF NOT FOUND THEN
    RETURN jsonb_build_object('allowed', false, 'reason', 'staff_not_found');
  END IF;

  IF v_staff.status <> 'active' THEN
    RETURN jsonb_build_object(
      'allowed', false,
      'reason', 'staff_inactive',
      'message', 'บัญชีพนักงานถูกระงับการใช้งานชั่วคราว'
    );
  END IF;

  IF p_branch_id IS NOT NULL AND v_staff.branch_scope = 'selected' THEN
    IF NOT (p_branch_id = ANY(COALESCE(v_staff.allowed_branch_ids, '{}'::bigint[]))) THEN
      RETURN jsonb_build_object(
        'allowed', false,
        'reason', 'branch_not_allowed',
        'message', 'พนักงานไม่ได้รับสิทธิ์เข้าถึงสาขานี้'
      );
    END IF;
  END IF;

  v_allowed := COALESCE((v_staff.permissions->>p_permission_key)::boolean, false);
  RETURN jsonb_build_object(
    'allowed', v_allowed,
    'role_preset', v_staff.role_preset,
    'reason', CASE WHEN v_allowed THEN 'granted' ELSE 'permission_denied' END
  );
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_verify_merchant_staff_permission(bigint, bigint, text, bigint)
  TO authenticated, service_role;
