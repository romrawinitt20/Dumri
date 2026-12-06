/**
 * cloudAutonomousClient.ts
 * ตัวเชื่อมกลางระหว่างแอป DUMRI (Web / iOS / Android) กับ Supabase Edge Function: dumri-autonomous-hq
 * ทำงานอิสระบนคลาวด์ Supabase ตลอด 24 ชม. ไม่ขึ้นตรงกับเครื่องคอมพิวเตอร์หรือ Antigravity
 */

import { supabase } from '../lib/supabase';

const FALLBACK_SUPABASE_URL = 'https://yenzejmpdxbocgqpvogu.supabase.co';
const FALLBACK_ANON_KEY = 'sb_publishable_SgkI9eW5A5VxcR4BrG9Wwg_oCaccrNi';

export function getAutonomousEdgeUrl(): string {
  const base = (process.env.EXPO_PUBLIC_SUPABASE_URL || FALLBACK_SUPABASE_URL).replace(/\/$/, '');
  return `${base}/functions/v1/dumri-autonomous-hq`;
}

export interface CloudHqTaskRecord {
  id: string;
  dept_key: 'cto' | 'cfo' | 'coo' | 'cmo' | 'cx' | 'legal';
  dept_name: string;
  title: string;
  instruction: string;
  status: 'queued' | 'acknowledged' | 'in_progress' | 'completed' | 'blocked' | 'needs_ceo_approval';
  acknowledged_reply: string;
  execution_plan: string[];
  actions_executed: string[];
  result_summary: string;
  blockers: string;
  deliverable_svg?: string | null;
  deliverable_title?: string | null;
  sources: Array<{ title: string; url: string }>;
  ai_model: string;
  created_at: string;
  started_at?: string | null;
  completed_at?: string | null;
}

export interface CloudTrainingPlaybook {
  dept_key: 'cto' | 'cfo' | 'coo' | 'cmo' | 'cx' | 'legal';
  dept_name: string;
  leader_name: string;
  mission: string;
  golden_rules: string[];
  sop_steps: string[];
  escalation_triggers: string[];
  coached_by: string;
  updated_at: string;
}

export interface CloudHqInvokeResult<T = any> {
  ok: boolean;
  data: T | null;
  httpStatus: number;
  error: string | null;
  isAuthError: boolean;
}

async function resolveValidAccessToken(): Promise<string | null> {
  try {
    const { data } = await supabase.auth.getSession();
    const session = data?.session;
    if (!session?.access_token) return null;

    // Proactively refresh JWT if it expires within 60 seconds
    const nowSec = Math.floor(Date.now() / 1000);
    if (session.expires_at && session.expires_at - nowSec < 60) {
      try {
        const refreshed = await supabase.auth.refreshSession();
        if (refreshed.data?.session?.access_token) {
          return refreshed.data.session.access_token;
        }
      } catch {}
    }

    return session.access_token;
  } catch {
    return null;
  }
}

export async function invokeDumriAutonomousHQDetailed<T = any>(
  payload: Record<string, any>,
  timeoutMs = 32000
): Promise<CloudHqInvokeResult<T>> {
  try {
    const url = getAutonomousEdgeUrl();
    const anonKey = process.env.EXPO_PUBLIC_SUPABASE_ANON_KEY || FALLBACK_ANON_KEY;

    const accessToken = await resolveValidAccessToken();
    const authHeader = accessToken ? `Bearer ${accessToken}` : `Bearer ${anonKey}`;

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), timeoutMs) : null;

    try {
      const resp = await fetch(url, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          apikey: anonKey,
          Authorization: authHeader,
        },
        body: JSON.stringify(payload),
        signal: controller?.signal,
      });

      const rawText = await resp.text().catch(() => '');
      let parsed: any = null;
      try {
        parsed = rawText ? JSON.parse(rawText) : null;
      } catch {
        parsed = null;
      }

      if (!resp.ok) {
        const errMsg =
          parsed?.error ||
          parsed?.message ||
          `HTTP ${resp.status}${!accessToken ? ' (ไม่มี Admin JWT Session)' : ''}`;
        console.warn('[CloudAutonomousHQ] HTTP error:', resp.status, errMsg);
        return {
          ok: false,
          data: parsed as T | null,
          httpStatus: resp.status,
          error: errMsg,
          isAuthError: resp.status === 401 || resp.status === 403,
        };
      }

      return {
        ok: true,
        data: parsed as T,
        httpStatus: resp.status,
        error: null,
        isAuthError: false,
      };
    } finally {
      if (timer) clearTimeout(timer);
    }
  } catch (err: any) {
    const isAbort = err?.name === 'AbortError';
    const msg = isAbort
      ? `หมดเวลาเชื่อมต่อ (${Math.round(timeoutMs / 1000)} วินาที)`
      : err?.message || 'เชื่อมต่อ Supabase Edge Function ไม่สำเร็จ';
    console.warn('[CloudAutonomousHQ] Invoke error:', msg);
    return {
      ok: false,
      data: null,
      httpStatus: 0,
      error: msg,
      isAuthError: false,
    };
  }
}

export async function invokeDumriAutonomousHQ<T = any>(
  payload: Record<string, any>,
  timeoutMs = 32000
): Promise<T | null> {
  const res = await invokeDumriAutonomousHQDetailed<T>(payload, timeoutMs);
  return res.ok ? res.data : null;
}
