import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-dumri-cron-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const PROTECTED_BUCKETS = new Set(["payment-slips", "menu-items", "review-photos"]);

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

function extractObjectPath(bucket: string, raw: unknown): string | null {
  const val = String(raw ?? "").trim();
  if (!val || PROTECTED_BUCKETS.has(bucket)) return null;
  if (
    val.startsWith("data:") ||
    val.startsWith("blob:") ||
    val.startsWith("file:") ||
    val.startsWith("DMR-KYC-")
  ) {
    return null;
  }

  const pubMarker = `/storage/v1/object/public/${bucket}/`;
  const signMarker = `/storage/v1/object/sign/${bucket}/`;
  let rel = "";
  const pubIdx = val.indexOf(pubMarker);
  const signIdx = val.indexOf(signMarker);
  try {
    if (pubIdx >= 0) {
      rel = decodeURIComponent(val.slice(pubIdx + pubMarker.length).split("?")[0]);
    } else if (signIdx >= 0) {
      rel = decodeURIComponent(val.slice(signIdx + signMarker.length).split("?")[0]);
    } else if (/^https?:\/\//i.test(val)) {
      return null;
    } else {
      rel = val.split("?")[0];
    }
  } catch {
    return null;
  }
  rel = rel.replace(/^\/+/, "");
  if (!rel || rel.includes("..")) return null;
  return rel;
}

async function removeInChunks(
  db: ReturnType<typeof createClient>,
  bucket: string,
  paths: string[],
  dryRun: boolean
): Promise<{ removed: number; failed: number }> {
  if (PROTECTED_BUCKETS.has(bucket)) return { removed: 0, failed: 0 };
  const unique = Array.from(new Set(paths.map((p) => p.trim()).filter(Boolean)));
  if (unique.length === 0) return { removed: 0, failed: 0 };
  if (dryRun) return { removed: unique.length, failed: 0 };

  let removed = 0;
  let failed = 0;
  for (let i = 0; i < unique.length; i += 100) {
    const chunk = unique.slice(i, i + 100);
    const { data, error } = await db.storage.from(bucket).remove(chunk);
    if (!error) {
      removed += Array.isArray(data) ? data.length : chunk.length;
    } else {
      console.error(`removeInChunks(${bucket}) error:`, error.message);
      failed += chunk.length;
    }
  }
  return { removed, failed };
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
  const match = authHeader.match(/^Bearer\s+(.+)$/i);
  if (!match) return false;
  const token = match[1].trim();
  if (!token || token.startsWith("token-")) return false;
  try {
    const { data: authData, error: authErr } = await db.auth.getUser(token);
    if (authErr || !authData?.user?.id) return false;
    const { data: uRow } = await db
      .from("users")
      .select("id, role, status")
      .eq("auth_uid", authData.user.id)
      .maybeSingle();
    if (!uRow || uRow.role !== "admin" || uRow.status !== "active") return false;
    const { data: ap } = await db
      .from("admin_profiles")
      .select("is_active, admin_level, sub_role")
      .eq("user_id", uRow.id)
      .maybeSingle();
    if (!ap || ap.is_active !== true) return false;
    return String(ap.admin_level || "") === "owner" || String(ap.sub_role || "") === "super_admin";
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim();
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  if (!supabaseUrl || !serviceKey) {
    return json({ ok: false, error: "Server configuration missing" }, 500);
  }

  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  let body: Record<string, unknown> = {};
  if (req.method === "POST") {
    try {
      body = (await req.json()) || {};
    } catch {
      body = {};
    }
  }

  const providedCronKey = (req.headers.get("x-dumri-cron-key") || "").trim();
  const hasValidCron = await verifyVaultCron(db, providedCronKey);
  const isSuperAdmin = hasValidCron ? true : await verifySuperAdmin(req, db);
  if (!hasValidCron && !isSuperAdmin) {
    return json({ ok: false, error: "Unauthorized: valid Vault cron key or Super Admin required" }, 401);
  }

  const action = String(body.action || "run_daily_cleanup").trim();
  const dryRun = action === "dry_run" || body.dry_run === true;

  const nowMs = Date.now();
  const cutoff30dIso = new Date(nowMs - 30 * 24 * 60 * 60 * 1000).toISOString();
  const cutoff14dIso = new Date(nowMs - 14 * 24 * 60 * 60 * 1000).toISOString();

  const summary: Record<string, unknown> = {
    ok: true,
    dry_run: dryRun,
    trigger: String(body.trigger || "manual"),
    ran_at: new Date(nowMs).toISOString(),
    db_maintenance: null,
    storage_removed: {
      queue: 0,
      delivery_proofs_orders: 0,
      delivery_proofs_chat: 0,
      delivery_proofs_laundry: 0,
      delivery_proofs_orphan: 0,
      kyc_documents: 0,
      avatars_orphan: 0,
    },
    db_urls_cleared: {
      orders: 0,
      chat_messages: 0,
      laundry_orders: 0,
      merchant_kyc: 0,
      rider_kyc: 0,
      community_kyc: 0,
    },
    legal_hold_orders: 0,
    protected_buckets_untouched: Array.from(PROTECTED_BUCKETS),
  };

  try {
    // 1. SQL Daily DB/Log maintenance (preserves 90d Computer Crime Act logs & 5y financials)
    if (!dryRun) {
      const { data: maintData, error: maintErr } = await db.rpc("fn_run_daily_db_maintenance");
      summary.db_maintenance = maintErr ? { ok: false, error: maintErr.message } : maintData;
    }

    // 2. Drain storage_cleanup_queue (Rule 16A KYC deletes queued by SQL RPCs)
    const { data: qRows } = await db
      .from("storage_cleanup_queue")
      .select("id, bucket_id, object_path")
      .order("created_at", { ascending: true })
      .limit(500);

    if (Array.isArray(qRows) && qRows.length > 0) {
      const grouped = new Map<string, { paths: string[]; ids: number[] }>();
      const skipIds: number[] = [];
      for (const row of qRows) {
        const b = String(row.bucket_id || "");
        const p = String(row.object_path || "");
        const rowId = Number(row.id);
        if (!b || !p || PROTECTED_BUCKETS.has(b)) {
          skipIds.push(rowId);
          continue;
        }
        const entry = grouped.get(b) || { paths: [], ids: [] };
        entry.paths.push(p);
        entry.ids.push(rowId);
        grouped.set(b, entry);
      }
      let qRemoved = 0;
      const deletableIds: number[] = [...skipIds];
      for (const [b, entry] of grouped.entries()) {
        const res = await removeInChunks(db, b, entry.paths, dryRun);
        qRemoved += res.removed;
        if (res.failed === 0) {
          deletableIds.push(...entry.ids);
        }
      }
      if (!dryRun && deletableIds.length > 0) {
        await db.from("storage_cleanup_queue").delete().in("id", deletableIds);
      }
      (summary.storage_removed as Record<string, number>).queue = qRemoved;
    }

    // 3. Gather Legal Hold order IDs (any open or in_progress complaint)
    const { data: activeComplaints } = await db
      .from("complaints")
      .select("order_id")
      .in("status", ["open", "in_progress"])
      .not("order_id", "is", null);

    const legalHoldOrderIds = new Set<number>(
      (activeComplaints || []).map((c: any) => Number(c.order_id)).filter((id: number) => Number.isFinite(id) && id > 0)
    );
    summary.legal_hold_orders = legalHoldOrderIds.size;

    // 4. Orders delivery-proofs > 30 days (SQL date-filtered to avoid 400-row starvation; skip legalHoldOrderIds)
    const { data: oldOrders } = await db
      .from("orders")
      .select("id, delivered_at, cancelled_at, placed_at, pickup_photo_url, delivery_photo_url, return_shop_photo_url")
      .or("pickup_photo_url.not.is.null,delivery_photo_url.not.is.null,return_shop_photo_url.not.is.null")
      .lt("placed_at", cutoff30dIso)
      .order("placed_at", { ascending: true })
      .limit(400);

    const orderPaths: string[] = [];
    const orderIdsToClear: number[] = [];
    for (const o of oldOrders || []) {
      const oid = Number(o.id);
      if (legalHoldOrderIds.has(oid)) continue;
      const refDate = String(o.delivered_at || o.cancelled_at || o.placed_at || "");
      if (!refDate || refDate >= cutoff30dIso) continue;
      const cols = [o.pickup_photo_url, o.delivery_photo_url, o.return_shop_photo_url];
      for (const c of cols) {
        const rel = extractObjectPath("delivery-proofs", c);
        if (rel) orderPaths.push(rel);
      }
      orderIdsToClear.push(oid);
    }
    const orderDelRes = await removeInChunks(db, "delivery-proofs", orderPaths, dryRun);
    (summary.storage_removed as Record<string, number>).delivery_proofs_orders = orderDelRes.removed;
    if (!dryRun && orderIdsToClear.length > 0 && orderDelRes.failed === 0) {
      await db
        .from("orders")
        .update({ pickup_photo_url: null, delivery_photo_url: null, return_shop_photo_url: null })
        .in("id", orderIdsToClear);
      (summary.db_urls_cleared as Record<string, number>).orders = orderIdsToClear.length;
    }

    // 5. Chat images > 30 days (skip legalHoldOrderIds)
    const { data: oldChats } = await db
      .from("order_chat_messages")
      .select("id, order_id, image_url, created_at")
      .not("image_url", "is", null)
      .lt("created_at", cutoff30dIso)
      .order("created_at", { ascending: true })
      .limit(500);

    const chatPaths: string[] = [];
    const chatIdsToClear: number[] = [];
    for (const m of oldChats || []) {
      const oid = Number(m.order_id);
      if (legalHoldOrderIds.has(oid)) continue;
      const rel = extractObjectPath("delivery-proofs", m.image_url);
      if (rel) chatPaths.push(rel);
      chatIdsToClear.push(Number(m.id));
    }
    const chatDelRes = await removeInChunks(db, "delivery-proofs", chatPaths, dryRun);
    (summary.storage_removed as Record<string, number>).delivery_proofs_chat = chatDelRes.removed;
    if (!dryRun && chatIdsToClear.length > 0 && chatDelRes.failed === 0) {
      await db.from("order_chat_messages").update({ image_url: null }).in("id", chatIdsToClear);
      (summary.db_urls_cleared as Record<string, number>).chat_messages = chatIdsToClear.length;
    }

    // 6. Laundry operational photos > 30 days (NEVER touch payment_slip_url)
    const { data: oldLaundry } = await db
      .from("laundry_orders")
      .select(
        "id, status, completed_at, updated_at, created_at, basket_photo_url, leg1_pickup_photo_url, leg1_dropoff_photo_url, washer_load_photo_url, washer_ready_photo_url, leg2_delivery_photo_url"
      )
      .in("status", ["completed", "cancelled"])
      .lt("created_at", cutoff30dIso)
      .or(
        "basket_photo_url.not.is.null,leg1_pickup_photo_url.not.is.null,leg1_dropoff_photo_url.not.is.null,washer_load_photo_url.not.is.null,washer_ready_photo_url.not.is.null,leg2_delivery_photo_url.not.is.null"
      )
      .order("created_at", { ascending: true })
      .limit(300);

    const laundryPaths: string[] = [];
    const laundryIdsToClear: number[] = [];
    for (const lo of oldLaundry || []) {
      const refDate = String(lo.completed_at || lo.updated_at || lo.created_at || "");
      if (!refDate || refDate >= cutoff30dIso) continue;
      const cols = [
        lo.basket_photo_url,
        lo.leg1_pickup_photo_url,
        lo.leg1_dropoff_photo_url,
        lo.washer_load_photo_url,
        lo.washer_ready_photo_url,
        lo.leg2_delivery_photo_url,
      ];
      for (const c of cols) {
        const rel = extractObjectPath("delivery-proofs", c);
        if (rel) laundryPaths.push(rel);
      }
      laundryIdsToClear.push(Number(lo.id));
    }
    const laundryDelRes = await removeInChunks(db, "delivery-proofs", laundryPaths, dryRun);
    (summary.storage_removed as Record<string, number>).delivery_proofs_laundry = laundryDelRes.removed;
    if (!dryRun && laundryIdsToClear.length > 0 && laundryDelRes.failed === 0) {
      await db
        .from("laundry_orders")
        .update({
          basket_photo_url: null,
          leg1_pickup_photo_url: null,
          leg1_dropoff_photo_url: null,
          washer_load_photo_url: null,
          washer_ready_photo_url: null,
          leg2_delivery_photo_url: null,
        })
        .in("id", laundryIdsToClear);
      (summary.db_urls_cleared as Record<string, number>).laundry_orders = laundryIdsToClear.length;
    }

    // 7. Rule 16A leftover / stale (>14d pending) KYC purge across Merchant, Rider, and Community
    // Batched user lookup (no N+1) + delete storage objects FIRST before nulling DB columns
    const kycPaths: string[] = [];

    const [{ data: merchantKyc }, { data: riderKyc }, { data: commKyc }] = await Promise.all([
      db
        .from("merchant_profiles")
        .select("user_id, is_verified, approved_at, id_card_photo_url, passbook_photo_url")
        .or("id_card_photo_url.not.is.null,passbook_photo_url.not.is.null")
        .order("user_id", { ascending: true })
        .limit(300),
      db
        .from("rider_profiles")
        .select(
          "user_id, is_verified, approved_at, id_card_photo_url, driver_license_photo_url, passbook_photo_url, vehicle_photo_url, motorcycle_photo_url, motorcycle_license_photo_url, car_photo_url, car_license_photo_url"
        )
        .or(
          "id_card_photo_url.not.is.null,driver_license_photo_url.not.is.null,passbook_photo_url.not.is.null,vehicle_photo_url.not.is.null,motorcycle_photo_url.not.is.null,motorcycle_license_photo_url.not.is.null,car_photo_url.not.is.null,car_license_photo_url.not.is.null"
        )
        .order("user_id", { ascending: true })
        .limit(300),
      db
        .from("community_providers")
        .select("id, verification_status, created_at, id_card_photo_path, selfie_photo_path")
        .or("id_card_photo_path.not.is.null,selfie_photo_path.not.is.null")
        .order("created_at", { ascending: true })
        .limit(300),
    ]);

    const kycUserIds = Array.from(
      new Set([
        ...(merchantKyc || []).map((mp: any) => Number(mp.user_id)),
        ...(riderKyc || []).map((rp: any) => Number(rp.user_id)),
      ].filter((id) => Number.isFinite(id) && id > 0))
    );
    const userStatusMap = new Map<number, { status: string; created_at: string }>();
    if (kycUserIds.length > 0) {
      const { data: uRows } = await db
        .from("users")
        .select("id, status, created_at")
        .in("id", kycUserIds);
      for (const u of uRows || []) {
        userStatusMap.set(Number(u.id), {
          status: String(u.status || ""),
          created_at: String(u.created_at || ""),
        });
      }
    }

    const merchantIdsToClear: number[] = [];
    for (const mp of merchantKyc || []) {
      const uid = Number(mp.user_id);
      const uRow = userStatusMap.get(uid);
      const status = String(uRow?.status || "");
      const createdIso = String(uRow?.created_at || "");
      const stalePending = Boolean(createdIso && createdIso < cutoff14dIso);
      if (mp.is_verified || status === "active" || status === "suspended" || stalePending) {
        const p1 = extractObjectPath("kyc-documents", mp.id_card_photo_url);
        const p2 = extractObjectPath("kyc-documents", mp.passbook_photo_url);
        if (p1) kycPaths.push(p1);
        if (p2) kycPaths.push(p2);
        merchantIdsToClear.push(uid);
      }
    }

    const riderIdsToClear: number[] = [];
    for (const rp of riderKyc || []) {
      const uid = Number(rp.user_id);
      const uRow = userStatusMap.get(uid);
      const status = String(uRow?.status || "");
      const createdIso = String(uRow?.created_at || "");
      const stalePending = Boolean(createdIso && createdIso < cutoff14dIso);
      if (rp.is_verified || status === "active" || status === "suspended" || stalePending) {
        for (const c of [
          rp.id_card_photo_url,
          rp.driver_license_photo_url,
          rp.passbook_photo_url,
          rp.vehicle_photo_url,
          rp.motorcycle_photo_url,
          rp.motorcycle_license_photo_url,
          rp.car_photo_url,
          rp.car_license_photo_url,
        ]) {
          const p = extractObjectPath("kyc-documents", c);
          if (p) kycPaths.push(p);
        }
        riderIdsToClear.push(uid);
      }
    }

    const commIdsToClear: number[] = [];
    for (const cp of commKyc || []) {
      const st = String(cp.verification_status || "");
      const stalePending = st === "pending" && String(cp.created_at || "") < cutoff14dIso;
      if (st !== "pending" || stalePending) {
        const p1 = extractObjectPath("kyc-documents", cp.id_card_photo_path);
        const p2 = extractObjectPath("kyc-documents", cp.selfie_photo_path);
        if (p1) kycPaths.push(p1);
        if (p2) kycPaths.push(p2);
        commIdsToClear.push(Number(cp.id));
      }
    }

    // Delete KYC storage objects FIRST; only null DB columns when storage removal succeeded
    const kycDelRes = await removeInChunks(db, "kyc-documents", kycPaths, dryRun);
    (summary.storage_removed as Record<string, number>).kyc_documents = kycDelRes.removed;

    if (!dryRun && kycDelRes.failed === 0) {
      if (merchantIdsToClear.length > 0) {
        await db
          .from("merchant_profiles")
          .update({ id_card_photo_url: null, passbook_photo_url: null })
          .in("user_id", merchantIdsToClear);
        (summary.db_urls_cleared as Record<string, number>).merchant_kyc = merchantIdsToClear.length;
      }
      if (riderIdsToClear.length > 0) {
        await db
          .from("rider_profiles")
          .update({
            id_card_photo_url: null,
            driver_license_photo_url: null,
            passbook_photo_url: null,
            vehicle_photo_url: null,
            motorcycle_photo_url: null,
            motorcycle_license_photo_url: null,
            car_photo_url: null,
            car_license_photo_url: null,
          })
          .in("user_id", riderIdsToClear);
        (summary.db_urls_cleared as Record<string, number>).rider_kyc = riderIdsToClear.length;
      }
      if (commIdsToClear.length > 0) {
        await db
          .from("community_providers")
          .update({ id_card_photo_path: null, selfie_photo_path: null })
          .in("id", commIdsToClear);
        (summary.db_urls_cleared as Record<string, number>).community_kyc = commIdsToClear.length;
      }
    }

    // 8. Sweep expired orphan delivery-proofs (>30d, respecting legalHoldOrderIds) & orphan duplicate avatars
    const { data: expiredProofs } = await db.rpc("fn_list_orphan_or_expired_storage_objects", {
      p_bucket: "delivery-proofs",
      p_older_than_days: 30,
    });
    const orphanProofPaths: string[] = [];
    for (const item of expiredProofs || []) {
      const name = String(item.object_name || "");
      if (!name) continue;
      const m = name.match(/(?:^|\/)(?:chat_)?(\d+)_/);
      const maybeOrderId = m ? Number(m[1]) : 0;
      if (maybeOrderId > 0 && legalHoldOrderIds.has(maybeOrderId)) continue;
      orphanProofPaths.push(name);
    }
    const orphanProofRes = await removeInChunks(db, "delivery-proofs", orphanProofPaths, dryRun);
    (summary.storage_removed as Record<string, number>).delivery_proofs_orphan = orphanProofRes.removed;

    const { data: orphanAvatars } = await db.rpc("fn_list_orphan_avatars");
    const orphanAvatarPaths = (orphanAvatars || [])
      .map((a: any) => String(a.object_name || ""))
      .filter(Boolean);
    const orphanAvatarRes = await removeInChunks(db, "avatars", orphanAvatarPaths, dryRun);
    (summary.storage_removed as Record<string, number>).avatars_orphan = orphanAvatarRes.removed;

    return json(summary, 200);
  } catch (err: any) {
    return json(
      {
        ok: false,
        error: err?.message || String(err),
        partial_summary: summary,
      },
      500
    );
  }
});
