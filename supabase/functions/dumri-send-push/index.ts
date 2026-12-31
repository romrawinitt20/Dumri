import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers":
    "authorization, x-client-info, apikey, content-type, x-dumri-cron-key",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const VALID_VARIANTS = new Set(["customer", "merchant", "rider", "admin"]);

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

async function verifyVaultCron(
  db: ReturnType<typeof createClient>,
  token: string
): Promise<boolean> {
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

async function verifySuperAdmin(
  req: Request,
  db: ReturnType<typeof createClient>
): Promise<boolean> {
  const authHeader =
    req.headers.get("authorization") || req.headers.get("Authorization") || "";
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
    return (
      String(ap.admin_level || "") === "owner" ||
      String(ap.sub_role || "") === "super_admin"
    );
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return json({ ok: false, error: "Method not allowed" }, 405);

  try {
  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim();
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  if (!supabaseUrl || !serviceKey) {
    return json({ ok: false, error: "Server configuration missing" }, 500);
  }

  const db = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  const cronKey = req.headers.get("x-dumri-cron-key") || "";
  const isCron = await verifyVaultCron(db, cronKey);
  const isAdmin = isCron ? false : await verifySuperAdmin(req, db);
  if (!isCron && !isAdmin) {
    return json({ ok: false, error: "Unauthorized" }, 401);
  }

  let payload: Record<string, unknown> = {};
  try {
    payload = await req.json();
  } catch {
    return json({ ok: false, error: "Invalid JSON body" }, 400);
  }

  const userId = Number(payload.user_id);
  const title = String(payload.title || "").trim().slice(0, 200);
  const body = String(payload.body || "").trim().slice(0, 500);
  const type = String(payload.type || "system").trim().toLowerCase();
  const orderId = payload.order_id != null ? Number(payload.order_id) : null;
  const notificationId =
    payload.notification_id != null ? Number(payload.notification_id) : null;
  const dataObj =
    payload.data && typeof payload.data === "object" && !Array.isArray(payload.data)
      ? (payload.data as Record<string, unknown>)
      : {};

  if (!Number.isInteger(userId) || userId <= 0 || !title) {
    return json({ ok: false, error: "user_id and title are required" }, 400);
  }

  const { data: allTokens, error: tokErr } = await db
    .from("user_push_tokens")
    .select("id, expo_push_token, app_variant, platform, supports_custom_sound")
    .eq("user_id", userId)
    .eq("is_active", true);

  if (tokErr) {
    console.error("dumri-send-push token query error:", tokErr.message);
    return json({ ok: false, error: "Failed to load push tokens" }, 500);
  }

  if (!allTokens || allTokens.length === 0) {
    return json({ ok: true, sent: 0, deactivated: 0 });
  }

  const rawTargetVariant = String(dataObj.target_app_variant || "").trim().toLowerCase();
  let targetTokens = allTokens;
  if (VALID_VARIANTS.has(rawTargetVariant)) {
    targetTokens = allTokens.filter(
      (r) => String(r.app_variant || "").toLowerCase() === rawTargetVariant
    );
    if (targetTokens.length === 0) {
      return json({ ok: true, sent: 0, deactivated: 0 });
    }
  }

  const eventName = String(dataObj.event || "").trim().toLowerCase();
  const NON_SIREN_EVENTS = new Set([
    "rider_assigned",
    "order_chat_message",
    "order_timeout_cancelled",
    "order_cancelled",
    "rider_cancelled_requeued",
    "order_delivered",
    "rider_topup_approved",
    "rider_topup_rejected",
    "rider_sla_reassigned",
    "rider_approaching",
    "admin_dispatch",
    "merchant_new_review",
    "rider_new_review",
  ]);
  const isSosAlert =
    type === "sos" ||
    eventName.startsWith("sos_") ||
    eventName.startsWith("admin_sos_") ||
    dataObj.channel_id === "dumri-sos-emergency-v1" ||
    dataObj.channel_id === "dumri-sos-emergency-v2";
  const isChatAlert =
    !isSosAlert && (
      eventName === "order_chat_message" ||
      String(dataObj.type || "").toLowerCase() === "order_chat" ||
      dataObj.channel_id === "dumri-chat-alert-v1" ||
      dataObj.channel_id === "dumri-chat-alert-v2"
    );
  const isOrderAlert =
    !isSosAlert &&
    !isChatAlert &&
    !NON_SIREN_EVENTS.has(eventName) && (
      type === "order" ||
      dataObj.channel_id === "dumri-orders-alert-v2" ||
      dataObj.channel_id === "dumri-orders-alert-v3" ||
      dataObj.channel_id === "dumri-orders-alert-v4" ||
      dataObj.channel_id === "dumri-orders-alert-v4-voice" ||
      eventName.startsWith("merchant_") ||
      eventName.startsWith("rider_")
    );
  const wantsThaiVoiceSound = isOrderAlert && eventName !== "rider_food_ready" && eventName !== "rider_cash_job_shortfall";

  const messageEntries = targetTokens.map((row) => {
    const tokenVariant = String(row.app_variant || "").trim().toLowerCase();
    const isPartnerVariant = tokenVariant === "merchant" || tokenVariant === "rider";
    const isSosVariant = tokenVariant === "customer" || tokenVariant === "admin";
    const useSosSirenV2 =
      isSosAlert &&
      isSosVariant &&
      (row.supports_custom_sound === true || dataObj.channel_id === "dumri-sos-emergency-v2");
    const useV3VoiceChannel =
      !isSosAlert &&
      !isChatAlert &&
      isPartnerVariant &&
      wantsThaiVoiceSound &&
      (row.supports_custom_sound === true ||
        dataObj.channel_id === "dumri-orders-alert-v3" ||
        dataObj.channel_id === "dumri-orders-alert-v4-voice");
    const tokenChannelId = isChatAlert
      ? "dumri-chat-alert-v2"
      : !isPartnerVariant
      ? isSosAlert
        ? useSosSirenV2
          ? "dumri-sos-emergency-v2"
          : "dumri-sos-emergency-v1"
        : "default"
      : isSosAlert
      ? "dumri-sos-emergency-v1"
      : useV3VoiceChannel
      ? "dumri-orders-alert-v4-voice"
      : isOrderAlert
      ? "dumri-orders-alert-v4"
      : "default";
    const tokenSound = isChatAlert
      ? "default"
      : useSosSirenV2
      ? "dumri_sos_siren.wav"
      : useV3VoiceChannel
      ? "dumri_order_alert.wav"
      : "default";

    return {
      tokenRowId: Number(row.id),
      payload: {
        to: String(row.expo_push_token),
        title,
        body,
        sound: tokenSound,
        priority: "high",
        ttl: isSosAlert || isOrderAlert ? 120 : 3600,
        interruptionLevel: isSosAlert || isOrderAlert || isChatAlert ? "time-sensitive" : "active",
        channelId: tokenChannelId,
        badge: 1,
        data: {
          ...dataObj,
          channel_id: tokenChannelId,
          order_id: Number.isFinite(orderId as number) ? orderId : undefined,
          notification_id: Number.isFinite(notificationId as number)
            ? notificationId
            : undefined,
          type,
        },
      },
    };
  });

  let sent = 0;
  const deadTokenIds: number[] = [];

  for (let i = 0; i < messageEntries.length; i += 100) {
    const entryChunk = messageEntries.slice(i, i + 100);
    const chunk = entryChunk.map((e) => e.payload);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 8000);
    let resp: Response;
    try {
      resp = await fetch("https://exp.host/--/api/v2/push/send", {
        method: "POST",
        headers: {
          Accept: "application/json",
          "Accept-encoding": "gzip, deflate",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(chunk),
        signal: controller.signal,
      });
    } catch (pushErr: any) {
      console.error("Expo push send failed:", pushErr?.message || pushErr);
      continue;
    } finally {
      clearTimeout(timer);
    }

    if (!resp.ok) {
      continue;
    }

    const resJson = (await resp.json().catch(() => null)) as {
      data?: Array<{ status?: string; details?: { error?: string } }>;
    } | null;
    const tickets = Array.isArray(resJson?.data) ? resJson.data : [];
    tickets.forEach((ticket, idx) => {
      if (ticket?.status === "ok") {
        sent += 1;
      } else if (
        ticket?.status === "error" &&
        ticket?.details?.error === "DeviceNotRegistered"
      ) {
        const badRowId = entryChunk[idx]?.tokenRowId;
        if (Number.isFinite(badRowId) && badRowId > 0) deadTokenIds.push(badRowId);
      }
    });
  }

  let deactivated = 0;
  if (deadTokenIds.length > 0) {
    const { data: updatedRows } = await db
      .from("user_push_tokens")
      .update({ is_active: false, updated_at: new Date().toISOString() })
      .in("id", deadTokenIds)
      .select("id");
    deactivated = Array.isArray(updatedRows) ? updatedRows.length : deadTokenIds.length;
  }

  return json({ ok: true, sent, deactivated });
  } catch (err: any) {
    console.error("dumri-send-push error:", err?.message || err);
    return json({ ok: false, error: "Internal server error" }, 500);
  }
});
