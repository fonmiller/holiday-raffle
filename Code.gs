/**
 * Holiday Pot Raffle — Google Apps Script backend.
 * Paste this into Extensions > Apps Script on your raffle Google Sheet.
 * Then run setAdminKey once, and deploy as a Web app (see SETUP.md).
 */

const PRICE = 10;
const ENTRY_HEADERS = ['id', 'at', 'name', 'qty', 'from', 'to', 'kind', 'paid', 'note'];
const DRAW_HEADERS = ['ticket', 'name', 'pot', 'tickets', 'at'];
const KINDS = ['Venmo', 'Zelle', 'Cash', 'Owes', 'Game'];
const MINIGAMES = 5;     // number of minigames
const GAME_TICKETS = 5;  // default free tickets per minigame winner; the host can pick 1-50 per winner. Adds nothing to the pot.

/* ---------- Run this once from the editor to create your host key ---------- */
function setAdminKey() {
  const key = Utilities.getUuid().replace(/-/g, '').slice(0, 10);
  PropertiesService.getScriptProperties().setProperty('ADMIN_KEY', key);
  sheet_('Entries', ENTRY_HEADERS);
  sheet_('Draw', DRAW_HEADERS);
  Logger.log('Your host key is: ' + key + '   (keep it private)');
}

/* ---------- Public read ---------- */
function doGet(e) {
  // The page asks for ?sync=1 in the background, so normal loads never wait on Gmail.
  if (e && e.parameter && e.parameter.sync) maybeSyncVenmo_();
  return json_({ ok: true, entries: publicEntries_(readEntries_()), draw: readDraw_(), draws: readDraws_() });
}

// The public feed only carries what guests see on the page: names, ticket numbers and minigame wins.
// Payment method, paid/owed status and notes (Venmo memos, extra-amount flags) go only to host mode.
function publicEntries_(entries) {
  return entries.map(x => ({
    id: x.id, at: x.at, name: x.name, qty: x.qty, from: x.from, to: x.to,
    kind: x.kind === 'Game' ? 'Game' : 'Ticket',
    paid: true,
    note: x.kind === 'Game' ? x.note : ''
  }));
}

// Checks Venmo emails whenever the page refreshes, at most once every VENMO_CHECK_SECONDS.
const VENMO_CHECK_SECONDS = 20;
function maybeSyncVenmo_() {
  try {
    const cache = CacheService.getScriptCache();
    if (cache.get('venmoChecked')) return;
    cache.put('venmoChecked', '1', VENMO_CHECK_SECONDS);
    syncVenmo(true);
  } catch (err) {
    // Gmail not approved yet or a hiccup: the page still loads, the 5-minute check covers it.
  }
}

/* ---------- Host-only writes ---------- */
function doPost(e) {
  let body;
  try { body = JSON.parse(e.postData.contents); }
  catch (err) { return json_({ ok: false, error: 'bad_request' }); }

  const key = PropertiesService.getScriptProperties().getProperty('ADMIN_KEY');
  if (!key || body.key !== key) return json_({ ok: false, error: 'bad_key' });

  // Host mode's read of the full ledger: no lock needed, nothing is written.
  if (body.action === 'check') return json_({ ok: true, entries: readEntries_(), draw: readDraw_(), draws: readDraws_() });

  const lock = LockService.getScriptLock();
  lock.waitLock(10000);
  try {
    const sh = sheet_('Entries', ENTRY_HEADERS);

    switch (body.action) {
      case 'check':
        break;

      case 'add': {
        if (readDraw_()) return json_({ ok: false, error: 'closed' });
        const name = clean_(body.name, 60);
        const qty = Math.max(1, Math.min(50, parseInt(body.qty, 10) || 0));
        const kind = KINDS.indexOf(body.kind) >= 0 ? body.kind : 'Cash';
        if (kind === 'Game') return json_({ ok: false, error: 'use_minigame' });
        const note = clean_(body.note, 120);
        if (!name) return json_({ ok: false, error: 'missing_name' });
        addEntry_(name, qty, kind, note, new Date());
        break;
      }

      case 'awardGame': {
        // A game can have several winners; the host picks how many free tickets each one gets.
        // Game N opens once game N-1 has at least one winner.
        if (readDraw_()) return json_({ ok: false, error: 'closed' });
        const name = clean_(body.name, 60);
        const game = parseInt(body.game, 10);
        const tickets = Math.max(1, Math.min(50, parseInt(body.qty, 10) || GAME_TICKETS));
        if (!name) return json_({ ok: false, error: 'missing_name' });
        if (!(game >= 1 && game <= MINIGAMES)) return json_({ ok: false, error: 'bad_game' });
        const all = readEntries_();
        // The winner must already be on the ledger; use the ledger's spelling of the name.
        const match = all.find(x => x.name.trim().toLowerCase() === name.trim().toLowerCase());
        if (!match) return json_({ ok: false, error: 'not_on_ledger' });
        const gameWins = all.filter(x => x.kind === 'Game');
        if (game > 1 && !gameWins.some(x => gameNumber_(x.note) === game - 1)) return json_({ ok: false, error: 'out_of_order' });
        const already = gameWins.some(x => gameNumber_(x.note) === game && x.name.trim().toLowerCase() === match.name.trim().toLowerCase());
        if (already) return json_({ ok: false, error: 'already_won_game' });
        addEntry_(match.name.trim(), tickets, 'Game', 'Minigame ' + game, new Date());
        break;
      }

      case 'markPaid': {
        const row = rowOf_(sh, body.id);
        if (row) sh.getRange(row, 7, 1, 2).setValues([['Paid later', true]]);
        break;
      }

      case 'remove': {
        const row = rowOf_(sh, body.id);
        if (row) sh.deleteRow(row);
        break;
      }

      case 'draw': {
        // Each draw is the next place (1st, 2nd, 3rd...). A drawn ticket never comes up again.
        // With skipWinners, people who already won a place are left out of this draw.
        const entries = readEntries_();
        const draws = readDraws_();
        const drawnTickets = draws.map(x => x.ticket);
        const winners = draws.map(x => x.name.trim().toLowerCase());
        const pool = [];
        entries.forEach(x => {
          if (body.skipWinners && winners.indexOf(x.name.trim().toLowerCase()) >= 0) return;
          for (let n = x.from; n <= x.to; n++) if (drawnTickets.indexOf(n) < 0) pool.push({ n: n, name: x.name });
        });
        if (!pool.length) return json_({ ok: false, error: 'no_tickets_left' });
        // Game tickets are free: they're on the wheel but add nothing to the pot.
        const pot = entries.filter(x => x.kind !== 'Game').reduce((s, x) => s + x.qty * PRICE, 0);
        const pick = pool[Math.floor(Math.random() * pool.length)];
        const d = sheet_('Draw', DRAW_HEADERS);
        d.getRange(drawRows_(d).length + 2, 1, 1, 5).setValues([[pick.n, pick.name, pot, pool.length, new Date()]]);
        break;
      }

      case 'undoDraw': {
        // Removes only the most recent draw.
        const d = sheet_('Draw', DRAW_HEADERS);
        const n = drawRows_(d).length;
        if (n) d.getRange(n + 1, 1, 1, 5).clearContent();
        break;
      }

      case 'resetDraws': {
        // Clears every draw (for test spins) and reopens sales. Tickets are untouched.
        const d = sheet_('Draw', DRAW_HEADERS);
        if (d.getLastRow() >= 2) d.getRange(2, 1, d.getLastRow() - 1, 5).clearContent();
        break;
      }

      default:
        return json_({ ok: false, error: 'unknown_action' });
    }

    return json_({ ok: true, entries: readEntries_(), draw: readDraw_(), draws: readDraws_() });
  } finally {
    lock.releaseLock();
  }
}

/* ================= Venmo auto-logging (reads Venmo emails in Gmail) ================= */

// Only count payments whose Venmo note contains one of these phrases (not case-sensitive).
// 'raffle' catches direct payments; 'fonliday party' catches Partiful ticket payments,
// whose note reads: partiful.com 🎟 for "Fonliday party" 🎉
// Set to [] to count every payment.
const VENMO_MEMO_WORDS = ['raffle', 'fonliday party'];
// Ignore Venmo emails older than this date (so old payments never get logged).
const VENMO_START_DATE = '2026/11/04';

// Run once from the editor: approves Gmail access and checks for payments every 5 minutes.
function installVenmoSync() {
  ScriptApp.getProjectTriggers()
    .filter(t => t.getHandlerFunction() === 'syncVenmo')
    .forEach(t => ScriptApp.deleteTrigger(t));
  ScriptApp.newTrigger('syncVenmo').timeBased().everyMinutes(5).create();
  syncVenmo();
}

// Dry run: lists what would be logged in the Execution log, writes nothing.
function previewVenmo() {
  findVenmoPayments_().forEach(p =>
    Logger.log(`${p.name}  $${p.amount}  -> ${p.qty} ticket(s)  note: "${p.memo}"${p.qty ? '' : '  (skipped: under $10)'}`));
}

function syncVenmo(quick) {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(quick === true ? 1000 : 20000)) return; // a page load never waits long
  try {
    if (readDraw_()) return; // sales are closed after the draw
    const done = sheet_('VenmoLog', ['messageId', 'name', 'amount', 'tickets', 'loggedAt']);
    findVenmoPayments_(quick === true).forEach(p => {
      if (p.qty > 0) {
        const extra = p.amount - p.qty * PRICE;
        const note = 'Auto from Venmo' + (p.memo ? ': ' + p.memo : '') + (extra > 0 ? ` (+$${extra.toFixed(2)} extra, refund or round)` : '');
        addEntry_(clean_(p.name, 60), p.qty, 'Venmo', clean_(note, 120), p.date);
      }
      done.appendRow([p.id, p.name, p.amount, p.qty, new Date()]);
    });
  } finally {
    lock.releaseLock();
  }
}

function hasMemoWord_(text) {
  const t = String(text || '').toLowerCase().replace(/\s+/g, ' ');
  return VENMO_MEMO_WORDS.some(w => t.indexOf(w.toLowerCase()) >= 0);
}

function parseVenmoSubject_(subject) {
  // Matches: "Name paid you $10.00", "Name paid $10.00 to your Venmo account. ...", "Name paid your $10.00 request"
  const m = String(subject || '').trim().match(/^(.+?) paid (?:you |your )?\$\s?([\d,]+(?:\.\d{1,2})?)/i);
  if (!m || /^you$/i.test(m[1].trim())) return null; // skip "You paid ..." emails
  return m;
}

function findVenmoPayments_(recentOnly) {
  const logged = new Set(sheet_('VenmoLog', ['messageId', 'name', 'amount', 'tickets', 'loggedAt'])
    .getDataRange().getValues().slice(1).map(r => String(r[0])));
  // Page-refresh checks only scan the last hour of email to stay well under Gmail's daily read limit.
  // Venmo subject styles are handled in parseVenmoSubject_.
  const query = `from:venmo subject:paid after:${VENMO_START_DATE}` + (recentOnly ? ' newer_than:1h' : '');
  const out = [];
  GmailApp.search(query, 0, recentOnly ? 20 : 100).forEach(thread => thread.getMessages().forEach(m => {
    if (logged.has(m.getId())) return;
    if (!/venmo/i.test(m.getFrom())) return;
    const match = parseVenmoSubject_(m.getSubject());
    if (!match) return;
    const body = m.getPlainBody() || '';
    if (VENMO_MEMO_WORDS.length && !hasMemoWord_(body)) return;
    const amount = parseFloat(match[2].replace(/,/g, ''));
    const memoLine = body.split('\n').map(s => s.trim())
      .find(s => hasMemoWord_(s)) || '';
    out.push({ id: m.getId(), name: match[1].trim(), amount: amount, qty: Math.floor(amount / PRICE),
               memo: memoLine.slice(0, 60), date: m.getDate() });
  }));
  return out.sort((a, b) => a.date - b.date);
}

/* ---------- Helpers ---------- */
function gameNumber_(note) {
  const m = String(note || '').match(/^Minigame (\d+)/);
  return m ? Number(m[1]) : 0;
}

function addEntry_(name, qty, kind, note, when) {
  const sh = sheet_('Entries', ENTRY_HEADERS);
  const from = readEntries_().reduce((m, x) => Math.max(m, x.to), 0) + 1;
  sh.appendRow([Utilities.getUuid(), when || new Date(), name, qty, from, from + qty - 1, kind, kind !== 'Owes', note]);
}

function sheet_(name, headers) {
  const ss = SpreadsheetApp.getActiveSpreadsheet();
  let sh = ss.getSheetByName(name);
  if (!sh) {
    sh = ss.insertSheet(name);
    sh.appendRow(headers);
    sh.setFrozenRows(1);
  }
  return sh;
}

function readEntries_() {
  const values = sheet_('Entries', ENTRY_HEADERS).getDataRange().getValues();
  values.shift();
  return values.filter(r => r[0] !== '').map(r => ({
    id: String(r[0]),
    at: iso_(r[1]),
    name: String(r[2]),
    qty: Number(r[3]),
    from: Number(r[4]),
    to: Number(r[5]),
    kind: String(r[6]),
    paid: r[7] === true || String(r[7]).toUpperCase() === 'TRUE',
    note: String(r[8] || '')
  }));
}

// Draw rows in order (row 2 = 1st place). Stops at the first blank row.
function drawRows_(d) {
  if (d.getLastRow() < 2) return [];
  const rows = d.getRange(2, 1, d.getLastRow() - 1, 5).getValues();
  const out = [];
  for (let i = 0; i < rows.length && rows[i][0] !== ''; i++) out.push(rows[i]);
  return out;
}

function readDraws_() {
  return drawRows_(sheet_('Draw', DRAW_HEADERS)).map((r, i) => ({
    place: i + 1, ticket: Number(r[0]), name: String(r[1]), pot: Number(r[2]), tickets: Number(r[3]), at: iso_(r[4])
  }));
}

// First draw, or null. Any draw closes ticket sales.
function readDraw_() {
  return readDraws_()[0] || null;
}

function rowOf_(sh, id) {
  if (!id) return 0;
  const ids = sh.getRange(1, 1, sh.getLastRow(), 1).getValues();
  for (let i = 1; i < ids.length; i++) if (String(ids[i][0]) === String(id)) return i + 1;
  return 0;
}

function clean_(s, max) {
  let t = String(s || '').trim().slice(0, max);
  if (/^[=+\-@]/.test(t)) t = "'" + t; // stop text being read as a formula
  return t;
}

function iso_(v) { return v instanceof Date ? v.toISOString() : String(v || ''); }

function json_(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}
