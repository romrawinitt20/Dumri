import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

/**
 * DUMRI Enterprise POS Gateway (GrabMerchant / LINE MAN POS Standard)
 *
 * Bi-Directional Integration:
 *  1) Merchant-authenticated actions (Authorization: Bearer <Supabase JWT>):
 *     - action: "rotate_credentials" -> generates API key (returns plaintext once, stores SHA-256 api_key_hash) + HMAC webhook_secret
 *     - action: "ping"               -> validates SSRF-safe HTTPS webhook URL, sends signed HMAC-SHA256 test ping, logs latency
 *     - action: "dispatch_order"     -> pushes canonical order JSON payload to merchant POS Webhook with X-Dumri-Signature
 *
 *  2) External POS Inbound Open API (Header: X-Dumri-Api-Key: dmr_live_...):
 *     - GET or POST action: "list_orders"              -> active merchant orders + items + options
 *     - POST action: "update_order_status"             -> accept / preparing / ready_for_pickup / merchant_rejected
 *     - POST action: "toggle_menu_availability"        -> 86 out-of-stock sync on menu_items.is_available
 *     - POST action: "toggle_store_status"             -> open/close shop on merchant_profiles.is_open
 */

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-dumri-api-key",
  "Access-Control-Allow-Methods": "POST, GET, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });

function bytesToHex(buf: ArrayBuffer | Uint8Array): string {
  const arr = buf instanceof Uint8Array ? buf : new Uint8Array(buf);
  return Array.from(arr)
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

async function sha256Hex(input: string): Promise<string> {
  const data = new TextEncoder().encode(input);
  const digest = await crypto.subtle.digest("SHA-256", data);
  return bytesToHex(digest);
}

async function signHmacSha256(secret: string, payload: string): Promise<string> {
  const enc = new TextEncoder();
  const key = await crypto.subtle.importKey(
    "raw",
    enc.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, enc.encode(payload));
  return `sha256=${bytesToHex(sig)}`;
}

function randomHex(byteLen = 24): string {
  const bytes = new Uint8Array(byteLen);
  crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

function isPrivateOrReservedIp(ipRaw: string): boolean {
  const ip = ipRaw.trim().toLowerCase().replace(/^\[|\]$/g, "");
  if (!ip) return true;
  if (ip === "::1" || ip === "::" || ip.includes("::ffff:")) return true;
  if (ip.startsWith("fc") || ip.startsWith("fd") || ip.startsWith("fe80") || ip.startsWith("ff")) return true;
  // Block non-dotted-quad numeric/octal IPv4 encodings
  if (/^\d+$/.test(ip) || /^0x/i.test(ip)) return true;
  const v4 = ip.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (v4) {
    const [a, b] = [Number(v4[1]), Number(v4[2])];
    if (a === 0 || a === 10 || a === 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 168) return true;
    if (a === 100 && b >= 64 && b <= 127) return true; // CGNAT
    if (a >= 224) return true;
  }
  return false;
}

/**
 * Strict SSRF Protection for Merchant-Supplied Webhook URLs:
 * Only allows public HTTPS endpoints; blocks localhost, loopback, IPv6/IPv4-mapped private ranges,
 * cloud metadata, RFC1918 LAN ranges, and DNS records resolving to private IPs.
 */
async function validateSafeWebhookUrl(rawUrl: string): Promise<{ ok: boolean; error?: string; normalized?: string }> {
  const trimmed = String(rawUrl || "").trim();
  if (!trimmed) return { ok: false, error: "กรุณาระบุ Webhook URL ของเครื่อง POS" };

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "รูปแบบ Webhook URL ไม่ถูกต้อง" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "POS Webhook ต้องใช้ HTTPS เท่านั้นเพื่อความปลอดภัย" };
  }
  if (parsed.username || parsed.password) {
    return { ok: false, error: "ห้ามฝังรหัสผ่านไว้ใน Webhook URL" };
  }

  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const blockedExact = new Set(["localhost", "127.0.0.1", "0.0.0.0", "::1", "metadata.google.internal"]);
  if (blockedExact.has(host) || host.endsWith(".local") || host.endsWith(".internal") || isPrivateOrReservedIp(host)) {
    return { ok: false, error: "ไม่อนุญาตให้ส่ง Webhook ไปยังเครือข่ายส่วนตัวหรือ localhost (SSRF Protection)" };
  }

  // DNS rebinding & private-record guard (fail closed if hostname does not resolve to public IPs)
  try {
    if (typeof Deno !== "undefined" && typeof Deno.resolveDns === "function") {
      const [v4List, v6List] = await Promise.all([
        Deno.resolveDns(host, "A").catch(() => [] as string[]),
        Deno.resolveDns(host, "AAAA").catch(() => [] as string[]),
      ]);
      const allIps = [...v4List, ...v6List];
      if (allIps.length === 0) {
        return { ok: false, error: "ไม่สามารถยืนยัน IP สาธารณะของโดเมนปลายทางได้ (DNS Fail-Closed)" };
      }
      for (const ip of allIps) {
        if (isPrivateOrReservedIp(ip)) {
          return { ok: false, error: "โดเมนปลายทางชี้ไปยัง IP เครือข่ายส่วนตัว (SSRF Protection)" };
        }
      }
    }
  } catch {
    return { ok: false, error: "ตรวจสอบความปลอดภัย DNS ของ Webhook URL ไม่สำเร็จ" };
  }

  return { ok: true, normalized: parsed.toString() };
}

function getSupabaseAdmin() {
  const url = Deno.env.get("SUPABASE_URL") || "";
  const serviceKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "";
  if (!url || !serviceKey) {
    throw new Error("Missing SUPABASE_URL or SUPABASE_SERVICE_ROLE_KEY");
  }
  return createClient(url, serviceKey, { auth: { persistSession: false } });
}

async function resolveAuthenticatedMerchant(
  admin: ReturnType<typeof getSupabaseAdmin>,
  req: Request,
  requestedMerchantId?: number
): Promise<{ ok: true; merchantId: number; isAdmin: boolean } | { ok: false; status: number; error: string }> {
  const authHeader = req.headers.get("Authorization") || "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return { ok: false, status: 401, error: "ต้องยืนยันตัวตนก่อนใช้งาน" };
  }

  const { data: authData, error: authErr } = await admin.auth.getUser(token);
  if (authErr || !authData?.user) {
    return { ok: false, status: 401, error: "เซสชันหมดอายุ กรุณาเข้าสู่ระบบใหม่" };
  }

  const { data: userRow, error: userErr } = await admin
    .from("users")
    .select("id, role, status")
    .eq("auth_uid", authData.user.id)
    .maybeSingle();

  if (userErr || !userRow) {
    return { ok: false, status: 403, error: "ไม่พบบัญชีผู้ใช้ในระบบ" };
  }
  if (userRow.status !== "active") {
    return { ok: false, status: 403, error: "บัญชีร้านค้ายังไม่ผ่านการอนุมัติหรือถูกระงับการใช้งาน" };
  }

  let isAdmin = false;
  if (userRow.role === "admin") {
    const { data: ap } = await admin
      .from("admin_profiles")
      .select("admin_level, is_active")
      .eq("user_id", userRow.id)
      .maybeSingle();
    isAdmin = Boolean(ap && ap.is_active === true && ap.admin_level === "owner");
  }
  if (!isAdmin && userRow.role !== "merchant") {
    return { ok: false, status: 403, error: "สงวนสิทธิ์เฉพาะบัญชีร้านค้าหรือผู้ดูแลระบบระดับเจ้าของเท่านั้น" };
  }
  const targetId = requestedMerchantId ? Number(requestedMerchantId) : Number(userRow.id);
  if (!isAdmin && targetId !== Number(userRow.id)) {
    return { ok: false, status: 403, error: "ไม่มีสิทธิ์จัดการเครื่อง POS ของร้านอื่น" };
  }
  if (!isAdmin) {
    const { data: mpRow } = await admin
      .from("merchant_profiles")
      .select("is_verified")
      .eq("user_id", targetId)
      .maybeSingle();
    if (!mpRow || mpRow.is_verified !== true) {
      return { ok: false, status: 403, error: "บัญชีร้านค้ายังไม่ผ่านการยืนยันตัวตน (KYC)" };
    }
  }

  return { ok: true, merchantId: targetId, isAdmin };
}

async function resolveInboundPosApiKey(
  admin: ReturnType<typeof getSupabaseAdmin>,
  apiKey: string
) {
  const keyHash = await sha256Hex(apiKey.trim());
  const { data, error } = await admin
    .from("merchant_pos_integrations")
    .select("*")
    .eq("api_key_hash", keyHash)
    .eq("is_enabled", true)
    .maybeSingle();

  if (error || !data) {
    return null;
  }

  const [{ data: userRow }, { data: mpRow }] = await Promise.all([
    admin.from("users").select("status").eq("id", data.merchant_id).maybeSingle(),
    admin.from("merchant_profiles").select("is_verified").eq("user_id", data.merchant_id).maybeSingle(),
  ]);
  if (!userRow || userRow.status !== "active" || !mpRow || mpRow.is_verified !== true) {
    return null;
  }

  return data;
}

async function sendSignedWebhook(params: {
  admin: ReturnType<typeof getSupabaseAdmin>;
  merchantId: number;
  orderId?: number | null;
  provider: string;
  webhookUrl: string;
  webhookSecret: string;
  eventType: string;
  payload: Record<string, unknown>;
}) {
  const check = await validateSafeWebhookUrl(params.webhookUrl);
  if (!check.ok || !check.normalized) {
    return { success: false, status: 400, latencyMs: 0, excerpt: check.error || "Invalid URL" };
  }

  const timestamp = new Date().toISOString();
  const bodyStr = JSON.stringify({
    event: params.eventType,
    timestamp,
    merchant_id: params.merchantId,
    data: params.payload,
  });
  if (!params.webhookSecret || params.webhookSecret.trim().length < 8) {
    return { success: false, status: 400, latencyMs: 0, excerpt: "Missing webhook signing secret" };
  }
  const signature = await signHmacSha256(params.webhookSecret.trim(), `${timestamp}.${bodyStr}`);

  const started = Date.now();
  let httpStatus = 0;
  let success = false;
  let excerpt = "";

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 6500);
    try {
      const resp = await fetch(check.normalized, {
        method: "POST",
        redirect: "error",
        headers: {
          "Content-Type": "application/json; charset=utf-8",
          "User-Agent": "DUMRI-POS-Gateway/1.0",
          "X-Dumri-Event": params.eventType,
          "X-Dumri-Timestamp": timestamp,
          "X-Dumri-Merchant-Id": String(params.merchantId),
          "X-Dumri-Signature": signature,
        },
        body: bodyStr,
        signal: controller.signal,
      });
      httpStatus = resp.status;
      success = resp.ok;
      // Bounded read (max 4 KB) to prevent memory exhaustion from malicious webhook responses
      let text = "";
      if (resp.body) {
        const reader = resp.body.getReader();
        const chunks: Uint8Array[] = [];
        let totalBytes = 0;
        try {
          while (totalBytes < 4096) {
            const { done, value } = await reader.read();
            if (done || !value) break;
            const take = Math.min(value.byteLength, 4096 - totalBytes);
            chunks.push(value.subarray(0, take));
            totalBytes += take;
          }
        } finally {
          await reader.cancel().catch(() => {});
        }
        const merged = new Uint8Array(totalBytes);
        let pos = 0;
        for (const c of chunks) {
          merged.set(c, pos);
          pos += c.byteLength;
        }
        text = new TextDecoder().decode(merged);
      }
      excerpt = text.slice(0, 280);
    } finally {
      clearTimeout(timeout);
    }
  } catch (err: any) {
    excerpt = String(err?.name === "AbortError" ? "Timeout (>6.5s)" : err?.message || "Network error").slice(0, 280);
  }

  const latencyMs = Math.max(1, Date.now() - started);

  await params.admin.from("merchant_pos_webhook_logs").insert({
    merchant_id: params.merchantId,
    order_id: params.orderId ?? null,
    direction: "outbound",
    event_type: params.eventType,
    provider: params.provider || "custom_webhook",
    endpoint_url: check.normalized,
    http_status: httpStatus || null,
    latency_ms: latencyMs,
    success,
    response_excerpt: excerpt,
  });

  return { success, status: httpStatus, latencyMs, excerpt };
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS });
  }

  try {
    const admin = getSupabaseAdmin();
    const posApiKey = req.headers.get("X-Dumri-Api-Key") || req.headers.get("x-dumri-api-key") || "";

    // =========================================================================
    // ROUTE A: External POS Inbound Bi-Directional API (X-Dumri-Api-Key)
    // =========================================================================
    if (posApiKey) {
      const integration = await resolveInboundPosApiKey(admin, posApiKey);
      if (!integration) {
        return json({ ok: false, error: "Invalid or disabled X-Dumri-Api-Key" }, 401);
      }

      const merchantId = Number(integration.merchant_id);
      const body = req.method === "GET" ? { action: "list_orders" } : await req.json().catch(() => ({}));
      const action = String(body?.action || "list_orders");
      const started = Date.now();

      if (action === "list_orders") {
        const { data: orders, error } = await admin
          .from("orders")
          .select(`
            id, order_no, status, delivery_mode, payment_method, payment_status,
            subtotal, delivery_fee, platform_fee, total_amount,
            drop_address, contact_phone, created_at,
            order_items (
              id, item_name, quantity, line_total, note,
              order_item_options ( option_name, extra_price )
            )
          `)
          .eq("merchant_id", merchantId)
          .in("status", ["placed", "merchant_accepted", "preparing", "rider_assigned", "ready_for_pickup"])
          .order("created_at", { ascending: false })
          .limit(50);

        if (error) return json({ ok: false, error: error.message }, 500);

        await admin.from("merchant_pos_webhook_logs").insert({
          merchant_id: merchantId,
          direction: "inbound",
          event_type: "pos.list_orders",
          provider: integration.provider,
          http_status: 200,
          latency_ms: Math.max(1, Date.now() - started),
          success: true,
          response_excerpt: `Returned ${(orders || []).length} active orders`,
        });

        return json({ ok: true, merchant_id: merchantId, orders: orders || [] });
      }

      if (action === "update_order_status") {
        if (!integration.allow_two_way_status) {
          return json({ ok: false, error: "Two-way status update is disabled for this shop" }, 403);
        }
        const orderId = Number(body?.order_id);
        const newStatus = String(body?.status || "");
        const reason = body?.reason ? String(body.reason).slice(0, 240) : null;
        const allowed = new Set(["merchant_accepted", "preparing", "ready_for_pickup", "merchant_rejected"]);
        if (!orderId || !allowed.has(newStatus)) {
          return json({ ok: false, error: "Invalid order_id or status" }, 400);
        }

        const { data: orderRow } = await admin
          .from("orders")
          .select("id, merchant_id, status, payment_method, payment_status, customer_id")
          .eq("id", orderId)
          .eq("merchant_id", merchantId)
          .maybeSingle();

        if (!orderRow) {
          return json({ ok: false, error: "Order not found for this merchant" }, 404);
        }

        // Strict payment verification gate before accepting/preparing non-cash orders
        if (
          ["merchant_accepted", "preparing", "ready_for_pickup"].includes(newStatus) &&
          String(orderRow.payment_method || "cash") !== "cash" &&
          String(orderRow.payment_status || "unpaid") !== "paid"
        ) {
          return json(
            { ok: false, error: "ออเดอร์นี้ยังไม่ได้รับการยืนยันการชำระเงิน ไม่สามารถกดรับออเดอร์ได้" },
            409
          );
        }

        // Strict Order State Machine: never allow reverting delivered/cancelled/rejected or rejecting after accept!
        // Includes rider_assigned -> ready_for_pickup so POS kitchen display can mark food ready after rider pre-accepts.
        const ALLOWED_TRANSITIONS: Record<string, string[]> = {
          placed: ["merchant_accepted", "preparing", "merchant_rejected"],
          merchant_accepted: ["preparing", "ready_for_pickup"],
          preparing: ["ready_for_pickup"],
          rider_assigned: ["ready_for_pickup"],
        };
        const validNext = ALLOWED_TRANSITIONS[String(orderRow.status)] || [];
        if (!validNext.includes(newStatus)) {
          return json(
            {
              ok: false,
              error: `ไม่อนุญาตให้เปลี่ยนสถานะจาก ${orderRow.status} เป็น ${newStatus}`,
            },
            409
          );
        }

        // When rider already pre-accepted (`rider_assigned`) and POS marks `ready_for_pickup`,
        // keep status `rider_assigned` while stamping `ready_at` (matching fn_merchant_set_status)!
        const effectiveDbStatus =
          String(orderRow.status) === "rider_assigned" && newStatus === "ready_for_pickup"
            ? "rider_assigned"
            : newStatus;
        const updatePayload: Record<string, unknown> = { status: effectiveDbStatus };
        if (newStatus === "preparing" || newStatus === "merchant_accepted") {
          updatePayload.accepted_at = new Date().toISOString();
        } else if (newStatus === "ready_for_pickup") {
          updatePayload.ready_at = new Date().toISOString();
        }
        if (reason && newStatus === "merchant_rejected") {
          updatePayload.cancel_reason = reason;
          updatePayload.cancelled_at = new Date().toISOString();
        }
        const { data: updatedOrd, error: updErr } = await admin
          .from("orders")
          .update(updatePayload)
          .eq("id", orderId)
          .eq("merchant_id", merchantId)
          .eq("status", orderRow.status)
          .select("id")
          .maybeSingle();

        if (updErr) return json({ ok: false, error: updErr.message }, 500);
        if (!updatedOrd) {
          return json({ ok: false, error: "สถานะออเดอร์ถูกเปลี่ยนแปลงโดยรายการอื่นแล้ว" }, 409);
        }

        if (newStatus === "merchant_rejected") {
          await admin
            .from("payments")
            .update({ status: "rejected" })
            .eq("order_id", orderId)
            .eq("status", "pending");

          const { data: orderItems } = await admin
            .from("order_items")
            .select("item_id, quantity")
            .eq("order_id", orderId);

          const restoreMap = new Map<number, number>();
          for (const it of orderItems || []) {
            const itemId = Number((it as any)?.item_id || 0);
            const qty = Number((it as any)?.quantity || 0);
            if (itemId > 0 && qty > 0) {
              restoreMap.set(itemId, (restoreMap.get(itemId) || 0) + qty);
            }
          }
          if (restoreMap.size > 0) {
            const pItems = Array.from(restoreMap.entries()).map(([menu_item_id, qty]) => ({
              menu_item_id,
              qty,
            }));
            try {
              await admin.rpc("fn_restore_menu_item_stock", { p_items: pItems });
            } catch (restoreErr: any) {
              console.error("fn_restore_menu_item_stock error:", restoreErr?.message || restoreErr);
            }
          }
        }

        await admin.from("merchant_pos_webhook_logs").insert({
          merchant_id: merchantId,
          order_id: orderId,
          direction: "inbound",
          event_type: `pos.order.${newStatus}`,
          provider: integration.provider,
          http_status: 200,
          latency_ms: Math.max(1, Date.now() - started),
          success: true,
          response_excerpt: `Order #${orderId} -> ${newStatus}`,
        });

        return json({ ok: true, order_id: orderId, status: newStatus });
      }

      if (action === "toggle_menu_availability") {
        if (!integration.allow_menu_86_sync) {
          return json({ ok: false, error: "Menu 86 availability sync is disabled for this shop" }, 403);
        }
        const menuItemId = Number(body?.menu_item_id);
        const isAvailable = Boolean(body?.is_available);
        if (!menuItemId) {
          return json({ ok: false, error: "menu_item_id is required" }, 400);
        }

        const { data: updated, error: menuErr } = await admin
          .from("menu_items")
          .update({ is_available: isAvailable })
          .eq("id", menuItemId)
          .eq("merchant_id", merchantId)
          .select("id, name, is_available")
          .maybeSingle();

        if (menuErr || !updated) {
          return json({ ok: false, error: menuErr?.message || "Menu item not found" }, 404);
        }

        await admin.from("merchant_pos_webhook_logs").insert({
          merchant_id: merchantId,
          direction: "inbound",
          event_type: "pos.menu.availability",
          provider: integration.provider,
          http_status: 200,
          latency_ms: Math.max(1, Date.now() - started),
          success: true,
          response_excerpt: `Menu #${menuItemId} available=${isAvailable}`,
        });

        return json({ ok: true, menu_item: updated });
      }

      if (action === "toggle_store_status") {
        const isOpen = Boolean(body?.is_open);
        const { error: storeErr } = await admin
          .from("merchant_profiles")
          .update({
            is_open: isOpen,
            manual_override_state: isOpen ? "open" : "closed",
          })
          .eq("user_id", merchantId);

        if (storeErr) return json({ ok: false, error: storeErr.message }, 500);

        await admin.from("merchant_pos_webhook_logs").insert({
          merchant_id: merchantId,
          direction: "inbound",
          event_type: "pos.store.status",
          provider: integration.provider,
          http_status: 200,
          latency_ms: Math.max(1, Date.now() - started),
          success: true,
          response_excerpt: `Store is_open=${isOpen}`,
        });

        return json({ ok: true, merchant_id: merchantId, is_open: isOpen });
      }

      return json({ ok: false, error: `Unsupported POS action: ${action}` }, 400);
    }

    // =========================================================================
    // ROUTE B: Merchant-Authenticated Actions (Supabase JWT)
    // =========================================================================
    if (req.method !== "POST") {
      return json({ ok: true, service: "dumri-pos-gateway", version: "1.0.0" });
    }

    const body = await req.json().catch(() => ({}));
    const action = String(body?.action || "");
    const authRes = await resolveAuthenticatedMerchant(admin, req, body?.merchant_id);
    if (!authRes.ok) {
      return json({ ok: false, error: authRes.error }, authRes.status);
    }
    const merchantId = authRes.merchantId;

    if (action === "rotate_credentials") {
      const rawApiKey = `dmr_live_${randomHex(20)}`;
      const apiKeyPrefix = rawApiKey.slice(0, 16);
      const apiKeyHash = await sha256Hex(rawApiKey);
      const webhookSecret = `whsec_${randomHex(20)}`;

      const { error: upsertErr } = await admin.from("merchant_pos_integrations").upsert(
        {
          merchant_id: merchantId,
          api_key_prefix: apiKeyPrefix,
          api_key_hash: apiKeyHash,
          webhook_secret: webhookSecret,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "merchant_id" }
      );

      if (upsertErr) return json({ ok: false, error: upsertErr.message }, 500);

      return json({
        ok: true,
        api_key: rawApiKey,
        api_key_prefix: apiKeyPrefix,
        webhook_secret: webhookSecret,
        note: "บันทึก API Key นี้ไว้ทันที ระบบจะไม่แสดงคีย์เต็มอีกครั้งเพื่อความปลอดภัย",
      });
    }

    if (action === "ping") {
      const { data: integration } = await admin
        .from("merchant_pos_integrations")
        .select("*")
        .eq("merchant_id", merchantId)
        .maybeSingle();

      const targetUrl = String(body?.webhook_url || integration?.webhook_url || "").trim();
      const urlCheck = await validateSafeWebhookUrl(targetUrl);
      if (!urlCheck.ok || !urlCheck.normalized) {
        return json({ ok: false, error: urlCheck.error || "Invalid webhook URL" }, 400);
      }
      const secret = String(integration?.webhook_secret || `whsec_${randomHex(16)}`);
      const provider = String(body?.provider || integration?.provider || "custom_webhook");

      const result = await sendSignedWebhook({
        admin,
        merchantId,
        provider,
        webhookUrl: urlCheck.normalized,
        webhookSecret: secret,
        eventType: "pos.ping",
        payload: {
          message: "DUMRI POS Connectivity Test",
          provider,
          auto_print_ready: true,
        },
      });

      await admin.from("merchant_pos_integrations").upsert(
        {
          merchant_id: merchantId,
          provider,
          webhook_url: urlCheck.normalized,
          last_ping_status: result.success ? `OK (${result.status})` : `FAIL (${result.status || "ERR"}): ${result.excerpt}`,
          last_ping_at: new Date().toISOString(),
          last_ping_latency_ms: result.latencyMs,
          updated_at: new Date().toISOString(),
        },
        { onConflict: "merchant_id" }
      );

      return json({ ok: result.success, ...result });
    }

    if (action === "dispatch_order") {
      const { data: integration } = await admin
        .from("merchant_pos_integrations")
        .select("*")
        .eq("merchant_id", merchantId)
        .maybeSingle();

      if (!integration || !integration.is_enabled || !integration.webhook_url) {
        return json({ ok: true, skipped: true, reason: "POS webhook not enabled for this merchant" });
      }

      const orderId = body?.order_id ? Number(body.order_id) : null;
      const eventType = String(body?.event_type || "order.created");
      if (!orderId || !Number.isFinite(orderId)) {
        return json({ ok: false, error: "order_id is required for dispatch_order" }, 400);
      }

      // Always verify order ownership in DB and construct authoritative payload server-side (including items & options)
      const { data: ownedOrder } = await admin
        .from("orders")
        .select(`
          id, order_no, merchant_id, status, delivery_mode, payment_method, payment_status,
          subtotal, merchant_discount_amount, vat_amount, delivery_fee, platform_fee, total_amount,
          drop_address, contact_phone, note, placed_at,
          order_items (
            id, item_name, quantity, line_total, note,
            order_item_options ( option_name, extra_price )
          )
        `)
        .eq("id", orderId)
        .eq("merchant_id", merchantId)
        .maybeSingle();

      if (!ownedOrder) {
        return json({ ok: false, error: "Order not found or does not belong to this merchant" }, 404);
      }

      const result = await sendSignedWebhook({
        admin,
        merchantId,
        orderId,
        provider: integration.provider || "custom_webhook",
        webhookUrl: integration.webhook_url,
        webhookSecret: integration.webhook_secret || "",
        eventType,
        payload: ownedOrder as Record<string, unknown>,
      });

      return json({ ok: result.success, ...result });
    }

    return json({ ok: false, error: `Unknown action: ${action}` }, 400);
  } catch (err: any) {
    return json({ ok: false, error: err?.message || "Internal server error" }, 500);
  }
});
