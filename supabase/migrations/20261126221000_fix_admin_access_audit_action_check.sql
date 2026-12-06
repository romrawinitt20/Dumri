-- ============================================================================
-- Hotfix: Expand public.admin_access_audit CHECK constraint for Phase 1 audit actions
-- Root Cause: Existing constraint `admin_access_audit_action_check` only permitted
--   ('ADMIN_GRANTED', 'ADMIN_PERMISSIONS_UPDATED', 'ADMIN_REVOKED'), causing
--   `fn_owner_update_bank_config`, `fn_owner_update_super_admin_credentials`,
--   and `owner_delete_staff_admin` to fail with constraint violation 23514.
-- ============================================================================

ALTER TABLE public.admin_access_audit
  DROP CONSTRAINT IF EXISTS admin_access_audit_action_check;

ALTER TABLE public.admin_access_audit
  ADD CONSTRAINT admin_access_audit_action_check
  CHECK (
    action = ANY (
      ARRAY[
        'ADMIN_GRANTED'::text,
        'ADMIN_PERMISSIONS_UPDATED'::text,
        'ADMIN_REVOKED'::text,
        'ADMIN_CREATED'::text,
        'ADMIN_UPDATED'::text,
        'ADMIN_ACTIVATED'::text,
        'ADMIN_SUSPENDED'::text,
        'ADMIN_DELETED'::text,
        'SUPER_ADMIN_CREDENTIALS_UPDATED'::text,
        'OWNER_BANK_UPDATED'::text,
        'PAYOUT_BANK_UPDATED'::text
      ]
    )
  );
