export const TIME_SLOTS_15M: string[] = Array.from({ length: 96 }, (_, i) => {
  const hh = Math.floor(i / 4);
  const mm = (i % 4) * 15;
  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
});

/**
 * Auto-formats user keystrokes into HH:MM cleanly while typing.
 * Example: "0735" -> "07:35", "07:35" -> "07:35", "08" -> "08"
 */
export function formatTimeTypingInput(raw: string): string {
  const cleaned = String(raw || '').replace(/[^\d:]/g, '');
  if (cleaned.includes(':')) {
    const [hPart, mPart = ''] = cleaned.split(':');
    return `${hPart.slice(0, 2)}:${mPart.slice(0, 2)}`;
  }
  const digits = cleaned.slice(0, 4);
  if (digits.length <= 2) return digits;
  return `${digits.slice(0, 2)}:${digits.slice(2, 4)}`;
}

/**
 * Validates and normalizes a typed time string ("7:35", "0735", "07:35") into strict "HH:MM" (00:00 - 23:59).
 * Returns null if invalid.
 */
export function parseCustomTimeHHMM(raw: string): string | null {
  const str = String(raw || '').trim();
  if (!str) return null;

  let hhStr = '';
  let mmStr = '';

  const colonMatch = str.match(/^(\d{1,2}):(\d{1,2})$/);
  if (colonMatch) {
    hhStr = colonMatch[1];
    mmStr = colonMatch[2];
  } else {
    const digitsMatch = str.match(/^(\d{2})(\d{2})$/);
    if (!digitsMatch) return null;
    hhStr = digitsMatch[1];
    mmStr = digitsMatch[2];
  }

  const hh = Number(hhStr);
  const mm = Number(mmStr);
  if (!Number.isInteger(hh) || !Number.isInteger(mm)) return null;
  if (hh < 0 || hh > 23 || mm < 0 || mm > 59) return null;

  return `${String(hh).padStart(2, '0')}:${String(mm).padStart(2, '0')}`;
}
