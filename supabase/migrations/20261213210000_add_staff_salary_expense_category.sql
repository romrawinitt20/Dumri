-- Round 123: Add staff_salary category to system_operating_expenses for employee/admin payroll auto-calculation
ALTER TABLE public.system_operating_expenses
  DROP CONSTRAINT IF EXISTS system_operating_expenses_category_check;

ALTER TABLE public.system_operating_expenses
  ADD CONSTRAINT system_operating_expenses_category_check
  CHECK (
    category = ANY (
      ARRAY[
        'staff_salary'::text,
        'cloud_server'::text,
        'maps_billing'::text,
        'app_store_fee'::text,
        'sms_otp'::text,
        'payment_gateway'::text,
        'domain_hosting'::text,
        'ai_api'::text,
        'marketing_ops'::text,
        'legal_tax'::text,
        'other_ops'::text
      ]
    )
  );
