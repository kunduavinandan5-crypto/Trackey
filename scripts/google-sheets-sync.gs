/**
 * Spendly -> Google Sheets sync (Users and Expenses tabs).
 *
 * This runs inside the Google Sheet, not inside the Spendly app.
 *  1. In the sheet: Share -> General access -> Restricted.
 *  2. Extensions -> Apps Script, paste this whole file, Save.
 *  3. Project Settings (gear) -> Script properties -> Add:
 *       SUPABASE_SERVICE_KEY = your Supabase service_role key
 *     (Supabase -> Project Settings -> API Keys -> Legacy keys).
 *  4. Back in the editor, pick `setup` and press Run. Allow the permissions.
 *
 * The service_role key can read and change everything in the database, and
 * anyone who can EDIT this sheet can read it. Never put it in the app or in git.
 */

const SUPABASE_URL = 'https://ytnrtpaavuvrufbjqgfe.supabase.co';
const PAGE_SIZE = 1000;

/** Run once: syncs now, then every 15 minutes. */
function setup() {
  SpreadsheetApp.getActiveSpreadsheet().setSpreadsheetTimeZone('Asia/Kolkata');
  syncSpendly();
  ScriptApp.getProjectTriggers()
    .filter((t) => t.getHandlerFunction() === 'syncSpendly')
    .forEach((t) => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncSpendly').timeBased().everyMinutes(15).create();
}

/** Rewrites both tabs from the database, so edits and deletions carry over. */
function syncSpendly() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(0)) return;
  try {
    const ss = SpreadsheetApp.getActiveSpreadsheet();
    assertNotPublic_(ss);

    const key = PropertiesService.getScriptProperties().getProperty('SUPABASE_SERVICE_KEY');
    if (!key) throw new Error('Add SUPABASE_SERVICE_KEY under Project Settings -> Script properties.');

    const profiles = fetchAll_(key, 'profiles', 'id,email,full_name,created_at', 'created_at.asc,id.asc');
    const expenses = fetchAll_(key, 'expenses', 'id,user_id,amount,description,category,date,notes,created_at', 'date.desc,id.asc');
    // The public (anon) key returns empty lists instead of an error.
    if (!profiles.length && !expenses.length) {
      throw new Error('No rows came back. Check that you used the service_role key, not the anon key.');
    }

    const users = new Map(profiles.map((p) => [p.id, p]));
    const totals = new Map();
    expenses.forEach((e) => {
      if (!users.has(e.user_id)) users.set(e.user_id, { id: e.user_id });
      const t = totals.get(e.user_id) || { count: 0, amount: 0, last: '' };
      t.count += 1;
      t.amount += Number(e.amount) || 0;
      if (e.date > t.last) t.last = e.date;
      totals.set(e.user_id, t);
    });

    writeTab_(
      ss,
      'Users',
      ['Name', 'Email', 'Joined', 'Expenses', 'Total spent (₹)', 'Last expense', 'User ID'],
      Array.from(users.values()).map((u) => {
        const t = totals.get(u.id) || { count: 0, amount: 0, last: '' };
        return [u.full_name, u.email, toDate_(u.created_at), t.count, Math.round(t.amount * 100) / 100, t.last, u.id];
      }),
    );

    writeTab_(
      ss,
      'Expenses',
      ['Date', 'Name', 'Email', 'Amount (₹)', 'Category', 'Description', 'Notes', 'Added on', 'Expense ID', 'User ID'],
      expenses.map((e) => {
        const u = users.get(e.user_id);
        return [e.date, u.full_name, u.email, Number(e.amount), e.category, e.description, e.notes, toDate_(e.created_at), e.id, e.user_id];
      }),
    );
  } finally {
    lock.releaseLock();
  }
}

/** Other people's emails and spending must not sit in a link-shared file. */
function assertNotPublic_(ss) {
  const access = DriveApp.getFileById(ss.getId()).getSharingAccess();
  if (access === DriveApp.Access.ANYONE || access === DriveApp.Access.ANYONE_WITH_LINK) {
    throw new Error('Sync stopped: anyone with the link can open this sheet. Use Share -> General access -> Restricted, then run again.');
  }
}

function fetchAll_(key, table, columns, order) {
  const headers = { apikey: key };
  if (key.indexOf('eyJ') === 0) headers.Authorization = 'Bearer ' + key;
  const rows = [];
  for (let offset = 0; ; offset += PAGE_SIZE) {
    const url = SUPABASE_URL + '/rest/v1/' + table + '?select=' + columns + '&order=' + order + '&limit=' + PAGE_SIZE + '&offset=' + offset;
    const res = UrlFetchApp.fetch(url, { headers: headers, muteHttpExceptions: true });
    if (res.getResponseCode() !== 200) {
      throw new Error(table + ': HTTP ' + res.getResponseCode() + ' ' + res.getContentText().slice(0, 200));
    }
    const page = JSON.parse(res.getContentText());
    rows.push.apply(rows, page);
    if (page.length < PAGE_SIZE) return rows;
  }
}

function writeTab_(ss, name, header, rows) {
  const sheet = ss.getSheetByName(name) || ss.insertSheet(name);
  const values = [header].concat(rows.map((row) => row.map(cell_)));
  if (values.length > sheet.getMaxRows()) sheet.insertRowsAfter(sheet.getMaxRows(), values.length - sheet.getMaxRows());
  sheet.clearContents();
  sheet.getRange(1, 1, values.length, header.length).setValues(values);
  sheet.getRange(1, 1, 1, header.length).setFontWeight('bold');
  sheet.setFrozenRows(1);
}

/** Text typed by app users must never run as a spreadsheet formula. */
function cell_(value) {
  if (value === null || value === undefined) return '';
  return typeof value === 'string' && /^[=+\-@]/.test(value) ? "'" + value : value;
}

function toDate_(iso) {
  return iso ? new Date(iso) : '';
}
