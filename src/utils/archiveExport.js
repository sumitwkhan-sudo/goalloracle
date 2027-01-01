// Client side of the Admin "Archive" export: walks the whole database through
// the paged superadmin API, reconciles what arrived against server-side
// counts, and turns it into files (raw JSON for restore, CSV for reading).
//
// No React and no network code in here — the caller passes an `api` object —
// so the same orchestration runs in the browser and in the emulator test.

// ---------------------------------------------------------------------------
// Orchestration
// ---------------------------------------------------------------------------

const realSleep = (ms) => new Promise((r) => setTimeout(r, ms));

export async function withRetry(fn, attempts = 4, sleep = realSleep) {
  let lastErr;
  for (let i = 0; i < attempts; i++) {
    try {
      return await fn();
    } catch (e) {
      lastErr = e;
      if (i < attempts - 1) await sleep(400 * 2 ** i);
    }
  }
  throw lastErr;
}

// One page, asking for a smaller page each time the request fails. A failed
// page is most often one that was too heavy for the server's time or size
// limit, so repeating the same request would just fail the same way. The
// smaller size is kept while it is needed and grows back after a run of
// clean pages, so one network blip does not slow a whole large collection.
const FIRST_RETRY_PAGE = 100;
const FULL_PAGE = 400; // the server's own maximum
const PAGE_ATTEMPTS = 8;
async function fetchPage(api, params, sizing, sleep) {
  let lastErr;
  for (let i = 0; i < PAGE_ATTEMPTS; i++) {
    try {
      const res = await api.page(sizing.limit ? { ...params, limit: sizing.limit } : params);
      if (sizing.limit && ++sizing.clean >= 3) {
        sizing.clean = 0;
        sizing.limit = sizing.limit * 2 >= FULL_PAGE ? null : sizing.limit * 2;
      }
      return res;
    } catch (e) {
      lastErr = e;
      sizing.clean = 0;
      sizing.limit = sizing.limit ? Math.max(1, Math.floor(sizing.limit / 4)) : FIRST_RETRY_PAGE;
      // Waits add up to about half a minute, enough to ride out a short
      // network drop without abandoning a long download.
      if (i < PAGE_ATTEMPTS - 1) await sleep(Math.min(400 * 2 ** i, 8000));
    }
  }
  throw lastErr;
}

// Pull one collection (or collection group) page by page.
// Returns { docs, subcollections, duplicates }.
async function pullAll(api, { kind, name }, onPage, sleep) {
  const docs = [];
  const seen = new Set();
  const subcollections = new Set();
  const sizing = { limit: null, clean: 0 };
  let duplicates = 0;
  let after = null;
  // Hard stop so a cursor bug can never spin forever: no collection here is
  // anywhere near this many pages.
  for (let page = 0; page < 100000; page++) {
    const res = await fetchPage(api, { kind, name, after, discover: true }, sizing, sleep);
    for (const d of res.docs || []) {
      if (seen.has(d.path)) { duplicates++; continue; }
      seen.add(d.path);
      docs.push(d);
    }
    for (const s of res.subcollections || []) subcollections.add(s);
    if (onPage) onPage(docs.length);
    if (!res.next) return { docs, subcollections: [...subcollections], duplicates };
    if (res.next === after) throw new Error(`Export of ${name} stalled: cursor did not advance`);
    after = res.next;
  }
  throw new Error(`Export of ${name} exceeded the page limit`);
}

// Walk every root collection, then every subcollection name (known + found).
//
//   api.manifest()                      -> { collections, knownSubcollections }
//   api.page({kind,name,after,discover})-> { docs, next, subcollections }
//   api.count({kind,name})              -> { count }
//   onItem(item)   called once per finished collection with its docs; the
//                  docs are not retained here, so the caller controls memory
//   onProgress(p)  { phase, kind, name, fetched, expected }
//
// Returns the reconciliation table: one row per collection with the count
// before, the number exported, the count after, and whether they agree.
export async function exportEverything(api, { onItem = () => {}, onProgress = () => {}, sleep = realSleep } = {}) {
  const manifest = await withRetry(() => api.manifest(), 4, sleep);
  const reconciliation = [];

  const groupBefore = new Map((manifest.knownSubcollections || []).map((g) => [g.name, g.count]));
  const groupNames = new Set(groupBefore.keys());

  const runOne = async (kind, name, countBefore) => {
    onProgress({ phase: 'export', kind, name, fetched: 0, expected: countBefore });
    const { docs, subcollections, duplicates } = await pullAll(api, { kind, name }, (n) => {
      onProgress({ phase: 'export', kind, name, fetched: n, expected: countBefore });
    }, sleep);
    for (const s of subcollections) groupNames.add(s);
    // Always count again once the pages are in, and judge against THAT
    // number. Matching the earlier count is not proof: a document added
    // behind the paging cursor while we were reading leaves "exported" equal
    // to the old count with one document missing.
    const countAfter = (await withRetry(() => api.count({ kind, name }), 4, sleep)).count;
    const row = {
      kind, name,
      countBefore,
      exported: docs.length,
      countAfter,
      duplicates,
      changedDuringExport: countBefore !== null && countBefore !== countAfter,
      ok: duplicates === 0 && docs.length === countAfter,
    };
    reconciliation.push(row);
    await onItem({ kind, name, docs, row });
  };

  for (const c of manifest.collections || []) {
    await runOne('collection', c.name, c.count);
  }
  // Subcollections can themselves contain subcollections; keep going until a
  // full pass discovers no new names.
  const done = new Set();
  for (;;) {
    const pending = [...groupNames].filter((n) => !done.has(n)).sort();
    if (!pending.length) break;
    for (const name of pending) {
      done.add(name);
      await runOne('group', name, groupBefore.has(name) ? groupBefore.get(name) : null);
    }
  }
  return { generatedAt: manifest.generatedAt, reconciliation };
}

// ---------------------------------------------------------------------------
// CSV
// ---------------------------------------------------------------------------

function isTagged(v) {
  return v && typeof v === 'object' && !Array.isArray(v) && typeof v.__type === 'string';
}

// Human-readable form of a tagged Firestore value.
function taggedToText(v) {
  switch (v.__type) {
    case 'timestamp': return v.value || (v.seconds != null ? `@${v.seconds}` : '');
    case 'ref': return v.path || '';
    case 'geopoint': return `${v.latitude},${v.longitude}`;
    case 'bytes': return `[bytes:${(v.base64 || '').length}]`;
    case 'number': case 'bigint': return String(v.value);
    default: return JSON.stringify(v);
  }
}

// Replace tagged values with their readable text all the way down, so JSON
// dumped into a cell is not littered with {__type:...} wrappers.
function untag(v) {
  if (isTagged(v)) return taggedToText(v);
  if (Array.isArray(v)) return v.map(untag);
  if (v && typeof v === 'object') {
    const out = {};
    for (const k of Object.keys(v)) out[k] = untag(v[k]);
    return out;
  }
  return v;
}

// One document -> one flat row. Nested maps become dotted columns down to
// `maxDepth`; anything deeper, and every array, is kept whole as JSON text so
// a bracket keyed by 100 match IDs doesn't become 100 columns.
export function flattenForCsv(data, maxDepth = 2) {
  const out = {};
  const walk = (value, prefix, depth) => {
    if (value === null || value === undefined) { out[prefix] = ''; return; }
    if (isTagged(value)) { out[prefix] = taggedToText(value); return; }
    if (Array.isArray(value)) {
      out[prefix] = value.length ? JSON.stringify(untag(value)) : '';
      return;
    }
    if (typeof value === 'object') {
      const keys = Object.keys(value);
      if (!keys.length) { out[prefix] = ''; return; }
      if (depth >= maxDepth) { out[prefix] = JSON.stringify(untag(value)); return; }
      for (const k of keys) walk(value[k], prefix ? `${prefix}.${k}` : k, depth + 1);
      return;
    }
    out[prefix] = value;
  };
  for (const k of Object.keys(data || {})) walk(data[k], k, 1);
  return out;
}

// A cell that starts with = + - @ (or tab / CR) is run as a formula by Excel
// and Sheets. Names, league titles and house rules are typed by strangers, so
// any such cell gets a leading apostrophe, which spreadsheets show as text.
// Genuine numbers are left alone so negative values still sum. Cells holding
// a semicolon or tab are quoted too: some spreadsheet locales split on those,
// which would otherwise let text after one start a fresh cell.
export function csvCell(v) {
  if (v === null || v === undefined) return '';
  let s;
  if (typeof v === 'number' || typeof v === 'boolean') {
    s = String(v);
  } else {
    s = typeof v === 'string' ? v : JSON.stringify(v);
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  }
  return /[",;\t\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

// Rows -> CSV text. Starts with a UTF-8 byte-order mark so Excel reads
// accented names correctly instead of guessing the wrong encoding.
export function toCsv(columns, rows) {
  const lines = [columns.map(csvCell).join(',')];
  for (const r of rows) lines.push(columns.map((c) => csvCell(r[c])).join(','));
  return `\uFEFF${lines.join('\r\n')}\r\n`;
}

// Generic "every field as a column" sheet for one collection.
export function collectionToCsv(docs) {
  const columns = ['_path', '_id'];
  const seen = new Set(columns);
  const rows = docs.map((d) => {
    const flat = flattenForCsv(d.data);
    const row = { _path: d.path, _id: d.path.split('/').pop() };
    for (const k of Object.keys(flat)) {
      // A real field named _path/_id must not overwrite the identity columns.
      const col = (k === '_path' || k === '_id') ? `field:${k}` : k;
      if (!seen.has(col)) { seen.add(col); columns.push(col); }
      row[col] = flat[k];
    }
    return row;
  });
  return toCsv(columns, rows);
}

// ---------------------------------------------------------------------------
// Curated, human-first reports
// ---------------------------------------------------------------------------

const text = (v) => (isTagged(v) ? taggedToText(v) : (v ?? ''));
const idOf = (d) => d.path.split('/').pop();

export function buildUsersReport(userDocs, leagueDocs) {
  const leagueName = new Map(leagueDocs.map((d) => [idOf(d), d.data?.name || idOf(d)]));
  const columns = ['userId', 'displayName', 'email', 'role', 'createdAt', 'lastLoginAt',
    'country', 'geoCountry', 'geoRegion', 'geoCity', 'leagueCount', 'leagues',
    'walletAddress', 'prizeIneligible', 'contestRulesVersion', 'contestConsentAt'];
  const rows = userDocs.map((d) => {
    const u = d.data || {};
    const leagues = Array.isArray(u.leagues) ? u.leagues : [];
    return {
      userId: idOf(d),
      displayName: u.displayName ?? '',
      email: u.email ?? '',
      role: u.role || 'user',
      createdAt: text(u.createdAt),
      lastLoginAt: text(u.lastLoginAt),
      country: u.country ?? '',
      geoCountry: u.geoCountry ?? '',
      geoRegion: u.geoRegion ?? '',
      geoCity: u.geoCity ?? '',
      leagueCount: leagues.length,
      leagues: leagues.map((id) => leagueName.get(id) || id).join(' | '),
      walletAddress: u.walletAddress ?? '',
      prizeIneligible: u.prizeIneligible === true ? 'yes' : '',
      contestRulesVersion: u.contestConsent?.rulesVersion ?? '',
      contestConsentAt: text(u.contestConsent?.timestamp),
    };
  });
  rows.sort((a, b) => String(a.createdAt).localeCompare(String(b.createdAt)));
  return toCsv(columns, rows);
}

export function buildLeaguesReport(leagueDocs, userDocs) {
  const userName = new Map(userDocs.map((d) => [idOf(d), d.data?.displayName || idOf(d)]));
  const columns = ['leagueId', 'name', 'visibility', 'predictionMode', 'memberCount',
    'createdBy', 'createdByName', 'createdAt', 'status', 'houseRules'];
  const rows = leagueDocs.map((d) => {
    const l = d.data || {};
    const members = Array.isArray(l.members) ? l.members.length : null;
    return {
      leagueId: idOf(d),
      name: l.name ?? '',
      visibility: l.visibility ?? '',
      predictionMode: l.predictionMode ?? '',
      // The members array is the source of truth; memberCount is a counter
      // that has drifted before, so prefer the array when it exists.
      memberCount: members ?? l.memberCount ?? '',
      createdBy: l.createdBy ?? '',
      createdByName: l.createdBy === 'system' ? 'system' : (userName.get(l.createdBy) || ''),
      createdAt: text(l.createdAt),
      status: l.status ?? '',
      houseRules: l.houseRules?.content ?? '',
    };
  });
  rows.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return toCsv(columns, rows);
}

// A date as ISO text. Anything that is not a readable date is passed through
// as it came rather than thrown on: one odd value must not cost the report.
function toIsoOrRaw(v) {
  if (v === null || v === undefined || v === '') return '';
  const d = new Date(v);
  return Number.isNaN(d.getTime()) ? v : d.toISOString();
}

// `boards` is [{ leagueId, leaderboard: [...rows as the live API served them] }].
// Row order is kept exactly as served: that IS the official ranking (points,
// then the published tie-breaks), so rank is simply the position.
export function buildLeaderboardsReport(boards, leagueDocs, userDocs) {
  const league = new Map(leagueDocs.map((d) => [idOf(d), d.data || {}]));
  const email = new Map(userDocs.map((d) => [idOf(d), d.data?.email || '']));
  const columns = ['leagueId', 'leagueName', 'visibility', 'rank', 'displayName', 'userId', 'email',
    'totalScore', 'totalAccuracy', 'hasSubmitted', 'isComplete', 'submittedAt',
    'winnerPick', 'runnerUpPick', 'country'];
  const rows = [];
  const sorted = [...boards].sort((a, b) =>
    String(league.get(a.leagueId)?.name || a.leagueId).localeCompare(String(league.get(b.leagueId)?.name || b.leagueId)));
  for (const b of sorted) {
    const l = league.get(b.leagueId) || {};
    (b.leaderboard || []).forEach((r, i) => {
      rows.push({
        leagueId: b.leagueId,
        leagueName: l.name ?? '',
        visibility: l.visibility ?? '',
        rank: i + 1,
        displayName: r.displayName ?? '',
        userId: r.userId ?? '',
        email: email.get(r.userId) || '',
        totalScore: r.totalScore ?? 0,
        totalAccuracy: r.totalAccuracy ?? 0,
        hasSubmitted: r.hasSubmitted ? 'yes' : 'no',
        isComplete: r.isComplete ? 'yes' : 'no',
        submittedAt: toIsoOrRaw(r.submittedAt),
        winnerPick: typeof r.winner === 'string' ? r.winner : (r.winner?.name ?? r.winner?.team ?? ''),
        runnerUpPick: typeof r.runnerUp === 'string' ? r.runnerUp : (r.runnerUp?.name ?? r.runnerUp?.team ?? ''),
        country: r.country ?? '',
      });
    });
  }
  return toCsv(columns, rows);
}

// ---------------------------------------------------------------------------
// Files, integrity, README
// ---------------------------------------------------------------------------

// Collection names are free-form; keep file names boring and collision-free.
export function safeFileName(name) {
  const cleaned = String(name).replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_');
  return cleaned || '_';
}

export async function sha256Hex(bytes) {
  const digest = await crypto.subtle.digest('SHA-256', bytes);
  return [...new Uint8Array(digest)].map((b) => b.toString(16).padStart(2, '0')).join('');
}

export function buildReadme({ generatedAt, exportedBy, reconciliation, notes = [] }) {
  const total = reconciliation.reduce((n, r) => n + r.exported, 0);
  const bad = reconciliation.filter((r) => !r.ok);
  const lines = [
    'GoalOracle archive',
    '==================',
    '',
    `Created:      ${generatedAt}`,
    `Exported by:  ${exportedBy || 'superadmin'}`,
    `Documents:    ${total} across ${reconciliation.length} collections`,
    `Completeness: ${bad.length === 0 ? 'every collection reconciled against the server count' : `${bad.length} collection(s) did NOT reconcile - see MANIFEST.json`}`,
    '',
    'This file contains personal data (names, email addresses, locations)',
    'and the passcodes of private leagues. Keep it somewhere private and',
    'encrypted. Do not email it or put it in a shared folder.',
    '',
    'What is inside',
    '--------------',
    'reports/   Start here. Spreadsheet files made for reading:',
    '             users.csv               one row per account',
    '             leagues.csv             one row per league',
    '             final-leaderboards.csv  final standings for every Quick Picks',
    '                                     league, in the official ranking order',
    'csv/       Every collection as a spreadsheet, one column per field.',
    '           Long nested values are kept as JSON text inside one cell.',
    'raw/       The complete database, one JSON file per collection. This is',
    '           the restore-grade copy: nothing is summarised or dropped.',
    '           Firestore-only types are tagged, e.g.',
    '             {"__type":"timestamp","value":"2026-06-11T19:00:00.000Z",...}',
    'raw/subcollections/  Nested collections (league members, private league',
    '           data, per-league scores), gathered across all parents. Each',
    '           row keeps its full path so the parent is never ambiguous.',
    'raw/auth-users.json  Sign-in records from Firebase Authentication.',
    'firestore-rules-live.txt  The database security rules that were live',
    '           when this archive was made. Republish these to reopen the',
    '           database if the site is ever restarted.',
    'MANIFEST.json  Counts and a SHA-256 checksum for every file.',
    '',
    'If the database was sealed',
    '-------------------------',
    'Sealing replaces the security rules with "deny everything". The data is',
    'untouched, but the GoalOracle admin page will not open while the seal is',
    'on, because the app itself can no longer read the database. To reopen',
    'it: Firebase console > Firestore Database > Rules, pick the version from',
    'just before the seal in the history, and publish it. The same rules are',
    'in firestore-rules-live.txt here (if this archive was made before the',
    'seal) and in the database at config/archivedFirestoreRules.',
    '',
    'Opening the CSV files',
    '---------------------',
    'Excel, Numbers and Google Sheets all open them directly. Any cell whose',
    "text starts with = + - or @ has a leading apostrophe (') added. That is",
    'deliberate: it stops a spreadsheet from running user-typed text as a',
    'formula. The raw/ JSON files hold the untouched original text.',
    '',
  ];
  if (notes.length) {
    lines.push('Notes from this export run', '--------------------------', ...notes.map((n) => `- ${n}`), '');
  }
  return lines.join('\r\n');
}
