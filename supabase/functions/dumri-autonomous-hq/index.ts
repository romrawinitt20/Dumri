import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-dumri-cron-key",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

type DepartmentKey = "cto" | "cfo" | "coo" | "cmo" | "cx" | "legal";
const ALL_DEPTS: DepartmentKey[] = ["cto", "cfo", "coo", "cmo", "cx", "legal"];
const ENGINE_MODEL_ID = "supabase_native_brain_v1";

const DEPT_META: Record<
  DepartmentKey,
  { name: string; short: string; leader: string; roleTitle: string; politeEnd: string }
> = {
  cto: { name: "CTO (ฝ่ายเทคโนโลยี - ก้องภพ)", short: "CTO", leader: "คุณก้องภพ", roleTitle: "Chief Technology Officer & SRE", politeEnd: "ครับ" },
  cfo: { name: "CFO (ฝ่ายการเงิน - พิมพ์ใจ)", short: "CFO", leader: "คุณพิมพ์ใจ", roleTitle: "Chief Financial Officer & Comptroller", politeEnd: "ค่ะ" },
  coo: { name: "COO (ฝ่ายปฏิบัติการ - ธีรพงษ์)", short: "COO", leader: "คุณธีรพงษ์", roleTitle: "Chief Operating Officer & Fleet Dispatcher", politeEnd: "ครับ" },
  cmo: { name: "CMO (ฝ่ายการตลาด - ศศิธร)", short: "CMO", leader: "คุณศศิธร", roleTitle: "Chief Marketing Officer & Growth Lead", politeEnd: "ค่ะ" },
  cx: { name: "Head of CX/RX (ฝ่ายบริการ - วาสนา)", short: "CX", leader: "คุณวาสนา", roleTitle: "Head of Customer & Rider Experience", politeEnd: "ค่ะ" },
  legal: { name: "Head of Legal (ฝ่ายกฎหมาย - ทนายกฤษดา)", short: "Legal", leader: "ทนายกฤษดา", roleTitle: "Head of Legal & Regulatory Compliance", politeEnd: "ครับ" },
};

const SELF_STUDY_CURRICULUM: Record<DepartmentKey, Array<{ topic: string; query: string; giant: string; takeaway: string }>> = {
  cto: [
    { topic: "สถาปัตยกรรม GPS นำทางและลดกินแบตของ Grab Engineering", query: "Grab engineering GPS location tracking battery optimization delivery app", giant: "Grab Engineering", takeaway: "ปรับความถี่ส่งพิกัด GPS ตามความเร็วรถจริง เพื่อลดแบตเครื่องไรเดอร์ในพื้นที่ อ.ศรีธาตุ–อ.ท่าคันโท" },
    { topic: "ระบบ Push Notification และคิวงานเรียลไทม์ของ DoorDash", query: "DoorDash real time dispatch push notification architecture reliability", giant: "DoorDash", takeaway: "ทำระบบ Retry Push + เสียงแจ้งเตือนทันทีเมื่อออเดอร์เข้า เพื่อไม่ให้ร้านหรือไรเดอร์พลาดงาน" },
    { topic: "นโยบาย Google Play Store 2026 เรื่อง Account Deletion และ Location", query: "Google Play Store policy account deletion location permission Android requirements", giant: "Google Play", takeaway: "เตรียมปุ่มลบบัญชีถาวรในแอป + เว็บสาธารณะ + คำชี้แจง Foreground/Background Location ก่อนยื่นตรวจ ธ.ค. 2569" },
    { topic: "การออกแบบแอปมือถือให้ทำงานเสถียรบนเน็ตต่างอำเภอ 3G/4G แบบ Uber", query: "Uber mobile app offline resilience weak network architecture", giant: "Uber Engineering", takeaway: "แคชสถานะออเดอร์และรีトライคำสั่งส่งงานอัตโนมัติเมื่อสัญญาณเน็ตชานเมืองขาดช่วง" },
    { topic: "มาตรฐานความปลอดภัย Supabase RLS และ Auth JWT แอปเดลิเวอรี", query: "Supabase PostgreSQL RLS security JWT mobile app best practices", giant: "Supabase / Cloud Security", takeaway: "บังคับใช้ RLS ทุกตารางและยืนยัน Super Admin JWT ทุกจุด ไม่มีช่องโหว่ยิงตรงจากฝั่งแอป" },
  ],
  cfo: [
    { topic: "โครงสร้าง GP และ Unit Economics แพลตฟอร์มส่งอาหาร GrabFood & LINE MAN", query: "GrabFood LINE MAN Wongnai GP food delivery unit economics Thailand", giant: "GrabFood & LINE MAN", takeaway: "รักษาจุดแข็ง GP 5% + ค่าระบบ 2฿ (ลูกค้า/ร้าน) คุมต้นทุนคลาวด์ให้เป็น 0฿–ต่ำสุดเพื่อโตแบบยั่งยืน" },
    { topic: "โมเดลทำกำไรในเมืองรองและอำเภอของ Meituan (Low-Tier Cities)", query: "Meituan food delivery profitability small cities unit economics", giant: "Meituan", takeaway: "เน้นความหนาแน่นของร้านในรัศมี 1–5 กม. ใน อ.ศรีธาตุ–อ.ท่าคันโท เพื่อให้ไรเดอร์รับรอบถี่และคุ้มค่าส่ง" },
    { topic: "การตรวจสลิปพร้อมเพย์และป้องกันสลิปปลอมในไทย", query: "ป้องกันสลิปปลอม พร้อมเพย์ QR ร้านค้า ไทย", giant: "ระบบการเงินไทย / ธปท.", takeaway: "ตรวจสลิปผ่าน slip_hash + bank_trans_ref ป้องกันสลิปซ้ำและตรวจยอดโอนเข้าบัญชีก่อนปล่อยงาน" },
    { topic: "การบริหารสภาพคล่องรอบโอน T+1 สำหรับร้านค้าและไรเดอร์", query: "food delivery platform T+1 merchant rider settlement cash flow management", giant: "Grab / ShopeeFood", takeaway: "กระทบยอดออเดอร์สำเร็จก่อนตัดรอบเที่ยงคืนและเปิดโอน T+1 ตรงเวลาสร้างความเชื่อมั่นพาร์ทเนอร์" },
    { topic: "การคุมความเสี่ยงออเดอร์เงินสด (COD Limit) ในเอเชียตะวันออกเฉียงใต้", query: "food delivery cash on delivery fraud risk control limit Southeast Asia", giant: "Grab / Foodpanda", takeaway: "คงเพดานเงินสดอาหาร/พัสดุ ≤ 500฿ และบังคับลูกค้าใหม่สั่งอาหารจ่ายพร้อมเพย์ QR ป้องกันเทงาน" },
  ],
  coo: [
    { topic: "กลยุทธ์จ่ายงานไม่เกิน 3 งาน (Batching) และคุมเวลาจัดส่งของ Meituan & Grab", query: "Meituan GrabFood order batching dispatch rider SLA optimization", giant: "Meituan & Grab", takeaway: "คุมโควตา ≤ 3 งาน/ไรเดอร์ พร้อมจับคู่งานทิศทางเดียวกันเพื่อให้อาหารถึงมือลูกค้ายังร้อนอยู่" },
    { topic: "การขยายกองยานไรเดอร์ต่างจังหวัดและอำเภอของ LINE MAN Wongnai", query: "LINE MAN Wongnai ขยายพื้นที่ ต่างจังหวัด ไรเดอร์ ไทย", giant: "LINE MAN Wongnai", takeaway: "เน้นรับไรเดอร์คนพื้นที่ที่รู้จักซอยและหมู่บ้านจริงใน อ.ศรีธาตุ และ อ.ท่าคันโท" },
    { topic: "มาตรฐาน SOP รับมือลูกค้าไม่รับอาหารและคืนร้านของแพลตฟอร์มใหญ่", query: "food delivery customer no show order return SOP rider policy", giant: "Grab / DoorDash", takeaway: "บังคับเช็ก GPS จริง + โทร ≥ 3 สาย + รอ 10 นาที หากไม่รับให้คืนร้านถ่ายรูปหลักฐาน แบนเบอร์ และคืนทุนไรเดอร์" },
    { topic: "ระบบฝากซื้อของสด (Mart) และการตรวจหลักฐานสินค้าจริงคู่ใบเสร็จ", query: "GrabMart personal shopper grocery delivery verification workflow", giant: "GrabMart / Instacart", takeaway: "บังคับถ่ายรูปสินค้าจริงคู่ป้าย QR พร้อมเพย์หน้าร้านให้ลูกค้าโอนตรงร้าน ป้องกันไรเดอร์สวมรอย" },
    { topic: "การวางแผนกำลังไรเดอร์ช่วงมื้อเที่ยง-มื้อค่ำในเมืองขนาดเล็ก", query: "hyperlocal food delivery peak hour lunch dinner rider capacity planning", giant: "Meituan / Robinhood", takeaway: "จัดตารางความพร้อมไรเดอร์ช่วง 11:00–13:30 น. และ 17:00–20:00 น. ให้ครอบคลุมตลาดหลัก" },
  ],
  cmo: [
    { topic: "กลยุทธ์ดึงร้านอาหารท้องถิ่นต่างจังหวัดของ LINE MAN Wongnai", query: "LINE MAN Wongnai ดึงร้านอาหาร ท้องถิ่น ต่างจังหวัด การตลาด", giant: "LINE MAN Wongnai", takeaway: "ชูจุดขายร้านค้าเปิดใหม่ GP เพียง 5% อาหารราคาเท่าร้านจริง ไม่เอาเปรียบร้านค้าท้องถิ่น" },
    { topic: "การสร้างยอดสั่งซ้ำแบบไม่เผาเงินแจกโค้ดส่วนลดในตลาดท้องถิ่น", query: "hyperlocal food delivery organic customer retention without discounts", giant: "Meituan / Local Platforms", takeaway: "สร้างยอดสั่งซ้ำด้วยค่าส่งเริ่มต้น 15฿ ที่เป็นธรรม + ส่งไวตรงเวลา + เหรียญ DUMRI จำกัด 1 ล้านเหรียญ" },
    { topic: "ระบบสะสมเหรียญและสิทธิพิเศษผู้ถือสิทธิ์เทียบเคียง GrabUnlimited & DashPass", query: "GrabUnlimited DoorDash DashPass loyalty retention strategy food delivery", giant: "Grab & DoorDash", takeaway: "สื่อสารสิทธิประโยชน์เหรียญ DUMRI เป็นส่วนลดค่าส่ง/ค่าอาหารและสิทธิพิเศษผู้ถือเหรียญอย่างชัดเจน" },
    { topic: "การตลาดแบบปากต่อปากและชุมชนอำเภอสำหรับแอปเดลิเวอรีไทย", query: "กลยุทธ์การตลาดชุมชน เดลิเวอรี ต่างจังหวัด ไทย", giant: "Robinhood / LINE MAN", takeaway: "ติดป้ายหน้าร้านพาร์ทเนอร์และประชาสัมพันธ์ผ่านกลุ่มชุมชน อ.ศรีธาตุ–อ.ท่าคันโท โดยตรง" },
    { topic: "การสื่อสารจุดขาย GP ยุติธรรมเพื่อสร้างความภักดีของร้านค้า", query: "food delivery fair GP commission restaurant partner loyalty Thailand", giant: "Robinhood / Fair Delivery", takeaway: "เทียบตัวเลขให้ร้านเห็นชัดว่า DUMRI หัก GP 5% ประหยัดกว่าเจ้าใหญ่ 25–30% เหลือกำไรคืนร้านจริง" },
  ],
  cx: [
    { topic: "มาตรฐานการแก้ปัญหาร้องเรียนและคืนเงินไวของ Grab & LINE MAN", query: "Grab LINE MAN บริการลูกค้า ร้องเรียน คืนเงิน เดลิเวอรี ไทย", giant: "Grab & LINE MAN", takeaway: "ตอบรับเคสทันทีภายใน 1 นาที และส่งเรื่องคืนเงิน/อุบัติเหตุ/ทุจริตขึ้นศูนย์อนุมัติ CEO ทันที" },
    { topic: "วิธีลดปัญหาลูกค้าเทงานเก็บเงินปลายทางในธุรกิจส่งอาหาร", query: "ลดปัญหา ลูกค้าไม่รับอาหาร เก็บเงินปลายทาง ไรเดอร์ ไทย", giant: "Grab / ShopeeFood", takeaway: "ใช้ระบบปลดแบนแบบบังคับชำระพร้อมเพย์ QR (QR Probation) พร้อม Audit Log ทุกครั้ง" },
    { topic: "การดูแลประสบการณ์ไรเดอร์ (Rider Experience) เพื่อลดอัตราการเลิกวิ่ง", query: "food delivery rider retention support experience best practices", giant: "DoorDash / Grab", takeaway: "ไรเดอร์ได้ค่าส่งเต็ม 100% (0฿ ค่าระบบ) และรับคืนต้นทุนอาหาร+ค่ารอบทันทีเมื่อคืนอาหารเคสลูกค้าเทงาน" },
    { topic: "วิธีบริหารคะแนนรีวิวร้านค้าและกู้คืนความเชื่อมั่นหลังเกิดปัญหา", query: "food delivery service recovery rating review management strategy", giant: "DoorDash / LINE MAN", takeaway: "ตรวจจับรีวิว ≤ 3 ดาวอัตโนมัติเพื่อประสานร้านค้าปรับปรุงคุณภาพและเวลาเตรียมอาหาร" },
    { topic: "การออกแบบการแจ้งเตือนสถานะออเดอร์ที่ช่วยลดจำนวนเคสทักแชทซัพพอร์ต", query: "food delivery proactive order status updates reducing support tickets", giant: "Uber Eats / Grab", takeaway: "แจ้งเตือนทุกสถานะพร้อมรูปส่งงานจริง (ข้อ 36) ลดข้อพิพาทของไม่ถึงมือลูกค้า" },
  ],
  legal: [
    { topic: "พ.ร.ฎ.แพลตฟอร์มดิจิทัล ETDA หน้าที่ผู้ประกอบการเดลิเวอรีในไทย", query: "ETDA พระราชกฤษฎีกาแพลตฟอร์มดิจิทัล แอปเดลิเวอรี ไทย", giant: "ETDA ประเทศไทย", takeaway: "เตรียมเอกสารแจ้งการประกอบธุรกิจและแสดงเงื่อนไขบริการ/ค่าธรรมเนียมอย่างโปร่งใสตามเกณฑ์ ETDA" },
    { topic: "PDPA มาตรา 23 นโยบายความเป็นส่วนตัว DPO และสิทธิขอลบข้อมูล", query: "PDPA มาตรา 23 นโยบายความเป็นส่วนตัว ขอลบข้อมูล DPO ไทย", giant: "สคส. / PDPA ไทย", takeaway: "โฮสต์หน้า Privacy Policy สาธารณะ ระบุช่องทางติดต่อ DPO และระบบขอลบบัญชีถาวรให้ครบถ้วน" },
    { topic: "ข้อกำหนด Google Play Data Safety และ Account Deletion Policy ล่าสุด", query: "Google Play Data Safety account deletion policy compliance guide", giant: "Google Play Legal", takeaway: "กรอกแบบฟอร์ม Data Safety ให้ตรงกับการเก็บ GPS/เบอร์โทร/บัตรประชาชน และมี URL ลบบัญชีสาธารณะ" },
    { topic: "เส้นแบ่งกฎหมาย ก.ล.ต. ระหว่างคูปอง/คะแนนสะสมสิทธิพิเศษ กับโทเคนลงทุน", query: "ก.ล.ต. โทเคนดิจิทัล คะแนนสะสม ส่วนลด สิทธิพิเศษ กฎหมายไทย", giant: "ก.ล.ต. ประเทศไทย", takeaway: "คุมคำสื่อสารเหรียญ DUMRI ให้ระบุเฉพาะการแลกส่วนลดและสิทธิพิเศษ ห้ามใช้คำว่าหุ้นหรือการลงทุนในแอป" },
    { topic: "แนวทางสัญญาร้านค้าและไรเดอร์แพลตฟอร์มดิจิทัลที่เป็นธรรมในไทย", query: "สัญญาพาร์ทเนอร์ ไรเดอร์ ร้านค้า แพลตฟอร์มส่งอาหาร กฎหมาย ไทย", giant: "ETDA / กขค. ไทย", takeaway: "เก็บ Audit Log การอนุมัติ KYC และการแบน/ปลดแบนทุกครั้งเพื่อเป็นหลักฐานตามกฎหมาย" },
  ],
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });

const thaiTime = (d = new Date()) => {
  try {
    return d.toLocaleTimeString("th-TH", { timeZone: "Asia/Bangkok", hour: "2-digit", minute: "2-digit", second: "2-digit" });
  } catch {
    return d.toISOString().slice(11, 19);
  }
};

const bkkTodayStartUtcIso = () => {
  const bkkNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
  return new Date(Date.UTC(bkkNow.getUTCFullYear(), bkkNow.getUTCMonth(), bkkNow.getUTCDate(), -7, 0, 0)).toISOString();
};

const fmtNum = (n: number) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

const cleanSpeech = (raw: string) =>
  (raw || "")
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE0F}]/gu, " ")
    .replace(/[*_`#>~|[\]]/g, " ")
    .replace(/https?:\/\/\S+/g, " ")
    .replace(/฿/g, " บาท ")
    .replace(/%/g, " เปอร์เซ็นต์ ")
    .replace(/\n+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

const splitChunks = (text: string, maxLen = 165) => {
  const clean = cleanSpeech(text);
  if (!clean) return [];
  const out: string[] = [];
  let rem = clean;
  while (rem.length > 0 && out.length < 8) {
    if (rem.length <= maxLen) {
      out.push(rem);
      break;
    }
    let cut = rem.lastIndexOf(" ", maxLen);
    if (cut < 45) cut = maxLen;
    out.push(rem.slice(0, cut).trim());
    rem = rem.slice(cut).trim();
  }
  return out;
};

const bytesToBase64 = (bytes: Uint8Array) => {
  let bin = "";
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
};

const escXml = (s: string) =>
  (s || "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
const decodeXml = (s: string) =>
  (s || "")
    .replace(/&amp;/g, "&")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/<!\[CDATA\[([\s\S]*?)\]\]>/g, "$1")
    .trim();

function buildBrochureSvg(p: { headline: string; subheadline: string; bullets: string[]; ctaText: string; gpPercent: number; customerFee: number }) {
  const bullets = (
    p.bullets.length
      ? p.bullets
      : [
          `ร้านค้าเปิดใหม่ GP เริ่มต้นเพียง ${p.gpPercent}% (ยุติธรรม ไม่เอาเปรียบ)`,
          "ไรเดอร์รับค่าจัดส่งเต็ม 100% ไม่หักค่าระบบ (0 บาท)",
          `ค่าบริการลูกค้าเพียง ${p.customerFee} บาท อาหารราคาเท่าร้านจริง`,
          "พร้อมให้บริการชาว อ.ศรีธาตุ (อุดรธานี) และ อ.ท่าคันโท (กาฬสินธุ์)",
        ]
  ).slice(0, 4);
  const rows = bullets
    .map((b, i) => {
      const y = 305 + i * 52;
      return `<rect x="44" y="${y - 26}" width="712" height="40" rx="12" fill="#18181B" stroke="#27272A"/><circle cx="72" cy="${y - 6}" r="11" fill="#FACC15"/><text x="72" y="${y - 1}" text-anchor="middle" fill="#09090B" font-size="13" font-weight="900" font-family="sans-serif">${i + 1}</text><text x="98" y="${y}" fill="#F4F4F5" font-size="17" font-weight="700" font-family="sans-serif">${escXml(b.slice(0, 62))}</text>`;
    })
    .join("");
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 800 600" width="800" height="600"><defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0%" stop-color="#09090B"/><stop offset="60%" stop-color="#141418"/><stop offset="100%" stop-color="#1E1B08"/></linearGradient><linearGradient id="gold" x1="0" y1="0" x2="1" y2="0"><stop offset="0%" stop-color="#FACC15"/><stop offset="100%" stop-color="#F59E0B"/></linearGradient></defs><rect width="800" height="600" rx="24" fill="url(#bg)"/><rect x="16" y="16" width="768" height="568" rx="18" fill="none" stroke="#FACC15" stroke-opacity="0.35" stroke-width="2"/><rect x="44" y="42" width="160" height="36" rx="18" fill="url(#gold)"/><text x="124" y="66" text-anchor="middle" fill="#09090B" font-size="16" font-weight="900" font-family="sans-serif">DUMRI • ดำริ</text><text x="756" y="65" text-anchor="end" fill="#FDE047" font-size="14" font-weight="700" font-family="sans-serif">SRITHAT • THA KHANTHO OFFICIAL</text><text x="44" y="138" fill="#FFFFFF" font-size="34" font-weight="900" font-family="sans-serif">${escXml(p.headline.slice(0, 56))}</text><text x="44" y="176" fill="#D4D4D8" font-size="18" font-weight="600" font-family="sans-serif">${escXml(p.subheadline.slice(0, 74))}</text><rect x="44" y="202" width="218" height="58" rx="14" fill="#10B981" fill-opacity="0.16" stroke="#10B981"/><text x="153" y="227" text-anchor="middle" fill="#6EE7B7" font-size="12" font-weight="700" font-family="sans-serif">GP ร้านค้าเปิดใหม่</text><text x="153" y="250" text-anchor="middle" fill="#FFFFFF" font-size="22" font-weight="900" font-family="sans-serif">เริ่มต้น ${p.gpPercent}%</text><rect x="280" y="202" width="236" height="58" rx="14" fill="#FACC15" fill-opacity="0.16" stroke="#FACC15"/><text x="398" y="227" text-anchor="middle" fill="#FDE047" font-size="12" font-weight="700" font-family="sans-serif">ไรเดอร์รับค่ารอบ</text><text x="398" y="250" text-anchor="middle" fill="#FFFFFF" font-size="22" font-weight="900" font-family="sans-serif">เต็ม 100% (0฿)</text><rect x="534" y="202" width="222" height="58" rx="14" fill="#3B82F6" fill-opacity="0.16" stroke="#3B82F6"/><text x="645" y="227" text-anchor="middle" fill="#93C5FD" font-size="12" font-weight="700" font-family="sans-serif">ค่าบริการลูกค้า</text><text x="645" y="250" text-anchor="middle" fill="#FFFFFF" font-size="22" font-weight="900" font-family="sans-serif">เพียง ${p.customerFee} บาท</text>${rows}<rect x="44" y="514" width="712" height="52" rx="14" fill="url(#gold)"/><text x="400" y="547" text-anchor="middle" fill="#09090B" font-size="20" font-weight="900" font-family="sans-serif">${escXml(p.ctaText.slice(0, 48))}</text></svg>`;
}

async function fetchWithTimeout(url: string, init: RequestInit = {}, ms = 6000) {
  const c = new AbortController();
  const id = setTimeout(() => c.abort(), ms);
  try {
    return await fetch(url, { ...init, signal: c.signal });
  } finally {
    clearTimeout(id);
  }
}

async function liveWebSearch(topic: string): Promise<{ snippets: string[]; sources: Array<{ title: string; url: string }> }> {
  const snippets: string[] = [];
  const sources: Array<{ title: string; url: string }> = [];
  const seen = new Set<string>();
  const addSource = (title: string, url: string, snippet?: string) => {
    if (!url || seen.has(url)) return;
    seen.add(url);
    sources.push({ title: title.slice(0, 140), url });
    if (snippet) snippets.push(snippet.slice(0, 260));
  };

  await Promise.all([
    (async () => {
      try {
        const rssUrl = `https://news.google.com/rss/search?q=${encodeURIComponent(topic)}&hl=th&gl=TH&ceid=TH:th`;
        const r = await fetchWithTimeout(rssUrl, { headers: { "User-Agent": "Mozilla/5.0 (compatible; DumriNativeBrain/1.0)" } }, 4500);
        if (r.ok) {
          const xml = await r.text();
          const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
          for (const item of itemMatches.slice(0, 4)) {
            const title = decodeXml(item.match(/<title>([\s\S]*?)<\/title>/)?.[1] || "");
            const link = decodeXml(item.match(/<link>([\s\S]*?)<\/link>/)?.[1] || "");
            const pubDate = decodeXml(item.match(/<pubDate>([\s\S]*?)<\/pubDate>/)?.[1] || "");
            const src = decodeXml(item.match(/<source[^>]*>([\s\S]*?)<\/source>/)?.[1] || "");
            if (title && link) {
              addSource(`${title}${src ? ` (${src})` : ""}`, link, `[ข่าวล่าสุด ${pubDate.slice(0, 16)}] ${title}${src ? ` — ${src}` : ""}`);
            }
          }
        }
      } catch {}
    })(),
    (async () => {
      try {
        const r = await fetchWithTimeout(
          `https://th.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(topic)}&utf8=&format=json&srlimit=2`,
          { headers: { "User-Agent": "DumriNativeBrain/1.0" } },
          4500
        );
        if (r.ok) {
          const j = await r.json();
          for (const it of j?.query?.search || []) {
            const s = String(it.snippet || "").replace(/<[^>]+>/g, "").trim();
            addSource(`Wikipedia (TH): ${it.title}`, `https://th.wikipedia.org/wiki/${encodeURIComponent(it.title)}`, `${it.title}: ${s}`);
          }
        }
      } catch {}
    })(),
  ]);
  return { snippets, sources };
}

interface DepartmentRealWorkload {
  hasRealWork: boolean;
  realWorkItems: string[];
  studyCount: number;
  latestStudyTopic?: string;
  latestStudySummary?: string;
  latestStudySource?: string;
}

interface SystemAnomaly {
  key: string;
  severity: "critical" | "warning";
  deptKey: DepartmentKey;
  title: string;
  detail: string;
  impact: string;
  proposedAction: string;
}

/* ==================== LAYER 1: SUPABASE NATIVE LIVE INTELLIGENCE ==================== */

async function fetchLiveSystemIntelligence(db: ReturnType<typeof createClient>) {
  const t0 = Date.now();
  const todayStartIso = bkkTodayStartUtcIso();

  const [
    ordersRes,
    pendingPaymentsRes,
    withdrawalsRes,
    expensesRes,
    refundsRes,
    complaintsRes,
    merchantsRes,
    ridersRes,
    customersRes,
    reviewsRes,
    bansRes,
    zonesRes,
    pricingRes,
    gpRes,
    settingsRes,
    escRes,
    tasksRes,
    knowledgeRes,
    learningsRes,
    agQueueRes,
    auditRes,
    menusRes,
  ] = await Promise.all([
    db.from("orders").select("id, order_no, status, total_amount, delivery_fee, gp_amount, platform_fee, merchant_platform_fee, payment_method, payment_status, rider_id, merchant_id, placed_at, delivered_at", { count: "exact" }).order("placed_at", { ascending: false }).limit(200),
    db.from("payments").select("id, order_id, method, amount, status, slip_url, created_at").eq("status", "pending").order("created_at", { ascending: false }).limit(30),
    db.from("withdrawal_requests").select("id, request_code, requester_type, requester_name, amount, status, created_at").order("created_at", { ascending: false }).limit(50),
    db.from("company_expenses").select("id, category, amount, vendor, status, expense_date").order("created_at", { ascending: false }).limit(30),
    db.from("refund_requests").select("id, order_id, amount, reason, status, requested_at").order("requested_at", { ascending: false }).limit(30),
    db.from("complaints").select("id, ticket_code, subject, detail, category, status, priority, order_id, created_at", { count: "exact" }).order("created_at", { ascending: false }).limit(40),
    db.from("merchant_profiles").select("user_id, shop_name, phone, is_open, is_verified, zone_id, rating_avg", { count: "exact" }).limit(100),
    db.from("rider_profiles").select("user_id, vehicle_type, vehicle_plate, is_online, is_verified, completed_jobs, zone", { count: "exact" }).limit(100),
    db.from("customer_profiles").select("user_id, total_orders, total_spent", { count: "exact" }).limit(200),
    db.from("reviews").select("id, rating, comment, target_type, created_at", { count: "exact" }).order("created_at", { ascending: false }).limit(100),
    db.from("banned_phones").select("display_phone, is_banned, cash_restricted, ban_count, last_reason").order("updated_at", { ascending: false }).limit(50),
    db.from("zones").select("id, name, is_active"),
    db.from("pricing_tiers").select("min_km, max_km, base_fare, per_km_rate, is_active").eq("is_active", true).order("min_km", { ascending: true }).limit(15),
    db.from("gp_tiers").select("name, min_monthly_orders, gp_percent, is_active").eq("is_active", true).order("min_monthly_orders", { ascending: true }).limit(10),
    db.from("app_settings").select("key, value").in("key", ["platform_finance_settings_v1", "max_rider_jobs", "owner_personal_bank_v1"]),
    db.from("hq_ceo_escalations").select("id, dept_key, dept_name, title, category, description, proposed_action, status, created_at").order("created_at", { ascending: false }).limit(50),
    db.from("hq_tasks").select("id, dept_key, dept_name, title, status, result_summary, blockers, created_at").order("created_at", { ascending: false }).limit(60),
    db.from("hq_project_knowledge").select("key, owner_dept, category, title, status, summary, updated_at").order("updated_at", { ascending: false }).limit(30),
    db.from("hq_department_learnings").select("id, dept_key, topic, summary, actionable_takeaways, source_url_or_origin, created_at").order("created_at", { ascending: false }).limit(80),
    db.from("hq_antigravity_queue").select("id, dept_key, dept_name, command_text, intent_detected, status, antigravity_reply, actions_taken, created_at, answered_at").order("created_at", { ascending: false }).limit(30),
    db.from("admin_audit_logs").select("action, target_type, created_at").order("created_at", { ascending: false }).limit(10),
    db.from("menu_items").select("id, is_available", { count: "exact" }).limit(100),
  ]);

  const latencyMs = Date.now() - t0;
  const sMap: Record<string, string> = {};
  for (const r of settingsRes.data || []) sMap[r.key] = r.value;
  let platformSettings: Record<string, any> = {
    gp_percent: 5,
    gp_tier_1_percent: 5,
    customer_fee_amount: 2,
    customer_fee_enabled: true,
    customer_fee_type: "flat",
  };
  if (sMap.platform_finance_settings_v1) {
    try {
      platformSettings = { ...platformSettings, ...JSON.parse(sMap.platform_finance_settings_v1) };
    } catch {}
  }
  const maxRiderJobs = Math.min(3, Math.max(1, parseInt(sMap.max_rider_jobs || "3", 10) || 3));

  const orders = ordersRes.data || [];
  const todayOrders = orders.filter((o: any) => o.placed_at && String(o.placed_at) >= todayStartIso);
  const activeOrders = orders.filter((o: any) => ["placed", "merchant_accepted", "preparing", "ready_for_pickup", "rider_assigned", "picked_up", "delivering"].includes(String(o.status || "")));
  const unassignedOrders = activeOrders.filter((o: any) => !o.rider_id);
  const nowMs = Date.now();
  const stuckOrders = unassignedOrders.filter((o: any) => o.placed_at && nowMs - new Date(o.placed_at).getTime() > 15 * 60 * 1000);
  const deliveredOrders = orders.filter((o: any) => o.status === "delivered");
  const todayDelivered = todayOrders.filter((o: any) => o.status === "delivered");

  const totalRevenueThb = orders.reduce((s: number, o: any) => s + (Number(o.total_amount) || 0), 0);
  const todayRevenueThb = todayOrders.reduce((s: number, o: any) => s + (Number(o.total_amount) || 0), 0);
  const totalGpThb = orders.reduce((s: number, o: any) => s + (Number(o.gp_amount) || 0), 0);
  const todayGpThb = todayOrders.reduce((s: number, o: any) => s + (Number(o.gp_amount) || 0), 0);
  const totalPlatformFeeThb = orders.reduce((s: number, o: any) => s + (Number(o.platform_fee) || 0) + (Number(o.merchant_platform_fee) || 0), 0);

  const pendingPayments = pendingPaymentsRes.data || [];
  const withdrawals = withdrawalsRes.data || [];
  const pendingWithdrawals = withdrawals.filter((w: any) => w.status === "pending");
  const pendingWithdrawalsTotal = pendingWithdrawals.reduce((s: number, w: any) => s + (Number(w.amount) || 0), 0);
  const expenses = expensesRes.data || [];
  const pendingExpenses = expenses.filter((e: any) => e.status === "pending");
  const pendingExpensesTotal = pendingExpenses.reduce((s: number, e: any) => s + (Number(e.amount) || 0), 0);
  const refunds = refundsRes.data || [];
  const pendingRefunds = refunds.filter((r: any) => r.status === "pending");
  const pendingRefundsTotal = pendingRefunds.reduce((s: number, r: any) => s + (Number(r.amount) || 0), 0);

  const complaints = complaintsRes.data || [];
  const openComplaintsList = complaints.filter((c: any) => c.status !== "resolved" && c.status !== "closed");
  const merchants = merchantsRes.data || [];
  const openMerchants = merchants.filter((m: any) => m.is_open);
  const unverifiedMerchants = merchants.filter((m: any) => !m.is_verified);
  const riders = ridersRes.data || [];
  const onlineRiders = riders.filter((r: any) => r.is_online);
  const unverifiedRiders = riders.filter((r: any) => !r.is_verified);
  const customers = customersRes.data || [];
  const repeatCustomers = customers.filter((c: any) => (Number(c.total_orders) || 0) >= 2).length;

  const reviews = reviewsRes.data || [];
  const avgRating = reviews.length ? Number((reviews.reduce((s: number, r: any) => s + (Number(r.rating) || 0), 0) / reviews.length).toFixed(2)) : 0;
  const lowReviews = reviews.filter((r: any) => Number(r.rating) > 0 && Number(r.rating) <= 3);

  const bans = bansRes.data || [];
  const activeBans = bans.filter((b: any) => b.is_banned);
  const qrProbationBans = bans.filter((b: any) => !b.is_banned && b.cash_restricted);

  const escalations = escRes.data || [];
  const pendingEscalations = escalations.filter((e: any) => e.status === "pending");
  const tasks = tasksRes.data || [];
  const activeTasks = tasks.filter((t: any) => ["queued", "in_progress"].includes(t.status) && !String(t.title || "").startsWith("[Dev "));
  const devHandoffTasks = tasks.filter((t: any) => String(t.title || "").startsWith("[Dev ") && t.status !== "completed");
  const blockedTasks = tasks.filter((t: any) => t.status === "blocked");
  const knowledge = knowledgeRes.data || [];
  const criticalKnowledge = knowledge.filter((k: any) => k.status === "critical");
  const learnings = learningsRes.data || [];
  const agQueue = agQueueRes.data || [];
  const pendingAgQueue = agQueue.filter((q: any) => q.status === "pending" || q.status === "in_progress");

  const learningByDept: Record<DepartmentKey, any[]> = { cto: [], cfo: [], coo: [], cmo: [], cx: [], legal: [] };
  for (const l of learnings) {
    const dk = String(l.dept_key || "") as DepartmentKey;
    if (learningByDept[dk]) learningByDept[dk].push(l);
  }

  const realWorkload = {} as Record<DepartmentKey, DepartmentRealWorkload>;
  for (const dk of ALL_DEPTS) {
    const items: string[] = [];
    if (dk === "coo" && activeOrders.length > 0) {
      items.push(`มีออเดอร์จริงกำลังดำเนินการ ${activeOrders.length} รายการ (รอไรเดอร์ ${unassignedOrders.length})`);
    }
    if (dk === "cfo") {
      if (pendingPayments.length > 0) items.push(`สลิปพร้อมเพย์รอตรวจ ${pendingPayments.length} รายการ`);
      if (pendingWithdrawals.length > 0) items.push(`คำขอถอนเงิน T+1 รอโอน ${pendingWithdrawals.length} รายการ (฿${fmtNum(pendingWithdrawalsTotal)})`);
      if (pendingExpenses.length > 0) items.push(`รายการเบิกจ่ายรอตรวจ ${pendingExpenses.length} รายการ (฿${fmtNum(pendingExpensesTotal)})`);
    }
    if (dk === "cx") {
      if (openComplaintsList.length > 0) items.push(`เรื่องร้องเรียนเปิดค้างจริง ${openComplaintsList.length} เคส`);
      if (pendingRefunds.length > 0) items.push(`คำขอคืนเงินรอพิจารณา ${pendingRefunds.length} รายการ (฿${fmtNum(pendingRefundsTotal)})`);
    }
    if (dk === "legal") {
      if (unverifiedMerchants.length > 0) items.push(`ร้านค้ารอตรวจ KYC จริง ${unverifiedMerchants.length} ร้าน`);
      if (unverifiedRiders.length > 0) items.push(`ไรเดอร์รอตรวจ KYC จริง ${unverifiedRiders.length} คน`);
    }
    const deptTasks = activeTasks.filter((t: any) => t.dept_key === dk);
    for (const t of deptTasks.slice(0, 2)) items.push(`งานคิว: ${t.title}`);

    const myLearnings = learningByDept[dk];
    const latest = myLearnings[0];
    realWorkload[dk] = {
      hasRealWork: items.length > 0,
      realWorkItems: items,
      studyCount: myLearnings.length,
      latestStudyTopic: latest?.topic || undefined,
      latestStudySummary: latest?.summary ? String(latest.summary).slice(0, 200) : undefined,
      latestStudySource: latest?.source_url_or_origin ? String(latest.source_url_or_origin).slice(0, 140) : undefined,
    };
  }

  const snapshot = {
    latencyMs,
    databaseStatus: ordersRes.error ? "Degraded" : "Online (Connected)",
    ordersCount: ordersRes.count || orders.length,
    todayOrdersCount: todayOrders.length,
    deliveredCount: deliveredOrders.length,
    todayDeliveredCount: todayDelivered.length,
    activeOrdersCount: activeOrders.length,
    unassignedOrders: unassignedOrders.length,
    stuckOrdersCount: stuckOrders.length,
    ridersCount: ridersRes.count || riders.length,
    onlineRidersCount: onlineRiders.length,
    unverifiedRidersCount: unverifiedRiders.length,
    merchantsCount: merchantsRes.count || merchants.length,
    openMerchantsCount: openMerchants.length,
    unverifiedMerchantsCount: unverifiedMerchants.length,
    merchantsList: merchants,
    merchantPinsSummary: merchants
      .slice(0, 12)
      .map((m: any) => `${m.shop_name || `#${m.user_id}`}(${m.is_open ? "เปิด" : "ปิด"},${m.is_verified ? "KYCผ่าน" : "รอKYC"})`)
      .join(" | "),
    customersCount: customersRes.count || customers.length,
    repeatCustomersCount: repeatCustomers,
    menusCount: menusRes.count || (menusRes.data || []).length,
    availMenusCount: (menusRes.data || []).filter((m: any) => m.is_available !== false).length,
    reviewsCount: reviewsRes.count || reviews.length,
    avgRating,
    lowReviewsCount: lowReviews.length,
    complaintsCount: complaintsRes.count || complaints.length,
    openComplaints: openComplaintsList.length,
    openComplaintsList,
    totalRevenueThb,
    todayRevenueThb,
    totalGpThb,
    todayGpThb,
    totalPlatformFeeThb,
    pendingPaymentsCount: pendingPayments.length,
    pendingWithdrawalsCount: pendingWithdrawals.length,
    pendingWithdrawalsTotal,
    pendingExpensesCount: pendingExpenses.length,
    pendingExpensesTotal,
    pendingRefundsCount: pendingRefunds.length,
    pendingRefundsTotal,
    activeBansCount: activeBans.length,
    qrProbationCount: qrProbationBans.length,
    pendingEscalationsCount: pendingEscalations.length,
    pendingAntigravityCount: pendingAgQueue.length,
    platformSettings,
    maxRiderJobs,
    ownerBankRaw: sMap.owner_personal_bank_v1 || null,
  };

  return {
    snapshot,
    realWorkload,
    orders,
    activeOrders,
    unassignedOrders,
    stuckOrders,
    pendingPayments,
    pendingWithdrawals,
    pendingExpenses,
    pendingRefunds,
    openComplaintsList,
    merchants,
    unverifiedMerchants,
    riders,
    onlineRiders,
    unverifiedRiders,
    reviews,
    lowReviews,
    activeBans,
    qrProbationBans,
    zones: zonesRes.data || [],
    pricingTiers: pricingRes.data || [],
    gpTiers: gpRes.data || [],
    escalations,
    pendingEscalations,
    tasks,
    activeTasks,
    devHandoffTasks,
    blockedTasks,
    knowledge,
    criticalKnowledge,
    learnings,
    learningByDept,
    agQueue,
    pendingAgQueue,
    recentAudits: auditRes.data || [],
  };
}

function detectSystemAnomalies(intel: Awaited<ReturnType<typeof fetchLiveSystemIntelligence>>): SystemAnomaly[] {
  const s = intel.snapshot;
  const anomalies: SystemAnomaly[] = [];

  if (intel.stuckOrders.length > 0) {
    anomalies.push({
      key: "stuck_unassigned_orders",
      severity: "critical",
      deptKey: "coo",
      title: `ออเดอร์ค้างไม่มีไรเดอร์รับเกิน 15 นาที (${intel.stuckOrders.length} รายการ)`,
      detail: intel.stuckOrders.slice(0, 3).map((o: any) => `#${o.order_no || o.id} (฿${fmtNum(o.total_amount)})`).join(", "),
      impact: "ลูกค้าอาจยกเลิกออเดอร์และเสียความเชื่อมั่นในพื้นที่ อ.ศรีธาตุ–อ.ท่าคันโท",
      proposedAction: "โทรตามไรเดอร์ออนไลน์ในพื้นที่รับงานทันที หรือเพิ่มจำนวนไรเดอร์สำรองช่วงพีค",
    });
  }
  if (intel.pendingPayments.length > 0) {
    anomalies.push({
      key: "pending_payment_slips",
      severity: "critical",
      deptKey: "cfo",
      title: `สลิปพร้อมเพย์รอตรวจสอบ (${intel.pendingPayments.length} รายการ)`,
      detail: intel.pendingPayments.slice(0, 3).map((p: any) => `ออเดอร์ #${p.order_id} (฿${fmtNum(p.amount)})`).join(", "),
      impact: "ออเดอร์ค้างสถานะรอตรวจเงิน ร้านค้ายังเริ่มทำอาหารไม่ได้",
      proposedAction: "ตรวจสอบและอนุมัติสลิปในหน้า Admin → ตรวจสอบสลิปทันที",
    });
  }
  if (intel.openComplaintsList.length > 0) {
    anomalies.push({
      key: "open_complaints",
      severity: "critical",
      deptKey: "cx",
      title: `เรื่องร้องเรียนเปิดค้าง (${intel.openComplaintsList.length} เคส)`,
      detail: intel.openComplaintsList.slice(0, 3).map((c: any) => `#${c.id} ${c.subject}`).join(" | "),
      impact: "ลูกค้า/ไรเดอร์รอคำตอบ เสี่ยงรีวิวต่ำและการบอกต่อเชิงลบในอำเภอ",
      proposedAction: "เปิดแท็บเคสร้องเรียนเพื่อตอบกลับและปิดเคสภายใน SLA",
    });
  }
  if (intel.pendingWithdrawals.length > 0 || intel.pendingRefunds.length > 0) {
    anomalies.push({
      key: "pending_payouts_refunds",
      severity: "warning",
      deptKey: "cfo",
      title: `ยอดรอโอน T+1 (${intel.pendingWithdrawals.length} ถอนเงิน ฿${fmtNum(s.pendingWithdrawalsTotal)} | ${intel.pendingRefunds.length} คืนเงิน ฿${fmtNum(s.pendingRefundsTotal)})`,
      detail: "รายการการเงินค้างรออนุมัติโอนออก",
      impact: "พาร์ทเนอร์ร้านค้า/ไรเดอร์รอรับเงินตามรอบ T+1",
      proposedAction: "ตรวจกระทบยอดและโอนตามคิว T+1 ในหน้าการเงินแอดมิน",
    });
  }
  if (intel.unverifiedMerchants.length > 0 || intel.unverifiedRiders.length > 0) {
    anomalies.push({
      key: "pending_kyc",
      severity: "warning",
      deptKey: "legal",
      title: `พาร์ทเนอร์รอตรวจ KYC (${intel.unverifiedMerchants.length} ร้าน, ${intel.unverifiedRiders.length} ไรเดอร์)`,
      detail: `ร้านรอตรวจ: ${intel.unverifiedMerchants.slice(0, 3).map((m: any) => m.shop_name || `#${m.user_id}`).join(", ") || "-"}`,
      impact: "ร้านค้า/ไรเดอร์ใหม่ยังเปิดรับงานจริงไม่ได้ เสียโอกาสขยายซัพพลาย",
      proposedAction: "ตรวจบัตร ปชช./ใบขับขี่/สมุดธนาคารและกดอนุมัติในหน้า Admin → ตรวจสมัคร",
    });
  }
  if (s.ridersCount > 0 && s.onlineRidersCount === 0) {
    anomalies.push({
      key: "zero_online_riders",
      severity: "warning",
      deptKey: "coo",
      title: `ไม่มีไรเดอร์ออนไลน์ในขณะนี้ (0/${s.ridersCount} คน)`,
      detail: "ไรเดอร์ทั้งหมดอยู่ในสถานะออฟไลน์",
      impact: "หากมีลูกค้ากดสั่งอาหารตอนนี้จะไม่มีไรเดอร์รับงาน",
      proposedAction: "เตรียมความพร้อมไรเดอร์ให้เปิดออนไลน์ก่อนช่วงเปิดตลาดจริง",
    });
  }
  if (intel.criticalKnowledge.length > 0) {
    anomalies.push({
      key: "play_store_p0_blockers",
      severity: "critical",
      deptKey: "cto",
      title: `รายการ P0 ค้างปิดก่อนขึ้น Google Play Store ธ.ค. 2569 (${intel.criticalKnowledge.length} หมวด)`,
      detail: intel.criticalKnowledge.map((k: any) => `[${String(k.owner_dept).toUpperCase()}] ${k.title}`).join(" | "),
      impact: "อาจถูก Google Play ปฏิเสธแอป (Reject) หากยังไม่ปิดเงื่อนไข Security/PDPA/Account Deletion",
      proposedAction: "สั่ง Antigravity ไล่ปิดรายการ P0 ทีละข้อให้ครบก่อนยื่นขึ้น Store",
    });
  }

  return anomalies;
}

type CeoIntent =
  | "approvals"
  | "play_store"
  | "daily_kpi"
  | "problems_alerts"
  | "learnings_research"
  | "antigravity_bridge"
  | "action_setting"
  | "dept_report";

function classifyCeoIntent(instruction: string): { intent: CeoIntent; needsAntigravity: boolean } {
  const q = instruction.toLowerCase();

  const explicitAntigravity = /antigravity|แอนตี้กราวิตี้|แก้โค้ด|เขียนโค้ด|สร้างหน้าจอ|สร้างฟีเจอร์|เพิ่มฟีเจอร์|ปรับ\s*ui|ดีบัก|debug|deploy|build\s*apk|eas\s*build|อัปขึ้นสโตร์|ลงมือแก้|ส่งให้ทีมพัฒนา/.test(q);
  if (explicitAntigravity) return { intent: "antigravity_bridge", needsAntigravity: true };

  if (/อนุมัติ|ค้างตรวจ|รออนุมัติ|รอตรวจ|kyc|สลิป|escalation/.test(q)) {
    return { intent: "approvals", needsAntigravity: false };
  }
  if (/play\s*store|สโตร์|บล็อกเกอร์|blocker|p0|ความพร้อม|พร้อมเปิด|pdpa|etda|ลบบัญชี/.test(q)) {
    return { intent: "play_store", needsAntigravity: false };
  }
  if (/ปรับ\s*gp|เปลี่ยน\s*gp|ปรับค่าบริการ|ปรับค่าระบบ|ปรับโควตา|โบรชัวร์|โปสเตอร์|แบนเนอร์|ใบปลิว|brochure/.test(q)) {
    return { intent: "action_setting", needsAntigravity: false };
  }
  if (/ปัญหา|ผิดปกติ|บั๊ก|ค้าง|แจ้งเตือน|ความเสี่ยง|จุดอ่อน|ช่องโหว่|ร้องเรียน|แบน/.test(q)) {
    return { intent: "problems_alerts", needsAntigravity: false };
  }
  if (/สรุปยอด|ตัวเลข|วันนี้|รายได้|กำไร|การเงิน|gmv|ยอดขาย|ยอดเข้า|ยอดจบงาน|ถอนเงิน|ราคา|ค่าส่ง/.test(q)) {
    return { intent: "daily_kpi", needsAntigravity: false };
  }
  if (/ค้นหา|วิจัย|ข่าว|เทรนด์|คู่แข่ง|เจ้าใหญ่|ศึกษา|grab|lineman|line man|meituan|doordash/.test(q)) {
    return { intent: "learnings_research", needsAntigravity: false };
  }

  return { intent: "dept_report", needsAntigravity: false };
}

async function enqueueAntigravityCommand(p: {
  db: ReturnType<typeof createClient>;
  deptKey: DepartmentKey;
  commandText: string;
  intent: string;
  nativeSummary: string;
  contextSnapshot: Record<string, unknown>;
}) {
  const { db, deptKey, commandText, intent, nativeSummary, contextSnapshot } = p;
  const meta = DEPT_META[deptKey];
  const tenMinAgo = new Date(Date.now() - 10 * 60 * 1000).toISOString();
  const { data: dup } = await db
    .from("hq_antigravity_queue")
    .select("id")
    .eq("status", "pending")
    .eq("command_text", commandText)
    .gte("created_at", tenMinAgo)
    .limit(1)
    .maybeSingle();

  if (dup?.id) return { id: dup.id, created: false };

  const id = `ag-${deptKey}-${Date.now()}`;
  await db.from("hq_antigravity_queue").insert({
    id,
    dept_key: deptKey,
    dept_name: meta.name,
    command_text: commandText,
    intent_detected: intent,
    native_reply_summary: nativeSummary.slice(0, 400),
    context_snapshot: contextSnapshot,
    status: "pending",
    actions_taken: [],
  });
  return { id, created: true };
}

function buildDepartmentNativeReport(
  deptKey: DepartmentKey,
  intel: Awaited<ReturnType<typeof fetchLiveSystemIntelligence>>,
  anomalies: SystemAnomaly[],
  isCompactMeeting: boolean
): { replyText: string; spokenText: string; resultSummary: string; executionPlan: string[] } {
  const meta = DEPT_META[deptKey];
  const s = intel.snapshot;
  const w = intel.realWorkload[deptKey];
  const myAnomalies = anomalies.filter((a) => a.deptKey === deptKey);
  const latestLearn = intel.learningByDept[deptKey]?.[0];
  const curGp = Number(s.platformSettings.gp_tier_1_percent ?? 5);
  const curFee = Number(s.platformSettings.customer_fee_amount ?? 2);

  const studyLine = latestLearn
    ? `📚 ศึกษาออนไลน์ล่าสุด (${w.studyCount} เรื่อง): "${latestLearn.topic}" → ${String(latestLearn.actionable_takeaways || latestLearn.summary || "").slice(0, 120)}`
    : `📚 สะสมคลังความรู้แล้ว ${w.studyCount} เรื่อง (พร้อมดึงข่าวเจ้าใหญ่อัตโนมัติ)`;

  let lines: string[] = [];
  let spoken = "";
  let plan: string[] = [];

  if (deptKey === "cto") {
    const p0Titles = intel.criticalKnowledge.map((k: any) => k.title).join(" | ") || "ไม่มีรายการวิกฤตค้าง";
    lines = [
      `1) สถานะระบบจริง (Supabase Live): DB ${s.databaseStatus} (${s.latencyMs}ms) | สมอง Native Brain (0฿ ไม่พึ่ง Gemini) ทำงานสมบูรณ์ | คิว Antigravity รอทำ ${s.pendingAntigravityCount} งาน`,
      w.hasRealWork ? `• งานคิวฝ่าย CTO: ${w.realWorkItems.join(" | ")}` : `• หน้างานเทคนิคค้าง: 0 งาน (ระบบเสถียรดี)`,
      `2) บล็อกเกอร์ Play Store (ธ.ค. 2569): พบ ${intel.criticalKnowledge.length} หมวด P0 — ${p0Titles.slice(0, 150)}`,
      `3) แนวทางต่อ: สั่ง "ส่งให้ Antigravity ปิด P0" เพื่อไล่ตรวจโค้ดจริงและเตรียม Build APK ขึ้น Play Store${meta.politeEnd}`,
      ...(isCompactMeeting ? [] : [studyLine]),
    ];
    spoken = `คุณก้องภพ ฝ่ายเทคโนโลยีรายงานครับ ระบบฐานข้อมูลออนไลน์ปกติความหน่วง ${s.latencyMs} มิลลิวินาที ทำงานด้วยสมองเนทีฟฟรี 0 บาท มีรายการบล็อกเกอร์เพลย์สโตร์สำคัญ ${intel.criticalKnowledge.length} หมวด และคิวแอนตี้กราวิตี้ ${s.pendingAntigravityCount} งานครับ`;
    plan = ["ตรวจสอบสุขภาพ Supabase DB & Latency", "ติดตามรายการ P0 Play Store ธ.ค. 2569", "ประสานงานผ่าน Antigravity Command Bridge"];
  } else if (deptKey === "cfo") {
    lines = [
      `1) ตัวเลขการเงินสดจริง: ออเดอร์วันนี้ ${s.todayOrdersCount} (สะสม ${s.ordersCount}) | GMV วันนี้ ฿${fmtNum(s.todayRevenueThb)} (สะสม ฿${fmtNum(s.totalRevenueThb)}) | GP รวม ฿${fmtNum(s.totalGpThb)}`,
      `• คิวรอตรวจจริง: สลิปพร้อมเพย์ ${s.pendingPaymentsCount} | คำขอถอน T+1 ${s.pendingWithdrawalsCount} รายการ (฿${fmtNum(s.pendingWithdrawalsTotal)}) | รายจ่ายรอตรวจ ${s.pendingExpensesCount}`,
      `2) ค่าตั้งต้นระบบ: ส่งอาหารเริ่ม 15฿ (7 ช่วง) | เรียกรถ/Mart/Express มอไซค์ 20฿ / รถยนต์ 35฿ | GP ร้านใหม่ ${curGp}% | ค่าระบบ ${curFee}฿ | ไรเดอร์ 0฿`,
      myAnomalies.length > 0
        ? `3) จุดที่ต้องจัดการทันที: ${myAnomalies[0].title} — ${myAnomalies[0].proposedAction}`
        : `3) สถานะการเงิน: ไม่มีสลิปหรือยอดถอน T+1 ตกค้าง${meta.politeEnd} (พร้อมรับยอดออเดอร์จริงใน อ.ศรีธาตุ–อ.ท่าคันโท)`,
      ...(isCompactMeeting ? [] : [studyLine]),
    ];
    spoken = `คุณพิมพ์ใจ ฝ่ายการเงินรายงานค่ะ วันนี้มีออเดอร์ ${s.todayOrdersCount} รายการ ยอดขายรวมสะสม ${Math.round(s.totalRevenueThb)} บาท สลิปรอตรวจ ${s.pendingPaymentsCount} รายการ และคำขอถอนเงินรอโอน ${s.pendingWithdrawalsCount} รายการค่ะ`;
    plan = ["กระทบยอด GMV/GP และสลิปพร้อมเพย์สด", "คุมรอบถอนเงิน T+1 และเพดานเงินสด ≤ 500฿", "รักษาโครงสร้าง GP 5% และไรเดอร์ 0฿"];
  } else if (deptKey === "coo") {
    const zoneNames = intel.zones.filter((z: any) => z.is_active).map((z: any) => z.name).join(", ") || "อ.ศรีธาตุ, อ.ท่าคันโท";
    lines = [
      `1) สถานะหน้างานจริง (${zoneNames}): ร้านค้า ${s.merchantsCount} ร้าน (เปิดขาย ${s.openMerchantsCount}) | ไรเดอร์ ${s.ridersCount} คน (ออนไลน์ ${s.onlineRidersCount}) | โควตา ≤ ${s.maxRiderJobs} งาน/คน`,
      `• ออเดอร์กำลังดำเนินการ: ${s.activeOrdersCount} รายการ (รอไรเดอร์ ${s.unassignedOrders}, ค้างเกิน 15 นาที ${s.stuckOrdersCount})`,
      s.onlineRidersCount === 0
        ? `2) ความเสี่ยงหน้างาน: ตอนนี้ยังไม่มีไรเดอร์เปิดออนไลน์ (0/${s.ridersCount}) — หากมีออเดอร์เข้าจริงจะค้างรอจับคู่ ควรเตรียมไรเดอร์สแตนด์บายช่วงมื้อเที่ยง/เย็น`
        : `2) ความพร้อมหน้างาน: มีไรเดอร์ออนไลน์พร้อมรับงาน ${s.onlineRidersCount} คน ในโซน ${zoneNames}`,
      ...(isCompactMeeting ? [] : [studyLine]),
    ];
    spoken = `คุณธีรพงษ์ ฝ่ายปฏิบัติการรายงานครับ ตอนนี้มีร้านค้า ${s.merchantsCount} ร้าน เปิดขาย ${s.openMerchantsCount} ร้าน ไรเดอร์ออนไลน์ ${s.onlineRidersCount} จาก ${s.ridersCount} คน และมีออเดอร์กำลังส่งอยู่ ${s.activeOrdersCount} รายการครับ`;
    plan = ["มอนิเตอร์คิวออเดอร์และไรเดอร์ออนไลน์แบบเรียลไทม์", "คุมกฎโควตาไม่เกิน 3 งานและรูปยืนยันส่งงาน", "เตรียมกำลังไรเดอร์พื้นที่ อ.ศรีธาตุ–อ.ท่าคันโท"];
  } else if (deptKey === "cmo") {
    lines = [
      `1) ฐานตลาดจริง อ.ศรีธาตุ–อ.ท่าคันโท: ลูกค้า ${s.customersCount} คน (สั่งซ้ำ ≥2 ครั้ง: ${s.repeatCustomersCount}) | ร้านค้า ${s.merchantsCount} ร้าน | เมนูพร้อมขาย ${s.availMenusCount}/${s.menusCount} รายการ`,
      `2) จุดขายหลัก (ไม่แจกโค้ด/ไม่ส่งฟรี): GP ร้านใหม่ ${curGp}%, ไรเดอร์รับเต็ม 100% (0฿), ค่าส่งอาหารเริ่ม 15฿ และเหรียญ DUMRI จำกัด 1 ล้านเหรียญ`,
      s.merchantsCount < 5
        ? `3) โอกาสเร่งด่วน: ฐานร้านค้ายังมี ${s.merchantsCount} ร้าน ควรเร่งชวนร้านแม่เหล็กในตลาดศรีธาตุและท่าคันโทเพิ่มให้ครบ 10–15 ร้านก่อนเปิดเต็มรูปแบบ (สั่ง "ออกแบบโบรชัวร์" ได้ทันที${meta.politeEnd})`
        : `3) แนวทางตลาด: เดินหน้าสื่อสารปากต่อปากและป้ายหน้าร้านพาร์ทเนอร์เพื่อดันยอดสั่งใช้ประจำทุกวัน${meta.politeEnd}`,
      ...(isCompactMeeting ? [] : [studyLine]),
    ];
    spoken = `คุณศศิธร ฝ่ายการตลาดรายงานค่ะ ตอนนี้มีฐานลูกค้า ${s.customersCount} คน ร้านค้า ${s.merchantsCount} ร้าน เมนูพร้อมขาย ${s.availMenusCount} รายการ ชูจุดขายจีพี 5 เปอร์เซ็นต์และไรเดอร์ไม่หักค่าระบบค่ะ`;
    plan = ["ขยายร้านค้าแม่เหล็ก อ.ศรีธาตุ–อ.ท่าคันโท", "สื่อสารจุดขาย GP 5% และเหรียญ DUMRI", "สร้างยอดสั่งซ้ำแบบไม่เผาเงินโปรโมชัน"];
  } else if (deptKey === "cx") {
    lines = [
      `1) สถานะบริการจริง: เคสร้องเรียนเปิดค้าง ${s.openComplaints}/${s.complaintsCount} | คำขอคืนเงินรอพิจารณา ${s.pendingRefundsCount} (฿${fmtNum(s.pendingRefundsTotal)}) | รีวิวเฉลี่ย ${s.avgRating || "-"}★ (${s.reviewsCount} รีวิว, ≤3★: ${s.lowReviewsCount})`,
      `• บัญชีดำ/ป้องกันเทงาน: แบนอยู่ ${s.activeBansCount} เบอร์ | ปลดแบนแบบบังคับพร้อมเพย์ QR ${s.qrProbationCount} เบอร์`,
      s.openComplaints > 0
        ? `2) เคสด่วนที่ต้องดูแล: ${intel.openComplaintsList.slice(0, 2).map((c: any) => `#${c.id} ${c.subject}`).join(" | ")}`
        : `2) สถานะหน้างาน: ยังไม่มีเรื่องร้องเรียนเปิดค้างจริง (0 เคส) — พร้อมรับมือเคสลูกค้าไม่รับของ (โทร 3 สาย+รอ 10 นาทีเช็ก GPS) และ Mart 24 ชม.${meta.politeEnd}`,
      ...(isCompactMeeting ? [] : [studyLine]),
    ];
    spoken = `คุณวาสนา ฝ่ายบริการลูกค้าและไรเดอร์รายงานค่ะ ตอนนี้มีเรื่องร้องเรียนเปิดค้าง ${s.openComplaints} เคส คำขอคืนเงินรอตรวจ ${s.pendingRefundsCount} รายการ และเบอร์ถูกแบนอยู่ ${s.activeBansCount} เบอร์ค่ะ`;
    plan = ["คัดกรองและตอบเรื่องร้องเรียนทันที", "บังคับใช้เกณฑ์โทร 3 สายรอ 10 นาทีและปลดแบน QR Probation", "ติดตามรีวิว ≤ 3 ดาวเพื่อแก้ปัญหาต้นเหตุ"];
  } else {
    const legalP0 = intel.criticalKnowledge.filter((k: any) => k.owner_dept === "legal");
    lines = [
      `1) สถานะ KYC & กฎหมายจริง: ร้านค้ารอตรวจ KYC ${s.unverifiedMerchantsCount}/${s.merchantsCount} | ไรเดอร์รอตรวจ KYC ${s.unverifiedRidersCount}/${s.ridersCount} | บันทึก Audit ล่าสุด ${intel.recentAudits.length} รายการ`,
      `2) เงื่อนไขกฎหมาย Play Store/PDPA/ETDA: มี ${legalP0.length} รายการ P0 — ${legalP0.map((k: any) => k.summary).join(" ").slice(0, 160) || "ครบตามเกณฑ์เบื้องต้น"}`,
      `3) จุดเฝ้าระวัง: คุมคำสื่อสารเหรียญ DUMRI ให้เป็นส่วนลด/สิทธิพิเศษเท่านั้น (ห้ามระบุว่าเป็นหุ้น) และเก็บ Audit Log การปลดแบนทุกครั้ง${meta.politeEnd}`,
      ...(isCompactMeeting ? [] : [studyLine]),
    ];
    spoken = `ทนายกฤษดา ฝ่ายกฎหมายรายงานครับ ตอนนี้มีร้านค้ารอตรวจเอกสาร ${s.unverifiedMerchantsCount} ร้าน ไรเดอร์รอตรวจ ${s.unverifiedRidersCount} คน และรายการกฎหมายเพลย์สโตร์สำคัญ ${legalP0.length} รายการที่ต้องปิดก่อนธันวาคมนี้ครับ`;
    plan = ["ตรวจเอกสาร KYC ร้านค้าและไรเดอร์", "ปิดเกณฑ์ PDPA/Account Deletion/ETDA ก่อนขึ้น Play Store", "กำกับข้อความเหรียญ DUMRI และ Audit Log"];
  }

  const replyText = lines.join("\n");
  return {
    replyText,
    spokenText: cleanSpeech(spoken),
    resultSummary: lines[0].slice(0, 220),
    executionPlan: plan,
  };
}

async function executeNativeTask(p: {
  db: ReturnType<typeof createClient>;
  deptKey: DepartmentKey;
  instruction: string;
  title?: string;
  existingTaskId?: string;
  meetingContext?: "normal" | "meeting" | "round_table" | "remaining" | "multi";
}) {
  const { db, deptKey, instruction } = p;
  const meta = DEPT_META[deptKey];
  const taskId = p.existingTaskId || `task-${deptKey}-${Date.now()}`;
  const title = (p.title || instruction).slice(0, 90);
  const query = instruction.toLowerCase();
  const isCompactMeeting = p.meetingContext === "round_table" || p.meetingContext === "remaining" || p.meetingContext === "multi";
  const acknowledgedReply = `${meta.leader} (${meta.name}) วิเคราะห์ข้อมูลสดจาก Supabase ทันที${meta.politeEnd}`;

  const intel = await fetchLiveSystemIntelligence(db);
  const anomalies = detectSystemAnomalies(intel);
  const s = intel.snapshot;
  const curGp = Number(s.platformSettings.gp_tier_1_percent ?? 5);
  const curFee = Number(s.platformSettings.customer_fee_amount ?? 2);

  const actionsExecuted = [`ดึงข้อมูลสดจริงจาก Supabase (${s.latencyMs}ms • 0฿ ไม่พึ่ง Gemini)`];
  let executionPlan: string[] = [];
  let taskStatus: "completed" | "blocked" | "needs_ceo_approval" = "completed";
  let blockers = "";
  let realChangesApplied: Record<string, any> | undefined;
  let hasEscalatedQuestion = false;
  let deliverableSvg: string | undefined;
  let deliverableTitle: string | undefined;
  let sources: Array<{ title: string; url: string }> = [];
  let antigravityQueuedId: string | null = null;
  let replyText = "";
  let spokenText = "";
  let resultSummary = "";

  // 1) Hard Iron-Rule Guardrails (always enforced!)
  if ((query.includes("หัก") || query.includes("เก็บ")) && query.includes("ไรเดอร์") && !query.includes("0")) {
    taskStatus = "needs_ceo_approval";
    hasEscalatedQuestion = true;
    blockers = 'ขัดกฎเหล็ก CEO ("ไรเดอร์ 0฿ ค่าระบบ รับเต็ม 100%") ต้องได้รับอนุมัติก่อน';
    await db.from("hq_ceo_escalations").insert({
      id: `esc-rider-${Date.now()}`,
      dept_key: "cfo",
      dept_name: DEPT_META.cfo.name,
      title: `ขออนุมัติงาน ${taskId}: กระทบกฎไรเดอร์ 0 บาท`,
      category: "exceeds_authority",
      description: `คำสั่ง "${instruction}" กระทบนโยบายไรเดอร์ 0฿`,
      proposed_action: "คงนโยบาย 0 บาทจนกว่า CEO อนุมัติ",
      ceo_condition_applied: "ไรเดอร์ 0฿ ค่าระบบ",
      status: "pending",
    });
    actionsExecuted.push("ส่งเรื่องขออนุมัติเข้า hq_ceo_escalations บนคลาวด์แล้ว");
    replyText = `${meta.leader} (${meta.short}) ตรวจสอบกฎเหล็กแล้ว${meta.politeEnd} คำสั่งนี้ขัดกฎ "ไรเดอร์ 0฿ ค่าระบบ รับเต็ม 100%" จึงยังไม่ดำเนินการและส่งเข้าแท็บขออนุมัติ CEO แล้ว${meta.politeEnd}`;
    spokenText = `${meta.leader}ตรวจสอบแล้วขัดกฎเหล็กไรเดอร์ศูนย์บาท จึงส่งขออนุมัติท่านซีอีโอแล้ว${meta.politeEnd}`;
    resultSummary = `รอ CEO อนุมัติ: ${blockers}`;
  } else if ((query.includes("4 งาน") || query.includes("5 งาน") || query.includes("ไม่จำกัด")) && (query.includes("ไรเดอร์") || query.includes("โควตา") || deptKey === "coo")) {
    taskStatus = "needs_ceo_approval";
    hasEscalatedQuestion = true;
    blockers = 'เกินกฎเหล็ก CEO ("ห้ามจ่ายงานไรเดอร์เกิน 3 งาน") จึงส่งขออนุมัติ';
    await db.from("hq_ceo_escalations").insert({
      id: `esc-coo-${Date.now()}`,
      dept_key: "coo",
      dept_name: DEPT_META.coo.name,
      title: `ขออนุมัติงาน ${taskId}: ขยายโควตาเกิน 3 งาน`,
      category: "exceeds_authority",
      description: `คำสั่ง "${instruction}" เกินกฎจำกัด 3 งาน`,
      proposed_action: "คงกฎ 3 งานจนกว่า CEO อนุมัติ",
      ceo_condition_applied: "ห้ามจ่ายงานไรเดอร์เกิน 3 งาน",
      status: "pending",
    });
    actionsExecuted.push("ส่งคำขออนุมัติขยายโควตาเข้า hq_ceo_escalations แล้ว");
    replyText = `${meta.leader} (${meta.short}) ตรวจสอบแล้วคำสั่งนี้เกินกฎเหล็ก "ห้ามจ่ายงานไรเดอร์เกิน 3 งาน" จึงส่งเข้าแท็บขออนุมัติ CEO แล้ว${meta.politeEnd}`;
    spokenText = `${meta.leader}ส่งคำขอขยายโควตาเกินสามงานเข้าแท็บขออนุมัติท่านซีอีโอแล้ว${meta.politeEnd}`;
    resultSummary = `รอ CEO อนุมัติ: ${blockers}`;
  } else {
    const { intent, needsAntigravity } = classifyCeoIntent(instruction);

    if (intent === "approvals") {
      const totalPendingAll =
        s.pendingEscalationsCount +
        s.unverifiedMerchantsCount +
        s.unverifiedRidersCount +
        s.pendingPaymentsCount +
        s.pendingWithdrawalsCount +
        s.pendingRefundsCount +
        s.pendingExpensesCount;

      const escList = intel.pendingEscalations.slice(0, 4).map((e: any) => `• [${String(e.dept_key).toUpperCase()}] ${e.title}`).join("\n");
      const merchList = intel.unverifiedMerchants.slice(0, 3).map((m: any) => m.shop_name || `#${m.user_id}`).join(", ");
      const lines = [
        `📋 สรุปรายการรออนุมัติจริงทั้งหมดในระบบขณะนี้: **${totalPendingAll} รายการ**`,
        `1) ศูนย์ขออนุมัติ CEO (Escalations): ${s.pendingEscalationsCount} รายการ`,
        ...(escList ? [escList] : []),
        `2) ตรวจเอกสาร KYC: ร้านค้ารออนุมัติ ${s.unverifiedMerchantsCount} ร้าน${merchList ? ` (${merchList})` : ""} | ไรเดอร์รออนุมัติ ${s.unverifiedRidersCount} คน`,
        `3) สลิปพร้อมเพย์รอตรวจ: ${s.pendingPaymentsCount} รายการ`,
        `4) การเงินรออนุมัติโอน: ถอนเงิน T+1 ${s.pendingWithdrawalsCount} รายการ (฿${fmtNum(s.pendingWithdrawalsTotal)}) | คืนเงิน ${s.pendingRefundsCount} (฿${fmtNum(s.pendingRefundsTotal)}) | เบิกจ่าย ${s.pendingExpensesCount} (฿${fmtNum(s.pendingExpensesTotal)})`,
        totalPendingAll === 0
          ? `✅ ขณะนี้ไม่มีรายการค้างอนุมัติในฐานข้อมูลเลย${meta.politeEnd} (คิว Antigravity รอทำ ${s.pendingAntigravityCount} งาน)`
          : `👉 แนะนำตรวจและกดอนุมัติในแท็บ "ตรวจสมัคร" / "การเงิน" / "ขออนุมัติ CEO" ได้เลย${meta.politeEnd}`,
      ];
      replyText = lines.join("\n");
      spokenText =
        totalPendingAll === 0
          ? `${meta.leader}ตรวจสอบข้อมูลสดแล้ว ตอนนี้ไม่มีรายการค้างอนุมัติในระบบเลย${meta.politeEnd}`
          : `${meta.leader}ตรวจสอบแล้วมีรายการรออนุมัติทั้งหมด ${totalPendingAll} รายการ แบ่งเป็นคำขอซีอีโอ ${s.pendingEscalationsCount} ร้านค้ารอตรวจ ${s.unverifiedMerchantsCount} ไรเดอร์ ${s.unverifiedRidersCount} สลิป ${s.pendingPaymentsCount} และรายการถอนเงิน ${s.pendingWithdrawalsCount} รายการ${meta.politeEnd}`;
      resultSummary = `ตรวจคิวรออนุมัติครบ 5 กอง: พบ ${totalPendingAll} รายการ`;
      executionPlan = ["ตรวจ hq_ceo_escalations", "ตรวจ KYC ร้านค้าและไรเดอร์", "ตรวจสลิปพร้อมเพย์และคิวถอนเงิน T+1"];
    } else if (intent === "play_store") {
      const p0List = intel.criticalKnowledge
        .map((k: any, idx: number) => `${idx + 1}. [${String(k.owner_dept).toUpperCase()} • P0] ${k.title}\n   → ${String(k.summary || "").slice(0, 175)}`)
        .join("\n");
      const devList = intel.devHandoffTasks
        .slice(0, 4)
        .map((t: any) => `• [${t.status}] ${t.title}`)
        .join("\n");
      const lines = [
        `📱 รายงานความพร้อมระบบ & บล็อกเกอร์ Google Play Store (เป้าหมาย ธ.ค. 2569) โดย ${meta.leader}:`,
        `• สถานะคลาวด์ Supabase: ${s.databaseStatus} (${s.latencyMs}ms) | Native Brain 0฿ พร้อมใช้งาน 24/7`,
        `• รายการบล็อกเกอร์ P0 จริงในฐานข้อมูล (${intel.criticalKnowledge.length} หมวด):`,
        p0List || "• ไม่มีรายการวิกฤตค้างใน hq_project_knowledge",
        ...(devList ? [`• ใบงานเทคนิคส่งต่อ Antigravity (${intel.devHandoffTasks.length} งาน):\n${devList}`] : []),
        `• คำแนะนำ: หากต้องการให้ Antigravity ลงมือปิดบล็อกเกอร์ข้อไหน พิมพ์สั่ง "ให้ Antigravity แก้..." ได้ทันที${meta.politeEnd}`,
      ];
      replyText = lines.join("\n");
      spokenText = `${meta.leader}รายงานความพร้อมขึ้นกูเกิลเพลย์สโตร์${meta.politeEnd} ระบบคลาวด์ออนไลน์ปกติ พบรายการบล็อกเกอร์พีศูนย์ ${intel.criticalKnowledge.length} หมวดที่ต้องปิดก่อนยื่นตรวจธันวาคมนี้${meta.politeEnd}`;
      resultSummary = `รายงานความพร้อม Play Store: พบ ${intel.criticalKnowledge.length} หมวด P0`;
      executionPlan = ["ตรวจ hq_project_knowledge ระดับ critical", "สรุปใบงาน Dev Handoff ค้าง", "เชื่อม Antigravity ปิดบล็อกเกอร์ P0"];
    } else if (intent === "daily_kpi") {
      const lines = [
        `📊 สรุป 3 ตัวเลขหลัก DUMRI (ข้อมูลสดจาก Supabase เวลา ${thaiTime()}):`,
        `1) ยอดผู้ใช้งานในระบบ: ลูกค้า ${s.customersCount} คน (สั่งซ้ำ ${s.repeatCustomersCount}) | ร้านค้า ${s.merchantsCount} (เปิด ${s.openMerchantsCount}) | ไรเดอร์ ${s.ridersCount} (ออนไลน์ ${s.onlineRidersCount})`,
        `2) ยอดออเดอร์และจบงาน: วันนี้ ${s.todayOrdersCount} ออเดอร์ (จบงาน ${s.todayDeliveredCount}) | สะสมทั้งหมด ${s.ordersCount} (จบงาน ${s.deliveredCount}, กำลังส่ง ${s.activeOrdersCount})`,
        `3) ตัวเลขจำนวนเงิน: GMV วันนี้ ฿${fmtNum(s.todayRevenueThb)} (สะสม ฿${fmtNum(s.totalRevenueThb)}) | GP รวม ฿${fmtNum(s.totalGpThb)} | ค่าระบบรวม ฿${fmtNum(s.totalPlatformFeeThb)} | รอถอน T+1 ฿${fmtNum(s.pendingWithdrawalsTotal)}`,
        `• เรทปัจจุบัน: ส่งอาหารเริ่ม 15฿ (7 ช่วง) | มอไซค์ 20฿ / รถยนต์ 35฿ | GP ${curGp}% | ค่าระบบ ${curFee}฿ | ไรเดอร์ 0฿`,
      ];
      replyText = lines.join("\n");
      spokenText = `${meta.leader}สรุปสามตัวเลขหลักให้${meta.politeEnd} มีลูกค้า ${s.customersCount} คน ร้านค้า ${s.merchantsCount} ร้าน ออเดอร์วันนี้ ${s.todayOrdersCount} รายการ จบงานแล้ว ${s.todayDeliveredCount} รายการ ยอดขายสะสม ${Math.round(s.totalRevenueThb)} บาท และจีพีรวม ${Math.round(s.totalGpThb)} บาท${meta.politeEnd}`;
      resultSummary = `สรุป 3 ตัวเลขหลัก: ลูกค้า ${s.customersCount} • ออเดอร์วันนี้ ${s.todayOrdersCount} • GMV ฿${fmtNum(s.totalRevenueThb)}`;
      executionPlan = ["รวมยอดผู้ใช้งานทุกประเภทบัญชี", "นับออเดอร์วันนี้และจบงานจริง", "คำนวณ GMV/GP/ยอดรอถอน T+1 จาก SQL"];
    } else if (intent === "problems_alerts") {
      if (anomalies.length === 0) {
        replyText = `✅ ${meta.leader} (${meta.short}) ตรวจสอบระบบครบ 7 หมวดแล้ว ไม่พบปัญหาหน้างานผิดปกติ (0 รายการวิกฤต, DB ${s.latencyMs}ms)${meta.politeEnd}`;
        spokenText = `${meta.leader}ตรวจสอบระบบครบทั้งเจ็ดหมวดแล้ว ไม่พบปัญหาผิดปกติในระบบ${meta.politeEnd}`;
        resultSummary = "ตรวจสุขภาพระบบครบ 7 หมวด: ปกติ 100% (0 ปัญหา)";
      } else {
        const list = anomalies
          .map((a, i) => `${i + 1}. ${a.severity === "critical" ? "🔴" : "🟠"} [${a.deptKey.toUpperCase()}] ${a.title}\n   • ผลกระทบ: ${a.impact}\n   • แนวทางแก้: ${a.proposedAction}`)
          .join("\n");
        replyText = `🚨 รายงานตรวจจับปัญหาและความเสี่ยงจริง (${anomalies.length} จุด) โดย ${meta.leader}:\n${list}`;
        spokenText = `${meta.leader}ตรวจพบจุดเสี่ยงในระบบ ${anomalies.length} จุด ได้แก่ ${anomalies.slice(0, 2).map((a) => a.title).join(" และ ")}${meta.politeEnd}`;
        resultSummary = `ตรวจพบจุดเสี่ยงจริง ${anomalies.length} รายการ`;
      }
      executionPlan = ["สแกนออเดอร์ค้าง/สลิป/ร้องเรียน", "ตรวจไรเดอร์ออนไลน์และ KYC", "ตรวจบล็อกเกอร์ Play Store P0"];
    } else if (intent === "learnings_research") {
      const topic = instruction.replace(/^(ค้นหา|วิจัย|ศึกษา|หาข้อมูล)\s*/i, "").trim() || `${meta.short} food delivery Thailand Grab LINE MAN`;
      const web = await liveWebSearch(topic);
      sources = web.sources;
      const summary = web.snippets.length
        ? web.snippets.slice(0, 2).join(" | ")
        : `ตรวจสอบคลังความรู้เดิมของฝ่าย ${meta.short} แล้ว (${intel.realWorkload[deptKey].studyCount} เรื่อง)`;
      if (web.sources.length > 0) {
        await db.from("hq_department_learnings").insert({
          id: `learn-${deptKey}-${Date.now()}`,
          dept_key: deptKey,
          dept_name: meta.name,
          topic: topic.slice(0, 120),
          summary: summary.slice(0, 480),
          key_insights: web.snippets.slice(0, 3),
          actionable_takeaways: `เทียบมาตรฐานเจ้าใหญ่กับกฎ DUMRI (อ.ศรีธาตุ–อ.ท่าคันโท, GP ${curGp}%, ไรเดอร์ 0฿)`,
          source_url_or_origin: web.sources.slice(0, 3).map((x) => `${x.title} (${x.url})`).join(" | "),
          sources: web.sources.slice(0, 5),
          impact_on_dumri: "บันทึกเข้าคลังความรู้กลาง Supabase 0฿",
        });
        actionsExecuted.push(`ดึงข่าว/บทความจริง ${web.sources.length} แหล่งและบันทึกลงคลังความรู้แล้ว`);
      }
      const bullets = web.snippets.length
        ? web.snippets.slice(0, 3).map((sn, i) => `${i + 1}) ${sn}`).join("\n")
        : `• ล่าสุดในคลังความรู้ฝ่าย ${meta.short}: ${intel.learningByDept[deptKey]?.[0]?.topic || "ยังไม่มีรายการเพิ่มเติม"}`;
      replyText = `🔎 ผลค้นคว้าออนไลน์สดเรื่อง "${topic.slice(0, 70)}" โดย ${meta.leader} (0฿ Google News TH + Wikipedia):\n${bullets}${web.sources[0]?.url ? `\n🔗 แหล่งอ้างอิง: ${web.sources[0].url}` : ""}`;
      spokenText = `${meta.leader}ค้นหาข้อมูลออนไลน์จริงเรื่อง ${topic.slice(0, 40)} พบ ${web.sources.length} แหล่งอ้างอิงและบันทึกลงคลังความรู้เรียบร้อยแล้ว${meta.politeEnd}`;
      resultSummary = `ค้นหาข้อมูลออนไลน์จริง (${web.sources.length} แหล่ง): ${topic.slice(0, 60)}`;
      executionPlan = ["ดึงข่าวสด Google News TH & Wikipedia", "สกัดประเด็นเทียบกับกฎ DUMRI", "บันทึกลง hq_department_learnings"];
    } else if (intent === "action_setting") {
      if (/โบรชัวร์|โปสเตอร์|แบนเนอร์|ใบปลิว|brochure/.test(query)) {
        deliverableTitle = "DUMRI ส่งไว อ.ศรีธาตุ–อ.ท่าคันโท คุ้มกว่าทุกแอป";
        deliverableSvg = buildBrochureSvg({
          headline: deliverableTitle,
          subheadline: `อาหารราคาเท่าร้านจริง • ร้านค้า GP ${curGp}% • ไรเดอร์รับเต็ม 100%`,
          bullets: [
            `ร้านค้าเปิดใหม่ GP เพียง ${curGp}% ยุติธรรม ไม่บวกราคาอาหาร`,
            "ไรเดอร์ไม่โดนหักค่าระบบ (0 บาท) รับค่าจัดส่งเต็ม 100%",
            `ค่าบริการลูกค้าเพียง ${curFee} บาท ไม่มีเงื่อนไขแอบแฝง`,
            "ครอบคลุมพื้นที่ อ.ศรีธาตุ (อุดรธานี) และ อ.ท่าคันโท (กาฬสินธุ์)",
          ],
          ctaText: "สมัครร้านค้า/ไรเดอร์ DUMRI อ.ศรีธาตุ–อ.ท่าคันโท วันนี้",
          gpPercent: curGp,
          customerFee: curFee,
        });
        realChangesApplied = { brochure_generated: true, brochure_title: deliverableTitle };
        actionsExecuted.push(`ออกแบบโบรชัวร์ SVG "${deliverableTitle}" เสร็จพร้อมดาวน์โหลด`);
        replyText = `${meta.leader} (${meta.short}) ออกแบบโบรชัวร์ "${deliverableTitle}" เรียบร้อยแล้ว${meta.politeEnd} (GP ${curGp}%, ค่าระบบ ${curFee}฿, ไรเดอร์ 0฿)`;
        spokenText = `${meta.leader}ออกแบบโบรชัวร์สำหรับอำเภอศรีธาตุและท่าคันโทเสร็จเรียบร้อยแล้ว${meta.politeEnd}`;
        resultSummary = `ออกแบบโบรชัวร์ SVG สำเร็จ`;
      } else {
        const gpMatch = instruction.match(/gp\s*(?:เป็น|=)?\s*(\d{1,2})/i);
        const feeMatch = instruction.match(/(?:ค่าบริการ|ค่าระบบ)\s*(?:เป็น|=)?\s*(\d{1,2})/i);
        const jobsMatch = instruction.match(/(?:โควตา|งาน)\s*(?:เป็น|=)?\s*(\d)/i);
        if (gpMatch) {
          const nextGp = Number(gpMatch[1]);
          if (nextGp > 20) {
            taskStatus = "needs_ceo_approval";
            hasEscalatedQuestion = true;
            blockers = `GP ${nextGp}% เกินเพดานอำนาจ CFO (≤ 20%)`;
            await db.from("hq_ceo_escalations").insert({
              id: `esc-gp-${Date.now()}`,
              dept_key: "cfo",
              dept_name: DEPT_META.cfo.name,
              title: `ขออนุมัติปรับ GP เป็น ${nextGp}% (เกินเพดาน 20%)`,
              category: "exceeds_authority",
              description: instruction,
              proposed_action: `คงไว้ที่ ${curGp}% หรืออนุมัติปรับเป็น ${nextGp}%`,
              ceo_condition_applied: "เพดานอำนาจ CFO ≤ 20%",
              status: "pending",
            });
            replyText = `${meta.leader} ส่งคำขอปรับ GP เป็น ${nextGp}% เข้าแท็บขออนุมัติ CEO แล้ว${meta.politeEnd} (เกินเพดาน 20%)`;
          } else {
            const updated = { ...s.platformSettings, gp_percent: nextGp, gp_tier_1_percent: nextGp, updated_at: new Date().toISOString(), updated_by: `${meta.leader} (Native Brain)` };
            await db.from("app_settings").upsert({ key: "platform_finance_settings_v1", value: JSON.stringify(updated), description: "Dumri Cloud Finance Settings", updated_at: new Date().toISOString() });
            realChangesApplied = { synced_to_cloud: true, gp_percent: nextGp };
            actionsExecuted.push(`ปรับ GP เป็น ${nextGp}% ลง Supabase จริงแล้ว`);
            replyText = `${meta.leader} ปรับอัตรา GP เป็น ${nextGp}% ลงฐานข้อมูล Supabase เรียบร้อยแล้ว${meta.politeEnd}`;
          }
          spokenText = cleanSpeech(replyText);
          resultSummary = replyText.slice(0, 200);
        } else if (feeMatch) {
          const nextFee = Number(feeMatch[1]);
          const updated = { ...s.platformSettings, customer_fee_amount: nextFee, customer_fee_enabled: nextFee > 0, updated_at: new Date().toISOString(), updated_by: `${meta.leader} (Native Brain)` };
          await db.from("app_settings").upsert({ key: "platform_finance_settings_v1", value: JSON.stringify(updated), description: "Dumri Cloud Finance Settings", updated_at: new Date().toISOString() });
          realChangesApplied = { synced_to_cloud: true, customer_fee_amount: nextFee };
          actionsExecuted.push(`ปรับค่าบริการลูกค้าเป็น ${nextFee}฿ ลง Supabase จริงแล้ว`);
          replyText = `${meta.leader} ปรับค่าบริการลูกค้าเป็น ${nextFee} บาท ลงฐานข้อมูลเรียบร้อยแล้ว${meta.politeEnd}`;
          spokenText = cleanSpeech(replyText);
          resultSummary = replyText.slice(0, 200);
        } else if (jobsMatch && Number(jobsMatch[1]) >= 1 && Number(jobsMatch[1]) <= 3) {
          const limit = Number(jobsMatch[1]);
          await db.from("app_settings").upsert({ key: "max_rider_jobs", value: String(limit), description: "Max jobs per rider", updated_at: new Date().toISOString() });
          realChangesApplied = { synced_to_cloud: true, max_rider_jobs: limit };
          actionsExecuted.push(`ปรับโควตาไรเดอร์เป็น ≤ ${limit} งานลง Supabase จริงแล้ว`);
          replyText = `${meta.leader} ปรับโควตาสูงสุดของไรเดอร์เป็น ${limit} งานเรียบร้อยแล้ว${meta.politeEnd}`;
          spokenText = cleanSpeech(replyText);
          resultSummary = replyText.slice(0, 200);
        } else {
          const rep = buildDepartmentNativeReport(deptKey, intel, anomalies, isCompactMeeting);
          replyText = rep.replyText;
          spokenText = rep.spokenText;
          resultSummary = rep.resultSummary;
          executionPlan = rep.executionPlan;
        }
      }
    } else if (intent === "antigravity_bridge" || needsAntigravity) {
      const rep = buildDepartmentNativeReport(deptKey, intel, anomalies, true);
      const qRes = await enqueueAntigravityCommand({
        db,
        deptKey,
        commandText: instruction,
        intent: "antigravity_code_or_deep_task",
        nativeSummary: rep.resultSummary,
        contextSnapshot: {
          ordersCount: s.ordersCount,
          activeOrdersCount: s.activeOrdersCount,
          openComplaints: s.openComplaints,
          criticalP0Count: intel.criticalKnowledge.length,
          latencyMs: s.latencyMs,
        },
      });
      antigravityQueuedId = qRes.id;
      actionsExecuted.push(`ส่งคิวงานเข้า Antigravity Bridge (${qRes.id}) เรียบร้อยแล้ว`);
      realChangesApplied = { antigravity_queue_id: qRes.id };
      replyText = `🤖 ${meta.leader} (${meta.short}) บันทึกคำสั่ง "${instruction.slice(0, 80)}" เข้าคิว **Antigravity Command Bridge (#${qRes.id})** แล้ว${meta.politeEnd}\n${rep.replyText}\n📌 เมื่อคุณพิมพ์ "ตรวจงาน HQ" ในแชต Antigravity ระบบจะดึงคิวนี้ไปลงมือแก้โค้ด/วิเคราะห์จริงและส่งคำตอบเด้งกลับมาที่ห้องนี้ทันที${meta.politeEnd}`;
      spokenText = `${meta.leader}ส่งคำสั่งเข้าคิวแอนตี้กราวิตี้บริดจ์เรียบร้อยแล้ว และแนบสถานะข้อมูลสดจากฐานข้อมูลให้ทันที${meta.politeEnd}`;
      resultSummary = `ส่งต่อเข้า Antigravity Queue (${qRes.id})`;
      executionPlan = ["สรุปสถานะสดจาก Supabase", "ส่งคิวเข้า public.hq_antigravity_queue", "รอ Antigravity ลงมือและรายงานผลกลับเรียลไทม์"];
    } else {
      const rep = buildDepartmentNativeReport(deptKey, intel, anomalies, isCompactMeeting);
      replyText = rep.replyText;
      spokenText = rep.spokenText;
      resultSummary = rep.resultSummary;
      executionPlan = rep.executionPlan;
    }
  }

  await db.from("hq_tasks").upsert({
    id: taskId,
    dept_key: deptKey,
    dept_name: meta.name,
    title,
    instruction,
    status: taskStatus,
    acknowledged_reply: acknowledgedReply,
    execution_plan: executionPlan,
    actions_executed: actionsExecuted,
    result_summary: resultSummary || replyText.slice(0, 240),
    blockers,
    deliverable_svg: deliverableSvg || null,
    deliverable_title: deliverableTitle || null,
    sources,
    ai_model: ENGINE_MODEL_ID,
    started_at: new Date().toISOString(),
    completed_at: new Date().toISOString(),
  });

  await db.from("hq_ceo_directives").insert({
    id: `dir-${Date.now()}-${Math.floor(Math.random() * 99)}`,
    dept_key: deptKey,
    dept_name: meta.name,
    command_text: instruction,
    action_taken: (resultSummary || replyText).slice(0, 240),
    reply_text: replyText,
    spoken_text: spokenText,
    real_changes_applied: realChangesApplied || null,
    status: hasEscalatedQuestion ? "escalated_to_ceo" : "executed",
    ai_model: ENGINE_MODEL_ID,
  });

  return {
    ok: true,
    taskId,
    deptKey,
    taskStatus,
    acknowledgedReply,
    executionPlan,
    actionsExecuted,
    autonomousActionsApplied: actionsExecuted.slice(1),
    delegatedTo: [],
    resultSummary: resultSummary || replyText.slice(0, 240),
    blockers,
    replyText,
    spokenText,
    actionTaken: resultSummary || replyText.slice(0, 240),
    realChangesApplied,
    isRealActionExecuted: taskStatus === "completed",
    hasEscalatedQuestion,
    hasGeminiApiKey: false,
    usesExternalLlm: false,
    engineMode: ENGINE_MODEL_ID,
    aiModel: ENGINE_MODEL_ID,
    antigravityQueued: Boolean(antigravityQueuedId),
    antigravityQueueId: antigravityQueuedId || undefined,
    sources,
    brochureSvg: deliverableSvg,
    brochureTitle: deliverableTitle,
  };
}

async function runOnlineSelfStudy(p: {
  db: ReturnType<typeof createClient>;
  deptKey?: DepartmentKey;
  forceManual?: boolean;
}) {
  const { db } = p;
  const intel = await fetchLiveSystemIntelligence(db);
  const todayStartIso = bkkTodayStartUtcIso();

  let studiedTodayByDept = new Set<string>();
  if (!p.forceManual) {
    const { data: todayRows } = await db
      .from("hq_department_learnings")
      .select("dept_key")
      .gte("created_at", todayStartIso)
      .limit(100);
    studiedTodayByDept = new Set((todayRows || []).map((r: any) => String(r.dept_key || "")));
  }

  let targetDept: DepartmentKey | undefined = p.deptKey;
  if (!p.forceManual) {
    if (targetDept && studiedTodayByDept.has(targetDept)) {
      return {
        ok: true,
        skippedDailyCap: true,
        deptKey: targetDept,
        message: `ฝ่าย ${DEPT_META[targetDept].short} ศึกษาออนไลน์ครบโควตาวันนี้แล้ว (1 เรื่อง/แผนก/วัน)`,
      };
    }
    if (!targetDept) {
      const eligibleIdle = ALL_DEPTS.filter((dk) => !intel.realWorkload[dk].hasRealWork && !studiedTodayByDept.has(dk));
      const eligibleAny = ALL_DEPTS.filter((dk) => !studiedTodayByDept.has(dk));
      const pool = eligibleIdle.length > 0 ? eligibleIdle : eligibleAny;
      if (pool.length === 0) {
        return {
          ok: true,
          skippedDailyCap: true,
          message: "ทั้ง 6 ฝ่ายศึกษาออนไลน์ครบโควตาวันนี้แล้ว (แผนกละ 1 เรื่อง/วัน)",
        };
      }
      pool.sort((a, b) => intel.realWorkload[a].studyCount - intel.realWorkload[b].studyCount);
      targetDept = pool[0];
    }
  } else if (!targetDept) {
    const idleDepts = ALL_DEPTS.filter((dk) => !intel.realWorkload[dk].hasRealWork);
    const pool = idleDepts.length > 0 ? idleDepts : ALL_DEPTS;
    pool.sort((a, b) => intel.realWorkload[a].studyCount - intel.realWorkload[b].studyCount);
    targetDept = pool[0];
  }

  const meta = DEPT_META[targetDept];
  const studiedTopics = new Set((intel.learningByDept[targetDept] || []).map((r: any) => String(r.topic || "").toLowerCase()));
  const curriculum = SELF_STUDY_CURRICULUM[targetDept];
  let chosen = curriculum.find((c) => !studiedTopics.has(c.topic.toLowerCase()));
  if (!chosen) {
    const base = curriculum[(intel.learningByDept[targetDept]?.length || 0) % curriculum.length];
    const nowTag = new Date().toLocaleDateString("th-TH", { timeZone: "Asia/Bangkok", month: "short", year: "2-digit" });
    chosen = { ...base, topic: `${base.topic} (อัปเดต ${nowTag})`, query: `${base.query} 2026` };
  }

  // 100% Free Native Live Web Research (Google News TH RSS + Wikipedia TH — Zero Gemini!)
  const liveWeb = await liveWebSearch(chosen.query);
  const sources = liveWeb.sources.slice(0, 5);
  const summary = liveWeb.snippets.length
    ? `ศึกษาข้อมูลออนไลน์จริงจาก ${chosen.giant} เรื่อง "${chosen.topic}": ${liveWeb.snippets[0].slice(0, 240)}`
    : `ศึกษาแนวทางมาตรฐาน ${chosen.giant} เรื่อง "${chosen.topic}" สำหรับยกระดับฝ่าย ${meta.short}`;
  const keyInsights = liveWeb.snippets.length ? liveWeb.snippets.slice(0, 3) : [chosen.takeaway];
  const actionableTakeaways = chosen.takeaway;
  const impactOnDumri = `ยกระดับมาตรฐานฝ่าย ${meta.short} สำหรับพื้นที่ อ.ศรีธาตุ–อ.ท่าคันโท ภายใต้ GP 5% และไรเดอร์ 0฿`;
  const bubbleSummary = `ตอนนี้ยังไม่มีงานหน้างานเข้าฝ่าย ${meta.short} ${meta.politeEnd} เลยค้นคว้าออนไลน์เรื่อง "${chosen.topic}" (${chosen.giant}) เก็บลงคลังความรู้ไว้แล้ว${meta.politeEnd}`;
  const sourceUrlOrOrigin = sources.length
    ? sources.slice(0, 3).map((s) => `${s.title} (${s.url})`).join(" | ")
    : `Native Live Web Research (${chosen.giant})`;

  const ts = Date.now();
  await db.from("hq_department_learnings").insert({
    id: `study-${targetDept}-${ts}`,
    dept_key: targetDept,
    dept_name: meta.name,
    topic: chosen.topic,
    summary,
    key_insights: keyInsights,
    actionable_takeaways: actionableTakeaways,
    source_url_or_origin: sourceUrlOrOrigin,
    sources,
    impact_on_dumri: impactOnDumri,
    proposed_ceo_question: null,
  });

  await db.from("hq_autopilot_logs").insert({
    id: `study-log-${targetDept}-${ts}`,
    dept_key: targetDept,
    dept_name: meta.name,
    role_title: meta.roleTitle,
    action_title: `📚 ศึกษาออนไลน์ฟรี (${chosen.giant}): ${chosen.topic.slice(0, 72)}`,
    details: `${summary.slice(0, 220)}${sources[0]?.url ? ` | ${sources[0].url}` : ""}`,
    tier: 1,
    status: "executed",
    source_mode: "native_live_web_study",
    created_at: new Date().toISOString(),
  });

  return {
    ok: true,
    deptKey: targetDept,
    deptName: meta.name,
    leader: meta.leader,
    topic: chosen.topic,
    giant: chosen.giant,
    summary,
    keyInsights,
    actionableTakeaways,
    impactOnDumri,
    bubbleSummary,
    sources,
    sourceUrlOrOrigin,
    aiModel: ENGINE_MODEL_ID,
    studyCount: (intel.realWorkload[targetDept]?.studyCount || 0) + 1,
  };
}

async function runAutonomousCollab(p: {
  db: ReturnType<typeof createClient>;
  fromDept?: DepartmentKey;
  toDept?: DepartmentKey;
}) {
  const { db } = p;
  const intel = await fetchLiveSystemIntelligence(db);
  const pairs: Array<[DepartmentKey, DepartmentKey]> = [
    ["coo", "cmo"],
    ["cto", "legal"],
    ["cfo", "coo"],
    ["cx", "legal"],
    ["cmo", "cfo"],
    ["coo", "cto"],
  ];
  const pick =
    p.fromDept && p.toDept && DEPT_META[p.fromDept] && DEPT_META[p.toDept] && p.fromDept !== p.toDept
      ? ([p.fromDept, p.toDept] as [DepartmentKey, DepartmentKey])
      : pairs.find(([a, b]) => intel.realWorkload[a].hasRealWork || intel.realWorkload[b].hasRealWork) || pairs[0];

  const [fromDept, toDept] = pick;
  if (!intel.realWorkload[fromDept].hasRealWork && !intel.realWorkload[toDept].hasRealWork) {
    return {
      ok: true,
      hasRealWork: false,
      mode: "idle_no_real_work",
      from: fromDept,
      to: toDept,
      message: "ขณะนี้ยังไม่มีงานจริงที่ต้องเดินประสานงานข้ามห้องตามกฎข้อ 52 (ทั้งสองฝ่ายอยู่ในโหมดศึกษาออนไลน์จากเจ้าใหญ่)",
    };
  }

  const fromMeta = DEPT_META[fromDept];
  const toMeta = DEPT_META[toDept];
  const realItem = intel.realWorkload[fromDept].realWorkItems[0] || intel.realWorkload[toDept].realWorkItems[0] || "งานค้างในระบบ";
  const ask = `${toMeta.leader}${fromMeta.politeEnd} ตอนนี้มีงานจริงเข้าในระบบเรื่อง "${realItem}" ฝ่าย ${fromMeta.short} มาประสานข้อมูลสดเพื่อจัดการร่วมกันทันที${fromMeta.politeEnd}`;
  const reply = `รับทราบ${toMeta.politeEnd}${fromMeta.leader} ฝ่าย ${toMeta.short} ตรวจข้อมูลจริงในฐานข้อมูลแล้ว พร้อมดำเนินการต่อทันที${toMeta.politeEnd}`;

  const ts = Date.now();
  await db.from("hq_autopilot_logs").insert({
    id: `huddle-${fromDept}-${toDept}-${ts}`,
    dept_key: fromDept,
    dept_name: fromMeta.name,
    role_title: fromMeta.roleTitle,
    action_title: `ประสานงานจริง ${fromMeta.short} ↔ ${toMeta.short}`,
    details: `${fromMeta.short}: ${ask.slice(0, 140)} | ${toMeta.short}: ${reply.slice(0, 140)}`,
    tier: 1,
    status: "executed",
    source_mode: `real_work_huddle_${ENGINE_MODEL_ID}`,
    created_at: new Date().toISOString(),
  });

  return { ok: true, hasRealWork: true, mode: "real_work_collab", from: fromDept, to: toDept, ask, reply, aiModel: ENGINE_MODEL_ID };
}

async function handleSupportNative(p: {
  db: ReturnType<typeof createClient>;
  role: "customer" | "rider" | "merchant";
  message: string;
  orderId?: number | string | null;
  complaintId?: number | null;
  callerUserId?: number | null;
  callerIsAdmin?: boolean;
}) {
  const { db, role, message, orderId, complaintId, callerUserId, callerIsAdmin } = p;
  const roleLabel = role === "rider" ? "ไรเดอร์" : role === "merchant" ? "ร้านค้า" : "ลูกค้า";
  const query = message.toLowerCase();
  const isHighRisk = /อุบัติเหตุ|รถชน|บาดเจ็บ|โกง|ทุจริต|แจ้งความ|ตำรวจ|ระงับบัญชี|แบน|ปลดแบน|คืนเงิน|โอนไม่เข้า|ตัดเงินซ้ำ|เงินหาย|ฟ้อง|ร้องเรียนผู้บริหาร/.test(query);

  let orderCtx = "";
  if (orderId) {
    const { data: ord } = await db
      .from("orders")
      .select("id, order_no, status, total_amount, delivery_fee, payment_method, payment_status, customer_id, merchant_id, rider_id")
      .eq("id", Number(orderId))
      .maybeSingle();
    const isOrderOwner = Boolean(
      callerIsAdmin || (ord && callerUserId && (ord.customer_id === callerUserId || ord.merchant_id === callerUserId || ord.rider_id === callerUserId))
    );
    if (ord && isOrderOwner) {
      orderCtx = `ออเดอร์ #${ord.order_no || ord.id}: สถานะ=${ord.status}, ยอด=฿${ord.total_amount}, ค่าส่ง=฿${ord.delivery_fee}, ชำระ=${ord.payment_method}(${ord.payment_status})`;
    }
  }

  const { data: finSetting } = await db.from("app_settings").select("value").eq("key", "platform_finance_settings_v1").maybeSingle();
  let sGp = 5;
  let sCustFee = 2;
  if (finSetting?.value) {
    try {
      const parsed = JSON.parse(finSetting.value);
      sGp = Number(parsed.gp_tier_1_percent ?? 5);
      sCustFee = Number(parsed.customer_fee_amount ?? 2);
    } catch {}
  }

  let replyText = "";
  if (isHighRisk) {
    replyText = `สวัสดีค่ะ ทีมดูแล${roleLabel} DUMRI (คุณวาสนา CX/RX) รับเรื่องด่วน "${message.slice(0, 80)}" แล้วค่ะ ${orderCtx ? `(${orderCtx}) ` : ""}เนื่องจากเป็นกรณีสำคัญ ระบบได้ส่งเรื่องตรงถึงผู้บริหาร (CEO) ที่ศูนย์ DUMRI HQ เพื่อดำเนินการด่วนทันทีแล้วค่ะ`;
  } else if (/ถอนเงิน|กระเป๋า|พร้อมเพย์|โอน/.test(query)) {
    replyText = `สวัสดีค่ะ ไรเดอร์ DUMRI รับค่าส่งเต็ม 100% (0฿ ค่าระบบ) และร้านค้ารับยอดหลังหัก GP ${sGp}% + ค่าระบบ ${sCustFee}฿ สามารถแจ้งถอนเข้าบัญชี/พร้อมเพย์ในรอบ T+1 (ยอดวันนี้ถอนได้วันพรุ่งนี้) ได้ตลอดค่ะ`;
  } else if (/หมุด|แผนที่|gps|พิกัด/.test(query)) {
    replyText = `สวัสดีค่ะ สามารถแตะแก้ไขและลากหมุดด้วยตนเองบนแผนที่ได้เลยค่ะ ระบบจะล็อกจุดที่คุณเลือกไว้ไม่ให้เด้งกลับอัตโนมัติค่ะ`;
  } else if (/ยกเลิก|ไม่รับของ|ไม่รับสาย/.test(query)) {
    replyText = `สวัสดีค่ะ ออเดอร์สามารถยกเลิกได้ก่อนร้านกดรับงานค่ะ หากไรเดอร์ถึงจุดส่งแล้วติดต่อลูกค้าไม่ได้ ต้องโทรอย่างน้อย 3 สายและรอครบ 10 นาทีตามพิกัด GPS จริง หากไม่มีแชทแจ้งจุดวาง ให้นำอาหารคืนร้านพร้อมถ่ายรูปยืนยันเพื่อคืนต้นทุนและค่ารอบให้ไรเดอร์ค่ะ`;
  } else if (/mart|ฝากซื้อ|ตลาด/.test(query)) {
    replyText = `สวัสดีค่ะ บริการฝากซื้อของ (Mart) ไรเดอร์จะถ่ายรูปสินค้าจริงคู่ป้าย QR พร้อมเพย์หน้าร้านส่งในแชทให้ลูกค้าตรวจสอบชื่อบัญชีร้านแล้วโอนค่าของตรงเข้าร้านค้า ส่วนค่าส่งจ่ายไรเดอร์เมื่อของถึงมือค่ะ`;
  } else {
    replyText = `สวัสดีค่ะ ทีมดูแล${roleLabel} DUMRI (คุณวาสนา CX/RX) รับเรื่องแล้วค่ะ ${orderCtx ? `(${orderCtx}) ` : ""}ค่าบริการระบบลูกค้าคงที่ ${sCustFee}฿ อาหารราคาเท่าร้านจริง หากต้องการให้เจ้าหน้าที่ตรวจสอบเพิ่มเติมแจ้งรายละเอียดได้เลยค่ะ`;
  }

  if (complaintId) {
    let canWriteComplaint = Boolean(callerIsAdmin);
    if (!canWriteComplaint && callerUserId) {
      const { data: comp } = await db.from("complaints").select("id, reporter_id").eq("id", complaintId).maybeSingle();
      canWriteComplaint = Boolean(comp && comp.reporter_id === callerUserId);
    }
    if (canWriteComplaint) {
      await db.from("complaint_messages").insert({
        complaint_id: complaintId,
        sender_id: 1,
        message: `[คุณวาสนา Support อัตโนมัติ] ${replyText}`,
        images: [],
        is_internal: false,
      });
    }
  }

  if (isHighRisk) {
    await db.from("hq_ceo_escalations").insert({
      id: `esc-sup-${Date.now()}`,
      dept_key: "cx",
      dept_name: DEPT_META.cx.name,
      title: `🚨 Support ส่งต่อ CEO (${roleLabel}): ${message.slice(0, 60)}`,
      category: "exceeds_authority",
      description: `${orderCtx ? `${orderCtx}\n` : ""}ข้อความ: "${message}"\nตอบเบื้องต้นแล้ว: ${replyText}`,
      proposed_action: "ท่าน CEO พิจารณาเยียวยา/ตรวจสอบยอดเงิน/ปลดล็อกสิทธิ์ตามข้อเท็จจริง",
      ceo_condition_applied: "เคสความเสี่ยงสูงแจ้งส่งตรงถึง CEO ทันที",
      status: "pending",
    });
  }

  return { ok: true, replyText, spokenText: cleanSpeech(replyText), needsCeo: isHighRisk, escalatedToCeo: isHighRisk, hasGeminiApiKey: false, usesExternalLlm: false, aiModel: ENGINE_MODEL_ID };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

interface VerifiedCaller {
  authUser: any;
  userRow: any | null;
  isActiveAdmin: boolean;
  isSuperAdmin: boolean;
}

async function verifyCaller(req: Request, db: ReturnType<typeof createClient>): Promise<VerifiedCaller | null> {
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token || token.startsWith("sb_publishable_")) return null;

  const { data: authData, error: authErr } = await db.auth.getUser(token);
  if (authErr || !authData?.user) return null;

  const authUser = authData.user;
  const { data: userRow } = await db
    .from("users")
    .select("id, auth_uid, role, status, full_name, phone, email")
    .eq("auth_uid", authUser.id)
    .maybeSingle();

  let isActiveAdmin = false;
  let isSuperAdmin = false;
  if (userRow && userRow.role === "admin" && userRow.status === "active") {
    const { data: adminProfile } = await db
      .from("admin_profiles")
      .select("admin_level, permissions, is_active")
      .eq("user_id", userRow.id)
      .maybeSingle();
    if (adminProfile && adminProfile.is_active === true) {
      isActiveAdmin = true;
      const perms = (adminProfile.permissions || {}) as Record<string, any>;
      isSuperAdmin = adminProfile.admin_level === "owner" || perms.all === true;
    }
  }
  return { authUser, userRow: userRow || null, isActiveAdmin, isSuperAdmin };
}

async function verifyVaultCronSecret(db: ReturnType<typeof createClient>, envCronSecret: string, providedCronKey: string): Promise<boolean> {
  const token = (providedCronKey || "").trim();
  if (!token || token.length < 16) return false;
  if (envCronSecret && constantTimeEqual(token, envCronSecret)) return true;
  try {
    const { data, error } = await db.rpc("fn_verify_cron_secret", { p_token: token });
    if (!error && data === true) return true;
  } catch {}
  return false;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const cronSecret = (Deno.env.get("DUMRI_CRON_KEY") || "").trim();
  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "Missing Supabase env" }, 500);

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  let body: Record<string, any> = {};
  try {
    if (req.method === "POST") body = await req.json();
  } catch {}
  const action = String(body.action || "get_hq_state");

  const caller =
    action === "sync_oauth_user" || action === "submit_public_deletion_request"
      ? null
      : await verifyCaller(req, db);
  const providedCronKey = (req.headers.get("x-dumri-cron-key") || "").trim();
  const hasValidCronKey = await verifyVaultCronSecret(db, cronSecret, providedCronKey);

  const requireSuperAdmin = (): Response | null => {
    if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    if (!caller.isSuperAdmin) return json({ ok: false, error: "Forbidden: super_admin access required" }, 403);
    return null;
  };

  if (action === "diagnose_gemini" || action === "diagnose_native_brain") {
    if (!hasValidCronKey) {
      const denied = requireSuperAdmin();
      if (denied) return denied;
    }
    const intel = await fetchLiveSystemIntelligence(db);
    const anomalies = detectSystemAnomalies(intel);
    return json({
      ok: true,
      engineMode: ENGINE_MODEL_ID,
      usesExternalLlm: false,
      hasGeminiApiKey: false,
      dbLatencyMs: intel.snapshot.latencyMs,
      anomaliesCount: anomalies.length,
      pendingAntigravityCount: intel.snapshot.pendingAntigravityCount,
      probe: {
        ok: true,
        modelUsed: ENGINE_MODEL_ID,
        text: `Supabase Native Brain (0฿ ไม่พึ่ง Gemini) พร้อมทำงานครบ 6 ฝ่าย (DB ${intel.snapshot.latencyMs}ms • พบ ${anomalies.length} จุดเฝ้าระวัง)`,
        error: "",
      },
    });
  }

  if (action === "tts_thai") {
    if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    const chunks = splitChunks(String(body.text || "").slice(0, 800), 165);
    const audioChunks: string[] = [];
    for (const c of chunks) {
      try {
        const r = await fetchWithTimeout(
          `https://translate.google.com/translate_tts?ie=UTF-8&client=tw-ob&tl=th&q=${encodeURIComponent(c)}`,
          { headers: { "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/124.0.0.0 Safari/537.36" } },
          7000
        );
        if (r.ok) {
          const buf = new Uint8Array(await r.arrayBuffer());
          if (buf.byteLength > 200) audioChunks.push(`data:audio/mpeg;base64,${bytesToBase64(buf)}`);
        }
      } catch {}
    }
    return json({ ok: true, audioChunks, cleanText: chunks.join(" ") });
  }

  if (action === "get_hq_state") {
    if (!hasValidCronKey) {
      const denied = requireSuperAdmin();
      if (denied) return denied;
    }
    const [intel, logsRes, directivesRes, playbooksRes] = await Promise.all([
      fetchLiveSystemIntelligence(db),
      db.from("hq_autopilot_logs").select("*").order("created_at", { ascending: false }).limit(60),
      db.from("hq_ceo_directives").select("*").order("created_at", { ascending: false }).limit(50),
      db.from("hq_training_playbooks").select("*").order("dept_key", { ascending: true }),
    ]);
    const anomalies = detectSystemAnomalies(intel);
    return json({
      ok: true,
      hasGeminiApiKey: false,
      usesExternalLlm: false,
      engineMode: ENGINE_MODEL_ID,
      engineVersion: "supabase_native_brain_v1_antigravity_bridge",
      cloudCronActive: true,
      serverTimestamp: new Date().toISOString(),
      snapshot: intel.snapshot,
      realWorkload: intel.realWorkload,
      anomalies,
      logs: logsRes.data || [],
      escalations: intel.escalations,
      learnings: intel.learnings.slice(0, 50),
      directives: directivesRes.data || [],
      tasks: intel.tasks.slice(0, 40),
      playbooks: playbooksRes.data || [],
      projectKnowledge: intel.knowledge,
      antigravityQueue: intel.agQueue,
    });
  }

  if (action === "list_antigravity_queue") {
    if (!hasValidCronKey) {
      const denied = requireSuperAdmin();
      if (denied) return denied;
    }
    const statusFilter = body.status ? String(body.status) : null;
    let q = db.from("hq_antigravity_queue").select("*").order("created_at", { ascending: false }).limit(30);
    if (statusFilter) q = q.eq("status", statusFilter);
    const { data, error } = await q;
    if (error) return json({ ok: false, error: error.message }, 500);
    return json({ ok: true, items: data || [] });
  }

  if (action === "queue_antigravity_command") {
    if (!hasValidCronKey) {
      const denied = requireSuperAdmin();
      if (denied) return denied;
    }
    const deptKey = (DEPT_META[body.deptKey as DepartmentKey] ? body.deptKey : "cto") as DepartmentKey;
    const commandText = String(body.commandText || body.message || "").trim();
    if (!commandText) return json({ ok: false, error: "commandText required" }, 400);
    const intel = await fetchLiveSystemIntelligence(db);
    const queued = await enqueueAntigravityCommand({
      db,
      deptKey,
      commandText,
      intent: String(body.intent || "ceo_direct_bridge"),
      nativeSummary: String(body.nativeSummary || "ส่งคำสั่งตรงถึง Antigravity Command Bridge"),
      contextSnapshot: {
        ordersCount: intel.snapshot.ordersCount,
        openComplaints: intel.snapshot.openComplaints,
        criticalP0Count: intel.criticalKnowledge.length,
      },
    });
    return json({ ok: true, queueId: queued.id, created: queued.created });
  }

  if (action === "complete_antigravity_task") {
    if (!hasValidCronKey) {
      const denied = requireSuperAdmin();
      if (denied) return denied;
    }
    const id = String(body.id || "").trim();
    const reply = String(body.reply || body.antigravityReply || "").trim();
    const actionsTaken = Array.isArray(body.actionsTaken) ? body.actionsTaken.map(String) : [];
    if (!id || !reply) return json({ ok: false, error: "id and reply required" }, 400);

    const { data: existing } = await db.from("hq_antigravity_queue").select("*").eq("id", id).maybeSingle();
    if (!existing) return json({ ok: false, error: "queue item not found" }, 404);

    const nowIso = new Date().toISOString();
    await db
      .from("hq_antigravity_queue")
      .update({
        status: "completed",
        antigravity_reply: reply,
        actions_taken: actionsTaken,
        answered_at: nowIso,
      })
      .eq("id", id);

    await db.from("hq_autopilot_logs").insert({
      id: `ag-done-${Date.now()}`,
      dept_key: existing.dept_key || "cto",
      dept_name: existing.dept_name || "Antigravity Controller",
      role_title: "Antigravity Command Bridge",
      action_title: `🤖 Antigravity ตอบกลับคิว #${id}`,
      details: reply.slice(0, 320),
      tier: 1,
      status: "executed",
      source_mode: "antigravity_command_bridge",
      created_at: nowIso,
    });

    return json({ ok: true, id, status: "completed", answeredAt: nowIso });
  }

  if (action === "self_study_online") {
    if (!hasValidCronKey) {
      const denied = requireSuperAdmin();
      if (denied) return denied;
    }
    const deptKey = DEPT_META[body.deptKey as DepartmentKey] ? (body.deptKey as DepartmentKey) : undefined;
    const forceManual = Boolean(body.forceManual);
    return json(await runOnlineSelfStudy({ db, deptKey, forceManual }));
  }

  if (action === "autonomous_collab") {
    const denied = requireSuperAdmin();
    if (denied) return denied;
    const fromDept = DEPT_META[body.fromDept as DepartmentKey] ? (body.fromDept as DepartmentKey) : undefined;
    const toDept = DEPT_META[body.toDept as DepartmentKey] ? (body.toDept as DepartmentKey) : undefined;
    return json(await runAutonomousCollab({ db, fromDept, toDept }));
  }

  if (action === "autonomous_cycle") {
    if (!hasValidCronKey) {
      const denied = requireSuperAdmin();
      if (denied) return denied;
    }
    const trigger = String(body.trigger || "cloud_cron");
    const intel = await fetchLiveSystemIntelligence(db);
    const anomalies = detectSystemAnomalies(intel);

    // 1) Process at most 1 queued task natively (0฿, zero Gemini)
    let processedTasksCount = 0;
    const qTasks = intel.tasks.filter((t: any) => t.status === "queued" && !String(t.title || "").startsWith("[Dev ")).slice(0, 1);
    for (const t of qTasks) {
      try {
        await executeNativeTask({
          db,
          deptKey: (DEPT_META[t.dept_key as DepartmentKey] ? t.dept_key : "coo") as DepartmentKey,
          title: t.title,
          instruction: t.title,
          existingTaskId: t.id,
        });
        processedTasksCount++;
      } catch {}
    }

    // 2) Auto-triage unreplied open complaints via Native CX Support
    let triagedComplaintsCount = 0;
    for (const c of intel.openComplaintsList.slice(0, 2)) {
      const { count } = await db
        .from("complaint_messages")
        .select("id", { count: "exact", head: true })
        .eq("complaint_id", c.id)
        .eq("sender_id", 1);
      if ((count || 0) === 0) {
        await handleSupportNative({
          db,
          role: "customer",
          message: `${c.subject}: ${c.detail}`,
          orderId: c.order_id,
          complaintId: c.id,
          callerIsAdmin: true,
        });
        triagedComplaintsCount++;
      }
    }

    // 3) Auto-escalate critical live anomalies (deduplicated within 24h)
    let escalatedAnomaliesCount = 0;
    const dayAgoIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    const recentEscTitles = new Set(
      intel.escalations.filter((e: any) => e.created_at && String(e.created_at) >= dayAgoIso).map((e: any) => String(e.title || ""))
    );
    for (const anom of anomalies.filter((a) => a.severity === "critical" && a.key !== "play_store_p0_blockers")) {
      const escTitle = `🚨 เฝ้าระวังอัตโนมัติ: ${anom.title}`.slice(0, 90);
      if (!recentEscTitles.has(escTitle)) {
        await db.from("hq_ceo_escalations").insert({
          id: `esc-watch-${anom.key}-${Date.now()}`,
          dept_key: anom.deptKey,
          dept_name: DEPT_META[anom.deptKey].name,
          title: escTitle,
          category: "exceeds_authority",
          description: `${anom.detail}\nผลกระทบ: ${anom.impact}`,
          proposed_action: anom.proposedAction,
          ceo_condition_applied: "ระบบเฝ้าระวัง 24/7 (Supabase Native Brain) ตรวจพบปัญหาหน้างานจริง",
          status: "pending",
        });
        escalatedAnomaliesCount++;
      }
    }

    // 4) Log real work per department (Rule #52: zero fake work)
    const nowIso = new Date().toISOString();
    const ts = Date.now();
    const rows: any[] = [];
    for (const dk of ALL_DEPTS) {
      if (intel.realWorkload[dk].hasRealWork) {
        rows.push({
          id: `real-${dk}-${ts}`,
          dept_key: dk,
          dept_name: DEPT_META[dk].name,
          role_title: DEPT_META[dk].roleTitle,
          action_title: `⚡ ทำงานจริงในระบบ (${intel.realWorkload[dk].realWorkItems.length} รายการ)`,
          details: intel.realWorkload[dk].realWorkItems.join(" | ").slice(0, 320),
          tier: 1,
          status: dk === "cx" && intel.snapshot.openComplaints > 0 ? "escalated_to_ceo" : "executed",
          source_mode: `native_brain_cycle_${trigger}`,
          created_at: nowIso,
        });
      }
    }
    if (rows.length > 0) await db.from("hq_autopilot_logs").insert(rows);

    // 5) Free online self-study (max 1/dept/day) when departments have 0 real work
    let selfStudyResult: any = null;
    if (ALL_DEPTS.some((dk) => !intel.realWorkload[dk].hasRealWork)) {
      try {
        selfStudyResult = await runOnlineSelfStudy({ db, forceManual: false });
      } catch {}
    }

    return json({
      ok: true,
      trigger,
      engineMode: ENGINE_MODEL_ID,
      usesExternalLlm: false,
      hasGeminiApiKey: false,
      insertedCount: rows.length,
      processedTasksCount,
      triagedComplaintsCount,
      escalatedAnomaliesCount,
      anomaliesCount: anomalies.length,
      realWorkload: intel.realWorkload,
      selfStudyResult,
      snapshot: intel.snapshot,
      logs: rows,
    });
  }

  if (action === "search_and_learn") {
    const denied = requireSuperAdmin();
    if (denied) return denied;
    const deptKey = (DEPT_META[body.deptKey as DepartmentKey] ? body.deptKey : "cmo") as DepartmentKey;
    const topic = String(body.topic || "").trim();
    if (!topic) return json({ ok: false, error: "topic required" }, 400);
    const meta = DEPT_META[deptKey];
    const web = await liveWebSearch(topic);
    const sourceUrlOrOrigin = web.sources.length
      ? web.sources.slice(0, 3).map((s) => `${s.title} (${s.url})`).join(" | ")
      : "Live Web Lookup (Google News TH + Wikipedia)";
    const summary = web.snippets.length ? `ผลค้นหาออนไลน์จริง "${topic}": ${web.snippets[0].slice(0, 280)}` : `บันทึกหัวข้อ "${topic}" ลงคลังความรู้คลาวด์แล้ว`;
    const keyInsights = web.snippets.length ? web.snippets.slice(0, 3).map((s) => s.slice(0, 220)) : [`บันทึกหัวข้อ "${topic}" ลง Supabase Cloud แล้ว`];
    const actionableTakeaways = `ฝ่าย ${meta.name} นำข้อมูลเทียบกับนโยบาย DUMRI (อ.ศรีธาตุ–อ.ท่าคันโท, GP 5%, ไรเดอร์ 0฿)`;
    const impactOnDumri = "เก็บลงฐานข้อมูลคลาวด์ Supabase ซิงค์ทุกเครื่อง (0฿)";

    const row = {
      id: `learn-${deptKey}-${Date.now()}`,
      dept_key: deptKey,
      dept_name: meta.name,
      topic,
      summary,
      key_insights: keyInsights,
      actionable_takeaways: actionableTakeaways,
      source_url_or_origin: sourceUrlOrOrigin,
      sources: web.sources.slice(0, 5),
      impact_on_dumri: impactOnDumri,
      proposed_ceo_question: null,
    };
    await db.from("hq_department_learnings").insert(row);
    return json({
      ok: true,
      hasGeminiApiKey: false,
      usesExternalLlm: false,
      aiModel: ENGINE_MODEL_ID,
      record: {
        id: row.id,
        deptKey: row.dept_key,
        deptName: row.dept_name,
        topic: row.topic,
        summary: row.summary,
        keyInsights: row.key_insights,
        actionableTakeaways: row.actionable_takeaways,
        sourceUrlOrOrigin: row.source_url_or_origin,
        sources: row.sources,
        learnedAt: thaiTime(),
        impactOnDumri: row.impact_on_dumri,
      },
    });
  }

  if (action === "assign_and_execute_task" || action === "executive_chat") {
    if (!hasValidCronKey) {
      const denied = requireSuperAdmin();
      if (denied) return denied;
    }
    const deptKey = (DEPT_META[body.deptKey as DepartmentKey] ? body.deptKey : "cto") as DepartmentKey;
    const instruction = String(body.instruction || body.message || "").trim();
    if (!instruction) return json({ ok: false, error: "message required" }, 400);
    return json(
      await executeNativeTask({
        db,
        deptKey,
        title: body.title ? String(body.title) : undefined,
        instruction,
        meetingContext: body.meetingContext,
      })
    );
  }

  if (action === "support_ai_reply") {
    if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    const callerRole = caller.userRow?.role;
    const role = (
      ["customer", "rider", "merchant"].includes(callerRole)
        ? callerRole
        : ["customer", "rider", "merchant"].includes(body.role)
        ? body.role
        : "customer"
    ) as "customer" | "rider" | "merchant";
    const message = String(body.message || "").trim().slice(0, 1500);
    if (!message) return json({ ok: false, error: "message required" }, 400);
    return json(
      await handleSupportNative({
        db,
        role,
        message,
        orderId: body.orderId ?? null,
        complaintId: body.complaintId ? Number(body.complaintId) : null,
        callerUserId: caller.userRow?.id ?? null,
        callerIsAdmin: caller.isActiveAdmin,
      })
    );
  }

  if (action === "resolve_escalation") {
    const denied = requireSuperAdmin();
    if (denied) return denied;
    const id = String(body.id || "").trim();
    const status = body.status === "approved" ? "approved" : "rejected";
    if (!id) return json({ ok: false, error: "id required" }, 400);
    await db.from("hq_ceo_escalations").update({ status, approved_at: status === "approved" ? new Date().toISOString() : null }).eq("id", id);
    return json({ ok: true, id, status });
  }

  if (action === "update_settings") {
    const denied = requireSuperAdmin();
    if (denied) return denied;
    const key = String(body.key || "").trim();
    if (!["platform_finance_settings_v1", "max_rider_jobs", "owner_personal_bank_v1"].includes(key)) {
      return json({ ok: false, error: "invalid key" }, 400);
    }
    const val = typeof body.value === "string" ? body.value : JSON.stringify(body.value ?? {});
    await db.from("app_settings").upsert({ key, value: val, description: `Synced (${key})`, updated_at: new Date().toISOString() });
    return json({ ok: true, key });
  }

  if (action === "sync_oauth_user") {
    const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
    const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
    const token = String(body.accessToken || bearerToken || "").trim();
    if (!token) return json({ ok: false, error: "Missing OAuth access token" }, 401);

    const { data: authData, error: authErr } = await db.auth.getUser(token);
    if (authErr || !authData?.user) return json({ ok: false, error: "ไม่สามารถยืนยันตัวตนจากระบบได้" }, 401);

    const authUser = authData.user;
    const authUid = authUser.id;
    const isEmailVerified = Boolean((authUser as any).email_confirmed_at || (authUser as any).confirmed_at);
    const isPhoneVerified = Boolean((authUser as any).phone_confirmed_at);
    const email = (authUser.email || "").trim().toLowerCase().slice(0, 120);
    const rawAuthPhone = String(authUser.phone || "").replace(/[^0-9+]/g, "");
    const normalizedLocalPhone = rawAuthPhone.startsWith("+66")
      ? `0${rawAuthPhone.slice(3)}`.slice(0, 20)
      : rawAuthPhone.startsWith("66") && rawAuthPhone.length >= 11
      ? `0${rawAuthPhone.slice(2)}`.slice(0, 20)
      : rawAuthPhone.slice(0, 20);
    const meta = (authUser.user_metadata || {}) as Record<string, any>;
    const displayName = String(
      meta.full_name || meta.name || email.split("@")[0] || (normalizedLocalPhone ? `ผู้ใช้ ${normalizedLocalPhone.slice(-4)}` : "ผู้ใช้ Dumri")
    )
      .trim()
      .slice(0, 120);
    const avatarUrl = String(meta.avatar_url || meta.picture || "").trim();
    const requestedRole = String(body.roleHint || "customer").trim().toLowerCase();
    const isAdminRequested = requestedRole === "admin";
    const safeNewRole: "customer" | "merchant" | "rider" =
      requestedRole === "merchant" || requestedRole === "rider" ? requestedRole : "customer";
    const strictRole = body.strictRole === true;

    const hasVerifiedEmail = Boolean(email && isEmailVerified && !email.includes("%") && !email.includes("_"));
    const hasVerifiedPhone = Boolean(normalizedLocalPhone && isPhoneVerified);
    const nowIso = new Date().toISOString();

    const formatProfileResponse = (row: any) => ({
      id: row.id,
      auth_uid: row.auth_uid || authUid,
      phone: row.phone || "",
      full_name: row.full_name || displayName,
      email: row.email || email,
      role: row.role || safeNewRole,
      status: row.status || (safeNewRole === "customer" ? "active" : "pending"),
      avatar_url: row.avatar_url || avatarUrl,
      created_at: row.created_at || nowIso,
    });

    const ensureCompanionProfile = async (userId: number) => {
      if (safeNewRole === "customer") {
        try {
          await db.from("customer_profiles").upsert({ user_id: userId });
        } catch {}
      } else if (safeNewRole === "rider") {
        try {
          await db.from("rider_wallet_accounts").upsert({ rider_id: userId, balance: 0.0 });
        } catch {}
      }
    };

    const findExistingUserForRole = async (): Promise<any | null> => {
      if (hasVerifiedPhone) {
        const { data: byPhone } = await db
          .from("users")
          .select("*")
          .in("phone", [normalizedLocalPhone, rawAuthPhone].filter(Boolean))
          .eq("role", safeNewRole)
          .neq("role", "admin")
          .maybeSingle();
        if (byPhone) return byPhone;
      }
      if (hasVerifiedEmail) {
        const { data: byEmailList } = await db
          .from("users")
          .select("*")
          .ilike("email", email)
          .eq("role", safeNewRole)
          .neq("role", "admin")
          .limit(5);
        const exactMatch = (byEmailList || []).find(
          (row: any) => String(row?.email || "").trim().toLowerCase() === email
        );
        if (exactMatch) return exactMatch;
      }
      return null;
    };

    const mintRoleScopedSession = async (targetUser: any, isNewUser: boolean) => {
      let roleAuthUid: string | null = targetUser.auth_uid || null;
      let roleAuthEmail = `u${targetUser.id}.${safeNewRole}@auth.dumri.app`;

      if (roleAuthUid) {
        const { data: existingAuth, error: getAuthErr } = await db.auth.admin.getUserById(roleAuthUid);
        if (!getAuthErr && existingAuth?.user) {
          const existingAuthEmail = String(existingAuth.user.email || "").trim().toLowerCase();
          if (existingAuthEmail.includes("@")) {
            roleAuthEmail = existingAuthEmail;
          }
        } else {
          roleAuthUid = null;
        }
      }

      if (!roleAuthUid) {
        const randomPwd = `${crypto.randomUUID()}${crypto.randomUUID()}`;
        const createPayload = {
          email: roleAuthEmail,
          password: randomPwd,
          email_confirm: true,
          user_metadata: {
            full_name: targetUser.full_name || displayName,
            role: safeNewRole,
            phone: targetUser.phone || "",
          },
          app_metadata: { dumri_user_id: targetUser.id, dumri_role: safeNewRole },
        };
        let { data: createdAuth, error: createAuthErr } = await db.auth.admin.createUser(createPayload);
        if (createAuthErr && /already|exists|registered/i.test(createAuthErr.message || "")) {
          roleAuthEmail = `u${targetUser.id}.${safeNewRole}.${Date.now().toString().slice(-4)}@auth.dumri.app`;
          const retry = await db.auth.admin.createUser({ ...createPayload, email: roleAuthEmail });
          createdAuth = retry.data;
          createAuthErr = retry.error;
        }
        if (createAuthErr || !createdAuth?.user?.id) {
          return json(
            { ok: false, error: createAuthErr?.message || "ไม่สามารถสร้างบัญชีเชื่อมต่อสำหรับแอปนี้ได้" },
            500
          );
        }
        roleAuthUid = createdAuth.user.id;
        await db
          .from("users")
          .update({ auth_uid: roleAuthUid, updated_at: nowIso })
          .eq("id", targetUser.id);
        targetUser = { ...targetUser, auth_uid: roleAuthUid };
      }

      const { data: linkData, error: linkErr } = await db.auth.admin.generateLink({
        type: "magiclink",
        email: roleAuthEmail,
      });
      const tokenHash = linkData?.properties?.hashed_token || "";
      if (linkErr || !tokenHash) {
        return json(
          { ok: false, error: "ไม่สามารถสร้างเซสชันสำหรับบัญชีของแอปนี้ได้ กรุณาลองใหม่อีกครั้ง" },
          500
        );
      }

      return json({
        ok: true,
        isNewUser,
        switchedSession: true,
        sessionExchange: { tokenHash, type: "magiclink" },
        profile: formatProfileResponse(targetUser),
      });
    };

    const { data: byUid } = await db.from("users").select("*").eq("auth_uid", authUid).maybeSingle();

    // Case 0: Admin portal (DUMRI BACK) — NEVER downgrade to customer and NEVER auto-create an admin!
    if (isAdminRequested) {
      if (byUid && String(byUid.role || "") === "admin") {
        if (byUid.status === "banned" || byUid.status === "suspended") {
          return json({ ok: false, error: "บัญชีผู้ดูแลระบบถูกระงับสิทธิ์การใช้งาน" }, 403);
        }
        const updates: Record<string, any> = { last_login_at: nowIso, updated_at: nowIso };
        if (!byUid.avatar_url && avatarUrl) updates.avatar_url = avatarUrl;
        const { data: updatedRow } = await db
          .from("users")
          .update(updates)
          .eq("id", byUid.id)
          .select("*")
          .maybeSingle();
        return json({
          ok: true,
          isNewUser: false,
          switchedSession: false,
          profile: formatProfileResponse(updatedRow || { ...byUid, ...updates }),
        });
      }
      return json(
        {
          ok: false,
          code: "ROLE_MISMATCH",
          actualRole: byUid?.role || null,
          expectedRole: "admin",
          error: "บัญชีนี้ไม่มีสิทธิ์ผู้ดูแลระบบ (Admin)",
        },
        403
      );
    }

    // Case 1: Existing user already bound to this exact role
    if (byUid && String(byUid.role || "") === safeNewRole) {
      if (byUid.status === "banned") {
        return json({ ok: false, error: "บัญชีของคุณถูกแบนถาวร" }, 403);
      }
      const updates: Record<string, any> = { last_login_at: nowIso, updated_at: nowIso };
      if (!byUid.avatar_url && avatarUrl) updates.avatar_url = avatarUrl;
      if (!byUid.full_name && displayName) updates.full_name = displayName;
      if (!byUid.email && hasVerifiedEmail) updates.email = email;
      if (hasVerifiedPhone && (!byUid.phone || String(byUid.phone).startsWith("g"))) {
        updates.phone = normalizedLocalPhone;
      }
      const { data: updatedRow } = await db.from("users").update(updates).eq("id", byUid.id).select("*").maybeSingle();
      const finalRow = updatedRow || { ...byUid, ...updates };
      return json({
        ok: true,
        isNewUser: false,
        switchedSession: false,
        profile: formatProfileResponse(finalRow),
      });
    }

    // Case 2: OAuth uid belongs to another role -> resolve or auto-create independent account for safeNewRole
    if (byUid && String(byUid.role || "") !== safeNewRole) {
      if (!hasVerifiedEmail && !hasVerifiedPhone) {
        if (strictRole) {
          const matchedAppName =
            byUid.role === "rider"
              ? "Dumri Rider"
              : byUid.role === "merchant"
              ? "Dumri Merchant"
              : byUid.role === "admin"
              ? "DUMRI BACK"
              : "Dumri (ลูกค้า)";
          return json(
            {
              ok: false,
              code: "ROLE_MISMATCH",
              actualRole: byUid.role,
              expectedRole: safeNewRole,
              error: `บัญชี Google นี้ผูกกับแอป ${matchedAppName} อยู่แล้ว กรุณาเข้าใช้งานผ่านแอป ${matchedAppName}`,
            },
            403
          );
        }
      }

      let targetUser = await findExistingUserForRole();
      let isNewRoleAccount = false;

      if (targetUser) {
        if (targetUser.status === "banned") {
          return json({ ok: false, error: "บัญชีของคุณถูกแบนถาวร" }, 403);
        }
        const updates: Record<string, any> = { last_login_at: nowIso, updated_at: nowIso };
        if (!targetUser.avatar_url && avatarUrl) updates.avatar_url = avatarUrl;
        if (!targetUser.full_name && displayName) updates.full_name = displayName;
        if (!targetUser.email && hasVerifiedEmail) updates.email = email;
        if (hasVerifiedPhone && (!targetUser.phone || String(targetUser.phone).startsWith("g"))) {
          updates.phone = normalizedLocalPhone;
        }
        const { data: updatedRow } = await db
          .from("users")
          .update(updates)
          .eq("id", targetUser.id)
          .select("*")
          .maybeSingle();
        targetUser = updatedRow || { ...targetUser, ...updates };
        await ensureCompanionProfile(targetUser.id);
      } else {
        if (safeNewRole === "customer" && hasVerifiedPhone) {
          const { data: bannedRow } = await db
            .from("banned_phones")
            .select("id")
            .eq("normalized_phone", normalizedLocalPhone)
            .eq("is_banned", true)
            .maybeSingle();
          if (bannedRow) {
            return json(
              { ok: false, error: "หมายเลขโทรศัพท์นี้ถูกระงับสิทธิ์การสั่งอาหารชั่วคราว กรุณาติดต่อฝ่ายสนับสนุน" },
              403
            );
          }
        }

        const phoneToStore = hasVerifiedPhone
          ? normalizedLocalPhone
          : `g${crypto.randomUUID().replace(/-/g, "").slice(0, 11)}`;
        const initialStatus = safeNewRole === "customer" ? "active" : "pending";
        const { data: insertedRoleUser, error: insRoleErr } = await db
          .from("users")
          .insert({
            auth_uid: null,
            email: hasVerifiedEmail ? email : null,
            phone: phoneToStore,
            password_hash: "",
            full_name: displayName,
            role: safeNewRole,
            status: initialStatus,
            avatar_url: avatarUrl || null,
            last_login_at: nowIso,
          })
          .select("*")
          .single();

        if (insRoleErr || !insertedRoleUser) {
          return json({ ok: false, error: insRoleErr?.message || "ไม่สามารถสร้างบัญชีผู้ใช้ได้" }, 500);
        }
        targetUser = insertedRoleUser;
        isNewRoleAccount = true;
        await ensureCompanionProfile(targetUser.id);
      }

      return await mintRoleScopedSession(targetUser, isNewRoleAccount);
    }

    // Case 3: Fresh OAuth uid (not yet bound to any public.users row)
    const existingUser = await findExistingUserForRole();
    if (existingUser) {
      if (existingUser.status === "banned") {
        return json({ ok: false, error: "บัญชีของคุณถูกแบนถาวร" }, 403);
      }
      const updates: Record<string, any> = { last_login_at: nowIso, updated_at: nowIso };
      if (!existingUser.auth_uid) updates.auth_uid = authUid;
      if (!existingUser.avatar_url && avatarUrl) updates.avatar_url = avatarUrl;
      if (!existingUser.full_name && displayName) updates.full_name = displayName;
      if (!existingUser.email && hasVerifiedEmail) updates.email = email;
      if (hasVerifiedPhone && (!existingUser.phone || String(existingUser.phone).startsWith("g"))) {
        updates.phone = normalizedLocalPhone;
      }

      const { data: updatedRow } = await db.from("users").update(updates).eq("id", existingUser.id).select("*").maybeSingle();
      const finalRow = updatedRow || { ...existingUser, ...updates };
      await ensureCompanionProfile(finalRow.id);

      // If this role row already uses a different role-scoped auth_uid (e.g. registered earlier with password),
      // switch cleanly into its dedicated role-scoped JWT instead of throwing 409!
      if (existingUser.auth_uid && existingUser.auth_uid !== authUid) {
        return await mintRoleScopedSession(finalRow, false);
      }

      return json({
        ok: true,
        isNewUser: false,
        switchedSession: false,
        profile: formatProfileResponse(finalRow),
      });
    }

    if (safeNewRole === "customer" && hasVerifiedPhone) {
      const { data: bannedRow } = await db
        .from("banned_phones")
        .select("id")
        .eq("normalized_phone", normalizedLocalPhone)
        .eq("is_banned", true)
        .maybeSingle();
      if (bannedRow) {
        return json(
          { ok: false, error: "หมายเลขโทรศัพท์นี้ถูกระงับสิทธิ์การสั่งอาหารชั่วคราว กรุณาติดต่อฝ่ายสนับสนุน" },
          403
        );
      }
    }

    const phoneToStore = hasVerifiedPhone ? normalizedLocalPhone : `g${authUid.replace(/-/g, "").slice(0, 11)}`;
    const initialStatus = safeNewRole === "customer" ? "active" : "pending";
    const { data: insertedUser, error: insErr } = await db
      .from("users")
      .insert({
        auth_uid: authUid,
        email: hasVerifiedEmail ? email : null,
        phone: phoneToStore,
        password_hash: "",
        full_name: displayName,
        role: safeNewRole,
        status: initialStatus,
        avatar_url: avatarUrl || null,
        last_login_at: nowIso,
      })
      .select("*")
      .single();

    if (insErr || !insertedUser) {
      return json({ ok: false, error: insErr?.message || "ไม่สามารถสร้างบัญชีผู้ใช้ได้" }, 500);
    }

    await ensureCompanionProfile(insertedUser.id);

    return json({
      ok: true,
      isNewUser: true,
      switchedSession: false,
      profile: formatProfileResponse(insertedUser),
    });
  }

  if (action === "delete_merchant_store") {
    if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    const merchantId = Number(body.merchantId);
    const shopName = String(body.shopName || "").trim();
    const reason = String(body.reason || "").trim();
    if (!Number.isFinite(merchantId) || merchantId <= 0) return json({ ok: false, error: "รหัสร้านค้าไม่ถูกต้อง" }, 400);

    const { data: existingUser } = await db.from("users").select("id, auth_uid, role").eq("id", merchantId).maybeSingle();
    const isOwnerMerchant = Boolean(
      caller.userRow &&
        caller.userRow.id === merchantId &&
        caller.userRow.role === "merchant" &&
        (!existingUser?.auth_uid || existingUser.auth_uid === caller.authUser.id)
    );

    if (!caller.isSuperAdmin && !isOwnerMerchant) {
      return json({ ok: false, error: "Forbidden: only the store owner or super_admin can delete this merchant store" }, 403);
    }

    const { count: activeOrdersCount } = await db
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq("merchant_id", merchantId)
      .not("status", "in", '("delivered","cancelled","merchant_rejected")');

    if ((activeOrdersCount || 0) > 0) {
      return json(
        {
          ok: false,
          code: "ACTIVE_ORDERS_EXIST",
          activeOrdersCount,
          error: `ไม่สามารถลบร้านค้าได้ เนื่องจากยังมีออเดอร์ที่กำลังดำเนินการอยู่ ${activeOrdersCount} รายการ กรุณาจัดส่งหรือยกเลิกออเดอร์ที่ค้างอยู่ให้เรียบร้อยก่อน`,
        },
        409
      );
    }

    const { data: existingMerchant } = await db.from("merchant_profiles").select("user_id, shop_name").eq("user_id", merchantId).maybeSingle();
    const resolvedShopName = shopName || existingMerchant?.shop_name || `ร้านค้า #${merchantId}`;

    await Promise.all([
      db.from("menu_items").delete().eq("merchant_id", merchantId),
      db.from("menu_categories").delete().eq("merchant_id", merchantId),
      db.from("merchant_hours").delete().eq("merchant_id", merchantId),
    ]);

    const [histOrdersRes, histInvoicesRes] = await Promise.all([
      db.from("orders").select("id", { count: "exact", head: true }).eq("merchant_id", merchantId),
      db.from("merchant_invoices").select("id", { count: "exact", head: true }).eq("merchant_id", merchantId),
    ]);

    const hasHistoricalLedger = (histOrdersRes.count || 0) > 0 || (histInvoicesRes.count || 0) > 0;
    let deletionMode: "hard_deleted" | "archived_with_orders" = "hard_deleted";

    if (!hasHistoricalLedger) {
      const { error: mpDelErr } = await db.from("merchant_profiles").delete().eq("user_id", merchantId);
      if (mpDelErr) {
        deletionMode = "archived_with_orders";
        await db
          .from("merchant_profiles")
          .update({ is_open: false, is_verified: false, shop_name: "[ร้านค้าถูกลบแล้ว]", description: null, cover_url: null, bank_name: null, bank_account: null, phone: "deleted" })
          .eq("user_id", merchantId);
      } else if (existingUser && existingUser.role === "merchant") {
        const { error: userDelErr } = await db.from("users").delete().eq("id", merchantId);
        if (userDelErr) {
          await db
            .from("users")
            .update({ status: "suspended", full_name: "[ร้านค้าถูกลบแล้ว]", phone: `deleted_${merchantId}`, email: null, avatar_url: null })
            .eq("id", merchantId);
        }
      }
    } else {
      deletionMode = "archived_with_orders";
      await db
        .from("merchant_profiles")
        .update({ is_open: false, is_verified: false, shop_name: "[ร้านค้าถูกลบแล้ว]", description: null, cover_url: null, bank_name: null, bank_account: null, phone: "deleted" })
        .eq("user_id", merchantId);
      if (existingUser && existingUser.role === "merchant") {
        await db.from("users").update({ status: "suspended", full_name: "[ร้านค้าถูกลบแล้ว]", avatar_url: null }).eq("id", merchantId);
      }
    }

    const authUid = String(existingUser?.auth_uid || "");
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(authUid)) {
      try {
        await db.auth.admin.deleteUser(authUid);
      } catch {}
    }

    try {
      await db.from("hq_autopilot_logs").insert({
        id: `merchant-del-${merchantId}-${Date.now()}`,
        dept_key: "cx",
        dept_name: DEPT_META.cx.name,
        role_title: DEPT_META.cx.roleTitle,
        action_title: `ลบร้านค้าออกจากระบบ: ${resolvedShopName}`,
        details: `ร้าน #${merchantId} (${resolvedShopName}) ถูกลบออกจากระบบ (${deletionMode})${reason ? ` | เหตุผล: ${reason}` : ""}`,
        tier: 2,
        status: "executed",
        source_mode: "merchant_self_service",
        created_at: new Date().toISOString(),
      });
    } catch {}

    return json({ ok: true, merchantId, shopName: resolvedShopName, mode: deletionMode, deletedFromCloud: true });
  }

  // ============================================================================
  // UNIFIED PDPA DELETION & RIDER DUAL-WALLET -> Delegated to dumri-account-wallet (Single Source of Truth)
  // ============================================================================
  if (
    action === "delete_user_account" ||
    action === "submit_public_deletion_request" ||
    action === "get_rider_credit_wallet" ||
    action === "submit_rider_credit_topup" ||
    action === "list_rider_credit_topups" ||
    action === "review_rider_credit_topup" ||
    action === "transfer_rider_earnings_to_credit"
  ) {
    try {
      const fwdHeaders: Record<string, string> = {
        "Content-Type": "application/json",
        Authorization: req.headers.get("Authorization") || "",
      };
      if (providedCronKey) {
        fwdHeaders["x-dumri-cron-key"] = providedCronKey;
      }
      const fwd = await fetch(`${supabaseUrl}/functions/v1/dumri-account-wallet`, {
        method: "POST",
        headers: fwdHeaders,
        body: JSON.stringify(body),
      });
      const txt = await fwd.text();
      return new Response(txt, {
        status: fwd.status,
        headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
      });
    } catch (e: any) {
      return json({ ok: false, error: `dumri-account-wallet proxy failed: ${e?.message || e}` }, 502);
    }
  }

  if (
    action === "run_daily_earnings_dispatch" ||
    action === "run_ceo_morning_brief" ||
    action === "get_daily_earnings_dispatch_logs" ||
    action === "resend_daily_statement"
  ) {
    if (!hasValidCronKey) {
      const denied = requireSuperAdmin();
      if (denied) return denied;
    }
    try {
      const fwd = await fetch(`${supabaseUrl}/functions/v1/dumri-cfo-daily-email`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-dumri-cron-key": providedCronKey || cronSecret,
          Authorization: req.headers.get("Authorization") || "",
        },
        body: JSON.stringify(body),
      });
      const txt = await fwd.text();
      return new Response(txt, { status: fwd.status, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
    } catch (e: any) {
      return json({ ok: false, error: `dumri-cfo-daily-email proxy failed: ${e?.message || e}` }, 502);
    }
  }

  return json({ ok: false, error: `Unknown action: ${action}` }, 400);
});
