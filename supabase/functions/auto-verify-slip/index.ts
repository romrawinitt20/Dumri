import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

/**
 * DUMRI Auto-Verify Slip Edge Function (Option 1: Zero-Cost Pre-Filter + SlipOK Free Tier / EasySlip)
 *
 * Flow (completes in 1–3 seconds, zero human reviewer needed for 99% of slips):
 *  1. Authenticates customer JWT and validates order ownership.
 *  2. FREE Pre-Filter (uses 0 API quota):
 *     - Rejects duplicate slip_hash already in public.payments
 *     - If qr_payload provided: validates BOT Mini-QR CRC-16 + rejects duplicate bank_trans_ref
 *  3. Calls SlipOK API (Free OK BASIC = 100 slips/month, 0 THB) OR EasySlip API (optional upgrade):
 *     - Sends QR data string (if available) or downloads slip image directly from private 'payment-slips' bucket
 *     - Enables log=true & amount=<expected> on SlipOK
 *  4. Verifies 5 bank-authoritative rules:
 *     (a) Real slip confirmed by bank
 *     (b) Exact amount >= expected order amount (blocks 1-baht photoshop scam)
 *     (c) Receiver account/name matches DUMRI platform account (blocks friend-account scam)
 *     (d) Bank transfer timestamp >= order placed_at (-5 min tolerance; blocks old slips)
 *     (e) bank_trans_ref unique across public.payments (enforced by UNIQUE partial index)
 *  5. On PASS: immediately marks payments.status='paid' & orders.payment_status='paid', status='placed',
 *     and sends instant notifications to merchant & customer.
 *  6. On unreadable QR / bank maintenance / missing API key: falls back cleanly to 'pending' admin review
 *     so honest customers are never blocked.
 *
 * Required Supabase Secrets (set via `supabase secrets set` or Dashboard -> Edge Functions -> Secrets):
 *  - SLIPOK_BRANCH_ID             (from SlipOK Dashboard -> API endpoint trailing number)
 *  - SLIPOK_API_KEY               (from SlipOK Dashboard -> x-authorization key)
 *  - SLIP_RECEIVER_ACCOUNT_DIGITS (optional, e.g. your full PromptPay phone/account digits for receiver check)
 *  - SLIP_RECEIVER_NAME_HINT      (optional, e.g. 'ดำริ' or your Thai/English account surname)
 *  - EASYSLIP_API_KEY             (optional fallback/upgrade if switching from SlipOK to EasySlip later)
 */

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });

// --- Self-contained BOT Mini-QR CRC-16/CCITT-FALSE Validator (Zero Quota Cost) ---
function computeCrc16Ccitt(input: string): string {
  let crc = 0xffff;
  for (let i = 0; i < input.length; i++) {
    crc ^= (input.charCodeAt(i) & 0xff) << 8;
    for (let bit = 0; bit < 8; bit++) {
      crc = (crc & 0x8000) !== 0 ? ((crc << 1) ^ 0x1021) & 0xffff : (crc << 1) & 0xffff;
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, "0");
}

function parseTlvMap(payload: string): Record<string, string> | null {
  const map: Record<string, string> = {};
  let i = 0;
  while (i < payload.length) {
    if (i + 4 > payload.length) return null;
    const tag = payload.slice(i, i + 2);
    const lenStr = payload.slice(i + 2, i + 4);
    if (!/^\d{2}$/.test(lenStr)) return null;
    const len = parseInt(lenStr, 10);
    const end = i + 4 + len;
    if (end > payload.length) return null;
    map[tag] = payload.slice(i + 4, end);
    i = end;
  }
  return map;
}

function parseMiniQr(rawInput?: string | null) {
  const raw = String(rawInput || "").trim();
  if (raw.length < 24) return { isValid: false, transRef: null, sendingBank: null, error: "QR สั้นเกินไป" };
  const root = parseTlvMap(raw);
  if (!root || !root["00"] || !root["91"]) {
    return { isValid: false, transRef: null, sendingBank: null, error: "ไม่ใช่ Mini QR มาตรฐาน ธปท." };
  }
  const crcIdx = raw.lastIndexOf("9104");
  if (crcIdx < 0 || crcIdx + 8 !== raw.length) {
    return { isValid: false, transRef: null, sendingBank: null, error: "โครงสร้าง CRC ไม่ถูกต้อง" };
  }
  const declared = raw.slice(crcIdx + 4).toUpperCase();
  const computed = computeCrc16Ccitt(raw.slice(0, crcIdx + 4));
  if (declared !== computed) {
    return { isValid: false, transRef: null, sendingBank: null, error: "รหัสตรวจ CRC-16 ไม่ผ่าน (QR อาจถูกแก้ไข)" };
  }
  const nested = parseTlvMap(root["00"]);
  const sendingBank = nested?.["01"] || null;
  const transRef = nested?.["02"] || null;
  if (!sendingBank || !/^\d{3}$/.test(sendingBank) || !transRef || transRef.length < 8) {
    return { isValid: false, transRef, sendingBank, error: "ไม่พบรหัสธนาคารหรือ transRef ใน QR" };
  }
  return { isValid: true, transRef, sendingBank, error: null };
}

function parseBangkokTimestampMs(transTimestamp?: string | null, transDate?: string | null, transTime?: string | null): number | null {
  if (transTimestamp) {
    const ms = new Date(transTimestamp).getTime();
    if (Number.isFinite(ms)) return ms;
  }
  const d = String(transDate || "").replace(/[^0-9]/g, "");
  const t = String(transTime || "").trim();
  if (d.length === 8) {
    const hhmmss = /^\d{2}:\d{2}(:\d{2})?$/.test(t) ? (t.length === 5 ? `${t}:00` : t) : "00:00:00";
    const ms = new Date(`${d.slice(0, 4)}-${d.slice(4, 6)}-${d.slice(6, 8)}T${hhmmss}+07:00`).getTime();
    if (Number.isFinite(ms)) return ms;
  }
  return null;
}

function matchesMaskedReceiverAccount(
  expectedDigitsRaw: string,
  candidateRawList: Array<string | null | undefined>
): boolean {
  const rawExpected = String(expectedDigitsRaw || "").replace(/[^0-9]/g, "");
  if (rawExpected.length < 4) return false;

  const expectedVariants = new Set<string>([rawExpected]);
  if (rawExpected.length === 10 && rawExpected.startsWith("0")) {
    expectedVariants.add(`66${rawExpected.slice(1)}`);
    expectedVariants.add(`0066${rawExpected.slice(1)}`);
  } else if (rawExpected.length === 11 && rawExpected.startsWith("66")) {
    expectedVariants.add(`0${rawExpected.slice(2)}`);
    expectedVariants.add(`00${rawExpected}`);
  } else if (rawExpected.length === 13 && rawExpected.startsWith("0066")) {
    expectedVariants.add(`0${rawExpected.slice(4)}`);
    expectedVariants.add(rawExpected.slice(2));
  }

  for (const rawItem of candidateRawList) {
    const cleaned = String(rawItem || "").replace(/[\s-]/g, "");
    if (!cleaned) continue;

    if (/[xX*]/.test(cleaned)) {
      if (!/^[0-9xX*]+$/.test(cleaned)) continue;
      for (const exp of expectedVariants) {
        if (cleaned.length === exp.length) {
          let visibleCount = 0;
          let allMatch = true;
          for (let i = 0; i < cleaned.length; i++) {
            const ch = cleaned[i];
            if (ch >= "0" && ch <= "9") {
              visibleCount++;
              if (ch !== exp[i]) {
                allMatch = false;
                break;
              }
            }
          }
          if (allMatch && visibleCount >= 4) return true;
        }
        if (cleaned.length < exp.length && /^[xX*]+[0-9]{4,}$/.test(cleaned)) {
          const tailDigits = cleaned.replace(/^[xX*]+/, "");
          if (tailDigits.length >= 4 && exp.endsWith(tailDigits)) return true;
        }
        if (exp.length <= 6 && /^[xX*]+[0-9]{4,}$/.test(cleaned)) {
          const tailDigits = cleaned.replace(/^[xX*]+/, "");
          if (tailDigits === exp) return true;
        }
      }
      continue;
    }

    if (/^[0-9]+$/.test(cleaned) && cleaned.length >= 4) {
      for (const exp of expectedVariants) {
        if (cleaned === exp) return true;
        if (exp.length <= 6 && cleaned.endsWith(exp)) return true;
        if (cleaned.length <= 6 && exp.endsWith(cleaned)) return true;
      }
    }
  }
  return false;
}

interface ProviderVerifyNormalized {
  outcome: "verified" | "hard_reject" | "fallback_manual";
  provider: "slipok" | "easyslip" | "none";
  reason?: string;
  transRef?: string;
  sendingBank?: string;
  senderName?: string;
  amount?: number;
  transDate?: string;
  transTime?: string;
  transTimestamp?: string;
  receiverAccount?: string;
  receiverAccounts?: string[];
  receiverName?: string;
  receiverDisplayName?: string;
}

function decodeBase64SlipImage(rawBase64?: string | null): {
  blob: Blob;
  fileName: string;
  mimeType: string;
} | null {
  const input = String(rawBase64 || "").trim();
  if (!input || input.length < 64) return null;
  const cleaned = input.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, "").replace(/\s+/g, "");
  // Cap at ~6 MB decoded (~8M base64 chars) to protect Edge memory & SlipOK quota
  if (cleaned.length > 8_200_000) return null;
  try {
    const binStr = atob(cleaned);
    const len = binStr.length;
    if (len < 32 || len > 6 * 1024 * 1024) return null;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
    // Verify genuine JPEG / PNG / WEBP magic bytes before spending any SlipOK quota
    const isJpeg = bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff;
    const isPng = bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47;
    const isWebp =
      bytes[0] === 0x52 &&
      bytes[1] === 0x49 &&
      bytes[2] === 0x46 &&
      bytes[3] === 0x46 &&
      bytes[8] === 0x57 &&
      bytes[9] === 0x45 &&
      bytes[10] === 0x42 &&
      bytes[11] === 0x50;
    if (!isJpeg && !isPng && !isWebp) return null;
    const mimeType = isPng ? "image/png" : isWebp ? "image/webp" : "image/jpeg";
    const fileName = isPng ? "slip.png" : isWebp ? "slip.webp" : "slip.jpg";
    return { blob: new Blob([bytes], { type: mimeType }), fileName, mimeType };
  } catch {
    return null;
  }
}

async function verifyWithSlipOk(params: {
  branchId: string;
  apiKey: string;
  qrPayload?: string | null;
  imageBlob?: Blob | null;
  fileName?: string;
  expectedAmount: number;
  logToSlipOk?: boolean;
}): Promise<ProviderVerifyNormalized> {
  const endpoint = `https://api.slipok.com/api/line/apikey/${encodeURIComponent(params.branchId)}`;
  const form = new FormData();
  if (params.qrPayload && params.qrPayload.trim().length >= 24) {
    form.append("data", params.qrPayload.trim());
  } else if (params.imageBlob) {
    form.append("files", params.imageBlob, params.fileName || "slip.jpg");
  } else {
    return { outcome: "fallback_manual", provider: "slipok", reason: "ไม่พบไฟล์ภาพหรือข้อมูล QR สำหรับตรวจสอบ" };
  }
  form.append("log", params.logToSlipOk === false ? "false" : "true");
  if (Number.isFinite(params.expectedAmount) && params.expectedAmount > 0) {
    form.append("amount", String(Number(params.expectedAmount.toFixed(2))));
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let resp: Response;
  try {
    resp = await fetch(endpoint, {
      method: "POST",
      headers: { "x-authorization": params.apiKey },
      body: form,
      signal: controller.signal,
    });
  } catch (err: any) {
    return {
      outcome: "fallback_manual",
      provider: "slipok",
      reason: err?.name === "AbortError" ? "ระบบตรวจสลิปหมดเวลาชั่วคราว — ส่งให้แอดมินตรวจสอบ" : "ระบบตรวจสลิปไม่ตอบสนองชั่วคราว",
    };
  } finally {
    clearTimeout(timer);
  }

  let payload: any = null;
  try {
    payload = await resp.json();
  } catch {
    return { outcome: "fallback_manual", provider: "slipok", reason: "ระบบตรวจสลิปไม่ตอบสนองชั่วคราว" };
  }

  if (resp.ok && payload?.success && payload?.data?.success) {
    const d = payload.data;
    return {
      outcome: "verified",
      provider: "slipok",
      transRef: String(d.transRef || ""),
      sendingBank: String(d.sendingBank || ""),
      senderName: String(d.sender?.displayName || d.sender?.name || ""),
      amount: Number(d.amount ?? d.paidLocalAmount ?? 0),
      transDate: d.transDate ? String(d.transDate) : undefined,
      transTime: d.transTime ? String(d.transTime) : undefined,
      transTimestamp: d.transTimestamp ? String(d.transTimestamp) : undefined,
      receiverAccount: d.receiver?.account?.value || d.receiver?.proxy?.value || "",
      receiverAccounts: [d.receiver?.account?.value, d.receiver?.proxy?.value].filter(Boolean).map(String),
      receiverName: d.receiver?.name || "",
      receiverDisplayName: d.receiver?.displayName || "",
    };
  }

  // SlipOK standard error codes:
  // 1012 = Duplicate slip, 1013 = Amount mismatch, 1014 = Receiver account mismatch -> HARD REJECT!
  // 1007 = No QR / unreadable image, 1008 = Not a payment QR, 1010 = Bank delay -> Fallback to admin review
  const code = Number(payload?.code || 0);
  const apiMsg = String(payload?.message || "");
  if (code === 1012) {
    return { outcome: "hard_reject", provider: "slipok", reason: "สลิปนี้ถูกใช้งานไปแล้วในระบบธนาคาร (สลิปซ้ำ)" };
  }
  if (code === 1013) {
    return { outcome: "hard_reject", provider: "slipok", reason: "ยอดเงินในสลิปไม่ตรงกับยอดคำสั่งซื้อ กรุณาตรวจสอบยอดโอน" };
  }
  if (code === 1014) {
    return { outcome: "hard_reject", provider: "slipok", reason: "บัญชีผู้รับเงินในสลิปไม่ตรงกับบัญชีรับเงินของ DUMRI" };
  }

  return {
    outcome: "fallback_manual",
    provider: "slipok",
    reason: apiMsg || `ไม่สามารถอ่าน QR อัตโนมัติได้ชั่วคราว (code ${code || resp.status}) — ส่งให้แอดมินตรวจสอบ`,
  };
}

async function verifyWithEasySlip(params: {
  apiKey: string;
  qrPayload?: string | null;
  imageBlob?: Blob | null;
}): Promise<ProviderVerifyNormalized> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  let resp: Response;
  try {
    if (params.qrPayload && params.qrPayload.trim().length >= 24) {
      resp = await fetch(
        `https://developer.easyslip.com/api/v1/verify?payload=${encodeURIComponent(params.qrPayload.trim())}`,
        { method: "GET", headers: { Authorization: `Bearer ${params.apiKey}` }, signal: controller.signal }
      );
    } else if (params.imageBlob) {
      const form = new FormData();
      form.append("file", params.imageBlob, "slip.jpg");
      resp = await fetch("https://developer.easyslip.com/api/v1/verify", {
        method: "POST",
        headers: { Authorization: `Bearer ${params.apiKey}` },
        body: form,
        signal: controller.signal,
      });
    } else {
      return { outcome: "fallback_manual", provider: "easyslip", reason: "ไม่พบข้อมูลสลิป" };
    }
  } catch (err: any) {
    return {
      outcome: "fallback_manual",
      provider: "easyslip",
      reason: err?.name === "AbortError" ? "EasySlip หมดเวลาชั่วคราว — ส่งให้แอดมินตรวจสอบ" : "EasySlip ไม่ตอบสนองชั่วคราว",
    };
  } finally {
    clearTimeout(timer);
  }

  let payload: any = null;
  try {
    payload = await resp.json();
  } catch {
    return { outcome: "fallback_manual", provider: "easyslip", reason: "EasySlip ไม่ตอบสนองชั่วคราว" };
  }

  if (resp.ok && payload?.status === 200 && payload?.data) {
    const d = payload.data;
    return {
      outcome: "verified",
      provider: "easyslip",
      transRef: String(d.transRef || ""),
      sendingBank: String(d.sender?.bank?.id || ""),
      amount: Number(d.amount?.amount ?? 0),
      transTimestamp: d.date ? String(d.date) : undefined,
      receiverAccount: d.receiver?.account?.bank?.account || d.receiver?.account?.proxy?.account || "",
      receiverAccounts: [d.receiver?.account?.bank?.account, d.receiver?.account?.proxy?.account].filter(Boolean).map(String),
      receiverName: d.receiver?.account?.name?.en || "",
      receiverDisplayName: d.receiver?.account?.name?.th || "",
    };
  }

  if (payload?.message === "duplicate_slip") {
    return { outcome: "hard_reject", provider: "easyslip", reason: "สลิปนี้ถูกใช้งานไปแล้ว (สลิปซ้ำ)" };
  }

  return {
    outcome: "fallback_manual",
    provider: "easyslip",
    reason: payload?.message || "ไม่สามารถตรวจสลิปอัตโนมัติได้ชั่วคราว — ส่งให้แอดมินตรวจสอบ",
  };
}

function sanitizeSlipOkSecrets(rawBranchId: string, rawApiKey: string) {
  let branchId = rawBranchId.trim().replace(/^["'<]+|["'>]+$/g, "");
  let branchFormat: "numeric" | "url_extracted" | "invalid" = "invalid";
  const urlMatch = branchId.match(/apikey\/(\d+)/i);
  if (urlMatch) {
    branchId = urlMatch[1];
    branchFormat = "url_extracted";
  } else if (/^\d+$/.test(branchId)) {
    branchFormat = "numeric";
  }

  const trimmedKey = rawApiKey.trim();
  const strippedKey = trimmedKey
    .replace(/^x-authorization\s*[:=]\s*/i, "")
    .replace(/^authorization\s*[:=]\s*/i, "")
    .replace(/^bearer\s+/i, "")
    .replace(/^["'<]+|["'>]+$/g, "")
    .trim();
  const keyFormat: "clean" | "sanitized" | "empty" = !strippedKey
    ? "empty"
    : strippedKey === trimmedKey && trimmedKey === rawApiKey
    ? "clean"
    : "sanitized";

  return { branchId, apiKey: strippedKey, branchFormat, keyFormat };
}

async function resolveCallerAuth(
  req: Request,
  supabaseUrl: string,
  anonKey: string,
  adminClient: ReturnType<typeof createClient>
): Promise<{
  authUserId: string | null;
  dbUser: { id: number; role: string; status: string } | null;
  isSuperAdmin: boolean;
}> {
  const authHeader = req.headers.get("Authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!jwt || (anonKey && jwt === anonKey)) {
    return { authUserId: null, dbUser: null, isSuperAdmin: false };
  }

  const userClient = createClient(supabaseUrl, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
  });
  const { data: authData } = await userClient.auth.getUser(jwt);
  if (!authData?.user) {
    return { authUserId: null, dbUser: null, isSuperAdmin: false };
  }

  const authUserId = authData.user.id;
  const { data: resolvedUser } = await adminClient
    .from("users")
    .select("id, role, status")
    .eq("auth_uid", authUserId)
    .maybeSingle();

  const dbUser = (resolvedUser as { id: number; role: string; status: string } | null) || null;
  let isSuperAdmin = false;
  if (dbUser && dbUser.status === "active" && dbUser.role === "admin") {
    const { data: adminProfile } = await adminClient
      .from("admin_profiles")
      .select("admin_level, is_active")
      .eq("user_id", dbUser.id)
      .maybeSingle();
    if (
      adminProfile &&
      adminProfile.is_active === true &&
      (adminProfile.admin_level === "owner" || adminProfile.admin_level === "super_admin")
    ) {
      isSuperAdmin = true;
    }
  }

  return { authUserId, dbUser, isSuperAdmin };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS });
  }

  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ ok: false, error: "Server configuration incomplete" }, 500);
  }
  const adminClient = createClient(supabaseUrl, serviceRoleKey);

  // Safe health & SlipOK live connection/quota check (STRICT Super Admin JWT only — NEVER public!)
  if (req.method === "GET") {
    const caller = await resolveCallerAuth(req, supabaseUrl, anonKey, adminClient);
    if (!caller.authUserId || !caller.dbUser || caller.dbUser.status !== "active") {
      return json({ ok: false, error: "Unauthorized: Super Admin authentication required" }, 401);
    }
    if (!caller.isSuperAdmin) {
      return json({ ok: false, error: "Forbidden: Super Admin access required" }, 403);
    }

    const rawBranch = Deno.env.get("SLIPOK_BRANCH_ID") || "";
    const rawKey = Deno.env.get("SLIPOK_API_KEY") || "";
    const { branchId, apiKey } = sanitizeSlipOkSecrets(rawBranch, rawKey);
    const recvDigits = (Deno.env.get("SLIP_RECEIVER_ACCOUNT_DIGITS") || "").replace(/[^0-9]/g, "");
    const recvName = (Deno.env.get("SLIP_RECEIVER_NAME_HINT") || "").trim();
    const easyKey = (Deno.env.get("EASYSLIP_API_KEY") || "").trim();

    let slipokLive: Record<string, unknown> = {
      checked: false,
      connected: false,
      reason: "ยังไม่ได้ตั้งค่า SLIPOK_BRANCH_ID หรือ SLIPOK_API_KEY",
    };

    if (branchId && apiKey) {
      try {
        const qResp = await fetch(
          `https://api.slipok.com/api/line/apikey/${encodeURIComponent(branchId)}/quota`,
          {
            method: "GET",
            headers: { "x-authorization": apiKey },
          }
        );
        const qJson: any = await qResp.json().catch(() => null);
        if (qResp.ok && qJson?.success && qJson?.data) {
          slipokLive = {
            checked: true,
            connected: true,
            quota: qJson.data.quota ?? null,
            overQuota: qJson.data.overQuota ?? 0,
          };
        } else {
          // Also probe POST endpoint with empty JSON body (0 quota spent) to distinguish /quota quirk vs invalid API key
          const pResp = await fetch(
            `https://api.slipok.com/api/line/apikey/${encodeURIComponent(branchId)}`,
            {
              method: "POST",
              headers: {
                "x-authorization": apiKey,
                "Content-Type": "application/json",
              },
              body: JSON.stringify({}),
            }
          );
          const pJson: any = await pResp.json().catch(() => null);
          const postAuthPassed = pResp.status !== 401 && Number(pJson?.code || 0) !== 1002;
          if (postAuthPassed) {
            slipokLive = {
              checked: true,
              connected: true,
              verifyEndpointReady: true,
              note: "ยืนยัน Branch ID และ API Key กับ SlipOK สำเร็จแล้ว (พร้อมตรวจสลิปอัตโนมัติทันที)",
            };
          } else {
            slipokLive = {
              checked: true,
              connected: false,
              httpStatus: pResp.status,
              code: pJson?.code ?? qJson?.code ?? null,
              message: pJson?.message || qJson?.message || "SlipOK ปฏิเสธการเชื่อมต่อ กรุณาตรวจ Branch ID และ API Key",
            };
          }
        }
      } catch (e: any) {
        slipokLive = {
          checked: true,
          connected: false,
          message: e?.message || "ไม่สามารถติดต่อ api.slipok.com ได้",
        };
      }
    }

    return json({
      ok: true,
      service: "auto-verify-slip",
      secrets: {
        SLIPOK_BRANCH_ID: Boolean(branchId),
        SLIPOK_API_KEY: Boolean(apiKey),
        SLIP_RECEIVER_ACCOUNT_DIGITS: recvDigits.length >= 4,
        SLIP_RECEIVER_NAME_HINT: recvName.length >= 2,
        EASYSLIP_API_KEY: Boolean(easyKey),
      },
      slipokLive,
    });
  }

  if (req.method !== "POST") {
    return json({ ok: false, error: "Method not allowed" }, 405);
  }

  try {
    const body = await req.json();
    const verifyMode = String(body?.verify_mode || "order");
    const requestedTestOnly = Boolean(body?.is_test_only);
    const serviceType = String(body?.service_type || "ride");
    const orderRef = String(body?.order_ref || "").trim().slice(0, 80);
    const orderId = Number(body?.order_id || 0);
    const paymentMethod = String(body?.payment_method || "promptpay");
    const slipUrl = String(body?.slip_url || "").trim();
    const slipBase64 = body?.slip_base64 ? String(body.slip_base64) : null;
    const slipHash = body?.slip_hash ? String(body.slip_hash).trim() : null;
    const qrPayload = body?.qr_payload ? String(body.qr_payload).trim() : null;
    const clientExpectedAmount = Number(body?.expected_amount || 0);
    const clientPlacedAt = body?.placed_at ? String(body.placed_at) : null;

    // 1. Strict JWT authentication for ALL modes (no anonymous/anonKey SlipOK quota abuse!)
    const { authUserId, dbUser, isSuperAdmin } = await resolveCallerAuth(
      req,
      supabaseUrl,
      anonKey,
      adminClient
    );

    if (!authUserId || !dbUser || dbUser.status !== "active") {
      return json(
        { ok: false, mode: "rejected", code: "UNAUTHORIZED", error: "กรุณาเข้าสู่ระบบก่อนตรวจสอบสลิป" },
        401
      );
    }

    // Security Gate: is_test_only is STRICTLY Super Admin standalone dry-run ONLY (never touches orders/payments)
    if (requestedTestOnly) {
      if (!isSuperAdmin) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "FORBIDDEN_TEST_MODE",
            error: "โหมดทดสอบสลิปสงวนสิทธิ์เฉพาะ Super Admin เท่านั้น",
          },
          403
        );
      }
      if (verifyMode !== "standalone" || (Number.isFinite(orderId) && orderId > 0)) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "INVALID_TEST_MODE",
            error: "โหมดทดสอบสลิปไม่สามารถใช้กับคำสั่งซื้อจริงได้",
          },
          400
        );
      }
    }
    const isTestOnly = requestedTestOnly && isSuperAdmin;

    // Try resolving real DB order if orderId is given in order mode (NEVER silently downgrade invalid/missing orderId!)
    let order: any = null;
    if (verifyMode !== "standalone") {
      if (!Number.isFinite(orderId) || orderId <= 0) {
        return json(
          { ok: false, mode: "rejected", code: "INVALID_ORDER_ID", error: "กรุณาระบุรหัสคำสั่งซื้อให้ถูกต้อง" },
          400
        );
      }
      const { data: foundOrder } = await adminClient
        .from("orders")
        .select("id, order_no, bundle_group_id, customer_id, merchant_id, status, payment_method, payment_status, total_amount, placed_at")
        .eq("id", orderId)
        .maybeSingle();

      if (!foundOrder) {
        return json(
          { ok: false, mode: "rejected", code: "ORDER_NOT_FOUND", error: "ไม่พบคำสั่งซื้อในระบบ" },
          404
        );
      }
      if (Number(foundOrder.customer_id) !== Number(dbUser.id) && !isSuperAdmin) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "FORBIDDEN_ORDER",
            error: "ไม่มีสิทธิ์ส่งสลิปสำหรับคำสั่งซื้อของผู้อื่น",
          },
          403
        );
      }
      order = foundOrder;
    }

    const isStandaloneFlow = verifyMode === "standalone";
    let laundryAuthoritativeAmount: number | null = null;
    let laundryAuthoritativeRefTime: string | null = null;

    if (!isStandaloneFlow) {
      if (order.payment_method === "cash") {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "CASH_ORDER_NOT_ELIGIBLE",
            error: "ออเดอร์นี้เลือกชำระเป็นเงินสด ไม่สามารถแนบสลิปตรวจสอบอัตโนมัติได้",
          },
          400
        );
      }
      if (slipUrl.length < 5 && !slipBase64) {
        return json({ ok: false, mode: "rejected", error: "ข้อมูลคำสั่งซื้อหรือไฟล์สลิปไม่ครบถ้วน" }, 400);
      }
      if (order.payment_status === "paid") {
        return json({ ok: true, mode: "auto_approved", message: "ออเดอร์นี้ได้รับการยืนยันชำระเงินแล้ว" });
      }
      if (!["pending_payment", "placed"].includes(order.status)) {
        return json({ ok: false, mode: "rejected", error: "สถานะคำสั่งซื้อนี้ไม่รองรับการส่งสลิปแล้ว" }, 400);
      }
    } else {
      // Standalone QR verification (Super Admin Test Payment, pre-order Ride/Express, or DUMRI Laundry QR / Difference QR)
      if (!slipBase64 && !qrPayload && slipUrl.length < 5) {
        return json({ ok: false, mode: "rejected", error: "กรุณาแนบภาพสลิปการโอนเงินก่อนกดยืนยัน" }, 400);
      }

      if (!isTestOnly && serviceType === "laundry" && !orderRef) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "MISSING_LAUNDRY_ORDER_REF",
            error: "กรุณาระบุเลขที่คำสั่งซัก-อบผ้าก่อนตรวจสอบสลิป",
          },
          400
        );
      }

      const isLaundryDiffRef = !isTestOnly && serviceType === "laundry" && orderRef.endsWith("-DIFF");
      if (!isTestOnly && serviceType === "laundry" && orderRef) {
        const lookupOrderNo = isLaundryDiffRef ? orderRef.slice(0, -5) : orderRef;
        const { data: laundryRow } = await adminClient
          .from("laundry_orders")
          .select(
            "id, order_no, customer_id, status, payment_status, total_amount, paid_amount, extra_charge_amount, extra_charge_status, qr_requested_at, extra_charge_requested_at, created_at"
          )
          .eq("order_no", lookupOrderNo)
          .maybeSingle();

        if (!laundryRow) {
          return json(
            { ok: false, mode: "rejected", code: "ORDER_NOT_FOUND", error: "ไม่พบคำสั่งซัก-อบผ้าในระบบ" },
            404
          );
        }
        if (Number(laundryRow.customer_id) !== Number(dbUser.id) && !isSuperAdmin) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "FORBIDDEN_ORDER",
              error: "ไม่มีสิทธิ์ส่งสลิปสำหรับคำสั่งซัก-อบผ้าของผู้อื่น",
            },
            403
          );
        }
        if (["completed", "cancelled"].includes(String(laundryRow.status || ""))) {
          return json(
            { ok: false, mode: "rejected", error: "คำสั่งซัก-อบผ้านี้ปิดงานหรือยกเลิกไปแล้ว" },
            400
          );
        }
        if (isLaundryDiffRef) {
          const diffAmt = Number(laundryRow.extra_charge_amount || 0);
          if (
            !["awaiting_qr", "rejected"].includes(String(laundryRow.extra_charge_status || "")) ||
            diffAmt <= 0
          ) {
            return json(
              { ok: false, mode: "rejected", error: "ไม่มียอดส่วนต่างน้ำหนักผ้าเพิ่มที่รอชำระในขณะนี้" },
              400
            );
          }
          laundryAuthoritativeAmount = Number(diffAmt.toFixed(2));
          laundryAuthoritativeRefTime = String(
            laundryRow.extra_charge_requested_at || laundryRow.created_at || ""
          );
        } else {
          if (String(laundryRow.payment_status) === "paid") {
            return json({
              ok: true,
              mode: "auto_approved",
              message: "คำสั่งซัก-อบผ้านี้ได้รับการยืนยันชำระเงินแล้ว",
            });
          }
          laundryAuthoritativeAmount = Number(Number(laundryRow.total_amount || 0).toFixed(2));
          laundryAuthoritativeRefTime = String(laundryRow.created_at || "");
        }
      }

      const effectiveStandaloneMin = isLaundryDiffRef ? 1 : 20;
      const effectiveCheckAmt =
        laundryAuthoritativeAmount !== null ? laundryAuthoritativeAmount : clientExpectedAmount;

      if (!Number.isFinite(effectiveCheckAmt) || effectiveCheckAmt <= 0) {
        return json({ ok: false, mode: "rejected", error: "ไม่พบยอดเงินที่ต้องตรวจสอบ" }, 400);
      }
      if (!isTestOnly && effectiveCheckAmt < effectiveStandaloneMin) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "INVALID_STANDALONE_AMOUNT",
            error: `ยอดชำระบริการขั้นต่ำต้องไม่น้อยกว่า ฿${effectiveStandaloneMin} (ไม่สามารถตรวจสอบสลิปยอดต่ำกว่าเกณฑ์ได้)`,
          },
          400
        );
      }
    }

    // 2. ZERO-COST PRE-FILTER #1: Duplicate slip_hash across BOTH payments & verified_standalone_slips (0 SlipOK quota!)
    if (slipHash && !isTestOnly) {
      let dupPayQuery = adminClient
        .from("payments")
        .select("order_id")
        .eq("slip_hash", slipHash)
        .in("status", ["pending", "paid"])
        .limit(1);
      if (order) {
        dupPayQuery = dupPayQuery.neq("order_id", order.id);
      }
      const { data: dupHash } = await dupPayQuery.maybeSingle();

      if (dupHash) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "DUPLICATE_SLIP_HASH",
            error: `ตรวจพบการใช้รูปสลิปซ้ำกับคำสั่งซื้ออื่น (#${dupHash.order_id}) ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ`,
          },
          409
        );
      }

      const [
        { data: dupStandaloneHash },
        { data: dupTopupHash },
        { data: dupLaundryInitHash },
        { data: dupLaundryDiffHash },
      ] = await Promise.all([
        adminClient
          .from("verified_standalone_slips")
          .select("order_ref")
          .eq("slip_hash", slipHash)
          .limit(1)
          .maybeSingle(),
        adminClient
          .from("rider_credit_topup_requests")
          .select("request_code")
          .eq("slip_hash", slipHash)
          .in("status", ["pending", "approved"])
          .limit(1)
          .maybeSingle(),
        adminClient
          .from("laundry_orders")
          .select("order_no")
          .eq("payment_slip_hash", slipHash)
          .or("payment_status.eq.paid,slip_verify_status.eq.pending_admin")
          .limit(1)
          .maybeSingle(),
        adminClient
          .from("laundry_orders")
          .select("order_no")
          .eq("extra_charge_slip_hash", slipHash)
          .in("extra_charge_status", ["paid", "pending_admin"])
          .limit(1)
          .maybeSingle(),
      ]);

      if (dupStandaloneHash) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "DUPLICATE_SLIP_HASH",
            error: `ตรวจพบการใช้รูปสลิปซ้ำกับรายการอื่น (${dupStandaloneHash.order_ref}) ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ`,
          },
          409
        );
      }
      if (dupTopupHash) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "DUPLICATE_SLIP_HASH",
            error: `ตรวจพบการใช้รูปสลิปซ้ำกับคำขอเติมเครดิต (${dupTopupHash.request_code}) ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ`,
          },
          409
        );
      }
      if (dupLaundryInitHash || dupLaundryDiffHash) {
        const refNo = dupLaundryInitHash?.order_no || `${dupLaundryDiffHash?.order_no}-DIFF`;
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "DUPLICATE_SLIP_HASH",
            error: `ตรวจพบการใช้รูปสลิปซ้ำกับงานซัก-อบผ้า (${refNo}) ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ`,
          },
          409
        );
      }
    }

    // 3. ZERO-COST PRE-FILTER #2: BOT Mini-QR CRC-16 + transRef duplicate check (0 SlipOK quota spent!)
    let preParsedTransRef: string | null = null;
    if (qrPayload) {
      const parsedQr = parseMiniQr(qrPayload);
      if (!parsedQr.isValid) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "INVALID_MINI_QR",
            error: `สลิปไม่ผ่านการตรวจ Mini QR: ${parsedQr.error}`,
          },
          400
        );
      }
      preParsedTransRef = parsedQr.transRef;
      if (preParsedTransRef && !isTestOnly) {
        let dupRefQuery = adminClient
          .from("payments")
          .select("order_id")
          .eq("bank_trans_ref", preParsedTransRef)
          .in("status", ["pending", "paid"])
          .limit(1);
        if (order) {
          dupRefQuery = dupRefQuery.neq("order_id", order.id);
        }
        const { data: dupRef } = await dupRefQuery.maybeSingle();

        if (dupRef) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "DUPLICATE_TRANS_REF",
              error: `รหัสอ้างอิงสลิปธนาคารนี้ถูกใช้ชำระคำสั่งซื้ออื่นไปแล้ว (#${dupRef.order_id})`,
            },
            409
          );
        }

        const [{ data: dupStandaloneRef }, { data: dupTopupRef }] = await Promise.all([
          adminClient
            .from("verified_standalone_slips")
            .select("order_ref")
            .eq("bank_trans_ref", preParsedTransRef)
            .limit(1)
            .maybeSingle(),
          adminClient
            .from("rider_credit_topup_requests")
            .select("request_code")
            .eq("bank_trans_ref", preParsedTransRef)
            .in("status", ["pending", "approved"])
            .limit(1)
            .maybeSingle(),
        ]);

        if (dupStandaloneRef) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "DUPLICATE_TRANS_REF",
              error: `รหัสอ้างอิงสลิปธนาคารนี้ถูกใช้ชำระรายการอื่นไปแล้ว (${dupStandaloneRef.order_ref})`,
            },
            409
          );
        }
        if (dupTopupRef) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "DUPLICATE_TRANS_REF",
              error: `รหัสอ้างอิงสลิปธนาคารนี้ถูกใช้เติมเครดิตไรเดอร์ไปแล้ว (${dupTopupRef.request_code})`,
            },
            409
          );
        }
      }
    }

    // 4. Prepare slip image blob (from decoded base64 OR private storage bucket)
    const { branchId: slipOkBranchId, apiKey: slipOkApiKey } = sanitizeSlipOkSecrets(
      Deno.env.get("SLIPOK_BRANCH_ID") || "",
      Deno.env.get("SLIPOK_API_KEY") || ""
    );
    const easySlipApiKey = (Deno.env.get("EASYSLIP_API_KEY") || "").trim();
    let bundleExpectedAmount: number | null = null;
    if (order?.bundle_group_id) {
      const { data: bundleSibs } = await adminClient
        .from("orders")
        .select("id, total_amount, status, payment_status")
        .eq("bundle_group_id", order.bundle_group_id)
        .neq("payment_status", "paid")
        .in("status", ["pending_payment", "placed"]);
      if (Array.isArray(bundleSibs) && bundleSibs.length > 0) {
        bundleExpectedAmount = Number(
          bundleSibs
            .reduce((sum: number, row: any) => sum + Number(row?.total_amount || 0), 0)
            .toFixed(2)
        );
      }
    }
    const expectedAmount = order
      ? bundleExpectedAmount !== null && bundleExpectedAmount > 0
        ? bundleExpectedAmount
        : Number(order.total_amount || 0)
      : laundryAuthoritativeAmount !== null
      ? laundryAuthoritativeAmount
      : clientExpectedAmount;

    let decodedInlineImage: { blob: Blob; fileName: string; mimeType: string } | null = null;
    if (slipBase64) {
      decodedInlineImage = decodeBase64SlipImage(slipBase64);
      if (!decodedInlineImage && !qrPayload && !slipUrl) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "INVALID_IMAGE_FILE",
            error: "ไฟล์ที่แนบไม่ใช่รูปภาพสลิปที่รองรับ (รองรับ JPG, PNG, WEBP ขนาดไม่เกิน 6 MB)",
          },
          400
        );
      }
    }

    let providerResult: ProviderVerifyNormalized = {
      outcome: "fallback_manual",
      provider: "none",
      reason: "ยังไม่ได้ตั้งค่า SLIPOK_BRANCH_ID / SLIPOK_API_KEY ใน Supabase Secrets — ส่งให้แอดมินตรวจสอบ",
    };

    let effectiveSlipHash: string | null = null;
    let downloadedStorageBlob: Blob | null = null;
    let downloadedFileName = "slip.jpg";
    let normalizedStorageSlipPath = "";
    if (slipUrl && !slipUrl.startsWith("data:") && !slipUrl.startsWith("blob:") && !slipUrl.includes("..")) {
      const normalizedSupabasePrefix = supabaseUrl.replace(/\/+$/, "");
      if (slipUrl.startsWith(`${normalizedSupabasePrefix}/storage/v1/object/`)) {
        const m = slipUrl.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/payment-slips\/([^?]+)/);
        if (m) {
          try {
            normalizedStorageSlipPath = decodeURIComponent(m[1]).replace(/^\/+/, "");
          } catch {}
        }
      } else if (!slipUrl.startsWith("http://") && !slipUrl.startsWith("https://") && !slipUrl.startsWith("/") && !slipUrl.startsWith("file:")) {
        normalizedStorageSlipPath = slipUrl.split("?")[0].replace(/^\/+/, "");
      }
    }

    if (!decodedInlineImage && normalizedStorageSlipPath && !normalizedStorageSlipPath.includes("..")) {
      // Strict tenant ownership check: caller may ONLY download slips inside their own user folder (prevents cross-tenant IDOR)
      const ownSlipRegex = new RegExp(`^${dbUser.id}/[a-zA-Z0-9_-]+/[^/\\\\]+$`);
      const ownFlatRegex = new RegExp(`^${dbUser.id}/[^/\\\\]+$`);
      if (
        !isSuperAdmin &&
        (!normalizedStorageSlipPath.startsWith(`${dbUser.id}/`) ||
          (!ownSlipRegex.test(normalizedStorageSlipPath) && !ownFlatRegex.test(normalizedStorageSlipPath)))
      ) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "FORBIDDEN_SLIP_PATH",
            error: "ไม่มีสิทธิ์เข้าถึงไฟล์สลิปของผู้ใช้งานรายอื่น",
          },
          403
        );
      }
      const { data: downloaded } = await adminClient.storage.from("payment-slips").download(normalizedStorageSlipPath);
      if (downloaded) {
        downloadedStorageBlob = downloaded;
        const lowerSlip = normalizedStorageSlipPath.toLowerCase();
        downloadedFileName = lowerSlip.endsWith(".png")
          ? "slip.png"
          : lowerSlip.endsWith(".webp")
          ? "slip.webp"
          : "slip.jpg";
      }
    }

    const activeImageBlob: Blob | null = decodedInlineImage?.blob || downloadedStorageBlob;
    if (!isTestOnly && !activeImageBlob) {
      return json({
        ok: true,
        mode: "pending_admin_review",
        provider: "none",
        transRef: preParsedTransRef,
        reason: "ไม่พบไฟล์รูปภาพสลิปต้นฉบับสำหรับคำนวณลายนิ้วมือดิจิทัล (SHA-256) — ส่งให้แอดมินตรวจสอบ",
      });
    }
    if (activeImageBlob) {
      const digestBuf = await crypto.subtle.digest("SHA-256", await activeImageBlob.arrayBuffer());
      effectiveSlipHash = Array.from(new Uint8Array(digestBuf))
        .map((b) => b.toString(16).padStart(2, "0"))
        .join("");

      if (!isTestOnly) {
        let dupPayHashQ = adminClient
          .from("payments")
          .select("order_id")
          .eq("slip_hash", effectiveSlipHash)
          .in("status", ["pending", "paid"])
          .limit(1);
        if (order) dupPayHashQ = dupPayHashQ.neq("order_id", order.id);
        const [
          { data: dupHashAfter },
          { data: dupStandaloneAfter },
          { data: dupTopupAfter },
          { data: dupLaundryInitAfter },
          { data: dupLaundryDiffAfter },
        ] = await Promise.all([
          dupPayHashQ.maybeSingle(),
          adminClient
            .from("verified_standalone_slips")
            .select("order_ref")
            .eq("slip_hash", effectiveSlipHash)
            .limit(1)
            .maybeSingle(),
          adminClient
            .from("rider_credit_topup_requests")
            .select("request_code")
            .eq("slip_hash", effectiveSlipHash)
            .in("status", ["pending", "approved"])
            .limit(1)
            .maybeSingle(),
          adminClient
            .from("laundry_orders")
            .select("order_no")
            .eq("payment_slip_hash", effectiveSlipHash)
            .or("payment_status.eq.paid,slip_verify_status.eq.pending_admin")
            .limit(1)
            .maybeSingle(),
          adminClient
            .from("laundry_orders")
            .select("order_no")
            .eq("extra_charge_slip_hash", effectiveSlipHash)
            .in("extra_charge_status", ["paid", "pending_admin"])
            .limit(1)
            .maybeSingle(),
        ]);
        if (dupHashAfter) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "DUPLICATE_SLIP_HASH",
              error: `ตรวจพบการใช้รูปสลิปซ้ำกับคำสั่งซื้ออื่น (#${dupHashAfter.order_id}) ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ`,
            },
            409
          );
        }
        if (dupStandaloneAfter) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "DUPLICATE_SLIP_HASH",
              error: `ตรวจพบการใช้รูปสลิปซ้ำกับรายการอื่น (${dupStandaloneAfter.order_ref}) ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ`,
            },
            409
          );
        }
        if (dupTopupAfter) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "DUPLICATE_SLIP_HASH",
              error: `ตรวจพบการใช้รูปสลิปซ้ำกับคำขอเติมเครดิต (${dupTopupAfter.request_code}) ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ`,
            },
            409
          );
        }
        if (dupLaundryInitAfter || dupLaundryDiffAfter) {
          const refNo = dupLaundryInitAfter?.order_no || `${dupLaundryDiffAfter?.order_no}-DIFF`;
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "DUPLICATE_SLIP_HASH",
              error: `ตรวจพบการใช้รูปสลิปซ้ำกับงานซัก-อบผ้า (${refNo}) ระบบไม่อนุญาตให้ใช้สลิปเดิมซ้ำ`,
            },
            409
          );
        }
      }
    }

    if ((slipOkBranchId && slipOkApiKey) || easySlipApiKey) {
      // Paid SlipOK / EasySlip Quota Protection (H-3): per-user sliding-window DB rate limit
      if (!isTestOnly && dbUser?.id) {
        const { data: rateRes } = await adminClient.rpc("fn_check_and_record_slip_rate_limit", {
          p_user_id: Number(dbUser.id),
          p_context: "auto_verify_slip",
          p_max_10m: 8,
          p_max_1h: 20,
        });
        if (rateRes && rateRes.allowed === false) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "SLIP_VERIFY_RATE_LIMITED",
              error: "ส่งคำขอตรวจสอบสลิปถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง",
            },
            429
          );
        }
      }

      const imageBlob: Blob | null = activeImageBlob;
      const detectedFileName = decodedInlineImage?.fileName || downloadedFileName;

      if (slipOkBranchId && slipOkApiKey) {
        providerResult = await verifyWithSlipOk({
          branchId: slipOkBranchId,
          apiKey: slipOkApiKey,
          qrPayload,
          imageBlob,
          fileName: detectedFileName,
          expectedAmount,
          logToSlipOk: !isTestOnly,
        });
      } else if (easySlipApiKey) {
        providerResult = await verifyWithEasySlip({
          apiKey: easySlipApiKey,
          qrPayload,
          imageBlob,
        });
      }
    }

    // 5A. Hard fraud reject from bank provider
    if (providerResult.outcome === "hard_reject") {
      return json(
        {
          ok: false,
          mode: "rejected",
          code: "PROVIDER_REJECTED",
          provider: providerResult.provider,
          error: providerResult.reason || "สลิปไม่ผ่านการตรวจสอบกับธนาคาร",
        },
        400
      );
    }

    // 5B. Bank confirmed slip -> run strict 5-layer business verification
    if (providerResult.outcome === "verified") {
      const bankTransRef = providerResult.transRef || preParsedTransRef || "";
      const actualAmount = Number(providerResult.amount ?? 0);

      // Rule (a): Exact amount check (blocks 1-baht photoshop edit scam)
      if (!Number.isFinite(actualAmount) || actualAmount + 0.005 < expectedAmount) {
        return json(
          {
            ok: false,
            mode: "rejected",
            code: "AMOUNT_MISMATCH",
            error: `ยอดโอนจริงในระบบธนาคาร (฿${actualAmount.toFixed(2)}) น้อยกว่ายอดที่ต้องชำระ (฿${expectedAmount.toFixed(2)})`,
          },
          400
        );
      }

      // Rule (b): Receiver check — read env secrets FIRST, fall back to live owner_personal_bank_v1 in app_settings; FAIL-CLOSED if unconfigured!
      let expectedAcctDigits = (Deno.env.get("SLIP_RECEIVER_ACCOUNT_DIGITS") || "").replace(/[^0-9]/g, "");
      let expectedNameHint = (Deno.env.get("SLIP_RECEIVER_NAME_HINT") || "").trim().toLowerCase();
      if (expectedAcctDigits.length < 4 || expectedNameHint.length < 2) {
        const { data: bankRow } = await adminClient
          .from("app_settings")
          .select("value")
          .eq("key", "owner_personal_bank_v1")
          .maybeSingle();
        if (bankRow?.value) {
          try {
            const parsedBank = JSON.parse(String(bankRow.value));
            if (parsedBank?.is_configured === true) {
              if (expectedAcctDigits.length < 4) {
                expectedAcctDigits = String(parsedBank.account_number || parsedBank.promptpay_id || "").replace(/[^0-9]/g, "");
              }
              if (expectedNameHint.length < 2) {
                expectedNameHint = String(parsedBank.account_holder_name || "").trim().toLowerCase();
              }
            }
          } catch {}
        }
      }
      if (expectedAcctDigits.length < 4 && expectedNameHint.length < 2) {
        if (!isTestOnly) {
          return json({
            ok: true,
            mode: "pending_admin_review",
            provider: providerResult.provider,
            transRef: bankTransRef || preParsedTransRef,
            reason:
              "ยังไม่ได้ตั้งค่าบัญชีผู้รับเงินในระบบ (SLIP_RECEIVER_ACCOUNT_DIGITS / owner_personal_bank_v1) — ส่งให้แอดมินตรวจสอบเพื่อความปลอดภัย",
          });
        }
      } else {
        const candidateAccounts = [
          ...(providerResult.receiverAccounts || []),
          providerResult.receiverAccount || "",
        ];
        const recvNames = `${providerResult.receiverDisplayName || ""} ${providerResult.receiverName || ""}`.toLowerCase();
        const acctOk = expectedAcctDigits.length >= 4 && matchesMaskedReceiverAccount(expectedAcctDigits, candidateAccounts);
        const nameTokens = expectedNameHint
          .replace(/^(นาย|นางสาว|นาง|น\.ส\.|บริษัท|บจก\.|หจก\.|mr\.|mrs\.|ms\.)\s*/i, "")
          .split(/\s+/)
          .map((t) => t.trim())
          .filter((t) => t.length >= 2);
        const nameOk =
          expectedNameHint.length >= 2 &&
          (recvNames.includes(expectedNameHint) ||
            (nameTokens.length > 0 && nameTokens.some((tok) => recvNames.includes(tok))));
        const bothSameThaiScript = /[ก-๙]/.test(expectedNameHint) && /[ก-๙]/.test(recvNames);
        const receiverValid =
          expectedAcctDigits.length >= 4 && expectedNameHint.length >= 2
            ? ((acctOk && (!bothSameThaiScript || nameOk)) || (candidateAccounts.every((c) => !c.trim()) && nameOk))
            : (acctOk || nameOk);
        if (!receiverValid) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "RECEIVER_MISMATCH",
              error: "บัญชีผู้รับเงินในสลิปไม่ตรงกับบัญชีรับชำระของ DUMRI กรุณาตรวจสอบก่อนโอน",
            },
            400
          );
        }
      }

      // Rule (c): Timestamp check (server-authoritative freshness; NEVER trust client placed_at in standalone mode!)
      const slipMs = parseBangkokTimestampMs(
        providerResult.transTimestamp,
        providerResult.transDate,
        providerResult.transTime
      );
      if (slipMs !== null && !isTestOnly) {
        const authoritativePlacedIso = order?.placed_at || laundryAuthoritativeRefTime;
        if (authoritativePlacedIso) {
          const orderMs = new Date(authoritativePlacedIso).getTime();
          if (Number.isFinite(orderMs) && slipMs < orderMs - 5 * 60 * 1000) {
            return json(
              {
                ok: false,
                mode: "rejected",
                code: "SLIP_TOO_OLD",
                error: "วัน-เวลาโอนบนสลิปเก่ากว่าเวลาที่สร้างรายการชำระเงิน ไม่สามารถนำสลิปเก่ามาใช้ได้",
              },
              400
            );
          }
        } else if (slipMs < Date.now() - 15 * 60 * 1000) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "SLIP_TOO_OLD",
              error: "สลิปโอนเงินนี้มีเวลาโอนเก่าเกิน 15 นาที กรุณาโอนและแนบสลิปฉบับล่าสุด",
            },
            400
          );
        }
      }

      // Rule (d): Final cross-service DB uniqueness check
      if (bankTransRef && !isTestOnly) {
        let dupBankQuery = adminClient
          .from("payments")
          .select("order_id")
          .eq("bank_trans_ref", bankTransRef)
          .in("status", ["pending", "paid"])
          .limit(1);
        if (order) {
          dupBankQuery = dupBankQuery.neq("order_id", order.id);
        }
        const { data: dupBankRef } = await dupBankQuery.maybeSingle();

        if (dupBankRef) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "DUPLICATE_TRANS_REF",
              error: `สลิปรหัสอ้างอิง ${bankTransRef} ถูกใช้กับคำสั่งซื้ออื่นไปแล้ว (#${dupBankRef.order_id})`,
            },
            409
          );
        }

        const [{ data: dupStandaloneRef }, { data: dupTopupRef }] = await Promise.all([
          adminClient
            .from("verified_standalone_slips")
            .select("order_ref")
            .eq("bank_trans_ref", bankTransRef)
            .limit(1)
            .maybeSingle(),
          adminClient
            .from("rider_credit_topup_requests")
            .select("request_code")
            .eq("bank_trans_ref", bankTransRef)
            .in("status", ["pending", "approved"])
            .limit(1)
            .maybeSingle(),
        ]);

        if (dupStandaloneRef) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "DUPLICATE_TRANS_REF",
              error: `สลิปรหัสอ้างอิง ${bankTransRef} ถูกใช้ชำระรายการอื่นไปแล้ว (${dupStandaloneRef.order_ref})`,
            },
            409
          );
        }
        if (dupTopupRef) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "DUPLICATE_TRANS_REF",
              error: `สลิปรหัสอ้างอิง ${bankTransRef} ถูกใช้เติมเครดิตไรเดอร์ไปแล้ว (${dupTopupRef.request_code})`,
            },
            409
          );
        }
      }

      const nowIso = new Date().toISOString();

      if (!isTestOnly && !isStandaloneFlow && order) {
        const { data: liveOrdCheck } = await adminClient
          .from("orders")
          .select("id")
          .eq("id", order.id)
          .in("status", ["pending_payment", "placed"])
          .neq("payment_status", "paid")
          .maybeSingle();
        if (!liveOrdCheck) {
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "ORDER_STATE_CONFLICT",
              error: "สถานะออเดอร์เปลี่ยนแปลงระหว่างตรวจสลิป (อาจถูกยกเลิกหรือชำระเงินไปแล้ว)",
            },
            409
          );
        }

        const authoritativeMethod = String(order.payment_method || "promptpay");
        // Atomic advisory-locked payment persistence (emits payment_approved notif with target_app_variant: "customer", no duplicate manual merchant notif)
        const { data: rpcRes, error: rpcErr } = await adminClient.rpc("fn_service_record_auto_verified_payment", {
          p_order_id: order.id,
          p_method: authoritativeMethod,
          p_amount: actualAmount,
          p_slip_url: normalizedStorageSlipPath || slipUrl || `inline/${order.id}/${Date.now()}.jpg`,
          p_slip_hash: effectiveSlipHash,
          p_bank_trans_ref: bankTransRef || null,
          p_verified_provider: providerResult.provider,
        });

        if (rpcErr || !rpcRes?.ok) {
          const errMsg = String(rpcRes?.error || rpcErr?.message || "");
          const errCode = String(rpcRes?.code || rpcErr?.code || "");
          if (errCode === "23505" || errCode === "UNIQUE_VIOLATION" || /สลิปซ้ำ|ถูกใช้/i.test(errMsg)) {
            return json(
              {
                ok: false,
                mode: "rejected",
                code: "UNIQUE_VIOLATION",
                error: errMsg || "ตรวจพบการใช้สลิปซ้ำกับคำสั่งซื้ออื่นในฐานข้อมูล ระบบปฏิเสธเพื่อป้องกันการโอนซ้ำ",
              },
              409
            );
          }
          if (errCode === "ORDER_STATE_CONFLICT") {
            return json(
              {
                ok: false,
                mode: "rejected",
                code: "ORDER_STATE_CONFLICT",
                error: errMsg || "สถานะออเดอร์เปลี่ยนแปลงระหว่างตรวจสลิป (อาจถูกยกเลิกหรือชำระเงินไปแล้ว)",
              },
              409
            );
          }
          return json({ ok: false, mode: "pending_admin_review", reason: errMsg || "บันทึกการชำระไม่สำเร็จ" }, 200);
        }
      } else if (!isTestOnly) {
        // Record standalone Ride/Express/Laundry slip via transactional advisory-locked anti-replay RPC
        const { data: standaloneRes, error: standaloneErr } = await adminClient.rpc(
          "fn_service_record_standalone_slip",
          {
            p_order_ref: orderRef || `QR-${Date.now()}`,
            p_service_type: serviceType,
            p_amount: actualAmount,
            p_slip_hash: effectiveSlipHash,
            p_bank_trans_ref: bankTransRef || null,
            p_verified_provider: providerResult.provider,
            p_customer_user_id: dbUser?.id || null,
          }
        );

        if (standaloneErr || !standaloneRes?.ok) {
          const errMsg = String(standaloneRes?.error || standaloneErr?.message || "");
          const errCode = String(standaloneRes?.code || standaloneErr?.code || "");
          if (errCode === "23505" || errCode === "UNIQUE_VIOLATION" || /สลิปซ้ำ|ถูกใช้/i.test(errMsg)) {
            return json(
              {
                ok: false,
                mode: "rejected",
                code: "UNIQUE_VIOLATION",
                error: errMsg || "ตรวจพบการใช้สลิปซ้ำกับรายการอื่นในฐานข้อมูล ระบบปฏิเสธเพื่อป้องกันการโอนซ้ำ",
              },
              409
            );
          }
          return json(
            {
              ok: false,
              mode: "rejected",
              code: "LEDGER_PERSIST_FAILED",
              error: "ไม่สามารถบันทึกประวัติตรวจสลิปลงระบบได้ กรุณาลองใหม่อีกครั้ง",
            },
            500
          );
        }
      }

      return json({
        ok: true,
        mode: "auto_approved",
        provider: providerResult.provider,
        transRef: bankTransRef,
        slipHash: effectiveSlipHash,
        amount: actualAmount,
        sendingBank: providerResult.sendingBank || null,
        senderName: providerResult.senderName || null,
        receiverName: providerResult.receiverDisplayName || providerResult.receiverName || null,
        verifiedAt: nowIso,
        message: isTestOnly
          ? `✅ ทดสอบตรวจสลิปจริงกับธนาคารสำเร็จ! ยอด ฿${actualAmount.toFixed(2)} (รหัสอ้างอิง ${bankTransRef || '-'})`
          : "ตรวจสอบสลิปกับธนาคารอัตโนมัติสำเร็จ ยืนยันการชำระเงินทันที",
      });
    }

    // 5C. Graceful fallback to Admin review (e.g. bank maintenance 02:00-03:00, cropped QR, or API key not yet added)
    return json({
      ok: true,
      mode: "pending_admin_review",
      provider: providerResult.provider,
      transRef: preParsedTransRef,
      slipHash: effectiveSlipHash,
      reason: providerResult.reason || "ส่งให้แอดมินตรวจสอบ",
    });
  } catch (err: any) {
    return json(
      {
        ok: false,
        mode: "pending_admin_review",
        code: "INTERNAL_ERROR",
        reason: err?.message || "ไม่สามารถติดต่อระบบตรวจสลิปอัตโนมัติได้ชั่วคราว",
      },
      500
    );
  }
});
