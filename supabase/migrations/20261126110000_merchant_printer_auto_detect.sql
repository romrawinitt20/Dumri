-- ============================================================================
-- DUMRI (ดำริ) Zero-Config Automatic Printer Detection Columns
-- Migration: 20261126110000_merchant_printer_auto_detect.sql
-- ============================================================================

ALTER TABLE public.merchant_printer_configs
  ADD COLUMN IF NOT EXISTS auto_detect_enabled BOOLEAN NOT NULL DEFAULT true,
  ADD COLUMN IF NOT EXISTS detected_transport TEXT,
  ADD COLUMN IF NOT EXISTS usb_device_name TEXT;
