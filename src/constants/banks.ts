export interface BankOption {
  id: string;
  name: string;
  shortName: string;
  officialName: string;
}

export const THAI_BANKS: BankOption[] = [
  { id: 'KBANK', name: 'กสิกรไทย (KBANK)', shortName: 'กสิกร', officialName: 'ธนาคารกสิกรไทย' },
  { id: 'SCB', name: 'ไทยพาณิชย์ (SCB)', shortName: 'ไทยพาณิชย์', officialName: 'ธนาคารไทยพาณิชย์' },
  { id: 'KTB', name: 'กรุงไทย (KTB)', shortName: 'กรุงไทย', officialName: 'ธนาคารกรุงไทย' },
  { id: 'BBL', name: 'กรุงเทพ (BBL)', shortName: 'กรุงเทพ', officialName: 'ธนาคารกรุงเทพ' },
  { id: 'BAY', name: 'กรุงศรีอยุธยา (BAY)', shortName: 'กรุงศรี', officialName: 'ธนาคารกรุงศรีอยุธยา' },
  { id: 'TTB', name: 'ทีเอ็มบีธนชาต (TTB)', shortName: 'ทีทีบี ทหารไทย ธนชาต', officialName: 'ธนาคารทหารไทยธนชาต' },
  { id: 'GSB', name: 'ออมสิน (GSB)', shortName: 'ออมสิน', officialName: 'ธนาคารออมสิน' },
  { id: 'BAAC', name: 'ธ.ก.ส. (BAAC)', shortName: 'ธกส เพื่อการเกษตรและสหกรณ์การเกษตร', officialName: 'ธนาคารเพื่อการเกษตรและสหกรณ์การเกษตร' },
  { id: 'GHB', name: 'ธอส. (GHB)', shortName: 'ธอส อาคารสงเคราะห์', officialName: 'ธนาคารอาคารสงเคราะห์' },
  { id: 'UOB', name: 'ยูโอบี (UOB)', shortName: 'ยูโอบี', officialName: 'ธนาคารยูโอบี' },
  { id: 'CIMBT', name: 'ซีไอเอ็มบี ไทย (CIMBT)', shortName: 'ซีไอเอ็มบี', officialName: 'ธนาคารซีไอเอ็มบีไทย' },
  { id: 'KKP', name: 'เกียรตินาคินภัทร (KKP)', shortName: 'เกียรตินาคิน', officialName: 'ธนาคารเกียรตินาคินภัทร' },
  { id: 'IBANK', name: 'อิสลามแห่งประเทศไทย (iBank)', shortName: 'อิสลาม', officialName: 'ธนาคารอิสลามแห่งประเทศไทย' },
  { id: 'PROMPTPAY', name: 'พร้อมเพย์ (PromptPay)', shortName: 'พร้อมเพย์', officialName: 'พร้อมเพย์' },
];

export const BANK_OPTIONS = THAI_BANKS;

/**
 * Filter banks by keyword (name, code, or shortName)
 */
export function filterBanks(search: string): BankOption[] {
  if (!search || !search.trim()) return THAI_BANKS;
  const q = search.toLowerCase().trim();
  return THAI_BANKS.filter(
    (b) =>
      b.id.toLowerCase().includes(q) ||
      b.name.toLowerCase().includes(q) ||
      b.shortName.toLowerCase().includes(q) ||
      b.officialName.toLowerCase().includes(q)
  );
}

/**
 * Find bank by exact name or code
 */
export function findBank(nameOrId: string): BankOption | undefined {
  if (!nameOrId) return undefined;
  const clean = nameOrId.toLowerCase().trim();
  return THAI_BANKS.find(
    (b) =>
      b.id.toLowerCase() === clean ||
      b.name.toLowerCase() === clean ||
      clean.includes(b.id.toLowerCase()) ||
      clean.includes(b.shortName.toLowerCase())
  );
}
