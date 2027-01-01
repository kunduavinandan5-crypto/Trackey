/**
 * Turns the text read off a UPI receipt (PhonePe, Google Pay, Paytm, bank apps)
 * into expense fields. Plain rules, no AI service.
 */

export type Receipt = {
  isReceipt: boolean;
  direction: 'paid' | 'received' | 'unknown';
  status: 'success' | 'failed' | 'pending' | 'unknown';
  amount: number | null;
  date: string | null;
  payee: string;
  category: string;
  note: string;
  reference: string;
};

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];

// Text readers often turn "₹" into another symbol, so a lone symbol before the number is allowed.
const NUMBER = String.raw`(\d{1,3}(?:,\d{2,3})+|\d{1,7})(\.\d{1,2})?`;
const WITH_CURRENCY = new RegExp(String.raw`(?:₹|\bRs\.?|\bINR)\s*${NUMBER}(?![\d,])`, 'gi');
const LONE = new RegExp(String.raw`^[^\w\s]?\s*${NUMBER}$`);
const TRAILING = new RegExp(String.raw`\s[^\w\s]?${NUMBER}$`);

const CATEGORY_WORDS: [string, RegExp][] = [
  ['food', /restaurant|cafe|coffee|\btea\b|food|sweet|bakery|dhaba|hotel|biryani|pizza|swiggy|zomato|kitchen/i],
  ['transport', /uber|\bola\b|rapido|metro|railway|irctc|petrol|fuel|filling station|\bauto\b|\bcab\b|\bbus\b/i],
  ['shopping', /variety|store|\bmart\b|bazaar|amazon|flipkart|myntra|fashion|garment|traders|enterprise/i],
  ['bills', /recharge|electric|broadband|airtel|\bjio\b|\bbill\b|\bgas\b|water|insurance/i],
  ['health', /medical|medicine|pharmacy|chemist|hospital|clinic|diagnostic/i],
  ['entertainment', /cinema|movie|\bpvr\b|netflix|spotify|hotstar|game/i],
  ['education', /school|college|tuition|coaching|academy|\bbook/i],
];

const toAmount = (whole: string, paise = '') => {
  const n = Number(whole.replace(/,/g, '') + paise);
  return n > 0 && n <= 10_000_000 ? n : null;
};

function findAmount(lines: string[]): number | null {
  const marked: number[] = [];
  const bare: number[] = [];
  for (const line of lines) {
    for (const m of line.matchAll(WITH_CURRENCY)) {
      const n = toAmount(m[1], m[2]);
      if (n) marked.push(n);
    }
    // Times, dates, IDs and account numbers also end in digits; skip those lines.
    if (/\d:\d|\b(ref|utr|id|a\/c|account|banking|on)\b|@|x{3,}\d+$|\b(19|20)\d\d$/i.test(line)) continue;
    const m = line.match(LONE) ?? line.match(TRAILING);
    const n = m && toAmount(m[1], m[2]);
    if (n) bare.push(n);
  }
  const found = marked.length ? marked : bare;
  // The amount is usually printed more than once; take the most repeated one.
  const count = (n: number) => found.filter((x) => x === n).length;
  return found.reduce<number | null>((best, n) => (best === null || count(n) > count(best) ? n : best), null);
}

function findDate(text: string): string | null {
  const month = `(${MONTHS.join('|')})[a-z]*`;
  let day: number;
  let mon: number;
  let year: number;
  let m = text.match(new RegExp(String.raw`\b(\d{1,2})\s*${month}[\s,'’]+(\d{4})\b`, 'i'));
  if (m) [day, mon, year] = [Number(m[1]), MONTHS.indexOf(m[2].toLowerCase()) + 1, Number(m[3])];
  else if ((m = text.match(new RegExp(String.raw`\b${month}\s+(\d{1,2})[\s,]+(\d{4})\b`, 'i'))))
    [day, mon, year] = [Number(m[2]), MONTHS.indexOf(m[1].toLowerCase()) + 1, Number(m[3])];
  else if ((m = text.match(/\b(\d{1,2})[/-](\d{1,2})[/-](\d{4})\b/))) [day, mon, year] = [Number(m[1]), Number(m[2]), Number(m[3])];
  else return null;
  const date = new Date(Date.UTC(year, mon - 1, day));
  return date.getUTCMonth() === mon - 1 && date.getUTCDate() === day ? date.toISOString().slice(0, 10) : null;
}

/** Drops the amount, and the initials read from the round avatar, off a name line. */
const cleanName = (s: string) =>
  s
    .replace(/\s+[^\w\s]?[\d,]+(\.\d{1,2})?$/, '')
    .replace(/^[^A-Za-z0-9]+/, '')
    .replace(/^[A-Z]{1,2}\s+(?=\S{2,}\s|\S{3,})(?!\/)/, '')
    .replace(/[^A-Za-z0-9).]+$/, '')
    .trim()
    .slice(0, 120);

function findPayee(lines: string[], direction: Receipt['direction']): string {
  const banking = lines.map((l) => l.match(/banking name\s*[:;]?\s*(.+)/i)?.[1]).find(Boolean);
  if (banking) return cleanName(banking);
  const label = direction === 'received' ? /^(?:received from|from)\b\s*:?\s*/i : /^(?:paid to|sent to|to)\b\s*:?\s*/i;
  const at = lines.findIndex((l) => label.test(l));
  if (at < 0) return '';
  return cleanName(lines[at].replace(label, '') || lines[at + 1] || '');
}

export function parseReceipt(text: string, categories: string[]): Receipt {
  const lines = text
    .split(/\r?\n/)
    .map((l) => l.replace(/\s+/g, ' ').trim())
    .filter(Boolean);
  const all = lines.join('\n');

  const status: Receipt['status'] = /\b(failed|declined|unsuccessful)\b/i.test(all)
    ? 'failed'
    : /\b(pending|processing)\b/i.test(all)
      ? 'pending'
      : /\b(successful(ly)?|success|completed)\b/i.test(all)
        ? 'success'
        : 'unknown';

  // Google Pay shows both "To" and "From"; whichever comes first names the other party.
  const firstSide = lines.find((l) => /^(to|from)\b/i.test(l));
  const direction: Receipt['direction'] = /received from|money received|credited to you/i.test(all)
    ? 'received'
    : /paid to|debited from|you paid|paid successfully/i.test(all)
      ? 'paid'
      : firstSide
        ? /^to\b/i.test(firstSide)
          ? 'paid'
          : 'received'
        : 'unknown';

  const amount = findAmount(lines);
  const reference =
    all.match(/(?:upi\s*(?:ref(?:erence)?|transaction)\s*(?:no\.?|number|id)?|\butr)\s*[:;.#-]?\s*(\d{12})\b/i)?.[1] ??
    all.match(/transaction\s*id\s*[:;.#-]?\s*([A-Z0-9]{10,40})\b/i)?.[1] ??
    '';
  const payee = findPayee(lines, direction);
  const note = (all.match(/^(?:message|note|remarks?)\s*[:;-]\s*(.+)$/im)?.[1] ?? '').slice(0, 200);

  const about = `${payee} ${note}`;
  const guess = CATEGORY_WORDS.find(([, words]) => words.test(about))?.[0];
  const category = (guess && categories.find((c) => c.toLowerCase().includes(guess))) || '';

  return {
    isReceipt: /\b(upi|transaction|payment|paid|debited|credited|received)\b/i.test(all) && (amount !== null || !!reference),
    direction,
    status,
    amount,
    date: findDate(all),
    payee,
    category,
    note,
    reference,
  };
}
