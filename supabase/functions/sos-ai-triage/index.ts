import "jsr:@supabase/functions-js/edge-runtime.d.ts";
import { createClient } from "npm:@supabase/supabase-js@2.57.4";

const CORS: Record<string, string> = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": "application/json; charset=utf-8" },
  });

type TriageSeverity = "critical" | "high" | "medium" | "low";

interface TriageResult {
  ai_triage_status: "gemini_ok" | "fallback_direct";
  ai_severity: TriageSeverity;
  ai_summary_th: string;
  voice_brief_th: string;
}

function buildDeterministicFallback(params: {
  description: string;
  vehicleCount: number | null;
  injuredCount: number | null;
  isBystander: boolean;
  addressText: string;
  hasPhoto: boolean;
}): TriageResult {
  const desc = (params.description || "").trim();
  const injured = Number(params.injuredCount || 0);
  const vehicles = Number(params.vehicleCount || 0);
  const criticalKeywords = /หมดสติ|ไม่หายใจ|เสียเลือดมาก|ไฟไหม้|ติดในรถ|กระเด็น|สาหัส|ชนประสานงา/;

  let severity: TriageSeverity = "high";
  if (injured >= 2 || criticalKeywords.test(desc)) {
    severity = "critical";
  } else if (injured === 0 && vehicles <= 1 && !desc.includes("ชน")) {
    severity = "high";
  }

  const parts: string[] = [];
  if (params.isBystander) parts.push("พลเมืองดีแจ้งเหตุแทนผู้ประสบเหตุ");
  if (vehicles > 0) parts.push(`รถเกี่ยวข้องประมาณ ${vehicles} คัน`);
  if (injured > 0) parts.push(`ผู้บาดเจ็บประมาณ ${injured} ราย`);
  if (desc) parts.push(desc.slice(0, 140));
  else if (params.hasPhoto) parts.push("แนบภาพถ่ายจากจุดเกิดเหตุ");

  const summary = parts.join(" • ") || "แจ้งเหตุฉุกเฉินขอความช่วยเหลือด่วน";
  const area = (params.addressText || "").trim() || "พิกัด GPS ปัจจุบัน";
  const sevVoice = severity === "critical" ? "ระดับวิกฤต ด่วนที่สุด" : "ระดับเร่งด่วน";
  const voiceBrief = `แจ้งเตือนเหตุฉุกเฉินดำริ ${sevVoice} บริเวณ ${area} ${
    injured > 0 ? `มีผู้บาดเจ็บประมาณ ${injured} ราย ` : ""
  }${desc ? desc.slice(0, 90) : "โปรดตรวจสอบภาพและพิกัดบนหน้าจอ"}`;

  return {
    ai_triage_status: "fallback_direct",
    ai_severity: severity,
    ai_summary_th: summary,
    voice_brief_th: voiceBrief,
  };
}

async function runGeminiPaidTriage(params: {
  apiKey: string;
  description: string;
  vehicleCount: number | null;
  injuredCount: number | null;
  isBystander: boolean;
  addressText: string;
  hasPhoto: boolean;
}): Promise<TriageResult | null> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 3500);
  try {
    const prompt = [
      "คุณคือระบบคัดกรองความเร่งด่วนเหตุฉุกเฉินทางถนน (Emergency Dispatch Triage) ในประเทศไทย",
      "ประเมินเหตุการณ์ต่อไปนี้และตอบเป็น JSON เท่านั้น ตามคีย์:",
      '{"ai_severity":"critical|high|medium|low","ai_summary_th":"สรุปสั้นกระชับไม่เกิน 120 ตัวอักษรภาษาไทย","voice_brief_th":"ข้อความเสียงภาษาไทยชัดเจนสำหรับอ่านออกเสียงให้อาสากู้ชีพฟังไม่เกิน 160 ตัวอักษร"}',
      `รายละเอียด: ${params.description || (params.hasPhoto ? "มีภาพถ่ายจากจุดเกิดเหตุ" : "-")}`,
      `จำนวนรถโดยประมาณ: ${params.vehicleCount ?? "ไม่ระบุ"}`,
      `จำนวนผู้บาดเจ็บโดยประมาณ: ${params.injuredCount ?? "ไม่ระบุ"}`,
      `แจ้งแทนผู้อื่น: ${params.isBystander ? "ใช่" : "ไม่ใช่"}`,
      `บริเวณ: ${params.addressText || "ไม่ระบุ"}`,
    ].join("\n");

    const resp = await fetch(
      "https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent",
      {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": params.apiKey,
        },
        signal: controller.signal,
        body: JSON.stringify({
          contents: [{ parts: [{ text: prompt }] }],
          generationConfig: {
            responseMimeType: "application/json",
            maxOutputTokens: 280,
            temperature: 0.2,
          },
        }),
      }
    );

    if (!resp.ok) return null;
    const raw = await resp.json();
    const text = raw?.candidates?.[0]?.content?.parts?.[0]?.text || "";
    const parsed = JSON.parse(text);
    const sevRaw = String(parsed?.ai_severity || "high").toLowerCase();
    const severity: TriageSeverity = ["critical", "high", "medium", "low"].includes(sevRaw)
      ? (sevRaw as TriageSeverity)
      : "high";
    const summary = String(parsed?.ai_summary_th || "").trim();
    const voice = String(parsed?.voice_brief_th || "").trim();
    if (!summary || !voice) return null;

    return {
      ai_triage_status: "gemini_ok",
      ai_severity: severity,
      ai_summary_th: summary.slice(0, 200),
      voice_brief_th: voice.slice(0, 240),
    };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === "OPTIONS") {
    return new Response("ok", { headers: CORS });
  }
  if (req.method !== "POST") {
    return json({ error: "Method not allowed" }, 405);
  }

  try {
  const supabaseUrl = Deno.env.get("SUPABASE_URL") ?? "";
  const serviceRoleKey = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
  if (!supabaseUrl || !serviceRoleKey) {
    return json({ error: "Server configuration missing" }, 500);
  }

  const authHeader = req.headers.get("Authorization") ?? "";
  const token = authHeader.replace(/^Bearer\s+/i, "").trim();
  if (!token) {
    return json({ error: "Unauthorized" }, 401);
  }

  const supabaseAdmin = createClient(supabaseUrl, serviceRoleKey);
  const { data: userData, error: authErr } = await supabaseAdmin.auth.getUser(token);
  if (authErr || !userData?.user?.id) {
    return json({ error: "Unauthorized session" }, 401);
  }

  let payload: any = {};
  try {
    payload = await req.json();
  } catch {
    return json({ error: "Invalid JSON payload" }, 400);
  }

  const incidentId = Number(payload?.incident_id || 0);
  if (!Number.isInteger(incidentId) || incidentId <= 0) {
    return json({ error: "Invalid incident_id" }, 400);
  }

  const { data: dbUser } = await supabaseAdmin
    .from("users")
    .select("id, role, status")
    .eq("auth_uid", userData.user.id)
    .maybeSingle();

  if (!dbUser?.id) {
    return json({ error: "User profile not found" }, 403);
  }
  if (dbUser.status !== "active") {
    return json({ error: "Account is not active" }, 403);
  }

  const { data: incident } = await supabaseAdmin
    .from("sos_incidents")
    .select("id, status, reporter_user_id, description, photo_path, vehicle_count_estimate, injured_count_estimate, is_bystander, address_text, ai_triage_status, ai_severity, ai_summary_th, voice_brief_th")
    .eq("id", incidentId)
    .maybeSingle();

  if (!incident) {
    return json({ error: "SOS incident not found" }, 404);
  }

  let isComplaintsAdmin = false;
  if (Number(incident.reporter_user_id) !== Number(dbUser.id) && dbUser.role === "admin") {
    const { data: adminProfile } = await supabaseAdmin
      .from("admin_profiles")
      .select("sub_role, admin_level, permissions, is_active")
      .eq("user_id", dbUser.id)
      .maybeSingle();
    const perms = (adminProfile?.permissions || {}) as Record<string, any>;
    isComplaintsAdmin = Boolean(
      adminProfile &&
        adminProfile.is_active === true &&
        (
          (String(adminProfile.sub_role || "") !== "investor" &&
            (adminProfile.admin_level === "owner" || perms["complaints.manage"] === true)) ||
          (String(adminProfile.sub_role || "") === "investor" &&
            perms["complaints.manage"] === true)
        )
    );
  }

  if (Number(incident.reporter_user_id) !== Number(dbUser.id) && !isComplaintsAdmin) {
    return json({ error: "Forbidden" }, 403);
  }

  // Idempotency & quota guard: return cached AI triage instead of re-calling Gemini
  const incStatus = String(incident.status || "").toLowerCase();
  if (
    ["resolved", "cancelled", "closed"].includes(incStatus) ||
    (!isComplaintsAdmin && incident.ai_triage_status === "gemini_ok" && incident.ai_summary_th && incident.voice_brief_th)
  ) {
    return json(
      {
        ai_triage_status: incident.ai_triage_status || "fallback_direct",
        ai_severity: incident.ai_severity || "high",
        ai_summary_th: incident.ai_summary_th || "เหตุฉุกเฉินได้รับการประเมินแล้ว",
        voice_brief_th: incident.voice_brief_th || "เหตุฉุกเฉินได้รับการประเมินแล้ว",
        cached: true,
      },
      200
    );
  }

  const { data: sosRate } = await supabaseAdmin.rpc("fn_check_and_record_slip_rate_limit", {
    p_user_id: Number(dbUser.id),
    p_context: "sos_ai_triage",
    p_max_10m: 8,
    p_max_1h: 20,
  });
  if (sosRate && sosRate.allowed === false) {
    return json(
      { error: "เรียกใช้งานคัดกรองเหตุฉุกเฉินถี่เกินกำหนด กรุณาโทร 1669 หรือรอสักครู่" },
      429
    );
  }

  const triageInput = {
    description: String(incident.description || ""),
    vehicleCount: typeof incident.vehicle_count_estimate === "number" ? incident.vehicle_count_estimate : null,
    injuredCount: typeof incident.injured_count_estimate === "number" ? incident.injured_count_estimate : null,
    isBystander: incident.is_bystander === true,
    addressText: String(incident.address_text || ""),
    hasPhoto: Boolean(incident.photo_path),
  };

  const geminiKey = (Deno.env.get("GEMINI_API_KEY") || "").trim();
  const aiResult = geminiKey
    ? await runGeminiPaidTriage({ apiKey: geminiKey, ...triageInput })
    : null;
  const finalTriage = aiResult || buildDeterministicFallback(triageInput);

  const { error: updErr } = await supabaseAdmin
    .from("sos_incidents")
    .update({
      ai_triage_status: finalTriage.ai_triage_status,
      ai_severity: finalTriage.ai_severity,
      ai_summary_th: finalTriage.ai_summary_th,
      voice_brief_th: finalTriage.voice_brief_th,
      updated_at: new Date().toISOString(),
    })
    .eq("id", incident.id);

  if (updErr) {
    return json({ error: "Failed to persist triage result" }, 500);
  }

  return json(finalTriage, 200);
  } catch (err: any) {
    console.error("sos-ai-triage error:", err?.message || err);
    return json({ error: "Internal server error" }, 500);
  }
});
