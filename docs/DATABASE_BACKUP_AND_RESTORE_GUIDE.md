# คู่มือระบบสำรองข้อมูลฐานข้อมูลอัตโนมัติ (ฟรี \$0 • เข้ารหัส AES-256)

ระบบนี้ออกแบบมาเพื่อสำรองฐานข้อมูลจริงของ **DUMRI (`DUM-Ri` บน Supabase แผน Free)** อัตโนมัติทุกคืนเวลา **03:00 น. (เวลาไทย)** ผ่าน GitHub Actions ฟรี \$0 พร้อมทั้ง:
1. ใช้ **`pg_dump` เวอร์ชัน 17 (`postgres:17-alpine`)** ตรงรุ่นฐานข้อมูลจริง (`PostgreSQL 17.11`)
2. บังคับใช้ **Session Pooler (พอร์ต `5432`)** เพื่อเชื่อมต่อผ่าน IPv4 บน GitHub Runner ได้เสถียร
3. **เข้ารหัสไฟล์สำรองด้วย AES-256 (PBKDF2 600,000 รอบ)** ตามมาตรฐาน PDPA และทดสอบถอดรหัสจริงก่อนอัปโหลดทุกรอบ
4. เก็บย้อนหลังได้ **60 วัน** เป็นไฟล์ Encrypted Artifact ที่ **[github.com/romrawinitt20/Dumri/actions/workflows/backup-supabase-daily.yml](https://github.com/romrawinitt20/Dumri/actions/workflows/backup-supabase-daily.yml)** (ไม่มีวันเอาไฟล์ฐานข้อมูลขึ้นหน้า Releases สาธารณะ) และช่วยกันไม่ให้ Supabase แผน Free โดน Pause เมื่อครบ 7 วัน

---

## 1. ตั้งค่าครั้งเดียว 2 Secrets (~2 นาที)

ไปที่ **[github.com/romrawinitt20/Dumri/settings/secrets/actions](https://github.com/romrawinitt20/Dumri/settings/secrets/actions)** แล้วเพิ่ม Secret **2 ตัว**:

### Secret ที่ 1: `SUPABASE_DB_URL`
1. เปิด **Supabase Dashboard** → โปรเจกต์ **`DUM-Ri`** → กดปุ่ม **`Connect`** ด้านบน
2. ช่อง Method เลือก **`Session pooler`** *(พอร์ต `5432` — ตัวที่ขึ้นต้นด้วย `postgresql://postgres.yenzejmpdxbocgqpvogu:...@aws-...pooler.supabase.com:5432/postgres`)*
3. เปลี่ยนคำว่า `[YOUR-PASSWORD]` เป็นรหัสผ่านฐานข้อมูลจริง *(หากรหัสผ่านมีเครื่องหมายพิเศษเช่น `@` ให้พิมพ์ `%40` หรือ `#` ให้พิมพ์ `%23`)*
4. **⚠️ ข้อห้าม:**
   - **ห้ามใช้ Direct connection (`db.yenzejmpdxbocgqpvogu.supabase.co`)** เพราะแผนฟรีเป็น IPv6-only ทำให้ GitHub Actions เชื่อมต่อไม่ได้
   - **ห้ามใช้ Transaction pooler (พอร์ต `6543`)** เพราะใช้กับ `pg_dump` ไม่ได้
5. กด **New repository secret** → Name: `SUPABASE_DB_URL` → Secret: วางข้อความ Connection String → **Add secret**

### Secret ที่ 2: `BACKUP_ENCRYPTION_KEY`
1. ตั้งรหัสผ่านสำหรับล็อก/ถอดรหัสไฟล์สำรอง **ความยาวอย่างน้อย 24 ตัวอักษร** (ผสมตัวอักษรใหญ่-เล็ก-ตัวเลข)
2. **สำคัญมาก:** **จดรหัสผ่านนี้เก็บใน Google Drive (ที่เปิด 2FA) หรือ Password Manager ส่วนตัวไว้ทันที** — หากทำรหัสนี้หายจะไม่สามารถเปิดไฟล์ `.tar.gz.enc` ได้ตลอดกาล
3. กด **New repository secret** → Name: `BACKUP_ENCRYPTION_KEY` → Secret: วางรหัสผ่าน → **Add secret**

---

## 2. ทดสอบสำรองข้อมูลครั้งแรกทันที

1. เปิด **[github.com/romrawinitt20/Dumri/actions/workflows/backup-supabase-daily.yml](https://github.com/romrawinitt20/Dumri/actions/workflows/backup-supabase-daily.yml)**
2. กดปุ่ม **`Run workflow`** → คงค่า Branch `main` และพิมพ์ป้ายกำกับ `first-test` → กด **`Run workflow`**
3. รอประมาณ **1–2 นาที** จนขึ้นติ๊กเขียว → กดเข้าไปดูหัวข้อ **Artifacts** จะเห็นไฟล์ **`dumri-db-backup-...`** (ภายในเป็น `.tar.gz.enc` + `SHA256SUMS.txt` เท่านั้น)

---

## 3. วิธีกู้คืนหรือตรวจเช็กไฟล์สำรองฉุกเฉิน

1. ดาวน์โหลดไฟล์ `dumri-db-backup-....zip` จาก GitHub Actions → แตก `.zip` เพื่อเอาไฟล์ `.tar.gz.enc`
2. ตั้งรหัสผ่านถอดรหัสในเครื่อง (PowerShell):
   ```powershell
   $env:BACKUP_ENCRYPTION_KEY = "รหัสผ่านที่คุณตั้งไว้"
   ```
3. ทดสอบเปิดเช็กความสมบูรณ์โดยไม่แตะฐานข้อมูลจริง (`--verify-only`):
   ```powershell
   node scripts/restore-supabase-backup.mjs --file .\dumri-db-....tar.gz.enc --verify-only
   ```
4. หากต้องการแตกไฟล์ SQL ออกมาตรวจหรือนำเข้าฐานข้อมูลใหม่:
   ```powershell
   node scripts/restore-supabase-backup.mjs --file .\dumri-db-....tar.gz.enc --extract-to .\tmp-restore
   ```
   > หมายเหตุ: สามารถสั่งรัน `psql` กู้ตาราง `public_full.sql` อัตโนมัติได้ด้วย `--restore-db-env TARGET_DB_URL --confirm-restore` และอย่าลืมลบโฟลเดอร์ `tmp-restore` หลังใช้งานเสร็จตามหลัก PDPA

---

## 4. เช็กลิสต์สำรอง 2 จุดสุดท้ายให้ครบระบบ 3-2-1

- [ ] **Android Keystore ทั้ง 4 แอป:** เปิด PowerShell ใน `d:\Anti` แล้วรัน `eas credentials -p android` (หรือดาวน์โหลดจาก Expo Dashboard) เก็บไฟล์ Keystore + รหัสผ่านไว้ใน **Google Drive ที่เปิด 2FA + แฟลชไดรฟ์ส่วนตัว** *(ห้ามเก็บใน GitHub)*
- [ ] **โฟลเดอร์ `founder-mindset/` และไฟล์ `.env`:** อัปโหลดสำรองลง **Google Drive ที่เปิด 2FA** เป็นระยะ เผื่อคอมพิวเตอร์เครื่องหลักมีปัญหา
- [ ] **อัปเกรดเป็น Supabase Pro (\$25/เดือน) เมื่อเปิดรับออเดอร์จริงรายวันใน 2 อำเภอ:** เพื่อเปิดระบบ Point-in-Time Recovery (กู้คืนย้อนหลังระดับวินาที) + Storage Backup อัตโนมัติ
