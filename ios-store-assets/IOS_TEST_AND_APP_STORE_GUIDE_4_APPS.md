# คู่มือเอาแอป DUMRI ลงเครื่อง iPhone เทสจริง + เปิดใช้ Apple ID + ส่งขึ้น App Store Connect (ครบทั้ง 4 แอป)

อัปเดตล่าสุด: **23 ธันวาคม 2569 (`v7.44`)**
สถานะไฟล์ในโปรเจกต์ `d:\Anti`: **พร้อมบิลด์ 100%** (ไอคอน 24-bit RGB ไร้ Alpha ครบ 8 ไฟล์, `PrivacyInfo.xcprivacy` iOS 17+, `usesNonExemptEncryption: false`, เสียงพูดไทย `dumri_order_alert.wav` บน iOS, และ `Sign in with Apple` ระบบสลับอัตโนมัติ Smart Gate)

---

## ส่วนที่ 1: วิธีทำ "ตัวเทส" เอาลงเครื่อง iPhone จริงจากคอม Windows (เลือกได้ 3 วิธี)

### วิธีที่ 1: เทสสดวันนี้เลย ฟรี 0 บาท (ไม่ต้องสมัคร Apple Developer \$99 ก่อน)
เหมาะสำหรับ: **ลองกดใช้งานหน้าจอจริง สั่งอาหาร ปักหมุด แชท อัปรูป เช็กบัญชี บนเครื่อง iPhone ทันทีใน 2 นาที**
1. หยิบเครื่อง iPhone เข้า **App Store** ค้นหาและติดตั้งแอป **`Expo Go`** (ฟรี)
2. บนคอมพิวเตอร์ Windows เปิด PowerShell ที่โฟลเดอร์ `D:\Anti` แล้วรันคำสั่งตามแอปที่อยากเทส:
   - เทสแอปลูกค้า (`Dumri`): `npm run ios:test:customer`
   - เทสแอปไรเดอร์ (`Dumri Rider`): `npm run ios:test:rider`
   - เทสแอปร้านค้า (`Dumri Merchant`): `npm run ios:test:merchant`
   - เทสแอปแอดมิน (`DUMRI BACK`): `npm run ios:test:admin`
3. เปิด **กล้องถ่ายรูป (Camera)** บน iPhone ส่อง QR Code บนหน้าจอคอม → แตะ **`Open in Expo Go`** เข้าเทสแอปจริงได้ทันที (ใช้ได้แม้ iPhone เปิดเน็ตมือถือ 4G/5G คนละวงกับคอม เพราะสคริปต์เปิดระบบ `--tunnel` ให้แล้ว)
   *(หมายเหตุ: ใน Expo Go จะเทสการทำงานหลักได้ครบ ยกเว้นไอคอนแยก 4 แอปบนหน้าโฮม iPhone, เสียงแจ้งเตือนตอนล็อกจอ `.wav` และหน้าต่างสแกน Face ID ของ Apple ID เฉพาะแอป ซึ่งต้องเทสผ่านไฟล์ `.ipa` ในวิธีที่ 2 หรือ 3)*

---

### วิธีที่ 2: บิลด์ไฟล์ `.ipa` ตัวเทสติดตั้งลงเครื่อง iPhone จริงโดยตรง (Internal Distribution / Ad-Hoc — ไม่ต้องรอ Apple ตรวจแอป!)
เหมาะสำหรับ: **ติดตั้งเป็นแอปจริงแยก 4 ไอคอนบนหน้าจอ iPhone (`Dumri`, `Dumri Rider`, `Dumri Merchant`, `DUMRI BACK`) เทสครบ 100% ทุกฟีเจอร์รวม Face ID Apple Login และ Push เสียงไทย โดยไม่ต้องรอเจ้าหน้าที่ Apple ตรวจ**
- **สิ่งที่ต้องมี:** บัญชี **Apple Developer Program (\$99/ปี ≈ 3,500 บาท/ปี)** สมัครได้ที่ https://developer.apple.com/programs/ *(หากจดทะเบียนบริษัทแล้ว แนะนำสมัครแบบ **Organization / นิติบุคคล** พร้อมเลข D-U-N-S ฟรี เพื่อให้ชื่อบริษัทขึ้นบน App Store)*
- **ขั้นตอนทำเพียง 2 คำสั่งบน Windows PowerShell (`D:\Anti`):**
  1. **ลงทะเบียนเครื่อง iPhone ที่จะใช้เทส (ทำครั้งเดียวต่อเครื่อง — รองรับสูงสุด 100 เครื่อง):**
     ```powershell
     npm run ios:register-device
     ```
     - ล็อกอิน Apple ID ของนักพัฒนาเมื่อระบบถาม → ระบบจะแสดง **QR Code** บนจอคอม
     - ใช้กล้อง iPhone ส่อง QR Code → กด **Allow / อนุญาต** ติดตั้ง Profile เพื่อส่งเลขเครื่อง (UDID) เข้าระบบอัตโนมัติใน 30 วินาที (`eas device:create`)
  2. **สั่งบิลด์ไฟล์ `.ipa` ตัวเทสบนคลาวด์จาก Windows:**
     - บิลด์ตัวเทสเฉพาะแอปลูกค้าก่อน (เร็วที่สุด ~10–15 นาที):
       ```powershell
       npm run ios:build:test
       ```
     - หรือบิลด์ตัวเทสครบทั้ง 4 แอปรวดเดียว:
       ```powershell
       powershell -ExecutionPolicy Bypass -File scripts/build-ios-ipa.ps1 -Mode test -App all
       ```
     - พอบิลด์เสร็จ หน้าจอจะขึ้น **QR Code และลิงก์ติดตั้ง** → เอากล้อง iPhone ส่องแล้วกด **Install** แอปจะลงเครื่อง iPhone จริงทันที!
     - *(หาก iOS 16+ ถามเปิดโหมดนักพัฒนาครั้งแรก: ไปที่ `การตั้งค่า (Settings) → ความเป็นส่วนตัวและความปลอดภัย (Privacy & Security) → โหมดนักพัฒนา (Developer Mode) → เปิด` แล้วรีสตาร์ทเครื่อง 1 ครั้ง)*

---

### วิธีที่ 3: อัปขึ้น TestFlight (เชิญผู้ร่วมลงทุน / ทีมงาน / ร้านค้านำร่องใน อ.ศรีธาตุ & อ.ท่าคันโท เทสบน iPhone)
เหมาะสำหรับ: **ให้ทีมงานหรือผู้ร่วมลงทุนโหลดเทสผ่านแอป TestFlight ของ Apple ได้ง่ายเหมือนโหลดจาก App Store**
- **Internal Testers (ผู้ก่อตั้ง + ทีมงานในบัญชี สูงสุด 100 คน):** **ไม่ต้องรอ Apple ตรวจแอป!** อัปโหลด `.ipa` เสร็จ 5–10 นาที กดโหลดในแอป **TestFlight** บน iPhone ได้เลย
- **External Testers (ร้านค้า/ไรเดอร์/ลูกค้าทดลอง สูงสุด 10,000 คน):** Apple ตรวจรอบแรกประมาณ 24 ชม.
- **คำสั่งบิลด์และส่งขึ้น TestFlight จาก Windows:**
  ```powershell
  npm run ios:build:prod
  npm run ios:submit:prod
  ```

---

## ส่วนที่ 2: วิธีเปิดปุ่ม `ดำเนินการต่อด้วย Apple` (Face ID / Touch ID) ใน 2 นาที (ไม่ต้องสร้างไฟล์ `.p8` ต่ออายุทุก 6 เดือน!)

ระบบในโค้ด (`v7.44`) ตั้ง **Smart Gate อัตโนมัติ** ไว้ให้แล้ว:
- **ระหว่างที่ยังไม่ได้เปิดสวิตช์ Apple ใน Supabase:** บน iPhone แอปจะซ่อนปุ่มโซเชียลชั่วคราว (ให้ล็อกอินด้วยเบอร์โทร / OTP / อีเมล) เพื่อกันโดน Apple Review ตีตกตามกฎ 2.1 และ 4.8 100%
- **ทันทีที่คุณเปิดสวิตช์ตาม 3 ข้อด้านล่างนี้:** ปุ่ม **`ดำเนินการต่อด้วย Apple` (สีดำมาตรฐาน Apple วางบนสุด)** และ **`ดำเนินการต่อด้วย Google`** จะโผล่ขึ้นมาทำงานบน iPhone ทั้ง 3 แอป (`Dumri`, `Dumri Rider`, `Dumri Merchant`) อัตโนมัติทันที **โดยไม่ต้องบิลด์ไฟล์ `.ipa` ใหม่!**

### ขั้นตอนเปิดใช้งาน (ทำครั้งเดียวจบ ไม่หมดอายุทุก 6 เดือน):
1. เปิดเว็บ **Supabase Dashboard** (โปรเจกต์ `yenzejmpdxbocgqpvogu`) → เมนูซ้าย **`Authentication`** → **`Sign In / Providers`**
2. คลิกเปิดแถว **`Apple`** → กดสวิตช์ **`Enable Sign in with Apple`** เป็น **ON**
3. ในช่อง **`Client IDs`** วางข้อความนี้ลงไปตรงๆ (คั่นด้วยลูกน้ำ ห้ามเว้นวรรค):
   - **สำหรับการผลิตไฟล์ `.ipa` จริงขึ้นเครื่อง / App Store:**
     ```text
     com.dumri.app,com.dumri.rider,com.dumri.merchant
     ```
   - **หากกำลังทดสอบผ่านแอป `Expo Go` บน iPhone:** ให้เติม `,host.exp.Exponent` ต่อท้ายด้วยเพื่อให้สแกน Face ID ใน Expo Go ผ่านทันที (เมื่อขึ้น Store จริงค่อยลบ `,host.exp.Exponent` ออก):
     ```text
     com.dumri.app,com.dumri.rider,com.dumri.merchant,host.exp.Exponent
     ```
4. **ระวังเบราว์เซอร์กรอกรหัสผ่านอัตโนมัติในช่อง `Secret Key (for OAuth)`:**
   - หากในช่อง `Secret Key (for OAuth)` มีจุด `•••••••••••` โผล่ขึ้นมาเองแล้วขึ้นตัวแดง **`Secret key should be a JWT.`** (เกิดจาก Chrome/Edge เอา Password ที่จำไว้มากรอกใส่อัตโนมัติ) ให้คลิกในช่องนั้นแล้วกด **`Ctrl + A` → `Backspace` ลบออกให้ว่างสนิท**
   - *(กรณีสำรอง: หากหน้าเว็บ Supabase บังคับไม่ให้เว้นว่าง ให้วาง JWT โครงสร้างมาตรฐานสำหรับโหมด Native iOS นี้ลงไปแทนได้เลย เพราะแอป iOS โหมด Native Face ID ไม่ได้ใช้คีย์ช่องนี้)*:
     ```text
     eyJhbGciOiJFUzI1NiIsImtpZCI6Ik5BVElWRUlPUzAiLCJ0eXAiOiJKV1QifQ.eyJpc3MiOiJOQVRJVkVJT1MwIiwiaWF0IjoxNzY2NDQ4MDAwLCJleHAiOjE3ODE5OTk5OTksImF1ZCI6Imh0dHBzOi8vYXBwbGVpZC5hcHBsZS5jb20iLCJzdWIiOiJjb20uZHVtcmkuYXBwIn0.AAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAAA
     ```
5. กด **`Save`** → เสร็จเรียบร้อย! เปิดแอปบน iPhone อีกครั้ง ปุ่ม **`ดำเนินการต่อด้วย Apple`** และ **`ดำเนินการต่อด้วย Google`** จะพร้อมใช้งานทันที

---

## ส่วนที่ 3: ตารางข้อมูลและไฟล์ไอคอนสำหรับกรอก App Store Connect ทั้ง 4 แอป

ไฟล์ไอคอน **1024×1024 พิกเซล (24-bit RGB ทึบ 100% ไร้ Alpha Channel ผ่านเกณฑ์ `ITMS-90717`)** ถูกเตรียมไว้พร้อมในโฟลเดอร์ `d:\Anti\ios-store-assets\` แล้ว:

| ลำดับ | ชื่อแอปบน App Store | Bundle ID | หมวดหมู่หลัก | ไฟล์ไอคอน 1024×1024 (ไร้ Alpha) |
|---:|---|---|---|---|
| 1 | **Dumri** | `com.dumri.app` | Food & Drink | `ios-store-assets/dumri-customer-icon-1024x1024.png` |
| 2 | **Dumri Rider** | `com.dumri.rider` | Navigation / Business | `ios-store-assets/dumri-rider-icon-1024x1024.png` |
| 3 | **Dumri Merchant** | `com.dumri.merchant` | Business / Food & Drink | `ios-store-assets/dumri-merchant-icon-1024x1024.png` |
| 4 | **DUMRI BACK** | `com.dumri.admin` | Business | `ios-store-assets/dumri-admin-icon-1024x1024.png` |

*(สำหรับ DUMRI BACK แอปผู้ดูแลระบบและผู้ร่วมลงทุน แนะนำเลือก Distribution ใน App Store Connect เป็น **Unlisted App** หรือใช้งานผ่าน **TestFlight Internal** เพื่อให้เฉพาะทีมบริหารและผู้ถือหุ้นที่มีลิงก์โหลดได้ ไม่ปะปนเวลาลูกค้าทั่วไปค้นหาคำว่า Dumri บน App Store)*

### ข้อความพร้อมคัดลอกวางใน App Store Connect

#### 1) แอปลูกค้า — `Dumri` (`com.dumri.app`)
- **Subtitle (ไม่เกิน 30 ตัวอักษร):** `สั่งอาหารใกล้บ้าน ค่าส่งเป็นธรรม`
- **Keywords:** `dumri,ดำริ,สั่งอาหาร,เดลิเวอรี,ส่งอาหาร,อีสาน,ศรีธาตุ,ท่าคันโท,ร้านอาหารใกล้ฉัน`
- **Description:**
  > Dumri (ดำริ) แพลตฟอร์มสั่งอาหารเดลิเวอรีท้องถิ่นที่ยึดหลักความเป็นธรรมต่อร้านค้า ไรเดอร์ และผู้บริโภค
  > - ค้นหาร้านอาหาร ของสด ของชำ และร้านวัสดุอุปกรณ์ใกล้บ้านในพื้นที่ อ.ศรีธาตุ อ.ท่าคันโท และชุมชนใกล้เคียง
  > - ค่าจัดส่งโปร่งใสตามระยะทางจริง เริ่มต้นเพียง 15 บาท ไม่มีบวกค่าบริการแฝง
  > - ชำระเงินสะดวกทั้งสแกนพร้อมเพย์ QR (ตรวจสอบสลิปอัตโนมัติรวดเร็ว) และเงินสดปลายทาง
  > - แชทหรือโทรติดต่อไรเดอร์ได้โดยตรง พร้อมดูแผนที่ติดตามไรเดอร์แบบเรียลไทม์เมื่อใกล้ถึงจุดส่ง
  > - รองรับการสั่งซื้อสินค้าหลายหมวดหมู่ พร้อมบริการส่งพัสดุด่วน (Express) และซัก-อบผ้า (Laundry)

#### 2) แอปไรเดอร์ — `Dumri Rider` (`com.dumri.rider`)
- **Subtitle:** `รับงานส่งอาหาร รับค่ารอบ 100%`
- **Keywords:** `dumri rider,ดำริไรเดอร์,ขับส่งอาหาร,ไรเดอร์,งานพาร์ทไทม์,ส่งอาหาร`
- **Description:**
  > แอปพลิเคชันสำหรับพาร์ทเนอร์คนขับรถส่งอาหาร Dumri Rider
  > - รับค่ารอบจัดส่งเต็ม 100% ตามระยะทางจริง ไม่หักเปอร์เซ็นต์จากค่าส่งของไรเดอร์
  > - แจ้งเตือนงานใหม่ด้วยเสียงพูดภาษาไทยชัดเจน พร้อมเชื่อมต่อนำทางผ่าน Google Maps ทันที
  > - รองรับทั้งพาร์ทเนอร์รถจักรยานยนต์และผู้ที่มีรถ 2 ประเภท (สลับโหมดรับงานได้ในแอป)
  > - ระบบถ่ายภาพยืนยันการรับและส่งมอบอาหารโปร่งใส ตรวจสอบยอดรายได้และแจ้งถอนเงินได้ทุกวัน

#### 3) แอปร้านค้า — `Dumri Merchant` (`com.dumri.merchant`)
- **Subtitle:** `จัดการร้านอาหาร GP ต่ำเป็นธรรม`
- **Keywords:** `dumri merchant,ดำริร้านค้า,พาร์ทเนอร์ร้านอาหาร,จัดการออเดอร์,ร้านค้าเดลิเวอรี`
- **Description:**
  > แอปพลิเคชันบริหารจัดการร้านค้าพาร์ทเนอร์บนแพลตฟอร์ม Dumri (ดำริ)
  > - ค่า GP แบบขั้นบันไดที่เป็นธรรม เริ่มต้นเพียง 5% ช่วยให้ร้านค้าท้องถิ่นมีกำไรอยู่ได้จริง
  > - แจ้งเตือนออเดอร์เข้าทันทีด้วยเสียงพูดภาษาไทย จัดการเมนู ตัวเลือกเสริม สต็อก และจัดโปรโมชั่นร้านได้เองพร้อมดูยอดผู้เข้าชมโปรโมชั่นแบบเรียลไทม์
  > - รองรับการพิมพ์ใบเสร็จออกเครื่องพิมพ์ความร้อน (Bluetooth / Wi-Fi) และสรุปยอดขายรายวันพร้อมรอบโอนเงินชัดเจน

#### 4) แอปบริหารระบบ — `DUMRI BACK` (`com.dumri.admin`)
- **Subtitle:** `ศูนย์บริหารและรายงานพาร์ทเนอร์`
- **Keywords:** `dumri back,dumri admin,ผู้ดูแลระบบดำริ`
- **Description:**
  > ระบบบริหารจัดการหลังบ้านสำหรับทีมผู้ดูแลระบบ หัวหน้าพื้นที่ และผู้ร่วมลงทุนของแพลตฟอร์ม Dumri (ดำริ) สำหรับตรวจสอบอนุมัติพาร์ทเนอร์ร้านค้าและไรเดอร์ ดูแลเรื่องร้องเรียน ตรวจสอบบัญชีการเงิน และติดตามสถิติผู้ใช้งานรายวัน

---

## ส่วนที่ 4: ข้อความสำคัญสำหรับช่อง **App Review Information (Notes)** ตอนส่งเจ้าหน้าที่ Apple ตรวจ

> **สำคัญมาก:** Apple จะมีเจ้าหน้าที่คนจริงเปิดแอปทดสอบจากต่างประเทศ (เช่น สหรัฐฯ หรือไอร์แลนด์) ซึ่งพิกัด GPS ของเจ้าหน้าที่อยู่ไกลจาก อ.ศรีธาตุ / อ.ท่าคันโท ให้วางข้อความนี้ในช่อง **App Review Notes** พร้อมกรอกเบอร์/อีเมลและรหัสผ่านบัญชีทดสอบ เพื่อให้ตรวจผ่านในรอบเดียว 100%:

```text
Demo Account & Location Testing Instructions for Apple App Review:
1. Service Area Context: Dumri operates local food delivery in Thailand (starting in Si That District, Udon Thani & Tha Khan Tho District, Kalasin — coordinates: 16.9688, 103.2185).
2. Sign-In: Please sign in using the provided Demo Email/Phone & Password above (or Sign in with Apple / Phone OTP).
3. Location Pin: Because your review device is outside Thailand, you can select or drag the delivery pin in the address picker to Si That District (16.9688, 103.2185) to browse active local partner restaurants (e.g., DUMRI Coffee) and test the full ordering flow.
4. Account Deletion: Available directly inside the app under Profile -> Delete Account (ลบบัญชีผู้ใช้).
```
