import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

/**
 * Legacy Client Compatibility Forwarding Stub (`dumri-autonomous-hq`)
 *
 * Dumri HQ (Autonomous AI Virtual Office) has been permanently retired and removed (`v7.53`).
 * This slim endpoint contains ZERO HQ logic and touches ZERO `hq_*` tables.
 * It exists solely so un-updated older mobile app builds that still call this URL for:
 *  - `delete_merchant_store` / `delete_user_account` / `submit_public_deletion_request` / rider wallet actions -> forwarded to `dumri-account-wallet`
 *  - `sync_oauth_user` -> forwarded to `dumri-admin-auth`
 *  - `update_settings` -> Super-Admin-verified `public.app_settings` upsert
 * continue working seamlessly without breaking PDPA store/account deletion.
 */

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

const ACCOUNT_WALLET_FORWARD_ACTIONS = new Set([
  "delete_merchant_store",
  "delete_user_account",
  "submit_public_deletion_request",
  "get_rider_credit_wallet",
  "submit_rider_credit_topup",
  "list_rider_credit_topups",
  "review_rider_credit_topup",
  "transfer_rider_earnings_to_credit",
]);

async function isVerifiedSuperAdmin(req: Request, supabaseUrl: string, serviceKey: string): Promise<boolean> {
  const authHeader = (req.headers.get("Authorization") || req.headers.get("authorization") || "").trim();
  if (!authHeader.toLowerCase().startsWith("bearer ")) return false;
  const jwt = authHeader.slice(7).trim();
  if (!jwt || jwt.startsWith("token-")) return false;
  try {
    const db = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data: authData, error: authErr } = await db.auth.getUser(jwt);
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
    return Boolean(ap && ap.is_active === true && ap.admin_level === "owner" && String(ap.sub_role || "") !== "investor");
  } catch {
    return false;
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });

  const supabaseUrl = (Deno.env.get("SUPABASE_URL") || "").trim();
  const serviceKey = (Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") || "").trim();
  if (!supabaseUrl || !serviceKey) return json({ ok: false, error: "Missing Supabase env" }, 500);

  let body: Record<string, unknown> = {};
  try {
    if (req.method === "POST") body = (await req.json()) || {};
  } catch {}
  const action = String(body.action || "");

  if (ACCOUNT_WALLET_FORWARD_ACTIONS.has(action)) {
    const fwdHeaders: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
    };
    const authHeader = req.headers.get("Authorization") || req.headers.get("authorization") || "";
    if (authHeader) fwdHeaders["Authorization"] = authHeader;
    const apiKeyHeader = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
    if (apiKeyHeader) fwdHeaders["apikey"] = apiKeyHeader;
    const cronKey = (req.headers.get("x-dumri-cron-key") || "").trim();
    if (cronKey) fwdHeaders["x-dumri-cron-key"] = cronKey;

    try {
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

  if (action === "sync_oauth_user") {
    const forwardHeaders: Record<string, string> = {
      "Content-Type": "application/json; charset=utf-8",
    };
    const authHeader = req.headers.get("Authorization") || req.headers.get("authorization") || "";
    if (authHeader) forwardHeaders["Authorization"] = authHeader;
    const apiKeyHeader = req.headers.get("apikey") || Deno.env.get("SUPABASE_ANON_KEY") || "";
    if (apiKeyHeader) forwardHeaders["apikey"] = apiKeyHeader;

    try {
      const upstream = await fetch(`${supabaseUrl}/functions/v1/dumri-admin-auth`, {
        method: "POST",
        headers: forwardHeaders,
        body: JSON.stringify(body),
      });
      const text = await upstream.text();
      return new Response(text, {
        status: upstream.status,
        headers: { ...CORS, "Content-Type": upstream.headers.get("Content-Type") || "application/json; charset=utf-8" },
      });
    } catch (err: any) {
      return json({ ok: false, error: err?.message || "Failed to delegate sync_oauth_user" }, 502);
    }
  }

  if (action === "update_settings") {
    if (!(await isVerifiedSuperAdmin(req, supabaseUrl, serviceKey))) {
      return json({ ok: false, error: "Forbidden: super_admin access required" }, 403);
    }
    const key = String(body.key || "").trim();
    if (!["platform_finance_settings_v1", "max_rider_jobs", "owner_personal_bank_v1"].includes(key)) {
      return json({ ok: false, error: "invalid key" }, 400);
    }
    const db = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const val = typeof body.value === "string" ? body.value : JSON.stringify(body.value ?? {});
    await db.from("app_settings").upsert({
      key,
      value: val,
      description: `Synced (${key})`,
      updated_at: new Date().toISOString(),
    });
    return json({ ok: true, key });
  }

  return json(
    {
      ok: false,
      retired: true,
      error: "ระบบ Dumri HQ ถูกยกเลิกและถอดออกจากระบบอย่างถาวรแล้ว",
    },
    410
  );
});
