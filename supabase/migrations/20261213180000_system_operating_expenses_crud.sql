-- DUMRI System Operating Expenses: Real Editable CRUD Ledger (No Fake Seeds)
-- Replaces hardcoded JS expenses with real Super Admin / Finance Admin managed rows + full audit trail.

CREATE TABLE IF NOT EXISTS public.system_operating_expenses (
  id BIGSERIAL PRIMARY KEY,
  title TEXT NOT NULL CHECK (length(btrim(title)) BETWEEN 2 AND 200),
  category TEXT NOT NULL CHECK (
    category IN (
      'cloud_server',
      'maps_billing',
      'app_store_fee',
      'sms_otp',
      'payment_gateway',
      'domain_hosting',
      'ai_api',
      'marketing_ops',
      'legal_tax',
      'other_ops'
    )
  ),
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0 AND amount <= 100000000),
  billing_cycle TEXT NOT NULL DEFAULT 'one_time' CHECK (
    billing_cycle IN ('one_time', 'monthly', 'yearly', 'usage_based')
  ),
  status TEXT NOT NULL DEFAULT 'paid' CHECK (
    status IN ('paid', 'pending', 'planned')
  ),
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  vendor TEXT CHECK (vendor IS NULL OR length(vendor) <= 200),
  reference_no TEXT CHECK (reference_no IS NULL OR length(reference_no) <= 120),
  detail TEXT CHECK (detail IS NULL OR length(detail) <= 2000),
  created_by UUID DEFAULT auth.uid(),
  updated_by UUID DEFAULT auth.uid(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_system_operating_expenses_date
  ON public.system_operating_expenses (expense_date DESC, created_at DESC);

CREATE INDEX IF NOT EXISTS idx_system_operating_expenses_cat_status
  ON public.system_operating_expenses (category, status);

CREATE TABLE IF NOT EXISTS public.system_operating_expense_audit_logs (
  id BIGSERIAL PRIMARY KEY,
  expense_id BIGINT,
  action TEXT NOT NULL CHECK (action IN ('create', 'update', 'delete')),
  actor_auth_uid UUID DEFAULT auth.uid(),
  before_snapshot JSONB,
  after_snapshot JSONB,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_system_operating_expense_audit_created
  ON public.system_operating_expense_audit_logs (created_at DESC);

CREATE OR REPLACE FUNCTION public.fn_touch_system_operating_expenses()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  NEW.updated_at := now();
  NEW.updated_by := COALESCE(auth.uid(), NEW.updated_by);
  RETURN NEW;
END;
$$;

DROP TRIGGER IF EXISTS trg_touch_system_operating_expenses ON public.system_operating_expenses;
CREATE TRIGGER trg_touch_system_operating_expenses
  BEFORE UPDATE ON public.system_operating_expenses
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_touch_system_operating_expenses();

CREATE OR REPLACE FUNCTION public.fn_log_system_operating_expense_audit()
RETURNS TRIGGER
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = public, pg_temp
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    INSERT INTO public.system_operating_expense_audit_logs (
      expense_id,
      action,
      actor_auth_uid,
      before_snapshot,
      after_snapshot
    )
    VALUES (NEW.id, 'create', auth.uid(), NULL, to_jsonb(NEW));
    RETURN NEW;
  ELSIF TG_OP = 'UPDATE' THEN
    INSERT INTO public.system_operating_expense_audit_logs (
      expense_id,
      action,
      actor_auth_uid,
      before_snapshot,
      after_snapshot
    )
    VALUES (NEW.id, 'update', auth.uid(), to_jsonb(OLD), to_jsonb(NEW));
    RETURN NEW;
  ELSIF TG_OP = 'DELETE' THEN
    INSERT INTO public.system_operating_expense_audit_logs (
      expense_id,
      action,
      actor_auth_uid,
      before_snapshot,
      after_snapshot
    )
    VALUES (OLD.id, 'delete', auth.uid(), to_jsonb(OLD), NULL);
    RETURN OLD;
  END IF;
  RETURN NULL;
END;
$$;

DROP TRIGGER IF EXISTS trg_log_system_operating_expense_audit ON public.system_operating_expenses;
CREATE TRIGGER trg_log_system_operating_expense_audit
  AFTER INSERT OR UPDATE OR DELETE ON public.system_operating_expenses
  FOR EACH ROW
  EXECUTE FUNCTION public.fn_log_system_operating_expense_audit();

ALTER TABLE public.system_operating_expenses ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.system_operating_expense_audit_logs ENABLE ROW LEVEL SECURITY;

REVOKE ALL ON public.system_operating_expenses, public.system_operating_expense_audit_logs FROM PUBLIC, anon;
REVOKE ALL ON SEQUENCE public.system_operating_expenses_id_seq, public.system_operating_expense_audit_logs_id_seq FROM PUBLIC, anon;

GRANT SELECT, INSERT, UPDATE, DELETE ON public.system_operating_expenses TO authenticated;
GRANT USAGE, SELECT ON SEQUENCE public.system_operating_expenses_id_seq TO authenticated;
GRANT SELECT ON public.system_operating_expense_audit_logs TO authenticated;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_operating_expenses'
      AND policyname = 'Admin select system_operating_expenses'
  ) THEN
    CREATE POLICY "Admin select system_operating_expenses"
      ON public.system_operating_expenses
      FOR SELECT TO authenticated
      USING (public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_operating_expenses'
      AND policyname = 'Admin insert system_operating_expenses'
  ) THEN
    CREATE POLICY "Admin insert system_operating_expenses"
      ON public.system_operating_expenses
      FOR INSERT TO authenticated
      WITH CHECK (public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_operating_expenses'
      AND policyname = 'Admin update system_operating_expenses'
  ) THEN
    CREATE POLICY "Admin update system_operating_expenses"
      ON public.system_operating_expenses
      FOR UPDATE TO authenticated
      USING (public.fn_is_admin())
      WITH CHECK (public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_operating_expenses'
      AND policyname = 'Admin delete system_operating_expenses'
  ) THEN
    CREATE POLICY "Admin delete system_operating_expenses"
      ON public.system_operating_expenses
      FOR DELETE TO authenticated
      USING (public.fn_is_admin());
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public' AND tablename = 'system_operating_expense_audit_logs'
      AND policyname = 'Admin select system_operating_expense_audit_logs'
  ) THEN
    CREATE POLICY "Admin select system_operating_expense_audit_logs"
      ON public.system_operating_expense_audit_logs
      FOR SELECT TO authenticated
      USING (public.fn_is_admin());
  END IF;
END $$;
