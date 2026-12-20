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

    return { authUser, userRow, adminRow, isActiveAdmin, isSuperAdmin };
  } catch {
    return null;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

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

    // Guard 1: Active Orders Check (role-specific)
    const orderCol = role === "merchant" ? "merchant_id" : role === "rider" ? "rider_id" : "customer_id";
    const { count: activeOrdersCount } = await db
      .from("orders")
      .select("id", { count: "exact", head: true })
      .eq(orderCol, targetUser.id)
      .not("status", "in", '("delivered","cancelled","merchant_rejected")');

    if ((activeOrdersCount || 0) > 0) {
      return json(
        {
          ok: false,
          code: "ACTIVE_ORDERS_EXIST",
          activeOrdersCount,
          error: `ไม่สามารถลบบัญชีได้ เนื่องจากยังมีออเดอร์ที่กำลังดำเนินการอยู่ ${activeOrdersCount} รายการ กรุณารอให้จัดส่งหรือยกเลิกเสร็จสิ้นก่อนครับ`,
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
    }

    // Guard 3: Ban Evasion Protection (Rule #26)
    // NEVER touch public.banned_phones or public.banned_phone_audit_logs!

    // Guard 4: Historical Ledger Check -> Hard Delete vs PDPA PII Anonymization
    const [histOrdersRes, histWithdrawalsRes, histInvoicesRes, histWalletTxRes] = await Promise.all([
      db.from("orders").select("id", { count: "exact", head: true }).eq(orderCol, targetUser.id),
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

    try {
      await db.from("hq_autopilot_logs").insert({
        id: `pdpa-del-${role}-${targetUser.id}-${Date.now()}`,
        dept_key: "legal",
        dept_name: "Head of Legal (ฝ่ายกฎหมาย - ทนายกฤษดา)",
        role_title: "Head of Legal & Regulatory Compliance",
        action_title: `🗑️ ลบบัญชีตามสิทธิ PDPA (${role.toUpperCase()} #${targetUser.id})`,
        details: `ประเภทบัญชี: ${role} | โหมด: ${deletionMode} | คงประวัติแบนป้องกันทุจริตตามกฎข้อ 26${reason ? ` | เหตุผล: ${reason}` : ""}`,
        tier: 2,
        status: "executed",
        source_mode: "pdpa_account_deletion",
        created_at: new Date().toISOString(),
      });
    } catch {}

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
    const phone = String(body.phone || "").replace(/[^0-9+]/g, "").trim().slice(0, 20);
    const email = String(body.email || "").trim().toLowerCase().slice(0, 120);
    const role = ["customer", "rider", "merchant"].includes(String(body.role || ""))
      ? String(body.role)
      : "customer";
    const reason = String(body.reason || "").trim().slice(0, 500);

    if ((!phone || phone.length < 9) && (!email || !email.includes("@"))) {
      return json({ ok: false, error: "กรุณาระบุเบอร์โทรศัพท์ (อย่างน้อย 9 หลัก) หรืออีเมลที่ใช้สมัครบัญชี DUMRI" }, 400);
    }

    // Anti-spam cooldown: reject duplicate pending requests within 24 hours
    const cutoffIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
    let existingPending: any = null;
    if (phone && phone.length >= 9) {
      const { data: byP } = await db
        .from("account_deletion_requests")
        .select("request_code")
        .eq("phone", phone)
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
        phone: phone || null,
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

    try {
      await db.from("hq_autopilot_logs").insert({
        id: `pdpa-web-${Date.now()}`,
        dept_key: "legal",
        dept_name: "Head of Legal (ฝ่ายกฎหมาย - ทนายกฤษดา)",
        role_title: "Head of Legal & Regulatory Compliance",
        action_title: `🌐 คำขอลบบัญชีจากหน้าเว็บสาธารณะ (${requestCode})`,
        details: `ประเภทบัญชี: ${role} | ช่องทางติดต่อ: ${phone || email}${reason ? ` | เหตุผล: ${reason}` : ""}`,
        tier: 2,
        status: "executed",
        source_mode: "public_web_pdpa_deletion",
        created_at: new Date().toISOString(),
      });
    } catch {}

    return json({
      ok: true,
      requestCode: inserted.request_code,
      status: inserted.status,
      slaText:
        "ได้รับคำขอลบบัญชีเรียบร้อยแล้ว เจ้าหน้าที่คุ้มครองข้อมูล (DPO) ของ DUMRI จะตรวจสอบยืนยันตัวตนและลบข้อมูลส่วนบุคคลตาม PDPA ภายใน 7 วันทำการ (โดยคงเฉพาะข้อมูลทางบัญชีตามกฎหมายและประวัติป้องกันทุจริต)",
    });
  }

  // ============================================================================
  // 3. RIDER DUAL-WALLET (GRAB / LINE MAN CREDIT WALLET + SLIP TOPUP + 0฿ TRANSFER)
  // ============================================================================
  if (action === "get_rider_credit_wallet") {
    if (!hasValidCronKey && !caller) {
      return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    }
    const targetRiderId =
      hasValidCronKey || caller?.isSuperAdmin
        ? Number(body.riderId || caller?.userRow?.id || 0)
        : Number(caller?.userRow?.id || 0);

    if (!targetRiderId || targetRiderId <= 0) {
      return json({ ok: false, error: "riderId required" }, 400);
    }

    const [accRes, txRes, topupsRes, bankSettingRes] = await Promise.all([
      db.from("rider_wallet_accounts").select("rider_id, balance, updated_at").eq("rider_id", targetRiderId).maybeSingle(),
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
    ]);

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

    return json({
      ok: true,
      riderId: targetRiderId,
      creditBalance: Number(accRes.data?.balance || 0),
      updatedAt: accRes.data?.updated_at || new Date().toISOString(),
      transactions: txRes.data || [],
      topupRequests: topupsRes.data || [],
      platformPromptPay,
    });
  }

  if (action === "submit_rider_credit_topup") {
    if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    const riderId = caller.isSuperAdmin && body.riderId ? Number(body.riderId) : Number(caller.userRow?.id || 0);
    if (!riderId || (!caller.isSuperAdmin && (caller.userRow?.role !== "rider" || caller.userRow?.status !== "active"))) {
      return json({ ok: false, error: "Forbidden: active rider account required" }, 403);
    }

    const amount = Math.round(Number(body.amount || 0) * 100) / 100;
    const slipUrl = String(body.slipUrl || "").trim();
    const slipHash = String(body.slipHash || "").trim();
    const bankTransRef = String(body.bankTransRef || "").trim().slice(0, 120);

    if (!Number.isFinite(amount) || amount < 20 || amount > 50000) {
      return json({ ok: false, error: "ยอดเติมเครดิตต้องอยู่ระหว่าง ฿20 ถึง ฿50,000 บาทครับ" }, 400);
    }
    if (!slipUrl) {
      return json({ ok: false, error: "กรุณาแนบหลักฐานสลิปโอนเงินพร้อมเพย์ก่อนส่งคำขอครับ" }, 400);
    }
    if (!slipHash || slipHash.length < 12) {
      return json({ ok: false, error: "ไม่สามารถสร้างรหัสตรวจสอบสลิปได้ กรุณาอัปโหลดรูปสลิปใหม่อีกครั้งครับ" }, 400);
    }

    const { data: dupSlip } = await db
      .from("rider_credit_topup_requests")
      .select("id, request_code, status")
      .eq("slip_hash", slipHash)
      .maybeSingle();

    if (dupSlip) {
      return json(
        {
          ok: false,
          code: "DUPLICATE_SLIP",
          error: `สลิปนี้เคยถูกใช้ยื่นเติมเครดิตแล้ว (${dupSlip.request_code}) ระบบไม่อนุญาตให้ใช้สลิปซ้ำครับ`,
        },
        409
      );
    }

    const [{ data: dupPaymentSlip }, { data: dupStandaloneSlip }] = await Promise.all([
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

    const requestCode = `TOP-${Date.now().toString().slice(-8)}`;
    const riderName = String(body.riderName || caller.userRow?.full_name || `ไรเดอร์ #${riderId}`);
    const riderPhone = String(body.riderPhone || caller.userRow?.phone || "");

    const { data: created, error: insErr } = await db
      .from("rider_credit_topup_requests")
      .insert({
        request_code: requestCode,
        rider_id: riderId,
        rider_name: riderName,
        rider_phone: riderPhone,
        amount,
        slip_url: slipUrl,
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

    try {
      await db.from("hq_autopilot_logs").insert({
        id: `topup-req-${Date.now()}`,
        dept_key: "cfo",
        dept_name: "CFO (ฝ่ายการเงิน - พิมพ์ใจ)",
        role_title: "Chief Financial Officer & Comptroller",
        action_title: `💳 คำขอเติมเครดิตไรเดอร์ใหม่ ฿${fmtNum(amount)} (${requestCode})`,
        details: `ไรเดอร์: ${riderName} (${riderPhone}) | ยอด ฿${fmtNum(amount)} | รอแอดมินตรวจสลิปอนุมัติ`,
        tier: 2,
        status: "executed",
        source_mode: "rider_credit_topup",
        created_at: new Date().toISOString(),
      });
    } catch {}

    return json({ ok: true, request: created });
  }

  if (action === "list_rider_credit_topups") {
    if (!hasValidCronKey && !caller) {
      return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    }
    const statusFilter = body.status ? String(body.status) : null;
    let q = db
      .from("rider_credit_topup_requests")
      .select("*")
      .order("created_at", { ascending: false })
      .limit(50);

    if (!hasValidCronKey && !caller?.isSuperAdmin) {
      q = q.eq("rider_id", Number(caller?.userRow?.id || 0));
    }
    if (statusFilter && ["pending", "approved", "rejected"].includes(statusFilter)) {
      q = q.eq("status", statusFilter);
    }
    const { data, error } = await q;
    if (error) return json({ ok: false, error: error.message }, 500);
    return json({ ok: true, items: data || [] });
  }

  if (action === "review_rider_credit_topup") {
    if (!hasValidCronKey) {
      if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
      if (!caller.isSuperAdmin) return json({ ok: false, error: "Forbidden: owner super_admin access required" }, 403);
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
    const statusCode = rpcRes?.ok ? 200 : Number(rpcRes?.status_code || 400);
    return json(rpcRes || { ok: false, error: "Empty response" }, statusCode);
  }

  if (action === "transfer_rider_earnings_to_credit") {
    if (!caller) return json({ ok: false, error: "Unauthorized: authentication required" }, 401);
    const riderId = Number(caller.userRow?.id || 0);
    if (!riderId || (!caller.isSuperAdmin && (caller.userRow?.role !== "rider" || caller.userRow?.status !== "active"))) {
      return json({ ok: false, error: "Forbidden: active rider account required" }, 403);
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

  return json({ ok: false, error: `Unknown action: ${action}` }, 400);
});
