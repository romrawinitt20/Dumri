-- Cross-service anti-replay ledger for standalone QR verifications (Ride / Express)
CREATE TABLE IF NOT EXISTS public.verified_standalone_slips (
  id BIGSERIAL PRIMARY KEY,
  order_ref VARCHAR(80) NOT NULL,
  service_type VARCHAR(32) NOT NULL DEFAULT 'ride',
  amount NUMERIC(12, 2) NOT NULL CHECK (amount >= 0),
  slip_hash TEXT,
  bank_trans_ref TEXT,
  verified_provider TEXT NOT NULL DEFAULT 'slipok',
  customer_user_id BIGINT REFERENCES public.users(id) ON DELETE SET NULL,
  verified_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_verified_standalone_slips_hash
  ON public.verified_standalone_slips (slip_hash)
  WHERE slip_hash IS NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS uq_verified_standalone_slips_trans_ref
  ON public.verified_standalone_slips (bank_trans_ref)
  WHERE bank_trans_ref IS NOT NULL;

ALTER TABLE public.verified_standalone_slips ENABLE ROW LEVEL SECURITY;

DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1 FROM pg_policies
    WHERE schemaname = 'public'
      AND tablename = 'verified_standalone_slips'
      AND policyname = 'verified_standalone_slips_admin_select'
  ) THEN
    CREATE POLICY verified_standalone_slips_admin_select
      ON public.verified_standalone_slips
      FOR SELECT
      TO authenticated
      USING (public.fn_is_admin());
  END IF;
END $$;
