-- ============================================================================
-- DUMRI (ดำริ) Merchant Thermal Bill, Auto-Print & Enterprise POS Integration
-- Migration: 20261126100000_merchant_bill_printer_pos.sql
--
-- Layer 1: Direct Printer & Auto-Print Engine
--   - public.merchant_printer_configs (58mm/80mm, BT/LAN/Sunmi/OS/RawBT,
--     Auto-Print default on_accept, Kitchen/Bag/Merchant copies, primary lock)
--   - public.merchant_print_jobs (idempotent print queue preventing duplicate
--     printing across multiple merchant devices)
-- Layer 2: Enterprise Cloud POS Open API + HMAC-SHA256 Webhook Gateway
--   - public.merchant_pos_integrations (Thai POS presets, SHA-256 api_key_hash,
--     HMAC webhook_secret, 2-way order/menu sync toggles)
--   - public.merchant_pos_webhook_logs (real outbound/inbound delivery audit log)
-- ============================================================================

BEGIN;

-- ----------------------------------------------------------------------------
-- 1. merchant_printer_configs
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.merchant_printer_configs (
  merchant_id BIGINT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  connection_type TEXT NOT NULL DEFAULT 'os_print'
    CHECK (connection_type IN ('bluetooth', 'lan_tcp', 'sunmi_builtin', 'os_print', 'rawbt_android')),
  printer_name TEXT NOT NULL DEFAULT 'เครื่องปริ้นมาตรฐาน',
  bluetooth_address TEXT,
  lan_ip TEXT,
  lan_port INTEGER NOT NULL DEFAULT 9100 CHECK (lan_port BETWEEN 1 AND 65535),
  bridge_url TEXT,
  paper_width_mm SMALLINT NOT NULL DEFAULT 80 CHECK (paper_width_mm IN (58, 80)),
  thai_render_mode TEXT NOT NULL DEFAULT 'bitmap' CHECK (thai_render_mode IN ('bitmap', 'tis620')),
  auto_print_enabled BOOLEAN NOT NULL DEFAULT false,
  auto_print_trigger TEXT NOT NULL DEFAULT 'on_accept'
    CHECK (auto_print_trigger IN ('on_accept', 'on_incoming')),
  print_kitchen_copy BOOLEAN NOT NULL DEFAULT true,
  print_bag_copy BOOLEAN NOT NULL DEFAULT true,
  print_merchant_copy BOOLEAN NOT NULL DEFAULT false,
  kitchen_copies SMALLINT NOT NULL DEFAULT 1 CHECK (kitchen_copies BETWEEN 0 AND 5),
  bag_copies SMALLINT NOT NULL DEFAULT 1 CHECK (bag_copies BETWEEN 0 AND 5),
  merchant_copies SMALLINT NOT NULL DEFAULT 0 CHECK (merchant_copies BETWEEN 0 AND 5),
  open_cash_drawer BOOLEAN NOT NULL DEFAULT false,
  primary_device_only BOOLEAN NOT NULL DEFAULT true,
  primary_device_id TEXT,
  primary_device_label TEXT,
  header_note TEXT,
  footer_note TEXT DEFAULT 'ขอบคุณที่ใช้บริการ DUMRI',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

ALTER TABLE public.merchant_printer_configs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "merchant_printer_configs_owner_select" ON public.merchant_printer_configs;
CREATE POLICY "merchant_printer_configs_owner_select"
  ON public.merchant_printer_configs FOR SELECT
  USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

DROP POLICY IF EXISTS "merchant_printer_configs_owner_insert" ON public.merchant_printer_configs;
CREATE POLICY "merchant_printer_configs_owner_insert"
  ON public.merchant_printer_configs FOR INSERT
  WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

DROP POLICY IF EXISTS "merchant_printer_configs_owner_update" ON public.merchant_printer_configs;
CREATE POLICY "merchant_printer_configs_owner_update"
  ON public.merchant_printer_configs FOR UPDATE
  USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin())
  WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

-- ----------------------------------------------------------------------------
-- 2. merchant_pos_integrations (Enterprise POS Open API + Webhook)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.merchant_pos_integrations (
  merchant_id BIGINT PRIMARY KEY REFERENCES public.users(id) ON DELETE CASCADE,
  provider TEXT NOT NULL DEFAULT 'none'
    CHECK (provider IN ('none', 'sunmi', 'wongnai', 'foodstory', 'loyverse', 'ocha', 'storehub', 'silom_pos', 'custom_webhook')),
  is_enabled BOOLEAN NOT NULL DEFAULT false,
  webhook_url TEXT,
  api_key_prefix TEXT,
  api_key_hash TEXT,
  webhook_secret TEXT,
  auto_push_on_incoming BOOLEAN NOT NULL DEFAULT true,
  auto_accept_from_pos BOOLEAN NOT NULL DEFAULT false,
  allow_two_way_status BOOLEAN NOT NULL DEFAULT true,
  allow_menu_86_sync BOOLEAN NOT NULL DEFAULT true,
  last_ping_status TEXT,
  last_ping_at TIMESTAMPTZ,
  last_ping_latency_ms INTEGER,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS uq_merchant_pos_integrations_api_key_hash
  ON public.merchant_pos_integrations (api_key_hash)
  WHERE api_key_hash IS NOT NULL;

ALTER TABLE public.merchant_pos_integrations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "merchant_pos_integrations_owner_select" ON public.merchant_pos_integrations;
CREATE POLICY "merchant_pos_integrations_owner_select"
  ON public.merchant_pos_integrations FOR SELECT
  USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

DROP POLICY IF EXISTS "merchant_pos_integrations_owner_insert" ON public.merchant_pos_integrations;
CREATE POLICY "merchant_pos_integrations_owner_insert"
  ON public.merchant_pos_integrations FOR INSERT
  WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

DROP POLICY IF EXISTS "merchant_pos_integrations_owner_update" ON public.merchant_pos_integrations;
CREATE POLICY "merchant_pos_integrations_owner_update"
  ON public.merchant_pos_integrations FOR UPDATE
  USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin())
  WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

-- ----------------------------------------------------------------------------
-- 3. merchant_print_jobs (Idempotent Anti-Duplicate Print Queue)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.merchant_print_jobs (
  id BIGSERIAL PRIMARY KEY,
  merchant_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  order_id BIGINT REFERENCES public.orders(id) ON DELETE SET NULL,
  order_no TEXT NOT NULL,
  ticket_type TEXT NOT NULL CHECK (ticket_type IN ('bag', 'kitchen', 'merchant', 'test')),
  paper_width_mm SMALLINT NOT NULL DEFAULT 80 CHECK (paper_width_mm IN (58, 80)),
  trigger_source TEXT NOT NULL DEFAULT 'manual'
    CHECK (trigger_source IN ('manual', 'auto_accept', 'auto_incoming', 'pos_webhook', 'test')),
  driver_used TEXT NOT NULL DEFAULT 'os_print',
  device_id TEXT,
  idempotency_key TEXT NOT NULL,
  status TEXT NOT NULL DEFAULT 'queued'
    CHECK (status IN ('queued', 'printed', 'failed', 'skipped_non_primary')),
  error_message TEXT,
  attempts SMALLINT NOT NULL DEFAULT 1,
  printed_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  CONSTRAINT uq_merchant_print_jobs_idempotency UNIQUE (merchant_id, idempotency_key)
);

CREATE INDEX IF NOT EXISTS idx_merchant_print_jobs_merchant_created
  ON public.merchant_print_jobs (merchant_id, created_at DESC);

ALTER TABLE public.merchant_print_jobs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "merchant_print_jobs_owner_select" ON public.merchant_print_jobs;
CREATE POLICY "merchant_print_jobs_owner_select"
  ON public.merchant_print_jobs FOR SELECT
  USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

DROP POLICY IF EXISTS "merchant_print_jobs_owner_insert" ON public.merchant_print_jobs;
CREATE POLICY "merchant_print_jobs_owner_insert"
  ON public.merchant_print_jobs FOR INSERT
  WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

DROP POLICY IF EXISTS "merchant_print_jobs_owner_update" ON public.merchant_print_jobs;
CREATE POLICY "merchant_print_jobs_owner_update"
  ON public.merchant_print_jobs FOR UPDATE
  USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin())
  WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

-- ----------------------------------------------------------------------------
-- 4. merchant_pos_webhook_logs (Real POS API & Webhook Audit Trail)
-- ----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS public.merchant_pos_webhook_logs (
  id BIGSERIAL PRIMARY KEY,
  merchant_id BIGINT NOT NULL REFERENCES public.users(id) ON DELETE CASCADE,
  order_id BIGINT REFERENCES public.orders(id) ON DELETE SET NULL,
  direction TEXT NOT NULL CHECK (direction IN ('outbound', 'inbound')),
  event_type TEXT NOT NULL,
  provider TEXT NOT NULL DEFAULT 'custom_webhook',
  endpoint_url TEXT,
  http_status INTEGER,
  latency_ms INTEGER,
  success BOOLEAN NOT NULL DEFAULT false,
  response_excerpt TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_merchant_pos_webhook_logs_merchant_created
  ON public.merchant_pos_webhook_logs (merchant_id, created_at DESC);

ALTER TABLE public.merchant_pos_webhook_logs ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "merchant_pos_webhook_logs_owner_select" ON public.merchant_pos_webhook_logs;
CREATE POLICY "merchant_pos_webhook_logs_owner_select"
  ON public.merchant_pos_webhook_logs FOR SELECT
  USING (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

DROP POLICY IF EXISTS "merchant_pos_webhook_logs_owner_insert" ON public.merchant_pos_webhook_logs;
CREATE POLICY "merchant_pos_webhook_logs_owner_insert"
  ON public.merchant_pos_webhook_logs FOR INSERT
  WITH CHECK (merchant_id = public.fn_my_user_id() OR public.fn_is_admin());

-- ----------------------------------------------------------------------------
-- 5. Hardened RPCs for Idempotent Print Queue
-- ----------------------------------------------------------------------------
CREATE OR REPLACE FUNCTION public.fn_enqueue_print_job(
  p_merchant_id BIGINT,
  p_order_id BIGINT,
  p_order_no TEXT,
  p_ticket_type TEXT,
  p_paper_width_mm SMALLINT DEFAULT 80,
  p_trigger_source TEXT DEFAULT 'manual',
  p_driver_used TEXT DEFAULT 'os_print',
  p_device_id TEXT DEFAULT NULL,
  p_idempotency_key TEXT DEFAULT NULL
)
RETURNS JSONB
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_caller_id BIGINT := public.fn_my_user_id();
  v_is_admin BOOLEAN := public.fn_is_admin();
  v_idem TEXT;
  v_job_id BIGINT;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF NOT v_is_admin AND v_caller_id <> p_merchant_id THEN
    RAISE EXCEPTION 'Forbidden: merchant mismatch';
  END IF;

  v_idem := COALESCE(
    NULLIF(TRIM(p_idempotency_key), ''),
    FORMAT('order:%s:ticket:%s:trigger:%s', COALESCE(p_order_id::TEXT, p_order_no), p_ticket_type, p_trigger_source)
  );

  INSERT INTO public.merchant_print_jobs (
    merchant_id, order_id, order_no, ticket_type, paper_width_mm,
    trigger_source, driver_used, device_id, idempotency_key, status
  )
  VALUES (
    p_merchant_id, p_order_id, COALESCE(NULLIF(TRIM(p_order_no), ''), COALESCE(p_order_id::TEXT, 'TEST')),
    p_ticket_type, COALESCE(p_paper_width_mm, 80),
    COALESCE(p_trigger_source, 'manual'), COALESCE(p_driver_used, 'os_print'),
    p_device_id, v_idem, 'queued'
  )
  ON CONFLICT (merchant_id, idempotency_key) DO NOTHING
  RETURNING id INTO v_job_id;

  IF v_job_id IS NULL THEN
    SELECT id INTO v_job_id
    FROM public.merchant_print_jobs
    WHERE merchant_id = p_merchant_id AND idempotency_key = v_idem
    LIMIT 1;

    RETURN jsonb_build_object(
      'job_id', v_job_id,
      'already_exists', true,
      'idempotency_key', v_idem
    );
  END IF;

  RETURN jsonb_build_object(
    'job_id', v_job_id,
    'already_exists', false,
    'idempotency_key', v_idem
  );
END;
$$;

CREATE OR REPLACE FUNCTION public.fn_mark_print_job_status(
  p_job_id BIGINT,
  p_status TEXT,
  p_error_message TEXT DEFAULT NULL
)
RETURNS BOOLEAN
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path TO 'pg_catalog', 'public', 'pg_temp'
AS $$
DECLARE
  v_caller_id BIGINT := public.fn_my_user_id();
  v_is_admin BOOLEAN := public.fn_is_admin();
  v_updated INTEGER;
BEGIN
  IF v_caller_id IS NULL THEN
    RAISE EXCEPTION 'Authentication required';
  END IF;
  IF p_status NOT IN ('queued', 'printed', 'failed', 'skipped_non_primary') THEN
    RAISE EXCEPTION 'Invalid print job status: %', p_status;
  END IF;

  UPDATE public.merchant_print_jobs
  SET
    status = p_status,
    error_message = p_error_message,
    attempts = CASE WHEN p_status IN ('printed', 'failed') THEN attempts + 1 ELSE attempts END,
    printed_at = CASE WHEN p_status = 'printed' THEN now() ELSE printed_at END
  WHERE id = p_job_id
    AND (merchant_id = v_caller_id OR v_is_admin);

  GET DIAGNOSTICS v_updated = ROW_COUNT;
  RETURN v_updated > 0;
END;
$$;

GRANT EXECUTE ON FUNCTION public.fn_enqueue_print_job(BIGINT, BIGINT, TEXT, TEXT, SMALLINT, TEXT, TEXT, TEXT, TEXT) TO authenticated;
GRANT EXECUTE ON FUNCTION public.fn_mark_print_job_status(BIGINT, TEXT, TEXT) TO authenticated;

-- ----------------------------------------------------------------------------
-- 6. Register Architecture Knowledge in HQ Knowledge Base
-- ----------------------------------------------------------------------------
INSERT INTO public.hq_project_knowledge (key, category, owner_dept, title, summary, details, updated_by)
VALUES (
  'merchant_bill_printer_pos_architecture',
  'architecture',
  'cto',
  'Merchant Thermal Bill, Auto-Print & POS Integration',
  'ระบบหน้าบิล 58/80mm ปริ้นออโต้ และเชื่อมต่อเครื่อง POS 2 ชั้นมาตรฐานเจ้าใหญ่',
  jsonb_build_object(
    'tables', jsonb_build_array('merchant_printer_configs', 'merchant_pos_integrations', 'merchant_print_jobs', 'merchant_pos_webhook_logs'),
    'edge_function', 'dumri-pos-gateway',
    'default_auto_print_trigger', 'on_accept',
    'supported_drivers', jsonb_build_array('os_print', 'rawbt_android', 'bluetooth', 'lan_tcp', 'sunmi_builtin'),
    'supported_pos_presets', jsonb_build_array('sunmi', 'wongnai', 'foodstory', 'loyverse', 'ocha', 'storehub', 'silom_pos', 'custom_webhook'),
    'security', jsonb_build_array('SHA-256 api_key_hash', 'HMAC-SHA256 outbound webhooks', 'SSRF private IP block', 'Primary-device + DB idempotency anti-duplicate print')
  ),
  'system_migration'
)
ON CONFLICT (key) DO UPDATE SET
  category = EXCLUDED.category,
  title = EXCLUDED.title,
  summary = EXCLUDED.summary,
  details = EXCLUDED.details,
  updated_by = EXCLUDED.updated_by,
  updated_at = now();

COMMIT;
