import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-dumri-cron-key",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function escHtml(raw: unknown): string {
  return String(raw ?? "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

function isValidRealEmail(raw: unknown): boolean {
  const email = String(raw ?? "").trim().toLowerCase();
  if (!email || email.length > 254) return false;
  if (
    email.endsWith("@phone.dumri.app") ||
    email.endsWith("@phone.dumri.local") ||
    email.endsWith("@dumri.local") ||
    email.endsWith(".local")
  ) {
    return false;
  }
  return /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email);
}

function getYesterdayBangkokDateStr(now = new Date()): string {
  const bkk = new Date(now.getTime() + 7 * 60 * 60 * 1000);
  bkk.setUTCDate(bkk.getUTCDate() - 1);
  return `${bkk.getUTCFullYear()}-${String(bkk.getUTCMonth() + 1).padStart(2, "0")}-${String(bkk.getUTCDate()).padStart(2, "0")}`;
}

function formatThaiDateLabel(isoDate: string): string {
  const parts = String(isoDate || "").split("-");
  if (parts.length !== 3) return isoDate;
  const months = ["ม.ค.", "ก.พ.", "มี.ค.", "เม.ย.", "พ.ค.", "มิ.ย.", "ก.ค.", "ส.ค.", "ก.ย.", "ต.ค.", "พ.ย.", "ธ.ค."];
  const mIdx = Math.max(0, Math.min(11, Number(parts[1]) - 1));
  return `${Number(parts[2])} ${months[mIdx]} ${Number(parts[0]) + 543}`;
}

function fmtThb(n: unknown): string {
  const v = Number(n);
  if (!Number.isFinite(v)) return "0.00";
  return v.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function resolveEmailProviderConfig() {
  const resendKey = (Deno.env.get("RESEND_API_KEY") || "").trim();
  const brevoKey = (Deno.env.get("BREVO_API_KEY") || "").trim();
  const emailFrom = (Deno.env.get("DUMRI_EMAIL_FROM") || "DUMRI Finance <onboarding@resend.dev>").trim();
  const ceoReportEmail = (Deno.env.get("CEO_REPORT_EMAIL") || "").trim();
  const activeProvider: "resend" | "brevo" | "in_app_fallback" = resendKey
    ? "resend"
    : brevoKey
      ? "brevo"
      : "in_app_fallback";
  return {
    resendKey,
    brevoKey,
    emailFrom,
    ceoReportEmail,
    resendConfigured: Boolean(resendKey),
    brevoConfigured: Boolean(brevoKey),
    activeProvider,
  };
}

function parseFromHeader(fromRaw: string): { name: string; email: string } {
  const m = fromRaw.match(/^(.*)<([^>]+)>$/);
  if (m) return { name: m[1].trim() || "DUMRI Finance", email: m[2].trim() };
  return { name: "DUMRI Finance", email: fromRaw.trim() || "noreply@dumri.app" };
}

async function sendTransactionalEmail(p: { to: string; subject: string; html: string }) {
  const cfg = resolveEmailProviderConfig();

  if (cfg.resendKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const resp = await fetch("https://api.resend.com/emails", {
        method: "POST",
        headers: { Authorization: `Bearer ${cfg.resendKey}`, "Content-Type": "application/json" },
        body: JSON.stringify({ from: cfg.emailFrom, to: [p.to], subject: p.subject, html: p.html }),
        signal: controller.signal,
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) return { ok: true, provider: "resend" as const, messageId: String(data?.id || "") };
      if (!cfg.brevoKey) return { ok: false, provider: "resend" as const, error: String(data?.message || `Resend HTTP ${resp.status}`) };
    } catch (err: any) {
      if (!cfg.brevoKey) return { ok: false, provider: "resend" as const, error: err?.name === "AbortError" ? "Resend timeout" : err?.message || "Resend error" };
    } finally {
      clearTimeout(timer);
    }
  }

  if (cfg.brevoKey) {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 10_000);
    try {
      const sender = parseFromHeader(cfg.emailFrom);
      const resp = await fetch("https://api.brevo.com/v3/smtp/email", {
        method: "POST",
        headers: { "api-key": cfg.brevoKey, "Content-Type": "application/json" },
        body: JSON.stringify({ sender, to: [{ email: p.to }], subject: p.subject, htmlContent: p.html }),
        signal: controller.signal,
      });
      const data = await resp.json().catch(() => ({}));
      if (resp.ok) return { ok: true, provider: "brevo" as const, messageId: String(data?.messageId || "") };
      return { ok: false, provider: "brevo" as const, error: String(data?.message || `Brevo HTTP ${resp.status}`) };
    } catch (err: any) {
      return { ok: false, provider: "brevo" as const, error: err?.name === "AbortError" ? "Brevo timeout" : err?.message || "Brevo error" };
    } finally {
      clearTimeout(timer);
    }
  }

  return {
    ok: false,
    provider: "in_app_fallback" as const,
    noProvider: true,
    error: "ยังไม่ได้ตั้งค่า RESEND_API_KEY หรือ BREVO_API_KEY ใน Supabase Secret (ส่งเข้าแอปแทนแล้ว)",
  };
}

function wrapWhiteHtml(title: string, badge: string, bodyHtml: string): string {
  return `<!DOCTYPE html><html lang="th"><head><meta charset="utf-8"/><meta name="viewport" content="width=device-width,initial-scale=1.0"/><title>${escHtml(title)}</title></head><body style="margin:0;padding:0;background-color:#F8FAFC;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,'Noto Sans Thai',sans-serif;color:#0F172A;"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background-color:#F8FAFC;padding:24px 12px;"><tr><td align="center"><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="max-width:560px;background-color:#FFFFFF;border:1px solid #E2E8F0;border-radius:16px;overflow:hidden;"><tr><td style="padding:20px 24px;border-bottom:3px solid #FACC15;background-color:#FFFFFF;"><div style="font-size:12px;font-weight:800;color:#854D0E;letter-spacing:0.6px;">DUMRI • ดำริ (${escHtml(badge)})</div><div style="font-size:20px;font-weight:900;color:#0F172A;margin-top:4px;">${escHtml(title)}</div></td></tr><tr><td style="padding:20px 24px;">${bodyHtml}</td></tr><tr><td style="padding:14px 24px;background-color:#F8FAFC;border-top:1px solid #E2E8F0;font-size:12px;color:#64748B;">จัดทำและตรวจสอบอัตโนมัติโดย <strong>คุณพิมพ์ใจ (CFO AI Agent • ฝ่ายการเงิน DUMRI)</strong><br/>พื้นที่ อ.ศรีธาตุ – อ.ท่าคันโท • ยึดหลักยุติธรรม ไม่เอาเปรียบทุกฝ่าย • ปิดรับอีเมลได้ตลอดในหน้าโปรไฟล์แอป DUMRI</td></tr></table></td></tr></table></body></html>`;
}

function buildMerchantMail(r: any) {
  const thaiDate = formatThaiDateLabel(r.reportDate);
  const showVat = Boolean(r.vatEnabled && r.vatAmount > 0);
  const vatRow = showVat
    ? `<tr><td style="padding:8px 0;color:#047857;font-size:14px;">ภาษีมูลค่าเพิ่ม (VAT ${r.vatRate}% • คืนให้ร้าน 100%)</td><td align="right" style="padding:8px 0;color:#047857;font-weight:700;font-size:14px;">+฿${fmtThb(r.vatAmount)}</td></tr>`
    : "";
  const merchFee = Number((r.merchantPlatformFee !== undefined && r.merchantPlatformFee !== null ? Number(r.merchantPlatformFee) : 0).toFixed(2));
  const merchFeeRow = merchFee > 0
    ? `<tr><td style="padding:8px 0;color:#B91C1C;font-size:14px;border-bottom:1px solid #F1F5F9;">หักค่าบริการระบบร้านค้า (2 บาท/ออเดอร์)</td><td align="right" style="padding:8px 0;color:#B91C1C;font-weight:700;font-size:14px;border-bottom:1px solid #F1F5F9;">-฿${fmtThb(merchFee)}</td></tr>`
    : "";
  const body = `<p style="margin:0 0 14px;font-size:14px;color:#334155;">เรียน <strong>${escHtml(r.shopName)}</strong> — สรุปยอดขายประจำวันที่ <strong>${escHtml(thaiDate)}</strong> (00:00–23:59 น.)</p><div style="background-color:#FEFCE8;border:1px solid #FDE047;border-radius:12px;padding:16px;margin-bottom:16px;"><div style="font-size:12px;color:#854D0E;font-weight:700;">ยอดรับสุทธิร้านค้า (Net Payout)</div><div style="font-size:28px;font-weight:900;color:#0F172A;margin-top:4px;">฿${fmtThb(r.netPayout)}</div><div style="font-size:12px;color:#475569;margin-top:4px;">ออเดอร์สำเร็จ ${r.ordersCompleted} งาน • ยกเลิก ${r.ordersCancelled} งาน</div></div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:16px;"><tr><td style="padding:8px 0;color:#475569;font-size:14px;border-bottom:1px solid #F1F5F9;">ยอดขายอาหาร${showVat ? "ก่อน VAT" : ""}</td><td align="right" style="padding:8px 0;color:#0F172A;font-weight:700;font-size:14px;border-bottom:1px solid #F1F5F9;">฿${fmtThb(r.preVatSubtotal)}</td></tr>${vatRow}<tr><td style="padding:8px 0;color:#B91C1C;font-size:14px;border-bottom:1px solid #F1F5F9;">หักค่าบริการ GP ${r.gpPercent}% (คิดจากยอดก่อน VAT)</td><td align="right" style="padding:8px 0;color:#B91C1C;font-weight:700;font-size:14px;border-bottom:1px solid #F1F5F9;">-฿${fmtThb(r.gpAmount)}</td></tr>${merchFeeRow}<tr><td style="padding:8px 0;color:#475569;font-size:14px;border-bottom:1px solid #F1F5F9;">• รับเงินสดหน้าร้านแล้ว</td><td align="right" style="padding:8px 0;color:#0F172A;font-weight:700;font-size:14px;border-bottom:1px solid #F1F5F9;">฿${fmtThb(r.cashCollected)}</td></tr><tr><td style="padding:8px 0;color:#0369A1;font-size:14px;font-weight:700;">• ยอดพร้อมเพย์พร้อมถอน (ปลดล็อก T+1 วันนี้)</td><td align="right" style="padding:8px 0;color:#0369A1;font-weight:900;font-size:15px;">฿${fmtThb(r.promptpayPayableT1)}</td></tr></table><div style="background-color:#F8FAFC;border-left:4px solid #10B981;border-radius:8px;padding:12px 14px;font-size:13px;color:#334155;"><strong>หมายเหตุจากคุณพิมพ์ใจ (CFO):</strong> ${escHtml(r.cfoNote)}</div>`;
  return {
    subject: `[DUMRI] สรุปยอดขายวันที่ ${thaiDate} — รับสุทธิ ฿${fmtThb(r.netPayout)}`,
    html: wrapWhiteHtml(`สรุปยอดขายร้านค้า • ${thaiDate}`, "Merchant Statement", body),
  };
}

function buildRiderMail(r: any) {
  const thaiDate = formatThaiDateLabel(r.reportDate);
  const reimburseRow =
    r.riderCostReimbursement > 0
      ? `<tr><td style="padding:8px 0;color:#047857;font-size:14px;border-bottom:1px solid #F1F5F9;">คืนเงินต้นทุนอาหาร (กรณีลูกค้าไม่รับของ • กฎข้อ 26)</td><td align="right" style="padding:8px 0;color:#047857;font-weight:700;font-size:14px;border-bottom:1px solid #F1F5F9;">+฿${fmtThb(r.riderCostReimbursement)}</td></tr>`
      : "";
  const body = `<p style="margin:0 0 14px;font-size:14px;color:#334155;">เรียนคุณ <strong>${escHtml(r.riderName)}</strong> — สรุปรายได้วิ่งงานประจำวันที่ <strong>${escHtml(thaiDate)}</strong> (00:00–23:59 น.)</p><div style="background-color:#ECFDF5;border:1px solid #6EE7B7;border-radius:12px;padding:16px;margin-bottom:16px;"><div style="font-size:12px;color:#065F46;font-weight:700;">รายได้รวมไรเดอร์ (รับเต็ม 100% • หักค่าระบบ 0฿)</div><div style="font-size:28px;font-weight:900;color:#0F172A;margin-top:4px;">฿${fmtThb(r.netPayout)}</div><div style="font-size:12px;color:#475569;margin-top:4px;">ส่งงานสำเร็จ ${r.ordersCompleted} รอบ • ยกเลิก ${r.ordersCancelled} รอบ</div></div><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:16px;"><tr><td style="padding:8px 0;color:#475569;font-size:14px;border-bottom:1px solid #F1F5F9;">ค่ารอบจัดส่งรวม (รับ 100%)</td><td align="right" style="padding:8px 0;color:#0F172A;font-weight:700;font-size:14px;border-bottom:1px solid #F1F5F9;">฿${fmtThb(r.riderDeliveryEarnings)}</td></tr><tr><td style="padding:8px 0;color:#047857;font-size:14px;border-bottom:1px solid #F1F5F9;">หักค่าธรรมเนียมแพลตฟอร์ม</td><td align="right" style="padding:8px 0;color:#047857;font-weight:700;font-size:14px;border-bottom:1px solid #F1F5F9;">฿0.00</td></tr>${reimburseRow}<tr><td style="padding:8px 0;color:#475569;font-size:14px;border-bottom:1px solid #F1F5F9;">• เงินสดที่รับจากลูกค้าแล้ว</td><td align="right" style="padding:8px 0;color:#0F172A;font-weight:700;font-size:14px;border-bottom:1px solid #F1F5F9;">฿${fmtThb(r.cashCollected)}</td></tr><tr><td style="padding:8px 0;color:#0369A1;font-size:14px;font-weight:700;">• ยอดพร้อมเพย์พร้อมถอน (ปลดล็อก T+1 วันนี้)</td><td align="right" style="padding:8px 0;color:#0369A1;font-weight:900;font-size:15px;">฿${fmtThb(r.promptpayPayableT1)}</td></tr></table><div style="background-color:#F8FAFC;border-left:4px solid #FACC15;border-radius:8px;padding:12px 14px;font-size:13px;color:#334155;"><strong>หมายเหตุจากคุณพิมพ์ใจ (CFO):</strong> ${escHtml(r.cfoNote)}</div>`;
  return {
    subject: `[DUMRI] สรุปรายได้วิ่งงานวันที่ ${thaiDate} — รับเต็ม ฿${fmtThb(r.netPayout)}`,
    html: wrapWhiteHtml(`สรุปรายได้ไรเดอร์ • ${thaiDate}`, "Rider Statement", body),
  };
}

function buildCeoMail(r: any) {
  const thaiDate = formatThaiDateLabel(r.reportDate);
  const body = `<p style="margin:0 0 14px;font-size:14px;color:#334155;">สวัสดีตอนเช้าค่ะผู้ก่อตั้ง — รายงาน <strong>3 ตัวเลขหลักประจำวัน (${escHtml(thaiDate)})</strong> ตามกฎข้อ 38 ค่ะ</p><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="margin-bottom:16px;"><tr><td width="33%" style="padding:12px;background-color:#EFF6FF;border:1px solid #BFDBFE;border-radius:10px;text-align:center;"><div style="font-size:11px;color:#1D4ED8;font-weight:700;">1. ยอดเข้าใช้งาน</div><div style="font-size:22px;font-weight:900;color:#0F172A;margin-top:4px;">${r.activeUsersCount}</div><div style="font-size:11px;color:#64748B;">บัญชีที่มีรายการ</div></td><td width="8"></td><td width="33%" style="padding:12px;background-color:#ECFDF5;border:1px solid #A7F3D0;border-radius:10px;text-align:center;"><div style="font-size:11px;color:#047857;font-weight:700;">2. ยอดจบงาน</div><div style="font-size:22px;font-weight:900;color:#0F172A;margin-top:4px;">${r.completedJobsCount}</div><div style="font-size:11px;color:#64748B;">ยกเลิก ${r.cancelledJobsCount} งาน</div></td><td width="8"></td><td width="33%" style="padding:12px;background-color:#FEFCE8;border:1px solid #FDE047;border-radius:10px;text-align:center;"><div style="font-size:11px;color:#854D0E;font-weight:700;">3. ตัวเลขจำนวนเงิน</div><div style="font-size:20px;font-weight:900;color:#0F172A;margin-top:4px;">฿${fmtThb(r.totalGmvThb)}</div><div style="font-size:11px;color:#64748B;">GMV รวมทั้งวัน</div></td></tr></table><table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-collapse:collapse;margin-bottom:16px;"><tr><td style="padding:7px 0;color:#475569;font-size:13px;border-bottom:1px solid #F1F5F9;">รายได้แพลตฟอร์ม (GP + ค่าระบบลูกค้า 2฿ + ค่าระบบร้านค้า 2฿)</td><td align="right" style="padding:7px 0;color:#047857;font-weight:800;font-size:13px;border-bottom:1px solid #F1F5F9;">฿${fmtThb(r.platformRevenueThb)}</td></tr><tr><td style="padding:7px 0;color:#475569;font-size:13px;border-bottom:1px solid #F1F5F9;">ยอดจ่ายร้านค้ารวม</td><td align="right" style="padding:7px 0;color:#0F172A;font-weight:700;font-size:13px;border-bottom:1px solid #F1F5F9;">฿${fmtThb(r.merchantPayoutTotalThb)}</td></tr><tr><td style="padding:7px 0;color:#475569;font-size:13px;border-bottom:1px solid #F1F5F9;">ยอดจ่ายไรเดอร์รวม (100%)</td><td align="right" style="padding:7px 0;color:#0F172A;font-weight:700;font-size:13px;border-bottom:1px solid #F1F5F9;">฿${fmtThb(r.riderPayoutTotalThb)}</td></tr><tr><td style="padding:7px 0;color:#475569;font-size:13px;border-bottom:1px solid #F1F5F9;">VAT ร้านค้าที่เก็บแทน (คืนร้าน 100%)</td><td align="right" style="padding:7px 0;color:#0F172A;font-weight:700;font-size:13px;border-bottom:1px solid #F1F5F9;">฿${fmtThb(r.vatCollectedTotalThb)}</td></tr><tr><td style="padding:7px 0;color:#475569;font-size:13px;">สถานะส่งใบสรุปพาร์ทเนอร์รอบ 06:00 น.</td><td align="right" style="padding:7px 0;color:#0F172A;font-weight:700;font-size:13px;">ส่งแล้ว ${r.statementsSentCount} • ระงับตรวจ ${r.statementsHeldCount}</td></tr></table><div style="background-color:#F8FAFC;border-left:4px solid #047857;border-radius:8px;padding:12px 14px;font-size:13px;color:#334155;"><strong>สรุปจากคุณพิมพ์ใจ (CFO):</strong> ${escHtml(r.cfoNote)}</div>`;
  return {
    subject: `[DUMRI CEO] สรุป 3 ตัวเลขสำคัญเช้านี้ (${thaiDate}) • GMV ฿${fmtThb(r.totalGmvThb)}`,
    html: wrapWhiteHtml(`CEO Morning 3-KPI Brief • ${thaiDate}`, "Executive Daily Report", body),
  };
}

function checkMerchantAnomaly(m: any) {
  if (m.orders_completed < 0) return { ok: false, reason: "จำนวนออเดอร์สำเร็จติดลบ" };
  if (m.pre_vat_subtotal < 0 || m.vat_amount < 0 || m.gp_amount < 0) return { ok: false, reason: "พบยอดค่าอาหาร VAT หรือ GP ติดลบ" };
  if (m.net_payout < 0) return { ok: false, reason: `ยอดรับสุทธิร้านค้าติดลบ (${m.net_payout} บาท)` };
  if (m.gp_amount > m.pre_vat_subtotal + 0.01) return { ok: false, reason: `ยอดหัก GP (${m.gp_amount}฿) สูงกว่ายอดอาหารก่อน VAT (${m.pre_vat_subtotal}฿)` };
  const split = Number((m.cash_collected + m.promptpay_payable_t1).toFixed(2));
  if (Math.abs(split - m.net_payout) > 1.0) return { ok: false, reason: `ยอดเงินสด+พร้อมเพย์ (${split}฿) ไม่ตรงกับยอดรับสุทธิ (${m.net_payout}฿)` };
  return { ok: true, reason: "" };
}

function checkRiderAnomaly(r: any) {
  if (r.orders_completed < 0) return { ok: false, reason: "จำนวนรอบวิ่งงานสำเร็จติดลบ" };
  if (r.rider_delivery_earnings < 0 || r.rider_cost_reimbursement < 0 || r.net_payout < 0) {
    return { ok: false, reason: `พบยอดรายได้ไรเดอร์ติดลบ (${r.net_payout} บาท)` };
  }
  const expected = Number((r.rider_delivery_earnings + r.rider_cost_reimbursement).toFixed(2));
  if (Math.abs(expected - r.net_payout) > 1.0) return { ok: false, reason: `ยอดรวมค่ารอบ+ชดเชย (${expected}฿) ไม่ตรงกับยอดสุทธิ (${r.net_payout}฿)` };
  return { ok: true, reason: "" };
}

async function verifyVaultCron(db: ReturnType<typeof createClient>, token: string): Promise<boolean> {
  const t = (token || "").trim();
  if (!t || t.length < 16) return false;
  const envKey = (Deno.env.get("DUMRI_CRON_KEY") || "").trim();
  if (envKey && constantTimeEqual(t, envKey)) return true;
  try {
    const { data, error } = await db.rpc("fn_verify_cron_secret", { p_token: t });
    if (!error && data === true) return true;
  } catch {}
  return false;
}

async function verifySuperAdmin(req: Request, db: ReturnType<typeof createClient>): Promise<boolean> {
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token || token.startsWith("sb_publishable_")) return false;
  const { data: authData, error } = await db.auth.getUser(token);
  if (error || !authData?.user) return false;
  const { data: userRow } = await db
    .from("users")
    .select("id, role, status")
    .eq("auth_uid", authData.user.id)
    .maybeSingle();
  if (!userRow || userRow.role !== "admin" || userRow.status !== "active") return false;
  const { data: ap } = await db
    .from("admin_profiles")
    .select("admin_level, permissions, is_active")
    .eq("user_id", userRow.id)
    .maybeSingle();
  if (!ap || ap.is_active !== true) return false;
  const perms = (ap.permissions || {}) as Record<string, any>;
  return ap.admin_level === "owner" || perms.all === true;
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "Missing Supabase env" }, 500);

  const db = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
  let body: Record<string, any> = {};
  try {
    if (req.method === "POST") body = await req.json();
  } catch {}
  const action = String(body.action || (req.method === "GET" ? "health" : "get_daily_earnings_dispatch_logs"));

  if (action === "health") {
    const cfg = resolveEmailProviderConfig();
    return json({
      ok: true,
      service: "dumri-cfo-daily-email",
      activeProvider: cfg.activeProvider,
      resendConfigured: cfg.resendConfigured,
      brevoConfigured: cfg.brevoConfigured,
      defaultReportDate: getYesterdayBangkokDateStr(),
    });
  }

  const providedCronKey = (req.headers.get("x-dumri-cron-key") || "").trim();
  const hasValidCron = await verifyVaultCron(db, providedCronKey);
  const isSuperAdmin = hasValidCron ? true : await verifySuperAdmin(req, db);

  if (!hasValidCron && !isSuperAdmin) {
    return json({ ok: false, error: "Unauthorized: valid Vault cron key or Super Admin session required" }, 401);
  }

  if (action === "autonomous_cycle") {
    const projectCronKey = (Deno.env.get("DUMRI_CRON_KEY") || "").trim() || providedCronKey;
    if (projectCronKey) {
      try {
        const fwd = await fetch(`${supabaseUrl}/functions/v1/dumri-autonomous-hq`, {
          method: "POST",
          headers: { "Content-Type": "application/json", "x-dumri-cron-key": projectCronKey },
          body: JSON.stringify({ action: "autonomous_cycle", trigger: body.trigger || "pg_cron_vault_bridge" }),
        });
        const txt = await fwd.text();
        if (fwd.ok) return new Response(txt, { status: 200, headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" } });
      } catch {}
    }

    const [{ count: openComplaints }, { count: pendingWithdrawals }, { count: queuedTasks }] = await Promise.all([
      db.from("complaints").select("id", { count: "exact", head: true }).eq("status", "open"),
      db.from("withdrawal_requests").select("id", { count: "exact", head: true }).eq("status", "pending"),
      db.from("hq_tasks").select("id", { count: "exact", head: true }).eq("status", "queued"),
    ]);

    await db.from("hq_autopilot_logs").insert({
      id: `cron-heartbeat-${Date.now()}`,
      dept_key: "cfo",
      dept_name: "CFO (ฝ่ายการเงิน - พิมพ์ใจ)",
      role_title: "Chief Financial Officer & Comptroller",
      action_title: "Vault Cron Autopilot Heartbeat (200 OK)",
      details: `ตรวจคิวงานจริงตามกฎข้อ 52: ร้องเรียนเปิด=${openComplaints || 0} | คำขอถอนเงิน=${pendingWithdrawals || 0} | งาน HQ ค้าง=${queuedTasks || 0}`,
      tier: 1,
      status: "executed",
      source_mode: String(body.trigger || "pg_cron_15m"),
      created_at: new Date().toISOString(),
    });

    return json({
      ok: true,
      mode: "vault_cron_verified",
      openComplaints: openComplaints || 0,
      pendingWithdrawals: pendingWithdrawals || 0,
      queuedTasks: queuedTasks || 0,
    });
  }

  if (action === "run_daily_earnings_dispatch") {
    const reportDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.reportDate || ""))
      ? String(body.reportDate)
      : getYesterdayBangkokDateStr();
    const forceResend = Boolean(body.forceResend);
    const trigger = String(body.trigger || (hasValidCron ? "pg_cron_0600_bkk" : "manual_ceo_hq"));
    const thaiDate = formatThaiDateLabel(reportDate);

    const [mRes, rRes] = await Promise.all([
      db.rpc("fn_compute_daily_merchant_earnings", { p_report_date: reportDate }),
      db.rpc("fn_compute_daily_rider_earnings", { p_report_date: reportDate }),
    ]);

    if (mRes.error || rRes.error) {
      return json(
        {
          ok: false,
          error: "ไม่สามารถคำนวณยอดรายได้รายวันจากฐานข้อมูลได้ (งดส่งรายงานเพื่อป้องกันตัวเลขผิดพลาด)",
          details: mRes.error?.message || rRes.error?.message || "RPC error",
        },
        500
      );
    }

    const merchants: any[] = Array.isArray(mRes.data) ? mRes.data : [];
    const riders: any[] = Array.isArray(rRes.data) ? rRes.data : [];

    if (merchants.length === 0 && riders.length === 0) {
      const msg = `ตรวจยอดจริงประจำวันที่ ${thaiDate} เรียบร้อยค่ะ — ยังไม่มีออเดอร์ร้านค้าหรือไรเดอร์ในวันดังกล่าว (0 รายการ) จึงไม่ส่งอีเมลรบกวนตามกฎข้อ 52 ค่ะ`;
      await db.from("hq_tasks").insert({
        id: `cfo-daily-email-${reportDate}-${Date.now()}`,
        dept_key: "cfo",
        dept_name: "CFO (ฝ่ายการเงิน - พิมพ์ใจ)",
        title: `สรุปรายได้รายวันอัตโนมัติ (${thaiDate}) — ไม่มีรายการ (0 ออเดอร์)`,
        instruction: `CFO พิมพ์ใจตัดยอดและส่งรายงานรายได้ประจำวันที่ ${reportDate} (${trigger})`,
        status: "completed",
        acknowledged_reply: msg,
        execution_plan: ["คำนวณยอดจาก SQL จริง", "งดส่งอีเมลกรณี 0 ออเดอร์"],
        actions_executed: ["merchants=0", "riders=0"],
        result_summary: msg,
        blockers: "",
        sources: [],
        ai_model: "deterministic_sql_cfo",
        created_at: new Date().toISOString(),
        completed_at: new Date().toISOString(),
      });
      await db.from("hq_autopilot_logs").insert({
        id: `cfo-mail-zero-${reportDate}-${Date.now()}`,
        dept_key: "cfo",
        dept_name: "CFO (ฝ่ายการเงิน - พิมพ์ใจ)",
        role_title: "Chief Financial Officer & Comptroller",
        action_title: `CFO ตรวจยอดรายวัน ${thaiDate} (0 รายการ)`,
        details: msg,
        tier: 1,
        status: "executed",
        source_mode: trigger,
        created_at: new Date().toISOString(),
      });
      return json({
        ok: true,
        reportDate,
        merchantsProcessed: 0,
        ridersProcessed: 0,
        sentCount: 0,
        inAppOnlyCount: 0,
        heldAnomalyCount: 0,
        skippedAlreadySentCount: 0,
        message: msg,
      });
    }

    let sentCount = 0;
    let inAppOnlyCount = 0;
    let heldAnomalyCount = 0;
    let skippedAlreadySentCount = 0;

    for (const m of merchants) {
      const merchantId = Number(m.merchant_id);
      const { data: existing } = await db
        .from("daily_earnings_statements")
        .select("id, email_status")
        .eq("recipient_type", "merchant")
        .eq("recipient_id", merchantId)
        .eq("report_date", reportDate)
        .maybeSingle();
      if (existing && existing.email_status === "sent" && !forceResend) {
        skippedAlreadySentCount++;
        continue;
      }

      const row = {
        orders_completed: Number(m.orders_completed || 0),
        orders_cancelled: Number(m.orders_cancelled || 0),
        gross_food_subtotal: Number(m.gross_food_subtotal || 0),
        pre_vat_subtotal: Number(m.pre_vat_subtotal || 0),
        vat_enabled: Boolean(m.vat_enabled),
        vat_rate: Number(m.vat_rate || 0),
        vat_amount: Number(m.vat_amount || 0),
        gp_percent: Number(m.gp_percent || 5),
        gp_amount: Number(m.gp_amount || 0),
        cash_collected: Number(m.cash_collected || 0),
        promptpay_payable_t1: Number(m.promptpay_payable_t1 || 0),
        net_payout: Number(m.net_payout || 0),
      };

      const anomaly = checkMerchantAnomaly(row);
      if (!anomaly.ok) {
        heldAnomalyCount++;
        await db.from("daily_earnings_statements").upsert(
          {
            recipient_type: "merchant",
            recipient_id: merchantId,
            recipient_name: String(m.shop_name || "ร้านค้าพาร์ทเนอร์"),
            recipient_email: m.recipient_email || null,
            report_date: reportDate,
            ...row,
            cfo_note: "ระงับการส่งชั่วคราวเนื่องจากพบความผิดปกติของยอดเงิน",
            reconciliation_status: "anomaly_held",
            anomaly_reason: anomaly.reason,
            delivery_channel: "in_app_only",
            email_provider: "in_app_fallback",
            email_status: "held_anomaly",
            error_message: anomaly.reason,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "recipient_type,recipient_id,report_date" }
        );
        await db.from("hq_ceo_escalations").insert({
          id: `cfo-anomaly-m-${merchantId}-${reportDate}`,
          dept_key: "cfo",
          dept_name: "CFO (ฝ่ายการเงิน - พิมพ์ใจ)",
          title: `ระงับอีเมลสรุปยอดร้าน ${m.shop_name} (${thaiDate})`,
          category: "financial_anomaly",
          description: `ตรวจพบความผิดปกติก่อนส่งอีเมลร้าน #${merchantId}: ${anomaly.reason}`,
          proposed_action: "ตรวจสอบรายการออเดอร์ของร้านในวันดังกล่าว แล้วกดส่งซ้ำจากหน้า AI HQ",
          status: "pending",
          created_at: new Date().toISOString(),
        });
        continue;
      }

      const cfoNote = `ยอดขายวันที่ ${thaiDate} ตรวจสอบครบถ้วนแล้วค่ะ ยอดพร้อมเพย์ ฿${fmtThb(row.promptpay_payable_t1)} ปลดล็อกให้กดถอน (T+1) ได้ในแอปวันนี้ค่ะ`;
      const mail = buildMerchantMail({
        shopName: String(m.shop_name || "ร้านค้าพาร์ทเนอร์"),
        reportDate,
        ordersCompleted: row.orders_completed,
        ordersCancelled: row.orders_cancelled,
        preVatSubtotal: row.pre_vat_subtotal,
        vatEnabled: row.vat_enabled,
        vatRate: row.vat_rate,
        vatAmount: row.vat_amount,
        gpPercent: row.gp_percent,
        gpAmount: row.gp_amount,
        cashCollected: row.cash_collected,
        promptpayPayableT1: row.promptpay_payable_t1,
        netPayout: row.net_payout,
        cfoNote,
      });

      const emailEnabled = m.daily_email_enabled !== false;
      const validEmail = isValidRealEmail(m.recipient_email) ? String(m.recipient_email).trim() : null;
      let emailStatus = "skipped_no_email";
      let emailProvider: "resend" | "brevo" | "in_app_fallback" = "in_app_fallback";
      let providerMessageId: string | null = null;
      let errorMessage: string | null = null;
      let sentAt: string | null = null;
      let deliveryChannel: "email_and_in_app" | "in_app_only" = "in_app_only";

      if (!emailEnabled) {
        emailStatus = "skipped_opted_out";
        inAppOnlyCount++;
      } else if (!validEmail) {
        emailStatus = "skipped_no_email";
        inAppOnlyCount++;
      } else {
        const res = await sendTransactionalEmail({ to: validEmail, subject: mail.subject, html: mail.html });
        emailProvider = res.provider;
        if (res.ok) {
          emailStatus = "sent";
          providerMessageId = res.messageId || null;
          sentAt = new Date().toISOString();
          deliveryChannel = "email_and_in_app";
          sentCount++;
        } else if (res.noProvider) {
          emailStatus = "skipped_no_provider";
          errorMessage = res.error || null;
          inAppOnlyCount++;
        } else {
          emailStatus = "failed";
          errorMessage = res.error || "ส่งอีเมลไม่สำเร็จ";
          inAppOnlyCount++;
        }
      }

      await db.from("daily_earnings_statements").upsert(
        {
          recipient_type: "merchant",
          recipient_id: merchantId,
          recipient_name: String(m.shop_name || "ร้านค้าพาร์ทเนอร์"),
          recipient_email: validEmail,
          report_date: reportDate,
          ...row,
          cfo_note: cfoNote,
          reconciliation_status: "verified",
          anomaly_reason: null,
          delivery_channel: deliveryChannel,
          email_provider: emailProvider,
          email_status: emailStatus,
          provider_message_id: providerMessageId,
          error_message: errorMessage,
          sent_at: sentAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "recipient_type,recipient_id,report_date" }
      );

      try {
        await db.from("notifications").insert({
          user_id: merchantId,
          type: "payment",
          title: `📊 สรุปยอดขาย ${thaiDate} — รับสุทธิ ฿${fmtThb(row.net_payout)}`,
          body: `สำเร็จ ${row.orders_completed} งาน • พร้อมเพย์พร้อมถอน T+1 ฿${fmtThb(row.promptpay_payable_t1)}`,
          data: { report_date: reportDate, recipient_type: "merchant", net_payout: row.net_payout },
        });
      } catch {}
    }

    for (const r of riders) {
      const riderId = Number(r.rider_id);
      const { data: existing } = await db
        .from("daily_earnings_statements")
        .select("id, email_status")
        .eq("recipient_type", "rider")
        .eq("recipient_id", riderId)
        .eq("report_date", reportDate)
        .maybeSingle();
      if (existing && existing.email_status === "sent" && !forceResend) {
        skippedAlreadySentCount++;
        continue;
      }

      const row = {
        orders_completed: Number(r.orders_completed || 0),
        orders_cancelled: Number(r.orders_cancelled || 0),
        rider_delivery_earnings: Number(r.rider_delivery_earnings || 0),
        rider_cost_reimbursement: Number(r.rider_cost_reimbursement || 0),
        cash_collected: Number(r.cash_collected || 0),
        promptpay_payable_t1: Number(r.promptpay_payable_t1 || 0),
        net_payout: Number(r.net_payout || 0),
      };

      const anomaly = checkRiderAnomaly(row);
      if (!anomaly.ok) {
        heldAnomalyCount++;
        await db.from("daily_earnings_statements").upsert(
          {
            recipient_type: "rider",
            recipient_id: riderId,
            recipient_name: String(r.rider_name || "ไรเดอร์พาร์ทเนอร์"),
            recipient_email: r.recipient_email || null,
            report_date: reportDate,
            ...row,
            cfo_note: "ระงับการส่งชั่วคราวเนื่องจากพบความผิดปกติของยอดเงิน",
            reconciliation_status: "anomaly_held",
            anomaly_reason: anomaly.reason,
            delivery_channel: "in_app_only",
            email_provider: "in_app_fallback",
            email_status: "held_anomaly",
            error_message: anomaly.reason,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "recipient_type,recipient_id,report_date" }
        );
        continue;
      }

      const cfoNote = `ขอบคุณที่ร่วมวิ่งงานกับดำริค่ะ ไรเดอร์รับค่ารอบเต็ม 100% (หัก 0฿) ยอดพร้อมเพย์ ฿${fmtThb(row.promptpay_payable_t1)} ถอนได้วันนี้ (T+1) ค่ะ`;
      const mail = buildRiderMail({
        riderName: String(r.rider_name || "ไรเดอร์พาร์ทเนอร์"),
        reportDate,
        ordersCompleted: row.orders_completed,
        ordersCancelled: row.orders_cancelled,
        riderDeliveryEarnings: row.rider_delivery_earnings,
        riderCostReimbursement: row.rider_cost_reimbursement,
        cashCollected: row.cash_collected,
        promptpayPayableT1: row.promptpay_payable_t1,
        netPayout: row.net_payout,
        cfoNote,
      });

      const emailEnabled = r.daily_email_enabled !== false;
      const validEmail = isValidRealEmail(r.recipient_email) ? String(r.recipient_email).trim() : null;
      let emailStatus = "skipped_no_email";
      let emailProvider: "resend" | "brevo" | "in_app_fallback" = "in_app_fallback";
      let providerMessageId: string | null = null;
      let errorMessage: string | null = null;
      let sentAt: string | null = null;
      let deliveryChannel: "email_and_in_app" | "in_app_only" = "in_app_only";

      if (!emailEnabled) {
        emailStatus = "skipped_opted_out";
        inAppOnlyCount++;
      } else if (!validEmail) {
        emailStatus = "skipped_no_email";
        inAppOnlyCount++;
      } else {
        const res = await sendTransactionalEmail({ to: validEmail, subject: mail.subject, html: mail.html });
        emailProvider = res.provider;
        if (res.ok) {
          emailStatus = "sent";
          providerMessageId = res.messageId || null;
          sentAt = new Date().toISOString();
          deliveryChannel = "email_and_in_app";
          sentCount++;
        } else if (res.noProvider) {
          emailStatus = "skipped_no_provider";
          errorMessage = res.error || null;
          inAppOnlyCount++;
        } else {
          emailStatus = "failed";
          errorMessage = res.error || "ส่งอีเมลไม่สำเร็จ";
          inAppOnlyCount++;
        }
      }

      await db.from("daily_earnings_statements").upsert(
        {
          recipient_type: "rider",
          recipient_id: riderId,
          recipient_name: String(r.rider_name || "ไรเดอร์พาร์ทเนอร์"),
          recipient_email: validEmail,
          report_date: reportDate,
          ...row,
          cfo_note: cfoNote,
          reconciliation_status: "verified",
          anomaly_reason: null,
          delivery_channel: deliveryChannel,
          email_provider: emailProvider,
          email_status: emailStatus,
          provider_message_id: providerMessageId,
          error_message: errorMessage,
          sent_at: sentAt,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "recipient_type,recipient_id,report_date" }
      );

      try {
        await db.from("notifications").insert({
          user_id: riderId,
          type: "payment",
          title: `🛵 สรุปรายได้วิ่งงาน ${thaiDate} — รับเต็ม ฿${fmtThb(row.net_payout)}`,
          body: `สำเร็จ ${row.orders_completed} รอบ (หัก 0฿) • พร้อมเพย์พร้อมถอน T+1 ฿${fmtThb(row.promptpay_payable_t1)}`,
          data: { report_date: reportDate, recipient_type: "rider", net_payout: row.net_payout },
        });
      } catch {}
    }

    const summary = `CFO พิมพ์ใจตัดยอดวันที่ ${thaiDate}: ร้านค้า ${merchants.length} • ไรเดอร์ ${riders.length} | ส่งเมล ${sentCount} • แจ้งในแอป ${inAppOnlyCount} • ระงับตรวจ ${heldAnomalyCount}`;
    await db.from("hq_tasks").insert({
      id: `cfo-daily-email-${reportDate}-${Date.now()}`,
      dept_key: "cfo",
      dept_name: "CFO (ฝ่ายการเงิน - พิมพ์ใจ)",
      title: `ส่งสรุปรายได้รายวัน (${thaiDate}) — ร้าน ${merchants.length} / ไรเดอร์ ${riders.length}`,
      instruction: `CFO พิมพ์ใจส่งสรุปรายได้อัตโนมัติ (${trigger})`,
      status: heldAnomalyCount > 0 ? "needs_ceo_approval" : "completed",
      acknowledged_reply: summary,
      execution_plan: ["SQL ตัดยอดเวลาไทย", "CFO Reconciliation Guard", "ส่งอีเมล + แจ้งเตือนในแอป"],
      actions_executed: [`sent=${sentCount}`, `in_app=${inAppOnlyCount}`, `held=${heldAnomalyCount}`],
      result_summary: summary,
      blockers: heldAnomalyCount > 0 ? `พบ ${heldAnomalyCount} รายการผิดปกติ` : "",
      sources: [],
      ai_model: "deterministic_sql_cfo",
      created_at: new Date().toISOString(),
      completed_at: new Date().toISOString(),
    });

    return json({
      ok: true,
      reportDate,
      merchantsProcessed: merchants.length,
      ridersProcessed: riders.length,
      sentCount,
      inAppOnlyCount,
      heldAnomalyCount,
      skippedAlreadySentCount,
      message: summary,
    });
  }

  if (action === "run_ceo_morning_brief") {
    const reportDate = /^\d{4}-\d{2}-\d{2}$/.test(String(body.reportDate || ""))
      ? String(body.reportDate)
      : getYesterdayBangkokDateStr();
    const thaiDate = formatThaiDateLabel(reportDate);
    const { data: kpiRows, error: kpiErr } = await db.rpc("fn_compute_daily_ceo_morning_kpi", { p_report_date: reportDate });
    if (kpiErr) {
      return json(
        {
          ok: false,
          error: "ไม่สามารถคำนวณ KPI เช้านี้จากฐานข้อมูลได้ (งดส่งอีเมลเพื่อป้องกันตัวเลขคลาดเคลื่อน)",
          details: kpiErr.message,
        },
        500
      );
    }
    const kpi = Array.isArray(kpiRows) && kpiRows[0]
      ? kpiRows[0]
      : {
          active_users_count: 0,
          completed_jobs_count: 0,
          cancelled_jobs_count: 0,
          total_gmv_thb: 0,
          platform_revenue_thb: 0,
          merchant_payout_total_thb: 0,
          rider_payout_total_thb: 0,
          vat_collected_total_thb: 0,
        };

    const { data: stRows } = await db
      .from("daily_earnings_statements")
      .select("email_status, reconciliation_status")
      .eq("report_date", reportDate)
      .in("recipient_type", ["merchant", "rider"]);

    const statementsSentCount = (stRows || []).filter((s: any) => s.email_status === "sent").length;
    const statementsHeldCount = (stRows || []).filter((s: any) => s.reconciliation_status === "anomaly_held").length;

    const { data: adminUser } = await db
      .from("users")
      .select("id, full_name, email")
      .eq("role", "admin")
      .order("id", { ascending: true })
      .limit(1)
      .maybeSingle();

    const cfg = resolveEmailProviderConfig();
    const candidateEmail = String(body.overrideEmail || cfg.ceoReportEmail || adminUser?.email || "").trim();
    const validEmail = isValidRealEmail(candidateEmail) ? candidateEmail : null;
    const ceoId = Number(adminUser?.id || 1);
    const cfoNote =
      Number(kpi.completed_jobs_count || 0) === 0
        ? `รายงานตามความจริงวันที่ ${thaiDate}: ยังไม่มีออเดอร์จบงาน (0 งาน) ระบบ Cron และทีม AI พร้อมให้บริการตามปกติค่ะ`
        : `สรุปยอดจริงวันที่ ${thaiDate}: จบงาน ${kpi.completed_jobs_count} งาน GMV ฿${fmtThb(kpi.total_gmv_thb)} รายได้แพลตฟอร์ม ฿${fmtThb(kpi.platform_revenue_thb)} ค่ะ`;

    const mail = buildCeoMail({
      reportDate,
      activeUsersCount: Number(kpi.active_users_count || 0),
      completedJobsCount: Number(kpi.completed_jobs_count || 0),
      cancelledJobsCount: Number(kpi.cancelled_jobs_count || 0),
      totalGmvThb: Number(kpi.total_gmv_thb || 0),
      platformRevenueThb: Number(kpi.platform_revenue_thb || 0),
      merchantPayoutTotalThb: Number(kpi.merchant_payout_total_thb || 0),
      riderPayoutTotalThb: Number(kpi.rider_payout_total_thb || 0),
      vatCollectedTotalThb: Number(kpi.vat_collected_total_thb || 0),
      statementsSentCount,
      statementsHeldCount,
      cfoNote,
    });

    let emailStatus = "skipped_no_email";
    let emailProvider: "resend" | "brevo" | "in_app_fallback" = "in_app_fallback";
    let providerMessageId: string | null = null;
    let errorMessage: string | null = null;
    let sentAt: string | null = null;
    let deliveryChannel: "email_and_in_app" | "in_app_only" = "in_app_only";

    if (validEmail) {
      const res = await sendTransactionalEmail({ to: validEmail, subject: mail.subject, html: mail.html });
      emailProvider = res.provider;
      if (res.ok) {
        emailStatus = "sent";
        providerMessageId = res.messageId || null;
        sentAt = new Date().toISOString();
        deliveryChannel = "email_and_in_app";
      } else if (res.noProvider) {
        emailStatus = "skipped_no_provider";
        errorMessage = res.error || null;
      } else {
        emailStatus = "failed";
        errorMessage = res.error || "ส่งอีเมล CEO ไม่สำเร็จ";
      }
    }

    await db.from("daily_earnings_statements").upsert(
      {
        recipient_type: "ceo",
        recipient_id: ceoId,
        recipient_name: String(adminUser?.full_name || "CEO ผู้ก่อตั้ง DUMRI"),
        recipient_email: validEmail,
        report_date: reportDate,
        orders_completed: Number(kpi.completed_jobs_count || 0),
        orders_cancelled: Number(kpi.cancelled_jobs_count || 0),
        gross_food_subtotal: Number(kpi.total_gmv_thb || 0),
        pre_vat_subtotal: Number(kpi.merchant_payout_total_thb || 0),
        vat_enabled: Number(kpi.vat_collected_total_thb || 0) > 0,
        vat_amount: Number(kpi.vat_collected_total_thb || 0),
        gp_amount: Number(kpi.platform_revenue_thb || 0),
        rider_delivery_earnings: Number(kpi.rider_payout_total_thb || 0),
        net_payout: Number(kpi.platform_revenue_thb || 0),
        cfo_note: cfoNote,
        reconciliation_status: "verified",
        delivery_channel: deliveryChannel,
        email_provider: emailProvider,
        email_status: emailStatus,
        provider_message_id: providerMessageId,
        error_message: errorMessage,
        payload: {
          active_users_count: Number(kpi.active_users_count || 0),
          statements_sent_count: statementsSentCount,
          statements_held_count: statementsHeldCount,
        },
        sent_at: sentAt,
        updated_at: new Date().toISOString(),
      },
      { onConflict: "recipient_type,recipient_id,report_date" }
    );

    try {
      await db.from("notifications").insert({
        user_id: ceoId,
        type: "ceo_morning_kpi",
        title: `☀️ สรุป 3 ตัวเลขเช้านี้ (${thaiDate}) • GMV ฿${fmtThb(kpi.total_gmv_thb)}`,
        body: `ใช้งาน ${kpi.active_users_count} บัญชี • จบงาน ${kpi.completed_jobs_count} งาน • รายได้แพลตฟอร์ม ฿${fmtThb(kpi.platform_revenue_thb)}`,
        data: { report_date: reportDate, recipient_type: "ceo", ...kpi },
      });
    } catch {}

    return json({ ok: true, reportDate, recipientEmail: validEmail, emailStatus, emailProvider, errorMessage, kpi });
  }

  if (action === "get_daily_earnings_dispatch_logs") {
    const limit = Math.min(100, Math.max(5, Number(body.limit || 40)));
    const { data: rows, error } = await db
      .from("daily_earnings_statements")
      .select("*")
      .order("report_date", { ascending: false })
      .order("updated_at", { ascending: false })
      .limit(limit);
    if (error) return json({ ok: false, error: error.message }, 500);
    const cfg = resolveEmailProviderConfig();
    const list = rows || [];
    return json({
      ok: true,
      provider: {
        activeProvider: cfg.activeProvider,
        resendConfigured: cfg.resendConfigured,
        brevoConfigured: cfg.brevoConfigured,
        emailFrom: cfg.emailFrom,
        ceoReportEmailConfigured: Boolean(cfg.ceoReportEmail),
      },
      summary: {
        totalStatements: list.length,
        sentCount: list.filter((s: any) => s.email_status === "sent").length,
        inAppFallbackCount: list.filter((s: any) =>
          ["skipped_no_email", "skipped_no_provider", "skipped_opted_out"].includes(String(s.email_status))
        ).length,
        heldAnomalyCount: list.filter((s: any) => s.reconciliation_status === "anomaly_held").length,
        failedCount: list.filter((s: any) => s.email_status === "failed").length,
      },
      defaultReportDate: getYesterdayBangkokDateStr(),
      statements: list,
    });
  }

  if (action === "resend_daily_statement") {
    const statementId = String(body.statementId || "").trim();
    if (!statementId) return json({ ok: false, error: "กรุณาระบุ statementId" }, 400);
    const { data: st } = await db.from("daily_earnings_statements").select("*").eq("id", statementId).maybeSingle();
    if (!st) return json({ ok: false, error: "ไม่พบรายการใบสรุปยอดที่ระบุ" }, 404);
    if (st.reconciliation_status === "anomaly_held" && !body.overrideAnomaly) {
      return json({ ok: false, error: `รายการนี้ถูกระงับตรวจสอบ (${st.anomaly_reason || "ยอดผิดปกติ"})` }, 409);
    }
    const targetEmail = String(body.overrideEmail || st.recipient_email || "").trim();
    if (!isValidRealEmail(targetEmail)) {
      return json({ ok: false, error: "ไม่มีอีเมลที่ถูกต้องสำหรับส่งซ้ำ" }, 400);
    }

    const mail =
      st.recipient_type === "merchant"
        ? buildMerchantMail({
            shopName: st.recipient_name,
            reportDate: st.report_date,
            ordersCompleted: Number(st.orders_completed || 0),
            ordersCancelled: Number(st.orders_cancelled || 0),
            preVatSubtotal: Number(st.pre_vat_subtotal || 0),
            vatEnabled: Boolean(st.vat_enabled),
            vatRate: Number(st.vat_rate || 0),
            vatAmount: Number(st.vat_amount || 0),
            gpPercent: Number(st.gp_percent || 5),
            gpAmount: Number(st.gp_amount || 0),
            cashCollected: Number(st.cash_collected || 0),
            promptpayPayableT1: Number(st.promptpay_payable_t1 || 0),
            netPayout: Number(st.net_payout || 0),
            cfoNote: String(st.cfo_note || ""),
          })
        : st.recipient_type === "rider"
          ? buildRiderMail({
              riderName: st.recipient_name,
              reportDate: st.report_date,
              ordersCompleted: Number(st.orders_completed || 0),
              ordersCancelled: Number(st.orders_cancelled || 0),
              riderDeliveryEarnings: Number(st.rider_delivery_earnings || 0),
              riderCostReimbursement: Number(st.rider_cost_reimbursement || 0),
              cashCollected: Number(st.cash_collected || 0),
              promptpayPayableT1: Number(st.promptpay_payable_t1 || 0),
              netPayout: Number(st.net_payout || 0),
              cfoNote: String(st.cfo_note || ""),
            })
          : buildCeoMail({
              reportDate: st.report_date,
              activeUsersCount: Number(st.payload?.active_users_count || 0),
              completedJobsCount: Number(st.orders_completed || 0),
              cancelledJobsCount: Number(st.orders_cancelled || 0),
              totalGmvThb: Number(st.gross_food_subtotal || 0),
              platformRevenueThb: Number(st.gp_amount || 0),
              merchantPayoutTotalThb: Number(st.pre_vat_subtotal || 0),
              riderPayoutTotalThb: Number(st.rider_delivery_earnings || 0),
              vatCollectedTotalThb: Number(st.vat_amount || 0),
              statementsSentCount: Number(st.payload?.statements_sent_count || 0),
              statementsHeldCount: Number(st.payload?.statements_held_count || 0),
              cfoNote: String(st.cfo_note || ""),
            });

    const res = await sendTransactionalEmail({ to: targetEmail, subject: mail.subject, html: mail.html });
    const nextStatus = res.ok ? "sent" : res.noProvider ? "skipped_no_provider" : "failed";
    await db
      .from("daily_earnings_statements")
      .update({
        recipient_email: targetEmail,
        email_provider: res.provider,
        email_status: nextStatus,
        delivery_channel: res.ok ? "email_and_in_app" : "in_app_only",
        provider_message_id: res.messageId || st.provider_message_id,
        error_message: res.ok ? null : res.error || null,
        sent_at: res.ok ? new Date().toISOString() : st.sent_at,
        updated_at: new Date().toISOString(),
      })
      .eq("id", statementId);

    return json({ ok: res.ok, statementId, emailStatus: nextStatus, provider: res.provider, error: res.error || null });
  }

  return json({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err: any) {
    console.error("dumri-cfo-daily-email error:", err?.message || err);
    return json({ ok: false, error: "Internal server error" }, 500);
  }
});
