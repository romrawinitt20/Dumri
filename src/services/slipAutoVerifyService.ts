import { supabase } from '../lib/supabase';
import { DemoStore } from './demoStore';
import { submitPayment } from './orderService';
import { PlatformSecurityGuard } from './platformSecurityGuard';
import { parseThaiSlipMiniQr } from '../utils/thaiSlipMiniQr';
import type { PaymentMethod } from '../types/database.types';

export interface SlipAutoVerifyResult {
  mode: 'auto_approved' | 'pending_admin_review';
  provider?: string;
  transRef?: string | null;
  slipHash?: string | null;
  amount?: number | null;
  senderName?: string | null;
  receiverName?: string | null;
  sendingBankName?: string | null;
  message: string;
}

const HARD_REJECT_PATTERN =
  /สลิปซ้ำ|ไม่ผ่านการตรวจ|ยอดโอนจริง|ยอดเงินในสลิป|บัญชีผู้รับ|เก่ากว่าเวลา|เก่าเกิน|Mini QR|รหัสอ้างอิง|ไม่ใช่รูปภาพสลิป|กรุณาแนบภาพสลิป|สงวนสิทธิ์เฉพาะ Super Admin|คำสั่งซื้อของผู้อื่น|กรุณาเข้าสู่ระบบ/;

export class SlipAutoVerifyService {
  /**
   * End-to-end Option 1 Slip Verification Flow (Order-Bound: Food / Existing Order):
   * 1. FREE local pre-filter (CRC-16 Mini-QR validation + duplicate slip_hash & transRef check — 0 API cost)
   * 2. Calls Supabase Edge Function `auto-verify-slip` (SlipOK Free Tier 100 slips/mo or EasySlip) -> 1-3s auto-approval
   * 3. Hard-rejects confirmed fraud (wrong amount, wrong receiver, duplicate slip, old slip, invalid QR)
   * 4. Gracefully falls back to Admin review if SlipOK secret is not configured yet, offline, or bank maintenance
   */
  static async verifyAndSubmitSlip(params: {
    orderId: number;
    paymentMethod: PaymentMethod;
    uploadedSlipPath: string;
    slipContentHash: string;
    slipBase64?: string | null;
    expectedAmount?: number | null;
    placedAt?: string | null;
    qrPayload?: string | null;
  }): Promise<SlipAutoVerifyResult> {
    const {
      orderId,
      paymentMethod,
      uploadedSlipPath,
      slipContentHash,
      slipBase64,
      expectedAmount,
      placedAt,
      qrPayload,
    } = params;

    // 1. FREE Client-Side Mini-QR Pre-Filter (saves SlipOK free quota!)
    let extractedTransRef: string | null = null;
    let extractedBankName: string | null = null;
    if (qrPayload && qrPayload.trim().length > 0) {
      const parsed = parseThaiSlipMiniQr(qrPayload);
      if (!parsed.isValid) {
        throw new Error(`สลิปไม่ผ่านการตรวจ Mini QR: ${parsed.errorMessage || 'โครงสร้าง QR ไม่ถูกต้อง'}`);
      }
      extractedTransRef = parsed.transRef;
      extractedBankName = parsed.sendingBankName;
    }

    // 2. FREE Local Duplicate Guard (both image content hash AND bank transRef)
    const slipProof = await PlatformSecurityGuard.checkAndRegisterSlipProof({
      orderId,
      slipUri: uploadedSlipPath.trim(),
      contentHash: slipContentHash,
      bankTransRef: extractedTransRef || undefined,
    });

    // 3. Call Supabase Edge Function `auto-verify-slip` (real-time 1–3s bank verification)
    try {
      const invokePromise = supabase.functions.invoke('auto-verify-slip', {
        body: {
          order_id: orderId,
          payment_method: paymentMethod,
          slip_url: uploadedSlipPath.trim(),
          slip_hash: slipProof.fingerprint,
          slip_base64: slipBase64 || null,
          expected_amount: expectedAmount || null,
          placed_at: placedAt || null,
          qr_payload: qrPayload?.trim() || null,
        },
      });

      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('edge_timeout')), 12000);
      });

      const { data, error }: any = await Promise.race([invokePromise, timeoutPromise]);

      // Extract structured rejection payload even if Edge Function returned 400/409
      if (data && data.mode === 'rejected') {
        throw new Error(data.error || 'สลิปไม่ผ่านการตรวจสอบกับธนาคาร กรุณาตรวจสอบและแนบสลิปฉบับจริง');
      }

      if (error && error.context) {
        try {
          const errJson = await error.context.json();
          if (errJson?.mode === 'rejected' && errJson?.error) {
            throw new Error(errJson.error);
          }
        } catch (parseErr: any) {
          if (parseErr?.message && HARD_REJECT_PATTERN.test(parseErr.message)) {
            throw parseErr;
          }
        }
      }

      if (!error && data && data.mode === 'auto_approved') {
        const finalTransRef = data.transRef || extractedTransRef || null;
        if (finalTransRef) {
          await PlatformSecurityGuard.checkAndRegisterSlipProof({
            orderId,
            slipUri: uploadedSlipPath.trim(),
            contentHash: slipContentHash,
            bankTransRef: finalTransRef,
          });
        }

        const orders = await DemoStore.getOrders();
        const existing = orders.find((o) => Number(o.id) === Number(orderId));
        const nextStatus = existing && existing.status !== 'pending_payment' ? existing.status : 'placed';
        await DemoStore.updateOrderStatus(orderId, nextStatus, {
          payment_status: 'paid',
          slip_url: uploadedSlipPath.trim(),
        });

        return {
          mode: 'auto_approved',
          provider: data.provider || 'slipok',
          transRef: finalTransRef,
          amount: typeof data.amount === 'number' ? data.amount : null,
          senderName: data.senderName || null,
          receiverName: data.receiverName || null,
          sendingBankName: extractedBankName,
          message:
            data.message ||
            '✅ ตรวจสอบสลิปกับธนาคารอัตโนมัติสำเร็จใน 1–3 วินาที! ส่งออเดอร์ให้ร้านค้าทันที',
        };
      }
    } catch (err: any) {
      // Re-throw definite anti-fraud rejections immediately (never fall back to manual on confirmed fraud!)
      if (err?.message && HARD_REJECT_PATTERN.test(err.message)) {
        throw err;
      }
      // Network/unconfigured Edge Function -> fall through cleanly to pending admin review
      console.warn('Auto-verify edge fallback to manual admin review:', err?.message);
    }

    // 3.5 Guard against 12s timeout race: if Edge Function finished on server right after timeout,
    // confirm DB payment_status BEFORE falling back to fn_submit_payment (which would throw "ชำระครบแล้ว")
    try {
      const { data: liveOrd } = await supabase
        .from('orders')
        .select('payment_status, status')
        .eq('id', orderId)
        .maybeSingle();
      if (liveOrd && liveOrd.payment_status === 'paid') {
        const nextSt = liveOrd.status && liveOrd.status !== 'pending_payment' ? liveOrd.status : 'placed';
        await DemoStore.updateOrderStatus(orderId, nextSt as any, {
          payment_status: 'paid',
          slip_url: uploadedSlipPath.trim(),
        }).catch(() => {});
        return {
          mode: 'auto_approved',
          provider: 'slipok',
          transRef: extractedTransRef,
          amount: expectedAmount || null,
          senderName: null,
          receiverName: null,
          sendingBankName: extractedBankName,
          message: '✅ ยืนยันการชำระเงินสำเร็จแล้ว! ส่งออเดอร์ให้ร้านค้าทันที',
        };
      }
    } catch {}

    // 4. Graceful Fallback: Submit to standard DB/DemoStore queue for Admin review
    await submitPayment(
      orderId,
      paymentMethod,
      uploadedSlipPath.trim(),
      slipContentHash,
      extractedTransRef || undefined
    );

    return {
      mode: 'pending_admin_review',
      provider: 'manual_fallback',
      transRef: extractedTransRef,
      sendingBankName: extractedBankName,
      message:
        'ส่งหลักฐานการโอนเรียบร้อยแล้ว ระบบกำลังส่งต่อให้แอดมินยืนยันยอด (กรุณารอสักครู่)',
    };
  }

  /**
   * Standalone / Pre-Booking QR Slip Verification (for Ride, Express Parcel, and Live 20฿ Test Transfer):
   * - Runs FREE duplicate slip_hash check locally (unless isTestOnly)
   * - Sends actual slip image bytes to live Supabase Edge Function `auto-verify-slip` (SlipOK 5-layer check)
   * - Hard-rejects confirmed fraud immediately (wrong amount, wrong account, duplicate, old slip, non-image)
   * - Gracefully falls back to `pending_admin_review` ONLY on transient network/QR-unreadable issues
   */
  static async verifyStandaloneQrSlip(params: {
    orderRef: string;
    serviceType: 'ride' | 'parcel' | 'laundry' | 'test';
    expectedAmount: number;
    slipUri: string;
    slipContentHash: string;
    slipBase64?: string | null;
    qrPayload?: string | null;
    placedAt?: string | null;
    isTestOnly?: boolean;
  }): Promise<SlipAutoVerifyResult> {
    const {
      orderRef,
      serviceType,
      expectedAmount,
      slipUri,
      slipContentHash,
      slipBase64,
      qrPayload,
      placedAt,
      isTestOnly = false,
    } = params;

    if (!slipUri || !slipUri.trim()) {
      throw new Error('กรุณาแนบภาพสลิปโอนเงินก่อนกดยืนยัน');
    }

    let extractedTransRef: string | null = null;
    let extractedBankName: string | null = null;
    if (qrPayload && qrPayload.trim().length > 0) {
      const parsed = parseThaiSlipMiniQr(qrPayload);
      if (!parsed.isValid) {
        throw new Error(`สลิปไม่ผ่านการตรวจ Mini QR: ${parsed.errorMessage || 'โครงสร้าง QR ไม่ถูกต้อง'}`);
      }
      extractedTransRef = parsed.transRef;
      extractedBankName = parsed.sendingBankName;
    }

    const numericOrderRef = Number(orderRef.replace(/[^0-9]/g, '')) || Date.now();
    let fingerprint = slipContentHash;
    if (!isTestOnly) {
      const proof = await PlatformSecurityGuard.checkAndRegisterSlipProof({
        orderId: numericOrderRef,
        slipUri: slipUri.trim(),
        amount: expectedAmount,
        contentHash: slipContentHash,
        bankTransRef: extractedTransRef || undefined,
      });
      fingerprint = proof.fingerprint;
    }

    try {
      const invokePromise = supabase.functions.invoke('auto-verify-slip', {
        body: {
          verify_mode: 'standalone',
          is_test_only: isTestOnly,
          service_type: serviceType,
          order_ref: orderRef,
          payment_method: 'promptpay',
          expected_amount: expectedAmount,
          placed_at: placedAt || null,
          slip_url: slipUri.trim(),
          slip_hash: fingerprint,
          slip_base64: slipBase64 || null,
          qr_payload: qrPayload?.trim() || null,
        },
      });

      const timeoutPromise = new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('edge_timeout')), 12000);
      });

      const { data, error }: any = await Promise.race([invokePromise, timeoutPromise]);

      if (data && data.mode === 'rejected') {
        throw new Error(data.error || 'สลิปไม่ผ่านการตรวจสอบกับธนาคาร กรุณาตรวจสอบและแนบสลิปฉบับจริง');
      }

      if (error && error.context) {
        try {
          const errJson = await error.context.json();
          if (errJson?.mode === 'rejected' && errJson?.error) {
            throw new Error(errJson.error);
          }
        } catch (parseErr: any) {
          if (parseErr?.message && HARD_REJECT_PATTERN.test(parseErr.message)) {
            throw parseErr;
          }
        }
      }

      if (!error && data && data.mode === 'auto_approved') {
        const finalTransRef = data.transRef || extractedTransRef || null;
        if (finalTransRef && !isTestOnly) {
          await PlatformSecurityGuard.checkAndRegisterSlipProof({
            orderId: numericOrderRef,
            slipUri: slipUri.trim(),
            amount: expectedAmount,
            contentHash: slipContentHash,
            bankTransRef: finalTransRef,
          });
        }

        return {
          mode: 'auto_approved',
          provider: data.provider || 'slipok',
          transRef: finalTransRef,
          slipHash:
            (typeof data.slipHash === 'string' && /^[0-9a-f]{64}$/i.test(data.slipHash) ? data.slipHash : null) ||
            (/^[0-9a-f]{64}$/i.test(slipContentHash) ? slipContentHash : null),
          amount: typeof data.amount === 'number' ? data.amount : expectedAmount,
          senderName: data.senderName || null,
          receiverName: data.receiverName || null,
          sendingBankName: extractedBankName,
          message:
            data.message ||
            '✅ ตรวจสอบสลิปกับธนาคารอัตโนมัติสำเร็จใน 1–3 วินาที!',
        };
      }

      const fallbackReason =
        data?.reason ||
        'ไม่สามารถอ่าน QR บนสลิปได้อัตโนมัติ (อาจครอป QR ขาดหรือธนาคารปิดปรับปรุง) — ส่งสลิปให้แอดมินตรวจสอบ';

      return {
        mode: 'pending_admin_review',
        provider: data?.provider || 'manual_fallback',
        transRef: data?.transRef || extractedTransRef,
        slipHash:
          (typeof data?.slipHash === 'string' && /^[0-9a-f]{64}$/i.test(data.slipHash) ? data.slipHash : null) ||
          (/^[0-9a-f]{64}$/i.test(slipContentHash) ? slipContentHash : null),
        sendingBankName: extractedBankName,
        message: fallbackReason,
      };
    } catch (err: any) {
      if (err?.message && HARD_REJECT_PATTERN.test(err.message)) {
        throw err;
      }
      return {
        mode: 'pending_admin_review',
        provider: 'manual_fallback',
        transRef: extractedTransRef,
        slipHash: /^[0-9a-f]{64}$/i.test(slipContentHash) ? slipContentHash : null,
        sendingBankName: extractedBankName,
        message: 'ส่งภาพสลิปเข้าคิวตรวจสอบแล้ว (รอแอดมินยืนยันยอด เนื่องจากระบบธนาคารตอบสนองช้า)',
      };
    }
  }
}
