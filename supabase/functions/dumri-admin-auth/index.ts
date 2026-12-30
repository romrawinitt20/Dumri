import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "jsr:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });
}

function getAdminClient() {
  const url = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  const anonKey = Deno.env.get("SUPABASE_ANON_KEY") || "";
  if (!url || !serviceKey || !anonKey) {
    throw new Error("Missing Supabase environment variables");
  }
  return {
    url,
    anonKey,
    admin: createClient(url, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } }),
  };
}

function normalizePhone(raw: string): string {
  return String(raw || "").trim().replace(/[^0-9]/g, "");
}

function buildRoleScopedAuthEmail(role: string, userId: number, email: string | null | undefined, phone: string): string {
  const cleanRole = String(role || "customer").trim().toLowerCase();
  if (cleanRole === "admin") {
    const cleanEmail = String(email || "").trim().toLowerCase();
    if (cleanEmail.includes("@")) return cleanEmail;
    const digits = normalizePhone(phone);
    return `${digits || "admin"}@phone.dumri.app`;
  }
  return `u${userId}.${cleanRole}@auth.dumri.app`;
}

async function updateAdminAuthSafely(
  admin: ReturnType<typeof createClient>,
  authUid: string,
  targetEmail: string,
  patch: Record<string, unknown>
) {
  let effectiveEmail = targetEmail;
  try {
    const { data: existingAuth } = await admin.auth.admin.getUserById(authUid);
    const currentEmail = String(existingAuth?.user?.email || "").trim().toLowerCase();
    if (currentEmail.endsWith("@auth.dumri.app")) {
      effectiveEmail = currentEmail;
    }
  } catch {}

  const payload = { ...patch, ...(effectiveEmail.includes("@") ? { email: effectiveEmail } : {}) };
  let { error: authUpdErr } = await admin.auth.admin.updateUserById(authUid, payload);
  if (authUpdErr && /already|exists|registered/i.test(authUpdErr.message || "")) {
    // Email is held by another app's Google/role account — keep internal auth email intact and still sync password/metadata
    const { email: _ignored, ...patchWithoutEmail } = payload;
    const retry = await admin.auth.admin.updateUserById(authUid, patchWithoutEmail);
    authUpdErr = retry.error;
  }
  return authUpdErr;
}

async function resolveOwnerCaller(
  req: Request,
  url: string,
  anonKey: string,
  admin: ReturnType<typeof createClient>
) {
  const authHeader = req.headers.get("Authorization") || "";
  const jwt = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!jwt || jwt === anonKey || jwt.startsWith("token-")) {
    return { ok: false as const, status: 401, error: "กรุณาเข้าสู่ระบบ Super Admin ก่อนดำเนินการ" };
  }

  // Strictly verify real cryptographically-signed Supabase Auth JWT
  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authErr } = await userClient.auth.getUser(jwt);
  if (authErr || !authData?.user) {
    return { ok: false as const, status: 401, error: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบ Super Admin ใหม่อีกครั้ง" };
  }

  const { data: dbUser } = await admin
    .from("users")
    .select("id, auth_uid, full_name, phone, email, role, status")
    .eq("auth_uid", authData.user.id)
    .maybeSingle();

  if (!dbUser || dbUser.role !== "admin" || dbUser.status !== "active") {
    return { ok: false as const, status: 403, error: "ไม่มีสิทธิ์เข้าถึง: ต้องเป็นบัญชีผู้ดูแลระบบที่เปิดใช้งาน" };
  }

  const { data: adminProfile } = await admin
    .from("admin_profiles")
    .select("user_id, admin_level, is_active")
    .eq("user_id", dbUser.id)
    .maybeSingle();

  if (!adminProfile || !adminProfile.is_active || adminProfile.admin_level !== "owner") {
    return { ok: false as const, status: 403, error: "ไม่มีสิทธิ์เข้าถึง: สงวนสิทธิ์เฉพาะ Super Admin (Owner) เท่านั้น" };
  }

  return { ok: true as const, jwt, userClient, dbUser };
}

const THAI_PROVINCE_NAMES: Record<string, string> = {
  "10": "กรุงเทพมหานคร", "11": "สมุทรปราการ", "12": "นนทบุรี", "13": "ปทุมธานี", "14": "พระนครศรีอยุธยา",
  "15": "อ่างทอง", "16": "ลพบุรี", "17": "สิงห์บุรี", "18": "ชัยนาท", "19": "สระบุรี",
  "20": "ชลบุรี", "21": "ระยอง", "22": "จันทบุรี", "23": "ตราด", "24": "ฉะเชิงเทรา",
  "25": "ปราจีนบุรี", "26": "นครนายก", "27": "สระแก้ว", "30": "นครราชสีมา", "31": "บุรีรัมย์",
  "32": "สุรินทร์", "33": "ศรีสะเกษ", "34": "อุบลราชธานี", "35": "ยโสธร", "36": "ชัยภูมิ",
  "37": "อำนาจเจริญ", "38": "บึงกาฬ", "39": "หนองบัวลำภู", "40": "ขอนแก่น", "41": "อุดรธานี",
  "42": "เลย", "43": "หนองคาย", "44": "มหาสารคาม", "45": "ร้อยเอ็ด", "46": "กาฬสินธุ์",
  "47": "สกลนคร", "48": "นครพนม", "49": "มุกดาหาร", "50": "เชียงใหม่", "51": "ลำพูน",
  "52": "ลำปาง", "53": "อุตรดิตถ์", "54": "แพร่", "55": "น่าน", "56": "พะเยา",
  "57": "เชียงราย", "58": "แม่ฮ่องสอน", "60": "นครสวรรค์", "61": "อุทัยธานี", "62": "กำแพงเพชร",
  "63": "ตาก", "64": "สุโขทัย", "65": "พิษณุโลก", "66": "พิจิตร", "67": "เพชรบูรณ์",
  "70": "ราชบุรี", "71": "กาญจนบุรี", "72": "สุพรรณบุรี", "73": "นครปฐม", "74": "สมุทรสาคร",
  "75": "สมุทรสงคราม", "76": "เพชรบุรี", "77": "ประจวบคีรีขันธ์", "80": "นครศรีธรรมราช", "81": "กระบี่",
  "82": "พังงา", "83": "ภูเก็ต", "84": "สุราษฎร์ธานี", "85": "ระนอง", "86": "ชุมพร",
  "90": "สงขลา", "91": "สตูล", "92": "ตรัง", "93": "พัทลุง", "94": "ปัตตานี",
  "95": "ยะลา", "96": "นราธิวาส",
};

function normalizeDistrictCode(code: string): string {
  const clean = String(code || "").trim();
  if (clean === "4610") return "4611";
  if (clean === "4119") return "4109";
  return clean;
}

function normalizeScopeCodes(raw: any): {
  mode: "all" | "province" | "districts" | "";
  provinceCodes: string[];
  districtCodes: string[];
} {
  if (!raw || typeof raw !== "object") {
    return { mode: "", provinceCodes: [], districtCodes: [] };
  }
  const modeRaw = String(raw.mode || "").trim().toLowerCase();
  const mode: "all" | "province" | "districts" | "" =
    modeRaw === "all" || modeRaw === "province" || modeRaw === "districts" ? modeRaw : "";
  const provArr = Array.isArray(raw.province_codes)
    ? raw.province_codes
    : raw.province_code
    ? [raw.province_code]
    : [];
  const distArr = Array.isArray(raw.district_codes) ? raw.district_codes : [];
  const districtCodes = Array.from(
    new Set(
      distArr
        .map((c: any) => normalizeDistrictCode(String(c || "")))
        .filter((d) => /^\d{4}$/.test(d) && Boolean(THAI_PROVINCE_NAMES[d.slice(0, 2)]))
    )
  );
  const explicitProvs = Array.from(
    new Set(
      provArr
        .map((c: any) => String(c || "").trim())
        .filter((p) => /^\d{2}$/.test(p) && Boolean(THAI_PROVINCE_NAMES[p]))
    )
  );
  const derivedProvs = Array.from(new Set(districtCodes.map((d) => d.slice(0, 2))));
  const provinceCodes =
    mode === "districts"
      ? Array.from(new Set([...explicitProvs, ...derivedProvs]))
      : explicitProvs;
  return { mode, provinceCodes, districtCodes };
}

function isAreaScopeSubset(childRaw: any, parentRaw: any): boolean {
  const child = normalizeScopeCodes(childRaw);
  const parent = normalizeScopeCodes(parentRaw);
  if (!child.mode || child.mode === "all") return false;
  if (child.mode === "province" && child.provinceCodes.length === 0) return false;
  if (child.mode === "districts" && child.districtCodes.length === 0) return false;

  if (parent.mode === "all") {
    return true;
  }
  if (parent.mode === "province") {
    if (parent.provinceCodes.length === 0) return false;
    const parentProvSet = new Set(parent.provinceCodes);
    if (child.mode === "province") {
      return child.provinceCodes.every((p) => parentProvSet.has(p));
    }
    if (child.mode === "districts") {
      const provsOk = child.provinceCodes.every((p) => parentProvSet.has(p));
      const distsOk = child.districtCodes.every(
        (d) => d.length === 4 && parentProvSet.has(d.slice(0, 2))
      );
      return provsOk && distsOk;
    }
    return false;
  }
  if (parent.mode === "districts") {
    if (child.mode !== "districts" || parent.districtCodes.length === 0) return false;
    const parentDistSet = new Set(parent.districtCodes);
    const parentProvSet = new Set(parent.districtCodes.map((d) => d.slice(0, 2)));
    return (
      child.districtCodes.every((d) => parentDistSet.has(d)) &&
      child.provinceCodes.every((p) => parentProvSet.has(p))
    );
  }
  return false;
}

function sanitizeCanonicalAreaScope(rawScope: any, parentScope?: any, allowAll = false) {
  const parsed = normalizeScopeCodes(rawScope);
  if (parsed.mode === "all" && allowAll) {
    return {
      mode: "all" as const,
      province_code: null,
      province_name: null,
      province_codes: [] as string[],
      province_names: [] as string[],
      district_codes: [] as string[],
      district_names: [] as string[],
      zone_ids: [] as number[],
    };
  }
  if (parsed.mode === "province" && parsed.provinceCodes.length > 0) {
    const provCodes = parsed.provinceCodes;
    const provNames = provCodes.map((c) => THAI_PROVINCE_NAMES[c]).filter(Boolean);
    const zoneIds: number[] = [];
    if (provCodes.includes("46")) zoneIds.push(2);
    if (provCodes.includes("41")) zoneIds.push(3);
    return {
      mode: "province" as const,
      province_code: provCodes[0] || null,
      province_name: provNames[0] || null,
      province_codes: provCodes,
      province_names: provNames,
      district_codes: [] as string[],
      district_names: [] as string[],
      zone_ids: zoneIds,
    };
  }

  const distCodes = parsed.districtCodes;
  const provCodes = Array.from(new Set(distCodes.map((d) => d.slice(0, 2))));
  const provNames = provCodes.map((c) => THAI_PROVINCE_NAMES[c]).filter(Boolean);

  const parentNameByCode = new Map<string, string>([
    ["4611", "ท่าคันโท"],
    ["4109", "ศรีธาตุ"],
  ]);
  if (
    parentScope &&
    typeof parentScope === "object" &&
    Array.isArray(parentScope.district_codes) &&
    Array.isArray(parentScope.district_names)
  ) {
    parentScope.district_codes.forEach((c: any, idx: number) => {
      const code = normalizeDistrictCode(String(c || ""));
      const name = String(parentScope.district_names[idx] || "")
        .replace(/[%_\r\n\0]/g, "")
        .trim()
        .slice(0, 60);
      if (code && name && !parentNameByCode.has(code)) {
        parentNameByCode.set(code, name);
      }
    });
  }

  const rawDistCodesArr = Array.isArray(rawScope?.district_codes) ? rawScope.district_codes : [];
  const rawDistNamesArr = Array.isArray(rawScope?.district_names) ? rawScope.district_names : [];
  const clientNameByCode = new Map<string, string>();
  rawDistCodesArr.forEach((c: any, idx: number) => {
    const code = normalizeDistrictCode(String(c || ""));
    const cleanedName = String(rawDistNamesArr[idx] || "")
      .replace(/^(อำเภอ|เขต|อ\.)\s*/, "")
      .replace(/[%_\r\n\0]/g, "")
      .trim()
      .slice(0, 60);
    if (code && cleanedName) clientNameByCode.set(code, cleanedName);
  });

  const parentIsDistricts = String(parentScope?.mode || "").toLowerCase() === "districts";
  const distNames = distCodes
    .map((code) => {
      if (parentNameByCode.has(code)) return parentNameByCode.get(code)!;
      if (parentIsDistricts) return "";
      return clientNameByCode.get(code) || "";
    })
    .filter(Boolean);

  const zoneIds: number[] = [];
  if (distCodes.includes("4611")) zoneIds.push(2);
  if (distCodes.includes("4109")) zoneIds.push(3);

  return {
    mode: "districts" as const,
    province_code: provCodes[0] || null,
    province_name: provNames[0] || null,
    province_codes: provCodes,
    province_names: provNames,
    district_codes: distCodes,
    district_names: distNames,
    zone_ids: zoneIds,
  };
}

function decodeVerifiedJwtPayload(jwt: string): Record<string, any> | null {
  try {
    const parts = jwt.split(".");
    if (parts.length !== 3) return null;
    const b64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = b64 + "=".repeat((4 - (b64.length % 4)) % 4);
    return JSON.parse(atob(padded));
  } catch {
    return null;
  }
}

function sanitizeStaffPermissions(
  subRole: "area_supervisor" | "verifier" | "support",
  rawPerms: any,
  actor: { isOwner: boolean; adminProfile: { permissions?: Record<string, any> | null } }
): { ok: true; permissions: Record<string, boolean> } | { ok: false; status: number; error: string } {
  const input = rawPerms && typeof rawPerms === "object" ? rawPerms : {};

  if (subRole === "area_supervisor") {
    if (!actor.isOwner) {
      return {
        ok: false,
        status: 403,
        error: "เฉพาะ Super Admin (Owner) เท่านั้นที่สามารถสร้างหรือแก้ไขหัวหน้าแอดมินพื้นที่ได้",
      };
    }
    const clean: Record<string, boolean> = {
      "admins.manage_area": true,
      "users.verify": input["users.verify"] === true,
      "complaints.manage": input["complaints.manage"] === true,
      "usage.read": input["usage.read"] === true,
    };
    return { ok: true, permissions: clean };
  }

  const ownerAllowed = [
    "users.verify",
    "complaints.manage",
    "usage.read",
    "payments.verify",
    "refunds.resolve",
    "orders.view",
  ];
  const supervisorAllowed = ["users.verify", "complaints.manage", "usage.read"];

  const clean: Record<string, boolean> = {};
  if (actor.isOwner) {
    for (const key of ownerAllowed) {
      clean[key] = input[key] === true;
    }
  } else {
    const actorPerms = actor.adminProfile?.permissions || {};
    for (const key of Object.keys(input)) {
      if (input[key] === true && !supervisorAllowed.includes(key)) {
        return {
          ok: false,
          status: 403,
          error: `หัวหน้าแอดมินพื้นที่ไม่สามารถมอบสิทธิ์ "${key}" ได้`,
        };
      }
    }
    for (const key of supervisorAllowed) {
      const requested = input[key] === true;
      if (requested && actorPerms[key] !== true) {
        return {
          ok: false,
          status: 403,
          error: `ไม่สามารถมอบสิทธิ์ "${key}" ที่คุณไม่ได้รับมอบหมายได้`,
        };
      }
      clean[key] = requested;
    }
  }

  if (
    !clean["users.verify"] &&
    !clean["complaints.manage"] &&
    !clean["usage.read"] &&
    !clean["payments.verify"]
  ) {
    return {
      ok: false,
      status: 400,
      error: "กรุณาเลือกสิทธิ์การทำงานอย่างน้อย 1 รายการ",
    };
  }
  return { ok: true, permissions: clean };
}

async function resolveAdminManagerCaller(
  req: Request,
  url: string,
  anonKey: string,
  admin: ReturnType<typeof createClient>
) {
  const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  const jwt = match ? match[1].trim() : "";
  if (!jwt || jwt === anonKey || jwt.startsWith("token-")) {
    return { ok: false as const, status: 401, error: "กรุณาเข้าสู่ระบบผู้ดูแลระบบก่อนดำเนินการ" };
  }

  const userClient = createClient(url, anonKey, {
    global: { headers: { Authorization: `Bearer ${jwt}` } },
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const { data: authData, error: authErr } = await userClient.auth.getUser(jwt);
  if (authErr || !authData?.user) {
    return { ok: false as const, status: 401, error: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่อีกครั้ง" };
  }

  const { data: dbUser } = await admin
    .from("users")
    .select("id, auth_uid, full_name, phone, email, role, status")
    .eq("auth_uid", authData.user.id)
    .maybeSingle();

  if (!dbUser || dbUser.role !== "admin" || dbUser.status !== "active") {
    return { ok: false as const, status: 403, error: "ไม่มีสิทธิ์เข้าถึง: ต้องเป็นบัญชีผู้ดูแลระบบที่เปิดใช้งาน" };
  }

  const { data: adminProfile } = await admin
    .from("admin_profiles")
    .select("user_id, admin_level, sub_role, permissions, area_scope, is_active")
    .eq("user_id", dbUser.id)
    .maybeSingle();

  if (!adminProfile || !adminProfile.is_active) {
    return { ok: false as const, status: 403, error: "บัญชีผู้ดูแลระบบถูกระงับหรือยังไม่ได้เปิดสิทธิ์" };
  }

  const isOwner = adminProfile.admin_level === "owner";
  const isAreaSupervisor =
    adminProfile.sub_role === "area_supervisor" &&
    adminProfile.permissions &&
    typeof adminProfile.permissions === "object" &&
    (adminProfile.permissions as Record<string, any>)["admins.manage_area"] === true;

  if (!isOwner && !isAreaSupervisor) {
    return {
      ok: false as const,
      status: 403,
      error: "ไม่มีสิทธิ์จัดการทีมแอดมิน: สงวนสิทธิ์เฉพาะ Super Admin และ Support Super-Admin เท่านั้น",
    };
  }

  return { ok: true as const, jwt, userClient, dbUser, adminProfile, isOwner };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS });
  }
  if (req.method !== "POST") {
    return json({ ok: false, error: "Method not allowed" }, 405);
  }

  try {
    const { url, anonKey, admin } = getAdminClient();
    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");

    // =========================================================================
    // ACTION 1: Issue real Supabase Auth link for verified bcrypt credentials
    // (Solves phone-only logins & new registrations so every user gets a real JWT!)
    // =========================================================================
    if (action === "issue_real_jwt_for_credentials") {
      const identifier = String(body?.identifier || "").trim();
      const password = String(body?.password || "").trim();
      const requestedRole = String(body?.role || "").trim().toLowerCase() || null;
      if (!identifier || !password) {
        return json({ ok: false, error: "กรุณาระบุบัญชีและรหัสผ่าน" }, 400);
      }

      // Verify credentials strictly against role-aware rate-limited Postgres bcrypt fn_auth_login_v3 FIRST!
      const { data: loginRes, error: loginErr } = await admin.rpc("fn_auth_login_v3", {
        p_identifier: identifier,
        p_password: password,
        p_role: requestedRole,
      });

      if (loginErr || !loginRes?.ok || !loginRes?.user) {
        return json(
          {
            ok: false,
            role_mismatch: Boolean(loginRes?.role_mismatch),
            available_roles: loginRes?.available_roles || [],
            error: loginRes?.error || loginErr?.message || "อีเมล/เบอร์โทรศัพท์ หรือรหัสผ่านไม่ถูกต้อง",
          },
          401
        );
      }

      const row = loginRes.user;
      const userId = Number(row.id);
      const targetRole = String(row.role || "customer");
      let authEmail = buildRoleScopedAuthEmail(targetRole, userId, row.email, row.phone);
      let authUid: string | null = row.auth_uid || null;

      if (authUid) {
        const { data: existingAuth, error: getErr } = await admin.auth.admin.getUserById(authUid);
        if (!getErr && existingAuth?.user) {
          const existingProviders = Array.isArray(existingAuth.user.app_metadata?.providers)
            ? existingAuth.user.app_metadata.providers.map((p: unknown) => String(p).toLowerCase())
            : [];
          const existingPrimaryProvider = String(existingAuth.user.app_metadata?.provider || "").toLowerCase();
          const existingIdentities = Array.isArray((existingAuth.user as any).identities)
            ? (existingAuth.user as any).identities
            : [];
          const existingHasExternalOAuth =
            ["google", "facebook", "apple"].includes(existingPrimaryProvider) ||
            existingProviders.some((p: string) => p === "google" || p === "facebook" || p === "apple") ||
            existingIdentities.some((id: any) =>
              ["google", "facebook", "apple"].includes(String(id?.provider || "").toLowerCase())
            );
          if (existingHasExternalOAuth) {
            return json(
              {
                ok: false,
                error: "บัญชีนี้ผูกกับการเข้าสู่ระบบด้วย Google หรือ Apple แล้ว กรุณาเข้าใช้งานผ่านปุ่มดำเนินการต่อด้วย Google / Apple",
              },
              409
            );
          }

          // Preserve existing auth.users email to avoid cross-role collisions on shared real emails!
          const existingEmail = String(existingAuth.user.email || "").trim().toLowerCase();
          if (existingEmail.includes("@")) {
            authEmail = existingEmail;
          }
          const { error: updErr } = await admin.auth.admin.updateUserById(authUid, {
            email: authEmail,
            password,
            email_confirm: true,
            user_metadata: { full_name: row.full_name, role: targetRole, phone: row.phone },
          });
          if (updErr) {
            return json({ ok: false, error: `ไม่สามารถซิงก์บัญชีเข้าสู่ระบบได้: ${updErr.message}` }, 500);
          }
        } else {
          authUid = null;
        }
      }

      if (!authUid) {
        // Create dedicated role-scoped Supabase Auth user (1:1 per public.users.id, zero cross-role collision!)
        let { data: created, error: createErr } = await admin.auth.admin.createUser({
          email: authEmail,
          password,
          email_confirm: true,
          user_metadata: { full_name: row.full_name, role: targetRole, phone: row.phone },
          app_metadata: { dumri_user_id: userId, dumri_role: targetRole },
        });

        // If admin shares real email with another app's account (Customer/Merchant/Rider),
        // retry immediately with collision-free internal admin auth email u<id>.admin@auth.dumri.app
        if (createErr && /already|exists|registered/i.test(createErr.message || "") && targetRole === "admin") {
          authEmail = `u${userId}.admin@auth.dumri.app`;
          const retryAdmin = await admin.auth.admin.createUser({
            email: authEmail,
            password,
            email_confirm: true,
            user_metadata: { full_name: row.full_name, role: targetRole, phone: row.phone },
            app_metadata: { dumri_user_id: userId, dumri_role: targetRole },
          });
          created = retryAdmin.data;
          createErr = retryAdmin.error;
        }

        if (!createErr && created?.user?.id) {
          authUid = created.user.id;
        } else {
          const { data: listed } = await admin.auth.admin.listUsers({ page: 1, perPage: 1000 });
          const matched = (listed?.users || []).find(
            (u) => (u.email || "").toLowerCase() === authEmail.toLowerCase()
          );
          if (matched?.id) {
            const providers = Array.isArray(matched.app_metadata?.providers)
              ? matched.app_metadata.providers.map((p: unknown) => String(p).toLowerCase())
              : [];
            const hasExternalOAuth = providers.some((p: string) => p === "google" || p === "facebook" || p === "apple");
            const { data: linkedOwner } = await admin
              .from("users")
              .select("id")
              .eq("auth_uid", matched.id)
              .maybeSingle();

            if (hasExternalOAuth || (linkedOwner && Number(linkedOwner.id) !== userId)) {
              return json(
                { ok: false, error: "อีเมลนี้เชื่อมต่อกับบัญชีผู้ใช้อื่นแล้ว กรุณาเข้าสู่ระบบด้วยช่องทางเดิม" },
                409
              );
            }
            authUid = matched.id;
            await admin.auth.admin.updateUserById(authUid, {
              password,
              email_confirm: true,
              user_metadata: { full_name: row.full_name, role: targetRole, phone: row.phone },
            });
          } else {
            return json(
              { ok: false, error: createErr?.message || "ไม่สามารถสร้างเซสชันยืนยันตัวตนได้" },
              500
            );
          }
        }

        await admin.from("users").update({ auth_uid: authUid, updated_at: new Date().toISOString() }).eq("id", userId);
      }

      return json({
        ok: true,
        auth_email: authEmail,
        user_id: userId,
        auth_uid: authUid,
        role: targetRole,
        available_roles: loginRes.available_roles || [targetRole],
      });
    }

    // =========================================================================
    // ACTION 1A: Reset/Set Password with a Cryptographically Verified Session
    // (Used immediately after Phone SMS OTP or Email OTP verification)
    // =========================================================================
    if (action === "user_set_password_with_verified_session") {
      const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
      const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
      const token = String(body?.accessToken || bearerToken || "").trim();
      const newPassword = String(body?.new_password || "").trim();

      if (!token || token === anonKey) {
        return json({ ok: false, error: "กรุณายืนยันรหัส OTP ก่อนตั้งรหัสผ่านใหม่" }, 401);
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        return json({ ok: false, error: "รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร" }, 400);
      }

      const { data: authData, error: authErr } = await admin.auth.getUser(token);
      if (authErr || !authData?.user) {
        return json({ ok: false, error: "เซสชันยืนยันตัวตนหมดอายุ กรุณาขอรหัส OTP ใหม่อีกครั้ง" }, 401);
      }

      const verifiedAuthUid = authData.user.id;
      const { data: dbUser } = await admin
        .from("users")
        .select("id, auth_uid, role, status, phone, email")
        .eq("auth_uid", verifiedAuthUid)
        .maybeSingle();

      if (!dbUser) {
        return json({ ok: false, error: "ไม่พบบัญชีผู้ใช้ที่ผูกกับการยืนยันตัวตนนี้" }, 404);
      }
      if (dbUser.role === "admin") {
        return json(
          {
            ok: false,
            code: "ADMIN_PASSWORD_RESET_FORBIDDEN",
            error: "บัญชีผู้ดูแลระบบต้องเปลี่ยนรหัสผ่านผ่านหน้าจัดการผู้ดูแลระบบเท่านั้น",
          },
          403
        );
      }
      if (dbUser.status === "banned" || dbUser.status === "suspended") {
        return json({ ok: false, error: "บัญชีนี้ถูกระงับสิทธิ์การใช้งาน ไม่สามารถเปลี่ยนรหัสผ่านได้" }, 403);
      }

      const { data: pwRate } = await admin.rpc("fn_check_and_record_slip_rate_limit", {
        p_user_id: Number(dbUser.id),
        p_context: "user_password_change",
        p_max_10m: 6,
        p_max_1h: 15,
      });
      if (pwRate && pwRate.allowed === false) {
        return json({ ok: false, error: "ทำรายการเปลี่ยนรหัสผ่านถี่เกินกำหนด กรุณารอสักครู่" }, 429);
      }

      const currentPassword = String(body?.current_password || "").trim();
      if (currentPassword.length > 0) {
        const { data: checkRes, error: checkErr } = await admin.rpc("fn_auth_login_v3", {
          p_identifier: dbUser.phone || dbUser.email,
          p_password: currentPassword,
          p_role: dbUser.role,
        });
        if (checkErr || !checkRes?.ok) {
          return json({ ok: false, code: "INVALID_CURRENT_PASSWORD", error: "รหัสผ่านปัจจุบันไม่ถูกต้อง" }, 403);
        }
      } else {
        const claims = decodeVerifiedJwtPayload(token);
        const nowSec = Math.floor(Date.now() / 1000);
        const MAX_STEPUP_AGE_SEC = 15 * 60;
        const amrList = Array.isArray(claims?.amr) ? claims.amr : [];
        const hasRecentOtpOrRecoveryAmr = amrList.some((entry: any) => {
          const method = String(entry?.method ?? entry ?? "").toLowerCase();
          const ts = Number(entry?.timestamp || claims?.iat || 0);
          return (
            ["otp", "recovery", "magiclink", "sms"].includes(method) &&
            ts > 0 &&
            nowSec - ts <= MAX_STEPUP_AGE_SEC
          );
        });

        // STRICT AMR Gate (C-1): Never accept unverified recovery_sent_at timestamps!
        if (!hasRecentOtpOrRecoveryAmr) {
          return json(
            {
              ok: false,
              code: "AMR_VERIFICATION_REQUIRED",
              error: "เพื่อความปลอดภัย กรุณายืนยันรหัส OTP ล่าสุดภายใน 15 นาที หรือระบุรหัสผ่านปัจจุบันก่อนตั้งรหัสผ่านใหม่",
            },
            403
          );
        }
      }

      const { error: setHashErr } = await admin.rpc("fn_service_set_user_password", {
        p_user_id: dbUser.id,
        p_password: newPassword,
      });
      if (setHashErr) {
        return json({ ok: false, error: setHashErr.message || "ไม่สามารถบันทึกรหัสผ่านใหม่ได้" }, 400);
      }

      const { error: updAuthErr } = await admin.auth.admin.updateUserById(verifiedAuthUid, {
        password: newPassword,
      });
      if (updAuthErr) {
        return json({ ok: false, error: `อัปเดตรหัสผ่านระบบยืนยันตัวตนไม่สำเร็จ: ${updAuthErr.message}` }, 400);
      }

      await admin.auth.admin.signOut(token, "others").catch(() => {});

      return json({
        ok: true,
        user_id: dbUser.id,
        role: dbUser.role,
        message: "เปลี่ยนรหัสผ่านใหม่เรียบร้อยแล้ว สามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที",
      });
    }

    // =========================================================================
    // ACTION 1A-2: Email OTP Password Recovery for Synthetic-Auth Accounts
    // (Prepares OTP carrier & completes role-scoped reset after real Email OTP)
    // =========================================================================
    if (action === "prepare_email_password_reset") {
      const cleanEmail = String(body?.email || "").trim().toLowerCase().slice(0, 120);
      const rawRole = String(body?.role || "customer").trim().toLowerCase();
      const strictRole = body?.strictRole === true;
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return json({ ok: false, error: "กรุณาระบุอีเมลที่ลงทะเบียนไว้ในรูปแบบที่ถูกต้อง" }, 400);
      }
      if (rawRole === "admin") {
        return json(
          {
            ok: false,
            code: "ADMIN_PASSWORD_RESET_FORBIDDEN",
            error: "บัญชีผู้ดูแลระบบต้องเปลี่ยนรหัสผ่านผ่านหน้าจัดการผู้ดูแลระบบเท่านั้น",
          },
          403
        );
      }
      const targetRole = rawRole === "merchant" || rawRole === "rider" ? rawRole : "customer";
      const escapedEmail = cleanEmail.replace(/([\\%_])/g, "\\$1");
      const { data: matchingUsers, error: lookupErr } = await admin
        .from("users")
        .select("id, role, status, email")
        .ilike("email", escapedEmail)
        .neq("role", "admin")
        .limit(10);
      if (lookupErr) {
        return json({ ok: false, error: "ไม่สามารถตรวจสอบบัญชีอีเมลได้ในขณะนี้" }, 500);
      }
      const exactRows = (matchingUsers || []).filter(
        (u: any) => String(u?.email || "").trim().toLowerCase() === cleanEmail
      );
      const targetUser = exactRows.find((u: any) => String(u?.role || "") === targetRole);
      if (!targetUser) {
        if (exactRows.length > 0 && strictRole) {
          return json(
            {
              ok: false,
              code: "ROLE_MISMATCH",
              error: "อีเมลนี้ลงทะเบียนไว้ในแอปอื่นของ DUMRI กรุณาตั้งรหัสผ่านใหม่ในแอปนั้น",
            },
            403
          );
        }
        return json(
          {
            ok: false,
            error: "ไม่พบบัญชีที่ลงทะเบียนด้วยอีเมลนี้ในแอปนี้ กรุณาตรวจสอบอีเมลอีกครั้ง",
          },
          404
        );
      }
      if (targetUser.status === "banned" || targetUser.status === "suspended") {
        return json(
          {
            ok: false,
            error: "บัญชีนี้ถูกระงับสิทธิ์การใช้งาน ไม่สามารถรีเซ็ตรหัสผ่านได้",
          },
          403
        );
      }

      const { data: prepRate } = await admin.rpc("fn_check_and_record_slip_rate_limit", {
        p_user_id: Number(targetUser.id),
        p_context: "email_password_reset_prepare",
        p_max_10m: 5,
        p_max_1h: 12,
      });
      if (prepRate && prepRate.allowed === false) {
        return json({ ok: false, error: "ขอรหัส OTP ถี่เกินกำหนด กรุณารอสักครู่แล้วลองใหม่" }, 429);
      }

      const { error: carrierErr } = await admin.auth.admin.createUser({
        email: cleanEmail,
        email_confirm: true,
        user_metadata: { dumri_email_otp_carrier: true },
      });
      if (carrierErr && !/already|exists|registered/i.test(carrierErr.message || "")) {
        return json(
          { ok: false, error: carrierErr.message || "ไม่สามารถเตรียมการส่งรหัส OTP ทางอีเมลได้" },
          500
        );
      }

      return json({
        ok: true,
        user_id: Number(targetUser.id),
        role: String(targetUser.role),
      });
    }

    if (action === "complete_email_password_reset") {
      const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
      const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
      const token = String(body?.accessToken || bearerToken || "").trim();
      const cleanEmail = String(body?.email || "").trim().toLowerCase().slice(0, 120);
      const rawRole = String(body?.role || "customer").trim().toLowerCase();
      const newPassword = String(body?.new_password || "").trim();

      if (!token || token === anonKey) {
        return json({ ok: false, error: "กรุณายืนยันรหัส OTP ทางอีเมลก่อนตั้งรหัสผ่านใหม่" }, 401);
      }
      if (!cleanEmail || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(cleanEmail)) {
        return json({ ok: false, error: "รูปแบบอีเมลไม่ถูกต้อง" }, 400);
      }
      if (rawRole === "admin") {
        return json(
          {
            ok: false,
            code: "ADMIN_PASSWORD_RESET_FORBIDDEN",
            error: "บัญชีผู้ดูแลระบบต้องเปลี่ยนรหัสผ่านผ่านหน้าจัดการผู้ดูแลระบบเท่านั้น",
          },
          403
        );
      }
      if (newPassword.length < 6 || newPassword.length > 128) {
        return json({ ok: false, error: "รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร" }, 400);
      }

      const { data: authData, error: authErr } = await admin.auth.getUser(token);
      if (authErr || !authData?.user) {
        return json({ ok: false, error: "เซสชันยืนยันตัวตนหมดอายุ กรุณาขอรหัส OTP ใหม่อีกครั้ง" }, 401);
      }
      const verifiedEmail = String(authData.user.email || "").trim().toLowerCase();
      if (verifiedEmail !== cleanEmail) {
        return json({ ok: false, error: "อีเมลที่ยืนยัน OTP ไม่ตรงกับอีเมลที่ต้องการรีเซ็ตรหัสผ่าน" }, 403);
      }

      const claims = decodeVerifiedJwtPayload(token);
      const nowSec = Math.floor(Date.now() / 1000);
      const MAX_STEPUP_AGE_SEC = 15 * 60;
      const amrList = Array.isArray(claims?.amr) ? claims.amr : [];
      const hasRecentOtpOrRecoveryAmr = amrList.some((entry: any) => {
        const method = String(entry?.method ?? entry ?? "").toLowerCase();
        const ts = Number(entry?.timestamp || claims?.iat || 0);
        return (
          ["otp", "recovery", "magiclink"].includes(method) &&
          ts > 0 &&
          nowSec - ts <= MAX_STEPUP_AGE_SEC
        );
      });
      if (!hasRecentOtpOrRecoveryAmr) {
        return json(
          {
            ok: false,
            code: "AMR_VERIFICATION_REQUIRED",
            error: "เพื่อความปลอดภัย กรุณายืนยันรหัส OTP ล่าสุดภายใน 15 นาทีก่อนตั้งรหัสผ่านใหม่",
          },
          403
        );
      }

      const targetRole = rawRole === "merchant" || rawRole === "rider" ? rawRole : "customer";
      const escapedEmail = cleanEmail.replace(/([\\%_])/g, "\\$1");
      const { data: matchingUsers } = await admin
        .from("users")
        .select("id, auth_uid, role, status, phone, email, email_verified_at, full_name")
        .ilike("email", escapedEmail)
        .eq("role", targetRole)
        .neq("role", "admin")
        .limit(5);
      const dbUser = (matchingUsers || []).find(
        (u: any) => String(u?.email || "").trim().toLowerCase() === cleanEmail
      );
      if (!dbUser) {
        return json({ ok: false, error: "ไม่พบบัญชีที่ลงทะเบียนด้วยอีเมลนี้ในแอปนี้" }, 404);
      }
      if (dbUser.status === "banned" || dbUser.status === "suspended") {
        return json({ ok: false, error: "บัญชีนี้ถูกระงับสิทธิ์การใช้งาน ไม่สามารถเปลี่ยนรหัสผ่านได้" }, 403);
      }

      const { data: pwRate } = await admin.rpc("fn_check_and_record_slip_rate_limit", {
        p_user_id: Number(dbUser.id),
        p_context: "user_password_change",
        p_max_10m: 6,
        p_max_1h: 15,
      });
      if (pwRate && pwRate.allowed === false) {
        return json({ ok: false, error: "ทำรายการเปลี่ยนรหัสผ่านถี่เกินกำหนด กรุณารอสักครู่" }, 429);
      }

      const { error: setHashErr } = await admin.rpc("fn_service_set_user_password", {
        p_user_id: dbUser.id,
        p_password: newPassword,
      });
      if (setHashErr) {
        return json({ ok: false, error: setHashErr.message || "ไม่สามารถบันทึกรหัสผ่านใหม่ได้" }, 400);
      }

      const nowIso = new Date().toISOString();
      if (!dbUser.email_verified_at) {
        await admin
          .from("users")
          .update({ email_verified_at: nowIso, updated_at: nowIso })
          .eq("id", dbUser.id);
      }

      let targetAuthUid = dbUser.auth_uid ? String(dbUser.auth_uid) : "";
      if (targetAuthUid) {
        const { data: existingAuth, error: getAuthErr } = await admin.auth.admin.getUserById(targetAuthUid);
        if (getAuthErr || !existingAuth?.user) {
          targetAuthUid = "";
        }
      }
      if (!targetAuthUid) {
        let syntheticEmail = buildRoleScopedAuthEmail(
          String(dbUser.role),
          Number(dbUser.id),
          dbUser.email,
          String(dbUser.phone || "")
        );
        let { data: createdAuth, error: createAuthErr } = await admin.auth.admin.createUser({
          email: syntheticEmail,
          password: newPassword,
          email_confirm: true,
          user_metadata: {
            full_name: dbUser.full_name || "Dumri User",
            role: dbUser.role,
            phone: dbUser.phone || "",
          },
          app_metadata: { dumri_user_id: dbUser.id, dumri_role: dbUser.role },
        });
        if (createAuthErr && /already|exists|registered/i.test(createAuthErr.message || "")) {
          syntheticEmail = `u${dbUser.id}.${dbUser.role}.${Date.now().toString().slice(-4)}@auth.dumri.app`;
          const retry = await admin.auth.admin.createUser({
            email: syntheticEmail,
            password: newPassword,
            email_confirm: true,
            user_metadata: {
              full_name: dbUser.full_name || "Dumri User",
              role: dbUser.role,
              phone: dbUser.phone || "",
            },
            app_metadata: { dumri_user_id: dbUser.id, dumri_role: dbUser.role },
          });
          createdAuth = retry.data;
          createAuthErr = retry.error;
        }
        if (createAuthErr || !createdAuth?.user?.id) {
          return json(
            { ok: false, error: createAuthErr?.message || "ไม่สามารถซิงก์บัญชี Auth เพื่อบันทึกรหัสผ่านใหม่ได้" },
            500
          );
        }
        targetAuthUid = createdAuth.user.id;
        await admin
          .from("users")
          .update({ auth_uid: targetAuthUid, updated_at: nowIso })
          .eq("id", dbUser.id);
      } else {
        const { error: updAuthErr } = await admin.auth.admin.updateUserById(targetAuthUid, {
          password: newPassword,
        });
        if (updAuthErr) {
          return json({ ok: false, error: `อัปเดตรหัสผ่านระบบยืนยันตัวตนไม่สำเร็จ: ${updAuthErr.message}` }, 400);
        }
      }

      await admin.auth.admin.signOut(token, "global").catch(() => {});

      return json({
        ok: true,
        user_id: Number(dbUser.id),
        role: String(dbUser.role),
        message: "ตั้งรหัสผ่านใหม่เรียบร้อยแล้ว สามารถเข้าสู่ระบบด้วยรหัสผ่านใหม่ได้ทันที",
      });
    }

    // =========================================================================
    // ACTION 1B: Sync & Isolate Google / Facebook / SMS OAuth Sessions Across Apps
    // =========================================================================
    if (action === "sync_oauth_user") {
      const authHeader = req.headers.get("authorization") || req.headers.get("Authorization") || "";
      const bearerToken = authHeader.replace(/^Bearer\s+/i, "").trim();
      const token = String(body?.accessToken || bearerToken || "").trim();
      if (!token) return json({ ok: false, error: "Missing OAuth access token" }, 401);

      const { data: authData, error: authErr } = await admin.auth.getUser(token);
      if (authErr || !authData?.user) {
        return json({ ok: false, error: "ไม่สามารถยืนยันตัวตนจากระบบได้" }, 401);
      }

      const authUser = authData.user;
      const authUid = authUser.id;
      const authPrimaryProvider = String(authUser.app_metadata?.provider || "").toLowerCase();
      const authProviders = Array.isArray(authUser.app_metadata?.providers)
        ? authUser.app_metadata.providers.map((p: unknown) => String(p).toLowerCase())
        : [];
      const authIdentities = Array.isArray((authUser as any).identities) ? (authUser as any).identities : [];
      const isFacebookOAuth =
        authPrimaryProvider === "facebook" ||
        authProviders.includes("facebook") ||
        authIdentities.some((id: any) => String(id?.provider || "").toLowerCase() === "facebook");
      if (isFacebookOAuth) {
        return json(
          {
            ok: false,
            code: "FACEBOOK_AUTH_DISABLED",
            error: "ระบบยกเลิกการเข้าสู่ระบบด้วย Facebook แล้ว กรุณาเข้าใช้งานด้วยเบอร์โทรศัพท์ อีเมล หรือ Google",
          },
          403
        );
      }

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
      const fullNameHint = String(body?.fullNameHint || "")
        .trim()
        .slice(0, 120);
      const isAppleOAuth =
        authPrimaryProvider === "apple" ||
        authProviders.includes("apple") ||
        authIdentities.some((id: any) => String(id?.provider || "").toLowerCase() === "apple");
      const oauthProviderDisplay = isAppleOAuth ? "Apple" : "Google";
      const emailPrefixFallback =
        email && !email.endsWith("@privaterelay.appleid.com") ? email.split("@")[0] : "";
      const displayName = String(
        meta.full_name ||
          meta.name ||
          fullNameHint ||
          emailPrefixFallback ||
          (normalizedLocalPhone
            ? `ผู้ใช้ ${normalizedLocalPhone.slice(-4)}`
            : isAppleOAuth
            ? "ผู้ใช้ Apple"
            : "ผู้ใช้ Dumri")
      )
        .trim()
        .slice(0, 120);
      const avatarUrl = String(meta.avatar_url || meta.picture || "").trim();
      const requestedRole = String(body?.roleHint || "customer").trim().toLowerCase();
      const isAdminRequested = requestedRole === "admin";
      const safeNewRole: "customer" | "merchant" | "rider" =
        requestedRole === "merchant" || requestedRole === "rider" ? requestedRole : "customer";
      const strictRole = body?.strictRole === true;

      const hasVerifiedEmail = Boolean(email && email.includes("@") && isEmailVerified);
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
            await admin.from("customer_profiles").upsert({ user_id: userId });
          } catch {}
        } else if (safeNewRole === "rider") {
          try {
            await admin.from("rider_wallet_accounts").upsert({ rider_id: userId, balance: 0.0 });
          } catch {}
        }
      };

      const isAdminVerifiedPartnerRow = async (row: any, expectedEmail: string): Promise<boolean> => {
        if (!row?.id || String(row.status || "") !== "active") return false;
        const r = String(row.role || "");
        let verified = false;
        let approvedAtMs = 0;
        if (r === "rider") {
          const { data: rp } = await admin
            .from("rider_profiles")
            .select("is_verified, approved_at")
            .eq("user_id", row.id)
            .maybeSingle();
          verified = Boolean(rp?.is_verified);
          approvedAtMs = rp?.approved_at ? new Date(rp.approved_at).getTime() : 0;
        } else if (r === "merchant") {
          const { data: mp } = await admin
            .from("merchant_profiles")
            .select("is_verified, approved_at")
            .eq("user_id", row.id)
            .maybeSingle();
          verified = Boolean(mp?.is_verified);
          approvedAtMs = mp?.approved_at ? new Date(mp.approved_at).getTime() : 0;
        }
        if (!verified) return false;

        try {
          const escaped = expectedEmail.replace(/([\\%_])/g, "\\$1");
          const { data: verifiedOwners } = await admin
            .from("users")
            .select("id, phone, phone_verified_at, email")
            .ilike("email", escaped)
            .not("email_verified_at", "is", null)
            .neq("id", row.id)
            .limit(5);
          const rowPhone = normalizePhone(row.phone || "");
          const hasConflictingOwner = (verifiedOwners || []).some((vo: any) => {
            if (String(vo?.email || "").trim().toLowerCase() !== expectedEmail) return false;
            const voPhone = normalizePhone(vo?.phone || "");
            if (!vo?.phone_verified_at || !row.phone_verified_at) return true;
            return voPhone !== rowPhone;
          });
          if (hasConflictingOwner) return false;
        } catch {
          return false;
        }

        const updatedAtMs = row.updated_at ? new Date(row.updated_at).getTime() : 0;
        if (!row.email_verified_at && approvedAtMs > 0 && updatedAtMs > approvedAtMs + 15_000) {
          return false;
        }
        return true;
      };

      const isRowEmailVerified = async (row: any, expectedEmail: string): Promise<boolean> => {
        if (!row || String(row.email || "").trim().toLowerCase() !== expectedEmail) return false;
        if (row.email_verified_at) return true;
        if (await isAdminVerifiedPartnerRow(row, expectedEmail)) return true;
        try {
          const rowNormPhone = normalizePhone(row.phone || "");
          if (row.phone_verified_at && rowNormPhone.length >= 9) {
            const escaped = expectedEmail.replace(/([\\%_])/g, "\\$1");
            const { data: crossRows } = await admin
              .from("users")
              .select("id, email, email_verified_at, phone, phone_verified_at")
              .ilike("email", escaped)
              .not("email_verified_at", "is", null)
              .limit(5);
            const crossRoleVerified = (crossRows || []).some(
              (cr: any) =>
                String(cr?.email || "").trim().toLowerCase() === expectedEmail &&
                Boolean(cr?.phone_verified_at) &&
                normalizePhone(cr?.phone || "") === rowNormPhone
            );
            if (crossRoleVerified) return true;
          }
        } catch {}
        if (!row.auth_uid) return false;
        try {
          const { data: linkedAuth } = await admin.auth.admin.getUserById(String(row.auth_uid));
          const lu = linkedAuth?.user;
          if (!lu) return false;
          const luEmail = String(lu.email || "").trim().toLowerCase();
          const luConfirmed = Boolean((lu as any).email_confirmed_at || (lu as any).confirmed_at);
          const luProviders = Array.isArray(lu.app_metadata?.providers)
            ? lu.app_metadata.providers.map((p: unknown) => String(p).toLowerCase())
            : [];
          const luIdentities = Array.isArray((lu as any).identities) ? (lu as any).identities : [];
          const luIsTrustedOAuth =
            ["google", "apple"].includes(String(lu.app_metadata?.provider || "").toLowerCase()) ||
            luProviders.some((p: string) => p === "google" || p === "apple") ||
            luIdentities.some((id: any) =>
              ["google", "apple"].includes(String(id?.provider || "").toLowerCase())
            );
          return luConfirmed && luIsTrustedOAuth && luEmail === expectedEmail;
        } catch {
          return false;
        }
      };

      const isRowPhoneVerified = async (row: any): Promise<boolean> => {
        if (!row) return false;
        if (row.phone_verified_at) return true;
        if (!row.auth_uid) return false;
        try {
          const { data: linkedAuth } = await admin.auth.admin.getUserById(String(row.auth_uid));
          const lu = linkedAuth?.user;
          return Boolean(lu && (lu as any).phone_confirmed_at);
        } catch {
          return false;
        }
      };

      const findExistingUserForRole = async (): Promise<any | null> => {
        if (hasVerifiedPhone) {
          const { data: byPhoneList } = await admin
            .from("users")
            .select("*")
            .in("phone", [normalizedLocalPhone, rawAuthPhone].filter(Boolean))
            .eq("role", safeNewRole)
            .neq("role", "admin")
            .limit(5);
          for (const candidate of byPhoneList || []) {
            if (await isRowPhoneVerified(candidate)) {
              return candidate;
            }
            // Detach unverified squatted phone so real OTP-verified owner is never merged into an unverified account
            const detachedPhone = `u${candidate.id}_${crypto.randomUUID().replace(/-/g, "").slice(0, 8)}`;
            await admin
              .from("users")
              .update({ phone: detachedPhone, phone_verified_at: null, updated_at: nowIso })
              .eq("id", candidate.id);
          }
        }
        if (hasVerifiedEmail) {
          const escapedLikeEmail = email.replace(/([\\%_])/g, "\\$1");
          const { data: byEmailList } = await admin
            .from("users")
            .select("*")
            .ilike("email", escapedLikeEmail)
            .eq("role", safeNewRole)
            .neq("role", "admin")
            .limit(5);
          for (const row of byEmailList || []) {
            if (String(row?.email || "").trim().toLowerCase() !== email) continue;
            if (await isRowEmailVerified(row, email)) {
              return row;
            }
            // Prevent OAuth Pre-Account Takeover: never link Google OAuth into an unverified email row
            await admin
              .from("users")
              .update({ email: null, email_verified_at: null, updated_at: nowIso })
              .eq("id", row.id);
          }
        }
        return null;
      };

      const mintRoleScopedSession = async (
        targetUser: any,
        isNewUser: boolean,
        hadLegacyPasswordHashOverride?: boolean
      ) => {
        let roleAuthUid: string | null = targetUser.auth_uid || null;
        let roleAuthEmail = `u${targetUser.id}.${safeNewRole}@auth.dumri.app`;

        if (roleAuthUid) {
          const { data: existingAuth, error: getAuthErr } = await admin.auth.admin.getUserById(roleAuthUid);
          if (!getAuthErr && existingAuth?.user) {
            const existingAuthEmail = String(existingAuth.user.email || "").trim().toLowerCase();
            if (existingAuthEmail.includes("@")) {
              roleAuthEmail = existingAuthEmail;
            }
          } else {
            roleAuthUid = null;
          }
        }

        const hadLegacyPasswordHash =
          Boolean(hadLegacyPasswordHashOverride) ||
          (!isNewUser && Boolean(String(targetUser.password_hash || "").trim()));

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
          let { data: createdAuth, error: createAuthErr } = await admin.auth.admin.createUser(createPayload);
          if (createAuthErr && /already|exists|registered/i.test(createAuthErr.message || "")) {
            roleAuthEmail = `u${targetUser.id}.${safeNewRole}.${Date.now().toString().slice(-4)}@auth.dumri.app`;
            const retry = await admin.auth.admin.createUser({ ...createPayload, email: roleAuthEmail });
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
          await admin
            .from("users")
            .update({ auth_uid: roleAuthUid, updated_at: nowIso })
            .eq("id", targetUser.id);
          targetUser = { ...targetUser, auth_uid: roleAuthUid };
        }

        if (hadLegacyPasswordHash && roleAuthUid) {
          const rotatedPwd = `${crypto.randomUUID()}${crypto.randomUUID()}`;
          await admin
            .from("users")
            .update({ password_hash: "", updated_at: nowIso })
            .eq("id", targetUser.id);
          await admin.auth.admin
            .updateUserById(roleAuthUid, { password: rotatedPwd })
            .catch(() => {});
          await admin.auth.admin.signOut(roleAuthUid, "global").catch(() => {});
          targetUser = { ...targetUser, password_hash: "" };
        }

        const { data: linkData, error: linkErr } = await admin.auth.admin.generateLink({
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

      const { data: byUid } = await admin.from("users").select("*").eq("auth_uid", authUid).maybeSingle();

      // Case 0: Admin portal (DUMRI BACK) — NEVER downgrade to customer and NEVER auto-create an admin!
      if (isAdminRequested) {
        if (byUid && String(byUid.role || "") === "admin") {
          if (byUid.status !== "active") {
            return json({ ok: false, error: "บัญชีผู้ดูแลระบบถูกระงับสิทธิ์หรือยังไม่ได้เปิดใช้งาน" }, 403);
          }
          const { data: apCheck } = await admin
            .from("admin_profiles")
            .select("is_active")
            .eq("user_id", byUid.id)
            .maybeSingle();
          if (!apCheck || apCheck.is_active !== true) {
            return json({ ok: false, error: "บัญชีผู้ดูแลระบบถูกระงับสิทธิ์การใช้งาน" }, 403);
          }
          const updates: Record<string, any> = { last_login_at: nowIso, updated_at: nowIso };
          if (!byUid.avatar_url && avatarUrl) updates.avatar_url = avatarUrl;
          const { data: updatedRow } = await admin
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
        if (byUid.status === "banned" || byUid.status === "suspended") {
          return json(
            {
              ok: false,
              error:
                byUid.status === "banned"
                  ? "บัญชีของคุณถูกแบนถาวร"
                  : "บัญชีของคุณถูกระงับสิทธิ์การใช้งานชั่วคราว",
            },
            403
          );
        }
        const updates: Record<string, any> = { last_login_at: nowIso, updated_at: nowIso };
        if (!byUid.avatar_url && avatarUrl) updates.avatar_url = avatarUrl;
        if (
          fullNameHint &&
          (!byUid.full_name || byUid.full_name === "ผู้ใช้ Apple" || byUid.full_name === "ผู้ใช้ Dumri")
        ) {
          updates.full_name = fullNameHint;
        } else if (!byUid.full_name && displayName) {
          updates.full_name = displayName;
        }
        if (hasVerifiedEmail) {
          if (!byUid.email) updates.email = email;
          if (String(byUid.email || email).trim().toLowerCase() === email && !byUid.email_verified_at) {
            updates.email_verified_at = nowIso;
          }
        }
        if (hasVerifiedPhone) {
          if (!byUid.phone || String(byUid.phone).startsWith("g")) {
            updates.phone = normalizedLocalPhone;
          }
          if (!byUid.phone_verified_at) {
            updates.phone_verified_at = nowIso;
          }
        }
        const { data: updatedRow } = await admin.from("users").update(updates).eq("id", byUid.id).select("*").maybeSingle();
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
        if (byUid.status === "banned" || byUid.status === "suspended") {
          return json(
            {
              ok: false,
              error:
                byUid.status === "banned"
                  ? "บัญชีหลักของคุณถูกแบนถาวร ไม่สามารถสร้างหรือสลับบัญชีใหม่ได้"
                  : "บัญชีหลักของคุณถูกระงับสิทธิ์การใช้งานชั่วคราว",
            },
            403
          );
        }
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
                error: `บัญชี ${oauthProviderDisplay} นี้ผูกกับแอป ${matchedAppName} อยู่แล้ว กรุณาเข้าใช้งานผ่านแอป ${matchedAppName}`,
              },
              403
            );
          }
        }

        let targetUser = await findExistingUserForRole();
        let isNewRoleAccount = false;
        let hadLegacyPasswordHash = false;

        if (targetUser) {
          if (targetUser.status === "banned" || targetUser.status === "suspended") {
            return json(
              {
                ok: false,
                error:
                  targetUser.status === "banned"
                    ? "บัญชีของคุณถูกแบนถาวร"
                    : "บัญชีของคุณถูกระงับสิทธิ์การใช้งานชั่วคราว",
              },
              403
            );
          }
          hadLegacyPasswordHash = Boolean(String(targetUser.password_hash || "").trim());
          const updates: Record<string, any> = {
            last_login_at: nowIso,
            updated_at: nowIso,
            password_hash: "",
          };
          if (!targetUser.avatar_url && avatarUrl) updates.avatar_url = avatarUrl;
          if (!targetUser.full_name && displayName) updates.full_name = displayName;
          if (hasVerifiedEmail) {
            if (!targetUser.email) updates.email = email;
            updates.email_verified_at = nowIso;
          }
          if (hasVerifiedPhone) {
            if (!targetUser.phone || String(targetUser.phone).startsWith("g")) {
              updates.phone = normalizedLocalPhone;
            }
            updates.phone_verified_at = nowIso;
          } else if (!targetUser.phone_verified_at && targetUser.phone && !String(targetUser.phone).startsWith("g")) {
            updates.phone = `g${crypto.randomUUID().replace(/-/g, "").slice(0, 11)}`;
          }
          const { data: updatedRow } = await admin
            .from("users")
            .update(updates)
            .eq("id", targetUser.id)
            .select("*")
            .maybeSingle();
          targetUser = updatedRow || { ...targetUser, ...updates };
          await ensureCompanionProfile(targetUser.id);
        } else {
          if (safeNewRole === "customer" && hasVerifiedPhone) {
            const { data: bannedRow } = await admin
              .from("banned_phones")
              .select("normalized_phone")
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
          const { data: insertedRoleUser, error: insRoleErr } = await admin
            .from("users")
            .insert({
              auth_uid: null,
              email: hasVerifiedEmail ? email : null,
              email_verified_at: hasVerifiedEmail ? nowIso : null,
              phone: phoneToStore,
              phone_verified_at: hasVerifiedPhone ? nowIso : null,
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

        return await mintRoleScopedSession(targetUser, isNewRoleAccount, hadLegacyPasswordHash);
      }

      // Case 3: Fresh OAuth uid (not yet bound to any public.users row)
      const existingUser = await findExistingUserForRole();
      if (existingUser) {
        if (existingUser.status === "banned" || existingUser.status === "suspended") {
          return json(
            {
              ok: false,
              error:
                existingUser.status === "banned"
                  ? "บัญชีของคุณถูกแบนถาวร"
                  : "บัญชีของคุณถูกระงับสิทธิ์การใช้งานชั่วคราว",
            },
            403
          );
        }
        const hadExistingLegacyPasswordHash = Boolean(String(existingUser.password_hash || "").trim());
        const updates: Record<string, any> = {
          last_login_at: nowIso,
          updated_at: nowIso,
          password_hash: "",
        };
        if (!existingUser.auth_uid) updates.auth_uid = authUid;
        if (!existingUser.avatar_url && avatarUrl) updates.avatar_url = avatarUrl;
        if (!existingUser.full_name && displayName) updates.full_name = displayName;
        if (hasVerifiedEmail) {
          if (!existingUser.email) updates.email = email;
          updates.email_verified_at = nowIso;
        }
        if (hasVerifiedPhone) {
          if (!existingUser.phone || String(existingUser.phone).startsWith("g")) {
            updates.phone = normalizedLocalPhone;
          }
          updates.phone_verified_at = nowIso;
        } else if (!existingUser.phone_verified_at && existingUser.phone && !String(existingUser.phone).startsWith("g")) {
          updates.phone = `g${authUid.replace(/-/g, "").slice(0, 11)}`;
        }

        const { data: updatedRow } = await admin.from("users").update(updates).eq("id", existingUser.id).select("*").maybeSingle();
        const finalRow = updatedRow || { ...existingUser, ...updates };
        await ensureCompanionProfile(finalRow.id);

        if (existingUser.auth_uid && existingUser.auth_uid !== authUid) {
          return await mintRoleScopedSession(finalRow, false, hadExistingLegacyPasswordHash);
        }
        if (hadExistingLegacyPasswordHash && finalRow.auth_uid) {
          const rotatedPwd = `${crypto.randomUUID()}${crypto.randomUUID()}`;
          await admin.auth.admin
            .updateUserById(String(finalRow.auth_uid), { password: rotatedPwd })
            .catch(() => {});
        }

        return json({
          ok: true,
          isNewUser: false,
          switchedSession: false,
          profile: formatProfileResponse(finalRow),
        });
      }

      if (safeNewRole === "customer" && hasVerifiedPhone) {
        const { data: bannedRow } = await admin
          .from("banned_phones")
          .select("normalized_phone")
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
      const { data: insertedUser, error: insErr } = await admin
        .from("users")
        .insert({
          auth_uid: authUid,
          email: hasVerifiedEmail ? email : null,
          email_verified_at: hasVerifiedEmail ? nowIso : null,
          phone: phoneToStore,
          phone_verified_at: hasVerifiedPhone ? nowIso : null,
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

    // =========================================================================
    // STAFF ADMIN ACTIONS (Owner OR Area Supervisor with subset guards)
    // =========================================================================
    const STAFF_MANAGER_ACTIONS = new Set([
      "owner_create_staff_admin",
      "owner_update_staff_admin",
      "owner_toggle_staff_admin",
      "owner_delete_staff_admin",
    ]);

    if (STAFF_MANAGER_ACTIONS.has(action)) {
      const manager = await resolveAdminManagerCaller(req, url, anonKey, admin);
      if (!manager.ok) {
        return json({ ok: false, error: manager.error }, manager.status);
      }
      const actorRoleLabel = manager.isOwner ? "Super Admin" : "Support Super-Admin";

      if (action === "owner_create_staff_admin") {
        const fullName = String(body?.full_name || "").trim();
        const phone = normalizePhone(body?.phone || "");
        const email = String(body?.email || "").trim().toLowerCase();
        const password = String(body?.password || "").trim();
        const rawSubRole = String(body?.sub_role || "").trim().toLowerCase();
        if (rawSubRole !== "area_supervisor" && rawSubRole !== "verifier" && rawSubRole !== "support") {
          return json({ ok: false, error: "ตำแหน่งแอดมินไม่ถูกต้อง" }, 400);
        }
        const subRole = rawSubRole as "area_supervisor" | "verifier" | "support";
        if (!manager.isOwner && subRole === "area_supervisor") {
          return json(
            { ok: false, error: "เฉพาะ Super Admin เท่านั้นที่สร้างหัวหน้าแอดมินพื้นที่ (Support Super-Admin) ได้" },
            403
          );
        }

        const areaScope = body?.area_scope && typeof body.area_scope === "object" ? body.area_scope : null;
        const parentScope = manager.isOwner ? { mode: "all" } : manager.adminProfile.area_scope;
        if (!isAreaScopeSubset(areaScope, parentScope)) {
          return json(
            { ok: false, error: "ขอบเขตพื้นที่ต้องอยู่ภายในพื้นที่ที่คุณได้รับมอบหมายเท่านั้น" },
            403
          );
        }
        const canonicalAreaScope = sanitizeCanonicalAreaScope(areaScope, parentScope, false);
        const maxProv = subRole === "area_supervisor" ? 5 : 2;
        if (canonicalAreaScope.province_codes.length > maxProv) {
          return json({ ok: false, error: `ตำแหน่งนี้ดูแลได้สูงสุด ${maxProv} จังหวัด` }, 400);
        }

        const permCheck = sanitizeStaffPermissions(subRole, body?.permissions, manager);
        if (!permCheck.ok) {
          return json({ ok: false, error: permCheck.error }, permCheck.status);
        }
        const cleanPerms = permCheck.permissions;

        if (fullName.length < 2 || phone.length < 9 || phone.length > 10 || !email.includes("@") || password.length < 6) {
          return json({ ok: false, error: "ข้อมูลชื่อ เบอร์โทร อีเมล หรือรหัสผ่าน (อย่างน้อย 6 ตัว) ไม่ครบถ้วน" }, 400);
        }

        const [dupByPhone, dupByEmail] = await Promise.all([
          admin.from("users").select("id, full_name").eq("phone", phone).eq("role", "admin").maybeSingle(),
          admin.from("users").select("id, full_name").eq("email", email).eq("role", "admin").maybeSingle(),
        ]);
        const dupUser = dupByPhone.data || dupByEmail.data;
        if (dupUser) {
          return json({ ok: false, error: `อีเมลหรือเบอร์โทรนี้มีบัญชีแอดมินอยู่ในระบบแล้ว (${dupUser.full_name})` }, 409);
        }

        let staffAuthEmail = email;
        let { data: authCreated, error: authCreateErr } = await admin.auth.admin.createUser({
          email: staffAuthEmail,
          password,
          email_confirm: true,
          user_metadata: { full_name: fullName, role: "admin", phone, sub_role: subRole },
        });
        if (authCreateErr && /already|exists|registered/i.test(authCreateErr.message || "")) {
          staffAuthEmail = `admin.${phone}.${Date.now().toString().slice(-4)}@auth.dumri.app`;
          const retry = await admin.auth.admin.createUser({
            email: staffAuthEmail,
            password,
            email_confirm: true,
            user_metadata: { full_name: fullName, role: "admin", phone, sub_role: subRole },
          });
          authCreated = retry.data;
          authCreateErr = retry.error;
        }
        if (authCreateErr || !authCreated?.user?.id) {
          return json({ ok: false, error: authCreateErr?.message || "ไม่สามารถสร้างบัญชี Auth ได้" }, 400);
        }

        const { data: insertedUser, error: insUserErr } = await admin
          .from("users")
          .insert({
            auth_uid: authCreated.user.id,
            phone,
            email,
            full_name: fullName,
            role: "admin",
            status: "active",
            password_hash: "",
          })
          .select("id, created_at, updated_at")
          .single();

        if (insUserErr || !insertedUser) {
          await admin.auth.admin.deleteUser(authCreated.user.id).catch(() => {});
          return json({ ok: false, error: insUserErr?.message || "ไม่สามารถสร้างบัญชีผู้ใช้ในฐานข้อมูลได้" }, 500);
        }

        await admin.rpc("fn_service_set_user_password", {
          p_user_id: insertedUser.id,
          p_password: password,
        });

        const { error: apErr } = await admin.from("admin_profiles").upsert(
          {
            user_id: insertedUser.id,
            admin_level: "staff",
            sub_role: subRole,
            permissions: cleanPerms,
            area_scope: canonicalAreaScope,
            is_active: true,
            created_by_id: manager.dbUser.id,
            updated_at: new Date().toISOString(),
          },
          { onConflict: "user_id" }
        );
        if (apErr) {
          return json({ ok: false, error: apErr.message }, 500);
        }

        const roleTh =
          subRole === "area_supervisor"
            ? "หัวหน้าแอดมินพื้นที่ (Support Super-Admin)"
            : subRole === "verifier"
            ? "แอดมินตรวจสอบ"
            : "แอดมินรับเรื่องร้องเรียน";
        await admin.from("admin_access_audit").insert({
          actor_id: manager.dbUser.id,
          actor_name: `${manager.dbUser.full_name} (${actorRoleLabel})`,
          target_user_id: insertedUser.id,
          target_name: fullName,
          action: "ADMIN_GRANTED",
          new_permissions: cleanPerms,
          new_summary: `${roleTh} • ${email}`,
        });

        return json({
          ok: true,
          user_id: insertedUser.id,
          full_name: fullName,
          phone,
          email,
          sub_role: subRole,
          admin_level: "staff",
          permissions: cleanPerms,
          area_scope: canonicalAreaScope,
          created_by_id: manager.dbUser.id,
          created_at: insertedUser.created_at,
        });
      }

      if (action === "owner_update_staff_admin") {
        const targetUserId = Number(body?.target_user_id);
        if (!targetUserId || targetUserId === Number(manager.dbUser.id)) {
          return json({ ok: false, error: "ไม่สามารถแก้ไขบัญชีตัวเองผ่านคำสั่งนี้ได้" }, 400);
        }

        const [{ data: targetUser }, { data: targetAp }] = await Promise.all([
          admin.from("users").select("id, auth_uid, full_name, phone, email, status").eq("id", targetUserId).maybeSingle(),
          admin
            .from("admin_profiles")
            .select("user_id, admin_level, sub_role, created_by_id, area_scope, permissions, is_active")
            .eq("user_id", targetUserId)
            .maybeSingle(),
        ]);

        if (!targetUser || !targetAp || targetAp.admin_level === "owner" || targetAp.sub_role === "investor") {
          return json({ ok: false, error: "ไม่พบบัญชีพนักงานแอดมินที่ต้องการแก้ไข" }, 404);
        }
        if (!manager.isOwner) {
          if (
            (targetAp.sub_role !== "verifier" && targetAp.sub_role !== "support") ||
            Number(targetAp.created_by_id) !== Number(manager.dbUser.id) ||
            !isAreaScopeSubset(targetAp.area_scope, manager.adminProfile.area_scope)
          ) {
            return json({ ok: false, error: "คุณแก้ไขได้เฉพาะแอดมินพื้นที่ในความดูแลของคุณเท่านั้น" }, 403);
          }
        }

        const fullName = String(body?.full_name ?? targetUser.full_name).trim();
        const phone = normalizePhone(body?.phone ?? targetUser.phone);
        const email = String(body?.email ?? targetUser.email ?? "").trim().toLowerCase();
        const password = String(body?.password || "").trim();
        if (fullName.length < 2 || fullName.length > 120 || phone.length < 9 || phone.length > 10 || !email.includes("@")) {
          return json({ ok: false, error: "กรุณาระบุชื่อ (2-120 ตัวอักษร) เบอร์โทร 9-10 หลัก และอีเมลให้ถูกต้อง" }, 400);
        }
        if (password.length > 0 && password.length < 6) {
          return json({ ok: false, error: "รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร" }, 400);
        }
        const rawSubRole = String(body?.sub_role || targetAp.sub_role).trim().toLowerCase();
        if (rawSubRole !== "area_supervisor" && rawSubRole !== "verifier" && rawSubRole !== "support") {
          return json({ ok: false, error: "ตำแหน่งแอดมินไม่ถูกต้อง" }, 400);
        }
        const subRole = rawSubRole as "area_supervisor" | "verifier" | "support";
        if (!manager.isOwner && subRole === "area_supervisor") {
          return json({ ok: false, error: "ไม่สามารถเลื่อนระดับเป็นหัวหน้าแอดมินพื้นที่ได้" }, 403);
        }

        const areaScope = body?.area_scope && typeof body.area_scope === "object" ? body.area_scope : targetAp.area_scope;
        const parentScope = manager.isOwner ? { mode: "all" } : manager.adminProfile.area_scope;
        if (!isAreaScopeSubset(areaScope, parentScope)) {
          return json({ ok: false, error: "ขอบเขตพื้นที่ต้องอยู่ภายในพื้นที่ที่คุณได้รับมอบหมายเท่านั้น" }, 403);
        }
        const canonicalAreaScope = sanitizeCanonicalAreaScope(areaScope, parentScope, false);
        const maxProv = subRole === "area_supervisor" ? 5 : 2;
        if (canonicalAreaScope.province_codes.length > maxProv) {
          return json({ ok: false, error: `ตำแหน่งนี้ดูแลได้สูงสุด ${maxProv} จังหวัด` }, 400);
        }

        const permCheck = sanitizeStaffPermissions(subRole, body?.permissions ?? targetAp.permissions, manager);
        if (!permCheck.ok) {
          return json({ ok: false, error: permCheck.error }, permCheck.status);
        }
        const cleanPerms = permCheck.permissions;
        const isActive = typeof body?.is_active === "boolean" ? body.is_active : targetUser.status === "active";

        const { error: uErr } = await admin
          .from("users")
          .update({
            full_name: fullName,
            phone,
            email,
            status: isActive ? "active" : "suspended",
            updated_at: new Date().toISOString(),
          })
          .eq("id", targetUserId);
        if (uErr) return json({ ok: false, error: uErr.message }, 400);

        if (password.length >= 6) {
          await admin.rpc("fn_service_set_user_password", {
            p_user_id: targetUserId,
            p_password: password,
          });
        }

        const { error: apUpdErr } = await admin
          .from("admin_profiles")
          .update({
            sub_role: subRole,
            permissions: cleanPerms,
            area_scope: canonicalAreaScope,
            is_active: isActive,
            updated_at: new Date().toISOString(),
          })
          .eq("user_id", targetUserId);
        if (apUpdErr) return json({ ok: false, error: apUpdErr.message }, 400);

        if (targetUser.auth_uid) {
          const authPatch: Record<string, unknown> = {
            email_confirm: true,
            ban_duration: isActive ? "none" : "876000h",
          };
          if (password.length >= 6) authPatch.password = password;
          const authUpdErr = await updateAdminAuthSafely(admin, targetUser.auth_uid, email, authPatch);
          if (authUpdErr) return json({ ok: false, error: authUpdErr.message }, 400);
        }

        const roleTh =
          subRole === "area_supervisor"
            ? "หัวหน้าแอดมินพื้นที่ (Support Super-Admin)"
            : subRole === "verifier"
            ? "แอดมินตรวจสอบ"
            : "แอดมินรับเรื่องร้องเรียน";
        await admin.from("admin_access_audit").insert({
          actor_id: manager.dbUser.id,
          actor_name: `${manager.dbUser.full_name} (${actorRoleLabel})`,
          target_user_id: targetUserId,
          target_name: fullName,
          action: "ADMIN_PERMISSIONS_UPDATED",
          old_summary: `${targetUser.email} • ${targetUser.phone}`,
          new_permissions: cleanPerms,
          new_summary: `${roleTh} (${isActive ? "เปิดใช้งาน" : "ระงับชั่วคราว"})`,
        });

        return json({ ok: true, user_id: targetUserId, permissions: cleanPerms });
      }

      if (action === "owner_toggle_staff_admin") {
        const targetUserId = Number(body?.target_user_id);
        if (!targetUserId || targetUserId === Number(manager.dbUser.id)) {
          return json({ ok: false, error: "ไม่สามารถระงับบัญชีตัวเองได้" }, 400);
        }
        const [{ data: targetUser }, { data: ap }] = await Promise.all([
          admin.from("users").select("id, auth_uid, full_name, status").eq("id", targetUserId).maybeSingle(),
          admin
            .from("admin_profiles")
            .select("is_active, admin_level, sub_role, created_by_id, area_scope")
            .eq("user_id", targetUserId)
            .maybeSingle(),
        ]);
        if (!targetUser || !ap || ap.admin_level === "owner" || ap.sub_role === "investor") {
          return json({ ok: false, error: "ไม่พบบัญชีพนักงานแอดมิน" }, 404);
        }
        if (!manager.isOwner) {
          if (
            (ap.sub_role !== "verifier" && ap.sub_role !== "support") ||
            Number(ap.created_by_id) !== Number(manager.dbUser.id) ||
            !isAreaScopeSubset(ap.area_scope, manager.adminProfile.area_scope)
          ) {
            return json({ ok: false, error: "คุณระงับหรือเปิดใช้งานได้เฉพาะแอดมินพื้นที่ในความดูแลของคุณเท่านั้น" }, 403);
          }
        }

        const nextActive = !ap.is_active;
        await admin.from("admin_profiles").update({ is_active: nextActive, updated_at: new Date().toISOString() }).eq("user_id", targetUserId);
        await admin.from("users").update({ status: nextActive ? "active" : "suspended", updated_at: new Date().toISOString() }).eq("id", targetUserId);
        if (targetUser.auth_uid) {
          await admin.auth.admin.updateUserById(targetUser.auth_uid, { ban_duration: nextActive ? "none" : "876000h" });
        }
        await admin.from("admin_access_audit").insert({
          actor_id: manager.dbUser.id,
          actor_name: `${manager.dbUser.full_name} (${actorRoleLabel})`,
          target_user_id: targetUserId,
          target_name: targetUser.full_name,
          action: nextActive ? "ADMIN_PERMISSIONS_UPDATED" : "ADMIN_REVOKED",
          old_summary: ap.is_active ? "เปิดใช้งาน" : "ระงับชั่วคราว",
          new_summary: nextActive ? "เปิดใช้งานอีกครั้ง" : "ระงับสิทธิ์ชั่วคราว",
        });

        return json({ ok: true, user_id: targetUserId, is_active: nextActive });
      }

      if (action === "owner_delete_staff_admin") {
        const targetUserId = Number(body?.target_user_id);
        if (!targetUserId || targetUserId === Number(manager.dbUser.id)) {
          return json({ ok: false, error: "ไม่สามารถลบบัญชีตัวเองได้" }, 400);
        }
        const [{ data: targetUser }, { data: ap }] = await Promise.all([
          admin.from("users").select("id, auth_uid, full_name").eq("id", targetUserId).maybeSingle(),
          admin
            .from("admin_profiles")
            .select("admin_level, sub_role, created_by_id, area_scope, permissions")
            .eq("user_id", targetUserId)
            .maybeSingle(),
        ]);
        if (!targetUser || !ap || ap.admin_level === "owner" || ap.sub_role === "investor") {
          return json({ ok: false, error: "ไม่พบบัญชีแอดมิน" }, 404);
        }
        if (!manager.isOwner) {
          if (
            (ap.sub_role !== "verifier" && ap.sub_role !== "support") ||
            Number(ap.created_by_id) !== Number(manager.dbUser.id) ||
            !isAreaScopeSubset(ap.area_scope, manager.adminProfile.area_scope)
          ) {
            return json({ ok: false, error: "คุณลบได้เฉพาะแอดมินพื้นที่ในความดูแลของคุณเท่านั้น" }, 403);
          }
        }

        if (manager.isOwner) {
          const { error: revErr } = await manager.userClient.rpc("fn_owner_revoke_admin", { p_user_id: targetUserId });
          if (revErr) return json({ ok: false, error: revErr.message }, 400);
        } else {
          await admin.from("admin_profiles").update({ is_active: false, updated_at: new Date().toISOString() }).eq("user_id", targetUserId);
          await admin.from("users").update({ role: "customer", updated_at: new Date().toISOString() }).eq("id", targetUserId);
        }

        await admin.from("users").update({ status: "suspended", updated_at: new Date().toISOString() }).eq("id", targetUserId);
        if (targetUser.auth_uid) {
          await admin.auth.admin.updateUserById(targetUser.auth_uid, { ban_duration: "876000h" });
        }
        await admin.from("admin_access_audit").insert({
          actor_id: manager.dbUser.id,
          actor_name: `${manager.dbUser.full_name} (${actorRoleLabel})`,
          target_user_id: targetUserId,
          target_name: targetUser.full_name,
          action: "ADMIN_DELETED",
          old_permissions: ap.permissions || null,
          new_summary: "ถอนสิทธิ์ผู้ดูแลระบบถาวร (ไม่สามารถเข้าสู่ระบบแอดมินได้อีก)",
        });

        return json({ ok: true, user_id: targetUserId });
      }
    }

    // All remaining actions strictly require active Super Admin (owner) JWT!
    const owner = await resolveOwnerCaller(req, url, anonKey, admin);
    if (!owner.ok) {
      return json({ ok: false, error: owner.error }, owner.status);
    }

    // =========================================================================
    // ACTION 2: Super Admin updates own profile, email & password in BOTH auth.users & public.users
    // =========================================================================
    if (action === "owner_update_super_admin_credentials") {
      const fullName = String(body?.full_name || owner.dbUser.full_name || "").trim();
      const phone = normalizePhone(body?.phone ?? owner.dbUser.phone ?? "");
      const email = String(body?.email || owner.dbUser.email || "").trim().toLowerCase();
      const newPassword = String(body?.new_password || "").trim();
      const currentPassword = String(body?.current_password || "").trim();

      if (fullName.length < 2) {
        return json({ ok: false, error: "กรุณากรอกชื่อ-นามสกุลอย่างน้อย 2 ตัวอักษร" }, 400);
      }
      if (phone.length < 9 || phone.length > 10) {
        return json({ ok: false, error: "กรุณากรอกเบอร์โทรศัพท์ 9-10 หลักให้ถูกต้อง" }, 400);
      }
      if (!email.includes("@")) {
        return json({ ok: false, error: "กรุณากรอกอีเมลให้ถูกต้อง" }, 400);
      }
      if (newPassword.length > 0 && newPassword.length < 6) {
        return json({ ok: false, error: "รหัสผ่านใหม่ต้องมีความยาวอย่างน้อย 6 ตัวอักษร" }, 400);
      }

      // Mandatory current password verification whenever changing email or password
      const isSensitiveChange =
        newPassword.length > 0 || email !== String(owner.dbUser.email || "").trim().toLowerCase();
      if (isSensitiveChange && currentPassword.length === 0) {
        return json({ ok: false, error: "กรุณาระบุรหัสผ่านปัจจุบันเพื่อยืนยันการเปลี่ยนแปลงอีเมลหรือรหัสผ่าน" }, 400);
      }
      if (currentPassword.length > 0) {
        const { data: checkRes, error: checkErr } = await admin.rpc("fn_auth_login_v3", {
          p_identifier: owner.dbUser.email || owner.dbUser.phone,
          p_password: currentPassword,
          p_role: "admin",
        });
        if (checkErr || !checkRes?.ok) {
          return json({ ok: false, error: "รหัสผ่านปัจจุบันไม่ถูกต้อง" }, 400);
        }
      }

      // 1) Update public.users (including bcrypt password_hash) + admin_access_audit FIRST via JWT-scoped Owner RPC
      const { data: rpcData, error: rpcErr } = await owner.userClient.rpc(
        "fn_owner_update_super_admin_credentials",
        {
          p_full_name: fullName,
          p_phone: phone,
          p_email: email,
          p_new_password: newPassword.length >= 6 ? newPassword : null,
        }
      );

      if (rpcErr) {
        return json({ ok: false, error: rpcErr.message }, 400);
      }

      // 2) Sync Supabase Auth (auth.users) SECOND after DB commit succeeds so JWT sign-in always matches
      const authPatch: Record<string, unknown> = {
        email_confirm: true,
        user_metadata: { full_name: fullName, role: "admin", phone },
      };
      if (newPassword.length >= 6) {
        authPatch.password = newPassword;
      }

      const authUpdErr = await updateAdminAuthSafely(admin, owner.dbUser.auth_uid, email, authPatch);
      if (authUpdErr) {
        return json(
          { ok: false, error: `อัปเดตฐานข้อมูลแล้วแต่ไม่สามารถซิงก์บัญชี Supabase Auth ได้: ${authUpdErr.message}` },
          400
        );
      }

      return json({
        ok: true,
        profile: rpcData,
        synced_supabase_auth: true,
        password_changed: newPassword.length >= 6,
      });
    }

    // ACTION 3–5 moved above to STAFF_MANAGER_ACTIONS (owner OR area_supervisor with subset guards)

    // =========================================================================
    // ACTION 6: Super Admin creates / updates / toggles / deletes Read-Only Investor
    // =========================================================================
    const sanitizeInvestorPermissions = (raw: any) => ({
      "investor.read": true,
      "usage.read": raw && typeof raw === "object" && "usage.read" in raw ? raw["usage.read"] !== false : true,
      "users.verify": raw && typeof raw === "object" ? raw["users.verify"] === true : false,
      "complaints.manage": raw && typeof raw === "object" ? raw["complaints.manage"] === true : false,
    });
    const sanitizeInvestorAreaScope = (raw: any, fallback: any = { mode: "all" }) => {
      if (!raw || typeof raw !== "object") return sanitizeCanonicalAreaScope(fallback, { mode: "all" }, true);
      const parsed = normalizeScopeCodes(raw);
      if (parsed.mode === "province" && parsed.provinceCodes.length > 0) {
        return sanitizeCanonicalAreaScope(raw, { mode: "all" }, true);
      }
      if (parsed.mode === "districts" && parsed.districtCodes.length > 0) {
        return sanitizeCanonicalAreaScope(raw, { mode: "all" }, true);
      }
      return sanitizeCanonicalAreaScope({ mode: "all" }, { mode: "all" }, true);
    };

    if (action === "owner_create_investor") {
      const fullName = String(body?.full_name || "").trim();
      const phone = normalizePhone(body?.phone || "");
      const email = String(body?.email || "").trim().toLowerCase();
      const password = String(body?.password || "").trim();
      const sharePercent = Number(body?.share_percent);
      const rawInvested = Number(body?.invested_capital_baht ?? 0);
      const investedCapital = Number.isFinite(rawInvested) ? Math.max(0, rawInvested) : 0;
      const note = body?.note ? String(body.note).trim().slice(0, 1000) : null;

      if (
        fullName.length < 2 ||
        phone.length < 9 ||
        phone.length > 10 ||
        !email.includes("@") ||
        password.length < 6
      ) {
        return json(
          { ok: false, error: "ข้อมูลชื่อ เบอร์โทร อีเมล หรือรหัสผ่าน (อย่างน้อย 6 ตัว) ไม่ครบถ้วน" },
          400
        );
      }
      if (!Number.isFinite(sharePercent) || sharePercent <= 0 || sharePercent > 100) {
        return json({ ok: false, error: "สัดส่วนหุ้นต้องมากกว่า 0% และไม่เกิน 100%" }, 400);
      }

      const [{ data: policyRow }, { data: activeRows }] = await Promise.all([
        admin.from("dividend_policy_settings").select("founder_share_percent").eq("id", 1).maybeSingle(),
        admin.from("investor_shareholders").select("user_id, share_percent").eq("is_active", true),
      ]);
      const founderShare = Number(policyRow?.founder_share_percent ?? 60);
      const investorsSum = (activeRows || []).reduce((acc, r) => acc + Number(r.share_percent || 0), 0);
      if (founderShare + investorsSum + sharePercent > 100.0001) {
        return json(
          {
            ok: false,
            error: `สัดส่วนหุ้นรวมเกิน 100% (ผู้ก่อตั้ง ${founderShare}% + ผู้ลงทุนอื่น ${investorsSum}% + ใหม่ ${sharePercent}%)`,
          },
          400
        );
      }

      const [dupByPhone, dupByEmail] = await Promise.all([
        admin.from("users").select("id, full_name").eq("phone", phone).eq("role", "admin").maybeSingle(),
        admin.from("users").select("id, full_name").eq("email", email).eq("role", "admin").maybeSingle(),
      ]);
      const dupUser = dupByPhone.data || dupByEmail.data;
      if (dupUser) {
        return json(
          { ok: false, error: `อีเมลหรือเบอร์โทรนี้มีบัญชีอยู่ในระบบ DUMRI BACK แล้ว (${dupUser.full_name})` },
          409
        );
      }

      let investorAuthEmail = email;
      let { data: authCreated, error: authCreateErr } = await admin.auth.admin.createUser({
        email: investorAuthEmail,
        password,
        email_confirm: true,
        user_metadata: { full_name: fullName, role: "admin", phone, sub_role: "investor" },
      });
      if (authCreateErr && /already|exists|registered/i.test(authCreateErr.message || "")) {
        investorAuthEmail = `investor.${phone}.${Date.now().toString().slice(-4)}@auth.dumri.app`;
        const retry = await admin.auth.admin.createUser({
          email: investorAuthEmail,
          password,
          email_confirm: true,
          user_metadata: { full_name: fullName, role: "admin", phone, sub_role: "investor" },
        });
        authCreated = retry.data;
        authCreateErr = retry.error;
      }
      if (authCreateErr || !authCreated?.user?.id) {
        return json({ ok: false, error: authCreateErr?.message || "ไม่สามารถสร้างบัญชี Auth ได้" }, 400);
      }

      const { data: insertedUser, error: insUserErr } = await admin
        .from("users")
        .insert({
          auth_uid: authCreated.user.id,
          phone,
          email,
          full_name: fullName,
          role: "admin",
          status: "active",
          password_hash: "",
        })
        .select("id, created_at, updated_at")
        .single();

      if (insUserErr || !insertedUser) {
        await admin.auth.admin.deleteUser(authCreated.user.id).catch(() => {});
        return json(
          { ok: false, error: insUserErr?.message || "ไม่สามารถสร้างบัญชีผู้ลงทุนในฐานข้อมูลได้" },
          500
        );
      }

      await admin.rpc("fn_service_set_user_password", {
        p_user_id: insertedUser.id,
        p_password: password,
      });

      const cleanPerms = sanitizeInvestorPermissions(body?.permissions);
      const canonicalInvestorScope = sanitizeInvestorAreaScope(body?.area_scope, { mode: "all" });
      const { error: apErr } = await admin.from("admin_profiles").upsert(
        {
          user_id: insertedUser.id,
          admin_level: "staff",
          sub_role: "investor",
          permissions: cleanPerms,
          area_scope: canonicalInvestorScope,
          is_active: true,
          created_by_id: owner.dbUser.id,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "user_id" }
      );
      if (apErr) {
        await admin.from("users").delete().eq("id", insertedUser.id);
        await admin.auth.admin.deleteUser(authCreated.user.id).catch(() => {});
        return json({ ok: false, error: apErr.message }, 500);
      }

      const { error: shareErr } = await admin.from("investor_shareholders").insert({
        user_id: insertedUser.id,
        display_name: fullName,
        share_percent: Math.round(sharePercent * 1000) / 1000,
        invested_capital_baht: Math.round(investedCapital * 100) / 100,
        is_active: true,
        note,
        created_by: owner.dbUser.auth_uid,
        updated_by: owner.dbUser.auth_uid,
      });
      if (shareErr) {
        await admin.from("admin_profiles").delete().eq("user_id", insertedUser.id);
        await admin.from("users").delete().eq("id", insertedUser.id);
        await admin.auth.admin.deleteUser(authCreated.user.id).catch(() => {});
        return json({ ok: false, error: shareErr.message }, 400);
      }

      await admin.from("admin_access_audit").insert({
        actor_id: owner.dbUser.id,
        actor_name: owner.dbUser.full_name,
        target_user_id: insertedUser.id,
        target_name: fullName,
        action: "ADMIN_GRANTED",
        new_permissions: cleanPerms,
        new_summary: `ผู้ลงทุน (${sharePercent}%) • ${email}`,
      });

      return json({
        ok: true,
        user_id: insertedUser.id,
        full_name: fullName,
        phone,
        email,
        share_percent: Math.round(sharePercent * 1000) / 1000,
        invested_capital_baht: Math.round(investedCapital * 100) / 100,
        is_active: true,
        created_at: insertedUser.created_at,
      });
    }

    if (action === "owner_update_investor") {
      const targetUserId = Number(body?.target_user_id);
      if (!targetUserId || targetUserId === Number(owner.dbUser.id)) {
        return json({ ok: false, error: "ไม่สามารถแก้ไขบัญชีเจ้าของระบบผ่านคำสั่งนี้ได้" }, 400);
      }

      const [{ data: targetUser }, { data: targetAp }, { data: targetShare }] = await Promise.all([
        admin.from("users").select("id, auth_uid, full_name, phone, email, status").eq("id", targetUserId).maybeSingle(),
        admin.from("admin_profiles").select("user_id, admin_level, sub_role, permissions, area_scope, is_active").eq("user_id", targetUserId).maybeSingle(),
        admin.from("investor_shareholders").select("*").eq("user_id", targetUserId).maybeSingle(),
      ]);

      if (!targetUser || !targetAp || targetAp.admin_level === "owner" || targetAp.sub_role !== "investor" || !targetShare) {
        return json({ ok: false, error: "ไม่พบบัญชีผู้ลงทุนที่ต้องการแก้ไข" }, 404);
      }

      const fullName = String(body?.full_name ?? targetUser.full_name).trim();
      const phone = normalizePhone(body?.phone ?? targetUser.phone);
      const email = String(body?.email ?? targetUser.email ?? "").trim().toLowerCase();
      const password = String(body?.password || "").trim();
      const sharePercent = Number(body?.share_percent ?? targetShare.share_percent);
      const rawInvested = Number(body?.invested_capital_baht ?? targetShare.invested_capital_baht ?? 0);
      const investedCapital = Number.isFinite(rawInvested) ? Math.max(0, rawInvested) : 0;
      const isActive = typeof body?.is_active === "boolean" ? body.is_active : Boolean(targetShare.is_active);
      const note = body?.note !== undefined ? (body.note ? String(body.note).trim().slice(0, 1000) : null) : targetShare.note;

      if (fullName.length < 2 || phone.length < 9 || phone.length > 10 || !email.includes("@")) {
        return json({ ok: false, error: "กรุณาระบุชื่อ เบอร์โทร 9-10 หลัก และอีเมลให้ถูกต้อง" }, 400);
      }
      if (!Number.isFinite(sharePercent) || sharePercent <= 0 || sharePercent > 100) {
        return json({ ok: false, error: "สัดส่วนหุ้นต้องมากกว่า 0% และไม่เกิน 100%" }, 400);
      }

      if (isActive) {
        const [{ data: policyRow }, { data: otherRows }] = await Promise.all([
          admin.from("dividend_policy_settings").select("founder_share_percent").eq("id", 1).maybeSingle(),
          admin.from("investor_shareholders").select("user_id, share_percent").eq("is_active", true).neq("user_id", targetUserId),
        ]);
        const founderShare = Number(policyRow?.founder_share_percent ?? 60);
        const otherSum = (otherRows || []).reduce((acc, r) => acc + Number(r.share_percent || 0), 0);
        if (founderShare + otherSum + sharePercent > 100.0001) {
          return json(
            {
              ok: false,
              error: `สัดส่วนหุ้นรวมเกิน 100% (ผู้ก่อตั้ง ${founderShare}% + ผู้ลงทุนอื่น ${otherSum}% + แก้ไขเป็น ${sharePercent}%)`,
            },
            400
          );
        }
      }

      const { error: uErr } = await admin
        .from("users")
        .update({
          full_name: fullName,
          phone,
          email,
          status: isActive ? "active" : "suspended",
          updated_at: new Date().toISOString(),
        })
        .eq("id", targetUserId);
      if (uErr) return json({ ok: false, error: uErr.message }, 400);

      if (password.length >= 6) {
        await admin.rpc("fn_service_set_user_password", {
          p_user_id: targetUserId,
          p_password: password,
        });
      }

      const nextPerms =
        body?.permissions && typeof body.permissions === "object"
          ? sanitizeInvestorPermissions({ ...(targetAp.permissions || {}), ...body.permissions })
          : sanitizeInvestorPermissions(targetAp.permissions);
      const nextAreaScope =
        body?.area_scope && typeof body.area_scope === "object"
          ? sanitizeInvestorAreaScope(body.area_scope, targetAp.area_scope || { mode: "all" })
          : (targetAp.area_scope || { mode: "all" });

      const { error: apErr } = await admin
        .from("admin_profiles")
        .update({
          sub_role: "investor",
          permissions: nextPerms,
          area_scope: nextAreaScope,
          is_active: isActive,
          updated_at: new Date().toISOString(),
        })
        .eq("user_id", targetUserId);
      if (apErr) return json({ ok: false, error: apErr.message }, 400);

      const { error: shareErr } = await admin
        .from("investor_shareholders")
        .update({
          display_name: fullName,
          share_percent: Math.round(sharePercent * 1000) / 1000,
          invested_capital_baht: Math.round(investedCapital * 100) / 100,
          is_active: isActive,
          note,
          updated_by: owner.dbUser.auth_uid,
        })
        .eq("user_id", targetUserId);
      if (shareErr) return json({ ok: false, error: shareErr.message }, 400);

      if (targetUser.auth_uid) {
        const authPatch: Record<string, unknown> = {
          email_confirm: true,
          ban_duration: isActive ? "none" : "876000h",
        };
        if (password.length >= 6) authPatch.password = password;
        const authUpdErr = await updateAdminAuthSafely(admin, targetUser.auth_uid, email, authPatch);
        if (authUpdErr) return json({ ok: false, error: authUpdErr.message }, 400);
      }

      await admin.from("admin_access_audit").insert({
        actor_id: owner.dbUser.id,
        actor_name: owner.dbUser.full_name,
        target_user_id: targetUserId,
        target_name: fullName,
        action: "ADMIN_PERMISSIONS_UPDATED",
        old_permissions: targetAp.permissions || { "investor.read": true },
        new_permissions: nextPerms,
        old_summary: `${targetShare.share_percent}% • ${targetUser.email}`,
        new_summary: `ผู้ลงทุน (${sharePercent}% • ${isActive ? "เปิดใช้งาน" : "ระงับชั่วคราว"})`,
      });

      return json({ ok: true, user_id: targetUserId });
    }

    if (action === "owner_toggle_investor") {
      const targetUserId = Number(body?.target_user_id);
      if (!targetUserId || targetUserId === Number(owner.dbUser.id)) {
        return json({ ok: false, error: "ไม่สามารถระงับบัญชี Super Admin ได้" }, 400);
      }
      const [{ data: targetUser }, { data: ap }, { data: sh }] = await Promise.all([
        admin.from("users").select("id, auth_uid, full_name").eq("id", targetUserId).maybeSingle(),
        admin.from("admin_profiles").select("is_active, admin_level, sub_role").eq("user_id", targetUserId).maybeSingle(),
        admin.from("investor_shareholders").select("share_percent, is_active").eq("user_id", targetUserId).maybeSingle(),
      ]);
      if (!targetUser || !ap || !sh || ap.admin_level === "owner" || ap.sub_role !== "investor") {
        return json({ ok: false, error: "ไม่พบบัญชีผู้ลงทุน" }, 404);
      }

      const nextActive = !Boolean(sh.is_active);
      if (nextActive) {
        const [{ data: policyRow }, { data: otherRows }] = await Promise.all([
          admin.from("dividend_policy_settings").select("founder_share_percent").eq("id", 1).maybeSingle(),
          admin.from("investor_shareholders").select("user_id, share_percent").eq("is_active", true).neq("user_id", targetUserId),
        ]);
        const founderShare = Number(policyRow?.founder_share_percent ?? 60);
        const otherSum = (otherRows || []).reduce((acc, r) => acc + Number(r.share_percent || 0), 0);
        if (founderShare + otherSum + Number(sh.share_percent) > 100.0001) {
          return json(
            {
              ok: false,
              error: `ไม่สามารถเปิดใช้งานได้ เพราะสัดส่วนหุ้นรวมจะเกิน 100% (${founderShare}% + ${otherSum}% + ${sh.share_percent}%)`,
            },
            400
          );
        }
      }

      await admin.from("investor_shareholders").update({ is_active: nextActive, updated_by: owner.dbUser.auth_uid }).eq("user_id", targetUserId);
      await admin.from("admin_profiles").update({ is_active: nextActive, updated_at: new Date().toISOString() }).eq("user_id", targetUserId);
      await admin.from("users").update({ status: nextActive ? "active" : "suspended", updated_at: new Date().toISOString() }).eq("id", targetUserId);
      if (targetUser.auth_uid) {
        await admin.auth.admin.updateUserById(targetUser.auth_uid, { ban_duration: nextActive ? "none" : "876000h" });
      }
      await admin.from("admin_access_audit").insert({
        actor_id: owner.dbUser.id,
        actor_name: owner.dbUser.full_name,
        target_user_id: targetUserId,
        target_name: targetUser.full_name,
        action: nextActive ? "ADMIN_PERMISSIONS_UPDATED" : "ADMIN_REVOKED",
        new_summary: nextActive ? "เปิดใช้งานบัญชีผู้ลงทุนอีกครั้ง" : "ระงับสิทธิ์บัญชีผู้ลงทุนชั่วคราว",
      });

      return json({ ok: true, user_id: targetUserId, is_active: nextActive });
    }

    if (action === "owner_delete_investor") {
      const targetUserId = Number(body?.target_user_id);
      if (!targetUserId || targetUserId === Number(owner.dbUser.id)) {
        return json({ ok: false, error: "ไม่สามารถลบบัญชี Super Admin ได้" }, 400);
      }
      const [{ data: targetUser }, { data: ap }] = await Promise.all([
        admin.from("users").select("id, auth_uid, full_name").eq("id", targetUserId).maybeSingle(),
        admin.from("admin_profiles").select("admin_level, sub_role").eq("user_id", targetUserId).maybeSingle(),
      ]);
      if (!targetUser || !ap || ap.admin_level === "owner" || ap.sub_role !== "investor") {
        return json({ ok: false, error: "ไม่พบบัญชีผู้ลงทุนที่ต้องการลบ" }, 404);
      }

      const { error: revErr } = await owner.userClient.rpc("fn_owner_revoke_admin", { p_user_id: targetUserId });
      if (revErr) return json({ ok: false, error: revErr.message }, 400);

      const { error: delShareErr } = await admin.from("investor_shareholders").delete().eq("user_id", targetUserId);
      if (delShareErr) return json({ ok: false, error: delShareErr.message }, 500);

      await admin.from("users").update({ status: "suspended", updated_at: new Date().toISOString() }).eq("id", targetUserId);
      if (targetUser.auth_uid) {
        await admin.auth.admin.updateUserById(targetUser.auth_uid, { ban_duration: "876000h" });
      }
      await admin.from("admin_access_audit").insert({
        actor_id: owner.dbUser.id,
        actor_name: owner.dbUser.full_name,
        target_user_id: targetUserId,
        target_name: targetUser.full_name,
        action: "ADMIN_DELETED",
        new_summary: "ลบบัญชีผู้ลงทุนออกจากระบบ (คืนสัดส่วนหุ้นกลับสู่บริษัท)",
      });

      return json({ ok: true, user_id: targetUserId });
    }

    return json({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err: any) {
    return json({ ok: false, error: err?.message || "Internal server error" }, 500);
  }
});
