// DUMRI PromptPay Dynamic QR PNG Generator (Edge Function)
// Generates a crisp 640x640 lossless grayscale PNG with 48px white quiet zone
// strictly bound to the platform's configured owner_personal_bank_v1 (anti-phishing).
// Never accepts a recipient PromptPay ID from query parameters.

import { createClient } from 'jsr:@supabase/supabase-js@2';
import qrcode from 'npm:qrcode-generator@1.4.4';

const CORS_HEADERS: Record<string, string> = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Methods': 'GET, OPTIONS',
  'Access-Control-Allow-Headers': 'Content-Type, Authorization, apikey',
};

function formatField(id: string, value: string): string {
  const len = String(value.length).padStart(2, '0');
  return id + len + value;
}

function calculateCRC16(data: string): string {
  let crc = 0xffff;
  for (let i = 0; i < data.length; i++) {
    crc ^= data.charCodeAt(i) << 8;
    for (let j = 0; j < 8; j++) {
      if ((crc & 0x8000) !== 0) {
        crc = ((crc << 1) ^ 0x1021) & 0xffff;
      } else {
        crc = (crc << 1) & 0xffff;
      }
    }
  }
  return crc.toString(16).toUpperCase().padStart(4, '0');
}

function generatePromptPayPayload(target: string, amount?: number | null): string {
  const cleanTarget = (target || '').replace(/[^0-9]/g, '');
  let formattedTarget = '';
  let subTag = '01';

  if (cleanTarget.length === 13 && cleanTarget.startsWith('0066')) {
    formattedTarget = cleanTarget;
    subTag = '01';
  } else if (cleanTarget.length === 10 && cleanTarget.startsWith('0')) {
    formattedTarget = '0066' + cleanTarget.substring(1);
    subTag = '01';
  } else if (cleanTarget.length === 13) {
    formattedTarget = cleanTarget;
    subTag = '02';
  } else if (cleanTarget.length === 15) {
    formattedTarget = cleanTarget;
    subTag = '03';
  } else {
    throw new Error('INVALID_PROMPTPAY_TARGET');
  }

  const tag29Value =
    formatField('00', 'A000000677010111') + formatField(subTag, formattedTarget);

  let payload = '';
  payload += formatField('00', '01');
  const numericAmount = typeof amount === 'number' ? amount : NaN;
  const roundedAmount = Number.isFinite(numericAmount) ? Math.round(numericAmount * 100) / 100 : 0;
  const hasAmount =
    Number.isFinite(roundedAmount) && roundedAmount >= 0.01 && roundedAmount <= 9999999999.99;
  payload += formatField('01', hasAmount ? '12' : '11');
  payload += formatField('29', tag29Value);
  payload += formatField('53', '764');
  if (hasAmount) {
    payload += formatField('54', roundedAmount.toFixed(2));
  }
  payload += formatField('58', 'TH');
  payload += '6304';

  return payload + calculateCRC16(payload);
}

// Standard IEEE CRC-32 table for PNG chunks
const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

function crc32(typeBytes: Uint8Array, dataBytes: Uint8Array): number {
  let c = 0xffffffff;
  for (let i = 0; i < typeBytes.length; i++) {
    c = CRC32_TABLE[(c ^ typeBytes[i]) & 0xff] ^ (c >>> 8);
  }
  for (let i = 0; i < dataBytes.length; i++) {
    c = CRC32_TABLE[(c ^ dataBytes[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function writeUInt32BE(buf: Uint8Array, offset: number, val: number): void {
  buf[offset] = (val >>> 24) & 0xff;
  buf[offset + 1] = (val >>> 16) & 0xff;
  buf[offset + 2] = (val >>> 8) & 0xff;
  buf[offset + 3] = val & 0xff;
}

function buildPngChunk(type: string, data: Uint8Array): Uint8Array {
  const typeBytes = new TextEncoder().encode(type);
  const out = new Uint8Array(12 + data.length);
  writeUInt32BE(out, 0, data.length);
  out.set(typeBytes, 4);
  out.set(data, 8);
  writeUInt32BE(out, 8 + data.length, crc32(typeBytes, data));
  return out;
}

async function zlibDeflate(raw: Uint8Array): Promise<Uint8Array> {
  const cs = new CompressionStream('deflate');
  const writer = cs.writable.getWriter();
  const abPromise = new Response(cs.readable).arrayBuffer();
  await writer.write(raw);
  await writer.close();
  const ab = await abPromise;
  return new Uint8Array(ab);
}

async function renderQrMatrixToPng(payload: string, imgSize = 640, quietZone = 48): Promise<Uint8Array> {
  const qr = qrcode(0, 'M');
  qr.addData(payload);
  qr.make();
  const moduleCount = qr.getModuleCount();

  const innerSize = imgSize - quietZone * 2;
  const cellSize = Math.floor(innerSize / moduleCount);
  const drawnSize = cellSize * moduleCount;
  const startOffset = Math.floor((imgSize - drawnSize) / 2);

  // Raw PNG grayscale scanlines: each row has 1 filter byte (0) + imgSize pixel bytes
  const stride = imgSize + 1;
  const raw = new Uint8Array(stride * imgSize);
  raw.fill(255); // Pure white background

  for (let y = 0; y < imgSize; y++) {
    const rowStart = y * stride;
    raw[rowStart] = 0; // Filter type 0 (None)
    const relY = y - startOffset;
    if (relY < 0 || relY >= drawnSize) continue;
    const modRow = Math.floor(relY / cellSize);

    for (let modCol = 0; modCol < moduleCount; modCol++) {
      if (!qr.isDark(modRow, modCol)) continue;
      const xStart = rowStart + 1 + startOffset + modCol * cellSize;
      raw.fill(15, xStart, xStart + cellSize); // Crisp near-black (#0F0F0F)
    }
  }

  const compressed = await zlibDeflate(raw);

  const signature = new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdrData = new Uint8Array(13);
  writeUInt32BE(ihdrData, 0, imgSize);
  writeUInt32BE(ihdrData, 4, imgSize);
  ihdrData[8] = 8; // bit depth: 8
  ihdrData[9] = 0; // color type: grayscale
  ihdrData[10] = 0; // compression: deflate
  ihdrData[11] = 0; // filter: adaptive
  ihdrData[12] = 0; // interlace: none

  const ihdr = buildPngChunk('IHDR', ihdrData);
  const idat = buildPngChunk('IDAT', compressed);
  const iend = buildPngChunk('IEND', new Uint8Array(0));

  const png = new Uint8Array(signature.length + ihdr.length + idat.length + iend.length);
  let offset = 0;
  png.set(signature, offset);
  offset += signature.length;
  png.set(ihdr, offset);
  offset += ihdr.length;
  png.set(idat, offset);
  offset += idat.length;
  png.set(iend, offset);
  return png;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }
  if (req.method !== 'GET') {
    return new Response(JSON.stringify({ error: 'METHOD_NOT_ALLOWED' }), {
      status: 405,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }

  try {
    const url = new URL(req.url);
    const amountRaw = (url.searchParams.get('amount') || '').trim();
    const orderRaw = (url.searchParams.get('order') || 'order').trim();
    const downloadParam = url.searchParams.get('download');

    let parsedAmount: number | null = null;
    if (amountRaw.length > 0) {
      const n = Number(amountRaw);
      if (!Number.isFinite(n) || n < 0.01 || n > 500000) {
        return new Response(JSON.stringify({ error: 'INVALID_AMOUNT' }), {
          status: 400,
          headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
        });
      }
      parsedAmount = Math.round(n * 100) / 100;
    }

    const safeOrder = orderRaw.replace(/[^A-Za-z0-9_-]/g, '').slice(0, 24) || 'order';
    const amtLabel = parsedAmount !== null ? parsedAmount.toFixed(0) : 'open';
    const isAttachment = downloadParam !== '0';

    const supabaseUrl = Deno.env.get('SUPABASE_URL') || '';
    const serviceRoleKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') || '';
    if (!supabaseUrl || !serviceRoleKey) {
      return new Response(JSON.stringify({ error: 'SERVER_CONFIG_MISSING' }), {
        status: 500,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const authHeader = req.headers.get('Authorization') || req.headers.get('authorization') || '';
    const jwtMatch = authHeader.match(/^Bearer\s+(.+)$/i);
    const jwt = jwtMatch ? jwtMatch[1].trim() : '';
    if (!jwt || jwt.startsWith('token-') || jwt.startsWith('sb_publishable_')) {
      return new Response(JSON.stringify({ error: 'UNAUTHORIZED' }), {
        status: 401,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const adminClient = createClient(supabaseUrl, serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: authData, error: authErr } = await adminClient.auth.getUser(jwt);
    if (authErr || !authData?.user?.id) {
      return new Response(JSON.stringify({ error: 'UNAUTHORIZED' }), {
        status: 401,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const { data: callerUser } = await adminClient
      .from('users')
      .select('id, status')
      .eq('auth_uid', authData.user.id)
      .maybeSingle();
    if (!callerUser || callerUser.status !== 'active') {
      return new Response(JSON.stringify({ error: 'FORBIDDEN' }), {
        status: 403,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const { data: qrRate } = await adminClient.rpc('fn_check_and_record_slip_rate_limit', {
      p_user_id: Number(callerUser.id),
      p_context: 'promptpay_qr_png',
      p_max_10m: 40,
      p_max_1h: 150,
    });
    if (qrRate && qrRate.allowed === false) {
      return new Response(JSON.stringify({ error: 'RATE_LIMITED' }), {
        status: 429,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const { data: settingRow, error: settingErr } = await adminClient
      .from('app_settings')
      .select('value')
      .eq('key', 'owner_personal_bank_v1')
      .maybeSingle();

    if (settingErr || !settingRow?.value) {
      return new Response(JSON.stringify({ error: 'BANK_CONFIG_NOT_FOUND' }), {
        status: 503,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    let bankCfg: Record<string, unknown> = {};
    try {
      bankCfg = JSON.parse(String(settingRow.value));
    } catch {
      return new Response(JSON.stringify({ error: 'BANK_CONFIG_INVALID' }), {
        status: 503,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const promptPayTarget = String(
      bankCfg.promptpay_id || bankCfg.account_number || ''
    ).replace(/[^0-9]/g, '');

    if (!promptPayTarget || promptPayTarget === '0800000000' || promptPayTarget.length < 10) {
      return new Response(JSON.stringify({ error: 'PROMPTPAY_NOT_CONFIGURED' }), {
        status: 503,
        headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
      });
    }

    const payload = generatePromptPayPayload(promptPayTarget, parsedAmount);
    const pngBytes = await renderQrMatrixToPng(payload, 640, 48);
    const filename = `dumri-promptpay-qr-${safeOrder}-${amtLabel}thb.png`;

    return new Response(pngBytes, {
      status: 200,
      headers: {
        ...CORS_HEADERS,
        'Content-Type': 'image/png',
        'Content-Disposition': `${isAttachment ? 'attachment' : 'inline'}; filename="${filename}"`,
        'Cache-Control': 'no-store',
        'X-Content-Type-Options': 'nosniff',
      },
    });
  } catch (err: any) {
    console.error('dumri-promptpay-qr error:', err?.message || err);
    return new Response(JSON.stringify({ error: 'QR_GENERATION_FAILED' }), {
      status: 500,
      headers: { ...CORS_HEADERS, 'Content-Type': 'application/json' },
    });
  }
});
