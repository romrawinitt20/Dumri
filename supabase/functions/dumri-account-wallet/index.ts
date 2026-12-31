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

const fmtNum = (n: number) => Number(n || 0).toLocaleString("en-US", { maximumFractionDigits: 2 });

function normalizeThaiPhoneDigits(raw: unknown): string {
  const s = String(raw || "").trim();
  if (!s || /[A-Za-z]/.test(s)) return "";
  const digits = s.replace(/[^0-9]/g, "");
  if (digits.startsWith("66") && digits.length >= 11) {
    return `0${digits.slice(2)}`;
  }
  return digits;
}

function sanitizeSlipOkSecrets(rawBranchId: string, rawApiKey: string) {
  let branchId = rawBranchId.trim().replace(/^["'<]+|["'>]+$/g, "");
  const urlMatch = branchId.match(/apikey\/(\d+)/i);
  if (urlMatch) {
    branchId = urlMatch[1];
  }

  const strippedKey = rawApiKey
    .trim()
    .replace(/^x-authorization\s*[:=]\s*/i, "")
    .replace(/^authorization\s*[:=]\s*/i, "")
    .replace(/^bearer\s+/i, "")
    .replace(/^["'<]+|["'>]+$/g, "")
    .trim();

  return { branchId, apiKey: strippedKey };
}

async function signTopupSlipUrl(
  db: ReturnType<typeof createClient>,
  supabaseUrl: string,
  rawUrlOrPath: unknown,
  expectedRiderId?: number | null
): Promise<string> {
  const val = String(rawUrlOrPath || "").trim();
  if (!val || val.startsWith("data:") || val.startsWith("blob:")) {
    return val;
  }
  if (val.includes("..")) {
    return "";
  }
  let bucket: "payment-slips" | "kyc-documents" | null = null;
  let relPath = "";
  const normalizedPrefix = supabaseUrl.replace(/\/+$/, "");
  if (val.startsWith(`${normalizedPrefix}/storage/v1/object/`)) {
    const m = val.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/(payment-slips|kyc-documents)\/([^?]+)/);
    if (m) {
      try {
        bucket = m[1] as "payment-slips" | "kyc-documents";
        relPath = decodeURIComponent(m[2]).replace(/^\/+/, "");
      } catch {
        return "";
      }
    }
  } else if (!/^https?:\/\//i.test(val) && !val.startsWith("/")) {
    bucket = "payment-slips";
    relPath = val.split("?")[0].replace(/^\/+/, "");
  } else {
    // Reject external untrusted HTTP/HTTPS URLs
    return "";
  }
  if (!bucket || !relPath || relPath.includes("..")) return "";
  if (expectedRiderId && Number(expectedRiderId) > 0 && !relPath.startsWith(`${Number(expectedRiderId)}/`)) {
    return "";
  }
  try {
    const { data, error } = await db.storage.from(bucket).createSignedUrl(relPath, 3600);
    if (!error && data?.signedUrl) return data.signedUrl;
  } catch {}
  return "";
}

async function signTopupRows<T extends { slip_url?: string | null; rider_id?: number | null }>(
  db: ReturnType<typeof createClient>,
  supabaseUrl: string,
  rows: T[]
): Promise<T[]> {
  return Promise.all(
    rows.map(async (r) => ({
      ...r,
      slip_url: r.slip_url ? await signTopupSlipUrl(db, supabaseUrl, r.slip_url, r.rider_id) : r.slip_url,
    }))
  );
}

function decodeBase64SlipImage(rawBase64?: string | null): {
  blob: Blob;
  fileName: string;
  mimeType: string;
} | null {
  const input = String(rawBase64 || "").trim();
  if (!input || input.length < 64) return null;
  const cleaned = input.replace(/^data:image\/[a-zA-Z0-9.+-]+;base64,/i, "").replace(/\s+/g, "");
  if (cleaned.length > 8_200_000) return null;
  try {
    const binStr = atob(cleaned);
    const len = binStr.length;
    if (len < 32 || len > 6 * 1024 * 1024) return null;
    const bytes = new Uint8Array(len);
    for (let i = 0; i < len; i++) {
      bytes[i] = binStr.charCodeAt(i);
    }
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
  amount?: number;
  transDate?: string;
  transTime?: string;
  transTimestamp?: string;
  receiverAccount?: string;
  receiverAccounts?: string[];
  receiverName?: string;
  receiverDisplayName?: string;
}

async function verifyWithSlipOk(params: {
  branchId: string;
  apiKey: string;
  qrPayload?: string | null;
  imageBlob?: Blob | null;
  fileName?: string;
  expectedAmount: number;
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
  form.append("log", "true");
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

  const code = Number(payload?.code || 0);
  const apiMsg = String(payload?.message || "");
  if (code === 1012) {
    return { outcome: "hard_reject", provider: "slipok", reason: "สลิปนี้ถูกใช้งานไปแล้วในระบบธนาคาร (สลิปซ้ำ)" };
  }
  if (code === 1013) {
    return { outcome: "hard_reject", provider: "slipok", reason: "ยอดเงินในสลิปไม่ตรงกับยอดที่ระบุ กรุณาตรวจสอบยอดโอน" };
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
  return { outcome: "fallback_manual", provider: "easyslip", reason: "ไม่สามารถอ่าน QR สลิปอัตโนมัติได้ — ส่งให้แอดมินตรวจสอบ" };
}

function constantTimeEqual(a: string, b: string): boolean {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

async function verifyVaultCronSecret(
  db: ReturnType<typeof createClient>,
  envCronSecret: string,
  providedCronKey: string
): Promise<boolean> {
  const token = (providedCronKey || "").trim();
  if (!token || token.length < 16) return false;
  if (envCronSecret && constantTimeEqual(token, envCronSecret)) return true;
  try {
    const { data, error } = await db.rpc("fn_verify_cron_secret", { p_token: token });
    if (!error && data === true) return true;
  } catch {}
  return false;
}

async function verifyCaller(req: Request, db: ReturnType<typeof createClient>) {
  const authHeader = (req.headers.get("Authorization") || "").trim();
  if (!authHeader.toLowerCase().startsWith("bearer ")) return null;
  const jwt = authHeader.slice(7).trim();
  if (!jwt || jwt.startsWith("token-")) return null;

  try {
    const { data: authData, error: authErr } = await db.auth.getUser(jwt);
    if (authErr || !authData?.user) return null;
    const authUser = authData.user;

    const { data: userRow } = await db
      .from("users")
      .select("id, auth_uid, role, status, full_name, phone, email")
      .eq("auth_uid", authUser.id)
      .maybeSingle();

    let adminRow: any = null;
    if (userRow?.id && userRow.role === "admin" && userRow.status === "active") {
      const { data: aRow } = await db
        .from("admin_profiles")
        .select("user_id, sub_role, admin_level, is_active")
        .eq("user_id", userRow.id)
        .maybeSingle();
      adminRow = aRow || null;
    }

    // Fail-closed: strictly require active non-investor admin_profiles record
    const isActiveAdmin = Boolean(
      userRow &&
        userRow.role === "admin" &&
        userRow.status === "active" &&
        adminRow &&
        adminRow.is_active === true &&
        String(adminRow.sub_role || "") !== "investor"
    );
    const isSuperAdmin = Boolean(
      isActiveAdmin && adminRow && adminRow.admin_level === "owner"
    );
    const isFinanceOrSuperAdmin = Boolean(
      isActiveAdmin &&
        adminRow &&
        (adminRow.admin_level === "owner" ||
          ["super_admin", "finance"].includes(String(adminRow.sub_role || "")))
    );

    return { authUser, userRow, adminRow, isActiveAdmin, isSuperAdmin, isFinanceOrSuperAdmin };
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  try {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const cronSecret = (Deno.env.get("DUMRI_CRON_KEY") || "").trim();
  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "Missing Supabase env" }, 500);

  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let body: Record<string, any> = {};
  try {
    if (req.method === "POST") body = await req.json();
  } catch {}

  const action = String(body.action || "health");
  const providedCronKey = (req.headers.get("x-dumri-cron-key") || "").trim();
  const hasValidCronKey = await verifyVaultCronSecret(db, cronSecret, providedCronKey);
  const caller =
    action === "health" || action === "submit_public_deletion_request"
      ? null
      : await verifyCaller(req, db);

  if (action === "health") {
    return json({ ok: true, service: "dumri-account-wallet", version: "v1" });
  }

  // ============================================================================
  // 1. UNIFIED PDPA & GOOGLE PLAY ACCOUNT DELETION (Customer • Rider • Merchant)
  // ============================================================================
  if (action === "delete_user_account") {
    if (!caller) return json({ ok: false, error: "Unauthorized: กรุณาเข้าสู่ระบบก่อนลบบัญชี" }, 401);

    const requestedUserId = Number(body.userId || caller.userRow?.id || 0);
    const reason = String(body.reason || "").trim().slice(0, 500);
    if (!Number.isFinite(requestedUserId) || requestedUserId <= 0) {
      return json({ ok: false, error: "ไม่พบรหัสบัญชีผู้ใช้งาน" }, 400);
    }

    const { data: targetUser } = await db
      .from("users")
      .select("id, auth_uid, role, full_name, phone, email, status")
      .eq("id", requestedUserId)
      .maybeSingle();

    if (!targetUser) return json({ ok: false, error: "ไม่พบบัญชีผู้ใช้งานในระบบ" }, 404);

    const role = String(targetUser.role || "");
    if (role === "admin") {
      return json({ ok: false, error: "ไม่สามารถลบบัญชีผู้ดูแลระบบผ่านช่องทางนี้ได้" }, 403);
    }

    const isSelfOwner = Boolean(
      caller.userRow &&
        Number(caller.userRow.id) === Number(targetUser.id) &&
        (!targetUser.auth_uid || targetUser.auth_uid === caller.authUser.id)
    );
    if (!isSelfOwner && !caller.isSuperAdmin) {
      return json({ ok: false, error: "Forbidden: คุณไม่มีสิทธิ์ลบบัญชีนี้" }, 403);
    }

    // Guard 0: Ban-Evasion & Fraud-Hold Protection (Rule #26 / PDPA §26(5)(c) legal claims retention)
    if (!caller.isSuperAdmin) {
      const normTargetPhone = normalizeThaiPhoneDigits(targetUser.phone);
      const [custProfRes, bannedPhoneRes] = await Promise.all([
        role === "customer"
          ? db.from("customer_profiles").select("is_blacklisted").eq("user_id", targetUser.id).maybeSingle()
          : Promise.resolve({ data: null }),
        normTargetPhone.length >= 9
          ? db
              .from("banned_phones")
              .select("is_banned, cash_restricted")
              .eq("normalized_phone", normTargetPhone)
              .maybeSingle()
          : Promise.resolve({ data: null }),
      ]);
      const isRestricted =
        String(targetUser.status || "") !== "active" ||
        Boolean((custProfRes.data as any)?.is_blacklisted) ||
        Boolean((bannedPhoneRes.data as any)?.is_banned) ||
        Boolean((bannedPhoneRes.data as any)?.cash_restricted);
      if (isRestricted) {
        return json(
          {
            ok: false,
            code: "ACCOUNT_RESTRICTED_CONTACT_DPO",
            error:
              "บัญชีนี้อยู่ระหว่างระงับสิทธิ์หรือมีข้อจำกัดด้านความปลอดภัยตามกฎข้อ 26 ไม่สามารถกดลบบัญชีอัตโนมัติเพื่อล้างประวัติได้ กรุณาติดต่อเจ้าหน้าที่คุ้มครองข้อมูล (DPO) หรือฝ่ายสนับสนุนแอดมิน",
          },
          403
        );
      }
    }

    // Guard 1: Active Orders & Active Laundry Orders Check (role-specific)
    const orderCol = role === "merchant" ? "merchant_id" : role === "rider" ? "rider_id" : "customer_id";
    let activeLaundryQuery = db
      .from("laundry_orders")
      .select("id", { count: "exact", head: true })
      .not("status", "in", '("completed","cancelled")');
    if (role === "merchant") {
      activeLaundryQuery = activeLaundryQuery.eq("merchant_id", targetUser.id);
    } else if (role === "rider") {
      activeLaundryQuery = activeLaundryQuery.or(`leg1_rider_id.eq.${targetUser.id},leg2_rider_id.eq.${targetUser.id}`);
    } else {
      activeLaundryQuery = activeLaundryQuery.eq("customer_id", targetUser.id);
    }

    const [{ count: activeOrdersCount }, { count: activeLaundryCount }] = await Promise.all([
      db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq(orderCol, targetUser.id)
        .not("status", "in", '("delivered","cancelled","merchant_rejected")'),
      activeLaundryQuery,
    ]);

    const totalActiveCount = (activeOrdersCount || 0) + (activeLaundryCount || 0);
    if (totalActiveCount > 0) {
      return json(
        {
          ok: false,
          code: "ACTIVE_ORDERS_EXIST",
          activeOrdersCount: totalActiveCount,
          error: `ไม่สามารถลบบัญชีได้ เนื่องจากยังมีออเดอร์ที่กำลังดำเนินการอยู่ ${totalActiveCount} รายการ กรุณารอให้จัดส่งหรือยกเลิกเสร็จสิ้นก่อนครับ`,
        },
        409
      );
    }

    // Guard 2: Pending Withdrawals & Positive Rider Credit Balance Check
    if (role === "rider" || role === "merchant") {
      const { count: pendingWithdrawalsCount } = await db
        .from("withdrawal_requests")
        .select("id", { count: "exact", head: true })
        .eq("requester_id", targetUser.id)
        .eq("requester_type", role)
        .eq("status", "pending");

      if ((pendingWithdrawalsCount || 0) > 0) {
        return json(
          {
            ok: false,
            code: "PENDING_WITHDRAWAL_EXIST",
            pendingWithdrawalsCount,
            error: `ไม่สามารถลบบัญชีได้ เนื่องจากยังมีคำขอถอนเงินรอแอดมินโอนอยู่ ${pendingWithdrawalsCount} รายการ กรุณารอรับเงินโอนให้เรียบร้อยก่อนครับ`,
          },
          409
        );
      }
    }

    if (role === "rider") {
      const [walletAccRes, pendingTopupRes] = await Promise.all([
        db.from("rider_wallet_accounts").select("balance").eq("rider_id", targetUser.id).maybeSingle(),
        db
          .from("rider_credit_topup_requests")
          .select("id", { count: "exact", head: true })
          .eq("rider_id", targetUser.id)
          .eq("status", "pending"),
      ]);
      const creditBal = Number(walletAccRes.data?.balance || 0);
      if ((pendingTopupRes.count || 0) > 0) {
        return json(
          {
            ok: false,
            code: "PENDING_TOPUP_EXIST",
            error: `ไม่สามารถลบบัญชีได้ เนื่องจากมีคำขอเติมเครดิตรอตรวจสอบอยู่ ${pendingTopupRes.count} รายการ`,
          },
          409
        );
      }
      if (creditBal > 0) {
        return json(
          {
            ok: false,
            code: "POSITIVE_CREDIT_BALANCE",
            creditBalance: creditBal,
            error: `ไม่สามารถลบบัญชีได้ เนื่องจากมียอดเงินคงเหลือในกระเป๋าเครดิต ฿${fmtNum(creditBal)} กรุณาแจ้งแอดมินขอคืนยอดคงเหลือก่อนลบบัญชีครับ`,
          },
          409
        );
      }
      if (creditBal < 0) {
        return json(
          {
            ok: false,
            code: "NEGATIVE_CREDIT_BALANCE",
            creditBalance: creditBal,
            debtAmount: Math.abs(creditBal),
            error: `ไม่สามารถลบบัญชีได้ เนื่องจากมียอดเงินสดค้างส่งคืนระบบ ฿${fmtNum(Math.abs(creditBal))} กรุณาโอนคืนหรือเคลียร์ยอดก่อนลบบัญชีครับ`,
          },
          409
        );
      }
    }

    // Guard 3: Ban Evasion Protection (Rule #26)
    // NEVER touch public.banned_phones or public.banned_phone_audit_logs!

    // Guard 4: Historical Ledger Check -> Hard Delete vs PDPA PII Anonymization
    let histLaundryQuery = db.from("laundry_orders").select("id", { count: "exact", head: true });
    if (role === "merchant") {
      histLaundryQuery = histLaundryQuery.eq("merchant_id", targetUser.id);
    } else if (role === "rider") {
      histLaundryQuery = histLaundryQuery.or(`leg1_rider_id.eq.${targetUser.id},leg2_rider_id.eq.${targetUser.id}`);
    } else {
      histLaundryQuery = histLaundryQuery.eq("customer_id", targetUser.id);
    }

    const [histOrdersRes, histLaundryRes, histWithdrawalsRes, histInvoicesRes, histWalletTxRes] = await Promise.all([
      db.from("orders").select("id", { count: "exact", head: true }).eq(orderCol, targetUser.id),
      histLaundryQuery,
      db.from("withdrawal_requests").select("id", { count: "exact", head: true }).eq("requester_id", targetUser.id),
      role === "merchant"
        ? db.from("merchant_invoices").select("id", { count: "exact", head: true }).eq("merchant_id", targetUser.id)
        : Promise.resolve({ count: 0 }),
      role === "rider"
        ? db.from("rider_wallet_transactions").select("id", { count: "exact", head: true }).eq("rider_id", targetUser.id)
        : Promise.resolve({ count: 0 }),
    ]);

    const hasHistoricalLedger =
      (histOrdersRes.count || 0) > 0 ||
      (histLaundryRes.count || 0) > 0 ||
      (histWithdrawalsRes.count || 0) > 0 ||
      (histInvoicesRes.count || 0) > 0 ||
      (histWalletTxRes.count || 0) > 0;

    let deletionMode: "hard_deleted" | "anonymized_pdpa" = hasHistoricalLedger ? "anonymized_pdpa" : "hard_deleted";
    const deletedTagPhone = `del_${targetUser.id}_${Date.now().toString().slice(-5)}`;

    await Promise.all([
      db.from("addresses").delete().eq("user_id", targetUser.id),
      db.from("notifications").delete().eq("user_id", targetUser.id),
    ]);

    if (role === "merchant") {
      await Promise.all([
        db.from("menu_items").delete().eq("merchant_id", targetUser.id),
        db.from("menu_categories").delete().eq("merchant_id", targetUser.id),
        db.from("merchant_hours").delete().eq("merchant_id", targetUser.id),
      ]);
      if (!hasHistoricalLedger) {
        const { error: mpErr } = await db.from("merchant_profiles").delete().eq("user_id", targetUser.id);
        if (mpErr) deletionMode = "anonymized_pdpa";
      }
      if (deletionMode === "anonymized_pdpa") {
        await db
          .from("merchant_profiles")
          .update({
            is_open: false,
            is_verified: false,
            shop_name: "[ร้านค้าถูกลบตาม PDPA]",
            description: null,
            cover_url: null,
            storefront_image_url: null,
            bank_name: null,
            bank_account: null,
            phone: deletedTagPhone,
            tax_id: null,
            tax_registered_name: null,
            report_email: null,
            daily_email_enabled: false,
          })
          .eq("user_id", targetUser.id);
      }
    } else if (role === "rider") {
      await db.from("rider_locations").delete().eq("rider_id", targetUser.id);
      if (!hasHistoricalLedger) {
        await db.from("rider_wallet_accounts").delete().eq("rider_id", targetUser.id);
        const { error: rpErr } = await db.from("rider_profiles").delete().eq("user_id", targetUser.id);
        if (rpErr) deletionMode = "anonymized_pdpa";
      }
      if (deletionMode === "anonymized_pdpa") {
        await db
          .from("rider_profiles")
          .update({
            is_online: false,
            is_verified: false,
            national_id: null,
            id_card: null,
            license_no: null,
            vehicle_plate: "DELETED",
            vehicle_model: null,
            bank_name: null,
            bank_account: null,
            vehicle_photo_url: null,
            id_card_photo_url: null,
            driver_license_photo_url: null,
            report_email: null,
            daily_email_enabled: false,
          })
          .eq("user_id", targetUser.id);
      }
    }

    if (deletionMode === "hard_deleted") {
      const { error: userDelErr } = await db.from("users").delete().eq("id", targetUser.id);
      if (userDelErr) deletionMode = "anonymized_pdpa";
    }

    if (deletionMode === "anonymized_pdpa") {
      await db
        .from("users")
        .update({
          status: "suspended",
          full_name: "[บัญชีถูกลบตาม PDPA]",
          phone: deletedTagPhone,
          email: null,
          avatar_url: null,
          auth_uid: null,
        })
        .eq("id", targetUser.id);
    }

    const authUid = String(targetUser.auth_uid || "");
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(authUid)) {
      try {
        await db.auth.admin.deleteUser(authUid);
      } catch {}
    }

    return json({
      ok: true,
      userId: targetUser.id,
      role,
      mode: deletionMode,
      deletedFromCloud: true,
      bannedHistoryPreserved: true,
    });
  }

  // ============================================================================
  // 2. PUBLIC WEB ACCOUNT DELETION REQUEST (Google Play /delete-account)
  // ============================================================================
  if (action === "submit_public_deletion_request") {
    const rawIp =
      (req.headers.get("cf-connecting-ip") ||
        (req.headers.get("x-forwarded-for") || "").split(",")[0] ||
        req.headers.get("x-real-ip") ||
        "unknown").trim() || "unknown";
    const ipHashBuf = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`delreq:${rawIp}`));
    const ipHash = Array.from(new Uint8Array(ipHashBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");

    const tenMinAgoIso = new Date(Date.now() - 10 * 60 * 1000).toISOString();
    const oneHourAgoIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
    const { data: recentIpHits } = await db
      .from("security_rate_limit_blocks")
      .select("created_at")
      .eq("signal_type", "rate_limit_429")
      .eq("context", "public_deletion_request")
      .contains("meta", { ip_hash: ipHash })
      .gte("created_at", oneHourAgoIso)
      .limit(20);

    const hits1h = Array.isArray(recentIpHits) ? recentIpHits.length : 0;
    const hits10m = Array.isArray(recentIpHits)
      ? recentIpHits.filter((r: any) => String(r.created_at || "") >= tenMinAgoIso).length
      : 0;
    if (hits10m >= 5 || hits1h >= 10) {
      return json(
        {
          ok: false,
          code: "RATE_LIMITED",
          error: "ส่งคำขอลบบัญชีถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้ง",
        },
        429
      );
    }

    try {
      await db.from("security_rate_limit_blocks").insert({
        user_id: null,
        signal_type: "rate_limit_429",
        context: "public_deletion_request",
        meta: { ip_hash: ipHash },
      });
    } catch {}

    const phone = String(body.phone || "").replace(/[^0-9+]/g, "").trim().slice(0, 20);
    const normPhone = normalizeThaiPhoneDigits(phone);
    const email = String(body.email || "").trim().toLowerCase().slice(0, 120);
    const role = ["customer", "rider", "merchant"].includes(String(body.role || ""))
      ? String(body.role)
      : "customer";
    const reason = String(body.reason || "").trim().slice(0, 500);

    if ((!normPhone || normPhone.length < 9) && (!email || !email.includes("@"))) {
      return json({ ok: false, error: "กรุณาระบุเบอร์โทรศัพท์ (อย่างน้อย 9 หลัก) หรืออีเมลที่ใช้สมัครบัญชี DUMRI" }, 400);
    }

    const genericSlaText =
      "ได้รับคำขอลบบัญชีเรียบร้อยแล้ว เจ้าหน้าที่คุ้มครองข้อมูล (DPO) ของ DUMRI จะตรวจสอบยืนยันตัวตนและลบข้อมูลส่วนบุคคลตาม PDPA ภายใน 7 วันทำการ (โดยคงเฉพาะข้อมูลทางบัญชีตามกฎหมายและประวัติป้องกันทุจริต)";

    // Verify a matching public.users row exists before inserting to prevent queue flooding & user enumeration
    let matchedUser: any = null;
    if (normPhone && normPhone.length >= 9) {
      const phoneCandidates = Array.from(
        new Set([
          normPhone,
          phone,
          normPhone.startsWith("0") ? `66${normPhone.slice(1)}` : "",
          normPhone.startsWith("0") ? `+66${normPhone.slice(1)}` : "",
        ].filter(Boolean))
      );
      const { data: uByPhone } = await db
        .from("users")
        .select("id")
        .in("phone", phoneCandidates)
        .limit(1)
        .maybeSingle();
      matchedUser = uByPhone;
    }
    if (!matchedUser && email && email.includes("@")) {
      const { data: uByEmail } = await db
        .from("users")
        .select("id")
        .ilike("email", email)
        .limit(1)
        .maybeSingle();
      matchedUser = uByEmail;
    }

    if (!matchedUser) {
      return json({
        ok: true,
        requestCode: `DEL-${Date.now().toString().slice(-8)}`,
        status: "pending",
        slaText: genericSlaText,
      });
    }

    // Anti-spam cooldown: reject duplicate pending requests within 24 hours
    const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    let existingPending: any = null;
    if (normPhone && normPhone.length >= 9) {
      const { data: byP } = await db
        .from("account_deletion_requests")
        .select("request_code")
        .eq("phone", normPhone)
        .eq("status", "pending")
        .gte("created_at", cutoffIso)
        .limit(1)
        .maybeSingle();
      existingPending = byP;
    }
    if (!existingPending && email && email.includes("@")) {
      const { data: byE } = await db
        .from("account_deletion_requests")
        .select("request_code")
        .eq("email", email)
        .eq("status", "pending")
        .gte("created_at", cutoffIso)
        .limit(1)
        .maybeSingle();
      existingPending = byE;
    }
    if (existingPending?.request_code) {
      return json(
        {
          ok: false,
          code: "DUPLICATE_PENDING_REQUEST",
          requestCode: existingPending.request_code,
          error: `มีคำขอลบบัญชี (${existingPending.request_code}) รอดำเนินการอยู่แล้ว กรุณารอเจ้าหน้าที่ DPO ติดต่อกลับภายใน 7 วันทำการ`,
        },
        429
      );
    }

    const requestCode = `DEL-${Date.now().toString().slice(-8)}`;
    const { data: inserted, error: insErr } = await db
      .from("account_deletion_requests")
      .insert({
        request_code: requestCode,
        phone: normPhone || null,
        email: email || null,
        role,
        reason: reason || null,
        status: "pending",
      })
      .select("*")
      .single();

    if (insErr) {
      return json({ ok: false, error: `บันทึกคำขอลบบัญชีไม่สำเร็จ: ${insErr.message}` }, 500);
    }

    return json({
      ok: true,
      requestCode: inserted.request_code,
      status: inserted.status,
      slaText: genericSlaText,
    });
  }

  // ============================================================================
  // 3. RIDER DUAL-WALLET (GRAB / LINE MAN CREDIT WALLET + SLIP TOPUP + 0฿ TRANSFER)
  // ============================================================================
  if (action === "get_rider_credit_wallet") {
    if (!hasValidCronKey && !caller) {
      return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    }
    if (!hasValidCronKey && !caller?.isFinanceOrSuperAdmin) {
      if (caller?.userRow?.role !== "rider" || caller?.userRow?.status !== "active") {
        return json({ ok: false, code: "RIDER_ROLE_REQUIRED", error: "Forbidden: active verified rider account required" }, 403);
      }
      const { data: rpCheck } = await db
        .from("rider_profiles")
        .select("is_verified")
        .eq("user_id", caller.userRow.id)
        .maybeSingle();
      if (!rpCheck?.is_verified) {
        return json({ ok: false, code: "RIDER_ROLE_REQUIRED", error: "บัญชีไรเดอร์ยังไม่ได้รับการอนุมัติ" }, 403);
      }
    }
    const targetRiderId =
      hasValidCronKey || caller?.isFinanceOrSuperAdmin
        ? Number(body.riderId || caller?.userRow?.id || 0)
        : Number(caller?.userRow?.id || 0);

    if (!targetRiderId || targetRiderId <= 0) {
      return json({ ok: false, error: "riderId required" }, 400);
    }

    const [accRes, txRes, topupsRes, bankSettingRes, policyRes, earningsRes] = await Promise.all([
      db.from("rider_wallet_accounts").select("rider_id, balance, updated_at, negative_since, credit_limit_override").eq("rider_id", targetRiderId).maybeSingle(),
      db
        .from("rider_wallet_transactions")
        .select("id, order_id, transaction_type, amount, balance_after, description, external_reference, created_at")
        .eq("rider_id", targetRiderId)
        .order("created_at", { ascending: false })
        .limit(30),
      db
        .from("rider_credit_topup_requests")
        .select("id, request_code, rider_id, amount, slip_url, status, reject_reason, bank_trans_ref, created_at, reviewed_at")
        .eq("rider_id", targetRiderId)
        .order("created_at", { ascending: false })
        .limit(20),
      db.from("app_settings").select("value").eq("key", "owner_personal_bank_v1").maybeSingle(),
      db.rpc("fn_rider_credit_policy", { p_rider_id: targetRiderId }),
      db.rpc("fn_compute_rider_earnings_summary", { p_rider_id: targetRiderId }),
    ]);

    const policyRow = Array.isArray(policyRes.data) ? policyRes.data[0] : policyRes.data || {};
    const earnRow = Array.isArray(earningsRes.data) ? earningsRes.data[0] : earningsRes.data || {};

    let platformPromptPay = {
      bankName: "พร้อมเพย์บัญชีกลาง DUMRI",
      promptPayId: "",
      accountName: "กรุณาตั้งค่าบัญชีรับเงิน Super Admin",
      isConfigured: false,
    };
    try {
      const parsed =
        typeof bankSettingRes.data?.value === "string"
          ? JSON.parse(bankSettingRes.data.value)
          : bankSettingRes.data?.value;
      if (parsed && typeof parsed === "object") {
        const resolvedId = String(parsed.promptpay_id || parsed.account_number || parsed.promptPayId || "").trim();
        platformPromptPay = {
          bankName: String(parsed.bank_name || parsed.bankName || platformPromptPay.bankName),
          promptPayId: resolvedId,
          accountName: String(parsed.account_holder_name || parsed.accountName || platformPromptPay.accountName),
          isConfigured: resolvedId.length >= 9,
        };
      }
    } catch {}

    const creditBalance = Number(policyRow?.balance ?? accRes.data?.balance ?? 0);
    const negativeLimit = Number(policyRow?.negative_limit ?? 0);
    const activeCashReserved = Number(policyRow?.active_cash_reserved ?? 0);
    const effectiveAvailableCredit = Number(
      policyRow?.effective_available_credit ?? Math.round((creditBalance - activeCashReserved) * 100) / 100
    );

    const signedTopups = await signTopupRows(db, supabaseUrl, (topupsRes.data || []) as any[]);

    return json({
      ok: true,
      riderId: targetRiderId,
      creditBalance,
      updatedAt: accRes.data?.updated_at || new Date().toISOString(),
      negativeLimit,
      activeCashReserved,
      effectiveAvailableCredit,
      debtAmount: Number(policyRow?.debt_amount ?? Math.max(0, -creditBalance)),
      negativeSince: policyRow?.negative_since || null,
      debtOverdueAt: policyRow?.debt_overdue_at || null,
      isDebtOverdue: Boolean(policyRow?.is_debt_overdue),
      isCashBlocked: Boolean(policyRow?.is_cash_blocked),
      lockHours: Number(policyRow?.lock_hours ?? 24),
      completedJobs: Number(policyRow?.completed_jobs ?? 0),
      isCustomLimit: false,
      defaultNegativeLimit: Number(policyRow?.default_negative_limit ?? 0),
      trustedNegativeLimit: Number(policyRow?.trusted_negative_limit ?? 0),
      trustedMinJobs: Number(policyRow?.trusted_min_jobs ?? 20),
      transferableEarnings: Number(earnRow?.total_balance ?? 0),
      transactions: txRes.data || [],
      topupRequests: signedTopups,
      platformPromptPay,
    });
  }

  if (action === "submit_rider_credit_topup") {
    if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    const riderId = caller.isSuperAdmin && body.riderId ? Number(body.riderId) : Number(caller.userRow?.id || 0);
    if (!riderId || (!caller.isSuperAdmin && (caller.userRow?.role !== "rider" || caller.userRow?.status !== "active"))) {
      return json({ ok: false, error: "Forbidden: active rider account required" }, 403);
    }

    // H-3: Require verified Rider KYC + cap concurrent pending topup requests + enforce sliding-window rate limit
    if (!caller.isSuperAdmin) {
      const [{ data: rpCheck }, { count: pendingTopupCount }] = await Promise.all([
        db.from("rider_profiles").select("is_verified").eq("user_id", riderId).maybeSingle(),
        db
          .from("rider_credit_topup_requests")
          .select("id", { count: "exact", head: true })
          .eq("rider_id", riderId)
          .eq("status", "pending"),
      ]);
      if (!rpCheck || rpCheck.is_verified !== true) {
        return json(
          {
            ok: false,
            code: "RIDER_KYC_REQUIRED",
            error: "บัญชีไรเดอร์ของคุณต้องผ่านการอนุมัติเอกสาร (KYC) จากแอดมินก่อนเติมเครดิตรับงานเงินสดครับ",
          },
          403
        );
      }
      if ((pendingTopupCount || 0) >= 3) {
        return json(
          {
            ok: false,
            code: "TOO_MANY_PENDING_TOPUPS",
            error: "คุณมีคำขอเติมเครดิตรอแอดมินตรวจสอบครบ 3 รายการแล้ว กรุณารอผลตรวจสอบก่อนส่งรายการใหม่ครับ",
          },
          429
        );
      }
      const { data: topupRate } = await db.rpc("fn_check_and_record_slip_rate_limit", {
        p_user_id: riderId,
        p_context: "rider_topup",
        p_max_10m: 6,
        p_max_1h: 15,
      });
      if (topupRate && topupRate.allowed === false) {
        return json(
          {
            ok: false,
            code: "TOPUP_RATE_LIMITED",
            error: "ส่งคำขอเติมเครดิตถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้งครับ",
          },
          429
        );
      }
    }

    const amount = Math.round(Number(body.amount || 0) * 100) / 100;
    const slipUrl = String(body.slipUrl || "").trim();
    const clientSlipHash = String(body.slipHash || "").trim();
    const slipBase64 = typeof body.slipBase64 === "string" ? body.slipBase64 : "";
    const qrPayload = typeof body.qrPayload === "string" ? body.qrPayload.trim() : "";
    const bankTransRef = String(body.bankTransRef || "").trim().slice(0, 120);

    const { data: walletAcc } = await db
      .from("rider_wallet_accounts")
      .select("balance")
      .eq("rider_id", riderId)
      .maybeSingle();
    const curBal = Number(walletAcc?.balance || 0);
    const minTopup = curBal < 0 ? 1 : 20;

    if (!Number.isFinite(amount) || amount < minTopup || amount > 50000) {
      return json(
        {
          ok: false,
          error:
            curBal < 0
              ? "ยอดโอนคืนค้างส่งต้องอยู่ระหว่าง ฿1 ถึง ฿50,000 บาทครับ"
              : "ยอดเติมเงินรับงานเงินสดต้องอยู่ระหว่าง ฿20 ถึง ฿50,000 บาทครับ",
        },
        400
      );
    }
    if (!slipUrl) {
      return json({ ok: false, error: "กรุณาแนบหลักฐานสลิปโอนเงินพร้อมเพย์ก่อนส่งคำขอครับ" }, 400);
    }

    // Resolve image bytes strictly from inline base64 OR our own Supabase Storage bucket (ZERO arbitrary URL fetch / SSRF)
    let decodedImg = decodeBase64SlipImage(slipBase64);
    let storageBucketForSlip: "payment-slips" | "kyc-documents" | null = null;
    let storagePathForSlip: string | null = null;
    if (!slipUrl.startsWith("data:") && !slipUrl.startsWith("blob:") && !slipUrl.includes("..")) {
      const normalizedSupabasePrefix = supabaseUrl.replace(/\/+$/, "");
      if (slipUrl.startsWith(`${normalizedSupabasePrefix}/storage/v1/object/`)) {
        const m = slipUrl.match(/\/storage\/v1\/object\/(?:public|sign|authenticated)\/(payment-slips|kyc-documents)\/([^?]+)/);
        if (m) {
          try {
            storageBucketForSlip = m[1] as "payment-slips" | "kyc-documents";
            storagePathForSlip = decodeURIComponent(m[2]).replace(/^\/+/, "");
          } catch {}
        }
      } else if (!/^https?:\/\//i.test(slipUrl) && !slipUrl.startsWith("/")) {
        storageBucketForSlip = "payment-slips";
        storagePathForSlip = slipUrl.split("?")[0].replace(/^\/+/, "");
      }
    }

    if (!decodedImg && storageBucketForSlip && storagePathForSlip) {
      const ownPrefix = `${riderId}/`;
      if (!caller.isSuperAdmin && !storagePathForSlip.startsWith(ownPrefix)) {
        return json({ ok: false, code: "FORBIDDEN_SLIP_PATH", error: "ไม่มีสิทธิ์เข้าถึงไฟล์สลิปของผู้ใช้งานรายอื่น" }, 403);
      }
      const { data: downloaded } = await db.storage.from(storageBucketForSlip).download(storagePathForSlip);
      if (downloaded) {
        const arr = new Uint8Array(await downloaded.arrayBuffer());
        if (arr.byteLength >= 32 && arr.byteLength <= 6 * 1024 * 1024) {
          const isJpeg = arr[0] === 0xff && arr[1] === 0xd8 && arr[2] === 0xff;
          const isPng = arr[0] === 0x89 && arr[1] === 0x50 && arr[2] === 0x4e && arr[3] === 0x47;
          const isWebp =
            arr[0] === 0x52 && arr[1] === 0x49 && arr[2] === 0x46 && arr[3] === 0x46 &&
            arr[8] === 0x57 && arr[9] === 0x45 && arr[10] === 0x42 && arr[11] === 0x50;
          if (isJpeg || isPng || isWebp) {
            const mimeType = isPng ? "image/png" : isWebp ? "image/webp" : "image/jpeg";
            const fileName = isPng ? "slip.png" : isWebp ? "slip.webp" : "slip.jpg";
            decodedImg = { blob: new Blob([arr], { type: mimeType }), fileName, mimeType };
          }
        }
      }
    }

    // Fail-closed: require verified image bytes from inline base64 OR own Supabase Storage object (never trust external URLs or client-supplied slipHash!)
    if (!decodedImg?.blob || ( /^https?:\/\//i.test(slipUrl) && !storagePathForSlip )) {
      return json(
        {
          ok: false,
          code: "INVALID_SLIP_SOURCE",
          error: "ไม่พบไฟล์รูปสลิปในคลังระบบที่ตรวจสอบได้ กรุณาอัปโหลดรูปสลิปใหม่อีกครั้งครับ",
        },
        400
      );
    }

    const digestBuf = await crypto.subtle.digest("SHA-256", await decodedImg.blob.arrayBuffer());
    const slipHash = Array.from(new Uint8Array(digestBuf))
      .map((b) => b.toString(16).padStart(2, "0"))
      .join("");
    if (!slipHash || slipHash.length !== 64) {
      return json({ ok: false, error: "ไม่สามารถสร้างรหัสตรวจสอบสลิปได้ กรุณาอัปโหลดรูปสลิปใหม่อีกครั้งครับ" }, 400);
    }

    const { data: dupSlip } = await db
      .from("rider_credit_topup_requests")
      .select("id, request_code, status")
      .eq("slip_hash", slipHash)
      .in("status", ["pending", "approved"])
      .maybeSingle();

    if (dupSlip) {
      return json(
        {
          ok: false,
          code: "DUPLICATE_SLIP",
          error: `สลิปนี้เคยถูกใช้ยื่นเติมเงินแล้ว (${dupSlip.request_code}) ระบบไม่อนุญาตให้ใช้สลิปซ้ำครับ`,
        },
        409
      );
    }

    const [
      { data: dupPaymentSlip },
      { data: dupStandaloneSlip },
      { data: dupLaundryInitSlip },
      { data: dupLaundryDiffSlip },
    ] = await Promise.all([
      db
        .from("payments")
        .select("order_id")
        .eq("slip_hash", slipHash)
        .in("status", ["pending", "paid"])
        .limit(1)
        .maybeSingle(),
      db
        .from("verified_standalone_slips")
        .select("order_ref")
        .eq("slip_hash", slipHash)
        .limit(1)
        .maybeSingle(),
      db
        .from("laundry_orders")
        .select("order_no")
        .eq("payment_slip_hash", slipHash)
        .or("payment_status.eq.paid,slip_verify_status.eq.pending_admin")
        .limit(1)
        .maybeSingle(),
      db
        .from("laundry_orders")
        .select("order_no")
        .eq("extra_charge_slip_hash", slipHash)
        .in("extra_charge_status", ["paid", "pending_admin"])
        .limit(1)
        .maybeSingle(),
    ]);

    if (dupPaymentSlip) {
      return json(
        {
          ok: false,
          code: "DUPLICATE_SLIP",
          error: `สลิปนี้เคยถูกใช้ชำระคำสั่งซื้อแล้ว (#${dupPaymentSlip.order_id}) ระบบไม่อนุญาตให้ใช้สลิปซ้ำครับ`,
        },
        409
      );
    }
    if (dupStandaloneSlip) {
      return json(
        {
          ok: false,
          code: "DUPLICATE_SLIP",
          error: `สลิปนี้เคยถูกใช้ชำระรายการอื่นแล้ว (${dupStandaloneSlip.order_ref}) ระบบไม่อนุญาตให้ใช้สลิปซ้ำครับ`,
        },
        409
      );
    }
    if (dupLaundryInitSlip || dupLaundryDiffSlip) {
      const refNo = dupLaundryInitSlip?.order_no || `${dupLaundryDiffSlip?.order_no}-DIFF`;
      return json(
        {
          ok: false,
          code: "DUPLICATE_SLIP",
          error: `สลิปนี้เคยถูกใช้ชำระงานซัก-อบผ้าแล้ว (${refNo}) ระบบไม่อนุญาตให้ใช้สลิปซ้ำครับ`,
        },
        409
      );
    }

    const requestCode = `TOP-${Date.now().toString().slice(-8)}`;
    const isAdminForOther = Boolean(caller.isSuperAdmin && body.riderId && Number(body.riderId) !== Number(caller.userRow?.id));
    const riderName = String((isAdminForOther ? body.riderName : caller.userRow?.full_name) || `ไรเดอร์ #${riderId}`);
    const riderPhone = String((isAdminForOther ? body.riderPhone : caller.userRow?.phone) || "");

    const { data: created, error: insErr } = await db
      .from("rider_credit_topup_requests")
      .insert({
        request_code: requestCode,
        rider_id: riderId,
        rider_name: riderName,
        rider_phone: riderPhone,
        amount,
        slip_url: storagePathForSlip && storageBucketForSlip === "payment-slips" ? storagePathForSlip : slipUrl,
        slip_hash: slipHash,
        bank_trans_ref: bankTransRef || null,
        status: "pending",
      })
      .select("*")
      .single();

    if (insErr) {
      if (String(insErr.code || "") === "23505") {
        return json({ ok: false, code: "DUPLICATE_SLIP", error: "สลิปนี้เคยถูกใช้ยื่นเติมเครดิตแล้วครับ" }, 409);
      }
      return json({ ok: false, error: `บันทึกคำขอเติมเครดิตไม่สำเร็จ: ${insErr.message}` }, 500);
    }

    // Attempt instant 1–3s SlipOK / EasySlip auto-verification when configured
    const { branchId: slipOkBranchId, apiKey: slipOkApiKey } = sanitizeSlipOkSecrets(
      Deno.env.get("SLIPOK_BRANCH_ID") || "",
      Deno.env.get("SLIPOK_API_KEY") || ""
    );
    const easySlipApiKey = (Deno.env.get("EASYSLIP_API_KEY") || "").trim();
    const envReceiverDigits = (Deno.env.get("SLIP_RECEIVER_ACCOUNT_DIGITS") || "").trim();
    const envReceiverNameHint = (Deno.env.get("SLIP_RECEIVER_NAME_HINT") || "").trim().toLowerCase();

    let fallbackReason = "ยังไม่ได้ตั้งค่าระบบตรวจสลิปอัตโนมัติ ส่งให้แอดมินตรวจสอบแล้ว";

    if ((slipOkBranchId && slipOkApiKey) || easySlipApiKey) {
      if (qrPayload || decodedImg?.blob) {
        let verified: ProviderVerifyNormalized = { outcome: "fallback_manual", provider: "none", reason: fallbackReason };
        try {
          if (slipOkBranchId && slipOkApiKey) {
            verified = await verifyWithSlipOk({
              branchId: slipOkBranchId,
              apiKey: slipOkApiKey,
              qrPayload,
              imageBlob: decodedImg?.blob,
              fileName: decodedImg?.fileName,
              expectedAmount: amount,
            });
          } else if (easySlipApiKey) {
            verified = await verifyWithEasySlip({
              apiKey: easySlipApiKey,
              qrPayload,
              imageBlob: decodedImg?.blob,
            });
          }
        } catch {
          verified = { outcome: "fallback_manual", provider: "none", reason: "ระบบตรวจสลิปไม่ตอบสนองชั่วคราว — ส่งให้แอดมินตรวจสอบ" };
        }

        if (verified.outcome === "hard_reject") {
          await db.rpc("fn_service_approve_rider_topup", {
            p_topup_id: created.id,
            p_decision: "rejected",
            p_reviewer_id: 1,
            p_reject_reason: verified.reason || "สลิปไม่ผ่านการตรวจสอบอัตโนมัติ",
            p_bank_trans_ref: verified.transRef || null,
          });
          return json({ ok: false, code: "SLIP_REJECTED", error: verified.reason || "สลิปไม่ผ่านการตรวจสอบอัตโนมัติ" }, 422);
        }

        if (verified.outcome === "verified") {
          // Verify exact amount
          if (!Number.isFinite(verified.amount) || Number(verified.amount) < amount - 0.01) {
            const msg = `ยอดโอนในสลิป (฿${fmtNum(Number(verified.amount || 0))}) น้อยกว่ายอดที่แจ้งเติม (฿${fmtNum(amount)})`;
            await db.rpc("fn_service_approve_rider_topup", {
              p_topup_id: created.id,
              p_decision: "rejected",
              p_reviewer_id: 1,
              p_reject_reason: msg,
              p_bank_trans_ref: verified.transRef || null,
            });
            return json({ ok: false, code: "SLIP_REJECTED", error: msg }, 422);
          }

          // Fail-closed receiver account / name verification against configured platform account
          let dbPromptPayId = "";
          let dbAccountNum = "";
          let dbAccountHolderName = "";
          try {
            const { data: bankSet } = await db.from("app_settings").select("value").eq("key", "owner_personal_bank_v1").maybeSingle();
            const parsed = typeof bankSet?.value === "string" ? JSON.parse(bankSet.value) : bankSet?.value;
            dbPromptPayId = String(parsed?.promptpay_id || parsed?.promptPayId || "");
            dbAccountNum = String(parsed?.account_number || "");
            dbAccountHolderName = String(parsed?.account_holder_name || parsed?.account_name || "");
          } catch {}

          const expectedDigitsList = [envReceiverDigits, dbPromptPayId, dbAccountNum].filter(
            (s) => s.replace(/[^0-9]/g, "").length >= 4
          );
          const expectedNameHint = (envReceiverNameHint || dbAccountHolderName.trim().toLowerCase()).trim();
          const candidateAccs = [verified.receiverAccount, ...(verified.receiverAccounts || [])]
            .map((s) => String(s || "").trim())
            .filter(Boolean);
          const nameCandidates = `${verified.receiverName || ""} ${verified.receiverDisplayName || ""}`.toLowerCase();

          // Reject/manual-review fail-closed if platform receiver isn't configured
          if (expectedDigitsList.length === 0 && !expectedNameHint) {
            fallbackReason = "ยังไม่ได้ตั้งค่าบัญชีรับเงินแพลตฟอร์มสำหรับตรวจอัตโนมัติ — ส่งให้แอดมินตรวจสอบ";
          } else {
            const accMatched =
              expectedDigitsList.length > 0 &&
              candidateAccs.length > 0 &&
              expectedDigitsList.some((exp) => matchesMaskedReceiverAccount(exp, candidateAccs));
            const nameTokens = expectedNameHint
              .replace(/^(นาย|นางสาว|นาง|น\.ส\.|บริษัท|บจก\.|หจก\.|mr\.|mrs\.|ms\.)\s*/i, "")
              .split(/\s+/)
              .map((t) => t.trim())
              .filter((t) => t.length >= 2);
            const nameMatched =
              Boolean(expectedNameHint) &&
              (nameCandidates.includes(expectedNameHint) ||
                (nameTokens.length > 0 && nameTokens.some((tok) => nameCandidates.includes(tok))));
            const bothSameThaiScript = /[ก-๙]/.test(expectedNameHint) && /[ก-๙]/.test(nameCandidates);

            const receiverVerified =
              expectedDigitsList.length > 0 && candidateAccs.length > 0
                ? (accMatched && (!bothSameThaiScript || !expectedNameHint || nameMatched))
                : nameMatched;

            if (!receiverVerified) {
              const msg = "บัญชีผู้รับเงินในสลิปไม่ตรงกับบัญชีรับเงินของ DUMRI";
              await db.rpc("fn_service_approve_rider_topup", {
                p_topup_id: created.id,
                p_decision: "rejected",
                p_reviewer_id: 1,
                p_reject_reason: msg,
                p_bank_trans_ref: verified.transRef || null,
              });
              return json({ ok: false, code: "SLIP_REJECTED", error: msg }, 422);
            }

            // Require parseable timestamp & reject slips older than 48 hours
            const txMs = parseBangkokTimestampMs(verified.transTimestamp, verified.transDate, verified.transTime);
            if (txMs === null) {
              fallbackReason = "ไม่สามารถอ่านเวลาการโอนในสลิปได้ — ส่งให้แอดมินตรวจสอบ";
            } else if (Date.now() - txMs > 48 * 60 * 60 * 1000) {
              const msg = "สลิปนี้มีเวลาโอนเกิน 48 ชั่วโมง กรุณาใช้สลิปการโอนล่าสุดครับ";
              await db.rpc("fn_service_approve_rider_topup", {
                p_topup_id: created.id,
                p_decision: "rejected",
                p_reviewer_id: 1,
                p_reject_reason: msg,
                p_bank_trans_ref: verified.transRef || null,
              });
              return json({ ok: false, code: "SLIP_REJECTED", error: msg }, 422);
            } else {
              // Check unique bank_trans_ref across payments, verified_standalone_slips, and rider_credit_topup_requests
              const transRef = String(verified.transRef || "").trim();
              if (transRef) {
                const [dupRefPay, dupRefStandalone, dupRefTopup] = await Promise.all([
                  db.from("payments").select("order_id").eq("bank_trans_ref", transRef).in("status", ["pending", "paid"]).limit(1).maybeSingle(),
                  db.from("verified_standalone_slips").select("order_ref").eq("bank_trans_ref", transRef).limit(1).maybeSingle(),
                  db.from("rider_credit_topup_requests").select("request_code").eq("bank_trans_ref", transRef).in("status", ["pending", "approved"]).neq("id", created.id).limit(1).maybeSingle(),
                ]);
                if (dupRefPay.data || dupRefStandalone.data || dupRefTopup.data) {
                  const msg = "เลขอ้างอิงธนาคารในสลิปนี้ถูกใช้งานไปแล้ว (สลิปซ้ำ)";
                  await db.rpc("fn_service_approve_rider_topup", {
                    p_topup_id: created.id,
                    p_decision: "rejected",
                    p_reviewer_id: 1,
                    p_reject_reason: msg,
                    p_bank_trans_ref: transRef,
                  });
                  return json({ ok: false, code: "SLIP_REJECTED", error: msg }, 422);
                }
              }

              const { data: approveRes } = await db.rpc("fn_service_approve_rider_topup", {
                p_topup_id: created.id,
                p_decision: "approved",
                p_reviewer_id: 1,
                p_reject_reason: null,
                p_bank_trans_ref: transRef || null,
              });

              if (approveRes?.ok) {
                const autoMode = verified.provider === "easyslip" ? "auto_easyslip" : "auto_slipok";
                try {
                  await db
                    .from("rider_credit_topup_requests")
                    .update({
                      verification_mode: autoMode,
                      verified_provider: verified.provider,
                    })
                    .eq("id", created.id);
                } catch {}

                // Notify active owner/super_admin/finance admins so incoming auto-verified top-up appears immediately in DUMRI BACK
                try {
                  const { data: admins } = await db
                    .from("admin_profiles")
                    .select("user_id")
                    .eq("is_active", true)
                    .neq("sub_role", "investor")
                    .or("admin_level.eq.owner,sub_role.in.(super_admin,finance)")
                    .limit(15);
                  if (Array.isArray(admins) && admins.length > 0) {
                    await db.from("notifications").insert(
                      admins.map((a: any) => ({
                        user_id: a.user_id,
                        type: "payment",
                        title: `✅ ไรเดอร์โอนเติมเงินเข้าแล้ว +฿${fmtNum(amount)}`,
                        body: `${riderName} (${requestCode}) ตรวจสลิปอัตโนมัติผ่าน ${String(verified.provider || "SlipOK").toUpperCase()} เรียบร้อย`,
                        data: {
                          event: "admin_rider_topup_approved",
                          target_app_variant: "admin",
                          action_url: "/(admin)/ledger?tab=rider_topups",
                          topup_id: created.id,
                          request_code: requestCode,
                          rider_id: riderId,
                          rider_name: riderName,
                          amount,
                          provider: verified.provider,
                          bank_trans_ref: transRef || null,
                        },
                      }))
                    );
                  }
                } catch {}

                return json({
                  ok: true,
                  autoVerified: true,
                  provider: verified.provider,
                  newCreditBalance: approveRes.newCreditBalance,
                  request: {
                    ...created,
                    status: "approved",
                    verification_mode: autoMode,
                    verified_provider: verified.provider,
                    bank_trans_ref: transRef || created.bank_trans_ref,
                  },
                });
              }
            }
          }
        } else {
          fallbackReason = verified.reason || fallbackReason;
        }
      } else {
        fallbackReason = "ไม่สามารถอ่านภาพสลิปอัตโนมัติได้ ส่งให้แอดมินตรวจสอบแล้ว";
      }
    }

    // Fallback manual review: notify active owner/super_admin/finance admins immediately
    try {
      const { data: admins } = await db
        .from("admin_profiles")
        .select("user_id")
        .eq("is_active", true)
        .neq("sub_role", "investor")
        .or("admin_level.eq.owner,sub_role.in.(super_admin,finance)")
        .limit(10);
      if (Array.isArray(admins) && admins.length > 0) {
        await db.from("notifications").insert(
          admins.map((a: any) => ({
            user_id: a.user_id,
            type: "payment",
            title: `💳 ไรเดอร์แจ้งโอนเติมเงินรอตรวจ +฿${fmtNum(amount)}`,
            body: `${riderName} ยื่นสลิป ฿${fmtNum(amount)} (${requestCode}) กรุณาตรวจยอดโอนเข้าบัญชีและกดอนุมัติ`,
            data: {
              event: "admin_rider_topup_pending",
              target_app_variant: "admin",
              action_url: "/(admin)/ledger?tab=rider_topups",
              topup_id: created.id,
              request_code: requestCode,
              rider_id: riderId,
              rider_name: riderName,
              amount,
            },
          }))
        );
      }
    } catch {}

    return json({ ok: true, autoVerified: false, fallbackReason, request: created });
  }

  if (action === "list_rider_credit_topups") {
    if (!hasValidCronKey && !caller) {
      return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    }
    const isAdminViewer = Boolean(hasValidCronKey || caller?.isFinanceOrSuperAdmin);
    if (!isAdminViewer) {
      if (caller?.userRow?.role !== "rider" || caller?.userRow?.status !== "active") {
        return json({ ok: false, code: "RIDER_ROLE_REQUIRED", error: "Forbidden: active verified rider account required" }, 403);
      }
      const { data: rpCheck } = await db
        .from("rider_profiles")
        .select("is_verified")
        .eq("user_id", caller.userRow.id)
        .maybeSingle();
      if (!rpCheck?.is_verified) {
        return json({ ok: false, code: "RIDER_ROLE_REQUIRED", error: "บัญชีไรเดอร์ยังไม่ได้รับการอนุมัติ" }, 403);
      }
    }
    const statusFilter = body.status ? String(body.status).trim().toLowerCase() : null;
    const reqYear = Number(body.year || 0);
    const reqMonth = Number(body.month || 0);
    const searchQuery = String(body.search || "").trim().toLowerCase();
    const reqLimit = Math.max(1, Math.min(200, Number(body.limit || 150) || 150));

    let q = db
      .from("rider_credit_topup_requests")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(reqLimit);

    if (!isAdminViewer) {
      q = q.eq("rider_id", Number(caller?.userRow?.id || 0));
    }
    if (statusFilter && ["pending", "approved", "rejected"].includes(statusFilter)) {
      q = q.eq("status", statusFilter);
    }
    if (reqYear >= 2024 && reqYear <= 2100) {
      if (reqMonth >= 1 && reqMonth <= 12) {
        const startMonth = `${reqYear}-${String(reqMonth).padStart(2, "0")}-01T00:00:00+07:00`;
        const nextY = reqMonth === 12 ? reqYear + 1 : reqYear;
        const nextM = reqMonth === 12 ? 1 : reqMonth + 1;
        const endMonth = `${nextY}-${String(nextM).padStart(2, "0")}-01T00:00:00+07:00`;
        q = q.gte("created_at", startMonth).lt("created_at", endMonth);
      } else {
        q = q.gte("created_at", `${reqYear}-01-01T00:00:00+07:00`).lt("created_at", `${reqYear + 1}-01-01T00:00:00+07:00`);
      }
    }

    const { data, error } = await q;
    if (error) return json({ ok: false, error: error.message }, 500);

    let rows = (data || []) as any[];
    if (searchQuery) {
      rows = rows.filter((r) => {
        const hay = `${r.request_code || ""} ${r.rider_name || ""} ${r.rider_phone || ""} ${r.bank_trans_ref || ""}`.toLowerCase();
        return hay.includes(searchQuery);
      });
    }

    // Resolve reviewer names for clear audit provenance
    const reviewerIds = Array.from(
      new Set(rows.map((r) => Number(r.reviewed_by || 0)).filter((id) => Number.isFinite(id) && id > 0))
    );
    const reviewerNameMap = new Map<number, string>();
    if (reviewerIds.length > 0) {
      try {
        const { data: revUsers } = await db
          .from("users")
          .select("id, full_name")
          .in("id", reviewerIds);
        if (Array.isArray(revUsers)) {
          revUsers.forEach((u: any) => reviewerNameMap.set(Number(u.id), String(u.full_name || `แอดมิน #${u.id}`)));
        }
      } catch {}
    }

    const enrichedRows = rows.map((r) => {
      const mode = String(r.verification_mode || "manual_admin");
      const isAuto = mode.startsWith("auto_");
      return {
        ...r,
        verification_mode: mode,
        verified_provider: r.verified_provider || (mode === "auto_slipok" ? "slipok" : mode === "auto_easyslip" ? "easyslip" : null),
        reviewer_name: isAuto
          ? `ระบบตรวจอัตโนมัติ (${String(r.verified_provider || "SlipOK").toUpperCase()})`
          : r.reviewed_by
          ? reviewerNameMap.get(Number(r.reviewed_by)) || `แอดมิน #${r.reviewed_by}`
          : null,
      };
    });

    const signedItems = await signTopupRows(db, supabaseUrl, enrichedRows);

    // Compute accurate Thailand-timezone bank reconciliation KPIs (today / month / year / pending)
    let summary = {
      todayAmount: 0,
      todayCount: 0,
      monthAmount: 0,
      monthCount: 0,
      yearAmount: 0,
      yearCount: 0,
      pendingCount: 0,
      pendingAmount: 0,
      approvedCount: 0,
      approvedAmount: 0,
      rejectedCount: 0,
      autoVerifiedCount: 0,
      manualApprovedCount: 0,
    };

    try {
      const bkkNow = new Date(Date.now() + 7 * 60 * 60 * 1000);
      const curY = reqYear >= 2024 && reqYear <= 2100 ? reqYear : bkkNow.getUTCFullYear();
      const curM = reqMonth >= 1 && reqMonth <= 12 ? reqMonth : bkkNow.getUTCMonth() + 1;
      const todayKey = bkkNow.toISOString().slice(0, 10);
      const monthPrefix = `${curY}-${String(curM).padStart(2, "0")}`;
      const yearPrefix = `${curY}-`;

      let kpiQ = db
        .from("rider_credit_topup_requests")
        .select("amount, status, verification_mode, created_at")
        .gte("created_at", `${curY}-01-01T00:00:00+07:00`)
        .lt("created_at", `${curY + 1}-01-01T00:00:00+07:00`)
        .limit(2000);
      if (!isAdminViewer) {
        kpiQ = kpiQ.eq("rider_id", Number(caller?.userRow?.id || 0));
      }
      const { data: kpiRows } = await kpiQ;
      for (const r of (kpiRows || []) as any[]) {
        const amt = Number(r.amount || 0);
        const st = String(r.status || "");
        const mode = String(r.verification_mode || "manual_admin");
        const bkkIso = new Date(new Date(r.created_at).getTime() + 7 * 60 * 60 * 1000).toISOString();
        const dayKey = bkkIso.slice(0, 10);

        if (st === "pending") {
          summary.pendingCount += 1;
          summary.pendingAmount = Number((summary.pendingAmount + amt).toFixed(2));
        } else if (st === "rejected") {
          summary.rejectedCount += 1;
        } else if (st === "approved") {
          summary.approvedCount += 1;
          summary.approvedAmount = Number((summary.approvedAmount + amt).toFixed(2));
          if (mode.startsWith("auto_")) summary.autoVerifiedCount += 1;
          else summary.manualApprovedCount += 1;

          if (bkkIso.startsWith(yearPrefix)) {
            summary.yearCount += 1;
            summary.yearAmount = Number((summary.yearAmount + amt).toFixed(2));
          }
          if (bkkIso.startsWith(monthPrefix)) {
            summary.monthCount += 1;
            summary.monthAmount = Number((summary.monthAmount + amt).toFixed(2));
          }
          if (dayKey === todayKey) {
            summary.todayCount += 1;
            summary.todayAmount = Number((summary.todayAmount + amt).toFixed(2));
          }
        }
      }
    } catch {}

    return json({ ok: true, items: signedItems, summary });
  }

  if (action === "review_rider_credit_topup") {
    if (!hasValidCronKey) {
      if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
      if (!caller.isFinanceOrSuperAdmin) return json({ ok: false, error: "Forbidden: owner or finance admin access required" }, 403);
    }
    const topupId = Number(body.id || 0);
    const decision = body.decision === "approved" ? "approved" : body.decision === "rejected" ? "rejected" : "";
    const rejectReason = String(body.rejectReason || "").trim().slice(0, 300);
    const bankTransRef = String(body.bankTransRef || "").trim().slice(0, 120);

    if (!topupId || !decision) {
      return json({ ok: false, error: "กรุณาระบุรหัสคำขอและผลการตรวจสอบ (approved/rejected)" }, 400);
    }

    const reviewerId = caller?.userRow?.id || 1;
    // Atomic PostgreSQL RPC with FOR UPDATE row lock prevents concurrent double-credit
    const { data: rpcRes, error: rpcErr } = await db.rpc("fn_service_approve_rider_topup", {
      p_topup_id: topupId,
      p_decision: decision,
      p_reviewer_id: reviewerId,
      p_reject_reason: rejectReason || null,
      p_bank_trans_ref: bankTransRef || null,
    });

    if (rpcErr) {
      return json({ ok: false, error: rpcErr.message || "ไม่สามารถอนุมัติคำขอเติมเครดิตได้" }, 500);
    }
    if (rpcRes?.ok) {
      try {
        await db
          .from("rider_credit_topup_requests")
          .update({ verification_mode: "manual_admin" })
          .eq("id", topupId);
      } catch {}
    }
    const statusCode = rpcRes?.ok ? 200 : Number(rpcRes?.status_code || 400);
    return json(rpcRes || { ok: false, error: "Empty response" }, statusCode);
  }

  if (action === "list_rider_credit_accounts") {
    if (!hasValidCronKey) {
      if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
      if (!caller.isFinanceOrSuperAdmin) return json({ ok: false, error: "Forbidden: owner or finance admin access required" }, 403);
    }

    const [{ data: riders }, { data: wallets }, { data: finSetting }] = await Promise.all([
      db
        .from("rider_profiles")
        .select("user_id, is_verified, is_online, completed_jobs, vehicle_plate, users!inner(id, full_name, phone, status)")
        .eq("is_verified", true)
        .limit(200),
      db
        .from("rider_wallet_accounts")
        .select("rider_id, balance, credit_limit_override, negative_since, updated_at"),
      db.from("app_settings").select("value").eq("key", "platform_finance_settings_v1").maybeSingle(),
    ]);

    let policyCfg = {
      defaultNegativeLimit: 0,
      trustedNegativeLimit: 0,
      trustedMinJobs: 20,
      lockHours: 24,
    };
    try {
      const parsed = typeof finSetting?.value === "string" ? JSON.parse(finSetting.value) : finSetting?.value;
      if (parsed && typeof parsed === "object") {
        policyCfg = {
          defaultNegativeLimit: 0,
          trustedNegativeLimit: 0,
          trustedMinJobs: Number(parsed.rider_trusted_min_jobs ?? 20),
          lockHours: Number(parsed.rider_debt_lock_hours ?? 24),
        };
      }
    } catch {}

    const walletMap = new Map<number, any>();
    for (const w of wallets || []) walletMap.set(Number(w.rider_id), w);

    const accounts = await Promise.all(
      (riders || []).map(async (r: any) => {
        const rid = Number(r.user_id);
        const w = walletMap.get(rid);
        const { data: pData } = await db.rpc("fn_rider_credit_policy", { p_rider_id: rid });
        const pol = Array.isArray(pData) ? pData[0] : pData || {};
        return {
          riderId: rid,
          fullName: String(r.users?.full_name || `ไรเดอร์ #${rid}`),
          phone: String(r.users?.phone || ""),
          vehiclePlate: String(r.vehicle_plate || ""),
          isOnline: Boolean(r.is_online),
          completedJobs: Number(pol?.completed_jobs ?? r.completed_jobs ?? 0),
          balance: Number(pol?.balance ?? w?.balance ?? 0),
          negativeLimit: Number(pol?.negative_limit ?? 0),
          creditLimitOverride: null,
          isCustomLimit: false,
          activeCashReserved: Number(pol?.active_cash_reserved ?? 0),
          effectiveAvailableCredit: Number(pol?.effective_available_credit ?? 0),
          debtAmount: Number(pol?.debt_amount ?? 0),
          negativeSince: pol?.negative_since || null,
          debtOverdueAt: pol?.debt_overdue_at || null,
          isDebtOverdue: Boolean(pol?.is_debt_overdue),
        };
      })
    );

    return json({ ok: true, policy: policyCfg, accounts });
  }

  if (action === "set_rider_credit_limit") {
    if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    if (!caller.isFinanceOrSuperAdmin) return json({ ok: false, error: "Forbidden: owner or finance admin access required" }, 403);
    return json(
      {
        ok: false,
        error: "ระบบยกเลิกวงเงินติดลบฉุกเฉินแล้ว ไรเดอร์ใช้ระบบเติมเงินล่วงหน้า (Prepaid) เท่านั้น",
      },
      400
    );
  }

  if (action === "update_rider_credit_policy") {
    if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    if (!caller.isFinanceOrSuperAdmin) return json({ ok: false, error: "Forbidden: owner or finance admin access required" }, 403);
    return json(
      {
        ok: false,
        error: "ระบบยกเลิกวงเงินติดลบฉุกเฉินแล้ว ไรเดอร์ใช้ระบบเติมเงินล่วงหน้า (Prepaid) เท่านั้น",
      },
      400
    );
  }

  if (action === "transfer_rider_earnings_to_credit") {
    if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    const riderId = Number(caller.userRow?.id || 0);
    if (!riderId || (!caller.isSuperAdmin && (caller.userRow?.role !== "rider" || caller.userRow?.status !== "active"))) {
      return json({ ok: false, error: "Forbidden: active rider account required" }, 403);
    }

    // H-3: Require verified Rider KYC + cap concurrent pending topup requests + enforce sliding-window rate limit
    if (!caller.isSuperAdmin) {
      const [{ data: rpCheck }, { count: pendingTopupCount }] = await Promise.all([
        db.from("rider_profiles").select("is_verified").eq("user_id", riderId).maybeSingle(),
        db
          .from("rider_credit_topup_requests")
          .select("id", { count: "exact", head: true })
          .eq("rider_id", riderId)
          .eq("status", "pending"),
      ]);
      if (!rpCheck || rpCheck.is_verified !== true) {
        return json(
          {
            ok: false,
            code: "RIDER_KYC_REQUIRED",
            error: "บัญชีไรเดอร์ของคุณต้องผ่านการอนุมัติเอกสาร (KYC) จากแอดมินก่อนเติมเครดิตรับงานเงินสดครับ",
          },
          403
        );
      }
      if ((pendingTopupCount || 0) >= 3) {
        return json(
          {
            ok: false,
            code: "TOO_MANY_PENDING_TOPUPS",
            error: "คุณมีคำขอเติมเครดิตรอแอดมินตรวจสอบครบ 3 รายการแล้ว กรุณารอผลตรวจสอบก่อนส่งรายการใหม่ครับ",
          },
          429
        );
      }
      const { data: topupRate } = await db.rpc("fn_check_and_record_slip_rate_limit", {
        p_user_id: riderId,
        p_context: "rider_topup",
        p_max_10m: 6,
        p_max_1h: 15,
      });
      if (topupRate && topupRate.allowed === false) {
        return json(
          {
            ok: false,
            code: "TOPUP_RATE_LIMITED",
            error: "ส่งคำขอเติมเครดิตถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่อีกครั้งครับ",
          },
          429
        );
      }
    }
    const amount = Math.round(Number(body.amount || 0) * 100) / 100;
    if (!Number.isFinite(amount) || amount <= 0 || amount > 50000) {
      return json({ ok: false, error: "จำนวนเงินที่ต้องการโยกต้องมากกว่า 0 และไม่เกิน ฿50,000 บาทครับ" }, 400);
    }

    // Atomic PostgreSQL RPC with pg_advisory_xact_lock + T+1 cutoff prevents concurrent double-spend
    const { data: rpcRes, error: rpcErr } = await db.rpc("fn_service_transfer_rider_earnings_to_credit", {
      p_rider_id: riderId,
      p_amount: amount,
      p_actor_name: caller.userRow?.full_name || null,
      p_actor_phone: caller.userRow?.phone || null,
    });

    if (rpcErr) {
      return json({ ok: false, error: rpcErr.message || "ไม่สามารถโยกยอดเข้ากระเป๋าเครดิตได้" }, 500);
    }
    const statusCode = rpcRes?.ok ? 200 : Number(rpcRes?.status_code || 400);
    return json(rpcRes || { ok: false, error: "Empty response" }, statusCode);
  }

  // ============================================================================
  // PDPA & STORE POLICY MERCHANT STORE DELETION (Moved from retired Dumri HQ)
  // ============================================================================
  if (action === "delete_merchant_store") {
    if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    const merchantId = Number(body.merchantId);
    const shopName = String(body.shopName || "").trim();
    if (!Number.isFinite(merchantId) || merchantId <= 0) {
      return json({ ok: false, error: "รหัสร้านค้าไม่ถูกต้อง" }, 400);
    }

    const { data: existingUser } = await db
      .from("users")
      .select("id, auth_uid, role, status, phone")
      .eq("id", merchantId)
      .maybeSingle();
    const isOwnerMerchant = Boolean(
      caller.userRow &&
        Number(caller.userRow.id) === merchantId &&
        caller.userRow.role === "merchant" &&
        (!existingUser?.auth_uid || existingUser.auth_uid === caller.authUser.id)
    );

    if (!caller.isSuperAdmin && !isOwnerMerchant) {
      return json(
        { ok: false, error: "Forbidden: only the store owner or super_admin can delete this merchant store" },
        403
      );
    }

    if (!caller.isSuperAdmin) {
      const normPhone = normalizeThaiPhoneDigits(existingUser?.phone);
      const { data: bannedRow } =
        normPhone.length >= 9
          ? await db
              .from("banned_phones")
              .select("is_banned, cash_restricted")
              .eq("normalized_phone", normPhone)
              .maybeSingle()
          : { data: null };
      if (
        String(existingUser?.status || "") !== "active" ||
        Boolean((bannedRow as any)?.is_banned) ||
        Boolean((bannedRow as any)?.cash_restricted)
      ) {
        return json(
          {
            ok: false,
            code: "ACCOUNT_RESTRICTED_CONTACT_DPO",
            error:
              "บัญชีร้านค้านี้อยู่ระหว่างระงับสิทธิ์หรือมีข้อจำกัดด้านความปลอดภัย ไม่สามารถลบร้านค้าอัตโนมัติได้ กรุณาติดต่อผู้ดูแลระบบหรือ DPO",
          },
          403
        );
      }
    }

    const [
      { count: activeOrdersCount },
      { count: activeLaundryCount },
      { count: pendingWithdrawalsCount },
    ] = await Promise.all([
      db
        .from("orders")
        .select("id", { count: "exact", head: true })
        .eq("merchant_id", merchantId)
        .not("status", "in", '("delivered","cancelled","merchant_rejected")'),
      db
        .from("laundry_orders")
        .select("id", { count: "exact", head: true })
        .eq("merchant_id", merchantId)
        .not("status", "in", '("completed","cancelled")'),
      db
        .from("withdrawal_requests")
        .select("id", { count: "exact", head: true })
        .eq("requester_id", merchantId)
        .eq("requester_type", "merchant")
        .eq("status", "pending"),
    ]);

    const totalActiveCount = (activeOrdersCount || 0) + (activeLaundryCount || 0);
    if (totalActiveCount > 0) {
      return json(
        {
          ok: false,
          code: "ACTIVE_ORDERS_EXIST",
          activeOrdersCount: totalActiveCount,
          error: `ไม่สามารถลบร้านค้าได้ เนื่องจากยังมีออเดอร์ที่กำลังดำเนินการอยู่ ${totalActiveCount} รายการ กรุณาจัดส่งหรือยกเลิกออเดอร์ที่ค้างอยู่ให้เรียบร้อยก่อน`,
        },
        409
      );
    }
    if ((pendingWithdrawalsCount || 0) > 0) {
      return json(
        {
          ok: false,
          code: "PENDING_WITHDRAWAL_EXIST",
          pendingWithdrawalsCount,
          error: `ไม่สามารถลบร้านค้าได้ เนื่องจากยังมีคำขอถอนเงินรอดำเนินการอยู่ ${pendingWithdrawalsCount} รายการ`,
        },
        409
      );
    }

    const { data: existingMerchant } = await db
      .from("merchant_profiles")
      .select("user_id, shop_name")
      .eq("user_id", merchantId)
      .maybeSingle();
    const resolvedShopName = shopName || existingMerchant?.shop_name || `ร้านค้า #${merchantId}`;

    await Promise.all([
      db.from("menu_items").delete().eq("merchant_id", merchantId),
      db.from("menu_categories").delete().eq("merchant_id", merchantId),
      db.from("merchant_hours").delete().eq("merchant_id", merchantId),
    ]);

    const [histOrdersRes, histLaundryRes, histInvoicesRes, histWithdrawalsRes] = await Promise.all([
      db.from("orders").select("id", { count: "exact", head: true }).eq("merchant_id", merchantId),
      db.from("laundry_orders").select("id", { count: "exact", head: true }).eq("merchant_id", merchantId),
      db.from("merchant_invoices").select("id", { count: "exact", head: true }).eq("merchant_id", merchantId),
      db.from("withdrawal_requests").select("id", { count: "exact", head: true }).eq("requester_id", merchantId),
    ]);

    const hasHistoricalLedger =
      (histOrdersRes.count || 0) > 0 ||
      (histLaundryRes.count || 0) > 0 ||
      (histInvoicesRes.count || 0) > 0 ||
      (histWithdrawalsRes.count || 0) > 0;
    let deletionMode: "hard_deleted" | "archived_with_orders" = "hard_deleted";

    const scrubbedPhone = `deleted_${merchantId}_${Date.now().toString().slice(-6)}`;
    const scrubbedMerchantPatch = {
      is_open: false,
      is_verified: false,
      shop_name: "[ร้านค้าถูกลบแล้ว]",
      description: null,
      cover_url: null,
      banner_url: null,
      storefront_image_url: null,
      bank_name: null,
      bank_account: null,
      bank_account_name: null,
      national_id: null,
      id_card_photo_url: null,
      passbook_photo_url: null,
      tax_id: null,
      tax_registered_name: null,
      report_email: null,
      phone: scrubbedPhone,
    };

    if (!hasHistoricalLedger) {
      const { error: mpDelErr } = await db.from("merchant_profiles").delete().eq("user_id", merchantId);
      if (mpDelErr) {
        deletionMode = "archived_with_orders";
        await db.from("merchant_profiles").update(scrubbedMerchantPatch).eq("user_id", merchantId);
      } else if (existingUser && existingUser.role === "merchant") {
        const { error: userDelErr } = await db.from("users").delete().eq("id", merchantId);
        if (userDelErr) {
          await db
            .from("users")
            .update({
              status: "suspended",
              full_name: "[ร้านค้าถูกลบแล้ว]",
              phone: scrubbedPhone,
              email: null,
              avatar_url: null,
              auth_uid: null,
            })
            .eq("id", merchantId);
        }
      }
    } else {
      deletionMode = "archived_with_orders";
      await db.from("merchant_profiles").update(scrubbedMerchantPatch).eq("user_id", merchantId);
      if (existingUser && existingUser.role === "merchant") {
        await db
          .from("users")
          .update({
            status: "suspended",
            full_name: "[ร้านค้าถูกลบแล้ว]",
            phone: scrubbedPhone,
            email: null,
            avatar_url: null,
            auth_uid: null,
          })
          .eq("id", merchantId);
      }
    }

    const authUid = String(existingUser?.auth_uid || "");
    if (/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(authUid)) {
      try {
        await db.auth.admin.deleteUser(authUid);
      } catch {}
    }

    return json({ ok: true, merchantId, shopName: resolvedShopName, mode: deletionMode, deletedFromCloud: true });
  }

  return json({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err: any) {
    console.error("dumri-account-wallet error:", err?.message || err);
    return json({ ok: false, error: "Internal server error" }, 500);
  }
});
