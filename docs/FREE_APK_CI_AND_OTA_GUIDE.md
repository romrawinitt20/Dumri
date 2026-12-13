# คู่มือบิลด์ APK / Play Store AAB ฟรี ($0) ผ่าน GitHub Actions & อัปเดตด่วนผ่าน OTA

ระบบนี้สร้างขึ้นเพื่อให้ทีม **DUMRI (ดำริ)** บิลด์ไฟล์ติดตั้ง Android (`.apk` สำหรับทดสอบ และ `.aab` สำหรับส่ง Google Play Store) ได้ไม่จำกัดครั้งโดย **ไม่เสียโควตา EAS Cloud Build (\$0)** และยังคงใช้ **Android Keystore ชุดเดิมบน Expo** เพื่อให้ติดตั้งเวอร์ชันใหม่ (เช่น `v7`) ทับของเดิม (`v6`) บนมือถือได้ทันทีโดยข้อมูลไม่หาย

---

## 1. ตั้งค่าครั้งเดียว (3 ขั้นตอน, ใช้เวลา ~2 นาที)

1. **สร้าง Expo Access Token:**
   - เข้า [https://expo.dev/accounts/dumris-team/settings/access-tokens](https://expo.dev/accounts/dumris-team/settings/access-tokens)
   - กด **Create Token** ตั้งชื่อว่า `github-actions-apk` แล้วคัดลอก Token เก็บไว้
2. **เพิ่ม Secret ใน GitHub Repository:**
   - ไปที่ GitHub Repo ของโปรเจกต์ → **Settings** → **Secrets and variables** → **Actions** → **New repository secret**
   - **Name:** `EXPO_TOKEN`
   - **Secret:** วาง Token จากข้อ 1 แล้วกด **Add secret**
3. **นำโค้ดขึ้น GitHub แล้วกดสั่งบิลด์:**
   - เมื่อโค้ดอยู่บน GitHub แล้ว ไปที่แท็บ **Actions** → เลือก **`Build Dumri Android APKs & Play Store AABs (Free Local EAS)`**
   - กด **Run workflow**:
     - เลือก `build_format = apk` + `variants = all` เพื่อบิลด์ไฟล์ `.apk` ลงมือถือทดสอบครบทั้ง **4 แอป** (`dumri-customer-v7.apk`, `dumri-rider-v7.apk`, `dumri-merchant-v7.apk`, `dumri-admin-v7.apk`)
     - เลือก `build_format = aab` + `variants = all` เพื่อบิลด์ไฟล์ **`.aab` ส่ง Google Play Store** ครบ **3 แอปหลัก** (`dumri-customer-v7.aab`, `dumri-rider-v7.aab`, `dumri-merchant-v7.aab` — ไม่รวม `DUMRI BACK`)
   - ติ๊ก `publish_release = true` → รอประมาณ 12–18 นาที → เข้าเมนู **Releases** ด้านขวาของ Repo เพื่อกดดาวน์โหลดไฟล์ `.apk` หรือ `.aab` ได้ทันที (ไม่ต้องแตกไฟล์ `.zip`)

> หมายเหตุ: สำหรับ `EXPO_PUBLIC_SUPABASE_URL` และ `EXPO_PUBLIC_SUPABASE_ANON_KEY` โค้ดใน `src/lib/supabase.ts` มีค่าสำรองเชื่อม Live Supabase Project ของ DUMRI อยู่แล้ว และหากตั้งค่าไว้ใน EAS Environment (`preview`) ตัว `eas build --local` จะดึงมาให้โดยอัตโนมัติ

---

## 2. รายชื่อไฟล์ `.apk` และช่อง OTA แยกอิสระ 4 แอป

ทุกแอปมีกำแพงป้องกัน **2 ชั้น** (`runtimeVersion` + `channel`) ทำให้ไฟล์อัปเดต JS/UI ของแอปหนึ่ง **ไม่มีวันไหลข้ามไปทับอีกแอปหนึ่งได้**:

| แอป | Package ID | `runtimeVersion` | EAS Update Channel (APK / Play Store) | ชื่อไฟล์ APK ที่ได้จาก CI |
| :--- | :--- | :--- | :--- | :--- |
| **Dumri (ลูกค้า)** | `com.dumri.app` | `1.0.0-customer` | `preview-customer` / `production-customer` | `dumri-customer-v7.apk` / `.aab` |
| **Dumri Rider (ไรเดอร์)** | `com.dumri.rider` | `1.0.0-rider` | `preview-rider` / `production-rider` | `dumri-rider-v7.apk` / `.aab` |
| **Dumri Merchant (ร้านค้า/ซักผ้า)** | `com.dumri.merchant` | `1.0.0-merchant` | `preview-merchant` / `production-merchant` | `dumri-merchant-v7.apk` / `.aab` |
| **DUMRI BACK (แอดมิน)** | `com.dumri.admin` | `1.0.0-admin` | `preview-admin` (ภายในเท่านั้น) | `dumri-admin-v7.apk` (ห้ามขึ้น Store) |

---

## 3. วิธีปล่อยอัปเดตแก้โค้ดด่วนผ่าน OTA (ไม่เสียโควตา Build)

หลังจากติดตั้ง APK `v6` บนมือถือแล้ว หากมีการแก้ไขโค้ด TypeScript/React Native หรือหน้าจอ UI (โดยไม่ได้เพิ่ม Native Package/Permission/Icon ใหม่):

```powershell
# อัปเดตเฉพาะแอปที่แก้
npm run ota:customer -- --message "แก้หน้าสั่งอาหาร"
npm run ota:rider -- --message "ปรับหน้างานรับซักผ้า"
npm run ota:merchant -- --message "แก้หน้ารับออเดอร์ร้านค้า"
npm run ota:admin -- --message "อัปเดตหน้าตรวจสอบสลิป"

# หรืออัปเดตทั้ง 4 แอปทีเดียว (รันเรียงตามลำดับแยก Channel ปลอดภัย)
npm run ota:all -- --message "Hotfix UI & pricing"
```

- แอปจะโหลดอัปเดตแบบเงียบเบื้องหลัง (`src/utils/otaUpdateHelper.ts`) เพื่อ **ไม่ขัดจังหวะตอนลูกค้าจ่ายเงินหรือไรเดอร์กำลังส่งงาน** และจะแสดงผลเวอร์ชันใหม่ทันทีเมื่อผู้ใช้เปิดแอปครั้งถัดไป
- **กรณีที่ต้องบิลด์ APK `v7+` ใหม่ใน GitHub Actions:** เมื่อเปลี่ยน `android.versionCode`, เพิ่ม/แก้ Permission ใน `app.config.ts`, เปลี่ยนไอคอน/Splash, หรือติดตั้งไลบรารีที่มี Native Code ใหม่
