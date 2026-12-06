-- =============================================================================
-- 1-Click Supabase SQL Editor Unlock Script (Multi-Role Phone & Email)
-- วางและกด Run 1 ครั้งใน Supabase Dashboard -> SQL Editor
-- เหตุผล: ระบบความปลอดภัย MCP ล็อกคำสั่ง DROP อัตโนมัติ จึงให้ผู้ก่อตั้งกดปลดล็อก
--        คีย์เดิม (users_phone_key, users_email_key) ด้วยตนเอง 1 ครั้งครับ
--        (คีย์ใหม่ uq_users_phone_role และ uq_users_email_role ถูกสร้างไว้แล้ว!)
-- =============================================================================
BEGIN;

-- ยืนยันว่าคีย์ใหม่แบบแยกบทบาท (phone, role) และ (lower(email), role) พร้อมทำงานแล้ว
CREATE UNIQUE INDEX IF NOT EXISTS uq_users_phone_role
  ON public.users (phone, role)
  WHERE phone IS NOT NULL AND btrim(phone) <> '';

CREATE UNIQUE INDEX IF NOT EXISTS uq_users_email_role
  ON public.users (lower(email), role)
  WHERE email IS NOT NULL AND btrim(email) <> '';

-- ปลดล็อกคีย์เก่าที่บังคับ 1 เบอร์ = 1 บทบาท
ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_phone_key;
DROP INDEX IF EXISTS public.users_phone_key;

ALTER TABLE public.users DROP CONSTRAINT IF EXISTS users_email_key;
DROP INDEX IF EXISTS public.users_email_key;

COMMIT;

-- ตรวจสอบผลลัพธ์: ควรเห็น uq_users_phone_role, uq_users_email_role, users_auth_uid_key, users_pkey
SELECT indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND tablename = 'users'
ORDER BY indexname;
