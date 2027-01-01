import { type FormEvent, type ReactNode, useEffect, useRef, useState } from 'react';
import { Link, useLocation } from 'wouter';
import { CheckCircle2, CircleAlert, RefreshCw } from 'lucide-react';
import {
  clearSharedImage,
  getSharedImage,
  markSharedImageOpened,
  readReceipt,
  type Receipt,
} from '@/lib/receipt-share';

type ExpenseFields = { amount: number; description: string; category: string; date: string; notes: string };

type FinanceApi = {
  store: { expenses: (ExpenseFields & { id: string })[] };
  categories: string[];
  addExpense: (expense: ExpenseFields) => string;
  updateExpense: (id: string, changes: ExpenseFields) => void;
  deleteExpense: (id: string) => void;
  addSalary: (month: string, amount: number) => void;
};

type View =
  | { step: 'reading' }
  | { step: 'saved'; id: string; fields: ExpenseFields }
  | { step: 'review'; reason: string; received: boolean };

const today = () => {
  const d = new Date();
  return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 10);
};

const money = (n: number) =>
  new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(n);

const inputClass =
  'w-full rounded-xl border border-border bg-background px-3 py-2.5 text-sm text-foreground outline-none focus:border-accent';
const primaryClass =
  'w-full rounded-full bg-accent px-4 py-3 text-sm font-bold text-accent-foreground transition active:scale-95 disabled:opacity-40';
const secondaryClass =
  'w-full rounded-full border border-border bg-card px-4 py-3 text-sm font-bold text-foreground transition active:scale-95';

/** Turns a receipt into expense fields. A payee you've recorded before keeps the category you gave them. */
function toFields(receipt: Receipt | null, finance: FinanceApi): ExpenseFields {
  const { categories } = finance;
  const payee = receipt?.payee.trim() ?? '';
  const earlier = payee
    ? finance.store.expenses.find(
        (e) => e.description.toLowerCase() === payee.toLowerCase() && categories.includes(e.category),
      )
    : undefined;
  const fallback = categories.includes('Other') ? 'Other' : categories[0];
  return {
    amount: receipt?.amount ?? 0,
    description: payee,
    category: earlier?.category || receipt?.category || fallback,
    date: receipt?.date && receipt.date <= today() ? receipt.date : today(),
    notes: [receipt?.note, receipt?.reference && `UPI ref: ${receipt.reference}`].filter(Boolean).join(' · '),
  };
}

/** Why this receipt should not be saved without asking, if at all. */
function reviewReason(receipt: Receipt, fields: ExpenseFields, finance: FinanceApi): string | null {
  if (!receipt.isReceipt) return "This doesn't look like a payment receipt.";
  if (receipt.status === 'failed') return 'This payment failed, so nothing was saved.';
  if (receipt.status === 'pending') return 'This payment is still pending, so nothing was saved yet.';
  if (receipt.direction === 'received')
    return `You received this money${receipt.payee ? ` from ${receipt.payee}` : ''}, so it wasn't saved as spending.`;
  if (receipt.direction !== 'paid') return "I couldn't tell whether you paid or received this.";
  if (!receipt.amount) return "I couldn't read the amount.";
  const duplicate = finance.store.expenses.some((e) =>
    receipt.reference
      ? e.notes.includes(receipt.reference)
      : e.amount === fields.amount && e.date === fields.date && e.description === fields.description,
  );
  return duplicate ? 'This receipt looks like it was already saved.' : null;
}

export default function SharedReceiptPage({ finance }: { finance: FinanceApi }) {
  const [, setLocation] = useLocation();
  const [view, setView] = useState<View>({ step: 'reading' });
  const [preview, setPreview] = useState('');
  const [amount, setAmount] = useState('');
  const [description, setDescription] = useState('');
  const [category, setCategory] = useState('');
  const [date, setDate] = useState(today);
  const [notes, setNotes] = useState('');
  // The read takes a few seconds; always use the newest store when it returns.
  const financeRef = useRef(finance);
  financeRef.current = finance;
  // Set once the user stops waiting, so a late result can't save a second copy.
  const skipped = useRef(false);

  const review = (fields: ExpenseFields, reason: string, received = false) => {
    setAmount(fields.amount ? String(fields.amount) : '');
    setDescription(fields.description);
    setCategory(fields.category);
    setDate(fields.date);
    setNotes(fields.notes);
    setView({ step: 'review', reason, received });
  };

  useEffect(() => {
    // Leaving the page (or the app locking) cancels the read.
    let cancelled = false;
    let url = '';
    (async () => {
      try {
        const image = await getSharedImage();
        if (cancelled) return;
        if (!image) {
          setLocation('/', { replace: true });
          return;
        }
        await markSharedImageOpened();
        if (cancelled) return;
        url = URL.createObjectURL(image);
        setPreview(url);
        const receipt = await readReceipt(image, financeRef.current.categories);
        if (cancelled || skipped.current) return;
        const fields = toFields(receipt, financeRef.current);
        const reason = reviewReason(receipt, fields, financeRef.current);
        if (reason) {
          review(fields, reason, receipt.direction === 'received');
          return;
        }
        const saved = { ...fields, description: fields.description || 'UPI payment' };
        const id = financeRef.current.addExpense(saved);
        setView({ step: 'saved', id, fields: saved });
        await clearSharedImage();
      } catch (err) {
        if (cancelled || skipped.current) return;
        const offline = !navigator.onLine;
        const message = err instanceof Error ? err.message : 'Could not read the receipt right now.';
        review(toFields(null, financeRef.current), offline ? "You're offline. Enter the details below." : message);
      }
    })();
    return () => {
      cancelled = true;
      if (url) URL.revokeObjectURL(url);
    };
  }, []);

  const leave = async (to: string) => {
    await clearSharedImage();
    setLocation(to, { replace: true });
  };

  const enterManually = () => {
    skipped.current = true;
    review(toFields(null, financeRef.current), 'Enter the details from your receipt below.');
  };

  const valid = Number(amount) > 0 && Number(amount) <= 1_000_000_000 && description.trim().length > 0 && !!date;

  const save = async (e: FormEvent) => {
    e.preventDefault();
    if (!valid) return;
    finance.addExpense({ amount: Number(amount), description: description.trim().slice(0, 200), category, date, notes });
    await leave('/expenses');
  };

  const card = (children: ReactNode) => (
    <div className="page-enter mx-auto max-w-md space-y-4 rounded-3xl border border-border bg-card p-5 text-card-foreground shadow-lg">
      {children}
    </div>
  );

  if (view.step === 'reading') {
    return card(
      <div className="flex flex-col items-center gap-4 py-6 text-center">
        {preview && <img src={preview} alt="Shared receipt" className="max-h-64 rounded-2xl border border-border" />}
        <RefreshCw className="h-6 w-6 animate-spin text-accent" />
        <p role="status" className="text-sm font-semibold">Reading your receipt…</p>
        <button type="button" className={secondaryClass} onClick={enterManually}>
          Enter manually
        </button>
        <button type="button" className={secondaryClass} onClick={() => leave('/')}>
          Cancel
        </button>
      </div>,
    );
  }

  if (view.step === 'saved') {
    const { fields, id } = view;
    const changeCategory = (next: string) => {
      const changed = { ...fields, category: next };
      finance.updateExpense(id, changed);
      setView({ step: 'saved', id, fields: changed });
    };
    return card(
      <>
        <div className="flex flex-col items-center gap-1 text-center">
          <CheckCircle2 className="h-10 w-10 text-emerald-500" />
          <p className="text-sm font-semibold text-muted-foreground">Expense saved</p>
          <p className="font-display text-4xl font-bold">{money(fields.amount)}</p>
          <p className="text-sm font-semibold">{fields.description}</p>
          <p className="text-xs text-muted-foreground">
            {new Date(`${fields.date}T12:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' })}
          </p>
        </div>
        <div>
          <p className="mb-2 text-xs font-bold text-muted-foreground">Category (tap to change)</p>
          <div className="flex flex-wrap gap-2">
            {finance.categories.map((c) => (
              <button
                key={c}
                type="button"
                aria-pressed={c === fields.category}
                onClick={() => changeCategory(c)}
                className={`rounded-full border px-3 py-1.5 text-xs font-bold ${
                  c === fields.category ? 'border-accent bg-accent text-accent-foreground' : 'border-border text-foreground'
                }`}
              >
                {c}
              </button>
            ))}
          </div>
        </div>
        <Link href="/" className={`block text-center ${primaryClass}`}>Done</Link>
        <div className="flex gap-2">
          <Link href={`/add-expense/${id}`} className={`block text-center ${secondaryClass}`}>Edit</Link>
          <button type="button" className={secondaryClass} onClick={() => { finance.deleteExpense(id); setLocation('/', { replace: true }); }}>
            Undo
          </button>
        </div>
      </>,
    );
  }

  return card(
    <form onSubmit={save} className="space-y-3">
      <div role="status" className="flex items-start gap-2 text-sm font-semibold">
        <CircleAlert className="mt-0.5 h-4 w-4 shrink-0 text-amber-500" />
        <span>{view.reason}</span>
      </div>
      {preview && <img src={preview} alt="Shared receipt" className="mx-auto max-h-48 rounded-2xl border border-border" />}
      {view.received && Number(amount) > 0 && (
        <button
          type="button"
          className={primaryClass}
          onClick={async () => {
            finance.addSalary(date.slice(0, 7), Number(amount));
            await leave('/');
          }}
        >
          Add {money(Number(amount))} to income
        </button>
      )}
      <label className="block text-xs font-bold text-muted-foreground">
        Amount (₹)
        <input className={`mt-1 ${inputClass}`} type="number" inputMode="decimal" min="0" step="0.01" value={amount} onChange={(e) => setAmount(e.target.value)} />
      </label>
      <label className="block text-xs font-bold text-muted-foreground">
        Paid to / for
        <input className={`mt-1 ${inputClass}`} maxLength={200} value={description} onChange={(e) => setDescription(e.target.value)} />
      </label>
      <label className="block text-xs font-bold text-muted-foreground">
        Category
        <select className={`mt-1 ${inputClass}`} value={category} onChange={(e) => setCategory(e.target.value)}>
          {finance.categories.map((c) => (
            <option key={c} value={c}>{c}</option>
          ))}
        </select>
      </label>
      <label className="block text-xs font-bold text-muted-foreground">
        Date
        <input className={`mt-1 ${inputClass}`} type="date" value={date} onChange={(e) => setDate(e.target.value)} />
      </label>
      <button type="submit" disabled={!valid} className={view.received ? secondaryClass : primaryClass}>
        Save as expense
      </button>
      <button type="button" className={secondaryClass} onClick={() => leave('/')}>
        Discard
      </button>
    </form>,
  );
}
