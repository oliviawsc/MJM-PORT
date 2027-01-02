// SheetJS (Excel import / export) is ~900 KB: loaded only when an export or import is used.
var XLSX_SRC = 'https://cdn.jsdelivr.net/npm/xlsx@0.18.5/dist/xlsx.full.min.js';
var _xlsxLoading = null;
function needXLSX() {
    if (window.XLSX) return Promise.resolve();
    if (!_xlsxLoading) _xlsxLoading = new Promise(function (ok, fail) {
        var sc = document.createElement('script');
        sc.src = XLSX_SRC; sc.async = true;
        sc.onload = function () { ok(); };
        sc.onerror = function () { _xlsxLoading = null; alert('Could not load the Excel tools. Check the internet connection and try again.'); fail(new Error('xlsx')); };
        document.head.appendChild(sc);
    });
    return _xlsxLoading;
}

/* -----------------------------------------------------------------
   SUPABASE CLIENT - connection to the cloud database
   ----------------------------------------------------------------- */
const SUPABASE_URL = 'https://pxzvayptwpvuvlenmdwp.supabase.co';
// IMPORTANT: Only the anon/public JWT key is used in the browser.
// The secret key (sb_secret_*) must NEVER be placed here — it is for server-side use only.
const SUPABASE_PUBLISHABLE_KEY = 'sb_publishable_tKap42sXnzGzmVUoLAw4xQ__bkXq8l_';
const supabaseClient = (window.supabase && typeof window.supabase.createClient === 'function')
    ? window.supabase.createClient(SUPABASE_URL, SUPABASE_PUBLISHABLE_KEY)
    : null;
/* -----------------------------------------------------------------
   CROSS-MODULE ROUTING — maps section IDs to their module pages
   ----------------------------------------------------------------- */
var SECTION_MODULE_MAP = {
    'dashboard':     'dashboard.html',
    'transactions':  'transactions.html',
    'summary':       'transactions.html',
    'ledger':        'transactions.html',
    'roundprogress': 'fieldops.html',
    'maintprogress': 'fieldops.html',
    'chemusage':     'fieldops.html',
    'fertrecord':    'records.html',
    'chemrecord':    'records.html',
    'plantrecord':   'records.html',
    'tools':         'tools.html',
    'toolsrecord':   'tools.html',
    'settings':      'settings.html',
    'home':          'index.html',
};


/* Authentication is now handled by Supabase Auth (supabase.auth.signInWithPassword).
   Passwords are never stored in port_users — that table holds only profile data. */

/* -----------------------------------------------------------------
   GLOBAL STATE - Loaded from / persisted to localStorage
   (localStorage is kept as an instant-render cache; Supabase is the
   source of truth and gets synced on every save.)
   ----------------------------------------------------------------- */
// ── Active estate (set after login / estate switch) ───────────────
// All data reads/writes use this to scope localStorage and Supabase.
let activeEstate = '';

/**
 * Returns localStorage key names scoped to the active estate.
 * e.g. "port_items::Ulu Niah Estate"
 */
function getEstateKeys(estate) {
    const e = estate || activeEstate;
    return {
        items:            `port_items::${e}`,
        locations:        `port_locations::${e}`,
        transactions:     `port_transactions::${e}`,
        manuringRounds:   `port_manuring_rounds::${e}`,
        fieldMaintRounds: `port_fieldmaint_rounds::${e}`,
        maintClaims:      `port_maint_claims::${e}`,
        chemIngredients:  `port_chem_ingredients::${e}`,
        rainfallTxns:     `port_rainfall_txns::${e}`,
    };
}

// Keep STORAGE_KEYS for backward-compat reference (table names used for Supabase)
const STORAGE_KEYS = {
    items:            'port_items',
    locations:        'port_locations',
    transactions:     'port_transactions',
    manuringRounds:   'port_manuring_rounds',
    fieldMaintRounds: 'port_fieldmaint_rounds',
    maintClaims:      'port_maint_claims',
    chemIngredients:  'port_chem_ingredients',
    rainfallTxns:     'port_rainfall_txns'
};

// In-memory arrays — always reflect the ACTIVE estate's data
let items            = [];
let locations        = [];
let transactions     = [];
let manuringRounds   = [];
let fieldMaintRounds = [];
let maintClaims      = []; // { id, roundId, roundName, blockName, claimedArea, month }
let chemIngredients  = []; // { id, name, itemId, itemName, unit, maxDosage }
let rainfallTxns     = []; // { id, date, mm, picture, createdAt }
let estateBlocks     = []; // { division, phase, block } from port_estate_blocks
let estateBlocksAll  = []; // blocks of every Estate Info period { project_id, division, phase, block, palm_count }

// Pagination state for Stock Transactions table
let txnPageSize    = 25;
let txnCurrentPage = 1;

// Snapshot of last-known ids per estate+table for Supabase delete sync
const lastKnownIds = {
    port_items:              new Set(),
    port_locations:          new Set(),
    port_transactions:       new Set(),
    port_manuring_rounds:    new Set(),
    port_fieldmaint_rounds:  new Set(),
    port_maint_claims:       new Set(),
    port_chem_ingredients:   new Set(),
    port_rainfall_txns:      new Set()
};

/** Convert ISO date string yyyy-mm-dd to display format dd-mm-yyyy. */
function fmtDate(d) {
    if (!d) return '';
    const p = d.split('-');
    return p.length === 3 ? p[2] + '-' + p[1] + '-' + p[0] : d;
}

/**
 * Load in-memory arrays from localStorage for the given estate.
 * Falls back to [] if nothing stored yet.
 */
function loadEstateData(estate) {
    const keys = getEstateKeys(estate);
    const _parseArr = (k) => { try { const v = JSON.parse(localStorage.getItem(k)); return Array.isArray(v) ? v : []; } catch(e) { return []; } };
    items            = _parseArr(keys.items);
    locations        = _parseArr(keys.locations);
    transactions     = _parseArr(keys.transactions);
    manuringRounds   = _parseArr(keys.manuringRounds);
    fieldMaintRounds = _parseArr(keys.fieldMaintRounds);
    maintClaims      = _parseArr(keys.maintClaims);
    chemIngredients  = _parseArr(keys.chemIngredients);
    rainfallTxns     = _parseArr(keys.rainfallTxns);
    // Refresh id snapshots
    lastKnownIds.port_items              = new Set(items.map(r => r.id));
    lastKnownIds.port_locations          = new Set(locations.map(r => r.id));
    lastKnownIds.port_transactions       = new Set(transactions.map(r => r.id));
    lastKnownIds.port_manuring_rounds    = new Set(manuringRounds.map(r => r.id));
    lastKnownIds.port_fieldmaint_rounds  = new Set(fieldMaintRounds.map(r => r.id));
    lastKnownIds.port_maint_claims       = new Set(maintClaims.map(r => r.id));
    lastKnownIds.port_chem_ingredients   = new Set(chemIngredients.map(r => r.id));
    lastKnownIds.port_rainfall_txns      = new Set(rainfallTxns.map(r => r.id));
    estateBlocks = []; // reset on estate switch; repopulated by loadFromSupabase()
    estateBlocksAll = [];
}

// Show a spinner + disable a save button while an operation is in flight.
function btnLoad(btn, label) {
    if (!btn) return;
    btn.disabled = true;
    btn.dataset.origHtml = btn.innerHTML;
    btn.innerHTML = '<span class="save-spinner"></span>' + (label || 'Saving…');
}
// Restore a save button to its pre-loading state.
function btnDone(btn) {
    if (!btn) return;
    btn.disabled = false;
    if (btn.dataset.origHtml !== undefined) {
        btn.innerHTML = btn.dataset.origHtml;
        delete btn.dataset.origHtml;
    }
}
// Show a ✓ Saved! success state on the button for ~1.2s, then restore.
// Optionally call onDone() after the animation (e.g. to close the form).
// Safe to call even if btnLoad() was never called.
function btnSuccess(btn, onDone) {
    if (!btn) { if (onDone) onDone(); return; }
    if (btn.dataset.origHtml === undefined) btn.dataset.origHtml = btn.innerHTML;
    btn.disabled = true;
    var _prevBg = btn.style.background, _prevColor = btn.style.color;
    btn.innerHTML = '<span style="display:inline-flex;align-items:center;gap:5px;"><svg style="width:14px;height:14px;flex-shrink:0;" viewBox="0 0 20 20" fill="none"><path d="M4 10.5l5 4.5 7-8" stroke="#fff" stroke-width="2.3" stroke-linecap="round" stroke-linejoin="round"/></svg>Saved!</span>';
    btn.style.background = 'linear-gradient(135deg,#16a34a,#166534)';
    btn.style.color      = '#fff';
    btn.style.transform  = 'scale(1.06)';
    btn.style.transition = 'transform 0.17s ease';
    setTimeout(function() { if (btn) btn.style.transform = 'scale(1)'; }, 170);
    setTimeout(function() {
        if (!btn) return;
        btn.style.background = _prevBg;
        btn.style.color      = _prevColor;
        btn.style.transform  = '';
        btn.style.transition = '';
        btnDone(btn);
        if (onDone) onDone();
    }, 1200);
}
// For save operations that complete synchronously (instant localStorage writes),
// btnLoad()+btnDone() back-to-back never gets painted by the browser — JS blocks
// the render until it yields. btnLoadThen() shows the spinner, yields so it
// actually paints, then runs `work` after a short delay so it's visible.
function btnLoadThen(btn, work, label) {
    btnLoad(btn, label);
    setTimeout(work, 300);
}

// Browser copy of the data (offline use). Browsers allow only ~5 MB per site, shared
// with every app on the same address; when it is full, copies of the OTHER locations
// are dropped and the write is tried again. If it still does not fit, the copy is
// skipped: the data is already on screen (and in Supabase), so the page keeps working.
function cacheSet(key, value) {
    try { localStorage.setItem(key, value); return true; } catch (e) {}
    try {
        var cur = '::' + (typeof activeEstate !== 'undefined' ? activeEstate : '');
        var drop = [];
        for (var i = 0; i < localStorage.length; i++) {
            var k = localStorage.key(i);
            if (k && k.indexOf('::') > 0 && k.slice(-cur.length) !== cur && k !== SYNC_QUEUE_KEY) drop.push(k);
        }
        // never drop a location's copy that still has changes waiting to be sent
        var waiting = {};
        try { (JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY)) || []).forEach(function (q) { waiting[q.key + '::' + q.estate] = 1; }); } catch (e2) {}
        drop.filter(function (k) { return !waiting[k]; }).forEach(function (k) { localStorage.removeItem(k); });
        localStorage.setItem(key, value);
        return true;
    } catch (e3) {
        console.warn('[cache] browser storage full, not keeping a copy of', key);
        return false;
    }
}

// Persist a key back to localStorage AND sync to Supabase.
function save(key, data) {
    // Guard: never write to a key scoped to an empty estate
    if (!activeEstate) {
        alert((I18N[currentLang] || I18N['en']).alert_select_estate || 'Please select an Estate before saving data.');
        return;
    }
    // key is a STORAGE_KEYS value (table name); scope it to active estate
    const estateKey = `${key}::${activeEstate}`;
    cacheSet(estateKey, JSON.stringify(data));
    syncToSupabase(key, data);
}

// ── Offline sync queue ──────────────────────────────────────────────
// When a Supabase write fails because the device is offline, we save the
// (key, estate) pair to a persistent queue in localStorage.  When the
// browser fires the `online` event we drain the queue, reading the
// latest localStorage snapshot for each key and pushing it to Supabase.

const SYNC_QUEUE_KEY = 'opp_sync_queue';

function _loadSyncQueue() {
    try { return JSON.parse(localStorage.getItem(SYNC_QUEUE_KEY)) || []; } catch (_e) { return []; }
}
function _saveSyncQueue(q) {
    try { localStorage.setItem(SYNC_QUEUE_KEY, JSON.stringify(q)); } catch (_e) {}
}

// why: 'offline' (no internet), 'signin' (the sign-in has ended) or 'error' (the
// server refused for another reason: its own error message is already shown)
function _queueSync(key, estate, why) {
    const q = _loadSyncQueue();
    if (!q.find(e => e.key === key && e.estate === estate)) {
        q.push({ key, estate });
        _saveSyncQueue(q);
    }
    if (why === 'signin') showSignInEnded();
    else if (why !== 'error') showSyncQueued();
}

/* ── The sign-in behind the database ─────────────────────────────
   Without it the database refuses every save ("permission denied"). That is not
   being offline: the changes stay on this device and are saved once the person
   signs in again from MJM Intranet (loadFromSupabase sends them first). */
let _lastFailWasSignIn = false;
function _isSignInError(err) {
    if (!err) return false;
    const msg = String(err.message || err.msg || err);
    return err.code === '42501' || err.code === 'PGRST301' || err.code === 'PGRST303' || err.status === 401 ||
        /permission denied|jwt|not authorized|unauthorized|row-level security/i.test(msg);
}
async function _hasSignIn() {
    try {
        const { data } = await supabaseClient.auth.getSession();
        return !!(data && data.session);
    } catch (_e) { return true; } // could not check (network): let the save try and say what happened
}
function showSignInEnded() {
    const q = document.getElementById('syncQueuedToast'); if (q) q.remove();
    if (document.getElementById('signInEndedBar')) return;
    const n = _loadSyncQueue().length;
    const bar = document.createElement('div');
    bar.id = 'signInEndedBar';
    bar.style.cssText = 'position:fixed;top:16px;right:16px;z-index:10000;max-width:380px;background:#7f1d1d;color:#fff;font-size:13px;line-height:1.45;padding:12px 14px;border-radius:10px;box-shadow:0 6px 18px rgba(0,0,0,.3);';
    bar.innerHTML = '<div style="font-weight:700;margin-bottom:4px;">🔒 Your sign-in has ended</div>' +
        '<div>' + (n ? 'Your changes were <b>not saved to the server yet</b>. They are kept on this device and will be saved after you sign in again.' : 'Please sign in again to keep working.') + '</div>' +
        '<div style="margin-top:10px;display:flex;gap:8px;justify-content:flex-end;">' +
        '<button type="button" id="signInEndedLater" style="background:transparent;color:#fecaca;border:1px solid #fca5a5;border-radius:6px;padding:4px 10px;font-weight:600;cursor:pointer;">Later</button>' +
        '<button type="button" id="signInEndedGo" style="background:#fff;color:#7f1d1d;border:0;border-radius:6px;padding:4px 12px;font-weight:700;cursor:pointer;">Sign in again</button></div>';
    document.body.appendChild(bar);
    bar.querySelector('#signInEndedLater').onclick = () => bar.remove();
    // the queue and the changes on this device are kept: they are sent after the new sign-in
    bar.querySelector('#signInEndedGo').onclick = () => { clearSession(); window.location.href = 'https://mjm.opispro.com/'; };
}

let _drainInProgress = false;

async function drainSyncQueue(opts) {
    if (_drainInProgress) return;
    if (_loadSyncQueue().length === 0) return;
    if (navigator.onLine && !(await _hasSignIn())) { showSignInEnded(); return; }

    _drainInProgress = true;
    // Three attempts: immediately, then after 4 s, then after 10 s.
    // This handles the common case where the browser fires 'online' a
    // second or two before the network is stable enough for Supabase.
    const retryDelays = opts && opts.once ? [0] : [0, 4000, 10000];
    try {
        for (let attempt = 0; attempt < retryDelays.length; attempt++) {
            if (retryDelays[attempt] > 0) {
                await new Promise(r => setTimeout(r, retryDelays[attempt]));
            }
            if (!navigator.onLine) return; // went offline again — wait for next 'online' event

            const current = _loadSyncQueue();
            if (current.length === 0) return; // already cleared (e.g. another tab)

            const remaining = [];
            let signInEnded = false;
            for (const entry of current) {
                const estateKey = `${entry.key}::${entry.estate}`;
                let data;
                try { data = JSON.parse(localStorage.getItem(estateKey)) || []; } catch (_e) { data = []; }
                const ok = await _executeSyncForEstate(entry.key, entry.estate, data);
                if (!ok) { remaining.push(entry); if (_lastFailWasSignIn) signInEnded = true; }
            }
            _saveSyncQueue(remaining);
            if (signInEnded) { showSignInEnded(); return; } // retrying cannot help until a new sign-in

            if (remaining.length === 0) {
                const bar = document.getElementById('signInEndedBar'); if (bar) bar.remove();
                showSyncSuccess('Your saved changes have been sent to the server.');
                return;
            }
            // Some failed — loop back and retry after delay
        }
        // All attempts exhausted
        const final = _loadSyncQueue();
        if (final.length > 0) {
            showSyncError(`${final.length} pending item(s) could not sync. Will retry next time you come online.`);
        }
    } finally {
        _drainInProgress = false;
    }
}

/* ── record photos saved to Supabase ─────────────────────────────
   A photo is shrunk (800 px, like rainfall) and kept on the phone as a data URL until the
   next sync. The sync uploads it to Storage (bucket port-photos) and saves the photo
   links on the record with its own update, so the bulk upsert of the other fields never
   touches (or wipes) photos. Stock records keep up to 5 photos in `pictures`; `picture`
   is the first one, which Plantation Operation shows. Rainfall records have 1 (`picture`).
   A record whose photos changed on this phone carries _photoSync until they are sent. */
const PHOTO_BUCKET = 'port-photos';
const MAX_PHOTOS   = 5;
function _photoIsData(u) { return typeof u === 'string' && u.indexOf('data:') === 0; }
function _photoRecordPhotos(r) {
    if (!r) return [];
    if (Array.isArray(r.pictures) && r.pictures.length) return r.pictures.filter(Boolean);
    return r.picture ? [r.picture] : [];
}
async function _photoUploadPhoto(dataUrl, estate, table, id) {
    const blob = await (await fetch(dataUrl)).blob();
    const rnd  = (window.crypto && crypto.randomUUID) ? crypto.randomUUID() : (Date.now() + '-' + Math.random().toString(36).slice(2));
    const path = table + '/' + String(estate || 'estate').replace(/[^A-Za-z0-9_-]+/g, '_') + '/' + id + '-' + rnd + '.jpg';
    const up = await supabaseClient.storage.from(PHOTO_BUCKET).upload(path, blob, { contentType: blob.type || 'image/jpeg', upsert: false });
    if (up.error) throw up.error;
    return supabaseClient.storage.from(PHOTO_BUCKET).getPublicUrl(path).data.publicUrl;
}
async function _photoSyncPhotos(table, estate, data) {
    if (table !== 'port_transactions' && table !== 'port_rainfall_txns') return true;
    const multi = table === 'port_transactions';
    const todo = (data || []).filter(r => r && (r._photoSync || _photoRecordPhotos(r).some(_photoIsData)));
    if (!todo.length) return true;
    const uploaded = new Map(); // one stock-out over several blocks shares its photos: upload each once
    let ok = true;
    for (const r of todo) {
        try {
            const urls = [];
            for (const u of _photoRecordPhotos(r).slice(0, multi ? MAX_PHOTOS : 1)) {
                if (!_photoIsData(u)) { urls.push(u); continue; }
                if (!uploaded.has(u)) uploaded.set(u, await _photoUploadPhoto(u, estate, table, r.id));
                urls.push(uploaded.get(u));
            }
            const patch = multi ? { picture: urls[0] || null, pictures: urls.length ? urls : null } : { picture: urls[0] || null };
            Object.assign(r, patch); r._photoSync = true; // links kept even if the save below fails: no second upload
            const res = await supabaseClient.from(table).update(patch).eq('id', r.id);
            if (res.error) throw res.error;
            delete r._photoSync;
        } catch (e) { ok = false; console.error('[Photos] ' + table + ' ' + r.id, e); }
    }
    try { cacheSet(table + '::' + estate, JSON.stringify(data)); } catch (e) {}
    // The drain path syncs a copy read from the phone: bring the links into the open estate's list too
    if (estate === activeEstate) {
        const live = multi ? transactions : rainfallTxns;
        if (live !== data) todo.forEach(r => {
            const m = live.find(x => String(x.id) === String(r.id));
            if (m) { m.picture = r.picture; if (multi) m.pictures = r.pictures; if (r._photoSync) m._photoSync = true; else delete m._photoSync; }
        });
    }
    if (!ok && navigator.onLine) showSyncError('Some photos could not be uploaded yet. They will be sent at the next sync.');
    return ok;
}
// Records loaded from Supabase: keep photos this phone has not sent yet (or never could)
function _photoKeepLocalPhotos(sbRows, localRows) {
    const byId = new Map((localRows || []).map(r => [String(r.id), r]));
    let pending = false;
    (sbRows || []).forEach(r => {
        const l = byId.get(String(r.id));
        if (!l) return;
        const lp = _photoRecordPhotos(l);
        if (l._photoSync || (lp.some(_photoIsData) && !_photoRecordPhotos(r).length)) {
            r.picture = l.picture || null;
            if (l.pictures !== undefined) r.pictures = l.pictures;
            r._photoSync = true; pending = true;
        }
    });
    return pending;
}

// Internal: attempt one sync for a given estate (may differ from activeEstate
// when draining the queue after an estate switch).
async function _executeSyncForEstate(key, estate, data) {
    const table = key;
    _lastFailWasSignIn = false;
    try {
        const currentIds  = new Set(data.map(r => r.id));
        const previousIds = lastKnownIds[table] || new Set();
        const removedIds  = [...previousIds].filter(id => !currentIds.has(id));

        if (removedIds.length > 0) {
            const { error: delErr } = await supabaseClient
                .from(table).delete().in('id', removedIds);
            if (delErr) {
                if (!navigator.onLine) return false;
                if (_isSignInError(delErr)) { _lastFailWasSignIn = true; return false; }
                console.error(`[Supabase] delete ${table}`, delErr);
                showSyncError(`Delete failed on ${table}: ${delErr.message}`);
                return false;
            }
        }

        if (data.length > 0) {
            const _syncCoId = (loadSession() || {}).company_id || null;
            const tagged = data.map(r => {
                const rec = { ...r, estate };
                delete rec.picture;
                delete rec.pictures;       // photos are sent separately (_photoSyncPhotos)
                delete rec._photoSync;
                // Never send back the "last changed" time loaded with the row: the database skips
                // a row whose updated_at is older than the saved one (port_keep_newer_row), and this
                // page sends the whole estate on every save, so the second save would be dropped.
                // Without it the database stamps now() and the save always goes through.
                delete rec.updated_at;
                if (rec.created_at == null) delete rec.created_at;
                if (_syncCoId) rec.company_id = _syncCoId;
                return rec;
            });
            // defaultToNull:false — in a bulk upsert, a column missing from some rows
            // (e.g. `active` on a newly added item) must take the DB default, not NULL,
            // or NOT NULL columns reject the whole batch.
            const { error: upErr } = await supabaseClient
                .from(table).upsert(tagged, { onConflict: 'id', defaultToNull: false });
            if (upErr) {
                if (!navigator.onLine) return false;
                if (_isSignInError(upErr)) { _lastFailWasSignIn = true; return false; }
                console.error(`[Supabase] upsert ${table}`, upErr);
                showSyncError(`Save failed on ${table}: ${upErr.message}`);
                return false;
            }
        }

        lastKnownIds[table] = currentIds;
        // photos go up on their own — uploaded to Storage, then their links saved on each record
        if (!(await _photoSyncPhotos(table, estate, data))) return false;
        return true;
    } catch (err) {
        if (!navigator.onLine) return false;
        console.error(`[Supabase] sync error for ${table}`, err);
        showSyncError(`Sync error on ${table}: ${err.message || err}`);
        return false;
    }
}

// Push the current array for `key` into the matching Supabase table:
//   - upsert every row currently in `data` (tagged with activeEstate)
//   - delete rows whose ids existed before but are no longer in `data`
//   - if offline or network fails, queue the operation for retry on reconnect
async function syncToSupabase(key, data) {
    if (!activeEstate) return;

    // Immediately queue without attempting if we know we're offline
    if (!navigator.onLine) {
        _queueSync(key, activeEstate, 'offline');
        return;
    }

    // No sign-in: the database would refuse. Keep the change for after the new sign-in.
    if (!(await _hasSignIn())) {
        _queueSync(key, activeEstate, 'signin');
        return;
    }

    const ok = await _executeSyncForEstate(key, activeEstate, data);
    if (!ok) {
        // keep it for a retry, and say why it was not saved
        _queueSync(key, activeEstate, _lastFailWasSignIn ? 'signin' : (navigator.onLine ? 'error' : 'offline'));
    }
}

// Manual sync triggered by user pressing the "Sync Now" button.
// Pushes ALL data arrays for the current estate to Supabase, then drains the queue.
async function manualSyncNow() {
    const btn = document.getElementById('syncNowBtn');
    if (btn) { btn.disabled = true; btn.textContent = '⏳ Syncing…'; }
    try {
        if (!navigator.onLine) {
            showSyncError('Device is offline — cannot sync right now.');
            return;
        }
        if (!activeEstate) {
            showSyncError('No estate selected — please select an estate first.');
            return;
        }
        // Push every table for the active estate
        const keyDataPairs = [
            [STORAGE_KEYS.transactions,    transactions],
            [STORAGE_KEYS.items,           items],
            [STORAGE_KEYS.locations,       locations],
            [STORAGE_KEYS.manuringRounds,  manuringRounds],
            [STORAGE_KEYS.fieldMaintRounds,fieldMaintRounds],
            [STORAGE_KEYS.maintClaims,     maintClaims],
            [STORAGE_KEYS.chemIngredients, chemIngredients],
            [STORAGE_KEYS.rainfallTxns,    rainfallTxns],
        ];
        let anyFailed = false;
        for (const [key, data] of keyDataPairs) {
            const ok = await _executeSyncForEstate(key, activeEstate, data);
            if (!ok) anyFailed = true;
        }
        // Also drain queued items for other estates / keys
        await drainSyncQueue();
        if (!anyFailed) {
            showSyncSuccess('All data has been synced to the server.');
        } else {
            showSyncError('Some data could not be synced — check your connection and try again.');
        }
    } finally {
        if (btn) { btn.disabled = false; btn.textContent = '☁️ Sync Now'; }
    }
}

// Drain the queue whenever the browser reports it is back online.
// A 2-second delay lets the connection stabilise before we hit Supabase.
window.addEventListener('online', () => {
    setTimeout(() => drainSyncQueue(), 2000);
});

/** Show a non-blocking red toast at the top-right when a Supabase sync fails */
function showSyncError(msg) {
    _showToast('⚠️ Sync Error: ' + msg, '#dc2626', 8000);
}

/** Show a yellow toast when data is queued for later sync */
function showSyncQueued() {
    // Avoid stacking multiple identical toasts
    if (document.getElementById('syncQueuedToast')) return;
    const t = _showToast('📶 Offline — data saved locally and will sync when reconnected.', '#b45309', 0);
    if (t) t.id = 'syncQueuedToast';
}

/** Show a green toast when queued data successfully syncs */
function showSyncSuccess(msg) {
    const old = document.getElementById('syncQueuedToast');
    if (old) old.remove();
    _showToast('✅ ' + msg, '#166534', 6000);
}

function _showToast(msg, bg, autoDismissMs) {
    const toast = document.createElement('div');
    toast.textContent = msg;
    toast.style.cssText = [
        'position:fixed', 'top:16px', 'right:16px', 'z-index:9999',
        `background:${bg}`, 'color:#fff', 'font-size:13px', 'font-weight:600',
        'padding:10px 16px', 'border-radius:8px', 'box-shadow:0 4px 12px rgba(0,0,0,.3)',
        'max-width:360px', 'line-height:1.4', 'cursor:pointer'
    ].join(';');
    toast.title = 'Click to dismiss';
    toast.onclick = () => toast.remove();
    document.body.appendChild(toast);
    if (autoDismissMs > 0) setTimeout(() => toast.remove(), autoDismissMs);
    return toast;
}

// Pull the full dataset down from Supabase on boot, replacing in-memory
// arrays and refreshing the UI.  localStorage cache is left in place so
// the app shows something instantly while this runs.
function _showDashLoadingSpinner() {
    ['chartFertilizerEmpty','chartChemicalEmpty','chartSeedlingEmpty'].forEach(function(id) {
        var el = document.getElementById(id);
        if (!el) return;
        el.dataset.origText = el.dataset.origText || el.innerHTML;
        el.innerHTML = '<span style="display:inline-flex;align-items:center;gap:8px;">' +
            '<svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" style="animation:saveBtnSpin .9s linear infinite;flex-shrink:0;">' +
            '<path d="M12 2v4M12 18v4M4.93 4.93l2.83 2.83M16.24 16.24l2.83 2.83M2 12h4M18 12h4M4.93 19.07l2.83-2.83M16.24 7.76l2.83-2.83"/></svg>' +
            '<span data-i18n="loading_data">Loading data…</span></span>';
        el.classList.remove('hidden');
    });
    ['chartFertilizerWrap','chartChemicalWrap','chartSeedlingWrap'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.style.display = 'none';
    });
}

function _hideDashLoadingSpinner() {
    ['chartFertilizerEmpty','chartChemicalEmpty','chartSeedlingEmpty'].forEach(function(id) {
        var el = document.getElementById(id);
        if (!el) return;
        if (el.dataset.origText !== undefined) {
            el.innerHTML = el.dataset.origText;
            delete el.dataset.origText;
        }
        // Do NOT re-add 'hidden' here. buildCategoryChart (called in refreshAll,
        // which runs before this finally-block) owns the visibility of these
        // elements. Re-adding 'hidden' would erase the empty-state that
        // buildCategoryChart just made visible for categories with no stock.
    });
}

function _showSyncBanner() {
    var el = document.getElementById('stockSyncBanner');
    if (!el) return;
    var txt = el.querySelector('span[data-sync-text]') || el.querySelector('span');
    if (txt) txt.textContent = 'Syncing latest data from server…';
    var sp = el.querySelector('.sync-spinner');
    if (sp) sp.style.display = '';
    el.classList.remove('hidden');
}

function _hideSyncBanner(txnCount, errMsg) {
    var el = document.getElementById('stockSyncBanner');
    if (!el) return;
    var txt = el.querySelector('span[data-sync-text]') || el.querySelector('span');
    var sp = el.querySelector('.sync-spinner');
    if (sp) sp.style.display = 'none';
    if (errMsg) {
        var isPermErr = /permission denied/i.test(errMsg);
        if (txt) txt.textContent = isPermErr
            ? 'Session expired — please log out and log back in to load latest data.'
            : 'Sync error: ' + errMsg;
        el.style.background = '#FEF2F2';
        el.style.borderColor = '#FECACA';
        el.style.color = '#B91C1C';
        // Keep visible until dismissed if it needs action
        if (isPermErr) {
            var dismiss = el.querySelector('.sync-dismiss-btn');
            if (dismiss) dismiss.style.display = '';
        } else {
            setTimeout(function() { el.classList.add('hidden'); el.style = ''; }, 15000);
        }
    } else if (typeof txnCount === 'number') {
        if (txt) txt.textContent = 'Synced — ' + txnCount + ' records loaded';
        setTimeout(function() { el.classList.add('hidden'); }, 15000);
    } else {
        el.classList.add('hidden');
    }
}

/* Blocks of the estate's CURRENT Estate Info period only.
   Estate Info keeps history: port_estate_projects has one 'current' project per location and
   older 'archived' ones, each with its own set of port_estate_blocks (project_id). Reading by
   estate alone returns every period (each block repeated, palms / area multiplied).
   No current project (data from before projects existed) → the blocks with no project.
   Blocks of archived projects are never returned. */
async function loadCurrentEstateBlocks(client, estate, columns) {
    const pr = await client.from('port_estate_projects').select('id').eq('estate', estate).eq('status', 'current')
        .order('created_at', { ascending: false }).order('id', { ascending: false }).limit(1);
    if (pr.error) return { data: null, error: pr.error };
    let q = client.from('port_estate_blocks').select(columns).eq('estate', estate);
    q = (pr.data && pr.data.length) ? q.eq('project_id', pr.data[0].id) : q.is('project_id', null);
    return q.order('division').order('phase').order('block');
}

// Supabase returns at most 1,000 rows per request. Read every page, so an estate
// with more than 1,000 records (e.g. a year of stock transactions) loads in full.
// The first page alone; when it is full, the next pages are read 4 at a time
// (at the same time) instead of one after another.
async function _selectAll(makeQuery, pageSize = 1000, batch = 4) {
    const page = (from) => makeQuery().order('id').range(from, from + pageSize - 1);
    const first = await page(0);
    if (first.error) return { data: null, error: first.error };
    const all = first.data ? first.data.slice() : [];
    if (!first.data || first.data.length < pageSize) return { data: all, error: null };
    for (let from = pageSize; ; from += pageSize * batch) {
        const res = await Promise.all(Array.from({ length: batch }, (_, i) => page(from + i * pageSize)));
        for (const r of res) {
            if (r.error) return { data: null, error: r.error };
            if (r.data) all.push(...r.data);
            if (!r.data || r.data.length < pageSize) return { data: all, error: null };
        }
    }
}

// Each call gets a sequence number. If the user switches estate while a load is
// still in flight, the older response is discarded instead of overwriting the
// newly selected estate's data (and its localStorage cache) with the old estate's.
let _loadSeq = 0;
let _txnsSyncErr = null;
async function loadFromSupabase() {
    if (!activeEstate) return;
    _txnsSyncErr = null;
    // Ensure the Supabase auth session is fresh before making queries.
    // getSession() auto-refreshes an expired access token using the refresh token.
    // If the session is completely gone (expired refresh token), queries would run
    // as anon and fail — we detect that and skip the fetch.
    try {
        const { data: { session: _sbSess } } = await supabaseClient.auth.getSession();
        console.log('[loadFromSupabase] estate:', activeEstate, '| auth session:', _sbSess ? 'ok' : 'MISSING');
        if (!_sbSess) {
            // Session is gone — show the banner manually since the normal flow hasn't started yet
            _showSyncBanner();
            _hideSyncBanner(undefined, 'permission denied');
            showSignInEnded();
            return;
        }
        // Changes kept on this device while the sign-in was gone: send them first,
        // or the server's copy loaded below would replace them on this device
        if (navigator.onLine && _loadSyncQueue().length) await drainSyncQueue({ once: true });
    } catch (_se) { /* network error — proceed anyway, query will surface a real error */ }
    const _seq = ++_loadSeq;
    const _estAtStart = activeEstate;
    _showDashLoadingSpinner();
    _showSyncBanner();
    try {
        const [itemsRes, locsRes, txnsRes, roundsRes,
               fmRoundsRes, claimsRes, chemRes, rainfallRes, estBlocksRes, allBlocksRes] = await Promise.all([
            supabaseClient.from('port_items').select('*').eq('estate', activeEstate),
            supabaseClient.from('port_locations').select('*').eq('estate', activeEstate),
            _selectAll(() => supabaseClient.from('port_transactions').select('*').eq('estate', activeEstate)),
            supabaseClient.from('port_manuring_rounds').select('*').eq('estate', activeEstate),
            supabaseClient.from('port_fieldmaint_rounds').select('*').eq('estate', activeEstate),
            _selectAll(() => supabaseClient.from('port_maint_claims').select('*').eq('estate', activeEstate)),
            supabaseClient.from('port_chem_ingredients').select('*').eq('estate', activeEstate),
            _selectAll(() => supabaseClient.from('port_rainfall_txns').select('*').eq('estate', activeEstate)),
            loadCurrentEstateBlocks(supabaseClient, activeEstate, 'division,phase,block,palm_count,area_ha,sort_order'), // current Estate Info period only
            _selectAll(() => supabaseClient.from('port_estate_blocks').select('project_id,division,phase,block,palm_count,area_ha').eq('estate', activeEstate)) // palms/area for rounds planned on an older Estate Info
        ]);

        // Stale response: a newer load started or the estate changed meanwhile — drop it.
        if (_seq !== _loadSeq || activeEstate !== _estAtStart) {
            console.warn('[Supabase] discarded stale load for', _estAtStart);
            return;
        }

        if (itemsRes.error)    console.error('[Supabase] load items',          itemsRes.error);
        if (locsRes.error)     console.error('[Supabase] load locations',      locsRes.error);
        if (txnsRes.error) { console.error('[Supabase] load transactions', txnsRes.error); _txnsSyncErr = (txnsRes.error.message || String(txnsRes.error)); }
        if (roundsRes.error)   console.error('[Supabase] load manuring_rounds',roundsRes.error);
        if (fmRoundsRes.error) console.error('[Supabase] load fm_rounds',      fmRoundsRes.error);
        if (claimsRes.error)   console.error('[Supabase] load maint_claims',   claimsRes.error);
        if (chemRes.error)     console.error('[Supabase] load chem_ingr',      chemRes.error);
        if (rainfallRes.error)   console.error('[Supabase] load rainfall_txns',  rainfallRes.error);
        if (estBlocksRes.error)  console.error('[Supabase] load estate_blocks',  estBlocksRes.error);

        if (!itemsRes.error  && itemsRes.data  !== null) items            = itemsRes.data;
        if (!locsRes.error   && locsRes.data   !== null) locations        = locsRes.data;
        if (!txnsRes.error   && txnsRes.data   !== null) {
            const sbTxns    = txnsRes.data;
            console.log('[Supabase] transactions fetched from server:', sbTxns.length, 'estate:', activeEstate);
            const prevKnown = lastKnownIds.port_transactions; // ids known at last sync
            const localIds  = new Set(transactions.map(r => String(r.id)));
            // Tombstone: ids deleted locally that may not yet be deleted in Supabase
            let tombstoneIds = new Set();
            try {
                const tKey = `opp_deleted_txn_ids::${activeEstate}`;
                tombstoneIds = new Set((JSON.parse(localStorage.getItem(tKey)) || []).map(String));
            } catch(e) {}
            // Filter out records that were locally deleted
            const filtered  = sbTxns.filter(r => {
                if (tombstoneIds.has(String(r.id))) return false; // in tombstone — pending delete
                if (prevKnown.has(r.id) && !localIds.has(String(r.id))) return false; // locally deleted
                return true;
            });
            // Re-issue Supabase deletes for any tombstoned ids still present in Supabase
            if (tombstoneIds.size > 0) {
                const stillInSb = sbTxns.filter(r => tombstoneIds.has(String(r.id))).map(r => r.id);
                if (stillInSb.length > 0 && typeof supabaseClient !== 'undefined') {
                    supabaseClient.from('port_transactions').delete().in('id', stillInSb)
                        .then(function(res) {
                            if (res && !res.error) {
                                try {
                                    const tKey2 = `opp_deleted_txn_ids::${activeEstate}`;
                                    const remaining = (JSON.parse(localStorage.getItem(tKey2)) || [])
                                        .filter(sid => !stillInSb.map(String).includes(String(sid)));
                                    localStorage.setItem(tKey2, JSON.stringify(remaining));
                                } catch(e) {}
                            }
                        });
                }
            }
            // Keep locally-added records not yet pushed to Supabase.
            // Exclude tombstoned ids and records that were previously known in Supabase
            // (prevKnown): if a record was once confirmed in Supabase but is now absent,
            // it was deleted remotely (e.g. by superadmin) — never re-push it.
            const sbIds        = new Set(sbTxns.map(r => String(r.id)));
            const localUnsynced = transactions.filter(r =>
                !sbIds.has(String(r.id)) &&
                !tombstoneIds.has(String(r.id)) &&
                !prevKnown.has(r.id)   // not previously confirmed in Supabase = truly new local
            );
            const _photoPend = _photoKeepLocalPhotos(filtered, transactions); // photos not sent yet
            transactions = [...filtered, ...localUnsynced];
            console.log('[Supabase] transactions after merge:', transactions.length,
                '(from server:', filtered.length, '+ local-only:', localUnsynced.length,
                ', tombstoned:', tombstoneIds.size, ')');
            // Update lastKnownIds to reflect what is actually in Supabase now
            lastKnownIds.port_transactions = new Set(transactions.map(r => r.id));
            // Persist updated transactions to localStorage so stale remote-deleted records
            // don't survive the next page load on this device.
            if (activeEstate) {
                try {
                    const _estKey = getEstateKeys(activeEstate);
                    cacheSet(_estKey.transactions, JSON.stringify(transactions));
                } catch(e) {}
            }
            if (localUnsynced.length > 0 || _photoPend) syncToSupabase(STORAGE_KEYS.transactions, transactions);
        }
        if (!roundsRes.error && roundsRes.data !== null) manuringRounds   = roundsRes.data;
        if (!fmRoundsRes.error && fmRoundsRes.data !== null) fieldMaintRounds = fmRoundsRes.data;
        if (!claimsRes.error && claimsRes.data !== null) maintClaims      = claimsRes.data;
        if (!chemRes.error   && chemRes.data   !== null) chemIngredients  = chemRes.data;
        if (!rainfallRes.error && rainfallRes.data !== null) {
            const sbRf = rainfallRes.data;
            // Merge: find any locally-saved records that never made it to Supabase
            // (e.g. records saved before Supabase sync was added) and push them up.
            const keys0 = getEstateKeys(activeEstate);
            const localRf = JSON.parse(localStorage.getItem(keys0.rainfallTxns)) || [];
            const _photoRfPend = _photoKeepLocalPhotos(sbRf, localRf); // photos not sent yet
            const sbIds = new Set(sbRf.map(r => String(r.id)));
            const unsynced = localRf.filter(r => !sbIds.has(String(r.id)));
            let merged = unsynced.length > 0 ? [...sbRf, ...unsynced] : sbRf;
            // Deduplicate by date: keep the record with the highest id per date
            const byDate = {};
            merged.forEach(r => {
                const key = r.date || '';
                if (!byDate[key] || r.id > byDate[key].id) byDate[key] = r;
            });
            const deduped = Object.values(byDate);
            const hadDuplicates = deduped.length < merged.length;
            rainfallTxns = deduped.sort((a, b) => (b.date || '').localeCompare(a.date || ''));
            if (unsynced.length > 0 || hadDuplicates || _photoRfPend) {
                // Push cleaned data back to Supabase (removes duplicates + adds unsynced; unsent photos)
                syncToSupabase(STORAGE_KEYS.rainfallTxns, rainfallTxns);
            }
        }
        if (!estBlocksRes.error && estBlocksRes.data !== null) estateBlocks = estBlocksRes.data;
        if (!allBlocksRes.error && allBlocksRes.data !== null) estateBlocksAll = allBlocksRes.data;

        // Cache all tables with estate-scoped localStorage keys
        const keys = getEstateKeys(activeEstate);
        cacheSet(keys.items,            JSON.stringify(items));
        cacheSet(keys.locations,        JSON.stringify(locations));
        cacheSet(keys.transactions,     JSON.stringify(transactions));
        cacheSet(keys.manuringRounds,   JSON.stringify(manuringRounds));
        cacheSet(keys.fieldMaintRounds, JSON.stringify(fieldMaintRounds));
        cacheSet(keys.maintClaims,      JSON.stringify(maintClaims));
        cacheSet(keys.chemIngredients,  JSON.stringify(chemIngredients));
        cacheSet(keys.rainfallTxns,     JSON.stringify(rainfallTxns));

        // Refresh lastKnownIds snapshots for all tables
        lastKnownIds.port_items              = new Set(items.map(r => r.id));
        lastKnownIds.port_locations          = new Set(locations.map(r => r.id));
        lastKnownIds.port_transactions       = new Set(transactions.map(r => r.id));
        lastKnownIds.port_manuring_rounds    = new Set(manuringRounds.map(r => r.id));
        lastKnownIds.port_fieldmaint_rounds  = new Set(fieldMaintRounds.map(r => r.id));
        lastKnownIds.port_maint_claims       = new Set(maintClaims.map(r => r.id));
        lastKnownIds.port_chem_ingredients   = new Set(chemIngredients.map(r => r.id));
        lastKnownIds.port_rainfall_txns      = new Set(rainfallTxns.map(r => r.id));

        try { refreshAll(); } catch (_e) { console.error('[refreshAll in loadFromSupabase]', _e); }
        renderManuringRounds();
        renderManuringHistory();
        renderRoundProgress();
        renderFieldMaintRounds();
        renderMaintProgressDropdowns();
        renderCiTable();
        renderMaintProgressTables();
        renderManuringPctChart();
        renderMaintPctTracker();
        renderChemUsageTracker();
        renderRainfallChart();
        // Re-render the management report if it is currently open, so live round
        // dosage data (kgPerPalm) is available for Sasaran / Pencapaian computation.

        // Silently refresh the current user's own permissions from Supabase.
        // This ensures that if an admin changes this user's access while they
        // are logged in, the nav updates without requiring a re-login.
        const _liveSession = loadSession();
        if (_liveSession && _liveSession.role !== 'superadmin' && _liveSession.email) {
            try {
                // Access is per company (PORT → User Access): read this person's row for the
                // company open now; only without one does their general access apply.
                // (Locations stay as they are: they come from the Intranet for the company.)
                const _fresh = await fetchMyCompanyAccess(_liveSession);
                if (_fresh) {
                    const _permsBefore = JSON.stringify(_liveSession.permissions);
                    const _permsAfter  = JSON.stringify(_fresh.permissions);
                    if (_permsBefore !== _permsAfter || _liveSession.role !== _fresh.role) {
                        const _refreshed = { ..._liveSession, permissions: _fresh.permissions, role: _fresh.role };
                        if (_fresh.name) _refreshed.name = _fresh.name;
                        if (_liveSession.company_id) _refreshed.company_access = { ...(_liveSession.company_access || {}), [_liveSession.company_id]: { role: _fresh.role, permissions: _fresh.permissions, status: _fresh.status } };
                        saveSession(_refreshed);
                        applyNavPermissions(_refreshed);
                    }
                }
            } catch (_e) { /* non-critical — ignore */ }
        }
    } catch (err) {
        console.error('[Supabase] loadFromSupabase failed', err);
    } finally {
        if (_seq === _loadSeq) { _hideDashLoadingSpinner(); _hideSyncBanner(_txnsSyncErr ? undefined : transactions.length, _txnsSyncErr); }
    }
}

/* -----------------------------------------------------------------
   NAVIGATION - Show/hide sections without reload
   ----------------------------------------------------------------- */
const navButtons   = document.querySelectorAll('.nav-item');
const pageSections = document.querySelectorAll('.page-section');

navButtons.forEach(btn => {
    btn.addEventListener('click', () => {
        const target = btn.getAttribute('data-target');
        if (!target) return; // no data-target, nothing to do

        // Authoritative permission check — blocks navigation to inaccessible sections.
        const session = loadSession();
        if (session && session.role !== 'superadmin') {
            if (['useradmin','settings','items','locations','manuring','fieldmaint'].includes(target)) return; // setup pages are superadmin-only
            if (target === 'home') { /* home is always accessible */ }
            else {
                const access = typeof getSectionAccess === 'function' ? getSectionAccess(session, target) : 'none';
                if (access === 'none') {
                    alert((I18N[currentLang] || I18N['en']).alert_no_permission || 'You do not have permission to access this section.');
                    return;
                }
            }
        }

        // Cross-module routing: if the target section lives on a different
        // module page, navigate there instead of manipulating the current DOM.
        if (!document.getElementById(target) && SECTION_MODULE_MAP[target]) {
            sessionStorage.setItem('opp_active_section', target);
            sessionStorage.setItem('opp_explicit_nav', '1');
            try { localStorage.removeItem('opp_pending_nav'); } catch(_e) {}
            window.location.href = './' + SECTION_MODULE_MAP[target];
            return;
        }

        // Toggle home-mode (hides sidebar on home page)
        const _layout = document.getElementById('appLayout');
        if (_layout) _layout.classList.toggle('home-mode', target === 'home');
        // toggle nav active class
        navButtons.forEach(b => b.classList.remove('active'));
        btn.classList.add('active');
        // toggle visible section
        pageSections.forEach(sec => sec.classList.toggle('active', sec.id === target));
        // Remember this section so a page reload resumes here instead of
        // always landing back on the Dashboard.
        sessionStorage.setItem('opp_active_section', target);
        // refresh the section being shown so data is up-to-date
        refreshAll();
        // For maintprogress: explicitly re-populate dropdowns after section becomes active
        if (target === 'maintprogress') {
            renderMaintProgressDropdowns();
        }
        if (target === 'chemusage') {
            renderCiTable();
            renderChemByRound();
            renderChemByBlock();
        }
        if (target === 'fertrecord') {
            renderFertRecord();
        }
        if (target === 'chemrecord') {
            renderChemRecord();
        }
        if (target === 'plantrecord') {
            renderPlantRecord();
        }
        if (target === 'tools') {
            if (typeof renderToolsPage === 'function') renderToolsPage();
        }
        if (target === 'toolsrecord') {
            if (typeof renderToolsRecord === 'function') renderToolsRecord();
        }
        if (target === 'settings') {
            renderItemsTable();
            renderManuringRounds();
            renderMrBlocksGrid();
            renderFieldMaintRounds();
            renderFmBlocksGrid();
            renderCiTable();
        }
        // Enforce view-only lock for this section based on the user's
        // permissions — runs LAST, after every render call above, so any
        // table that was just rebuilt is guaranteed to be locked down.
        if (typeof applyViewOnlyLock === 'function') applyViewOnlyLock(target);
    });
});

/* -----------------------------------------------------------------
   ITEM FILE - create + edit + list
   ----------------------------------------------------------------- */
// Track which item (if any) is being edited
let editingItemId = null;

function showAddItemPanel(isEdit) {
    document.getElementById('itemListPanel').classList.add('hidden');
    document.getElementById('addItemPanel').classList.remove('hidden');
    const title = document.getElementById('itemFormTitle');
    if (title) title.textContent = isEdit ? 'Edit Item' : 'Add New Item';
    const btn = document.getElementById('itemSubmitBtn');
    if (btn) btn.textContent = isEdit ? 'Update Item' : 'Save Item';
}
function showItemListPanel() {
    document.getElementById('addItemPanel').classList.add('hidden');
    document.getElementById('itemListPanel').classList.remove('hidden');
}

function startEditItem(id) {
    const it = items.find(i => String(i.id) === String(id));
    if (!it) return;
    document.getElementById('itemName').value        = it.name;
    document.getElementById('itemCategory').value    = it.category;
    document.getElementById('itemBaseUnit').value    = it.baseUnit || it.unit || '';
    document.getElementById('itemPackageUnit').value = it.packageUnit || '';
    document.getElementById('itemQtyPerUnit').value  = it.qtyPerUnit || '';
    document.getElementById('itemThreshold').value   = it.threshold || 0;
    const defVal = it.defaultQtyUnit || 'base';
    const radioEl = document.querySelector(`input[name="itemDefaultUnit"][value="${defVal}"]`);
    if (radioEl) radioEl.checked = true;
    document.getElementById('itemCodeDisplay').value = it.itemCode || '—';
    document.getElementById('itemCodeRow').classList.remove('hidden');
    editingItemId = it.id;
    showAddItemPanel(true);
}

function cancelEditItem() {
    editingItemId = null;
    document.getElementById('itemName').value        = '';
    document.getElementById('itemCategory').value    = '';
    document.getElementById('itemBaseUnit').value    = '';
    document.getElementById('itemPackageUnit').value = '';
    document.getElementById('itemQtyPerUnit').value  = '';
    document.getElementById('itemThreshold').value   = '';
    document.getElementById('itemDefaultUnitBase').checked = true;
    document.getElementById('itemCodeDisplay').value = '';
    document.getElementById('itemCodeRow').classList.add('hidden');
    showItemListPanel();
}

/**
 * Generates the next unique sequential Item ID in the format ITM-001, ITM-002, etc.
 * Always checks ALL existing item codes to guarantee no duplicates, even if the
 * localStorage counter drifted out of sync (e.g. after Supabase sync or item deletion).
 */
function generateItemCode() {
    // Collect every code already in use (strip prefix, parse number)
    const usedNumbers = new Set(
        items
            .map(i => i.itemCode)
            .filter(c => c && String(c).startsWith('ITM-'))
            .map(c => parseInt(String(c).replace('ITM-', ''), 10))
            .filter(n => !isNaN(n))
    );

    // Find the next number not already taken
    const counterKey = `opp_item_counter::${activeEstate}`;
    let next = parseInt(localStorage.getItem(counterKey) || '0', 10) + 1;
    while (usedNumbers.has(next)) {
        next++;
    }

    // Persist the new counter value
    localStorage.setItem(counterKey, String(next));
    return 'ITM-' + String(next).padStart(3, '0');
}

function saveItem() {
    const name         = document.getElementById('itemName').value.trim();
    const category     = document.getElementById('itemCategory').value;
    const baseUnit     = document.getElementById('itemBaseUnit').value.trim();
    const packageUnit  = document.getElementById('itemPackageUnit').value.trim();
    const qtyPerUnit   = parseFloat(document.getElementById('itemQtyPerUnit').value) || 0;
    const threshold    = parseFloat(document.getElementById('itemThreshold').value) || 0;
    // Read the default qty unit radio — if no package unit set, always fall back to 'base'
    var _checkedUnit = document.querySelector('input[name="itemDefaultUnit"]:checked');
    const rawDefault   = (_checkedUnit && _checkedUnit.value) || 'base';
    const defaultQtyUnit = (packageUnit && rawDefault === 'package') ? 'package' : 'base';

    if (!name)     { alert('Please enter an Item Name.'); return; }
    if (!category) { alert('Please enter a Category.'); return; }
    if (!baseUnit) { alert('Please enter a Base Unit (e.g. kg, litre, pcs).'); return; }

    const itemSubmitBtn = document.getElementById('itemSubmitBtn');
    btnLoadThen(itemSubmitBtn, () => {
    if (editingItemId) {
        const idx = items.findIndex(i => String(i.id) === String(editingItemId));
        if (idx < 0) { editingItemId = null; btnDone(itemSubmitBtn); return; }
        const oldName = items[idx].name;
        if (items.some((i, j) => j !== idx && i.name.toLowerCase() === name.toLowerCase())) {
            alert('Another item with that name already exists.'); btnDone(itemSubmitBtn); return;
        }
        items[idx] = { ...items[idx], name, category,
                       baseUnit, packageUnit, qtyPerUnit, threshold,
                       defaultQtyUnit, unit: baseUnit };
        if (oldName !== name) {
            transactions.forEach(t => { if (t.itemName === oldName) t.itemName = name; });
            save(STORAGE_KEYS.transactions, transactions);
        }
        save(STORAGE_KEYS.items, items);
        btnDone(itemSubmitBtn);
        cancelEditItem();
    } else {
        if (items.some(i => i.name.toLowerCase() === name.toLowerCase())) {
            alert('An item with that name already exists.'); btnDone(itemSubmitBtn); return;
        }
        const itemCode = generateItemCode();
        items.push({ id: Date.now(), itemCode, name, category,
                     baseUnit, packageUnit, qtyPerUnit, threshold,
                     defaultQtyUnit, unit: baseUnit });
        save(STORAGE_KEYS.items, items);
        btnDone(itemSubmitBtn);
        cancelEditItem();
    }
    refreshAll();
    });
}

// Render existing items table
/* ── Settings tables: click a header to sort (A → Z, Z → A, then back to normal) ──
   Register Items' normal order is by Item ID (A → Z). */
const SETTINGS_SORT_NORMAL = { items: 'code', ci: null };
const settingsSort = { items: { key: 'code', dir: 1 }, ci: { key: null, dir: 1 } };
const SETTINGS_SORT_VALUE = {
    items: { code: x => x.it.itemCode || '', name: x => x.it.name || '', category: x => x.it.category || '' },
    ci:    { name: x => x.name || '', item: x => x.itemName || '' },
};
function sortSettingsTable(table, key) {
    const st = settingsSort[table];
    const normal = SETTINGS_SORT_NORMAL[table];
    if (st.key !== key) { st.key = key; st.dir = 1; }
    else if (st.dir === 1) st.dir = -1;
    else if (key === normal) st.dir = 1;          // the normal column just turns back to A → Z
    else { st.key = normal; st.dir = 1; }
    if (table === 'items') renderItemsTable(); else renderCiTable();
}
function _settingsSorted(table, list) {
    const st = settingsSort[table];
    if (st.key) {
        const get = SETTINGS_SORT_VALUE[table][st.key];
        list.sort((a, b) => st.dir * String(get(a)).localeCompare(String(get(b)), undefined, { numeric: true, sensitivity: 'base' }));
    }
    document.querySelectorAll('[data-sort-table="' + table + '"]').forEach(btn => {
        const on = st.key === btn.dataset.sortKey;
        const ico = btn.querySelector('.sort-ico'); if (!ico) return;
        ico.style.color = on ? 'currentColor' : '#9ca3af';
        ico.innerHTML = !on
            ? '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.6"><path d="M5 13V3M2.5 5.5 5 3l2.5 2.5M11 3v10m-2.5-2.5L11 13l2.5-2.5"/></svg>'
            : st.dir === 1
                ? '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 2v12M1.5 11.5 4 14l2.5-2.5M9 4h6M9 8h4.5M9 12h3"/></svg>'
                : '<svg viewBox="0 0 16 16" width="14" height="14" fill="none" stroke="currentColor" stroke-width="1.8"><path d="M4 14V2M1.5 4.5 4 2l2.5 2.5M9 4h3M9 8h4.5M9 12h6"/></svg>';
        btn.title = !on ? 'Sort A → Z' : st.dir === 1 ? 'Sorted A → Z (click for Z → A)' : 'Sorted Z → A (click for ' + (btn.dataset.sortKey === SETTINGS_SORT_NORMAL[table] ? 'A → Z)' : 'the normal order)');
    });
    return list;
}

function renderItemsTable() {
    const body = document.getElementById('itemsTableBody');
    if (!body) return;
    body.innerHTML = '';
    if (items.length === 0) {
        _settingsSorted('items', []);
        body.innerHTML = '<tr><td colspan="9" class="px-3 py-4 text-center text-gray-500">No items yet.</td></tr>';
        return;
    }
    // an item without a proper code gets ITM-<its place in the list>, whatever the sort
    items.forEach((it, idx) => {
        if (!it.itemCode || typeof it.itemCode === 'number' || !String(it.itemCode).startsWith('ITM-')) it.itemCode = `ITM-${String(idx + 1).padStart(3, '0')}`;
    });
    _settingsSorted('items', items.map((it, idx) => ({ it, idx }))).forEach(({ it, idx }) => {
        const tr = document.createElement('tr');
        tr.className = 'border-b border-green-100 hover:bg-green-50';

        const baseUnitDisplay    = it.baseUnit || it.unit || '—';
        const packageUnitDisplay = it.packageUnit
            ? `<span class="font-medium">${it.packageUnit}</span>`
            : '<span class="text-gray-400">—</span>';
        const qtyPkgDisplay = it.qtyPerUnit
            ? `${it.qtyPerUnit} ${baseUnitDisplay}/${it.packageUnit || 'pkg'}`
            : '<span class="text-gray-400">—</span>';

        // Default qty unit badge
        const defUnit = it.defaultQtyUnit || 'base';
        const defUnitLabel = (defUnit === 'package' && it.packageUnit) ? it.packageUnit : baseUnitDisplay;
        const defBadgeColour = (defUnit === 'package' && it.packageUnit)
            ? 'bg-orange-100 text-orange-800'
            : 'bg-green-100 text-green-800';
        const defBadge = `<span class="inline-block ${defBadgeColour} text-xs font-semibold px-2 py-0.5 rounded-full">${defUnitLabel}</span>`;

        // Normalise itemCode
        let displayCode = it.itemCode;
        if (!displayCode || typeof displayCode === 'number' || !String(displayCode).startsWith('ITM-')) {
            displayCode = `ITM-${String(idx + 1).padStart(3, '0')}`;
            it.itemCode = displayCode;
        }
        const codeLabel = `<span class="font-mono text-xs bg-gray-100 text-gray-600 px-2 py-0.5 rounded">${displayCode}</span>`;

        tr.innerHTML = `
            <td class="px-3 py-2">${codeLabel}</td>
            <td class="px-3 py-2 font-medium">${it.name}</td>
            <td class="px-3 py-2">${it.category}</td>
            <td class="px-3 py-2">${baseUnitDisplay}</td>
            <td class="px-3 py-2">${packageUnitDisplay}</td>
            <td class="px-3 py-2 text-center">${qtyPkgDisplay}</td>
            <td class="px-3 py-2">${defBadge}</td>
            <td class="px-3 py-2">${it.category === 'Chemical' ? it.threshold : '<span class="text-gray-400">N/A</span>'}</td>
            <td class="px-3 py-2 flex gap-2 flex-wrap">
                <button class="text-xs bg-blue-100 hover:bg-blue-200 text-blue-800 font-semibold px-3 py-1 rounded"
                    onclick="startEditItem('${it.id}')">✏️ Edit</button>
                <button class="text-xs bg-red-100 hover:bg-red-200 text-red-800 font-semibold px-3 py-1 rounded"
                    onclick="deleteItem('${it.id}')">🗑 Delete</button>
            </td>`;
        body.appendChild(tr);
    });
}

// Delete an item (and any transactions linked to it)
function deleteItem(id) {
    const it = items.find(i => String(i.id) === String(id));
    if (!it) return;
    if (!confirm(`Delete item "${it.name}"? This will also remove its transactions.`)) return;
    items        = items.filter(i => String(i.id) !== String(id));
    transactions = transactions.filter(t => String(t.itemId) !== String(id));
    save(STORAGE_KEYS.items, items);
    save(STORAGE_KEYS.transactions, transactions);
    refreshAll();
}

/* -----------------------------------------------------------------
   LOCATION AREA - create + list
   ----------------------------------------------------------------- */
// Track which location (if any) is being edited
let editingLocId = null;

function startEditLocation(id) {
    const l = locations.find(x => x.id === id);
    if (!l) return;
    document.getElementById('locName').value = l.name;
    document.getElementById('locArea').value = l.area;
    document.getElementById('locPalms').value = l.numPalms || 0;
    editingLocId = id;
    document.getElementById('locSubmitBtn').textContent = 'Update Location';
    document.getElementById('locCancelBtn').classList.remove('hidden');
    document.getElementById('locForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

function cancelEditLocation() {
    editingLocId = null;
    document.getElementById('locForm').reset();
    document.getElementById('locSubmitBtn').textContent = 'Save Location';
    document.getElementById('locCancelBtn').classList.add('hidden');
}
document.getElementById('locCancelBtn')?.addEventListener('click', cancelEditLocation);

function saveLocation() {
    const formLoc = {
        name: document.getElementById('locName').value.trim(),
        area: parseFloat(document.getElementById('locArea').value) || 0,
        numPalms: parseInt(document.getElementById('locPalms').value, 10) || 0
    };
    const locSubmitBtn = document.getElementById('locSubmitBtn');
    btnLoadThen(locSubmitBtn, () => {

    if (editingLocId) {
        // ===== UPDATE EXISTING =====
        const idx = locations.findIndex(x => x.id === editingLocId);
        if (idx < 0) { editingLocId = null; btnDone(locSubmitBtn); return; }
        // Block name collision with OTHER locations
        if (locations.some(l => l.id !== editingLocId && l.name.toLowerCase() === formLoc.name.toLowerCase())) {
            alert('Another location with that name already exists.');
            btnDone(locSubmitBtn);
            return;
        }
        const oldName = locations[idx].name;
        locations[idx] = { id: editingLocId, ...formLoc };
        // Propagate name change to existing transactions
        if (oldName !== formLoc.name) {
            transactions.forEach(t => { if (t.location === oldName) t.location = formLoc.name; });
            save(STORAGE_KEYS.transactions, transactions);
        }
        btnDone(locSubmitBtn);
        cancelEditLocation();
    } else {
        // ===== CREATE NEW (existing logic) =====
        if (locations.some(l => l.name.toLowerCase() === formLoc.name.toLowerCase())) {
            alert('A location with that name already exists.');
            btnDone(locSubmitBtn);
            return;
        }
        locations.push({ id: Date.now(), ...formLoc });
        document.getElementById('locForm').reset();
    }
    save(STORAGE_KEYS.locations, locations);
    refreshAll();
    btnDone(locSubmitBtn);
    });
}

// Render location grid
function renderLocationGrid() {
    const grid = document.getElementById('locGrid');
    if (!grid) return;
    grid.innerHTML = '';

    // Totals (always recompute, even when empty)
    const totalArea  = locations.reduce((s, l) => s + (parseFloat(l.area) || 0), 0);
    const totalPalms = locations.reduce((s, l) => s + (parseInt(l.numPalms, 10) || 0), 0);
    document.getElementById('locTotalArea').textContent  = totalArea.toFixed(2);
    document.getElementById('locTotalPalms').textContent = totalPalms.toLocaleString();

    if (locations.length === 0) {
        grid.innerHTML = '<p class="text-gray-500 col-span-full">No locations registered yet.</p>';
        return;
    }
    locations.forEach(l => {
        const card = document.createElement('div');
        card.className = 'border-2 border-green-200 rounded-lg p-4 bg-green-50 relative';
        card.innerHTML = `
            <button onclick="deleteLocation(${l.id})" class="absolute top-2 right-2 text-red-500 hover:text-red-700 text-sm" title="Delete">✕</button>
            <h4 class="font-bold text-lg">📍 ${l.name}</h4>
            <p class="text-sm text-green-700 mt-1">Area: <b>${l.area.toFixed(2)} Ha</b></p>
            <p class="text-sm text-green-700">No. of Palm: <b>${(l.numPalms || 0).toLocaleString()}</b></p>
            <button onclick="startEditLocation(${l.id})" class="mt-3 text-xs bg-green-700 hover:bg-green-800 text-white px-3 py-1 rounded">✏️ Edit</button>`;
        grid.appendChild(card);
    });
}

function deleteLocation(id) {
    const l = locations.find(x => x.id === id);
    if (!l) return;
    if (!confirm(`Delete location "${l.name}"?`)) return;
    locations = locations.filter(x => x.id !== id);
    save(STORAGE_KEYS.locations, locations);
    refreshAll();
}

/* -----------------------------------------------------------------
   STOCK TRANSACTIONS - create
   ----------------------------------------------------------------- */
/* -----------------------------------------------------------------
   MULTI-ROW BREAKDOWN BUILDER (Out transactions only)
   Each row holds an independent Quantity + Location, so a single
   submission can split one item across multiple blocks in a day.
   ----------------------------------------------------------------- */
// Returns a human-readable label for one estate block row,
// omitting levels that are blank ("whichever applicable").
function _estateBlockLabel(r) {
    var parts = [];
    if (r.division) parts.push('Division ' + r.division);
    if (r.phase)    parts.push('Phase ' + r.phase);
    parts.push('Block ' + r.block);
    return parts.join(' / ');
}

// The round chosen in the new-transaction form (manuring or maintenance), if its picker is shown
function activeTxnRound() {
    const mr = document.getElementById('txnManuringRound'), mw = document.getElementById('txnManuringWrap');
    if (mr && mr.value && !(mw && mw.classList.contains('hidden'))) {
        const r = manuringRounds.find(x => String(x.id) === String(mr.value)); if (r) return r;
    }
    const fm = document.getElementById('txnMaintRound'), fw = document.getElementById('txnMaintWrap');
    if (fm && fm.value && !(fw && fw.classList.contains('hidden'))) {
        const r = fieldMaintRounds.find(x => String(x.id) === String(fm.value)); if (r) return r;
    }
    return null;
}
// Blocks offered for a round: the blocks ticked in the round, from the Estate Info it was
// planned on. No round: the current Estate Info.
function blocksForRound(round) {
    if (!round) return estateBlocks.slice();
    const list = roundEstateBlocks(round);
    const picked = Array.isArray(round.blocks) ? round.blocks.map(b => (b && (b.blockName || b.name)) || b) : [];
    return picked.length ? list.filter(b => picked.includes(_estateBlockLabel(b))) : list.slice();
}

function buildLocationOptionsHtml(round) {
    const d = I18N[currentLang] || I18N['en'];
    const noneOpt  = `<option value="None/Storage">${d.opt_none_storage || 'None/Storage'}</option>`;

    if (round === undefined) round = activeTxnRound(); // the Block list follows the chosen round
    var blocks = blocksForRound(round);
    var optionsHtml;

    // Flat list — full label as both value and display text so the stored
    // transaction value already carries the full context (Phase / Block etc.)
    optionsHtml = blocks.map(r => {
        const lbl = _estateBlockLabel(r);
        return `<option value="${lbl}">${lbl}</option>`;
    }).join('');

    return noneOpt + optionsHtml;
}

function addTxnRow() {
    const container = document.getElementById('txnRowsBody');
    const itemId    = document.getElementById('txnItem').value;
    const item      = items.find(i => String(i.id) === String(itemId));
    const baseUnit  = item ? (item.baseUnit || item.unit || '—') : '—';
    const pkgUnit   = item ? (item.packageUnit || '') : '';
    const defUnit   = (pkgUnit && item && item.defaultQtyUnit === 'package') ? 'package' : 'base';
    const unitLabel = defUnit === 'package' ? pkgUnit : baseUnit;
    var _dRow = I18N[currentLang] || I18N['en'];

    const tr = document.createElement('tr');
    tr.className = 'txn-row-card';
    tr.style.cssText = 'border-bottom:1px solid #F1F5F9;';
    const rmOnclick = `this.closest('.txn-row-card').remove();updateTxnRowTotal();`;
    tr.innerHTML = `
        <td style="padding:6px 8px 6px 0;vertical-align:middle;min-width:140px;">
            <!-- mobile card header: BLOCK label + Remove button on same line -->
            <div class="txn-mob-hdr">
                <span style="font-size:11px;font-weight:700;color:#64748B;text-transform:uppercase;letter-spacing:.05em;font-family:Inter,sans-serif;">${_dRow.mp_lbl_block || 'Block'}</span>
                <button type="button" onclick="${rmOnclick}" style="font-size:12px;font-weight:700;color:#DC2626;background:none;border:none;cursor:pointer;font-family:Inter,sans-serif;padding:0;-webkit-tap-highlight-color:transparent;">${_dRow.btn_remove_row || '✕ Remove'}</button>
            </div>
            <!-- Block / Location select wrapped in clipping div for consistent height on desktop -->
            <div style="position:relative;height:38px;border:1px solid #D1D5DB;border-radius:8px;background:#fff;overflow:hidden;box-sizing:border-box;">
                <select class="txn-row-loc" style="position:absolute;inset:0;width:100%;height:100%;border:none;background:transparent;padding:0 28px 0 10px;font-size:14px;color:#0F172A;font-family:Inter,sans-serif;-webkit-appearance:none;-moz-appearance:none;appearance:none;cursor:pointer;box-sizing:border-box;">${buildLocationOptionsHtml()}</select>
                <div style="pointer-events:none;position:absolute;right:10px;top:50%;transform:translateY(-50%);width:0;height:0;border-left:4px solid transparent;border-right:4px solid transparent;border-top:5px solid #6B7280;"></div>
            </div>
        </td>
        <td style="padding:6px 8px;vertical-align:middle;min-width:140px;">
            <!-- mobile quantity label -->
            <div class="txn-mob-lbl">${_dRow.lbl_quantity || 'Quantity'}</div>
            <div style="display:flex;flex-direction:row;align-items:center;gap:8px;">
                <input type="number" min="0" step="0.001" placeholder="0" class="txn-row-qty"
                    style="flex:1;min-width:0;height:38px;box-sizing:border-box;border:1.5px solid #86EFAC;border-radius:8px;padding:0 10px;background:#fff;font-size:15px;font-weight:600;color:#0F172A;font-family:Inter,sans-serif;"
                    oninput="updateRowConversion(this);updateTxnRowTotal();" />
                <span class="txn-row-unit-label" style="flex-shrink:0;display:inline-flex;align-items:center;height:38px;padding:0 12px;background:#DCFCE7;color:#166534;font-size:13px;font-weight:700;border-radius:8px;border:1px solid #86EFAC;box-sizing:border-box;white-space:nowrap;">${unitLabel}</span>
                <input type="hidden" class="txn-row-unit" value="${defUnit}" />
            </div>
            <p class="txn-row-conv" style="display:none;font-size:11px;color:#16a34a;margin:3px 0 0;font-style:italic;line-height:normal;"></p>
        </td>
        <!-- desktop-only remove button column -->
        <td class="txn-desk-rm" style="padding:6px 8px;vertical-align:middle;text-align:center;">
            <button type="button" onclick="${rmOnclick}"
                style="font-size:12px;font-weight:700;color:#DC2626;background:none;border:none;cursor:pointer;font-family:Inter,sans-serif;padding:4px 8px;-webkit-tap-highlight-color:transparent;">${_dRow.btn_remove_row || '✕'}</button>
        </td>`;
    container.appendChild(tr);
    updateTxnRowTotal();
}
document.getElementById('txnAddRowBtn')?.addEventListener('click', addTxnRow);

function refreshTxnRowLocations() {
    const opts = buildLocationOptionsHtml();
    document.querySelectorAll('#txnRowsBody .txn-row-loc').forEach(function(sel) {
        const prev = sel.value;
        sel.innerHTML = opts;
        if (prev && [...sel.options].some(o => o.value === prev)) sel.value = prev;
    });
}
// Choosing (or changing) the round changes the blocks offered in the breakdown rows
['txnManuringRound', 'txnMaintRound'].forEach(function (id) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', refreshTxnRowLocations);
});

function saveTransaction() {
    const e = { target: document.getElementById('txnForm') };
    const itemIdRaw = document.getElementById('txnItem').value;
    const item   = items.find(i => String(i.id) === String(itemIdRaw));
    const _d = I18N[currentLang] || I18N['en'];
    if (!item) { alert(_d.alert_select_item || 'Please select a valid item.'); return; }

    const txnType  = document.getElementById('txnType').value;
    const txnSaveBtn = document.getElementById('txnSaveBtn');
    let _txnSavedOk = false;
    btnLoad(txnSaveBtn);
    setTimeout(() => {
    try {

    // Manuring round capture (available for both In and Out paths)
    let manuringRoundId   = null;
    let manuringRoundName = null;
    if (item.category === 'Fertilizer') {
        const roundId = document.getElementById('txnManuringRound').value;
        if (roundId) {
            const round = manuringRounds.find(r => String(r.id) === String(roundId));
            if (round) {
                manuringRoundId   = round.id;
                manuringRoundName = round.name;
            }
        }
    }

    /* ============ NEW: MULTI-ROW PATH FOR OUT TRANSACTIONS ============ */
    if (txnType === 'Out') {
        const rows = Array.from(document.querySelectorAll('#txnRowsBody .txn-row-card'));
        if (rows.length === 0) {
            alert(_d.alert_add_row || 'Please add at least one Application Breakdown row.');
            return;
        }

        // Maintenance round capture (optional, for all Out transactions)
        let maintRoundId   = null;
        let maintRoundName = null;
        const maintRoundRaw = document.getElementById('txnMaintRound').value;
        if (maintRoundRaw) {
            const maintRound = fieldMaintRounds.find(r => String(r.id) === String(maintRoundRaw));
            if (maintRound) {
                maintRoundId   = maintRound.id;
                maintRoundName = maintRound.name;
            }
        }

        // Validate every row first (don't half-write the DB)
        const parsedRows = [];
        for (const row of rows) {
            const rawQty  = parseFloat(row.querySelector('.txn-row-qty').value) || 0;
            const unitEl  = row.querySelector('.txn-row-unit');
            const unitVal = unitEl ? unitEl.value : 'base';
            const loc     = row.querySelector('.txn-row-loc').value;
            if (rawQty <= 0) { alert(_d.alert_row_qty || 'Each row must have a Quantity greater than 0.'); return; }
            if (item.category === 'Fertilizer' && loc === 'None/Storage') {
                alert(_d.alert_row_block || 'Each row must have a target Block selected (not Storage) for fertilizer Out.');
                return;
            }
            // Convert to base unit
            const baseQty   = convertToBase(rawQty, unitVal, item);
            const inputUnit = unitVal === 'package' ? (item.packageUnit || item.unit) : (item.baseUnit || item.unit);
            parsedRows.push({ qty: baseQty, inputQty: rawQty, inputUnit, loc });
        }

        // Persist one transaction per row
        const baseDate    = document.getElementById('txnDate').value;
        const baseRemarks = (document.getElementById('txnRemarks') ? document.getElementById('txnRemarks').value.trim() : '');
        const baseId      = Date.now();
        const photoList   = _photoGetPhotos('txn'); // up to 5 photos
        const pictureData = photoList[0] || null;
        const currentUserName = (loadSession() && loadSession().name) || 'Unknown User';
        parsedRows.forEach((r, idx) => {
            transactions.push({
                id: baseId + idx,
                date: baseDate,
                itemId: item.id,
                itemName: item.name,
                category: item.category,
                unit: item.baseUnit || item.unit,
                type: 'Out',
                qty: r.qty,
                inputQty: r.inputQty,
                inputUnit: r.inputUnit,
                location: r.loc,
                remarks: baseRemarks,
                manuringRoundId: manuringRoundId,
                manuringRoundName: manuringRoundName,
                maintRoundId: maintRoundId,
                maintRoundName: maintRoundName,
                picture: pictureData,
                pictures: photoList.length ? photoList : null,
                _photoSync: photoList.length > 0,
                user: currentUserName
            });
        });
        save(STORAGE_KEYS.transactions, transactions);
        document.getElementById('txnForm').reset(); updateTxnNotesCount('txnRemarks');
        _setTxnDateToday();
        document.getElementById('txnRowsBody').innerHTML = '';
        document.getElementById('txnManuringWrap').classList.add('hidden');
        document.getElementById('txnMaintWrap').classList.add('hidden');
        document.getElementById('txnMultiWrap').classList.add('hidden');
        document.getElementById('txnQtyWrap').classList.remove('hidden');
        document.getElementById('txnLocationWrap').classList.remove('hidden');
        document.getElementById('txnQty').required = true;
        document.getElementById('txnLocation').required = true;
        clearTxnPicture();
        _txnSavedOk = true;
        showTxnSuccessBanner(`✅ ${parsedRows.length} ${_d.alert_txn_saved_multi || 'record(s) saved.'}`);
        refreshAll();
        return;
    }

    /* ============ EXISTING SINGLE-ROW PATH FOR IN / ADJ ============ */
    const location  = document.getElementById('txnLocation').value;
    const rawQty    = parseFloat(document.getElementById('txnQty').value) || 0;
    if (txnType === 'In' && !(rawQty > 0)) { alert(_d.alert_qty_required || 'Please enter a Quantity greater than 0.'); return; }
    if (txnType !== 'In' && !rawQty) { alert(_d.alert_qty_required_adj || 'Please enter the Quantity.'); return; }
    const qtyUnitSel= document.getElementById('txnQtyUnit').value;
    const baseQty   = convertToBase(rawQty, qtyUnitSel, item);
    const enteredUnit = qtyUnitSel === 'package' ? (item.packageUnit || item.unit) : (item.baseUnit || item.unit);
    const photoList   = _photoGetPhotos('txn'); // up to 5 photos
    const pictureData = photoList[0] || null;

    const newTxn = {
        id: Date.now(),
        date: document.getElementById('txnDate').value,
        itemId: item.id,
        itemName: item.name,
        category: item.category,
        unit: item.baseUnit || item.unit,
        type: txnType,
        qty: baseQty,
        inputQty: rawQty,
        inputUnit: enteredUnit,
        location: location,
        remarks: (document.getElementById('txnRemarks') ? document.getElementById('txnRemarks').value.trim() : ''),
        manuringRoundId: manuringRoundId,
        manuringRoundName: manuringRoundName,
        picture: pictureData,
        pictures: photoList.length ? photoList : null,
        _photoSync: photoList.length > 0,
        user: (loadSession() && loadSession().name) || 'Unknown User'
    };
    transactions.push(newTxn);
    save(STORAGE_KEYS.transactions, transactions);
    document.getElementById('txnForm').reset(); updateTxnNotesCount('txnRemarks');
    _setTxnDateToday();
    document.getElementById('txnManuringWrap').classList.add('hidden');
    document.getElementById('txnMaintWrap').classList.add('hidden');
    clearTxnPicture();
    _txnSavedOk = true;
    showTxnSuccessBanner(`✅ ${_d.alert_txn_saved || 'Transaction recorded successfully.'}`);
    refreshAll();

    } finally {
        _txnSavedOk ? btnSuccess(txnSaveBtn) : btnDone(txnSaveBtn);
    }
    }, 300);
}

/* -----------------------------------------------------------------
   TRANSACTION FORM - dynamic Manuring Round visibility
   Show round picker only when Fertilizer + Out is selected.
   Filter rounds to those defined for the selected fertilizer.
   ----------------------------------------------------------------- */
function updateManuringVisibility() {
    const _txnItemEl = document.getElementById('txnItem');
    if (!_txnItemEl) return; // transaction form not present on this page
    const itemIdRaw = _txnItemEl.value;
    const txnType = document.getElementById('txnType').value;
    const item    = items.find(i => String(i.id) === String(itemIdRaw));
    const wrap    = document.getElementById('txnManuringWrap');
    const sel     = document.getElementById('txnManuringRound');

    const d = I18N[currentLang] || I18N['en'];
    if (item && item.category === 'Fertilizer' && (txnType === 'Out' || txnType === 'In')) {
        wrap.classList.remove('hidden');
        // Populate dropdown filtered to this fertilizer
        const matchingRounds = manuringRounds.filter(r => r.active !== false && roundFertilizersArr(r).some(f => String(f.itemId) === String(item.id)));
        if (matchingRounds.length === 0) {
            sel.innerHTML = `<option value="">${d.txn_no_rounds_defined}</option>`;
        } else {
            sel.innerHTML = `<option value="">${d.select_round}</option>` +
                matchingRounds.map(r => `<option value="${r.id}">${r.name}</option>`).join('');
        }
        // Update hint text based on direction
        const hintEl = wrap.querySelector('p');
        if (hintEl) {
            if (txnType === 'In') {
                hintEl.removeAttribute('data-i18n');
                hintEl.innerHTML = d.txn_round_in_hint || '📦 Optional — link this receipt to a Manuring Round so it appears correctly in the Fertilizer Application Record.';
            } else {
                hintEl.setAttribute('data-i18n', 'txn_round_hint');
                hintEl.innerHTML = d.txn_round_hint || '🌱 Required when issuing fertilizer for field application. Make sure the <b>Location</b> above is set to the target block (not Storage). Define rounds in the <b>Manuring Program</b> page.';
            }
        }
    } else {
        wrap.classList.add('hidden');
        sel.value = '';
    }

    // Show Maintenance Round picker ONLY for Chemical Out transactions
    const maintWrap = document.getElementById('txnMaintWrap');
    const maintSel  = document.getElementById('txnMaintRound');
    if (txnType === 'Out' && item && item.category === 'Chemical') {
        maintWrap.classList.remove('hidden');
        // Preserve current selection while repopulating
        const prevMaintVal = maintSel.value;
        maintSel.innerHTML = `<option value="">${d.select_maint_round}</option>` +
            fieldMaintRounds.filter(r => r.active !== false).map(r => `<option value="${r.id}">${r.name}</option>`).join('');
        if (prevMaintVal) maintSel.value = prevMaintVal;
    } else {
        maintWrap.classList.add('hidden');
        maintSel.value = '';
    }

    /* Toggle multi-row breakdown vs single Qty/Location depending on Out vs In/Adj */
    const multiWrap   = document.getElementById('txnMultiWrap');
    const qtyWrap     = document.getElementById('txnQtyWrap');
    const locWrap     = document.getElementById('txnLocationWrap');
    const qtyInput    = document.getElementById('txnQty');
    const locSelect   = document.getElementById('txnLocation');
    const totalEl = document.getElementById('txnRowsTotal');
    if (txnType === 'Out') {
        multiWrap.classList.remove('hidden');
        qtyWrap.classList.add('hidden');
        locWrap.classList.add('hidden');
        qtyInput.required = false;
        locSelect.required = false;
        if (totalEl) totalEl.style.display = 'flex';
        // seed first row if empty
        if (document.getElementById('txnRowsBody').children.length === 0) {
            addTxnRow();
        }
        updateTxnRowTotal();
    } else {
        multiWrap.classList.add('hidden');
        qtyWrap.classList.remove('hidden');
        locWrap.classList.remove('hidden');
        qtyInput.required = true;
        locSelect.required = true;
        if (totalEl) totalEl.style.display = 'none';
    }

    // Adj allows negative quantity (stock reduction); In/Out require >= 0
    if (qtyInput) {
        if (txnType === 'Adj') {
            qtyInput.removeAttribute('min');
        } else {
            qtyInput.min = '0';
        }
    }
}
document.getElementById('txnItem')?.addEventListener('change', updateManuringVisibility);
document.getElementById('txnItem')?.addEventListener('change', updateTxnItemBalance);
document.getElementById('txnType')?.addEventListener('change', updateManuringVisibility);

/* -----------------------------------------------------------------
   MANURING PROGRAM - create rounds + render history
   ----------------------------------------------------------------- */
// Track which round (if any) is being edited
let editingRoundId = null;

function startEditRound(id) {
    const r = manuringRounds.find(x => String(x.id) === String(id));
    if (!r) return;
    document.getElementById('mrName').value          = r.name;
    document.getElementById('mrFertilizer').value    = String(r.fertilizerItemId);
    document.getElementById('mrKgPerPalm').value     = r.kgPerPalm || 0;
    document.getElementById('mrNotes').value         = r.notes || '';
    document.getElementById('mrTargetPeriod').value  = r.targetPeriod || '';
    // Restore checked blocks
    renderMrBlocksGrid(r.blocks || []);
    editingRoundId = id;
    document.getElementById('mrSubmitBtn').textContent = 'Update Round';
    const mrTitle = document.getElementById('mrFormTitle');
    if (mrTitle) mrTitle.textContent = 'Edit Manuring Round';
    showAddManuringPanel(true);
}

function showAddManuringPanel(isEdit) {
    document.getElementById('mrListPanel').classList.add('hidden');
    document.getElementById('mrFormPanel').classList.remove('hidden');
    const title = document.getElementById('mrFormTitle');
    if (title && !isEdit) title.textContent = 'Add Manuring Round';
    const btn = document.getElementById('mrSubmitBtn');
    if (btn && !isEdit) btn.textContent = 'Save Round';
}
function showManuringListPanel() {
    document.getElementById('mrFormPanel').classList.add('hidden');
    document.getElementById('mrListPanel').classList.remove('hidden');
}

function cancelEditRound() {
    editingRoundId = null;
    document.getElementById('mrName').value          = '';
    document.getElementById('mrFertilizer').value    = '';
    document.getElementById('mrKgPerPalm').value     = '';
    document.getElementById('mrNotes').value         = '';
    document.getElementById('mrTargetPeriod').value  = '';
    document.querySelectorAll('.mr-block-cb').forEach(cb => cb.checked = false);
    document.getElementById('mrSubmitBtn').textContent = 'Save Round';
    showManuringListPanel();
}
{ const _mrCancelBtn = document.getElementById('mrCancelBtn'); if (_mrCancelBtn) _mrCancelBtn.addEventListener('click', cancelEditRound); }

// Save / update round — called directly by the button onclick
function saveManuringRound() {

    const roundName  = document.getElementById('mrName').value.trim();
    const kgPerPalm  = document.getElementById('mrKgPerPalm').value;
    const notes      = document.getElementById('mrNotes').value.trim();
    const fertIdRaw  = document.getElementById('mrFertilizer').value;
    const targetPeriod = document.getElementById('mrTargetPeriod').value;
    const blocks     = [...document.querySelectorAll('.mr-block-cb:checked')].map(cb => cb.value);

    // ── Validation ──────────────────────────────────────────────────
    if (!roundName) {
        alert('Please enter a Round Name.'); return;
    }
    if (!fertIdRaw) {
        const hasFerts = items.filter(i => i.category === 'Fertilizer').length > 0;
        alert(hasFerts
            ? 'Please select a Fertilizer.'
            : 'No Fertilizer items found. Please add one in Item File first.');
        return;
    }

    if (blocks.length === 0 && locations.length > 0) {
        if (!confirm('No blocks selected. Budget will use all registered blocks. Continue?')) return;
    }

    const fert = items.find(i => String(i.id) === String(fertIdRaw));
    if (!fert) {
        alert('Selected fertilizer not found. Please re-select.'); return;
    }

    const mrSubmitBtn = document.getElementById('mrSubmitBtn');
    btnLoadThen(mrSubmitBtn, () => {

    // ── Build round object ───────────────────────────────────────────
    const formRound = {
        name:             roundName,
        fertilizerItemId: fert.id,
        fertilizerName:   fert.name,
        unit:             fert.unit,
        kgPerUnit:        parseFloat(fert.qtyPerUnit) || 0,
        kgPerPalm:        parseFloat(kgPerPalm) || 0,
        blocks:           blocks,
        notes:            notes,
        targetPeriod:     targetPeriod
    };

    // ── Create or update ─────────────────────────────────────────────
    if (editingRoundId) {
        const idx = manuringRounds.findIndex(x => String(x.id) === String(editingRoundId));
        if (idx < 0) { editingRoundId = null; btnDone(mrSubmitBtn); return; }
        const oldName = manuringRounds[idx].name;
        manuringRounds[idx] = { id: manuringRounds[idx].id, active: manuringRounds[idx].active !== false, ...formRound };
        if (oldName !== formRound.name) {
            transactions.forEach(t => {
                if (String(t.manuringRoundId) === String(editingRoundId))
                    t.manuringRoundName = formRound.name;
            });
            save(STORAGE_KEYS.transactions, transactions);
        }
        btnDone(mrSubmitBtn);
        cancelEditRound();
    } else {
        manuringRounds.push({ id: Date.now(), active: true, ...formRound });
        document.getElementById('mrName').value       = '';
        document.getElementById('mrKgPerPalm').value  = '';
        document.getElementById('mrNotes').value      = '';
        document.getElementById('mrFertilizer').value = '';
        document.getElementById('mrTargetPeriod').value = '';
        document.querySelectorAll('.mr-block-cb').forEach(cb => cb.checked = false);
    }

    save(STORAGE_KEYS.manuringRounds, manuringRounds);
    renderManuringRounds();
    renderRoundProgress();
    btnDone(mrSubmitBtn);
    showManuringListPanel();
    });
}

// Palms come from Estate Info (port_estate_blocks.palm_count), as in the Budget module.
// A round uses the Estate Info period it was planned on (estateProjectId); otherwise the
// current one. The old block list (port_locations) is only a fallback for blocks Estate
// Info does not have.
function roundEstateBlocks(round) {
    var pid = round && round.estateProjectId;
    if (pid != null && pid !== '') {
        var set = estateBlocksAll.filter(function(b) { return String(b.project_id) === String(pid); });
        if (set.length) return set;
    }
    return estateBlocks;
}
function blockPalms(round, blockName) {
    var b = roundEstateBlocks(round).find(function(r) { return _estateBlockLabel(r) === blockName; });
    if (b) return parseInt(b.palm_count, 10) || 0;
    var l = locations.find(function(x) { return x.name === blockName; });
    return l ? (parseInt(l.numPalms, 10) || 0) : 0;
}
function blockAreaForRound(round, blockName) {
    var b = roundEstateBlocks(round).find(function(r) { return _estateBlockLabel(r) === blockName; });
    if (b && b.area_ha != null && b.area_ha !== '') return parseFloat(b.area_ha) || 0;
    var l = locations.find(function(x) { return x.name === blockName; });
    return l ? (parseFloat(l.area) || 0) : 0;
}
// Block names of a round: its own blocks, else every block of its Estate Info
function roundBlockNames(round) {
    if (round && round.blocks && round.blocks.length > 0) return round.blocks;
    var set = roundEstateBlocks(round);
    return set.length ? set.map(_estateBlockLabel) : locations.map(function(l) { return l.name; });
}

// Total palms across every block (used for budget calc when no blocks specified)
function getTotalPalms(round) {
    var set = roundEstateBlocks(round);
    if (set.length) return set.reduce(function(s, b) { return s + (parseInt(b.palm_count, 10) || 0); }, 0);
    return locations.reduce((s, l) => s + (parseInt(l.numPalms, 10) || 0), 0);
}

// Palms for a specific set of block names
function getPalmsForBlocks(blockNames, round) {
    if (!blockNames || blockNames.length === 0) return getTotalPalms(round);
    return blockNames.reduce(function(s, n) { return s + blockPalms(round, n); }, 0);
}

// Returns kg per unit for a round, sourced from the round's stored kgPerUnit
// (set when saving) or by looking up the fertilizer item's qtyPerUnit live.
// Falls back to 1 to avoid division by zero.
function getKgPerUnit(round) {
    if (round.kgPerUnit && parseFloat(round.kgPerUnit) > 0) return parseFloat(round.kgPerUnit);
    const item = items.find(i => String(i.id) === String(round.fertilizerItemId));
    return (item && parseFloat(item.qtyPerUnit) > 0) ? parseFloat(item.qtyPerUnit) : 1;
}

// Returns the package unit label for a round's fertilizer (e.g. "bags", "MT").
// Falls back to "bags" when the item has no packageUnit set.
function getRoundPkgUnit(round) {
    const item = items.find(i => String(i.id) === String(round.fertilizerItemId));
    return (item && item.packageUnit) ? item.packageUnit : 'bags';
}

// Normalize old single-fertilizer fields and new fertilizers array into one array
function roundFertilizersArr(r) {
    if (Array.isArray(r.fertilizers) && r.fertilizers.length) return r.fertilizers;
    if (r.fertilizerItemId) return [{itemId: r.fertilizerItemId, name: r.fertilizerName || '', kgPerPalm: parseFloat(r.kgPerPalm) || 0, unit: r.unit || '', kgPerUnit: parseFloat(r.kgPerUnit) || 0}];
    return [];
}

// Budgeted Fertilizer Needed = (Palms × round kgPerPalm) ÷ kg per unit of first fertilizer
function calcRoundBudget(round) {
    const palms = round.blocks && round.blocks.length > 0
        ? getPalmsForBlocks(round.blocks, round)
        : getTotalPalms(round);
    const f = roundFertilizersArr(round)[0];
    if (!f) return 0;
    return (palms * (parseFloat(round.kgPerPalm) || 0)) / (parseFloat(f.kgPerUnit) || 1);
}

// Render the block checkboxes inside the manuring form
function renderMrBlocksGrid(checkedBlocks) {
    const grid = document.getElementById('mrBlocksGrid');
    if (!grid) return;
    if (estateBlocks.length === 0) {
        grid.innerHTML = '<p class="text-xs text-gray-400 col-span-full italic">No blocks registered yet. Add blocks in Estate Info first.</p>';
        return;
    }
    grid.innerHTML = estateBlocks.map(r => {
        const lbl = _estateBlockLabel(r);
        return `
        <label class="flex items-center gap-2 text-sm cursor-pointer select-none">
            <input type="checkbox" class="mr-block-cb accent-green-700 w-4 h-4"
                value="${lbl}"
                ${checkedBlocks && checkedBlocks.includes(lbl) ? 'checked' : ''} />
            <span>${lbl}</span>
            <span class="text-xs text-gray-400">(${r.palm_count || 0} palms)</span>
        </label>`;
    }).join('');
}

// Select / deselect all block checkboxes in the manuring form
function mrSelectAllBlocks(check) {
    document.querySelectorAll('.mr-block-cb').forEach(cb => cb.checked = check);
}

// Total qty applied for a round across ALL blocks (used by % Applied)
function calcRoundTotalApplied(roundId) {
    return transactions
        .filter(t => String(t.manuringRoundId) === String(roundId) && t.type === 'Out')
        .reduce((s, t) => s + (parseFloat(t.qty) || 0), 0);
}

// Toggle the transaction sub-row for a round
function toggleRoundTxns(roundId) {
    const row = document.getElementById(`txn-sub-${roundId}`);
    const btn = document.getElementById(`txn-toggle-${roundId}`);
    if (!row) return;
    const hidden = row.style.display === 'none' || row.style.display === '';
    row.style.display = hidden ? 'table-row' : 'none';
    if (btn) btn.textContent = hidden ? '▲ Hide' : '▼ Show';
}

// Render the rounds master table with collapsible transaction sub-rows
function renderManuringRounds() {
    const body = document.getElementById('manuringRoundsBody');
    if (!body) return;
    body.innerHTML = '';
    if (manuringRounds.length === 0) {
        body.innerHTML = '<tr><td colspan="8" class="px-3 py-4 text-center text-gray-500">No manuring rounds defined yet.</td></tr>';
        return;
    }

    const sortedManuringRounds = manuringRounds.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
    sortedManuringRounds.forEach(r => {
        const ferts          = roundFertilizersArr(r);
        const selectedBlocks = r.blocks && r.blocks.length > 0 ? r.blocks : ['All blocks'];
        const blocksHtml     = selectedBlocks.map(b =>
            `<span class="inline-block bg-green-100 text-green-800 text-xs px-2 py-0.5 rounded-full mr-1 mb-1">${b}</span>`
        ).join('');
        const palmsCount = r.blocks && r.blocks.length > 0
            ? getPalmsForBlocks(r.blocks, r)
            : getTotalPalms(r);
        const isActive = r.active !== false;

        const fertHtml = ferts.length ? ferts.map(f => `<div>${f.name || '—'}</div>`).join('') : '—';
        const kgpp = parseFloat(r.kgPerPalm) || 0;
        const f0 = ferts[0], kpu0 = parseFloat(f0 && f0.kgPerUnit) || 1;
        const fItem0 = f0 && items.find(i => String(i.id) === String(f0.itemId));
        const pu0 = (fItem0 && fItem0.packageUnit) || (f0 && f0.unit) || 'bags';
        const bags0 = Math.round((palmsCount * kgpp) / kpu0);
        const budgetHtml = `<div><b>${ferts.length ? bags0 : '—'}</b>${ferts.length ? ' ' + pu0 : ''}</div>`
            + `<div class="text-xs text-gray-400">${kgpp} kg/palm × ${palmsCount.toLocaleString()} palms</div>`;

        const mainRow = document.createElement('tr');
        mainRow.className = `border-b border-green-200 hover:bg-green-50${isActive ? '' : ' opacity-60'}`;
        mainRow.innerHTML = `
            <td class="px-3 py-2 font-semibold">🌱 ${r.name}</td>
            <td class="px-3 py-2 text-sm">${fertHtml}</td>
            <td class="px-3 py-2 text-xs text-gray-500">${r.targetPeriod || '—'}</td>
            <td class="px-3 py-2 text-center">
                <input type="checkbox" ${isActive ? 'checked' : ''}
                    style="width:16px;height:16px;accent-color:#16a34a;cursor:pointer;"
                    onchange="toggleRoundActive('${r.id}', this.checked)"
                    title="${isActive ? 'Active — appears in Record Stock dropdown' : 'Inactive — hidden from Record Stock dropdown'}">
            </td>
            <td class="px-3 py-2">${blocksHtml}</td>
            <td class="px-3 py-2 text-right text-sm">${budgetHtml}</td>
            <td class="px-3 py-2 text-gray-600 italic text-sm">${r.notes || '-'}</td>
            <td class="px-3 py-2 space-x-2 whitespace-nowrap">
                <button class="text-xs bg-blue-100 hover:bg-blue-200 text-blue-800 font-semibold px-3 py-1 rounded"
                    onclick="startEditRound('${r.id}')">✏️ Edit</button>
                <button class="text-xs bg-red-100 hover:bg-red-200 text-red-800 font-semibold px-3 py-1 rounded"
                    onclick="deleteRound('${r.id}')">🗑 Delete</button>
            </td>`;
        body.appendChild(mainRow);
    });
}

function deleteRound(id) {
    const r = manuringRounds.find(x => String(x.id) === String(id));
    if (!r) return;
    const linked = transactions.filter(t => String(t.manuringRoundId) === String(id)).length;
    const msg = linked > 0
        ? `Delete round "${r.name}"?\n${linked} transaction(s) reference this round - they will keep the round name as text but lose the link.`
        : `Delete round "${r.name}"?`;
    if (!confirm(msg)) return;
    manuringRounds = manuringRounds.filter(x => String(x.id) !== String(id));
    save(STORAGE_KEYS.manuringRounds, manuringRounds);
    refreshAll();
}

function toggleRoundActive(id, isActive) {
    const idx = manuringRounds.findIndex(x => String(x.id) === String(id));
    if (idx < 0) return;
    manuringRounds[idx].active = isActive;
    save(STORAGE_KEYS.manuringRounds, manuringRounds);
    renderManuringRounds();
    // Refresh any open Record Stock dropdown so the change takes effect immediately
    updateManuringVisibility();
}

// Render the application history (fertilizer Out transactions linked to a round)
function renderManuringHistory() {
    const body = document.getElementById('manuringHistoryBody');
    if (!body) return; // element removed — exit silently
    const history = transactions
        .filter(t => t.category === 'Fertilizer' && t.type === 'Out' && t.manuringRoundName)
        .sort((a,b) => b.date.localeCompare(a.date) || b.id - a.id);
    if (history.length === 0) {
        body.innerHTML = '<tr><td colspan="6" class="px-3 py-4 text-center text-gray-500">No manuring applications recorded yet.</td></tr>';
        return;
    }
    history.forEach(t => {
        const tr = document.createElement('tr');
        tr.className = 'border-b border-green-100 hover:bg-green-50';
        tr.innerHTML = `
            <td class="px-3 py-2">${fmtDate(t.date)}</td>
            <td class="px-3 py-2 font-semibold">${t.manuringRoundName}</td>
            <td class="px-3 py-2">${t.location}</td>
            <td class="px-3 py-2">${t.itemName}</td>
            <td class="px-3 py-2 font-bold">${t.qty} ${t.unit}</td>`;
        body.appendChild(tr);
    });
}

// Round Progress Summary - one row per round with overall % Applied
// Budgeted bags for a single block within a round
function calcBlockBudget(round, blockName) {
    const kg       = parseFloat(round.kgPerPalm) || 0;
    const kgPerUnit = getKgPerUnit(round);
    const palms    = blockPalms(round, blockName); // from Estate Info
    return (palms * kg) / kgPerUnit;
}

// Qty applied for a specific round + block combination
function calcBlockApplied(roundId, blockName) {
    return transactions
        .filter(t =>
            String(t.manuringRoundId) === String(roundId) &&
            t.type === 'Out' &&
            t.location === blockName
        )
        .reduce((s, t) => s + (parseFloat(t.qty) || 0), 0);
}

function renderRoundProgress() {
    // ── Overall round summary ──────────────────────────────────────
    const body = document.getElementById('roundProgressBody');
    if (!body) return;
    body.innerHTML = '';
    if (manuringRounds.length === 0) {
        body.innerHTML = '<tr><td colspan="5" class="px-3 py-4 text-center text-gray-500">No manuring rounds defined yet.</td></tr>';
    } else {
        // Sort: main rounds (P1, P2…) first, then INFILLING, then other
        const sorted = [...manuringRounds].sort((a, b) => compareRoundNames(a.name, b.name));
        sorted.forEach(r => {
            const totalApplied = calcRoundTotalApplied(r.id);
            const budget       = calcRoundBudget(r);
            const kgPerUnit    = getKgPerUnit(r);
            const pkgUnit      = getRoundPkgUnit(r);
            const appliedBags  = kgPerUnit > 0 ? totalApplied / kgPerUnit : totalApplied;
            let pctCell        = '<span class="text-gray-400">N/A</span>';
            if (budget > 0) {
                const pct    = (appliedBags / budget) * 100;
                const colour = pct >= 100 ? 'text-green-700' : pct >= 50 ? 'text-yellow-700' : 'text-red-600';
                const barCol = pct >= 100 ? '#166534' : pct >= 50 ? '#d97706' : '#dc2626';
                const barW   = Math.min(100, pct).toFixed(1);
                pctCell      = `<div style="display:flex;align-items:center;gap:8px;min-width:120px;">
                    <div style="flex:1;background:#e5e7eb;border-radius:99px;height:8px;overflow:hidden;">
                        <div style="width:${barW}%;background:${barCol};height:100%;border-radius:99px;"></div>
                    </div>
                    <span class="${colour} font-bold" style="white-space:nowrap;">${Math.round(pct)}%</span>
                </div>`;
            }
            const tr = document.createElement('tr');
            tr.className = 'border-b border-green-100 hover:bg-green-50';
            tr.innerHTML = `
                <td class="px-3 py-2 font-semibold">🌱 ${r.name}</td>
                <td class="px-3 py-2">${r.fertilizerName}</td>
                <td class="px-3 py-2 text-right">${Math.round(appliedBags)} ${pkgUnit}</td>
                <td class="px-3 py-2 text-right">${Math.round(budget)} ${pkgUnit}</td>
                <td class="px-3 py-2 text-right">${pctCell}</td>`;
            body.appendChild(tr);
        });
    }

    // ── Per-block breakdown ────────────────────────────────────────
    const blockBody = document.getElementById('roundProgressBlockBody');
    blockBody.innerHTML = '';

    // Collect all round+block combinations
    const blockRows = [];
    manuringRounds.forEach(r => {
        // Use the blocks defined on the round; fall back to all locations
        const roundBlocks = roundBlockNames(r); // else every Estate Info block

        roundBlocks.forEach(blockName => {
            const applied  = calcBlockApplied(r.id, blockName);
            const budget   = calcBlockBudget(r, blockName);
            blockRows.push({ r, blockName, applied, budget });
        });
    });

    // Sort: main rounds first (P1, P2…), then INFILLING, then other; then by blockName
    blockRows.sort((a, b) => {
        const rCmp = compareRoundNames(a.r.name, b.r.name);
        if (rCmp !== 0) return rCmp;
        return a.blockName.localeCompare(b.blockName);
    });

    if (blockRows.length === 0) {
        blockBody.innerHTML = '<tr><td colspan="6" class="px-3 py-4 text-center text-gray-500">No block data available yet.</td></tr>';
        populateRpFilters();
        applyFilterRpRound();
        applyFilterRpBlock();
        return;
    }

    blockRows.forEach(({ r, blockName, applied, budget }) => {
        // Convert applied from base unit (kg) to package unit
        const kgPerUnit   = getKgPerUnit(r);
        const pkgUnit     = getRoundPkgUnit(r);
        const appliedBags = kgPerUnit > 0 ? applied / kgPerUnit : applied;
        let pctCell = '<span class="text-gray-400">N/A</span>';
        if (budget > 0) {
            const pct    = (appliedBags / budget) * 100;
            const colour = pct >= 100 ? 'text-green-700' : pct >= 50 ? 'text-yellow-700' : 'text-red-600';

            // Progress bar
            const barW   = Math.min(100, pct).toFixed(1);
            const barCol = pct >= 100 ? '#166534' : pct >= 50 ? '#d97706' : '#dc2626';
            pctCell = `
                <div style="display:flex;align-items:center;gap:8px;min-width:120px;">
                    <div style="flex:1;background:#e5e7eb;border-radius:99px;height:8px;overflow:hidden;">
                        <div style="width:${barW}%;background:${barCol};height:100%;border-radius:99px;"></div>
                    </div>
                    <span class="${colour} font-bold" style="white-space:nowrap;">${Math.round(pct)}%</span>
                </div>`;
        }

        const tr = document.createElement('tr');
        tr.className = 'border-b border-green-100 hover:bg-green-50';
        tr.innerHTML = `
            <td class="px-3 py-2 font-semibold">🌱 ${r.name}</td>
            <td class="px-3 py-2">${r.fertilizerName || '-'}</td>
            <td class="px-3 py-2">
                <span class="inline-block bg-green-100 text-green-800 text-xs px-2 py-0.5 rounded-full">${blockName}</span>
            </td>
            <td class="px-3 py-2 text-right font-semibold">${Math.round(appliedBags)} ${pkgUnit}</td>
            <td class="px-3 py-2 text-right">${Math.round(budget)} ${pkgUnit}</td>
            <td class="px-3 py-2">${pctCell}</td>`;
        blockBody.appendChild(tr);
    });

    populateRpFilters();
    applyFilterRpRound();
    applyFilterRpBlock();
}

/* -----------------------------------------------------------------
   ROUND NAME SORT — main rounds (P1, P2…) first, then INFILLING,
   then anything else; numeric within each group.
   ----------------------------------------------------------------- */
function compareRoundNames(a, b) {
    function key(name) {
        var n = (name || '').toUpperCase();
        var group = n.indexOf('INFILLING') !== -1 ? 1 : 0;
        var m = n.match(/\bP(\d+)\b/);
        return [group, m ? parseInt(m[1], 10) : 9999];
    }
    var ka = key(a), kb = key(b);
    if (ka[0] !== kb[0]) return ka[0] - kb[0];
    if (ka[1] !== kb[1]) return ka[1] - kb[1];
    return (a || '').localeCompare(b || '', undefined, { numeric: true, sensitivity: 'base' });
}

/* -----------------------------------------------------------------
   DROPDOWN POPULATORS - run whenever master data changes
   ----------------------------------------------------------------- */
function rebuildCategoryDropdowns() {
    // Derive unique categories from items, preserving preferred order for the 3 known ones
    const KNOWN_ORDER = ['Fertilizer', 'Chemical', 'Oil Palm Seedling'];
    const all = [...new Set(items.map(i => i.category).filter(Boolean))];
    const known   = KNOWN_ORDER.filter(c => all.includes(c));
    const custom  = all.filter(c => !KNOWN_ORDER.includes(c) && c !== 'Tools').sort((a, b) => a.localeCompare(b));
    const ordered = [...known, ...custom];

    const txnSel    = document.getElementById('txnCategory');
    const filterSel = document.getElementById('filterCategory');
    const d = I18N[currentLang] || I18N['en'];

    if (txnSel) {
        const prev = txnSel.value;
        txnSel.innerHTML = `<option value="">${d.select_category || '-- Select Category --'}</option>` +
            ordered.map(c => `<option value="${c}">${c}</option>`).join('');
        if (prev && ordered.includes(prev)) txnSel.value = prev;
    }
    if (filterSel) {
        const prev = filterSel.value;
        filterSel.innerHTML = `<option value="">${d.opt_all || 'All'}</option>` +
            ordered.map(c => `<option value="${c}">${c}</option>`).join('');
        if (prev && ordered.includes(prev)) filterSel.value = prev;
    }
}

function populateItemDropdowns() {
    // Rebuild category dropdowns from current items list
    rebuildCategoryDropdowns();
    // Transaction page: rebuild item list preserving current category selection
    filterTxnItemsByCategory();

    // Stock summary filter dropdown — populate via shared filter function
    filterSummaryItemsByCategory();

    // Stock ledger filter dropdowns — preserve current selections on refresh
    refreshLedgerItemDropdown(false);

    // Manuring program: only Fertilizer items — preserve current selection
    // (The Manuring Program form moved to the Budget module: skip when it is not on this page.)
    const mrSel       = document.getElementById('mrFertilizer');
    if (!mrSel) return;
    const mrPrevVal   = mrSel.value;
    const fertilizers = items.filter(i => i.category === 'Fertilizer');
    mrSel.innerHTML   = '<option value="">-- Select Fertilizer --</option>' +
        fertilizers.map(i => `<option value="${String(i.id)}">${i.name} (${i.unit})</option>`).join('');
    // Restore previously selected value if it still exists
    if (mrPrevVal) mrSel.value = mrPrevVal;
}

/**
 * Filters the Item dropdown on the Stock Transaction form
 * based on the selected Category. If no category is selected,
 * all items are shown.
 */
function filterTxnItemsByCategory() {
    const txnCatEl = document.getElementById('txnCategory');
    if (!txnCatEl) return;
    const selectedCat = txnCatEl.value;
    const txnSel      = document.getElementById('txnItem');
    if (!txnSel) return;
    const prevVal     = txnSel.value; // preserve current selection

    // Filter items — show all if no category chosen; always exclude Tools
    const nonTools = items.filter(i => i.category !== 'Tools');
    const filtered = selectedCat
        ? nonTools.filter(i => i.category === selectedCat)
        : nonTools;

    const d = I18N[currentLang] || I18N['en'];
    txnSel.innerHTML = `<option value="">${d.select_item}</option>` +
        filtered.map(i => `<option value="${i.id}">${i.name}</option>`).join('');

    // Restore previous selection if it still exists in the filtered list
    if (prevVal && filtered.some(i => String(i.id) === String(prevVal))) {
        txnSel.value = prevVal;
    }
    // Re-evaluate conditional UI (manuring round picker, etc.)
    updateManuringVisibility();
}

function populateLocationDropdowns() {
    const sel = document.getElementById('txnLocation');
    if (!sel) return;
    const d = I18N[currentLang] || I18N['en'];
    sel.innerHTML = buildLocationOptionsHtml();
}

/* -----------------------------------------------------------------
   LIVE STOCK CALCULATION
   On Hand = sum(In) - sum(Out) + sum(Adj as signed value)
   For simplicity: In and Adj add to stock, Out subtracts.
   ----------------------------------------------------------------- */
function calcOnHand(itemId) {
    return transactions
        .filter(t => String(t.itemId) === String(itemId))
        .reduce((total, t) => {
            const qty = parseFloat(t.qty) || 0;
            if (t.type === 'In' || t.type === 'Adj') return total + qty;
            if (t.type === 'Out')                    return total - qty;
            return total;
        }, 0);
}

function calcOnHandFiltered(itemId, from, to) {
    return transactions
        .filter(t => {
            if (String(t.itemId) !== String(itemId)) return false;
            if (from && (t.date || '') < from) return false;
            if (to   && (t.date || '') > to)   return false;
            return true;
        })
        .reduce((total, t) => {
            const qty = parseFloat(t.qty) || 0;
            if (t.type === 'In' || t.type === 'Adj') return total + qty;
            if (t.type === 'Out')                    return total - qty;
            return total;
        }, 0);
}

function renderLiveStock() {
    const body = document.getElementById('liveStockBody');
    if (!body) return;
    body.innerHTML = '';
    if (items.length === 0) {
        body.innerHTML = '<tr><td colspan="5" class="px-3 py-4 text-center text-gray-500">No items defined yet.</td></tr>';
        return;
    }

    // Sort items by category order: Fertilizer → Chemical → Oil Palm Seedling
    const CATEGORY_ORDER = { 'Fertilizer': 1, 'Chemical': 2, 'Oil Palm Seedling': 3 };
    const sorted = [...items].sort((a, b) => {
        const orderA = CATEGORY_ORDER[a.category] || 99;
        const orderB = CATEGORY_ORDER[b.category] || 99;
        if (orderA !== orderB) return orderA - orderB;
        return a.name.localeCompare(b.name); // alphabetical within each category
    });

    sorted.forEach(it => {
        const onHandBase = calcOnHand(it.id);
        const factor     = parseFloat(it.qtyPerUnit) || 0;
        const pkgUnit    = it.packageUnit || '';
        const cleanBase  = onHandBase === 0 ? 0 : Math.round(onHandBase * 100) / 100;
        const displayQty  = (pkgUnit && factor > 0)
            ? Math.round(onHandBase * 100 / factor) / 100
            : cleanBase;
        const displayUnit = (pkgUnit && factor > 0) ? pkgUnit : (it.baseUnit || it.unit);
        const secondaryHtml = (pkgUnit && factor > 0)
            ? ` <span class="text-gray-400 text-xs font-normal">(${cleanBase.toFixed(2)} ${it.baseUnit || it.unit})</span>`
            : '';

        // Status logic: Low Stock alert ONLY for Chemicals at/below threshold
        // Compare in base unit against threshold
        let statusHtml = '';
        if (it.category === 'Chemical') {
            if (onHandBase <= it.threshold) {
                statusHtml = '<span class="text-red-600 font-bold">⚠️ Low Stock</span>';
            } else {
                statusHtml = '<span class="text-green-700 font-semibold">✅ OK</span>';
            }
        } else {
            statusHtml = '<span class="text-gray-500">➖ N/A</span>';
        }

        const tr = document.createElement('tr');
        tr.className = 'border-b border-green-100 hover:bg-green-50';
        tr.innerHTML = `
            <td class="px-3 py-2">${it.name}</td>
            <td class="px-3 py-2">${it.category}</td>
            <td class="px-3 py-2 font-bold">${displayQty}${secondaryHtml}</td>
            <td class="px-3 py-2">${displayUnit}</td>
            <td class="px-3 py-2">${statusHtml}</td>`;
        body.appendChild(tr);
    });
}

/* -----------------------------------------------------------------
   STOCK SUMMARY (AUDIT TRAIL) - filtering + render + export
   ----------------------------------------------------------------- */
let currentFilteredTxns = []; // tracks what's visible for the export button

function getFilteredTransactions() {
    const cat   = document.getElementById('filterCategory').value;
    const itm   = document.getElementById('filterItem').value;
    const typ   = document.getElementById('filterType').value;
    const from  = document.getElementById('filterFrom').value;
    const to    = document.getElementById('filterTo').value;

    return transactions.filter(t => {
        if (t.category === 'Tools')    return false;
        if (cat && t.category !== cat) return false;
        if (itm && t.itemName !== itm) return false;
        if (typ && t.type !== typ)     return false;
        if (from && t.date < from)     return false;
        if (to   && t.date > to)       return false;
        return true;
    }).sort((a,b) => {
        const dateCmp = b.date.localeCompare(a.date);
        if (dateCmp !== 0) return dateCmp;
        const typeOrder = {In: 0, Adj: 1, Out: 2};
        const typeCmp = (typeOrder[a.type] ?? 1) - (typeOrder[b.type] ?? 1);
        if (typeCmp !== 0) return typeCmp;
        return b.id - a.id;
    });
}

// Running balance for an item up to and including the given transaction.
// Same-date tiebreaker: In(0) → Adj(1) → Out(2), matching the display sort order.
function calcBalanceUpTo(itemId, refTxn) {
    const typeOrder = {In: 0, Adj: 1, Out: 2};
    const refOrd = typeOrder[refTxn.type] ?? 1;
    return transactions
        .filter(t => {
            if (String(t.itemId) !== String(itemId)) return false;
            if (t.date < refTxn.date) return true;
            if (t.date > refTxn.date) return false;
            const tOrd = typeOrder[t.type] ?? 1;
            if (tOrd !== refOrd) return tOrd <= refOrd;
            return t.id <= refTxn.id;
        })
        .reduce((total, t) => {
            const qty = parseFloat(t.qty) || 0;
            if (t.type === 'In' || t.type === 'Adj') return total + qty;
            if (t.type === 'Out')                    return total - qty;
            return total;
        }, 0);
}

// Notes (stored as remarks): safe to put in HTML text and attributes
function _escNote(v) {
    return String(v == null ? '' : v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}
function updateTxnNotesCount(id) {
    const el = document.getElementById(id), c = document.getElementById(id + 'Count');
    if (el && c) c.textContent = `${el.value.length} / 500`;
}

function renderSummary() {
    currentFilteredTxns = getFilteredTransactions();
    const body = document.getElementById('summaryBody');
    if (!body) return;
    body.innerHTML = '';

    const total      = currentFilteredTxns.length;
    const totalPages = Math.max(1, Math.ceil(total / txnPageSize));
    txnCurrentPage   = Math.min(Math.max(1, txnCurrentPage), totalPages);
    const start      = (txnCurrentPage - 1) * txnPageSize;
    const end        = Math.min(start + txnPageSize, total);
    const pageTxns   = currentFilteredTxns.slice(start, end);

    // Update "Showing X–Y of Z" label
    const infoEl = document.getElementById('txnPageInfo');
    if (infoEl) {
        infoEl.textContent = total === 0 ? '' : `Showing ${start + 1}–${end} of ${total} entries`;
    }

    // Keep page-size selector in sync
    const sizeSel = document.getElementById('txnPageSizeSel');
    if (sizeSel && sizeSel.value !== String(txnPageSize)) sizeSel.value = String(txnPageSize);

    if (total === 0) {
        body.innerHTML = '<tr><td colspan="11" class="px-3 py-4 text-center text-gray-500">No transactions match the current filters.</td></tr>';
        _renderTxnPagination(0, 1);
        return;
    }
    _renderTxnPagination(total, totalPages);

    pageTxns.forEach(t => {
        const tr = document.createElement('tr');
        tr.className = 'border-b border-green-100 hover:bg-green-50';

        // Look up the item to get defaultQtyUnit, baseUnit, packageUnit, qtyPerUnit
        const item       = items.find(i => String(i.id) === String(t.itemId));
        const baseUnit   = item ? (item.baseUnit || item.unit || t.unit || '') : (t.unit || '');
        const pkgUnit    = item ? (item.packageUnit || '') : '';
        const factor     = item ? (parseFloat(item.qtyPerUnit) || 0) : 0;
        const defUnit    = (item && pkgUnit && item.defaultQtyUnit === 'package') ? 'package' : 'base';
        const baseQty    = parseFloat(t.qty) || 0;

        function formatQty(qty) {
            if (defUnit === 'package' && pkgUnit && factor > 0) {
                return `${(qty / factor).toFixed(2)} ${pkgUnit}`;
            }
            return `${qty} ${baseUnit}`;
        }

        const qtyIn  = t.type === 'In' || (t.type === 'Adj' && baseQty >= 0) ? formatQty(Math.abs(baseQty)) : '';
        const qtyOut = t.type === 'Out' || (t.type === 'Adj' && baseQty < 0) ? formatQty(Math.abs(baseQty)) : '';

        // Round badges
        let roundHtml = '<span class="text-gray-300 text-xs">—</span>';
        const badges = [];
        if (t.manuringRoundName) {
            badges.push(`<span class="inline-block bg-green-100 text-green-800 text-xs px-2 py-0.5 rounded-full">🌱 ${t.manuringRoundName}</span>`);
        }
        if (t.maintRoundName) {
            badges.push(`<span class="inline-block bg-orange-100 text-orange-800 text-xs px-2 py-0.5 rounded-full">🔧 ${t.maintRoundName}</span>`);
        }
        if (badges.length > 0) roundHtml = badges.join('<br/>');

        const balance = calcBalanceUpTo(t.itemId, t);
        const balanceDisplay = (() => {
            // Eliminate -0 and floating-point noise before formatting
            const raw = parseFloat(balance);
            if (defUnit === 'package' && pkgUnit && factor > 0) {
                const pkg = Math.round(raw * 100 / factor) / 100;
                return `${pkg.toFixed(2)} ${pkgUnit}`;
            }
            const clean = raw === 0 ? 0 : Math.round(raw * 100) / 100;
            return `${clean.toFixed(2)} ${baseUnit}`;
        })();

        const d = I18N[currentLang] || I18N['en'];
        const cellCls = 'px-3 py-2 text-center border border-green-100';
        tr.innerHTML = `
            <td class="${cellCls}" data-label="${d.col_date}"><span class="sum-date-val">${fmtDate(t.date)}</span></td>
            <td class="${cellCls}" data-label="${d.col_item}">${t.itemName}</td>
            <td class="${cellCls} text-green-700 font-semibold${!qtyIn ? ' em-empty' : ''}" data-label="${d.sum_lbl_qty_in}">${qtyIn}</td>
            <td class="${cellCls} text-red-600 font-semibold${!qtyOut ? ' em-empty' : ''}" data-label="${d.sum_lbl_qty_out}">${qtyOut}</td>
            <td class="${cellCls}" data-label="${d.col_location}">${t.location}</td>
            <td class="${cellCls}" data-label="${d.col_round}">${roundHtml}</td>
            <td class="${cellCls} font-bold" data-label="${d.col_balance}">${balanceDisplay}</td>
            <td class="${cellCls}" data-label="${d.col_user}">${t.user}</td>
            <td class="px-3 py-2 text-left border border-green-100 text-gray-600 italic${t.remarks ? '' : ' em-empty'}" data-label="${d.col_notes || 'Notes'}" style="max-width:200px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="${_escNote(t.remarks)}" onclick="if(this.scrollWidth>this.clientWidth)alert(this.title)">${t.remarks ? _escNote(t.remarks) : '<span class="text-gray-300 text-xs" style="font-style:normal">—</span>'}</td>
            <td class="${cellCls}">
                ${t.picture
                    ? `<span style="position:relative;display:inline-block;"><img src="${t.picture}" onclick="viewTxnPicture(${t.id})" title="Click to enlarge"
                           style="width:56px;height:56px;object-fit:cover;border-radius:6px;cursor:pointer;border:1px solid #d1fae5;" />${_photoRecordPhotos(t).length > 1 ? `<span style="position:absolute;right:-6px;bottom:-6px;background:#166534;color:#fff;font-size:11px;font-weight:700;border-radius:10px;padding:1px 6px;">+${_photoRecordPhotos(t).length - 1}</span>` : ''}</span>`
                    : '<span class="text-gray-300 text-xs">—</span>'}
            </td>
            <td class="${cellCls}">
                <div class="flex gap-2 flex-wrap justify-center">
                    <button class="text-xs bg-blue-100 hover:bg-blue-200 text-blue-800 font-semibold px-3 py-1 rounded"
                        onclick="openEditTxnModal(${t.id})">${d.btn_edit}</button>
                    <button class="text-xs bg-red-100 hover:bg-red-200 text-red-800 font-semibold px-3 py-1 rounded"
                        onclick="deleteSummaryTransaction(${t.id})">${d.btn_delete}</button>
                </div>
            </td>`;
        body.appendChild(tr);
    });
}

function _renderTxnPagination(total, totalPages) {
    const el = document.getElementById('txnPagination');
    if (!el) return;
    if (total === 0 || totalPages <= 1) { el.innerHTML = ''; return; }

    const btnCls  = 'px-3 py-1 rounded border text-xs font-semibold transition-colors';
    const actCls  = 'bg-green-700 text-white border-green-700';
    const idleCls = 'bg-white text-gray-700 border-gray-300 hover:bg-green-50';
    const disCls  = 'bg-white text-gray-300 border-gray-200 cursor-default';

    function btn(label, page, disabled, active) {
        const cls = disabled ? disCls : (active ? actCls : idleCls);
        const click = (!disabled && !active) ? `onclick="txnGoToPage(${page})"` : '';
        return `<button class="${btnCls} ${cls}" ${click} ${disabled ? 'disabled' : ''}>${label}</button>`;
    }

    const cur = txnCurrentPage;
    let pages = [];

    // Always show first, last, current ±2, with ellipsis
    const show = new Set([1, totalPages]);
    for (let p = Math.max(1, cur - 2); p <= Math.min(totalPages, cur + 2); p++) show.add(p);
    const sorted = [...show].sort((a, b) => a - b);

    let html = btn('First', 1, cur === 1, false) + btn('Previous', cur - 1, cur === 1, false);
    let prev = 0;
    for (const p of sorted) {
        if (prev && p - prev > 1) html += `<span class="px-1 text-gray-400 text-xs self-center">…</span>`;
        html += btn(p, p, false, p === cur);
        prev = p;
    }
    html += btn('Next', cur + 1, cur === totalPages, false) + btn('Last', totalPages, cur === totalPages, false);
    el.innerHTML = html;
}

function txnGoToPage(page) {
    txnCurrentPage = page;
    renderSummary();
    // Scroll table into view
    const tbl = document.getElementById('summaryBody');
    if (tbl) tbl.closest('.bg-white')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function onTxnPageSizeChange() {
    const sel = document.getElementById('txnPageSizeSel');
    if (sel) txnPageSize = parseInt(sel.value) || 25;
    txnCurrentPage = 1;
    renderSummary();
}

// Delete a single transaction from the Stock Summary
async function deleteSummaryTransaction(id) {
    const txn = transactions.find(t => String(t.id) === String(id));
    if (!txn) return;
    if (!confirm(`Delete this transaction?\n\nItem: ${txn.itemName}\nType: ${txn.type}  |  Qty: ${parseFloat(txn.qty).toFixed(2)}  |  Date: ${txn.date}\n\nThis cannot be undone.`)) return;

    const deletingEstate = activeEstate || txn.estate;
    const tombstoneKey = `opp_deleted_txn_ids::${deletingEstate}`;

    // Step 1: tombstone — persisted so the deletion survives page refresh even if
    // the Supabase DELETE hasn't completed yet when the user refreshes.
    try {
        const tombstone = JSON.parse(localStorage.getItem(tombstoneKey)) || [];
        if (!tombstone.includes(String(id))) {
            tombstone.push(String(id));
            localStorage.setItem(tombstoneKey, JSON.stringify(tombstone));
        }
    } catch(e) {}

    // Step 2: update local state synchronously.
    // Write to localStorage DIRECTLY (not via save() which has an activeEstate guard).
    // Update lastKnownIds immediately so any future diff-sync won't try to re-delete.
    transactions = transactions.filter(t => String(t.id) !== String(id));
    lastKnownIds.port_transactions = new Set(transactions.map(r => r.id));
    if (deletingEstate) {
        try {
            const estateKey = getEstateKeys(deletingEstate);
            localStorage.setItem(estateKey.transactions, JSON.stringify(transactions));
        } catch(e) {}
    }
    refreshAll();

    // Step 3: await the Supabase DELETE — same pattern as all other deletes in this codebase.
    if (typeof supabaseClient !== 'undefined') {
        try {
            const { error } = await supabaseClient.from('port_transactions').delete().eq('id', id);
            if (error) {
                console.error('[Delete txn] Supabase error:', error);
                // Keep tombstone so loadFromSupabase will retry on next page load
            } else {
                // Confirmed — clean tombstone entry
                try {
                    const t2 = JSON.parse(localStorage.getItem(tombstoneKey)) || [];
                    localStorage.setItem(tombstoneKey, JSON.stringify(
                        t2.filter(sid => String(sid) !== String(id))
                    ));
                } catch(e) {}
            }
        } catch(err) {
            console.error('[Delete txn] Network error:', err);
        }
    }
}

/**
 * Filters the Item Name dropdown in the Stock Summary filter bar
 * based on the selected Category. If no category is selected,
 * all items are shown. Resets the item selection on category change.
 */
function filterSummaryItemsByCategory() {
    const catEl = document.getElementById('filterCategory');
    if (!catEl) return;
    const selectedCat = catEl.value;
    const filterSel   = document.getElementById('filterItem');
    if (!filterSel) return;
    const prevVal     = filterSel.value;

    const nonTools = items.filter(i => i.category !== 'Tools');
    const filtered = selectedCat
        ? nonTools.filter(i => i.category === selectedCat)
        : nonTools;

    filterSel.innerHTML = '<option value="">All</option>' +
        filtered.map(i => `<option value="${i.name}">${i.name}</option>`).join('');

    // Restore selection if still valid (silently falls to '' if category changed or item removed)
    if (prevVal) filterSel.value = prevVal;
    txnCurrentPage = 1;
    renderSummary();
}

// Export currently filtered rows to Excel via SheetJS
document.getElementById('exportExcelBtn')?.addEventListener('click', () => {
    if (!window.XLSX) { needXLSX().then(() => document.getElementById('exportExcelBtn').click()).catch(() => {}); return; }
    if (currentFilteredTxns.length === 0) {
        alert((I18N[currentLang] || I18N['en']).alert_no_data_export || 'No data to export.');
        return;
    }
    const rows = currentFilteredTxns.map(t => ({
        Date: t.date,
        Item: t.itemName,
        Category: t.category,
        Type: t.type,
        Quantity: parseFloat(t.qty).toFixed(2),
        Unit: t.unit,
        Location: t.location,
        'Manuring Round': t.manuringRoundName || '',
        Notes: t.remarks || '',
        User: t.user
    }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Stock Summary');
    const stamp = new Date().toISOString().slice(0,10);
    XLSX.writeFile(wb, `stock_summary_${stamp}.xlsx`);
});

/* -----------------------------------------------------------------
   STOCK LEDGER - monthly movement + running balance per item
   ----------------------------------------------------------------- */
let currentFilteredLedgerPivot = { itemList: [], months: [] }; // tracks what's visible for the export button

/**
 * Re-filters the Item Name dropdown when the Stock Ledger category changes.
 * @param {boolean} resetSelection - true when called from the category
 *   onchange handler (clears the item pick); false when called from a
 *   routine refresh, where the current selection should be preserved.
 */
function refreshLedgerItemDropdown(resetSelection) {
    const ledgCatEl = document.getElementById('filterLedgerCategory');
    if (!ledgCatEl) return;
    const selectedCat = ledgCatEl.value;
    const filterSel    = document.getElementById('filterLedgerItem');
    if (!filterSel) return;
    const prevVal       = filterSel.value;

    const nonTools = items.filter(i => i.category !== 'Tools');
    const filtered = selectedCat
        ? nonTools.filter(i => i.category === selectedCat)
        : nonTools;

    filterSel.innerHTML = '<option value="">All</option>' +
        filtered.map(i => `<option value="${i.name}">${i.name}</option>`).join('');

    if (!resetSelection && prevVal && filtered.some(i => i.name === prevVal)) {
        filterSel.value = prevVal;
    }
    renderLedger();
}


function formatLedgerMonth(yearMonth) {
    const [y, m] = yearMonth.split('-');
    const names = ['January','February','March','April','May','June',
                    'July','August','September','October','November','December'];
    return `${names[parseInt(m, 10) - 1] || m} ${y}`;
}

/**
 * Builds one row per item per calendar month that had any stock movement,
 * with a running balance carried forward across that item's full history.
 * @param {boolean} applyFilters - when true (default), restricts the result
 *   to the current Category/Item/Year filter selections. Pass false to get
 *   every item's complete, unfiltered monthly history — used by the Stock
 *   Ledger pivot below, which needs the full history to carry balances
 *   forward correctly even into months it isn't currently displaying.
 */
function getLedgerRows(applyFilters) {
    if (applyFilters === undefined) applyFilters = true;
    const cat  = applyFilters ? document.getElementById('filterLedgerCategory').value : '';
    const itm  = applyFilters ? document.getElementById('filterLedgerItem').value     : '';
    const from = applyFilters ? ((document.getElementById('ledgerFrom') || {}).value || '') : '';
    const to   = applyFilters ? ((document.getElementById('ledgerTo')   || {}).value || '') : '';

    const groups = {}; // key: "itemId|YYYY-MM"
    transactions.forEach(t => {
        if (t.category === 'Tools') return;
        const month = (t.date || '').slice(0, 7);
        if (!month) return;
        const key = `${t.itemId}|${month}`;
        if (!groups[key]) {
            groups[key] = { itemId: t.itemId, itemName: t.itemName, category: t.category,
                             unit: t.unit, month, received: 0, issued: 0 };
        }
        const _qty = parseFloat(t.qty) || 0;
        if (t.type === 'In' || (t.type === 'Adj' && _qty >= 0)) groups[key].received += _qty;
        else if (t.type === 'Out' || (t.type === 'Adj' && _qty < 0)) groups[key].issued += Math.abs(_qty);
    });

    const rows = Object.values(groups).sort((a, b) =>
        String(a.itemId).localeCompare(String(b.itemId)) || a.month.localeCompare(b.month));

    // Running balance, carried forward in chronological order per item
    const runningBalance = {};
    rows.forEach(r => {
        const opening = runningBalance[r.itemId] || 0;
        r.balance = opening + r.received - r.issued;
        runningBalance[r.itemId] = r.balance;
    });

    return rows.filter(r => {
        if (cat  && r.category !== cat)         return false;
        if (itm  && r.itemName !== itm)         return false;
        if (from && r.month < from.slice(0, 7)) return false;
        if (to   && r.month > to.slice(0, 7))   return false;
        return true;
    });
}

// Right-aligned numeric format with thousands separators, e.g. 12,345.00
// Rounds to 2dp and converts -0 / floating-point noise to 0 before formatting.
function formatLedgerQty(qty) {
    const v = Math.round(parseFloat(qty) * 100) / 100;
    const clean = v === 0 ? 0 : v;
    return clean.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// Item ordering for the Stock Ledger: Fertilizer, then Chemical, then
// Oil Palm Seedling (any other/unknown category sorts after all of these).
const LEDGER_CATEGORY_ORDER = ['Fertilizer', 'Chemical', 'Oil Palm Seedling'];
function ledgerCategoryRank(cat) {
    const idx = LEDGER_CATEGORY_ORDER.indexOf(cat);
    return idx === -1 ? LEDGER_CATEGORY_ORDER.length : idx;
}

// Builds the inclusive list of 'YYYY-MM' strings from startYM to endYM, so
// the ledger can show every month in a range — including ones with zero
// movement — instead of only months that happen to have a transaction.
function enumerateLedgerMonths(startYM, endYM) {
    const months = [];
    let [y, m] = startYM.split('-').map(Number);
    const [endY, endM] = endYM.split('-').map(Number);
    while (y < endY || (y === endY && m <= endM)) {
        months.push(`${y}-${String(m).padStart(2, '0')}`);
        m++;
        if (m > 12) { m = 1; y++; }
    }
    return months;
}

/**
 * Reshapes the per-item-month ledger data into a pivot: one row per item
 * (kept if it matches the Category/Item filters, ordered Fertilizer →
 * Chemical → Oil Palm Seedling), one column per month. Months always form a
 * continuous range — Jan–Dec of the selected Year, or the full span of the
 * item's history when no Year is selected — so a month with no movement
 * still gets its own column instead of being skipped. Each item gets a
 * `series` array aligned to the returned `months`, with the Balance carried
 * forward into any month that had no movement for that item.
 */
function buildLedgerPivot() {
    const cat  = document.getElementById('filterLedgerCategory').value;
    const itm  = document.getElementById('filterLedgerItem').value;
    const from = ((document.getElementById('ledgerFrom') || {}).value || '');
    const to   = ((document.getElementById('ledgerTo')   || {}).value || '');

    // Full, unfiltered per-item-month history (correct running balance)
    const allRows = getLedgerRows(false);

    const byItem = {};
    allRows.forEach(r => {
        if (!byItem[r.itemId]) {
            const itemRec = items.find(i => String(i.id) === String(r.itemId));
            byItem[r.itemId] = { itemId: r.itemId, itemName: r.itemName, category: r.category,
                                  unit: r.unit,
                                  packageUnit: itemRec ? (itemRec.packageUnit || '') : '',
                                  qtyPerUnit:  itemRec ? (parseFloat(itemRec.qtyPerUnit) || 0) : 0,
                                  monthsMap: {}, sortedMonths: [] };
        }
        byItem[r.itemId].monthsMap[r.month] = { received: r.received, issued: r.issued, balance: r.balance };
        byItem[r.itemId].sortedMonths.push(r.month); // already chronological from getLedgerRows
    });

    let itemList = Object.values(byItem).filter(it => {
        if (cat && it.category !== cat) return false;
        if (itm && it.itemName !== itm) return false;
        return true;
    }).sort((a, b) =>
        ledgerCategoryRank(a.category) - ledgerCategoryRank(b.category) ||
        String(a.itemName).localeCompare(String(b.itemName)));

    // Month columns: a continuous range, not just months with movement.
    let months;
    if (from || to) {
        const allMonths = allRows.length > 0 ? allRows.map(r => r.month) : [];
        const startYM = from ? from.slice(0, 7) : (allMonths.length ? allMonths.reduce((a, b) => a < b ? a : b) : '');
        const endYM   = to   ? to.slice(0, 7)   : (allMonths.length ? allMonths.reduce((a, b) => a > b ? a : b) : '');
        months = (startYM && endYM) ? enumerateLedgerMonths(startYM, endYM) : [];
    } else if (allRows.length > 0) {
        const allMonths = allRows.map(r => r.month);
        months = enumerateLedgerMonths(allMonths.reduce((a, b) => a < b ? a : b),
                                        allMonths.reduce((a, b) => a > b ? a : b));
    } else {
        months = [];
    }

    // Build each item's per-month series aligned to `months`, carrying the
    // balance forward through any month with no movement.
    itemList.forEach(it => {
        let lastBalance = 0, idx = 0;
        it.series = months.map(m => {
            while (idx < it.sortedMonths.length && it.sortedMonths[idx] <= m) {
                lastBalance = it.monthsMap[it.sortedMonths[idx]].balance;
                idx++;
            }
            const known = it.monthsMap[m];
            return known
                ? { received: known.received, issued: known.issued, balance: known.balance }
                : { received: 0, issued: 0, balance: lastBalance };
        });
    });

    return { itemList, months };
}

// Formats a quantity for display in package unit only (when defined).
function formatLedgerDualQty(baseQty, it) {
    if (it.packageUnit && it.qtyPerUnit > 0) {
        const pkgQty = baseQty / it.qtyPerUnit;
        return `${formatLedgerQty(pkgQty)} ${it.packageUnit}`;
    }
    return `${formatLedgerQty(baseQty)} ${it.unit}`;
}

// Plain-text equivalent of formatLedgerDualQty for the Excel export (no HTML).
function formatLedgerDualQtyPlain(baseQty, it) {
    const v = Math.round(parseFloat(baseQty) * 100) / 100;
    const clean = v === 0 ? 0 : v;
    if (it.packageUnit && it.qtyPerUnit > 0) {
        const pkgQty = clean / it.qtyPerUnit;
        return `${pkgQty.toFixed(2)} ${it.packageUnit}`;
    }
    return `${clean.toFixed(2)} ${it.unit}`;
}

function renderLedger() {
    const pivot = buildLedgerPivot();
    currentFilteredLedgerPivot = pivot;
    const { itemList, months } = pivot;

    const headRow = document.getElementById('ledgerHeadRow');
    const body    = document.getElementById('ledgerBody');
    if (!headRow || !body) return;

    const d = I18N[currentLang] || I18N['en'];

    headRow.innerHTML =
        `<th class="px-3 py-2 text-left ledger-col-item">${d.col_item}</th>` +
        `<th class="px-3 py-2 text-left ledger-col-detail">${d.col_detail}</th>` +
        months.map(m => `<th class="px-3 py-2 text-right">${formatLedgerMonth(m)}</th>`).join('');

    body.innerHTML = '';
    if (itemList.length === 0 || months.length === 0) {
        body.innerHTML = `<tr><td colspan="${2 + months.length}" class="px-3 py-4 text-center text-gray-500">No stock movement recorded for the selected filters.</td></tr>`;
        return;
    }

    const DETAIL_ROWS = [
        { key: 'received', label: d.col_qty_in,  rowClass: 'ledger-row-in' },
        { key: 'issued',   label: d.col_qty_out, rowClass: 'ledger-row-out' },
        { key: 'balance',  label: d.col_balance, rowClass: 'ledger-row-balance' },
    ];

    itemList.forEach((it, itemIdx) => {
        const altClass = itemIdx % 2 === 1 ? 'ledger-group-alt' : '';
        DETAIL_ROWS.forEach((detail, rowIdx) => {
            const tr = document.createElement('tr');
            const isLastRow = rowIdx === DETAIL_ROWS.length - 1;
            tr.className = [altClass, detail.rowClass, isLastRow ? 'ledger-closing-row' : '']
                .filter(Boolean).join(' ');

            const itemCellHtml = rowIdx === 0
                ? `<td class="px-3 py-2 ledger-item-cell" rowspan="${DETAIL_ROWS.length}">${it.itemName}</td>`
                : '';

            const valueCellsHtml = it.series.map(s =>
                `<td class="px-3 py-2 text-right ledger-num">${formatLedgerDualQty(s[detail.key], it)}</td>`
            ).join('');

            tr.innerHTML = `
                ${itemCellHtml}
                <td class="px-3 py-2 ledger-detail-cell">${detail.label}</td>
                ${valueCellsHtml}`;
            body.appendChild(tr);
        });
    });
}


// Export the currently filtered ledger pivot to Excel via SheetJS, mirroring
// the on-screen Item / Detail / Month layout.
document.getElementById('exportLedgerBtn')?.addEventListener('click', () => {
    if (!window.XLSX) { needXLSX().then(() => document.getElementById('exportLedgerBtn').click()).catch(() => {}); return; }
    const { itemList, months } = currentFilteredLedgerPivot;
    if (itemList.length === 0 || months.length === 0) {
        alert((I18N[currentLang] || I18N['en']).alert_no_data_export || 'No data to export.');
        return;
    }
    const detailLabels = [
        { key: 'received', label: 'Quantity In' },
        { key: 'issued',   label: 'Quantity Out' },
        { key: 'balance',  label: 'Balance' },
    ];
    const rows = [];
    itemList.forEach(it => {
        detailLabels.forEach(detail => {
            const row = { Item: it.itemName, Category: it.category, Detail: detail.label };
            months.forEach((m, i) => {
                row[formatLedgerMonth(m)] = formatLedgerDualQtyPlain(it.series[i][detail.key], it);
            });
            rows.push(row);
        });
    });
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Stock Ledger');
    const stamp = new Date().toISOString().slice(0,10);
    XLSX.writeFile(wb, `stock_ledger_${stamp}.xlsx`);
});

/* -----------------------------------------------------------------
   DASHBOARD RENDER
   ----------------------------------------------------------------- */
function renderDashboard() {
    // Total item types
    const dashTotalItems = document.getElementById('dashTotalItems');
    if (!dashTotalItems) return;
    dashTotalItems.textContent = items.length;

    // Low stock alerts (Chemicals only)
    const lowStockCount = items.filter(it =>
        it.category === 'Chemical' && calcOnHand(it.id) <= it.threshold
    ).length;
    const dashLowStock = document.getElementById('dashLowStock');
    if (dashLowStock) dashLowStock.textContent = lowStockCount;

    // Monthly usage (sum of "Out" qty within current month)
    const now = new Date();
    const yyyy = now.getFullYear();
    const mm   = String(now.getMonth() + 1).padStart(2, '0');
    const monthPrefix = `${yyyy}-${mm}`;
    const monthlyUsage = transactions
        .filter(t => t.type === 'Out' && t.date && t.date.startsWith(monthPrefix))
        .reduce((sum, t) => sum + t.qty, 0);
    document.getElementById('dashMonthlyUsage').textContent = monthlyUsage;

    // Recent 5 transactions
    const body = document.getElementById('dashRecentBody');
    body.innerHTML = '';
    const recent = [...transactions]
        .sort((a,b) => b.date.localeCompare(a.date) || b.id - a.id)
        .slice(0, 5);
    if (recent.length === 0) {
        body.innerHTML = '<tr><td colspan="5" class="px-3 py-4 text-center text-gray-500">No transactions yet.</td></tr>';
        return;
    }
    recent.forEach(t => {
        const tr = document.createElement('tr');
        tr.className = 'border-b border-green-100 hover:bg-green-50';
        const typeColour = t.type === 'In'  ? 'text-green-700'
                        : t.type === 'Out' ? 'text-red-600'
                        : 'text-yellow-700';
        tr.innerHTML = `
            <td class="px-3 py-2">${fmtDate(t.date)}</td>
            <td class="px-3 py-2">${t.itemName}</td>
            <td class="px-3 py-2 font-semibold ${typeColour}">${t.type}</td>
            <td class="px-3 py-2">${parseFloat(t.qty).toFixed(2)} ${t.unit}</td>
            <td class="px-3 py-2">${t.location}</td>`;
        body.appendChild(tr);
    });

    renderManuringPctChart();
    renderMaintPctTracker();
    renderChemUsageTracker();
    renderRainfallChart();
    renderSeedlingPlantingChart();
}


/* =================================================================
   MANURING PROGRAM - PROGRESS TRACKER (per-round monthly cards)
   ================================================================= */
let manuringPctChartInstance = null;
const manuringMonthInstances = {};

function renderManuringPctChart() {
    var yearLbl  = document.getElementById('manuringPctChartYear');
    var empty    = document.getElementById('manuringPctChartEmpty');
    var cardBox  = document.getElementById('manuringPctCards');
    if (!empty || !cardBox) return;

    var asAt         = getDashAsAt();
    var currentYear  = String(new Date().getFullYear());
    var selectedYear = asAt ? asAt.slice(0,4) : currentYear;
    var fromMonth    = selectedYear + '-01';
    var toMonth      = asAt ? asAt.slice(0,7) : (selectedYear + '-12');
    if (yearLbl) yearLbl.textContent = I18N[currentLang]['dash_lbl_tracking_year'] + selectedYear;

    var rounds = manuringRounds.filter(function(r){
        var tp = r.targetPeriod || r.targetperiod || '';
        var tpInRange = tp && tp >= fromMonth && tp <= toMonth;
        var hasTxns   = transactions.some(function(t){
            return String(t.manuringRoundId)===String(r.id)&&t.type==='Out'&&t.date&&
                   t.date.slice(0,7) >= fromMonth && t.date.slice(0,7) <= toMonth;
        });
        return tpInRange || hasTxns;
    });

    if (manuringPctChartInstance){ manuringPctChartInstance.destroy(); manuringPctChartInstance=null; }
    Object.keys(manuringMonthInstances).forEach(function(k){
        if (manuringMonthInstances[k]){ manuringMonthInstances[k].destroy(); delete manuringMonthInstances[k]; }
    });

    if (rounds.length === 0) {
        empty.classList.remove('hidden');
        cardBox.innerHTML = '';
        return;
    }
    empty.classList.add('hidden');

    var MN    = I18N[currentLang]['months_short'];
    var MFull = I18N[currentLang]['months_full'];

    var roundData = rounds.map(function(r){
        var tp          = r.targetPeriod || r.targetperiod || '';
        var tpMIdx      = tp ? parseInt(tp.split('-')[1],10)-1 : -1;
        var tpLabel     = tpMIdx>=0 ? MN[tpMIdx]+' '+tp.slice(0,4) : '--';
        var budget      = calcRoundBudget(r);
        var kgPerUnit   = getKgPerUnit(r);
        var pkgUnit     = getRoundPkgUnit(r);
        var filteredTxns = transactions.filter(function(t){
            return String(t.manuringRoundId)===String(r.id)&&t.type==='Out'&&t.date&&
                   t.date.slice(0,7) >= fromMonth && t.date.slice(0,7) <= toMonth;
        });
        var appliedKg   = filteredTxns.reduce(function(s,t){ return s+(parseFloat(t.qty)||0); }, 0);
        var appliedBags = kgPerUnit>0 ? appliedKg/kgPerUnit : appliedKg;
        var pct         = budget>0 ? Math.round((appliedBags/budget)*100) : null;
        var monthlyBags = new Array(12).fill(0);
        filteredTxns.forEach(function(t){
            var mi = parseInt(t.date.split('-')[1],10)-1;
            if (mi>=0&&mi<12){
                var bags=(parseFloat(t.qty)||0)/(kgPerUnit>0?kgPerUnit:1);
                monthlyBags[mi]+=bags;
            }
        });
        monthlyBags = monthlyBags.map(function(v){ return parseFloat(v.toFixed(2)); });
        return { id:r.id, name:r.name, tp:tp, tpLabel:tpLabel, tpMIdx:tpMIdx,
                 budget:Math.round(budget), applied:Math.round(appliedBags),
                 budgetRaw:budget, appliedRaw:appliedBags,
                 pct:pct, fertilizer:r.fertilizerName||'--', monthlyBags:monthlyBags, pkgUnit:pkgUnit };
    });

    // Sort by target month ascending; within the same month sort by round name (P1, P2…)
    // Rounds with no target period go last.
    roundData.sort(function(a, b) {
        if (!a.tp && !b.tp) return compareRoundNames(a.name, b.name);
        if (!a.tp) return 1;
        if (!b.tp) return -1;
        if (a.tp !== b.tp) return a.tp < b.tp ? -1 : 1;
        return compareRoundNames(a.name, b.name);
    });

    cardBox.innerHTML = '';

    roundData.forEach(function(d){
        var pctVal   = d.pct;
        var barW     = pctVal!==null ? Math.min(100,pctVal) : 0;
        var barColor = pctVal===null ? '#CBD5E1' : pctVal>=100 ? '#22C55E' : pctVal>=50 ? '#F59E0B' : '#EF4444';
        var badge    = pctVal===null
            ? '<span style="font-size:10px;color:#94A3B8;font-weight:600;">'+I18N[currentLang]['dash_no_target_set']+'</span>'
            : '<span style="font-size:15px;font-weight:800;color:'+barColor+';">'+pctVal+'%</span>';

        var card = document.createElement('div');
        card.style.cssText='flex:1;min-width:240px;max-width:340px;background:#FAFAFA;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;';

        var hdr='<div style="background:#F1F5F9;padding:12px 14px 10px;border-bottom:1px solid #E2E8F0;">'
            +'<div style="font-size:12px;font-weight:700;color:#1E293B;margin-bottom:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="'+d.name+'">'+d.name+'</div>'
            +'<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">'
                +'<div style="font-size:10px;color:#64748B;">'+I18N[currentLang]['dash_lbl_target']+'<b style="color:#0F172A;">'+d.tpLabel+'</b> &nbsp; '+d.fertilizer+'</div>'
                +badge
            +'</div>'
            +'<div style="display:flex;align-items:center;gap:8px;">'
                +'<div style="flex:1;height:5px;background:#E2E8F0;border-radius:99px;overflow:hidden;">'
                    +'<div style="width:'+barW+'%;height:100%;background:'+barColor+';border-radius:99px;"></div>'
                +'</div>'
                +'<span style="font-size:10px;color:#64748B;white-space:nowrap;">'+d.applied+' / '+d.budget+' '+d.pkgUnit+'</span>'
            +'</div>'
            +'</div>';

        var canvasId='manuringMonth_'+d.id;
        var body='<div style="padding:10px 12px 12px;">'
            +'<div style="font-size:9.5px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">'+I18N[currentLang]['dash_lbl_cumulative_progress']+selectedYear+')</div>'
            +'<canvas id="'+canvasId+'" height="90"></canvas>'
            +'</div>';

        card.innerHTML=hdr+body;
        cardBox.appendChild(card);

        (function(rData){
            requestAnimationFrame(function(){
                var mc=document.getElementById('manuringMonth_'+rData.id);
                if (!mc) return;

                /* Cumulative % per month — stops after 100% reached */
                var cumBags=0, cumPct=new Array(12).fill(null), done=false;
                for(var mi=0;mi<12;mi++){
                    cumBags+=rData.monthlyBags[mi];
                    if(done){ cumPct[mi]=null; }
                    else if(cumBags>0){
                        var pv=rData.budgetRaw>0?parseFloat(((cumBags/rData.budgetRaw)*100).toFixed(1)):0;
                        cumPct[mi]=pv;
                        if(pv>=100) done=true;
                    }
                }

                /* Bar only for months with actual bags applied */
                var chartData=cumPct.map(function(v,i){
                    return (v!==null && rData.monthlyBags[i]>0)?v:0;
                });

                var barColors=MN.map(function(_,i){
                    var v=cumPct[i];
                    if(!rData.monthlyBags[i]||rData.monthlyBags[i]<=0) return 'rgba(203,213,225,.35)';
                    if(v>=100) return '#22C55E';                              // completed → green
                    if(i===rData.tpMIdx) return '#1B5E20';                   // target month → dark green
                    return v>=50?'#388E3C':'#A5D6A7';                         // ≥50% medium green, <50% light green
                });
                var borderColors=MN.map(function(_,i){
                    var v=cumPct[i];
                    if(!rData.monthlyBags[i]||rData.monthlyBags[i]<=0) return 'transparent';
                    if(v>=100) return '#16A34A';
                    return i===rData.tpMIdx?'#1B5E20':'#2E7D32';
                });

                if(manuringMonthInstances[rData.id]){manuringMonthInstances[rData.id].destroy();}
                manuringMonthInstances[rData.id]=new Chart(mc,{
                    type:'bar',
                    data:{labels:MN,datasets:[{data:chartData,backgroundColor:barColors,borderColor:borderColors,borderWidth:1.5,borderRadius:3}]},
                    options:{
                        responsive:true,maintainAspectRatio:true,
                        layout:{padding:{top:16}},
                        plugins:{
                            legend:{display:false},
                            tooltip:{callbacks:{
                                title:function(it){return MFull[it[0].dataIndex]+' '+selectedYear;},
                                label:function(ctx){
                                    var i=ctx.dataIndex;
                                    var bags=rData.monthlyBags[i];
                                    var cv=cumPct[i];
                                    if(!bags||bags<=0) return I18N[currentLang]['dash_lbl_no_data'];
                                    var lines=[I18N[currentLang]['dash_lbl_applied']+Math.round(bags)+' '+rData.pkgUnit];
                                    if(cv!=null) lines.push(I18N[currentLang]['dash_lbl_cumulative']+cv+'%');
                                    if(i===rData.tpMIdx) lines.push(I18N[currentLang]['dash_lbl_target_month']);
                                    return lines;
                                }
                            }}
                        },
                        scales:{
                            x:{grid:{display:false},ticks:{font:{size:8},maxRotation:0,autoSkip:false}},
                            y:{beginAtZero:true,max:100,
                               ticks:{font:{size:8},callback:function(v){return v+'%';},maxTicksLimit:5},
                               grid:{color:'rgba(241,245,249,.8)'},
                               title:{display:true,text:'%',font:{size:7},color:'#94A3B8'}}
                        }
                    },
                    plugins:[{
                        id:'monthLabel',
                        afterDatasetsDraw:function(chart){
                            var ctx=chart.ctx,meta=chart.getDatasetMeta(0);
                            ctx.save();
                            meta.data.forEach(function(bar,i){
                                var bags=rData.monthlyBags[i];
                                var cv=cumPct[i];
                                if(!bags||bags<=0) return;
                                var y0=chart.scales.y.getPixelForValue(0);
                                var barH=y0-bar.y;
                                var isTarget=i===rData.tpMIdx;
                                /* Bags applied INSIDE bar — white, centred */
                                if(barH>14){
                                    ctx.font='bold 8px Inter,sans-serif';
                                    ctx.fillStyle='#ffffff';
                                    ctx.textAlign='center';
                                    ctx.textBaseline='middle';
                                    ctx.fillText(Math.round(bags),bar.x,bar.y+barH/2);
                                }
                                /* Cumulative % ABOVE bar */
                                if(cv!=null){
                                    ctx.font='bold 8px Inter,sans-serif';
                                    ctx.fillStyle=isTarget?'#1B5E20':'#2E7D32';
                                    ctx.textAlign='center';
                                    ctx.textBaseline='bottom';
                                    ctx.fillText(Math.round(cv)+'%',bar.x,bar.y-1);
                                }
                            });
                            ctx.restore();
                        }
                    }]
                });
            });
        })(d);
    });
}

/* =================================================================
   MAINTENANCE PROGRAM – PROGRESS TRACKER (per-round monthly cards)
   Monthly mini chart shows CUMULATIVE % progress by month
   ================================================================= */
let maintPctTrackerInstances = {};

function renderMaintPctTracker() {
    var yearLbl  = document.getElementById('maintPctTrackerYear');
    var empty    = document.getElementById('maintPctTrackerEmpty');
    var cardBox  = document.getElementById('maintPctTrackerCards');
    if (!empty || !cardBox) return;

    var asAt         = getDashAsAt();
    var currentYear  = String(new Date().getFullYear());
    var selectedYear = asAt ? asAt.slice(0,4) : currentYear;
    var fromMonth    = selectedYear + '-01';
    var toMonth      = asAt ? asAt.slice(0,7) : (selectedYear + '-12');
    if (yearLbl) yearLbl.textContent = I18N[currentLang]['dash_lbl_tracking_year'] + selectedYear;

    var rounds = fieldMaintRounds.filter(function(r){
        var tp = r.targetPeriod || r.targetperiod || '';
        var tpInRange = tp && tp >= fromMonth && tp <= toMonth;
        var hasClaim  = maintClaims.some(function(c){
            return String(c.roundId)===String(r.id)&&c.month&&
                   c.month >= fromMonth && c.month <= toMonth;
        });
        return tpInRange || hasClaim;
    });

    Object.keys(maintPctTrackerInstances).forEach(function(k){
        if (maintPctTrackerInstances[k]){ maintPctTrackerInstances[k].destroy(); delete maintPctTrackerInstances[k]; }
    });

    if (rounds.length === 0) {
        empty.classList.remove('hidden');
        cardBox.innerHTML = '';
        return;
    }
    empty.classList.add('hidden');

    var MN    = I18N[currentLang]['months_short'];
    var MFull = I18N[currentLang]['months_full'];

    var roundData = rounds.map(function(r){
        var tp      = r.targetPeriod || r.targetperiod || '';
        var tpMIdx  = tp ? parseInt(tp.split('-')[1],10)-1 : -1;
        var tpLabel = tpMIdx>=0 ? MN[tpMIdx]+' '+tp.slice(0,4) : '--';

        var roundBlocks = roundBlockNames(r); // else every Estate Info block
        var totalArea   = roundBlocks.reduce(function(s,b){ return s + (blockAreaForRound(r,b)||0); }, 0);

        var totalClaimed = maintClaims
            .filter(function(c){return String(c.roundId)===String(r.id);})
            .reduce(function(s,c){return s+(parseFloat(c.claimedArea)||0);}, 0);
        var pct = totalArea>0 ? Math.round((totalClaimed/totalArea)*100) : null;

        /* Monthly claimed (selected year) */
        var monthlyClaimedArr = new Array(12).fill(0);
        maintClaims
            .filter(function(c){
                return String(c.roundId)===String(r.id)&&c.month&&
                       c.month >= fromMonth && c.month <= toMonth;
            })
            .forEach(function(c){
                var mi = parseInt(c.month.split('-')[1],10)-1;
                if (mi>=0&&mi<12) monthlyClaimedArr[mi] += parseFloat(c.claimedArea)||0;
            });

        /* Cumulative % per month — only show where data exists, stop after 100% reached */
        var cumulativePct = new Array(12).fill(null);
        var cumArea = 0;
        var completed = false;
        for (var mi=0; mi<12; mi++){
            cumArea += monthlyClaimedArr[mi];
            if (completed) {
                /* After 100% — no bar shown */
                cumulativePct[mi] = null;
            } else if (cumArea>0){
                var pctVal = totalArea>0 ? parseFloat(((cumArea/totalArea)*100).toFixed(1)) : 0;
                cumulativePct[mi] = pctVal;
                if (pctVal >= 100) completed = true;
            }
        }

        return { id:r.id, name:r.name, tp:tp, tpLabel:tpLabel, tpMIdx:tpMIdx,
                 maintType:r.maintType||'',
                 totalArea:parseFloat(totalArea.toFixed(2)), totalClaimed:parseFloat(totalClaimed.toFixed(2)),
                 pct:pct, monthlyClaimedArr:monthlyClaimedArr, cumulativePct:cumulativePct };
    });

    // Sort by maintenance type (Spraying → Slashing → Pruning → other), then by target month
    var MAINT_ORDER = ['spray', 'slash', 'weed', 'prun'];
    function maintTypeGroup(t) {
        var n = (t || '').toLowerCase();
        for (var i = 0; i < MAINT_ORDER.length; i++) { if (n.indexOf(MAINT_ORDER[i]) !== -1) return i; }
        return MAINT_ORDER.length;
    }
    roundData.sort(function(a, b) {
        var tg = maintTypeGroup(a.maintType) - maintTypeGroup(b.maintType);
        if (tg !== 0) return tg;
        if (!a.tp && !b.tp) return (a.name||'').localeCompare(b.name||'');
        if (!a.tp) return 1;
        if (!b.tp) return -1;
        return a.tp < b.tp ? -1 : a.tp > b.tp ? 1 : 0;
    });

    cardBox.innerHTML = '';

    roundData.forEach(function(d){
        var pctVal   = d.pct;
        var barW     = pctVal!==null ? Math.min(100,pctVal) : 0;
        var barColor = pctVal===null ? '#CBD5E1' : pctVal>=100 ? '#22C55E' : pctVal>=50 ? '#F59E0B' : '#EF4444';
        var badge    = pctVal===null
            ? '<span style="font-size:10px;color:#94A3B8;font-weight:600;">'+I18N[currentLang]['dash_no_target_set']+'</span>'
            : '<span style="font-size:15px;font-weight:800;color:'+barColor+';">'+pctVal+'%</span>';

        var card = document.createElement('div');
        card.style.cssText = 'flex:1;min-width:240px;max-width:340px;background:#FAFAFA;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;';

        var hdr = '<div style="background:#F1F5F9;padding:12px 14px 10px;border-bottom:1px solid #E2E8F0;">'
            +'<div style="font-size:12px;font-weight:700;color:#1E293B;margin-bottom:6px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="'+d.name+'">'+d.name+'</div>'
            +'<div style="display:flex;justify-content:space-between;align-items:center;margin-bottom:8px;">'
                +'<div style="font-size:10px;color:#64748B;">&#127919; '+I18N[currentLang]['dash_lbl_target']+'<b style="color:#0F172A;">'+d.tpLabel+'</b></div>'
                +badge
            +'</div>'
            +'<div style="display:flex;align-items:center;gap:8px;">'
                +'<div style="flex:1;height:5px;background:#E2E8F0;border-radius:99px;overflow:hidden;">'
                    +'<div style="width:'+barW+'%;height:100%;background:'+barColor+';border-radius:99px;"></div>'
                +'</div>'
                +'<span style="font-size:10px;color:#64748B;white-space:nowrap;">'+d.totalClaimed+' / '+d.totalArea+' Ha</span>'
            +'</div>'
            +'</div>';

        var canvasId = 'maintTrackerMonth_'+d.id;
        var body = '<div style="padding:10px 12px 12px;">'
            +'<div style="font-size:9.5px;font-weight:600;color:#64748B;text-transform:uppercase;letter-spacing:.05em;margin-bottom:6px;">'+I18N[currentLang]['dash_lbl_cumulative_progress']+selectedYear+')</div>'
            +'<canvas id="'+canvasId+'" height="90"></canvas>'
            +'</div>';

        card.innerHTML = hdr + body;
        cardBox.appendChild(card);

        (function(rData){
            requestAnimationFrame(function(){
                var mc = document.getElementById('maintTrackerMonth_'+rData.id);
                if (!mc) return;

                var barColors = MN.map(function(_,i){
                    var v = rData.cumulativePct[i];
                    if (!rData.monthlyClaimedArr[i]||rData.monthlyClaimedArr[i]<=0) return 'rgba(203,213,225,.35)';
                    if (v===null) return 'rgba(203,213,225,.35)';
                    if (v>=100) return '#22C55E';                             // completed → green
                    if (i===rData.tpMIdx) return '#0E7490';                  // target month → deep cyan
                    return v>=50?'#22D3EE':'#A5F3FC';                         // ≥50% cyan, <50% light cyan
                });
                var borderColors = MN.map(function(_,i){
                    var v = rData.cumulativePct[i];
                    if (!rData.monthlyClaimedArr[i]||rData.monthlyClaimedArr[i]<=0) return 'transparent';
                    if (v>=100) return '#16A34A';
                    return i===rData.tpMIdx?'#155E75':'#0891B2';
                });
                var chartData = rData.cumulativePct.map(function(v,i){
                    // No bar if nothing was claimed this month
                    return (v!==null && rData.monthlyClaimedArr[i]>0) ? v : 0;
                });

                if (maintPctTrackerInstances[rData.id]){ maintPctTrackerInstances[rData.id].destroy(); }
                maintPctTrackerInstances[rData.id] = new Chart(mc, {
                    type: 'bar',
                    data: { labels: MN, datasets: [{
                        data:            chartData,
                        backgroundColor: barColors,
                        borderColor:     borderColors,
                        borderWidth:     1.5,
                        borderRadius:    3
                    }]},
                    options: {
                        responsive: true, maintainAspectRatio: true,
                        layout: { padding: { top: 18 } },
                        plugins: {
                            legend: { display: false },
                            tooltip: { callbacks: {
                                title: function(it){ return MFull[it[0].dataIndex]+' '+selectedYear; },
                                label: function(ctx){
                                    var v = rData.cumulativePct[ctx.dataIndex];
                                    if (v===null||v===0) return I18N[currentLang]['dash_lbl_no_data'];
                                    var lines = [I18N[currentLang]['dash_lbl_cumulative']+v+'%'];
                                    var mo = rData.monthlyClaimedArr[ctx.dataIndex];
                                    if (mo>0) lines.push(I18N[currentLang]['dash_lbl_this_month']+mo.toFixed(2)+I18N[currentLang]['dash_lbl_ha']);
                                    if (ctx.dataIndex===rData.tpMIdx) lines.push(I18N[currentLang]['dash_lbl_target_month']);
                                    return lines;
                                }
                            }}
                        },
                        scales: {
                            x: { grid:{display:false}, ticks:{font:{size:8},maxRotation:0} },
                            y: { beginAtZero:true, max:100,
                                 ticks:{font:{size:8},callback:function(v){return v+'%';},maxTicksLimit:5},
                                 grid:{color:'rgba(241,245,249,.8)'},
                                 title:{display:true,text:'%',font:{size:7},color:'#94A3B8'} }
                        }
                    },
                    plugins: [{
                        id: 'maintMonthLabel',
                        afterDatasetsDraw: function(chart){
                            var ctx  = chart.ctx;
                            var meta = chart.getDatasetMeta(0);
                            ctx.save();
                            meta.data.forEach(function(bar,i){
                                var v  = rData.cumulativePct[i];
                                var ha = rData.monthlyClaimedArr[i];
                                if (!ha || ha<=0) return;       // skip months with no claim
                                var y0       = chart.scales.y.getPixelForValue(0);
                                var barH     = y0 - bar.y;
                                var isTarget = i===rData.tpMIdx;
                                /* Ha INSIDE bar — rotated 90° so text is vertical, fully visible */
                                if (barH>10){
                                    ctx.save();
                                    ctx.translate(bar.x, bar.y + barH/2);
                                    ctx.rotate(-Math.PI/2);
                                    ctx.font='bold 7px Inter,sans-serif';
                                    ctx.fillStyle='#ffffff';
                                    ctx.textAlign='center';
                                    ctx.textBaseline='middle';
                                    ctx.fillText(ha.toFixed(1)+' Ha', 0, 0);
                                    ctx.restore();
                                }
                                /* Cumulative % ABOVE bar */
                                ctx.font='bold 8px Inter,sans-serif';
                                ctx.fillStyle = isTarget?'#155E75':'#0E7490';
                                ctx.textAlign='center';
                                ctx.textBaseline='bottom';
                                ctx.fillText(Math.round(v)+'%', bar.x, bar.y-1);
                            });
                            ctx.restore();
                        }
                    }]
                });
            });
        })(d);
    });
}



/* =================================================================
   CHEMICAL USAGE TRACKER — Dashboard card
   Usage/Ha vs max dosage per ingredient per maintenance round
   ================================================================= */
function renderChemUsageTracker() {
    var yearLbl = document.getElementById('chemUsageTrackerYear');
    var empty   = document.getElementById('chemUsageTrackerEmpty');
    var cardBox = document.getElementById('chemUsageTrackerCards');
    if (!empty || !cardBox) return;

    /* Destroy old chart instances */
    if (!window._chemTrackerInstances) window._chemTrackerInstances = {};
    Object.keys(window._chemTrackerInstances).forEach(function(k){
        if (window._chemTrackerInstances[k]){ window._chemTrackerInstances[k].destroy(); delete window._chemTrackerInstances[k]; }
    });

    if (chemIngredients.length === 0 || maintClaims.length === 0) {
        empty.classList.remove('hidden');
        cardBox.innerHTML = '';
        return;
    }

    /* Derive date range from dashboard As at Date filter */
    var asAt         = getDashAsAt();
    var currentYear  = String(new Date().getFullYear());
    var selectedYear = asAt ? asAt.slice(0,4) : currentYear;
    var fromMonth    = selectedYear + '-01';
    var toMonth      = asAt ? asAt.slice(0,7) : (selectedYear + '-12');
    if (yearLbl) yearLbl.textContent = I18N[currentLang]['dash_lbl_tracking_year'] + selectedYear;

    /* Aggregate claims by roundId — filter by the claim's actual worked month (c.month),
       not the round's planned targetPeriod. A round planned for Sep but worked/claimed in
       Aug must still appear when the "as at" date is 31 Aug. Fall back to targetPeriod only
       if the claim carries no month field. */
    var roundMap = {};
    maintClaims.forEach(function(c) {
        var round      = fieldMaintRounds.find(function(r){ return String(r.id) === String(c.roundId); });
        var tp         = round ? (round.targetPeriod || round.targetperiod || '') : '';
        var filterMonth = c.month || tp; // actual worked month preferred
        if (!filterMonth || filterMonth < fromMonth || filterMonth > toMonth) return;

        var key = String(c.roundId);
        if (!roundMap[key]) roundMap[key] = { roundId:c.roundId, roundName:c.roundName, totalClaimed:0, targetPeriod:tp || filterMonth };
        roundMap[key].totalClaimed += parseFloat(c.claimedArea) || 0;
    });
    /* Sort rounds by their linked Target Period, ascending */
    var rounds = Object.values(roundMap).sort(function(a, b){
        return (a.targetPeriod || '').localeCompare(b.targetPeriod || '');
    });

    /* For each ingredient NAME (may span multiple linked chemical items), compute usage/Ha per round */
    var ciCards = [];
    var ciGroups = groupChemIngredientsByName();
    ciGroups.forEach(function(group) {
        var roundBars = [];
        rounds.forEach(function(rm) {
            // Sum quantities across every chemical item sharing this ingredient name
            var totalQty = 0;
            group.items.forEach(function(ciRow) {
                var ciItem = items.find(function(i){ return String(i.id) === String(ciRow.itemId); });
                var rawQty = transactions.filter(function(t) {
                    return t.type === 'Out' &&
                           String(t.itemId) === String(ciRow.itemId) &&
                           t.maintRoundId &&
                           t.date && t.date <= asAt &&   // only up to the "as at" date
                           fieldMaintRounds.some(function(r) {
                               return String(r.id) === String(t.maintRoundId) &&
                                      String(r.id) === String(rm.roundId);
                           });
                }).reduce(function(s,t){ return s + (parseFloat(t.qty)||0); }, 0);
                if (rawQty <= 0) return;
                // Convert from THIS item's own stock unit into the group's
                // reporting unit before adding to the combined total.
                totalQty += convertChemQtyToCiUnit(rawQty, ciItem && (ciItem.baseUnit || ciItem.unit), { unit: group.unit, density: ciRow.density });
            });
            if (totalQty <= 0) return;
            var usagePerHa = rm.totalClaimed > 0 ? totalQty / rm.totalClaimed : 0;
            roundBars.push({ roundName:rm.roundName, usagePerHa:usagePerHa });
        });
        if (roundBars.length > 0) {
            ciCards.push({ ci:group, roundBars:roundBars, maxDosage:parseFloat(group.maxDosage)||0 });
        }
    });

    if (ciCards.length === 0) {
        empty.classList.remove('hidden');
        cardBox.innerHTML = '';
        return;
    }
    empty.classList.add('hidden');
    cardBox.innerHTML = '';

    ciCards.forEach(function(card, cardIdx) {
        var ci         = card.ci;
        var maxDosage  = card.maxDosage;
        var roundBars  = card.roundBars;

        /* Bar colours: green OK, amber ≥80% of max, red exceeded */
        var barColors = roundBars.map(function(rb) {
            if (maxDosage <= 0) return '#3B82F6';
            var ratio = rb.usagePerHa / maxDosage;
            if (ratio > 1)   return '#EF4444';
            if (ratio >= 0.8) return '#F59E0B';
            return '#22C55E';
        });

        /* Chart max Y: whichever is bigger — max usage or max dosage — with 20% headroom */
        var maxUsage = Math.max.apply(null, roundBars.map(function(rb){ return rb.usagePerHa; }));
        var yMax     = maxDosage > 0
            ? parseFloat((Math.max(maxUsage, maxDosage) * 1.25).toFixed(2))
            : parseFloat((maxUsage * 1.3).toFixed(2));

        /* Card element — fixed size, matching the Manuring/Maintenance
         * trackers, so every ingredient card lines up the same regardless
         * of how many rounds it has or how long its round names are. */
        var el = document.createElement('div');
        el.style.cssText = 'flex:1;min-width:300px;max-width:380px;background:#fff;border:1px solid #E2E8F0;border-radius:12px;overflow:hidden;display:flex;flex-direction:column;';

        /* Header */
        var statusAll = roundBars.every(function(rb){ return maxDosage<=0 || rb.usagePerHa<=maxDosage; });
        var anyOver   = roundBars.some(function(rb){  return maxDosage>0  && rb.usagePerHa>maxDosage; });
        var hdrBg     = anyOver ? 'linear-gradient(135deg,#7F1D1D,#DC2626)' : 'linear-gradient(135deg,#1E3A5F,#1D4ED8)';
        var linkedItemNames = ci.items ? ci.items.map(function(r){ return r.itemName; }).filter(Boolean) : (ci.itemName ? [ci.itemName] : []);
        var subLabel  = linkedItemNames.length ? '&#128167; '+linkedItemNames.join(', ') : '';
        var maxLabel  = maxDosage > 0 ? I18N[currentLang]['dash_lbl_max_dosage']+maxDosage.toFixed(2)+' '+ci.unit+'/Ha' : I18N[currentLang]['dash_no_dosage_limit'];
        var statusPill= anyOver
            ? '<span style="font-size:9px;font-weight:700;background:rgba(255,255,255,.2);color:#FEE2E2;padding:2px 8px;border-radius:99px;">'+I18N[currentLang]['dash_lbl_exceeded']+'</span>'
            : maxDosage > 0
                ? '<span style="font-size:9px;font-weight:700;background:rgba(255,255,255,.2);color:#D1FAE5;padding:2px 8px;border-radius:99px;">'+I18N[currentLang]['dash_lbl_within_limit']+'</span>'
                : '';

        var hdr = '<div style="background:'+hdrBg+';padding:12px 14px 10px;flex-shrink:0;">'
            +'<div style="display:flex;justify-content:space-between;align-items:flex-start;">'
                +'<div style="min-width:0;">'
                    +'<div style="font-size:12.5px;font-weight:700;color:#fff;margin-bottom:1px;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">'+ci.name+'</div>'
                    +'<div style="font-size:10px;color:rgba(255,255,255,.7);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;" title="'+linkedItemNames.join(', ').replace(/"/g, '&quot;')+'">'+subLabel+'</div>'
                +'</div>'
                +statusPill
            +'</div>'
            +'<div style="font-size:9.5px;color:rgba(255,255,255,.65);margin-top:6px;">'+maxLabel+'</div>'
            +'</div>';

        /* Canvas — fixed-height scroll area so cards with many rounds
         * stay the same overall card size as cards with few rounds; the
         * chart itself grows tall enough inside that area for every bar
         * to render at a comfortable height, with a scrollbar if needed. */
        var FIXED_CHART_AREA_HEIGHT = 150;
        var idealChartHeight = Math.max(roundBars.length * 28, 70);
        var canvasId = 'chemTracker_'+cardIdx+'_'+ci.name.replace(/[^a-zA-Z0-9]/g, '_');
        var body = '<div style="padding:12px 14px 14px;flex:1;overflow-y:auto;max-height:'+FIXED_CHART_AREA_HEIGHT+'px;">'
            +'<canvas id="'+canvasId+'" height="'+idealChartHeight+'"></canvas>'
            +'</div>';

        el.innerHTML = hdr + body;
        cardBox.appendChild(el);

        /* Draw chart after DOM insertion */
        (function(cdata, cid, barCols, ymax, md){
            requestAnimationFrame(function(){
                var mc = document.getElementById(cid);
                if (!mc) return;

                /* Plugin: red dashed vertical max dosage line */
                var maxDosageLine = {
                    id: 'maxDosageLine',
                    afterDraw: function(chart) {
                        if (md <= 0) return;
                        var ctx   = chart.ctx;
                        var xAxis = chart.scales.x;
                        var yAxis = chart.scales.y;
                        var xPos  = xAxis.getPixelForValue(md);
                        if (xPos < xAxis.left || xPos > xAxis.right) return;
                        ctx.save();
                        ctx.beginPath();
                        ctx.setLineDash([5, 4]);
                        ctx.strokeStyle = '#EF4444';
                        ctx.lineWidth   = 1.8;
                        ctx.moveTo(xPos, yAxis.top);
                        ctx.lineTo(xPos, yAxis.bottom);
                        ctx.stroke();
                        ctx.setLineDash([]);
                        ctx.fillStyle    = '#EF4444';
                        ctx.font         = 'bold 9px Inter,sans-serif';
                        ctx.textAlign    = 'left';
                        ctx.textBaseline = 'top';
                        ctx.fillText(I18N[currentLang]['dash_lbl_max_chart'], xPos+3, yAxis.top+2);
                        ctx.restore();
                    }
                };

                /* Plugin: value labels on bars */
                var barLabels = {
                    id: 'barLabels',
                    afterDatasetsDraw: function(chart) {
                        var ctx  = chart.ctx;
                        var meta = chart.getDatasetMeta(0);
                        ctx.save();
                        meta.data.forEach(function(bar, i) {
                            var val = cdata[i].usagePerHa;
                            if (val <= 0) return;
                            ctx.font         = 'bold 9px Inter,sans-serif';
                            ctx.fillStyle    = barCols[i] === '#EF4444' ? '#DC2626' : barCols[i] === '#F59E0B' ? '#B45309' : '#166534';
                            ctx.textAlign    = 'left';
                            ctx.textBaseline = 'middle';
                            ctx.fillText(val.toFixed(2), bar.x + 4, bar.y);
                        });
                        ctx.restore();
                    }
                };

                if (window._chemTrackerInstances[cid]){ window._chemTrackerInstances[cid].destroy(); }
                window._chemTrackerInstances[cid] = new Chart(mc, {
                    type: 'bar',
                    plugins: [maxDosageLine, barLabels],
                    data: {
                        labels: cdata.map(function(rb){ return rb.roundName; }),
                        datasets: [{
                            data:            cdata.map(function(rb){ return rb.usagePerHa; }),
                            backgroundColor: barCols,
                            borderColor:     barCols,
                            borderWidth:     1,
                            borderRadius:    4,
                            barPercentage:   0.6
                        }]
                    },
                    options: {
                        indexAxis: 'y',          // horizontal bars
                        responsive:          true,
                        maintainAspectRatio: false,
                        layout: { padding: { right: 50 } },   // room for value labels
                        plugins: {
                            legend: { display: false },
                            tooltip: {
                                callbacks: {
                                    title: function(it){ return it[0].label; },
                                    label: function(ctx){
                                        var val = ctx.parsed.x;
                                        var lines = [I18N[currentLang]['dash_lbl_usage']+val.toFixed(2)+' '+ci.unit+'/Ha'];
                                        if (md>0) lines.push(I18N[currentLang]['dash_lbl_max_short']+md.toFixed(2)+' '+ci.unit+'/Ha');
                                        return lines;
                                    }
                                }
                            }
                        },
                        scales: {
                            x: {
                                beginAtZero: true,
                                max: ymax,
                                grid: { color:'#F1F5F9' },
                                ticks: { font:{size:9}, callback:function(v){ return v.toFixed(1); } }
                            },
                            y: {
                                grid: { display:false },
                                ticks: {
                                    font:{size:9},
                                    autoSkip: false,
                                    crossAlign: 'far'
                                }
                            }
                        }
                    }
                });
            });
        })(roundBars, canvasId, barColors, yMax, maxDosage);
    });
}

/* -----------------------------------------------------------------
   RAINFALL COMPARISON CHART — Dashboard card
   Grouped bar chart: current year vs last year by month
   ----------------------------------------------------------------- */
let rainfallChartInstance = null;

function renderRainfallChart() {
    var yearsLbl = document.getElementById('rainfallChartYears');
    var empty    = document.getElementById('rainfallChartEmpty');
    var wrap     = document.getElementById('rainfallChartWrap');
    var canvas   = document.getElementById('rainfallChartCanvas');
    if (!empty || !wrap || !canvas) return;

    if (rainfallChartInstance) { rainfallChartInstance.destroy(); rainfallChartInstance = null; }

    var d = I18N[currentLang] || I18N['en'];
    var monthsShort = d.months_short || ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

    var now        = new Date();
    var curYear    = now.getFullYear();
    var lastYear   = curYear - 1;

    var curData  = new Array(12).fill(0);
    var lastData = new Array(12).fill(0);
    var hasCurData = false, hasLastData = false;

    rainfallTxns.forEach(function(t) {
        if (!t.date || t.mm == null) return;
        var yr  = parseInt(t.date.slice(0, 4), 10);
        var mo  = parseInt(t.date.slice(5, 7), 10) - 1; // 0-based
        var mm  = parseFloat(t.mm) || 0;
        if (yr === curYear)  { curData[mo]  += mm; hasCurData  = true; }
        if (yr === lastYear) { lastData[mo] += mm; hasLastData = true; }
    });

    if (!hasCurData && !hasLastData) {
        empty.classList.remove('hidden');
        wrap.style.display = 'none';
        if (yearsLbl) yearsLbl.textContent = '';
        return;
    }
    empty.classList.add('hidden');
    wrap.style.display = '';

    if (yearsLbl) yearsLbl.textContent = lastYear + ' vs ' + curYear;

    var barValueLabels = {
        id: 'rainfallBarLabels',
        afterDatasetsDraw: function(chart) {
            var ctx = chart.ctx;
            chart.data.datasets.forEach(function(dataset, di) {
                var meta = chart.getDatasetMeta(di);
                ctx.save();
                ctx.font = 'bold 8.5px Inter,sans-serif';
                ctx.textAlign = 'center';
                ctx.textBaseline = 'bottom';
                ctx.fillStyle = di === 0 ? '#475569' : '#0369A1';
                meta.data.forEach(function(bar, i) {
                    var val = dataset.data[i];
                    if (!val || val <= 0) return;
                    ctx.fillText(val % 1 === 0 ? val : val.toFixed(1), bar.x, bar.y - 2);
                });
                ctx.restore();
            });
        }
    };

    rainfallChartInstance = new Chart(canvas, {
        type: 'bar',
        plugins: [barValueLabels],
        data: {
            labels: monthsShort,
            datasets: [
                {
                    label: String(lastYear),
                    data: lastData,
                    backgroundColor: 'rgba(148,163,184,0.75)',
                    borderColor:     'rgba(100,116,139,0.9)',
                    borderWidth: 1,
                    borderRadius: 3,
                },
                {
                    label: String(curYear),
                    data: curData,
                    backgroundColor: 'rgba(56,189,248,0.8)',
                    borderColor:     'rgba(2,132,199,0.9)',
                    borderWidth: 1,
                    borderRadius: 3,
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            layout: { padding: { top: 16 } },
            plugins: {
                legend: { position: 'top', labels: { font: { size: 11 }, boxWidth: 14, padding: 10 } },
                tooltip: {
                    callbacks: {
                        label: function(ctx) { return ctx.dataset.label + ': ' + ctx.parsed.y.toFixed(1) + ' mm'; }
                    }
                }
            },
            scales: {
                x: { grid: { display: false }, ticks: { font: { size: 10 } } },
                y: {
                    beginAtZero: true,
                    ticks: { font: { size: 10 }, callback: function(v){ return v + ' mm'; } },
                    grid: { color: 'rgba(0,0,0,0.06)' }
                }
            }
        }
    });
}

/* -----------------------------------------------------------------
   DASHBOARD — SEEDLING PLANTING MIXED CHART (bar + line)
   ----------------------------------------------------------------- */
var seedlingPlantChartInstance = null;

function renderSeedlingPlantingChart() {
    var empty  = document.getElementById('seedlingPlantEmpty');
    var wrap   = document.getElementById('seedlingPlantWrap');
    var canvas = document.getElementById('seedlingPlantCanvas');
    var yearSel = document.getElementById('seedlingPlantYear');
    if (!empty || !wrap || !canvas || !yearSel) return;

    if (seedlingPlantChartInstance) { seedlingPlantChartInstance.destroy(); seedlingPlantChartInstance = null; }

    var d = I18N[currentLang] || I18N['en'];
    var monthsShort = d.months_short || ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];

    // Collect all years from Oil Palm Seedling Out transactions
    var seedlingIds = new Set(items.filter(function(i){ return i.category === 'Oil Palm Seedling'; }).map(function(i){ return String(i.id); }));
    var plantTxns = transactions.filter(function(t){ return t.type === 'Out' && seedlingIds.has(String(t.itemId)) && t.date; });

    var allYears = Array.from(new Set(plantTxns.map(function(t){ return t.date.slice(0,4); }))).sort();
    var nowYear  = String(new Date().getFullYear());

    // Populate year selector
    var prevYear = yearSel.value;
    yearSel.innerHTML = '';
    if (allYears.length === 0) allYears = [nowYear];
    if (!allYears.includes(nowYear)) allYears.push(nowYear);
    allYears.sort().forEach(function(yr) {
        var opt = document.createElement('option');
        opt.value = yr; opt.textContent = yr;
        if (yr === (prevYear || nowYear)) opt.selected = true;
        yearSel.appendChild(opt);
    });
    var selYear = yearSel.value;

    // Monthly totals for selected year
    var monthly = new Array(12).fill(0);
    plantTxns.forEach(function(t){
        if (t.date.slice(0,4) !== selYear) return;
        var mo = parseInt(t.date.slice(5,7), 10) - 1;
        if (mo >= 0 && mo < 12) monthly[mo] += parseFloat(t.qty) || 0;
    });

    var hasData = monthly.some(function(v){ return v > 0; });
    if (!hasData) {
        empty.classList.remove('hidden');
        wrap.style.display = 'none';
        return;
    }
    empty.classList.add('hidden');
    wrap.style.display = '';

    // Cumulative
    var cumulative = [];
    var runSum = 0;
    monthly.forEach(function(v){ runSum += v; cumulative.push(runSum || null); });

    // Replace trailing nulls (months with no data yet) so line doesn't extend flat
    for (var i = 11; i >= 0; i--) {
        if (monthly[i] > 0) break;
        cumulative[i] = null;
    }

    // Data-label plugin for both bar and line
    var mixedLabelPlugin = {
        id: 'seedlingPlantLabels',
        afterDatasetsDraw: function(chart) {
            var ctx = chart.ctx;
            chart.data.datasets.forEach(function(dataset, di) {
                var meta = chart.getDatasetMeta(di);
                if (meta.hidden) return;
                ctx.save();
                ctx.font = 'bold 10px Inter,sans-serif';
                ctx.textAlign = 'center';
                if (di === 0) {
                    // Bar labels — above each bar, gold text
                    ctx.fillStyle = '#92400E';
                    ctx.textBaseline = 'bottom';
                    meta.data.forEach(function(bar, i) {
                        var val = dataset.data[i];
                        if (!val || val <= 0) return;
                        ctx.fillText(Math.round(val), bar.x, bar.y - 3);
                    });
                } else {
                    // Line labels — above each point, blue text
                    ctx.fillStyle = '#1D4ED8';
                    ctx.textBaseline = 'bottom';
                    meta.data.forEach(function(pt, i) {
                        var val = dataset.data[i];
                        if (val == null || val <= 0) return;
                        ctx.fillText(Math.round(val), pt.x, pt.y - 7);
                    });
                }
                ctx.restore();
            });
        }
    };

    var labelMonthly    = d.dash_seedling_monthly    || 'Monthly';
    var labelCumulative = d.dash_seedling_cumulative || 'Cumulative';

    seedlingPlantChartInstance = new Chart(canvas, {
        type: 'bar',
        plugins: [mixedLabelPlugin],
        data: {
            labels: monthsShort,
            datasets: [
                {
                    type: 'bar',
                    label: labelMonthly,
                    data: monthly,
                    backgroundColor: 'rgba(234,179,8,0.75)',
                    borderColor: 'rgba(161,120,0,0.9)',
                    borderWidth: 1,
                    borderRadius: 4,
                    order: 2,
                },
                {
                    type: 'line',
                    label: labelCumulative,
                    data: cumulative,
                    borderColor: '#2563EB',
                    backgroundColor: 'rgba(37,99,235,0.08)',
                    borderWidth: 2.5,
                    pointRadius: 5,
                    pointHoverRadius: 7,
                    pointBackgroundColor: '#2563EB',
                    pointBorderColor: '#fff',
                    pointBorderWidth: 2,
                    tension: 0.3,
                    fill: false,
                    spanGaps: false,
                    order: 1,
                }
            ]
        },
        options: {
            responsive: true,
            maintainAspectRatio: false,
            layout: { padding: { top: 24 } },
            interaction: { mode: 'index', intersect: false },
            plugins: {
                legend: {
                    position: 'bottom',
                    labels: { font: { size: 11 }, boxWidth: 14, padding: 14,
                        generateLabels: function(chart) {
                            return chart.data.datasets.map(function(ds, i) {
                                var isLine = ds.type === 'line';
                                return {
                                    text: ds.label,
                                    fillStyle:   isLine ? ds.borderColor : ds.backgroundColor,
                                    strokeStyle: isLine ? ds.borderColor : ds.borderColor,
                                    lineWidth:   isLine ? 2.5 : 0,
                                    hidden: chart.getDatasetMeta(i).hidden,
                                    datasetIndex: i,
                                    pointStyle: isLine ? 'circle' : 'rect',
                                };
                            });
                        }
                    }
                },
                tooltip: {
                    callbacks: {
                        label: function(ctx) {
                            if (ctx.parsed.y == null) return null;
                            return ctx.dataset.label + ': ' + Math.round(ctx.parsed.y);
                        }
                    }
                }
            },
            scales: {
                x: { grid: { display: false }, ticks: { font: { size: 10 } } },
                y: {
                    beginAtZero: true,
                    ticks: { font: { size: 10 }, stepSize: 1,
                        callback: function(v){ return Number.isInteger(v) ? v : ''; }
                    },
                    grid: { color: 'rgba(0,0,0,0.06)' },
                    title: { display: true, text: d.dash_seedling_yaxis || 'Seedlings', font: { size: 10 }, color: '#6B7280' }
                }
            }
        }
    });
}

/* -----------------------------------------------------------------
   DASHBOARD PRINT
   ----------------------------------------------------------------- */
function printDashboard() {
    // Give charts a moment to finish rendering before printing
    setTimeout(function() { window.print(); }, 150);
}

/* -----------------------------------------------------------------
   DASHBOARD — EMAIL FUNCTION
   ----------------------------------------------------------------- */
function openEmailDashModal() {
    var modal = document.getElementById('dashEmailModal');
    modal.style.display = 'flex';
    document.getElementById('dashEmailMsg').value = '';
    // Load managers from port_users (hq_user + superadmin roles)
    var list = document.getElementById('dashEmailRecipientList');
    list.innerHTML = '<p style="color:#9CA3AF;font-size:13px;">Loading managers…</p>';
    supabaseClient.from('port_users').select('name,email,role').in('role', ['superadmin','hq_user'])
        .then(function(res) {
            var users = (res.data || []);
            if (users.length === 0) {
                list.innerHTML = '<p style="color:#9CA3AF;font-size:13px;">No managers found in the system.</p>';
                return;
            }
            list.innerHTML = users.map(function(u) {
                var roleLabel = u.role === 'superadmin' ? 'Super Admin' : 'HQ User';
                return '<label style="display:flex;align-items:center;gap:9px;cursor:pointer;padding:4px 2px;">'
                    + '<input type="checkbox" class="dash-email-chk" value="' + u.email + '" checked '
                    + 'style="width:15px;height:15px;accent-color:#2563EB;cursor:pointer;">'
                    + '<span style="font-size:13px;font-weight:600;color:#1F2937;">' + (u.name || u.email) + '</span>'
                    + '<span style="font-size:11px;color:#6B7280;margin-left:auto;">' + roleLabel + '</span>'
                    + '</label>';
            }).join('');
        }).catch(function() {
            list.innerHTML = '<p style="color:#EF4444;font-size:13px;">Failed to load managers.</p>';
        });
}

function closeEmailDashModal() {
    document.getElementById('dashEmailModal').style.display = 'none';
}

function sendDashboardEmail() {
    var checked = Array.from(document.querySelectorAll('.dash-email-chk:checked')).map(function(c) { return c.value; });
    if (checked.length === 0) { alert('Please select at least one recipient.'); return; }
    var msg   = document.getElementById('dashEmailMsg').value.trim();
    var sess  = loadSession();
    var estate = (sess && sess.estate) ? sess.estate : 'Plantation';
    var today = new Date().toLocaleDateString('en-MY', { day:'2-digit', month:'short', year:'numeric' });
    var appUrl = window.location.href.split('?')[0];
    var subject = encodeURIComponent('Dashboard Report — ' + estate + ' (' + today + ')');
    var body = 'Dear Manager,\n\n' + (msg ? msg + '\n\n' : '')
        + 'Please find the latest Dashboard for ' + estate + ' as at ' + today + '.\n\n'
        + 'View dashboard: ' + appUrl + '\n\n'
        + 'This email was sent via the Plantation Stock Management System.';
    window.location.href = 'mailto:' + checked.join(',') + '?subject=' + subject + '&body=' + encodeURIComponent(body);
    closeEmailDashModal();
}

/* -----------------------------------------------------------------
   DASHBOARD — COMMENTS PANEL
   ----------------------------------------------------------------- */
var _dashCommentsOpen = false;

function toggleDashComments() {
    _dashCommentsOpen = !_dashCommentsOpen;
    var panel = document.getElementById('dashCommentPanel');
    var btn   = document.getElementById('dashCommentBtn');
    panel.style.display = _dashCommentsOpen ? 'block' : 'none';
    if (btn) {
        btn.style.background = _dashCommentsOpen
            ? 'linear-gradient(135deg,#5B21B6,#7C3AED)'
            : 'linear-gradient(135deg,#7C3AED,#9333EA)';
    }
    if (_dashCommentsOpen) loadDashComments();
}

async function loadDashComments() {
    var sess   = loadSession();
    var estate = (sess && sess.estate) ? sess.estate : '';
    var list   = document.getElementById('dashCommentList');
    list.innerHTML = '<p style="text-align:center;color:#9CA3AF;font-size:13px;padding:20px 0;">Loading…</p>';
    try {
        var res = await supabaseClient.from('port_dashboard_comments')
            .select('*').eq('estate', estate).order('created_at', { ascending: false });
        if (res.error) throw res.error;
        renderDashComments(res.data || []);
    } catch(e) {
        list.innerHTML = '<p style="text-align:center;color:#EF4444;font-size:13px;padding:16px 0;">Failed to load comments.</p>';
    }
}

function renderDashComments(comments) {
    var empty = document.getElementById('dashCommentEmpty');
    var count = document.getElementById('dashCommentCount');
    var list  = document.getElementById('dashCommentList');
    if (count) count.textContent = comments.length > 0 ? comments.length : '';
    if (comments.length === 0) {
        list.innerHTML = '';
        if (empty) { empty.style.display = 'block'; list.appendChild(empty); }
        return;
    }
    if (empty) empty.style.display = 'none';
    var roleBadge = { superadmin: '#7C3AED', hq_user: '#2563EB', estate_user: '#059669' };
    list.innerHTML = comments.map(function(c) {
        var dt   = new Date(c.created_at);
        var dtStr = dt.toLocaleDateString('en-MY', { day:'2-digit', month:'short', year:'numeric' })
                  + ' ' + dt.toLocaleTimeString('en-MY', { hour:'2-digit', minute:'2-digit' });
        var color = roleBadge[c.author_role] || '#6B7280';
        var roleLabel = c.author_role === 'superadmin' ? 'Super Admin'
                      : c.author_role === 'hq_user'    ? 'HQ User'
                      : 'Estate User';
        var sess = loadSession();
        var canDelete = sess && (sess.role === 'superadmin' || sess.email === c.author_name);
        return '<div style="background:#F9F5FF;border:1px solid #EDE9FE;border-radius:10px;padding:10px 12px;">'
            + '<div style="display:flex;align-items:center;justify-content:space-between;gap:6px;margin-bottom:5px;">'
            + '<div style="display:flex;align-items:center;gap:6px;min-width:0;">'
            + '<svg xmlns="http://www.w3.org/2000/svg" width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="' + color + '" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round" style="flex-shrink:0;"><path d="M20 21v-2a4 4 0 0 0-4-4H8a4 4 0 0 0-4 4v2"/><circle cx="12" cy="7" r="4"/></svg>'
            + '<span style="font-size:12.5px;font-weight:700;color:#1F2937;white-space:nowrap;overflow:hidden;text-overflow:ellipsis;">' + String(c.author_name || 'Unknown').replace(/&/g,'&amp;').replace(/</g,'&lt;').replace(/>/g,'&gt;') + '</span>'
            + '<span style="font-size:10.5px;padding:1px 7px;border-radius:99px;background:' + color + '22;color:' + color + ';font-weight:700;white-space:nowrap;">' + roleLabel + '</span>'
            + '</div>'
            + (canDelete ? '<button onclick="deleteDashComment(\'' + Number(c.id) + '\')" style="background:none;border:none;cursor:pointer;color:#9CA3AF;font-size:13px;flex-shrink:0;padding:0 2px;" title="Delete">✕</button>' : '')
            + '</div>'
            + '<p style="margin:0 0 5px;font-size:13px;color:#374151;line-height:1.5;white-space:pre-wrap;">' + c.comment.replace(/</g,'&lt;').replace(/>/g,'&gt;') + '</p>'
            + '<p style="margin:0;font-size:10.5px;color:#9CA3AF;">' + dtStr + '</p>'
            + '</div>';
    }).join('');
}

async function submitDashComment() {
    var input = document.getElementById('dashCommentInput');
    var text  = input.value.trim();
    if (!text) { input.focus(); return; }
    var sess  = loadSession();
    var row   = {
        estate:      (sess && sess.estate)     ? sess.estate     : '',
        company_id:  (sess && sess.company_id) ? sess.company_id : null,
        author_name: (sess && sess.name)       ? sess.name       : 'Manager',
        author_role: (sess && sess.role)       ? sess.role       : 'hq_user',
        comment:     text,
    };
    var btn = input.nextElementSibling;
    if (btn) { btn.disabled = true; btn.textContent = 'Posting…'; }
    try {
        var res = await supabaseClient.from('port_dashboard_comments').insert(row);
        if (res.error) throw res.error;
        input.value = '';
        await loadDashComments();
    } catch(e) {
        alert('Failed to post comment. Please try again.');
    } finally {
        if (btn) { btn.disabled = false; btn.innerHTML = '<span data-i18n="dash_comment_submit">Post Comment</span>'; setLang(currentLang); }
    }
}

async function deleteDashComment(id) {
    if (!confirm('Delete this comment?')) return;
    try {
        var res = await supabaseClient.from('port_dashboard_comments').delete().eq('id', id);
        if (res.error) throw res.error;
        await loadDashComments();
    } catch(e) {
        alert('Failed to delete comment.');
    }
}

/* -----------------------------------------------------------------
   LIVE STOCK CHART - horizontal bar chart on the Dashboard
   Uses Chart.js. Re-rendered on every refreshAll().
   ----------------------------------------------------------------- */
/* -----------------------------------------------------------------
   LIVE STOCK CHARTS - one horizontal bar chart per category
   Uses Chart.js. All three are re-rendered on every refreshAll().
   ----------------------------------------------------------------- */

// One Chart.js instance per category — destroyed & rebuilt on each refresh
const stockChartInstances = { Fertilizer: null, Chemical: null, 'Oil Palm Seedling': null };

/**
 * Build or rebuild one horizontal bar chart for the given category.
 * @param {string} category  - 'Fertilizer' | 'Chemical' | 'Oil Palm Seedling'
 * @param {string} canvasId  - id of the <canvas> element
 * @param {string} wrapId    - id of the wrapping <div>
 * @param {string} emptyId   - id of the empty-state <p>
 * @param {string} barColour - default bar hex colour
 */
function buildCategoryChart(category, canvasId, wrapId, emptyId, barColour, fromDate, toDate, axisLabel) {
    const canvas   = document.getElementById(canvasId);
    const wrap     = document.getElementById(wrapId);
    const emptyMsg = document.getElementById(emptyId);
    if (!canvas || !wrap || !emptyMsg) return; // chart elements not on this page

    const filtered = items
        .filter(it => it.category === category)
        .sort((a, b) => a.name.localeCompare(b.name));

    if (stockChartInstances[category]) {
        stockChartInstances[category].destroy();
        stockChartInstances[category] = null;
    }

    if (filtered.length === 0) {
        emptyMsg.classList.remove('hidden');
        wrap.style.display = 'none';
        return;
    }
    emptyMsg.classList.add('hidden');
    wrap.style.display = 'block';

    const LOW_STOCK_COLOUR = '#dc2626';
    const THRESH_COLOUR    = '#f59e0b';

    const labels     = [];
    const values     = [];
    const colours    = [];
    const thresholds = [];

    // Break a name into lines that fit `maxW` pixels (measured in the tick font),
    // splitting on spaces; a word too long for the bar is split with a hyphen.
    // At most `maxLines` lines; anything left over ends in "…". The full name
    // is in the tooltip.
    const measureCtx = document.createElement('canvas').getContext('2d');
    function fitName(name, maxW, maxLines) {
        measureCtx.font = `10px ${Chart.defaults.font.family}`;
        const fits = t => measureCtx.measureText(t).width <= maxW;
        // A word wider than the bar → pieces that fit, each but the last ending in "-"
        const splitWord = w => {
            const parts = [];
            while (w && !fits(w)) {
                let n = w.length - 1;
                while (n > 1 && !fits(w.slice(0, n) + '-')) n--;
                // Don't leave a single letter on its own ("Glyphosat- e")
                if (w.length - n < 2 && n > 2) n = w.length - 2;
                parts.push(w.slice(0, n) + '-');
                w = w.slice(n);
            }
            if (w) parts.push(w);
            return parts;
        };
        const lines = [];
        let cur = '';
        String(name || '').split(/\s+/).filter(Boolean).forEach(w => {
            const next = cur ? cur + ' ' + w : w;
            if (fits(next)) { cur = next; return; }
            if (cur) lines.push(cur);
            const parts = splitWord(w);
            cur = parts.pop();
            lines.push(...parts);
        });
        if (cur) lines.push(cur);
        if (lines.length > maxLines) {
            let last = lines[maxLines - 1].replace(/-$/, '');
            while (last.length > 1 && !fits(last + '…')) last = last.slice(0, -1);
            lines.length = maxLines;
            lines[maxLines - 1] = last + '…';
        }
        return lines.length > 1 ? lines : (lines[0] || '');
    }

    filtered.forEach(it => {
        const raw         = (fromDate || toDate) ? calcOnHandFiltered(it.id, fromDate, toDate) : calcOnHand(it.id);
        const onHandBase  = Math.max(0, raw);
        const factor      = parseFloat(it.qtyPerUnit) || 0;
        const pkgUnit     = it.packageUnit || '';
        const displayUnit = (pkgUnit && factor > 0) ? pkgUnit : (it.baseUnit || it.unit);
        const onHand      = (pkgUnit && factor > 0)
            ? Math.round(onHandBase * 100 / factor) / 100
            : (onHandBase === 0 ? 0 : Math.round(onHandBase * 100) / 100);
        // Threshold is stored in base unit — convert for display
        const threshBase  = category === 'Chemical' ? (it.threshold || 0) : 0;
        const threshDisp  = (pkgUnit && factor > 0 && threshBase > 0)
            ? parseFloat((threshBase / factor).toFixed(2))
            : threshBase;
        const isLow       = category === 'Chemical' && onHandBase <= threshBase;

        labels.push(it.name);
        values.push(onHand);
        colours.push(isLow ? LOW_STOCK_COLOUR : barColour);
        thresholds.push(threshDisp);
    });

    // Always render the chart when items exist (shows 0 bars when no stock on hand).

    // Fixed height; width fills the card naturally
    canvas.style.height = '300px';

    // ── Inline plugin: value labels above each bar ───────────────────
    const valueLabelPlugin = {
        id: 'valueLabels_' + canvasId,
        afterDatasetsDraw(chart) {
            const ctx = chart.ctx;
            const meta = chart.getDatasetMeta(0);
            meta.data.forEach((bar, idx) => {
                const value = values[idx];
                if (!value && value !== 0) return;
                ctx.save();
                ctx.fillStyle    = '#374151';
                ctx.font         = 'bold 10px "Segoe UI", sans-serif';
                ctx.textAlign    = 'center';
                ctx.textBaseline = 'bottom';
                ctx.fillText(parseFloat(value) % 1 === 0 ? value : parseFloat(value).toFixed(2), bar.x, bar.y - 2);
                ctx.restore();
            });
        }
    };

    // ── Inline plugin: horizontal threshold line per bar (Chemical) ──
    const thresholdLinePlugin = {
        id: 'threshLines_' + canvasId,
        afterDatasetsDraw(chart) {
            if (category !== 'Chemical') return;
            const ctx    = chart.ctx;
            const yScale = chart.scales.y;
            const meta   = chart.getDatasetMeta(0);
            thresholds.forEach((thresh, idx) => {
                if (!thresh || thresh <= 0) return;
                const bar    = meta.data[idx];
                if (!bar) return;
                const yPos   = yScale.getPixelForValue(thresh);
                const half   = (bar.width || 20) / 2;
                ctx.save();
                ctx.beginPath();
                ctx.moveTo(bar.x - half, yPos);
                ctx.lineTo(bar.x + half, yPos);
                ctx.strokeStyle = THRESH_COLOUR;
                ctx.lineWidth   = 2;
                ctx.setLineDash([4, 2]);
                ctx.stroke();
                ctx.setLineDash([]);
                ctx.fillStyle    = THRESH_COLOUR;
                ctx.font         = 'bold 8.5px "Segoe UI", sans-serif';
                ctx.textAlign    = 'center';
                ctx.textBaseline = 'bottom';
                ctx.fillText(thresh, bar.x, yPos - 1);
                ctx.restore();
            });
        }
    };

    const datasets = [
        {
            label: currentLang === 'ms' ? 'Stok Semasa' : 'On Hand',
            data: values,
            backgroundColor: colours,
            borderColor: colours,
            borderWidth: 1,
            borderRadius: 4,
            maxBarThickness: 52,
        }
    ];

    // ── Inline plugin: fit each name under its bar ───────────────────
    // The bar width is known only after layout, so names are fitted there and
    // the chart redrawn once if they changed (also on resize).
    let fittedLabels = labels.slice();
    const fitLabelsPlugin = {
        id: 'fitLabels_' + canvasId,
        afterLayout(chart) {
            const area = chart.chartArea;
            if (!area || !labels.length) return;
            const slot = (area.right - area.left) / labels.length - 4;
            const next = labels.map(n => fitName(n, Math.max(24, slot), 3));
            if (JSON.stringify(next) === JSON.stringify(fittedLabels)) return;
            fittedLabels = next;
            // stop() first, or bars still animating keep their old positions
            requestAnimationFrame(() => { if (chart.ctx) { chart.stop(); chart.update('none'); } });
        }
    };

    try {
        stockChartInstances[category] = new Chart(canvas, {
            type: 'bar',
            data: { labels, datasets },
            plugins: [valueLabelPlugin, thresholdLinePlugin, fitLabelsPlugin],
            options: {
                responsive: true,
                maintainAspectRatio: false,
                layout: { padding: { top: 18 } },
                plugins: {
                    legend: { display: false },
                    tooltip: {
                        callbacks: {
                            title(items) {
                                return items.length ? filtered[items[0].dataIndex].name : '';
                            },
                            label(ctx) {
                                const it       = filtered[ctx.dataIndex];
                                const factor   = parseFloat(it.qtyPerUnit) || 0;
                                const pkgUnit  = it.packageUnit || '';
                                const dispUnit = (pkgUnit && factor > 0) ? pkgUnit : (it.baseUnit || it.unit);
                                const lines = [
                                    (currentLang === 'ms' ? 'Stok Semasa: ' : 'On Hand: ') + parseFloat(ctx.raw).toFixed(2) + ' ' + dispUnit,
                                ];
                                if (category === 'Chemical') {
                                    const onHandBase = calcOnHand(it.id);
                                    const threshBase = it.threshold || 0;
                                    const threshDisp = (pkgUnit && factor > 0 && threshBase > 0)
                                        ? (threshBase / factor).toFixed(2) + ' ' + pkgUnit
                                        : threshBase + ' ' + (it.baseUnit || it.unit);
                                    const isLow = onHandBase <= threshBase;
                                    lines.push((currentLang === 'ms' ? 'Had Minimum: ' : 'Min Threshold: ') + threshDisp);
                                    lines.push(isLow
                                        ? (currentLang === 'ms' ? '⚠️ Stok Rendah' : '⚠️ Low Stock')
                                        : '✅ OK');
                                }
                                return lines;
                            }
                        }
                    }
                },
                scales: {
                    x: {
                        grid: { display: false },
                        ticks: {
                            color: '#374151',
                            font: { size: 10 },
                            maxRotation: 0,
                            minRotation: 0,
                            autoSkip: false,
                            callback: (value, index) => fittedLabels[index],
                        }
                    },
                    y: {
                        beginAtZero: true,
                        grid: { color: 'rgba(0,0,0,0.06)' },
                        ticks: { color: '#374151', font: { size: 10 } },
                        title: {
                            display: true,
                            text: axisLabel || (currentLang === 'ms' ? 'Kuantiti' : 'Quantity'),
                            color: '#64748B',
                            font: { size: 10, weight: 'bold' }
                        }
                    }
                }
            }
        });
    } catch (err) {
        console.error('[buildCategoryChart:' + category + ']', err);
        const d = I18N[currentLang] || I18N['en'];
        emptyMsg.textContent = d.chart_empty || 'No stock data to display yet.';
        emptyMsg.classList.remove('hidden');
        wrap.style.display = 'none';
    }
}

/** Called when dashboard date filter changes — refreshes charts and all three trackers. */
function renderDashboardFilters() {
    renderLiveStockChart();
    renderManuringPctChart();
    renderMaintPctTracker();
    renderChemUsageTracker();
    renderRainfallChart();
    renderSeedlingPlantingChart();
}

/** Open the native date picker for an input by id — works on desktop and iOS. */
function openDatePicker(id) {
    var inp = document.getElementById(id);
    if (!inp) return;
    try { inp.showPicker(); } catch(e) { inp.focus(); inp.click(); }
}

function _datePlaceholder() {
    return currentLang === 'ms' ? 'Pilih tarikh' : 'Select date';
}

/** Updates the visible date label in the As at Date picker card. */
function updateDashDateDisplay() {
    var val = (document.getElementById('dashAsAt') || {}).value || '';
    var el  = document.getElementById('dashAsAtDisplay');
    if (!el) return;
    if (val) {
        el.textContent = new Date(val + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    } else {
        var today = new Date();
        var todayLabel = currentLang === 'ms' ? 'Hari Ini' : 'Today';
        el.textContent = todayLabel + ' (' + today.toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' }) + ')';
    }
}

function clearDashFilter() {
    var inp = document.getElementById('dashAsAt');
    if (inp) inp.value = '';
    updateDashDateDisplay();
    renderDashboardFilters();
}

/** Generic: update the visible date label for any card-style date picker by input id. */
function updateDateDisplay(id) {
    var val = (document.getElementById(id) || {}).value || '';
    var el  = document.getElementById(id + 'Display');
    if (!el) return;
    el.textContent = val
        ? new Date(val + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' })
        : _datePlaceholder();
}

/** Refresh all card-style date picker display spans after a language switch. */
function refreshAllDateDisplays() {
    updateDashDateDisplay();
    ['filterFrom','filterTo','ledgerFrom','ledgerTo'].forEach(updateDateDisplay);
}

/** Returns the effective "as at" date for the dashboard — selected date or today. */
function getDashAsAt() {
    const sel = (document.getElementById('dashAsAt') || {}).value || '';
    return sel || new Date().toISOString().slice(0, 10);
}

/** Re-renders all three category charts. Called from refreshAll(). */
function renderLiveStockChart() {
    const asAt   = getDashAsAt();
    const noteEl = document.getElementById('dashFilterNote');
    if (noteEl) noteEl.classList.add('hidden');
    buildCategoryChart('Fertilizer',        'chartFertilizer', 'chartFertilizerWrap', 'chartFertilizerEmpty', '#16a34a', null, asAt, 'Bags');
    buildCategoryChart('Chemical',          'chartChemical',   'chartChemicalWrap',   'chartChemicalEmpty',   '#2563eb', null, asAt, 'Jar/Can');
    buildCategoryChart('Oil Palm Seedling', 'chartSeedling',   'chartSeedlingWrap',   'chartSeedlingEmpty',   '#db2777', null, asAt);

    // Populate "As at" date footer on each card
    const asAtLabel = (currentLang === 'ms' ? 'Stok setakat: ' : 'Balance as at: ')
        + new Date(asAt + 'T00:00:00').toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
    ['chartFertilizerAsAt', 'chartChemicalAsAt', 'chartSeedlingAsAt'].forEach(function(id) {
        const el = document.getElementById(id);
        if (el) el.textContent = asAtLabel;
    });
}

/* -----------------------------------------------------------------
   MASTER REFRESH - re-renders everything dynamically
   Called after any create/update/delete or page change.
   ----------------------------------------------------------------- */
function refreshAll() {
    // Wrap every call so a crash in one render function never blocks the rest.
    const _s = (fn, label) => { try { fn(); } catch(e) { console.error('[refreshAll:' + label + ']', e); } };
    _s(populateItemDropdowns,       'populateItemDropdowns');
    _s(populateLocationDropdowns,   'populateLocationDropdowns');
    if (typeof refreshTxnRowLocations === 'function') _s(refreshTxnRowLocations, 'refreshTxnRowLocations');
    _s(renderItemsTable,            'renderItemsTable');
    _s(renderLocationGrid,          'renderLocationGrid');
    _s(renderMrBlocksGrid,          'renderMrBlocksGrid');
    _s(renderFmBlocksGrid,          'renderFmBlocksGrid');
    _s(renderLiveStock,             'renderLiveStock');
    _s(updateDashDateDisplay,       'updateDashDateDisplay');
    _s(renderLiveStockChart,        'renderLiveStockChart');
    _s(renderSummary,               'renderSummary');
    _s(renderLedger,                'renderLedger');
    _s(renderDashboard,             'renderDashboard');
    _s(renderManuringRounds,        'renderManuringRounds');
    _s(renderManuringHistory,       'renderManuringHistory');
    _s(renderRoundProgress,         'renderRoundProgress');
    _s(renderFieldMaintRounds,      'renderFieldMaintRounds');
    _s(renderMaintProgressDropdowns,'renderMaintProgressDropdowns');
    _s(renderCiTable,               'renderCiTable');
    _s(renderMaintProgressTables,   'renderMaintProgressTables');
    _s(updateManuringVisibility,    'updateManuringVisibility');
    if (typeof renderFertRecord === 'function')      _s(renderFertRecord,      'renderFertRecord');
    if (typeof renderChemRecord === 'function')      _s(renderChemRecord,      'renderChemRecord');
    if (typeof renderPlantRecord === 'function')     _s(renderPlantRecord,     'renderPlantRecord');
    if (typeof renderRainfallTxns === 'function')    _s(renderRainfallTxns,    'renderRainfallTxns');
    if (typeof renderRainfallReport === 'function')  _s(renderRainfallReport,  'renderRainfallReport');
    if (typeof renderRainfallSummary === 'function') _s(renderRainfallSummary, 'renderRainfallSummary');
    if (typeof renderToolsTxns === 'function')             _s(renderToolsTxns,             'renderToolsTxns');
    if (typeof renderToolsStockSummary === 'function')     _s(renderToolsStockSummary,     'renderToolsStockSummary');
    if (typeof renderToolsRecord === 'function')           _s(renderToolsRecord,           'renderToolsRecord');
    if (typeof renderSeedlingPlantingChart === 'function') _s(renderSeedlingPlantingChart, 'renderSeedlingPlantingChart');
}

/* -----------------------------------------------------------------
   UNIT CONVERSION HELPERS
   All stored qty values are in base unit.
   convertToBase converts package qty → base qty using item.qtyPerUnit.
   ----------------------------------------------------------------- */

/**
 * Convert a quantity from a given unit type to the item's base unit.
 * @param {number} qty       - quantity entered by user
 * @param {string} unitType  - 'base' or 'package'
 * @param {object} item      - item object with qtyPerUnit, baseUnit, packageUnit
 * @returns {number}         - quantity in base unit
 */
function convertToBase(qty, unitType, item) {
    if (unitType === 'package') {
        const factor = parseFloat(item.qtyPerUnit) || 1;
        return qty * factor;
    }
    return qty; // already base unit
}

/**
 * Convert base unit qty back to package qty for display purposes.
 */
function convertFromBase(baseQty, item) {
    const factor = parseFloat(item.qtyPerUnit) || 1;
    return factor > 0 ? baseQty / factor : baseQty;
}

/**
 * Convert a chemical-usage quantity (recorded in the linked Item's stock
 * base unit, e.g. "ml" or "g") into the unit the Chemical Ingredient setup
 * wants to report dosage in (ci.unit, e.g. "litre" or "kg").
 *
 * Handles same-family conversions automatically (volume↔volume: ml↔litre,
 * mass↔mass: g↔kg) using straightforward unit math — these are always
 * safe and exact. Converting BETWEEN families (mass → volume, e.g. a
 * chemical stocked in grams but reported in Litre/Ha) is not a pure unit
 * conversion — it requires the chemical's density (how much a litre of it
 * weighs), since "grams" and "litres" measure different physical things.
 * If the ingredient has a density set (ci.density, in kg per Litre), that
 * figure is used; otherwise the quantity is returned unconverted (no
 * guessed number) so the result doesn't silently look right when the
 * units don't actually match.
 *
 * @param {number} qty      - quantity recorded on transactions (item's base unit)
 * @param {string} fromUnit - the linked item's base unit (free text, e.g. "ml", "Litre", "g", "Kg")
 * @param {object} ci       - the chemical ingredient record (uses ci.unit, ci.density)
 * @returns {number}        - quantity expressed in ci.unit, when convertible
 */
function convertChemQtyToCiUnit(qty, fromUnit, ci) {
    const toUnit = (ci && ci.unit) || '';
    const norm = (u) => String(u || '').trim().toLowerCase();
    const from = norm(fromUnit);
    const to   = norm(toUnit);

    // Classify a free-text unit string into a known unit, or null if unrecognised
    function classify(u) {
        if (['ml', 'milliliter', 'millilitre', 'mls'].includes(u)) return 'ml';
        if (['l', 'litre', 'liter', 'litres', 'liters'].includes(u)) return 'litre';
        if (['g', 'gram', 'grams', 'gm'].includes(u)) return 'gram';
        if (['kg', 'kilogram', 'kilograms'].includes(u)) return 'kg';
        return null;
    }

    const fromKind = classify(from);
    const toKind   = classify(to);

    if (from === to || !fromKind || !toKind) return qty; // same unit, or nothing to convert

    // Same-family conversions — exact, no extra info needed
    if (fromKind === 'ml'  && toKind === 'litre') return qty / 1000;
    if (fromKind === 'litre' && toKind === 'ml')  return qty * 1000;
    if (fromKind === 'gram'  && toKind === 'kg')  return qty / 1000;
    if (fromKind === 'kg'    && toKind === 'gram') return qty * 1000;

    // Cross-family (mass ↔ volume) — only possible with a known density.
    // Density is stored on the ingredient as kg per Litre (kg/L), the
    // same way it would appear on a product safety sheet.
    const density = parseFloat(ci && ci.density) || 0;
    if (density > 0) {
        // Normalise qty to kg (mass) or litre (volume) first
        let qtyInKg = null, qtyInLitre = null;
        if (fromKind === 'gram') qtyInKg = qty / 1000;
        if (fromKind === 'kg')   qtyInKg = qty;
        if (fromKind === 'ml')   qtyInLitre = qty / 1000;
        if (fromKind === 'litre') qtyInLitre = qty;

        if (qtyInKg !== null && (toKind === 'litre' || toKind === 'ml')) {
            const litres = qtyInKg / density;           // L = kg ÷ (kg/L)
            return toKind === 'litre' ? litres : litres * 1000;
        }
        if (qtyInLitre !== null && (toKind === 'kg' || toKind === 'gram')) {
            const kg = qtyInLitre * density;             // kg = L × (kg/L)
            return toKind === 'kg' ? kg : kg * 1000;
        }
    }

    // No safe conversion available (different families, no density set) —
    // return the raw quantity rather than guess, so the figure is at least
    // visibly traceable back to the recorded stock unit.
    return qty;
}

/**
 * Group chemIngredients records by Ingredient Name. The same active
 * ingredient (e.g. "Glyphosate") can be sold under more than one
 * commercial chemical item, so each may be registered as a separate
 * row in Chemical Ingredient Setup, all sharing the same Ingredient
 * Name. Usage tables and the dashboard tracker should report ONE
 * combined figure per ingredient name — summing the quantity used
 * across every linked chemical item — rather than one row per item.
 *
 * The earliest-created row for a given name (lowest id) is treated as
 * authoritative for the reporting Unit, Max Dosage and Density, since
 * the dosage limit belongs to the active ingredient, not to any one
 * product. Every linked chemical item's quantities are converted from
 * its OWN item's stock unit before being summed, so it's safe even if
 * different products use different stock units (e.g. one in ml, one
 * already in litre).
 *
 * @returns {Array<{name, unit, maxDosage, density, items: Array<ci>}>}
 */
function groupChemIngredientsByName() {
    const groups = {};
    chemIngredients.forEach(ci => {
        const key = String(ci.name || '').trim().toLowerCase();
        if (!key) return;
        if (!groups[key]) groups[key] = [];
        groups[key].push(ci);
    });
    return Object.values(groups).map(rows => {
        // Earliest-created row (lowest id) defines the group's reporting unit/dosage/density
        const primary = rows.slice().sort((a, b) => (a.id || 0) - (b.id || 0))[0];
        return {
            name:      primary.name,
            unit:      primary.unit,
            maxDosage: primary.maxDosage,
            density:   primary.density,
            items:     rows, // every linked chemical item record sharing this name
        };
    });
}

/** Update the unit selector options and conversion hint for the single-row Qty field */
function updateTxnQtyLabel() {
    const itemId    = document.getElementById('txnItem').value;
    const item      = items.find(i => String(i.id) === String(itemId));
    const unitInput = document.getElementById('txnQtyUnit');   // hidden input
    const unitLabel = document.getElementById('txnQtyUnitLabel'); // static span
    const hintEl    = document.getElementById('txnQtyUnitHint');

    if (!item) {
        if (unitInput) unitInput.value = 'base';
        if (unitLabel) unitLabel.textContent = '—';
        if (hintEl)    hintEl.textContent = '';
        return;
    }

    const baseUnit  = item.baseUnit || item.unit || '';
    const pkgUnit   = item.packageUnit || '';

    // Determine unit type from item's defaultQtyUnit setting (same for all txn types)
    const defUnit  = (pkgUnit && item.defaultQtyUnit === 'package') ? 'package' : 'base';
    const labelTxt = defUnit === 'package' ? pkgUnit : baseUnit;

    if (unitInput) unitInput.value = defUnit;
    if (unitLabel) unitLabel.textContent = labelTxt;
    if (hintEl)    hintEl.textContent = pkgUnit ? `(${baseUnit} or ${pkgUnit})` : `(${baseUnit})`;

    updateTxnQtyConversion();
}

/** Show live conversion hint beneath the Qty input */
function updateTxnQtyConversion() {
    const itemId   = document.getElementById('txnItem').value;
    const item     = items.find(i => String(i.id) === String(itemId));
    const convEl   = document.getElementById('txnQtyConversion');
    if (!convEl) return;

    if (!item || !item.packageUnit || !item.qtyPerUnit) {
        convEl.classList.add('hidden');
        return;
    }

    const rawQty   = parseFloat(document.getElementById('txnQty').value) || 0;
    const unitInput = document.getElementById('txnQtyUnit'); // now a hidden input
    const unitType  = unitInput ? unitInput.value : 'base';

    if (rawQty <= 0) { convEl.classList.add('hidden'); return; }

    const baseUnit    = item.baseUnit || item.unit;
    const packageUnit = item.packageUnit;
    const factor      = parseFloat(item.qtyPerUnit) || 1;

    if (unitType === 'package') {
        const baseQty = rawQty * factor;
        convEl.textContent = `= ${baseQty.toFixed(2)} ${baseUnit} (${rawQty} ${packageUnit} × ${factor} ${baseUnit}/${packageUnit})`;
    } else {
        const pkgQty = factor > 0 ? rawQty / factor : 0;
        convEl.textContent = `= ${pkgQty.toFixed(2)} ${packageUnit}`;
    }
    convEl.classList.remove('hidden');
}

/** Show live conversion hint inside the qty cell of a multi-row breakdown row */
function updateRowConversion(qtyInput) {
    const row    = qtyInput.closest('.txn-row-card') || qtyInput.closest('tr');
    if (!row) return;
    const convEl = row.querySelector('.txn-row-conv');
    if (!convEl) return;

    const itemId = document.getElementById('txnItem').value;
    const item   = items.find(i => String(i.id) === String(itemId));

    // No conversion needed if no package unit or no factor defined
    if (!item || !item.packageUnit || !item.qtyPerUnit) {
        convEl.textContent = '';
        convEl.style.display = 'none';
        return;
    }

    const rawQty   = parseFloat(qtyInput.value) || 0;
    if (rawQty <= 0) { convEl.textContent = ''; convEl.style.display = 'none'; return; }

    const unitEl   = row.querySelector('.txn-row-unit');
    const unitType = unitEl ? unitEl.value : 'base';
    const factor   = parseFloat(item.qtyPerUnit) || 1;
    const baseUnit = item.baseUnit || item.unit;
    const pkgUnit  = item.packageUnit;

    if (unitType === 'package') {
        // User entered packages → show equivalent in base unit
        const baseQty = rawQty * factor;
        convEl.textContent = `= ${baseQty.toFixed(2)} ${baseUnit}`;
    } else {
        // User entered base unit → show equivalent in package unit
        const pkgQty = factor > 0 ? rawQty / factor : 0;
        convEl.textContent = `= ${pkgQty.toFixed(2)} ${pkgUnit}`;
    }
    convEl.style.display = 'block';
}

/* -----------------------------------------------------------------
   ITEM / TYPE CHANGE → update qty unit label and reset breakdown rows
   ----------------------------------------------------------------- */
document.getElementById('txnItem')?.addEventListener('change', updateTxnQtyLabel);
document.getElementById('txnType')?.addEventListener('change', updateTxnQtyLabel);
// When item changes, clear existing breakdown rows so new rows pick up the correct default unit
document.getElementById('txnItem')?.addEventListener('change', () => {
    document.getElementById('txnRowsBody').innerHTML = '';
    // Re-seed one row immediately so the block dropdown reappears for Out Store
    const _typeSel = document.getElementById('txnType');
    if (_typeSel && _typeSel.value === 'Out') addTxnRow();
});


function openEditTxnModal(id) {
    const t = transactions.find(x => x.id === id);
    if (!t) return;

    document.getElementById('editTxnId').value       = t.id;
    document.getElementById('editTxnCategory').value = t.category;
    document.getElementById('editTxnItemName').value = t.itemName;
    document.getElementById('editTxnDate').value     = t.date;
    const editNotes = document.getElementById('editTxnRemarks'); // only on Record Stock
    if (editNotes) { editNotes.value = t.remarks || ''; updateTxnNotesCount('editTxnRemarks'); }
    selectEditTxnType(t.type);

    // Look up item to determine defaultQtyUnit
    const item      = items.find(i => String(i.id) === String(t.itemId));
    const baseUnit  = item ? (item.baseUnit || item.unit || t.unit || '') : (t.unit || '');
    const pkgUnit   = item ? (item.packageUnit || '') : '';
    const factor    = item ? (parseFloat(item.qtyPerUnit) || 0) : 0;
    const defUnit   = (item && pkgUnit && item.defaultQtyUnit === 'package') ? 'package' : 'base';
    const unitLabel = defUnit === 'package' ? pkgUnit : baseUnit;
    const baseQty   = parseFloat(t.qty) || 0;

    // Convert stored base qty to defaultQtyUnit for display
    const displayQty = (defUnit === 'package' && factor > 0)
        ? parseFloat((baseQty / factor).toFixed(2))
        : baseQty;

    document.getElementById('editTxnQty').value          = displayQty;
    document.getElementById('editTxnQtyUnit').value      = defUnit;
    document.getElementById('editTxnQtyUnitLabel').textContent = unitLabel || '—';

    // Show conversion hint
    const convEl = document.getElementById('editTxnQtyConversion');
    if (convEl && pkgUnit && factor > 0) {
        if (defUnit === 'package') {
            convEl.textContent = `= ${baseQty} ${baseUnit}`;
        } else {
            const pkgQty = (factor > 0 ? baseQty / factor : 0).toFixed(2);
            convEl.textContent = `= ${pkgQty} ${pkgUnit}`;
        }
        convEl.classList.remove('hidden');
    } else if (convEl) {
        convEl.classList.add('hidden');
    }

    // Populate location dropdown and pre-select current value
    const locSel = document.getElementById('editTxnLocation');
    const tRound = (t.manuringRoundId && manuringRounds.find(r => String(r.id) === String(t.manuringRoundId)))
                || (t.maintRoundId && fieldMaintRounds.find(r => String(r.id) === String(t.maintRoundId))) || null;
    locSel.innerHTML = buildLocationOptionsHtml(t.type === 'In' ? null : tRound);
    if (t.location && ![...locSel.options].some(o => o.value === t.location)) {
        const o = document.createElement('option'); o.value = t.location; o.textContent = t.location; locSel.appendChild(o);
    }
    locSel.value = t.location;

    // Show manuring round picker only for Fertilizer Out
    toggleEditManuringWrap(t);

    // Show maintenance round picker for Chemical Out
    const editMaintWrap = document.getElementById('editTxnMaintWrap');
    const editMaintSel  = document.getElementById('editTxnMaintRound');
    if (t.category === 'Chemical' && t.type === 'Out') {
        const linkedMaintId = t.maintRoundId ? String(t.maintRoundId) : null;
        editMaintSel.innerHTML = '<option value="">-- Select a Maintenance Round --</option>' +
            fieldMaintRounds
                .filter(r => r.active !== false || String(r.id) === linkedMaintId)
                .map(r => `<option value="${r.id}">${r.name}${r.active === false ? ' (inactive)' : ''}</option>`)
                .join('');
        if (linkedMaintId) editMaintSel.value = linkedMaintId;
        editMaintWrap.classList.remove('hidden');
    } else {
        editMaintWrap.classList.add('hidden');
        editMaintSel.value = '';
    }

    document.getElementById('editTxnModal').classList.remove('hidden');

    // Populate pictures (up to 5)
    _photoSetPhotos('editTxn', _photoRecordPhotos(t));
}

function toggleEditManuringWrap(t) {
    const txnType = document.getElementById('editTxnType').value;
    const category = document.getElementById('editTxnCategory').value;
    const wrap    = document.getElementById('editTxnManuringWrap');
    const sel     = document.getElementById('editTxnManuringRound');

    if (category === 'Fertilizer' && (txnType === 'Out' || txnType === 'In')) {
        wrap.classList.remove('hidden');
        const linkedId = t && t.manuringRoundId ? String(t.manuringRoundId) : null;
        // Match the transaction's item (ids may be text or numbers), also when In/Out is switched
        const editTxn = t || transactions.find(x => String(x.id) === String(document.getElementById('editTxnId').value));
        const keepId  = t ? linkedId : (sel.value ? String(sel.value) : null); // In/Out switch keeps the current pick
        const itemKey = editTxn ? String(editTxn.itemId) : '';
        const matchingRounds = manuringRounds.filter(r =>
            (r.active !== false || String(r.id) === keepId) &&
            roundFertilizersArr(r).some(f => String(f.itemId) === itemKey)
        );
        sel.innerHTML = '<option value="">-- Select a Manuring Round --</option>' +
            matchingRounds.map(r => `<option value="${r.id}">${r.name}${r.active === false ? ' (inactive)' : ''}</option>`).join('');
        if (keepId && [...sel.options].some(o => o.value === keepId)) sel.value = keepId;
    } else {
        wrap.classList.add('hidden');
        sel.value = '';
    }
}

function closeEditTxnModal() {
    document.getElementById('editTxnModal').classList.add('hidden');
    document.getElementById('editTxnForm').reset();
    clearEditTxnPicture();
}

function previewEditTxnPicture(input) { _photoAddPhotos('editTxn', input); } // up to 5, shrunk

function clearEditTxnPicture() { _photoSetPhotos('editTxn', []); }

// Re-evaluate manuring wrap when type changes inside the edit modal
document.getElementById('editTxnType')?.addEventListener('change', () => toggleEditManuringWrap(null));

// In the edit form the Block list follows the chosen round, like the new-transaction form
function editTxnActiveRound() {
    const mw = document.getElementById('editTxnManuringWrap'), mr = document.getElementById('editTxnManuringRound');
    if (mr && mr.value && !(mw && mw.classList.contains('hidden'))) {
        const r = manuringRounds.find(x => String(x.id) === String(mr.value)); if (r) return r;
    }
    const fw = document.getElementById('editTxnMaintWrap'), fm = document.getElementById('editTxnMaintRound');
    if (fm && fm.value && !(fw && fw.classList.contains('hidden'))) {
        const r = fieldMaintRounds.find(x => String(x.id) === String(fm.value)); if (r) return r;
    }
    return null;
}
function refreshEditTxnLocation() {
    const locSel = document.getElementById('editTxnLocation');
    if (!locSel) return;
    if (document.getElementById('editTxnType').value === 'In') return; // In Store goes to the store, not a block: kept as is
    const prev = locSel.value;
    locSel.innerHTML = buildLocationOptionsHtml(editTxnActiveRound());
    if (prev && [...locSel.options].some(o => o.value === prev)) locSel.value = prev; // keep the block if the round has it
}
['editTxnManuringRound', 'editTxnMaintRound'].forEach(function (id) {
    const el = document.getElementById(id);
    if (el) el.addEventListener('change', refreshEditTxnLocation);
});

function saveEditTransaction() {
    const id  = parseInt(document.getElementById('editTxnId').value, 10);
    const idx = transactions.findIndex(x => x.id === id);
    if (idx < 0) { closeEditTxnModal(); return; }

    const editTxnSaveBtn = document.getElementById('editTxnSaveBtn');
    btnLoadThen(editTxnSaveBtn, () => {

    const txnType  = document.getElementById('editTxnType').value;
    const category = document.getElementById('editTxnCategory').value;
    const t        = transactions[idx];

    let manuringRoundId   = null;
    let manuringRoundName = null;
    if (category === 'Fertilizer') {
        const roundId = document.getElementById('editTxnManuringRound').value; // ids may be text or numbers
        if (roundId) {
            const round = manuringRounds.find(r => String(r.id) === String(roundId));
            if (round) { manuringRoundId = round.id; manuringRoundName = round.name; }
        }
    }

    let maintRoundId   = t.maintRoundId   || null;
    let maintRoundName = t.maintRoundName || null;
    if (category === 'Chemical' && txnType === 'Out') {
        const maintRaw = document.getElementById('editTxnMaintRound').value;
        if (maintRaw) {
            const mr = fieldMaintRounds.find(r => String(r.id) === String(maintRaw));
            if (mr) { maintRoundId = mr.id; maintRoundName = mr.name; }
            else    { maintRoundId = null; maintRoundName = null; }
        } else {
            maintRoundId = null; maintRoundName = null;
        }
    }

    // Read qty and convert back to base unit for storage
    const rawEditQty  = parseFloat(document.getElementById('editTxnQty').value) || 0;
    const editQtyUnit = document.getElementById('editTxnQtyUnit').value || 'base';
    const editItem    = items.find(i => String(i.id) === String(t.itemId));
    const editFactor  = editItem ? (parseFloat(editItem.qtyPerUnit) || 0) : 0;
    const finalQty    = (editQtyUnit === 'package' && editFactor > 0)
        ? rawEditQty * editFactor   // convert package → base
        : rawEditQty;               // already base

    // the photos as left in the form (up to 5; existing ones are pre-filled)
    const editPhotos  = _photoGetPhotos('editTxn');
    const newPicture  = editPhotos[0] || null;
    const photosChanged = JSON.stringify(editPhotos) !== JSON.stringify(_photoRecordPhotos(t));

    transactions[idx] = {
        ...t,
        date:              document.getElementById('editTxnDate').value,
        type:              txnType,
        qty:               finalQty,
        location:          document.getElementById('editTxnLocation').value,
        // page without the Notes box: keep the note as it was
        remarks:           document.getElementById('editTxnRemarks') ? document.getElementById('editTxnRemarks').value.trim() : (t.remarks || ''),
        picture:           newPicture,
        pictures:          editPhotos.length ? editPhotos : null,
        _photoSync:     photosChanged || !!t._photoSync,
        manuringRoundId,
        manuringRoundName,
        maintRoundId,
        maintRoundName
    };

    save(STORAGE_KEYS.transactions, transactions);
    refreshAll();
    btnSuccess(editTxnSaveBtn, function() {
        closeEditTxnModal();
        const _dUpd = I18N[currentLang] || I18N['en'];
        alert(_dUpd.alert_txn_updated || 'Transaction updated successfully.');
    });
    });
}

// Close modal when clicking the backdrop
document.getElementById('editTxnModal')?.addEventListener('click', e => {
    if (e.target === document.getElementById('editTxnModal')) closeEditTxnModal();
});

/* -----------------------------------------------------------------
   LOCATION AREA - import from file (CSV / Excel)
   Expected columns: Block Name | Area (Ha) | No. of Palm
   ----------------------------------------------------------------- */
document.getElementById('locImportInput')?.addEventListener('change', e => {
    const file = e.target.files[0];
    if (!file) return;

    document.getElementById('locImportFileName').textContent = file.name;

    const ext    = file.name.split('.').pop().toLowerCase();
    const reader = new FileReader();

    reader.onload = ev => {
        if (!window.XLSX) { needXLSX().then(() => reader.onload(ev)).catch(() => {}); return; }
        let rows = [];
        try {
            const data = ext === 'csv' ? ev.target.result : new Uint8Array(ev.target.result);
            const wb   = XLSX.read(data, { type: ext === 'csv' ? 'string' : 'array' });
            const ws   = wb.Sheets[wb.SheetNames[0]];
            rows = XLSX.utils.sheet_to_json(ws, { defval: '' });
        } catch (err) {
            alert('Failed to parse file: ' + err.message);
            e.target.value = '';
            return;
        }

        if (rows.length === 0) { alert('No data rows found in the file.'); e.target.value = ''; return; }

        // Flexible column matching - strips non-alpha chars and lowercases
        const norm = s => String(s).toLowerCase().replace(/[^a-z]/g, '');
        const findVal = (row, ...keys) => {
            const match = Object.keys(row).find(k => keys.some(key => norm(k) === norm(key)));
            return match !== undefined ? row[match] : undefined;
        };

        let added = 0, skipped = 0;
        const errors = [];
        rows.forEach((row, idx) => {
            const name     = String(findVal(row, 'Block Name', 'BlockName', 'Name') || '').trim();
            const area     = parseFloat(findVal(row, 'Area (Ha)', 'Area Ha', 'Area', 'Ha') || 0) || 0;
            const numPalms = parseInt(findVal(row, 'No. of Palm', 'No of Palm', 'NumPalms', 'Palms', 'Palm') || 0, 10) || 0;

            if (!name) { errors.push(`Row ${idx + 2}: Block Name is missing.`); return; }
            if (locations.some(l => l.name.toLowerCase() === name.toLowerCase())) { skipped++; return; }

            locations.push({ id: Date.now() + idx, name, area, numPalms });
            added++;
        });

        save(STORAGE_KEYS.locations, locations);
        refreshAll();

        const summary = `Import complete.\nAdded: ${added}  |  Skipped (duplicate): ${skipped}` +
            (errors.length ? `\n\nIssues:\n${errors.join('\n')}` : '');
        alert(summary);
        e.target.value = '';
        document.getElementById('locImportFileName').textContent = 'No file selected';
    };

    ext === 'csv' ? reader.readAsText(file) : reader.readAsArrayBuffer(file);
});

// Download a blank CSV template for location import
document.getElementById('locDownloadTemplateBtn')?.addEventListener('click', () => {
    if (!window.XLSX) { needXLSX().then(() => document.getElementById('locDownloadTemplateBtn').click()).catch(() => {}); return; }
    const ws = XLSX.utils.aoa_to_sheet([
        ['Block Name', 'Area (Ha)', 'No. of Palm'],
        ['Block A1', 25.5, 3500],
        ['Block B2', 18.0, 2400]
    ]);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Locations');
    XLSX.writeFile(wb, 'location_import_template.xlsx');
});

/* -----------------------------------------------------------------
   INITIALISATION
   ----------------------------------------------------------------- */
document.addEventListener('DOMContentLoaded', () => {
    // App boot is now handled entirely by the auth layer (bootApp / resumeSession).
    // This block is intentionally left empty to avoid double-initialisation.
});

/* =================================================================
   INTERNATIONALISATION (i18n)
   Supported languages: English (en) | Bahasa Melayu (ms)
   Every element with data-i18n="key" gets its textContent replaced.
   ================================================================= */
const I18N = {
    en: {
        /* Sidebar */
        app_subtitle:        'Plantation Stock Management System',
        nav_dashboard:       '📊 Dashboard',
        nav_items:           '📦 Item File',
        nav_transactions:    '🔄 Record Stock',
        nav_summary:         '📑 Stock Transactions',
        nav_ledger:          '📒 Stock Summary',
        nav_locations:       '📍 Location Area',
        nav_manuring:        '🌱 Manuring Program',
        nav_roundprogress:   '📈 Fertilizer Issuance',
        sb_lbl_dashboard:    'Dashboard',
        sb_lbl_items:        'Item File',
        sb_lbl_transactions: 'Record Stock',
        sb_lbl_summary:      'Stock Transactions',
        sb_lbl_ledger:       'Stock Summary',
        tab_record_stock:    'Record Stock',
        tab_stock_transactions: 'Stock Transactions',
        tab_stock_summary:   'Stock Summary',
        sb_lbl_locations:    'Location Area',
        sb_lbl_manuring:     'Manuring Program',
        sb_lbl_roundprogress:'Fertilizer Issuance',
        tab_fertilizer_issuance:  'Fertilizer Issuance',
        tab_maintenance_progress: 'Maintenance Progress',
        tab_chemical_usage:       'Chemical Usage',
        tab_fert_issuance_rec:    'Fertilizer Issuance Record',
        tab_chem_issuance_rec:    'Chemical Issuance Record',
        tab_planting_rec:         'Field Planting Record',
        sb_lbl_fieldmaint:   'Maintenance Program',
        sb_lbl_maintprogress:'Maintenance Progress',
        sb_lbl_chemusage:    'Chemical Usage',
        sb_lbl_useradmin:    'User Management',
        sb_lbl_settings:     'Settings',
        nav_livestock:       'Live Stock Listing',
        lang_label:          'Language / Bahasa',
        logged_in_as:        'Logged in as:',
        /* Dashboard */
        dash_total_items:    'Total Item Types',
        dash_low_stock:      'Low Stock Alerts (Chemicals)',
        dash_monthly_usage:  'Monthly Usage (Out)',
        dash_recent_txn:     'Recent Transactions',
        /* Shared column headers */
        col_date:            'Date',
        col_item:            'Item',
        col_item_name:       'Item Name',
        col_category:        'Category',
        col_type:            'Type',
        col_qty:             'Quantity',
        col_qty_in:          'Quantity In',
        col_qty_out:         'Quantity Out',
        col_on_hand:         'On Hand',
        col_unit:            'Unit',
        col_status:          'Status',
        col_location:        'Location',
        col_ref:             'Ref / DO No.',
        col_remarks:         'Remarks',
        col_balance:         'Balance',
        col_user:            'User',
        col_notes:           'Notes',
        txn_lbl_notes:       'Notes',
        txn_notes_ph:        'e.g. DO no., supplier, reason for adjustment',
        txt_optional:        '(Optional)',
        col_action:          'Action',
        col_min_threshold:   'Min Threshold',
        col_round:           'Round',
        col_detail:          'Detail',
        ledger_lbl_year:     'Year',
        sum_lbl_qty_in:      'Qty In',
        sum_lbl_qty_out:     'Qty Out',
        btn_view:            '🖼 View',
        btn_edit:            '✏️ Edit',
        btn_delete:          '🗑 Delete',
        col_block:           'Block',
        col_budgeted:        'Budgeted Fertilizer Needed',
        col_total_applied:   'Total Applied',
        col_pct_applied:     '% Applied',
        col_qty_applied:     'Qty Applied',
        /* Item File */
        items_add_title:     'Add New Item',
        items_lbl_name:      'Item Name',
        items_lbl_threshold: 'Minimum Threshold',
        items_threshold_hint:'⚠️ Min Threshold only applies to <b>Chemicals</b>. Fertilizers & Seedlings ignore this value.',
        items_existing_title:'Existing Items',
        btn_save_item:       'Save Item',
        /* Categories / options */
        lbl_balance:         'Available stock:',
        select_category:     '-- Select Category --',
        select_item:         '-- Select Item --',
        select_type:         '-- Select Type --',
        select_round:        '-- Select a Manuring Round --',
        txn_no_rounds_defined: '⚠️ No rounds defined for this fertilizer - add one in Manuring Program',
        select_fertilizer:   '-- Select Fertilizer --',
        opt_all:             'All',
        opt_none_storage:    'None/Storage',
        cat_fertilizer:      'Fertilizer',
        cat_chemical:        'Chemical',
        cat_seedling:        'Oil Palm Seedling',
        /* Estate Hub */
        hub_welcome_lbl:     'Welcome',
        hub_dashboard:       'Dashboard',
        hub_dash_sub:        'Overview &amp; stock charts',
        home_title:              'Plantation Stock Management System',
        home_subtitle:           'Select a module to get started',
        top_home_btn:            'Home',
        home_card_dashboard:     'Dashboard',
        home_card_stock_records: 'Stock Records',
        home_card_field_ops:     'Field Operations',
        home_card_reports:       'Reports',
        home_card_rainfall:      'Rainfall',
        home_card_settings:      'Settings',
        home_card_user_mgmt:     'User Management',
        hub_record_stock:    'Record Stock',
        hub_add_rainfall:    'Add Rainfall Transaction',
        hub_ops_line1:       'Oil Palm',
        hub_ops_line2:       'Seedling',
        hub_summary:         'Stock Transactions',
        hub_view_report:     'View Report',
        /* Mobile bottom nav */
        mrec_tab_fert:       '📋 Fertilizer',
        mrec_tab_chem:       '⚗️ Chemical',
        mrec_tab_plant:      '🌱 Planting',
        view_only_banner:    '&#128065; You have <b>View Only</b> access to this section. Editing is disabled.',
        /* Stock Transaction */
        txn_form_title:      'Record Stock Movement',
        txn_lbl_type:        'Transaction Type',
        txn_lbl_round:       'Manuring Round',
        txn_breakdown_label: 'Application Breakdown (per Block)',
        txn_col_location_block: 'Location (Block)',
        txn_breakdown_hint:  '📝 Add a row for each block where stock was applied. Each row creates a separate transaction record sharing the same Item, Date, Ref, and Round.',
        txn_round_hint:      '🌱 Required when issuing fertilizer for field application. Make sure the <b>Location</b> above is set to the target block (not Storage). Define rounds in the <b>Manuring Program</b> page.',
        txn_round_in_hint:   '📦 Optional — link this receipt to a Manuring Round so it appears correctly in the Fertilizer Issuance Record.',
        txn_lbl_maint_round: '🔧 Maintenance Round',
        select_none_na:      '-- None / Not Applicable --',
        select_maint_round:  '-- Select a Maintenance Round --',
        txn_maint_round_hint:'🔧 Link this Out transaction to a Maintenance Round if applicable. Define rounds in the <b>Maintenance Program</b> page.',
        txn_lbl_picture:     'Supporting Picture',
        txn_picture_hint:    '(Optional — photo of delivery note, DO, or site)',
        photo_tap_hint:      'Tap to select a photo',
        photo_src_title:     'Choose Photo Source',
        photo_src_library:   'Photo Library',
        photo_src_camera:    'Take Photo',
        photo_src_file:      'Choose File',
        photo_tap_hint_multi:'Tap to add photos (up to 5)',
        photo_max:           'You can attach up to 5 photos.',
        photo_count:         'photos',
        hub_anak_sawit:          'Oil Palm Seedling',
        hub_peralatan:           'Tools',
        mobile_lbl_baki_stok:    'Balance Stock',
        mobile_lbl_transaksi:    'Transactions',
        mobile_lbl_rekod:        'Record',
        mobile_rf_header_short:  'Rainfall',
        hub_hujan_sub:           'Record & rainfall report',
        mobile_rf_header:        '🌧️ Rainfall',
        mobile_rf_card_rekod:    'Rainfall Record',
        mobile_rf_card_transaksi:'Rainfall List',
        mobile_rf_card_bulanan:  'Monthly Rainfall Record',
        mobile_rf_form_add:      'Add Rainfall Record',
        mobile_rf_form_edit:     'Edit Rainfall Record',
        mobile_no_items:         'No items.',
        mobile_no_transaksi:     'No transactions.',
        mobile_baki_setakat:     'Stock balance as at',
        mobile_rekod_anak_sawit: 'Field Planting Record',
        mobile_rekod_peralatan:  'Tools Record',
        mobile_jumlah_masuk:     'Total In',
        mobile_jumlah_keluar:    'Total Out',
        mobile_rf_alert_no_date: 'Please select a date.',
        mobile_rf_alert_invalid_mm: 'Please enter a valid rainfall amount.',
        mobile_edit_txn_title:   '✏️ Edit Transaction',
        mobile_cannot_undo:      'This action cannot be undone.',
        mobile_rf_duplicate:     'A rainfall record for {date} already exists. Please edit the existing record.',
        txn_lbl_issuance_by_block: 'Issuance by Block',
        txn_btn_add_block:   '+ Add Block',
        lbl_quantity:        'Quantity',
        btn_remove_row:      '✕ Remove',
        opt_all_years:       'All Years',
        btn_upload_photo:    '🖼️ Upload Photo',
        btn_take_photo:      '📷 Take Photo',
        btn_remove:          '✖ Remove',
        txn_type_in:         'In',
        txn_type_out:        'Out',
        txn_type_adj:        'Adj',
        btn_save_txn:        'Save Transaction',
        btn_add_row:         '+ Add Row',
        alert_select_item:        'Please select a valid item.',
        alert_add_row:            'Please add at least one Application Breakdown row.',
        alert_row_qty:            'Each row must have a Quantity greater than 0.',
        alert_row_block:          'Each row must have a target Block selected (not Storage) for fertilizer Out.',
        alert_txn_saved:          'Transaction recorded successfully.',
        alert_txn_updated:        'Transaction updated successfully.',
        alert_txn_saved_multi:    'transaction row(s) recorded successfully.',
        alert_qty_required:       'Please enter a Quantity greater than 0.',
        alert_qty_required_adj:   'Please enter the Quantity.',
        alert_no_data_export:     'No data to export.',
        alert_delete_txn:         'Delete this transaction?',
        alert_select_estate:      'Please select an Estate before saving data.',
        alert_no_permission:      'You do not have permission to access this section.',
        avatar_my_profile:        'My Profile',
        avatar_change_pw:         'Change Password',
        avatar_log_out:           'Log Out',
        /* Dashboard - Progress Trackers */
        dash_bal_fertilizer:         '🌿 Balance Fertilizer',
        dash_bal_fertilizer_sub:     'Current on-hand stock by item',
        dash_bal_chemicals:          '⚗️ Balance Chemicals',
        dash_bal_chemicals_sub:      'Current on-hand stock by item',
        dash_bal_seedlings:          '🌱 Balance Oil Palm Seedlings',
        dash_bal_seedlings_sub:      'Current on-hand stock by item',
        dash_as_at_label:            'As at Date',
        dash_filter_note:            'Showing stock balance as at selected date',
        dash_manuring_tracker_title: '🌾 Fertilizer Issuance by Round',
        dash_maint_tracker_title:    '🔧 Maintenance Progress',
        dash_chem_tracker_title:     '⚗️ Chemical Usage Tracker',
        dash_chem_tracker_subtitle:  'Usage per Ha vs Max Dosage — by Maintenance Round',
        dash_lbl_year:                'Year:',
        dash_lbl_tracking_year:       'Tracking Year: ',
        months_short: ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'],
        months_full:  ['January','February','March','April','May','June','July','August','September','October','November','December'],
        dash_no_manuring_rounds:      'No manuring rounds found. Add rounds in the Manuring Program section.',
        dash_no_maint_rounds:         'No maintenance rounds found. Add rounds in the Maintenance Program section.',
        dash_no_chem_usage:           'No chemical usage data yet. Link chemical transactions to maintenance rounds.',
        dash_rainfall_chart_title:    '🌧️ Rainfall Comparison',
        dash_rainfall_chart_subtitle: 'Monthly rainfall (mm) — last year vs current year',
        dash_no_rainfall_data:        'No rainfall data recorded yet.',
        dash_no_target_set:           'No target set',
        dash_lbl_target:              'Target: ',
        dash_lbl_cumulative_progress: 'Cumulative Progress by Month (',
        dash_lbl_no_data:             '  No data',
        dash_lbl_applied:             '  Applied  : ',
        dash_lbl_bags:                ' bags',
        dash_lbl_cumulative:          '  Cumulative: ',
        dash_lbl_target_month:        '  ★ Target Month',
        dash_lbl_this_month:          '  This month: ',
        dash_lbl_ha:                  ' Ha',
        dash_lbl_max_dosage:          'Max dosage: ',
        dash_no_dosage_limit:         'No dosage limit',
        dash_lbl_exceeded:            '⚠ Exceeded',
        dash_lbl_within_limit:        '✓ Within Limit',
        dash_lbl_usage:               '  Usage: ',
        dash_lbl_max_short:           '  Max  : ',
        dash_lbl_max_chart:           'Max',
        /* Stock Transactions */
        nav_summary:         '📑 Stock Transactions',
        summary_filters:     'Filters',
        filter_date_from:    'Date From',
        filter_date_to:      'Date To',
        btn_search:          'Search',
        btn_apply_filters:   'Apply Filters',
        btn_clear:           'Clear',
        btn_export:          '⬇️ Export to Excel',
        btn_print_pdf:       '🖨️ Print / PDF',
        /* Location Area */
        loc_add_title:       'Register New Block',
        loc_lbl_name:        'Block Name',
        loc_lbl_area:        'Area (Ha)',
        loc_lbl_palms:       'No. of Palm',
        btn_save_loc:        'Save Location',
        btn_cancel_edit:     'Cancel Edit',
        loc_import_title:    'Import Locations from File',
        loc_import_hint:     'Upload a <b>CSV</b> or <b>Excel (.xlsx)</b> file with columns: <code class="bg-green-100 px-1 rounded">Block Name</code>, <code class="bg-green-100 px-1 rounded">Area (Ha)</code>, <code class="bg-green-100 px-1 rounded">No. of Palm</code>. Duplicate block names will be skipped.',
        btn_choose_file:     '📂 Choose File',
        no_file_selected:    'No file selected',
        btn_download_template: '⬇️ Download Template',
        loc_registered_title:'Registered Blocks',
        loc_total_area:      'Total Area:',
        loc_total_palms:     'Total No. of Palm:',
        /* Manuring Program */
        manuring_subtitle:   'Define manuring rounds (e.g. <i>Round 1 - 2 kg MOP per palm</i>). When fertilizer stock is issued (Out), the user must link it to a round + block.',
        manuring_add_title:  'Add Manuring Round',
        manuring_lbl_round_name: 'Round Name',
        manuring_lbl_fertilizer: 'Fertilizer',
        manuring_lbl_kg_palm:'kg per Palm',
        manuring_kg_hint:    'Used to calculate Budgeted Fertilizer Needed: <b>(Selected Blocks\' Palms × kg/palm) ÷ Qty/Unit of the fertilizer</b>. Set the fertilizer\'s Qty/Unit in Item File.',
        manuring_lbl_notes:  'Notes',
        btn_save_round:      'Save Round',
        manuring_defined_title: 'Defined Manuring Rounds',
        manuring_history_title: 'Manuring Application History',
        manuring_history_hint:  'Auto-generated from fertilizer "Out" transactions linked to a round.',
        /* Manuring Progress */
        progress_subtitle:   'Track fertilizer application progress across fertilizer issuance rounds and blocks. Compare actual quantities applied against the budgeted fertilizer requirement.',
        /* Edit Modal */
        modal_edit_title:    '✏️ Edit Transaction',
        btn_save_changes:    'Save Changes',
        btn_cancel:          'Cancel',
        btn_save:            'Save',
        btn_close:           'Close',
        profile_lbl_userid:  'User ID',
        profile_lbl_role:    'Role',
        cp_lbl_current:      'Current Password',
        cp_lbl_new:          'New Password',
        cp_lbl_confirm:      'Confirm New Password',
        cp_ph_current:       'Enter current password',
        cp_ph_new:           'Min 6 characters',
        cp_ph_confirm:       'Re-enter new password',
        /* Dashboard Chart */
        dash_chart_title:    'Stock Level Chart',
        chart_legend_low:    '⚠️ Low Stock',
        chart_empty:         'No stock data to display yet.',
        loading_data:        'Loading data…',
        chart_ok:            'OK',
        chart_sub_fertilizer:'On Hand quantity for all fertilizer items',
        chart_sub_chemical:  'On Hand quantity for all chemical items — red bars indicate low stock',
        chart_sub_seedling:  'On Hand quantity for oil palm seedling',

        /* Maintenance Program (fieldmaint) */
        nav_fieldmaint:      '🔧 Maintenance Program',
        nav_maintprogress:   '📊 Maintenance Progress',
        nav_useradmin:       '👤 User Management',
        nav_chemusage:       '⚗️ Chemical Usage',
        page_chemusage:      '⚗️ Chemical Usage',
        page_chemusage_sub:  'View chemical usage per hectare by round and block. Manage active ingredient definitions and maximum dosage rates.',
        page_fieldmaint:     '🔧 Maintenance Program',
        page_maintprogress:  '📊 Maintenance Progress',
        page_useradmin:      '👤 User Management',
        page_fieldmaint_sub: 'Define maintenance rounds for field activities. Each round specifies the blocks involved and relevant notes.',
        page_maintprogress_sub: 'Track field maintenance progress by round and block. Record claimed maintenance area and monitor completion against planned block coverage.',
        fm_form_title:       'Add Maintenance Round',
        fm_defined_title:    'Defined Maintenance Rounds',
        fm_col_round_name:   'Round Name',
        fm_col_blocks:       'Blocks Involved',
        fm_col_notes:        'Notes',
        fm_col_created:      'Date Created',
        fm_col_transactions: 'Transactions',
        fm_lbl_round_name:   'Round Name',
        fm_lbl_maint_type:   'Type of Maintenance',
        fm_lbl_blocks:       'Blocks Involved',
        fm_lbl_notes:        'Notes',
        fm_btn_save:         'Save Round',
        btn_select_all:      '✔ Select All',
        btn_clear_all:       '✖ Clear All',
        lbl_target_period:   'Target Period',
        /* Manuring Progress (roundprogress) */
        rp_title_a:          'a) Fertilizer Issuance by Round',
        rp_title_b:          'b) Fertilizer Issuance by Block',
        rp_col_fertilizer:   'Fertilizer',
        rp_col_total_applied:'Total Applied',
        rp_col_budgeted:     'Budgeted',
        rp_col_pct_applied:  '% Applied',
        rp_col_applied_bags: 'Applied (bags)',
        rp_col_budgeted_bags:'Budgeted (bags)',
        /* Maintenance Progress & Chemical (maintprogress) */
        mp_title_a:          'a) Maintenance Progress by Round',
        mp_title_b:          'b) Maintenance Progress by Block',
        mp_title_c:          'a) Chemical Usage per HA by Round',
        mp_title_d:          'b) Chemical Usage per HA by Block',
        mp_form_title:       '➕ Add Maintenance Claim',
        mp_lbl_round:        'Maintenance Round',
        mp_lbl_block:        'Block',
        mp_lbl_area:         'Claimed Maintenance Area (Ha)',
        mp_lbl_month:        'Month of Claim',
        mp_lbl_maint_type:   'Type of Maintenance',
        mp_btn_save:         'Save Claim',
        mp_col_total_area:   'Total Block Area (Ha)',
        mp_col_claimed:      'Total Claimed (Ha)',
        mp_col_claimed_area: 'Claimed Area (Ha)',
        mp_n_claims:         '{n} claims',
        mp_col_month_claim:  'Month of Claim',
        mp_col_block_area:   'Block Area (Ha)',
        mp_col_pct:          '% Progress',
        mp_col_total_qty:    'Total Qty Used',
        mp_col_usage_ha:     'Usage / Ha',
        col_date_month:      'Month',
        /* Chemical Ingredient Setup */
        ci_form_title:       '🧪 Chemical Ingredient Setup',
        ci_lbl_name:         'Active Ingredient',
        ci_lbl_item:         'Linked Chemical Item',
        ci_lbl_unit:         'Unit',
        ci_lbl_dosage:       'Max Dosage Rate (optional)',
        ci_lbl_density:      'Density (kg per Litre) (optional — only needed to convert g/kg ⇄ Litre/ml)',
        ci_density_hint:     'Stock recorded in grams/kg can only be shown as Litre/Ha if you enter the chemical\'s density here (check the product label or safety data sheet). Leave blank if the stock unit and dosage unit are already the same type (e.g. both volume, or both weight).',
        ci_btn_save:         'Save Ingredient',
        ci_col_chemical:     'Chemical Name',
        ci_col_max_dosage:   'Max Dosage / Ha',
        /* Fertilizer Application Record (fertrecord) */
        sb_lbl_fertrecord:        'Fertilizer Issuance Record',
        nav_fertrecord:           '📋 Fertilizer Issuance Record',
        page_fertrecord:          '📋 Fertilizer Issuance Record',
        page_fertrecord_sub:      'Daily fertilizer transactions by block and manuring round — track quantity in, quantity out, and running balance per fertilizer.',
        fr_lbl_round:             'Manuring Round',
        fr_lbl_from:              'Date From',
        fr_lbl_to:                'Date To',
        fr_select_round:          '-- Select a Round --',
        fr_col_qty_in:            'Quantity In',
        fr_col_qty_out:           'Quantity Out',
        fr_col_total_out:         'Total Quantity Out',
        fr_row_applied:           'Total Applied',
        fr_row_budgeted:          'Budgeted Fertilizer Needed',
        fr_row_pct:               '% Applied',
        fr_lbl_kgperpalm:         'kg Per Palm',
        fr_status_completed:      'Completed',
        fr_select_round_prompt:   'Please select a Manuring Round above to view the fertilizer application report.',
        fr_bring_forward:         'Bring Forward',
        fr_no_data:               'No fertilizer records found for the selected filters.',
        /* Chemical Application Record (chemrecord) */
        sb_lbl_chemrecord:        'Chemical Issuance Record',
        nav_chemrecord:           '⚗️ Chemical Issuance Record',
        page_chemrecord:          '⚗️ Chemical Issuance Record',
        page_chemrecord_sub:      'Daily chemical transactions by block — track quantity in, quantity out, and running balance per chemical item.',
        cr_lbl_item:              'Chemical Item',
        cr_select_item:           '-- Select a Chemical Item --',
        cr_select_item_prompt:    'Please select a Chemical Item above to view the application record.',
        /* Field Planting Record (plantrecord) */
        sb_lbl_plantrecord:       'Field Planting Record',
        nav_plantrecord:          '🌱 Field Planting Record',
        page_plantrecord:         '🌱 Field Planting Record',
        page_plantrecord_sub:     'Daily seedling transactions by block — track quantity in, quantity out, and running balance per seedling item.',
        /* FFB Production Record (ffbrecord) */
        sb_lbl_ffbrecord:         'FFB Production',
        tab_ffb_record:           'FFB Production',
        page_ffbrecord:           '🌴 FFB Production Record',
        page_ffbrecord_sub:       'Record monthly FFB production, number of harvesters and FFB grading. Figures saved here link directly to the Management Report charts.',
        ffb_lbl_year:             'Year',
        ffb_tbl_title:            'Monthly FFB Data',
        ffb_col_ffb_mt:           'FFB (MT)',
        ffb_col_harvesters:       'Harvesters',
        ffb_col_grading:          'Grading (%)',
        ffb_col_yield:            'Yield / Ha (MT)',
        pr_lbl_item:              'Seedling Item',
        pr_select_item:           '-- Select a Seedling Item --',
        pr_select_item_prompt:    'Please select a Seedling Item above to view the planting record.',
        pr_col_penerimaan:        'Quantity In',
        pr_col_pengeluaran:       'Quantity Out',
        pr_col_jumlah:            'Total Quantity Out',
        pr_no_data:               'No planting records found for the selected filters.',
        /* Rainfall */
        sb_section_rainfall:      'Rainfall',
        sb_lbl_rainfall:          'Rainfall Transactions',
        sb_lbl_rainfallreport:    'Monthly Rainfall Record',
        tab_rainfall_txns:        'Rainfall Transactions',
        tab_rainfall_report:      'Monthly Rainfall Record',
        tab_rainfall_summary:     'Yearly Rainfall Record',
        nav_rainfall:             '🌧️ Rainfall Transactions',
        page_rainfallsummary:     '📊 Yearly Rainfall Record',
        page_rainfallsummary_sub: 'Annual monthly totals with year-on-year variance.',
        rf_sum_title:             'Yearly Rainfall Record',
        rf_sum_col_year:          'Year',
        rf_sum_col_desc:          'Description',
        rf_sum_col_total:         'Total',
        rf_sum_desc:              'Rainfall (mm)',
        rf_sum_variance:          'Variance of Rainfall (mm)',
        page_rainfall:            '🌧️ Rainfall Transactions',
        page_rainfallreport:      '📊 Monthly Rainfall Record',
        page_rainfallreport_sub:  'Monthly rainfall summary by day for the selected year.',
        rf_rpt_year_lbl:          'Year',
        rf_rpt_title:             'MONTHLY RAINFALL (MM) FOR',
        rf_rpt_total:             'TOTAL',
        rf_rpt_total_row:         'TOTAL',
        page_rainfall_sub:        'Record daily rainfall readings with date, amount (mm), and an optional photo.',
        rf_add_title:             'Add Rainfall Transaction',
        rf_edit_title:            'Edit Rainfall Transaction',
        rf_lbl_date:              'Date',
        rf_lbl_mm:                'Rainfall (mm)',
        rf_lbl_photo:             'Photo (optional)',
        rf_btn_upload:            'Upload Photo',
        rf_btn_camera:            'Take Photo',
        rf_btn_add:               'Add Rainfall Transaction',
        rf_btn_clear_photo:       'Clear Photo',
        rf_btn_save:              'Save Transaction',
        rf_table_title:           'Rainfall Transactions',
        rf_col_date:              'Date',
        rf_col_mm:                'Rainfall (mm)',
        rf_col_photo:             'Photo',
        rf_col_action:            'Action',
        rf_no_data:               'No rainfall records yet.',
        rf_saved_ok:              'Rainfall transaction saved!',

        /* Tools module */
        sb_section_tools:         'Tools',
        sb_lbl_tools:             'Tools / Peralatan',
        sb_lbl_toolsrecord:       'Tools Record',
        home_card_tools:          'Tools',
        mobile_preview_back:      'Back to Website',
        sb_section_mgmtreport:    'Management Report',
        sb_lbl_mgmtreport:        'Management Report',
        home_card_mgmtreport:     'Management Report',
        page_mgmtreport:          '📊 Management Report',
        page_mgmtreport_sub:      'Estate performance evaluation, month by month.',
        mgmtreport_print:         'Print / PDF',
        mgmtreport_month:         'Report month',
        mgmtreport_back:          'Plantation Operation',
        gw_company_nomatch:       'No estate here matches Intranet company "{c}". Choose the estate above, or set the exact estate name in Intranet Admin, Master Manage, Connector.',
        gw_company_ambiguous:     'Intranet company "{c}" could match several estates ({e}). Choose the estate above, or set the exact estate name in Intranet Admin, Master Manage, Connector.',
        mgmtreport_input:         'Input figures',
        mgmtreport_input_title:   'Monthly figures',
        mgmtreport_f_ffb:         'Hasil FFB (MT)',
        mgmtreport_f_grading:     'Grading Buah (%)',
        mgmtreport_f_harvesters:  'Jumlah Penombak (orang)',
        mgmtreport_f_notes:       'Notes',
        mgmtreport_cancel:        'Cancel',
        mgmtreport_save:          'Save',
        mgmtreport_pending:       'Pending input',
        mgmtreport_month_required:'Choose the month first.',
        mgmtreport_bad_number:    'Please check the numbers.',
        mgmtreport_save_failed:   'Could not save. Has the port_mgmt_monthly table been created?',
        mgmtreport_pick_estate:   'Choose an estate at the top of the page first.',
        mgmtreport_sample:        'Figures on this sheet are typed in from the printed report. Use "Input figures" to key in the real monthly figures.',
        mgmtreport_nodata:        'No figures for this estate and month yet. Use "Input figures" to key in the monthly figures.',
        page_tools:               '🔧 Tools Transactions',
        page_tools_sub:           'Record tools issued and received at the store.',
        page_toolsrecord:         '📋 Tools Record',
        page_toolsrecord_sub:     'View tools issuance records grouped by worker.',
        page_tools_rec_heading:   '📋 Tools Record',
        page_tools_rec_sub:       'View tools issuance records grouped by worker.',
        tab_tools_txn:            '📋 Tools Transactions',
        tab_tools_rec:            '📊 Tools Record',
        tools_stock_balance:      'Current Stock Balance',
        tools_txn_title:          'Tools Transactions',
        tools_btn_add:            '+ Add Transaction',
        tools_type_in:            'In Store',
        tools_type_out:           'Out Store',
        tools_no_txn:             'No tools transactions yet.',
        tools_form_add_title:     'Add Tools Transaction',
        tools_form_edit_title:    'Edit Tools Transaction',
        tools_saved_ok:           'Tools transaction saved!',
        toolsrecord_title:        'Issuance by Worker',
        tools_no_record:          'No tools records yet.',
        opt_all_workers:          'All Workers',
        cat_tools:                'Tools',
        col_worker:               'Worker',
        tools_lbl_items:          'Tools Type',
        tools_lbl_items_hint:     'Choose the tools and fill in the quantity',
        tools_add_item:           '+ Add Item',
        tools_add_worker:         '+ Add Worker',
        tools_worker_ph:          'Worker name',
        tools_issue_type:         'Issue Type',
        tools_issue_free:         'New Worker — Free',
        tools_issue_free_sub:     'Company subsidy',
        tools_issue_salary:       'Salary Deduction',
        tools_issue_salary_sub:   "Deducted from the worker's salary",
        tools_repay:              'Repayment Period',
        tools_month_1:            '1 month',
        tools_month_2:            '2 months',
        tools_month_3:            '3 months',
        tools_other:              'Others',
        tools_shared:             'Shared by {n} workers — deduction split equally',
        tools_issue_remark:       'Remark',
        tools_optional:           '(Optional)',
        tools_remark_ph:          'e.g. deduct from the January salary',
        tools_remark_required_hint: 'Required for Others',
        tools_tag_free:           'New Worker · Free',
        tools_tag_salary:         'Salary Deduction',
        tools_n_workers:          '{n} workers',
        tools_alert_worker:       'Please fill in the worker name.',
        tools_alert_issue:        'Please choose the Issue Type.',
        tools_alert_period:       'Please choose the Repayment Period.',
        tools_alert_remark:       'Please fill in the Remark for Others.',
        tools_baki:               'Balance',
        tools_over_baki:          'quantity more than balance',
        tools_alert_qty:          'Please fill in the quantity for each tool.',
        toolsrecord_col_worker:   'Worker Name',
        toolsrecord_table_title:  'TOOLS RECORD',
        /* Dashboard — Seedling Planting Chart */
        dash_seedling_plant_title:  '🌱 Field Planting',
        dash_seedling_plant_sub:    'Monthly planting vs cumulative — Oil Palm Seedling Out transactions',
        dash_seedling_plant_empty:  'No seedling planting records yet.',
        dash_seedling_monthly:      'Monthly',
        dash_seedling_cumulative:   'Cumulative',
        dash_seedling_yaxis:        'Seedlings',
        /* Dashboard — Email & Comments */
        dash_email_btn:           'Email',
        dash_comment_btn:         'Comments',
        dash_email_modal_title:   'Email Dashboard',
        dash_email_to_label:      'Send To (Managers)',
        dash_email_msg_label:     'Message (optional)',
        dash_email_note:          'This will open your email app with the dashboard link pre-filled.',
        dash_email_cancel:        'Cancel',
        dash_email_send:          'Send Email',
        dash_comment_title:       'Comments',
        dash_comment_empty:       'No comments yet.',
        dash_comment_submit:      'Post Comment',
        dash_comment_placeholder: 'Write a comment…',
    },

    ms: {
        /* Sidebar */
        app_subtitle:        'Sistem Pengurusan Stok Ladang',
        nav_dashboard:       '📊 Papan Hitam',
        nav_items:           '📦 Fail Item',
        nav_transactions:    '🔄 Rekod Stok',
        nav_summary:         '📑 Transaksi Stok',
        nav_ledger:          '📒 Ringkasan Stok',
        nav_locations:       '📍 Kawasan Lokasi',
        nav_manuring:        '🌱 Program Pembajaan',
        nav_roundprogress:   '📈 Pengeluaran Baja',
        sb_lbl_dashboard:    'Papan Pemuka',
        sb_lbl_items:        'Fail Item',
        sb_lbl_transactions: 'Rekod Stok',
        sb_lbl_summary:      'Transaksi Stok',
        sb_lbl_ledger:       'Ringkasan Stok',
        tab_record_stock:    'Rekod Stok',
        tab_stock_transactions: 'Transaksi Stok',
        tab_stock_summary:   'Ringkasan Stok',
        sb_lbl_locations:    'Kawasan Lokasi',
        sb_lbl_manuring:     'Program Pembajaan',
        sb_lbl_roundprogress:'Pengeluaran Baja',
        tab_fertilizer_issuance:  'Pengeluaran Baja',
        tab_maintenance_progress: 'Kemajuan Penyelenggaraan',
        tab_chemical_usage:       'Penggunaan Racun',
        tab_fert_issuance_rec:    'Rekod Pengeluaran Baja',
        tab_chem_issuance_rec:    'Rekod Pengeluaran Racun',
        tab_planting_rec:         'Rekod Penanaman Bibit',
        sb_lbl_fieldmaint:   'Program Penyelenggaraan',
        sb_lbl_maintprogress:'Kemajuan Penyelenggaraan',
        sb_lbl_chemusage:    'Penggunaan Racun',
        sb_lbl_useradmin:    'Pengurusan Pengguna',
        sb_lbl_settings:     'Tetapan',
        nav_livestock:       'Senarai Stok Semasa',
        lang_label:          'Bahasa / Language',
        logged_in_as:        'Log masuk sebagai:',
        /* Dashboard */
        dash_total_items:    'Jumlah Jenis Item',
        dash_low_stock:      'Amaran Stok Rendah (Racun)',
        dash_monthly_usage:  'Penggunaan Bulanan (Keluar)',
        dash_recent_txn:     'Transaksi Terkini',
        /* Shared column headers */
        col_date:            'Tarikh',
        col_item:            'Item',
        col_item_name:       'Nama Item',
        col_category:        'Kategori',
        col_type:            'Jenis',
        col_qty:             'Kuantiti',
        col_qty_in:          'Kuantiti Masuk',
        col_qty_out:         'Kuantiti Keluar',
        col_on_hand:         'Stok Semasa',
        col_unit:            'Unit',
        col_status:          'Status',
        col_location:        'Lokasi',
        col_ref:             'Ref / No. DO',
        col_remarks:         'Catatan',
        col_balance:         'Baki',
        col_user:            'Pengguna',
        col_notes:           'Catatan',
        txn_lbl_notes:       'Catatan',
        txn_notes_ph:        'cth. No. DO, pembekal, sebab pelarasan',
        txt_optional:        '(Pilihan)',
        col_action:          'Tindakan',
        col_min_threshold:   'Had Minimum',
        col_round:           'Pusingan',
        col_detail:          'Butiran',
        ledger_lbl_year:     'Tahun',
        sum_lbl_qty_in:      'Jum Masuk',
        sum_lbl_qty_out:     'Jum Keluar',
        btn_view:            '🖼 Lihat',
        btn_edit:            '✏️ Sunting',
        btn_delete:          '🗑 Padam',
        col_block:           'Blok',
        col_budgeted:        'Keperluan Baja (Bajet)',
        col_total_applied:   'Jumlah Digunakan',
        col_pct_applied:     '% Digunakan',
        col_qty_applied:     'Kuantiti Digunakan',
        /* Item File */
        items_add_title:     'Tambah Item Baru',
        items_lbl_name:      'Nama Item',
        items_lbl_threshold: 'Had Minimum',
        items_threshold_hint:'⚠️ Had Minimum hanya terpakai untuk <b>Racun</b>. Baja & Anak Pokok mengabaikan nilai ini.',
        items_existing_title:'Item Sedia Ada',
        btn_save_item:       'Simpan Item',
        /* Categories / options */
        lbl_balance:         'Baki tersedia:',
        select_category:     '-- Pilih Kategori --',
        select_item:         '-- Pilih Item --',
        select_type:         '-- Pilih Jenis --',
        select_round:        '-- Pilih Pusingan Pembajaan --',
        txn_no_rounds_defined: '⚠️ Tiada pusingan ditakrifkan untuk baja ini - tambah dalam Program Pembajaan',
        select_fertilizer:   '-- Pilih Baja --',
        opt_all:             'Semua',
        opt_none_storage:    'Tiada/Stor',
        cat_fertilizer:      'Baja',
        cat_chemical:        'Racun',
        cat_seedling:        'Anak Pokok Sawit',
        /* Estate Hub */
        hub_welcome_lbl:     'Selamat Datang',
        hub_dashboard:       'Papan Hitam',
        hub_dash_sub:        'Gambaran &amp; carta stok',
        home_title:              'Sistem Pengurusan Stok Ladang',
        home_subtitle:           'Pilih modul untuk memulakan',
        top_home_btn:            'Laman Utama',
        home_card_dashboard:     'Papan Hitam',
        home_card_stock_records: 'Rekod Stok',
        home_card_field_ops:     'Operasi Ladang',
        home_card_reports:       'Laporan',
        home_card_rainfall:      'Hujan',
        home_card_settings:      'Tetapan',
        home_card_user_mgmt:     'Pengurusan Pengguna',
        hub_record_stock:    'Rekod Stok',
        hub_add_rainfall:    'Tambah Transaksi Hujan',
        hub_ops_line1:       'Anak Pokok',
        hub_ops_line2:       'Sawit',
        hub_summary:         'Transaksi Stok',
        hub_view_report:     'Lihat Laporan',
        /* Mobile bottom nav */
        mrec_tab_fert:       '📋 Baja',
        mrec_tab_chem:       '⚗️ Racun',
        mrec_tab_plant:      '🌱 Bibit Sawit',
        view_only_banner:    '&#128065; Anda mempunyai akses <b>Lihat Sahaja</b> untuk bahagian ini. Penyuntingan dinyahaktifkan.',
        /* Stock Transaction */
        txn_form_title:      'Rekod Pergerakan Stok',
        txn_lbl_type:        'Jenis Transaksi',
        txn_lbl_round:       'Pusingan Pembajaan',
        txn_breakdown_label: 'Pecahan Penggunaan (mengikut Blok)',
        txn_col_location_block: 'Lokasi (Blok)',
        txn_breakdown_hint:  '📝 Tambah baris untuk setiap blok yang menerima stok. Setiap baris mencipta rekod transaksi berasingan dengan Item, Tarikh, Ref, dan Pusingan yang sama.',
        txn_round_hint:      '🌱 Diperlukan semasa mengeluarkan baja untuk kerja lapangan. Pastikan <b>Lokasi</b> di atas ditetapkan kepada blok sasaran (bukan Stor). Tentukan pusingan di halaman <b>Program Pembajaan</b>.',
        txn_round_in_hint:   '📦 Pilihan — kaitkan resit ini dengan Pusingan Pembajaan supaya ia muncul dengan betul dalam Rekod Penaburan Baja.',
        txn_lbl_maint_round: '🔧 Pusingan Penyelenggaraan',
        select_none_na:      '-- Tiada / Tidak Berkenaan --',
        select_maint_round:  '-- Pilih Pusingan Penyelenggaraan --',
        txn_maint_round_hint:'🔧 Kaitkan transaksi Keluar ini dengan Pusingan Penyelenggaraan jika berkenaan. Tentukan pusingan di halaman <b>Program Penyelenggaraan</b>.',
        txn_lbl_picture:     'Gambar Sokongan',
        txn_picture_hint:    '(Pilihan — gambar nota penghantaran, DO, atau tapak)',
        photo_tap_hint:      'Ketik untuk pilih gambar',
        photo_src_title:     'Pilih Sumber Gambar',
        photo_src_library:   'Galeri Foto',
        photo_src_camera:    'Ambil Gambar',
        photo_src_file:      'Pilih Fail',
        photo_tap_hint_multi:'Ketik untuk tambah gambar (maksimum 5)',
        photo_max:           'Maksimum 5 gambar sahaja.',
        photo_count:         'gambar',
        hub_anak_sawit:          'Anak Sawit',
        hub_peralatan:           'Peralatan',
        mobile_lbl_baki_stok:    'Baki Stok',
        mobile_lbl_transaksi:    'Transaksi',
        mobile_lbl_rekod:        'Rekod',
        mobile_rf_header_short:  'Hujan',
        hub_hujan_sub:           'Rekod & laporan hujan',
        mobile_rf_header:        '🌧️ Hujan',
        mobile_rf_card_rekod:    'Rekod Hujan',
        mobile_rf_card_transaksi:'Transaksi Hujan',
        mobile_rf_card_bulanan:  'Rekod Hujan Bulanan',
        mobile_rf_form_add:      'Tambah Rekod Hujan',
        mobile_rf_form_edit:     'Edit Rekod Hujan',
        mobile_no_items:         'Tiada item.',
        mobile_no_transaksi:     'Tiada transaksi.',
        mobile_baki_setakat:     'Baki stok setakat',
        mobile_rekod_anak_sawit: 'Rekod Penanaman Lapangan',
        mobile_rekod_peralatan:  'Rekod Peralatan',
        mobile_jumlah_masuk:     'Jumlah Masuk',
        mobile_jumlah_keluar:    'Jumlah Keluar',
        mobile_rf_alert_no_date: 'Sila pilih tarikh.',
        mobile_rf_alert_invalid_mm: 'Sila masukkan jumlah hujan yang sah.',
        mobile_edit_txn_title:   '✏️ Edit Transaksi',
        mobile_cannot_undo:      'Tindakan ini tidak boleh dibatalkan.',
        mobile_rf_duplicate:     'Rekod hujan untuk {date} sudah wujud. Sila edit rekod yang sedia ada.',
        txn_lbl_issuance_by_block: 'Pengeluaran Mengikut Blok',
        txn_btn_add_block:   '+ Tambah Blok',
        lbl_quantity:        'Kuantiti',
        btn_remove_row:      '✕ Buang',
        opt_all_years:       'Semua Tahun',
        btn_upload_photo:    '🖼️ Muat Naik Gambar',
        btn_take_photo:      '📷 Ambil Gambar',
        btn_remove:          '✖ Buang',
        txn_type_in:         'Masuk',
        txn_type_out:        'Keluar',
        txn_type_adj:        'Pelarasan',
        btn_save_txn:        'Simpan Transaksi',
        btn_add_row:         '+ Tambah Baris',
        alert_select_item:        'Sila pilih item yang sah.',
        alert_add_row:            'Sila tambah sekurang-kurangnya satu baris Pecahan Penggunaan.',
        alert_row_qty:            'Setiap baris mesti mempunyai Kuantiti lebih daripada 0.',
        alert_row_block:          'Setiap baris mesti mempunyai Blok yang dipilih (bukan Stor) untuk baja Keluar.',
        alert_txn_saved:          'Transaksi berjaya direkodkan.',
        alert_txn_updated:        'Transaksi berjaya dikemaskini.',
        alert_txn_saved_multi:    'baris transaksi berjaya direkodkan.',
        alert_qty_required:       'Sila masukkan Kuantiti lebih daripada 0.',
        alert_qty_required_adj:   'Sila masukkan Kuantiti.',
        alert_no_data_export:     'Tiada data untuk dieksport.',
        alert_delete_txn:         'Padam transaksi ini?',
        alert_select_estate:      'Sila pilih Estet sebelum menyimpan data.',
        alert_no_permission:      'Anda tidak mempunyai kebenaran untuk mengakses bahagian ini.',
        avatar_my_profile:        'Profil Saya',
        avatar_change_pw:         'Tukar Kata Laluan',
        avatar_log_out:           'Log Keluar',
        /* Dashboard - Progress Trackers */
        dash_bal_fertilizer:         '🌿 Baki Baja',
        dash_bal_fertilizer_sub:     'Stok semasa mengikut item',
        dash_bal_chemicals:          '⚗️ Baki Racun',
        dash_bal_chemicals_sub:      'Stok semasa mengikut item',
        dash_bal_seedlings:          '🌱 Baki Bibit Sawit',
        dash_bal_seedlings_sub:      'Stok semasa mengikut item',
        dash_as_at_label:            'Tarikh Sehingga',
        dash_filter_note:            'Menunjukkan baki stok sehingga tarikh yang dipilih',
        dash_manuring_tracker_title: '🌾 Pengeluaran Baja Ikut Pusingan',
        dash_maint_tracker_title:    '🔧 Kemajuan Penyelenggaraan',
        dash_chem_tracker_title:     '⚗️ Penjejak Penggunaan Racun',
        dash_chem_tracker_subtitle:  'Penggunaan per Ha vs Dos Maksimum — mengikut Pusingan Penyelenggaraan',
        dash_lbl_year:                'Tahun:',
        dash_lbl_tracking_year:       'Tahun Penjejakan: ',
        months_short: ['Jan','Feb','Mac','Apr','Mei','Jun','Jul','Ogo','Sep','Okt','Nov','Dis'],
        months_full:  ['Januari','Februari','Mac','April','Mei','Jun','Julai','Ogos','September','Oktober','November','Disember'],
        dash_no_manuring_rounds:      'Tiada pusingan pembajaan dijumpai. Tambah pusingan dalam bahagian Program Pembajaan.',
        dash_no_maint_rounds:         'Tiada pusingan penyelenggaraan dijumpai. Tambah pusingan dalam bahagian Program Penyelenggaraan.',
        dash_no_chem_usage:           'Tiada data penggunaan kimia lagi. Kaitkan transaksi kimia dengan pusingan penyelenggaraan.',
        dash_rainfall_chart_title:    '🌧️ Perbandingan Hujan',
        dash_rainfall_chart_subtitle: 'Hujan bulanan (mm) — tahun lepas vs tahun semasa',
        dash_no_rainfall_data:        'Tiada data hujan direkodkan lagi.',
        dash_no_target_set:           'Tiada sasaran ditetapkan',
        dash_lbl_target:              'Sasaran: ',
        dash_lbl_cumulative_progress: 'Kemajuan Kumulatif mengikut Bulan (',
        dash_lbl_no_data:             '  Tiada data',
        dash_lbl_applied:             '  Digunakan : ',
        dash_lbl_bags:                ' beg',
        dash_lbl_cumulative:          '  Kumulatif: ',
        dash_lbl_target_month:        '  ★ Bulan Sasaran',
        dash_lbl_this_month:          '  Bulan ini: ',
        dash_lbl_ha:                  ' Ha',
        dash_lbl_max_dosage:          'Dos maksimum: ',
        dash_no_dosage_limit:         'Tiada had dos',
        dash_lbl_exceeded:            '⚠ Melebihi Had',
        dash_lbl_within_limit:        '✓ Dalam Had',
        dash_lbl_usage:               '  Penggunaan: ',
        dash_lbl_max_short:           '  Maks  : ',
        dash_lbl_max_chart:           'Maks',
        /* Stock Transactions */
        summary_filters:     'Penapis',
        filter_date_from:    'Tarikh Dari',
        filter_date_to:      'Tarikh Hingga',
        btn_search:          'Cari',
        btn_apply_filters:   'Guna Penapis',
        btn_clear:           'Kosongkan',
        btn_export:          '⬇️ Eksport ke Excel',
        btn_print_pdf:       '🖨️ Cetak / PDF',
        /* Location Area */
        loc_add_title:       'Daftar Blok Baru',
        loc_lbl_name:        'Nama Blok',
        loc_lbl_area:        'Keluasan (Ha)',
        loc_lbl_palms:       'Bilangan Pokok Sawit',
        btn_save_loc:        'Simpan Lokasi',
        btn_cancel_edit:     'Batal Edit',
        btn_select_all:      '✔ Pilih Semua',
        btn_clear_all:       '✖ Kosongkan Semua',
        lbl_target_period:   'Tempoh Sasaran',
        loc_import_title:    'Import Lokasi dari Fail',
        loc_import_hint:     'Muat naik fail <b>CSV</b> atau <b>Excel (.xlsx)</b> dengan lajur: <code class="bg-green-100 px-1 rounded">Block Name</code>, <code class="bg-green-100 px-1 rounded">Area (Ha)</code>, <code class="bg-green-100 px-1 rounded">No. of Palm</code>. Nama blok yang sama akan dilangkau.',
        btn_choose_file:     '📂 Pilih Fail',
        no_file_selected:    'Tiada fail dipilih',
        btn_download_template: '⬇️ Muat Turun Templat',
        loc_registered_title:'Blok Berdaftar',
        loc_total_area:      'Jumlah Keluasan:',
        loc_total_palms:     'Jumlah Bilangan Pokok:',
        /* Manuring Program */
        manuring_subtitle:   'Tentukan pusingan pembajaan (cth. <i>Pusingan 1 - 2 kg MOP setiap pokok</i>). Apabila stok baja dikeluarkan (Keluar), pengguna mesti menghubungkannya kepada pusingan + blok.',
        manuring_add_title:  'Tambah Pusingan Pembajaan',
        manuring_lbl_round_name: 'Nama Pusingan',
        manuring_lbl_fertilizer: 'Baja',
        manuring_lbl_kg_palm:'kg setiap Pokok',
        manuring_kg_hint:    'Digunakan untuk mengira Keperluan Baja (Bajet): <b>(Bilangan Pokok × kg/pokok) ÷ Kuantiti/Unit baja</b>. Tetapkan Kuantiti/Unit baja dalam Fail Item.',
        manuring_lbl_notes:  'Nota',
        btn_save_round:      'Simpan Pusingan',
        manuring_defined_title: 'Pusingan Pembajaan Ditetapkan',
        manuring_history_title: 'Sejarah Penggunaan Baja',
        manuring_history_hint:  'Jana automatik daripada transaksi "Keluar" baja yang dikaitkan dengan pusingan.',
        /* Manuring Progress */
        progress_subtitle:   'Jejak kemajuan penggunaan baja merentas pusingan pembajaan dan blok. Bandingkan kuantiti sebenar yang digunakan berbanding keperluan baja yang dibajetkan.',
        /* Edit Modal */
        modal_edit_title:    '✏️ Edit Transaksi',
        btn_save_changes:    'Simpan Perubahan',
        btn_cancel:          'Batal',
        btn_save:            'Simpan',
        btn_close:           'Tutup',
        profile_lbl_userid:  'ID Pengguna',
        profile_lbl_role:    'Peranan',
        cp_lbl_current:      'Kata Laluan Semasa',
        cp_lbl_new:          'Kata Laluan Baru',
        cp_lbl_confirm:      'Sahkan Kata Laluan Baru',
        cp_ph_current:       'Masukkan kata laluan semasa',
        cp_ph_new:           'Min 6 aksara',
        cp_ph_confirm:       'Masukkan semula kata laluan baru',
        /* Dashboard Chart */
        dash_chart_title:    'Carta Tahap Stok',
        chart_legend_low:    '⚠️ Stok Rendah',
        chart_empty:         'Tiada data stok untuk dipaparkan.',
        loading_data:        'Memuatkan data…',
        chart_ok:            'OK',
        chart_sub_fertilizer:'Kuantiti stok semasa untuk semua item baja',
        chart_sub_chemical:  'Kuantiti stok semasa untuk semua item bahan kimia — bar merah menunjukkan stok rendah',
        chart_sub_seedling:  'Kuantiti stok semasa untuk anak pokok sawit',

        /* Maintenance Program (fieldmaint) */
        nav_fieldmaint:      '🔧 Program Penyelenggaraan',
        nav_maintprogress:   '📊 Kemajuan Penyelenggaraan',
        nav_useradmin:       '👤 Pengurusan Pengguna',
        nav_chemusage:       '⚗️ Penggunaan Racun',
        page_chemusage:      '⚗️ Penggunaan Racun',
        page_chemusage_sub:  'Lihat penggunaan kimia per hektar mengikut pusingan dan blok. Uruskan definisi bahan aktif dan kadar dos maksimum.',
        page_fieldmaint:     '🔧 Program Penyelenggaraan',
        page_maintprogress:  '📊 Kemajuan Penyelenggaraan',
        page_useradmin:      '👤 Pengurusan Pengguna',
        page_fieldmaint_sub: 'Tentukan pusingan penyelenggaraan untuk aktiviti ladang. Setiap pusingan menentukan blok terlibat dan nota berkaitan.',
        page_maintprogress_sub: 'Jejak kemajuan penyelenggaraan padang mengikut pusingan dan blok. Rekod kawasan penyelenggaraan yang dituntut dan pantau penyiapan berbanding liputan blok yang dirancang.',
        fm_form_title:       'Tambah Pusingan Penyelenggaraan',
        fm_defined_title:    'Pusingan Penyelenggaraan Ditetapkan',
        fm_col_round_name:   'Nama Pusingan',
        fm_col_blocks:       'Blok Terlibat',
        fm_col_notes:        'Nota',
        fm_col_created:      'Tarikh Dicipta',
        fm_col_transactions: 'Transaksi',
        fm_lbl_round_name:   'Nama Pusingan',
        fm_lbl_maint_type:   'Jenis Penyelenggaraan',
        fm_lbl_blocks:       'Blok Terlibat',
        fm_lbl_notes:        'Nota',
        fm_btn_save:         'Simpan Pusingan',

        /* Manuring Progress (roundprogress) */
        rp_title_a:          'a) Pengeluaran Baja Mengikut Pusingan',
        rp_title_b:          'b) Pengeluaran Baja Mengikut Blok',
        rp_col_fertilizer:   'Baja',
        rp_col_total_applied:'Jumlah Digunakan',
        rp_col_budgeted:     'Keperluan (Bajet)',
        rp_col_pct_applied:  '% Digunakan',
        rp_col_applied_bags: 'Digunakan (beg)',
        rp_col_budgeted_bags:'Keperluan (beg)',

        /* Maintenance Progress & Chemical (maintprogress) */
        mp_title_a:          'a) Kemajuan Penyelenggaraan Mengikut Pusingan',
        mp_title_b:          'b) Kemajuan Penyelenggaraan Mengikut Blok',
        mp_title_c:          'a) Penggunaan Racun per HA Mengikut Pusingan',
        mp_title_d:          'b) Penggunaan Racun per HA Mengikut Blok',
        mp_form_title:       '➕ Tambah Tuntutan Penyelenggaraan',
        mp_lbl_round:        'Pusingan Penyelenggaraan',
        mp_lbl_block:        'Blok',
        mp_lbl_area:         'Kawasan Penyelenggaraan Dituntut (Ha)',
        mp_lbl_month:        'Bulan Tuntutan',
        mp_lbl_maint_type:   'Jenis Penyelenggaraan',
        mp_btn_save:         'Simpan Tuntutan',
        mp_col_total_area:   'Jumlah Kawasan Blok (Ha)',
        mp_col_claimed:      'Jumlah Dituntut (Ha)',
        mp_col_claimed_area: 'Kawasan Dituntut (Ha)',
        mp_n_claims:         '{n} tuntutan',
        mp_col_month_claim:  'Bulan Tuntutan',
        mp_col_block_area:   'Kawasan Blok (Ha)',
        mp_col_pct:          '% Kemajuan',
        mp_col_total_qty:    'Jumlah Kuantiti Digunakan',
        mp_col_usage_ha:     'Penggunaan / Ha',
        col_date_month:      'Bulan',

        /* Chemical Ingredient Setup */
        ci_form_title:       '🧪 Persediaan Bahan Aktif Racun',
        ci_lbl_name:         'Bahan Aktif',
        ci_lbl_item:         'Item Racun Dikaitkan',
        ci_lbl_unit:         'Unit',
        ci_lbl_dosage:       'Kadar Dos Maksimum (pilihan)',
        ci_lbl_density:      'Ketumpatan (kg per Liter) (pilihan — hanya diperlukan untuk menukar g/kg ⇄ Liter/ml)',
        ci_density_hint:     'Stok yang direkod dalam gram/kg hanya boleh dipaparkan sebagai Liter/Ha jika anda masukkan ketumpatan bahan kimia di sini (semak label produk atau helaian data keselamatan). Biarkan kosong jika unit stok dan unit dos sudah jenis yang sama (cth. kedua-duanya isipadu, atau kedua-duanya berat).',
        ci_btn_save:         'Simpan Bahan Aktif',
        ci_col_chemical:     'Nama Racun',
        ci_col_max_dosage:   'Dos Maks / Ha',
        /* Fertilizer Application Record (fertrecord) */
        sb_lbl_fertrecord:        'Rekod Pengeluaran Baja',
        nav_fertrecord:           '📋 Rekod Pengeluaran Baja',
        page_fertrecord:          '📋 Rekod Pengeluaran Baja',
        page_fertrecord_sub:      'Transaksi baja harian mengikut blok dan pusingan pembajaan — jejak kuantiti masuk, keluar, dan baki terkini bagi setiap baja.',
        fr_lbl_round:             'Pusingan Pembajaan',
        fr_lbl_from:              'Tarikh Dari',
        fr_lbl_to:                'Tarikh Hingga',
        fr_select_round:          '-- Pilih Pusingan --',
        fr_col_qty_in:            'Kuantiti Masuk',
        fr_col_qty_out:           'Kuantiti Keluar',
        fr_col_total_out:         'Jumlah Kuantiti Keluar',
        fr_row_applied:           'Jumlah Digunakan',
        fr_row_budgeted:          'Baja Yang Diperlukan (Bajet)',
        fr_row_pct:               '% Digunakan',
        fr_lbl_kgperpalm:         'kg Setiap Pokok',
        fr_status_completed:      'Selesai',
        fr_select_round_prompt:   'Sila pilih Pusingan Pembajaan di atas untuk melihat laporan penaburan baja.',
        fr_bring_forward:         'Baki Bawa Ke Hadapan',
        fr_no_data:               'Tiada rekod baja ditemui untuk penapis yang dipilih.',
        /* Chemical Application Record (chemrecord) */
        sb_lbl_chemrecord:        'Rekod Penggunaan Racun',
        nav_chemrecord:           '⚗️ Rekod Penggunaan Racun',
        page_chemrecord:          '⚗️ Rekod Penggunaan Racun',
        page_chemrecord_sub:      'Transaksi racun harian mengikut blok — jejak kuantiti masuk, keluar, dan baki berjalan bagi setiap bahan racun.',
        cr_lbl_item:              'Item Racun',
        cr_select_item:           '-- Pilih Item Racun --',
        cr_select_item_prompt:    'Sila pilih Item Racun di atas untuk melihat rekod penggunaan.',
        /* Field Planting Record (plantrecord) */
        sb_lbl_plantrecord:       'Rekod Penanaman Bibit',
        nav_plantrecord:          '🌱 Rekod Penanaman Bibit',
        page_plantrecord:         '🌱 Rekod Penanaman Bibit',
        page_plantrecord_sub:     'Transaksi bibit harian mengikut blok — jejak kuantiti masuk, keluar, dan baki berjalan bagi setiap item bibit.',
        pr_lbl_item:              'Item Bibit',
        pr_select_item:           '-- Pilih Item Bibit --',
        pr_select_item_prompt:    'Sila pilih Item Bibit di atas untuk melihat rekod penanaman.',
        pr_col_penerimaan:        'Kuantiti Masuk',
        pr_col_pengeluaran:       'Kuantiti Keluar',
        pr_col_jumlah:            'Jumlah Kuantiti Keluar',
        pr_no_data:               'Tiada rekod penanaman ditemui untuk penapis yang dipilih.',
        /* FFB Production Record (ffbrecord) */
        sb_lbl_ffbrecord:         'Pengeluaran FFB',
        tab_ffb_record:           'Pengeluaran FFB',
        page_ffbrecord:           '🌴 Rekod Pengeluaran FFB',
        page_ffbrecord_sub:       'Rekod pengeluaran FFB bulanan, bilangan pemotong dan gred FFB. Angka yang disimpan di sini dihubungkan terus ke carta Laporan Pengurusan.',
        ffb_lbl_year:             'Tahun',
        ffb_tbl_title:            'Data FFB Bulanan',
        ffb_col_ffb_mt:           'FFB (MT)',
        ffb_col_harvesters:       'Pemotong',
        ffb_col_grading:          'Penilaian (%)',
        ffb_col_yield:            'Hasil / Ha (MT)',
        /* Rainfall */
        sb_section_rainfall:      'Hujan',
        sb_lbl_rainfall:          'Transaksi Hujan',
        sb_lbl_rainfallreport:    'Rekod Hujan Bulanan',
        tab_rainfall_txns:        'Transaksi Hujan',
        tab_rainfall_report:      'Rekod Hujan Bulanan',
        tab_rainfall_summary:     'Rekod Hujan Tahunan',
        nav_rainfall:             '🌧️ Transaksi Hujan',
        page_rainfallsummary:     '📊 Rekod Hujan Tahunan',
        page_rainfallsummary_sub: 'Jumlah bulanan tahunan dengan varians tahun ke tahun.',
        rf_sum_title:             'Rekod Hujan Tahunan',
        rf_sum_col_year:          'Tahun',
        rf_sum_col_desc:          'Keterangan',
        rf_sum_col_total:         'Jumlah',
        rf_sum_desc:              'Hujan (mm)',
        rf_sum_variance:          'Varians Hujan (mm)',
        page_rainfall:            '🌧️ Transaksi Hujan',
        page_rainfallreport:      '📊 Rekod Hujan Bulanan',
        page_rainfallreport_sub:  'Ringkasan hujan bulanan mengikut hari bagi tahun yang dipilih.',
        rf_rpt_year_lbl:          'Tahun',
        rf_rpt_title:             'HUJAN BULANAN (MM) BAGI TAHUN',
        rf_rpt_total:             'JUMLAH',
        rf_rpt_total_row:         'JUMLAH',
        page_rainfall_sub:        'Rekod bacaan hujan harian dengan tarikh, jumlah (mm), dan gambar pilihan.',
        rf_add_title:             'Tambah Transaksi Hujan',
        rf_edit_title:            'Edit Transaksi Hujan',
        rf_lbl_date:              'Tarikh',
        rf_lbl_mm:                'Hujan (mm)',
        rf_lbl_photo:             'Gambar (pilihan)',
        rf_btn_upload:            'Muat Naik Gambar',
        rf_btn_camera:            'Ambil Gambar',
        rf_btn_add:               'Tambah Transaksi Hujan',
        rf_btn_clear_photo:       'Padam Gambar',
        rf_btn_save:              'Simpan Transaksi',
        rf_table_title:           'Transaksi Hujan',
        rf_col_date:              'Tarikh',
        rf_col_mm:                'Hujan (mm)',
        rf_col_photo:             'Gambar',
        rf_col_action:            'Tindakan',
        rf_no_data:               'Tiada rekod hujan lagi.',
        rf_saved_ok:              'Transaksi hujan berjaya disimpan!',

        /* Tools module */
        sb_section_tools:         'Peralatan',
        sb_lbl_tools:             'Transaksi Peralatan',
        sb_lbl_toolsrecord:       'Rekod Peralatan',
        home_card_tools:          'Peralatan',
        mobile_preview_back:      'Kembali ke Laman Web',
        sb_section_mgmtreport:    'Laporan Pengurusan',
        sb_lbl_mgmtreport:        'Laporan Pengurusan',
        home_card_mgmtreport:     'Laporan Pengurusan',
        page_mgmtreport:          '📊 Laporan Pengurusan',
        page_mgmtreport_sub:      'Penilaian prestasi ladang, bulan demi bulan.',
        mgmtreport_print:         'Cetak / PDF',
        mgmtreport_month:         'Bulan laporan',
        mgmtreport_back:          'Plantation Operation',
        gw_company_nomatch:       'Tiada ladang di sini sepadan dengan syarikat Intranet "{c}". Pilih ladang di atas, atau tetapkan nama ladang yang tepat di Intranet Admin, Master Manage, Connector.',
        gw_company_ambiguous:     'Syarikat Intranet "{c}" boleh sepadan dengan beberapa ladang ({e}). Pilih ladang di atas, atau tetapkan nama ladang yang tepat di Intranet Admin, Master Manage, Connector.',
        mgmtreport_input:         'Masukkan angka',
        mgmtreport_input_title:   'Angka bulanan',
        mgmtreport_f_ffb:         'Hasil FFB (MT)',
        mgmtreport_f_grading:     'Grading Buah (%)',
        mgmtreport_f_harvesters:  'Jumlah Penombak (orang)',
        mgmtreport_f_notes:       'Catatan',
        mgmtreport_cancel:        'Batal',
        mgmtreport_save:          'Simpan',
        mgmtreport_pending:       'Menunggu input',
        mgmtreport_month_required:'Pilih bulan dahulu.',
        mgmtreport_bad_number:    'Sila semak angka.',
        mgmtreport_save_failed:   'Tidak dapat simpan. Jadual port_mgmt_monthly sudah dibuat?',
        mgmtreport_pick_estate:   'Pilih ladang di bahagian atas dahulu.',
        mgmtreport_sample:        'Angka pada helaian ini ditaip daripada laporan bercetak. Guna "Masukkan angka" untuk mengisi angka bulanan sebenar.',
        mgmtreport_nodata:        'Belum ada angka untuk ladang dan bulan ini. Guna "Masukkan angka" untuk mengisi angka bulanan.',
        page_tools:               '🔧 Transaksi Peralatan',
        page_tools_sub:           'Rekod peralatan yang dikeluarkan dan diterima di stor.',
        page_toolsrecord:         '📋 Rekod Peralatan',
        page_toolsrecord_sub:     'Lihat rekod pengeluaran peralatan mengikut nama pekerja.',
        page_tools_rec_heading:   '📋 Rekod Peralatan',
        page_tools_rec_sub:       'Lihat rekod pengeluaran peralatan mengikut nama pekerja.',
        tab_tools_txn:            '📋 Transaksi Peralatan',
        tab_tools_rec:            '📊 Rekod Peralatan',
        tools_stock_balance:      'Baki Stok Semasa',
        tools_txn_title:          'Transaksi Peralatan',
        tools_btn_add:            '+ Tambah Transaksi',
        tools_type_in:            'Masuk Stor',
        tools_type_out:           'Keluar Stor',
        tools_no_txn:             'Tiada transaksi peralatan lagi.',
        tools_form_add_title:     'Tambah Transaksi Peralatan',
        tools_form_edit_title:    'Edit Transaksi Peralatan',
        tools_saved_ok:           'Transaksi peralatan berjaya disimpan!',
        toolsrecord_title:        'Pengeluaran Mengikut Pekerja',
        tools_no_record:          'Tiada rekod peralatan lagi.',
        opt_all_workers:          'Semua Pekerja',
        cat_tools:                'Peralatan',
        col_worker:               'Pekerja',
        tools_lbl_items:          'Jenis Peralatan',
        tools_lbl_items_hint:     'Pilih peralatan dan isi kuantiti',
        tools_add_item:           '+ Tambah Barang',
        tools_add_worker:         '+ Tambah Pekerja',
        tools_worker_ph:          'Nama pekerja',
        tools_issue_type:         'Jenis Pengeluaran',
        tools_issue_free:         'Pekerja Baru — Percuma',
        tools_issue_free_sub:     'Subsidi syarikat',
        tools_issue_salary:       'Potongan Gaji',
        tools_issue_salary_sub:   'Dipotong daripada gaji pekerja',
        tools_repay:              'Tempoh Bayaran Balik',
        tools_month_1:            '1 bulan',
        tools_month_2:            '2 bulan',
        tools_month_3:            '3 bulan',
        tools_other:              'Lain-lain',
        tools_shared:             'Dikongsi oleh {n} pekerja — potongan dibahagi sama rata',
        tools_issue_remark:       'Catatan',
        tools_optional:           '(Pilihan)',
        tools_remark_ph:          'Contoh: potong mulai gaji Januari',
        tools_remark_required_hint: 'Wajib diisi untuk Lain-lain',
        tools_tag_free:           'Pekerja Baru · Percuma',
        tools_tag_salary:         'Potongan Gaji',
        tools_n_workers:          '{n} pekerja',
        tools_alert_worker:       'Sila isi nama pekerja.',
        tools_alert_issue:        'Sila pilih Jenis Pengeluaran.',
        tools_alert_period:       'Sila pilih Tempoh Bayaran Balik.',
        tools_alert_remark:       'Sila isi Catatan untuk Lain-lain.',
        tools_baki:               'Baki',
        tools_over_baki:          'kuantiti melebihi baki',
        tools_alert_qty:          'Sila isi kuantiti untuk setiap peralatan.',
        toolsrecord_col_worker:   'Nama Pengguna Pekerja',
        toolsrecord_table_title:  'REKOD PERALATAN',
        /* Dashboard — Seedling Planting Chart */
        dash_seedling_plant_title:  '🌱 Penanaman Anak Sawit',
        dash_seedling_plant_sub:    'Penanaman bulanan vs kumulatif — transaksi Keluar Anak Sawit',
        dash_seedling_plant_empty:  'Tiada rekod penanaman anak sawit lagi.',
        dash_seedling_monthly:      'Pencapaian',
        dash_seedling_cumulative:   'Pencapaian (Kumulatif)',
        dash_seedling_yaxis:        'Bibit',
        /* Dashboard — Email & Comments */
        dash_email_btn:           'E-mel',
        dash_comment_btn:         'Ulasan',
        dash_email_modal_title:   'E-mel Papan Pemuka',
        dash_email_to_label:      'Hantar Kepada (Pengurus)',
        dash_email_msg_label:     'Mesej (pilihan)',
        dash_email_note:          'Ini akan membuka aplikasi e-mel anda dengan pautan papan pemuka tersedia.',
        dash_email_cancel:        'Batal',
        dash_email_send:          'Hantar E-mel',
        dash_comment_title:       'Ulasan',
        dash_comment_empty:       'Tiada ulasan lagi.',
        dash_comment_submit:      'Hantar Ulasan',
        dash_comment_placeholder: 'Tulis ulasan…',
    }
};

// Current active language (default English)
let currentLang = 'en';

/**
 * Switch UI language to `lang` ('en' or 'ms').
 * Walks every [data-i18n] element and replaces its innerHTML with the
 * matching translation. Also updates the toggle button styles and the
 * page <title>. Persists the preference to localStorage.
 */
/** Set each sidebar nav button's title attribute from its current label
 *  text, so hovering an icon still shows its name once the sidebar is
 *  collapsed to icons-only. Called after every language switch. */
function refreshNavTooltips() {
    document.querySelectorAll('#sidebar .nav-item').forEach(btn => {
        const label = btn.querySelector('.sb-label');
        if (label) btn.title = label.textContent.trim();
    });
}

function setLang(lang) {
    if (!I18N[lang]) return;
    currentLang = lang;
    localStorage.setItem('opp_lang', lang);

    const dict = I18N[lang];

    // Translate every tagged element
    document.querySelectorAll('[data-i18n]').forEach(el => {
        const key = el.getAttribute('data-i18n');
        if (dict[key] !== undefined) {
            // Use innerHTML so tags like <b> and <i> render correctly
            el.innerHTML = dict[key];
        }
    });

    // Translate placeholder attributes
    document.querySelectorAll('[data-i18n-placeholder]').forEach(el => {
        const key = el.getAttribute('data-i18n-placeholder');
        if (dict[key] !== undefined) el.placeholder = dict[key];
    });

    // Update page title
    document.title = lang === 'ms'
        ? 'Ladang Sawit - Sistem Pengurusan Stok'
        : 'Oil Palm Plantation - Stock Management System';

    // Keep nav button tooltips (used when the sidebar is collapsed to icons
    // only) in sync with whichever language is currently active.
    refreshNavTooltips();

    // Re-render card-style date picker placeholders in the new language.
    refreshAllDateDisplays();

    // Highlight the active language button using inline styles
    var enBtn = document.getElementById('langEN');
    var msBtn = document.getElementById('langMS');
    if (enBtn) {
        enBtn.style.background = lang === 'en' ? '#fff' : 'transparent';
        enBtn.style.color      = lang === 'en' ? '#1B5E20' : 'rgba(255,255,255,0.75)';
    }
    if (msBtn) {
        msBtn.style.background = lang === 'ms' ? '#fff' : 'transparent';
        msBtn.style.color      = lang === 'ms' ? '#1B5E20' : 'rgba(255,255,255,0.75)';
    }
    // Sync top header language toggle
    var topEnBtn = document.getElementById('topLangEN');
    var topMsBtn = document.getElementById('topLangMS');
    if (topEnBtn) {
        topEnBtn.style.background = lang === 'en' ? '#2E7D32' : '#F0FDF4';
        topEnBtn.style.color      = lang === 'en' ? '#fff'    : '#2E7D32';
    }
    if (topMsBtn) {
        topMsBtn.style.background = lang === 'ms' ? '#2E7D32' : '#F0FDF4';
        topMsBtn.style.color      = lang === 'ms' ? '#fff'    : '#2E7D32';
    }

    // Re-render summary table so data-label attributes and action buttons
    // reflect the new language immediately.
    if (typeof renderSummary === 'function') renderSummary();

    // Re-render the Stock Ledger pivot table too — its Item/Detail/Month
    // header and Quantity In/Out/Balance row labels are built from the
    // I18N dict in JS, not [data-i18n] attributes, so they need an
    // explicit re-render on language switch like Stock Summary above.
    if (typeof renderLedger === 'function') renderLedger();

    // Repopulate JS-built dropdowns whose placeholder text comes from the
    // i18n dict (not data-i18n attributes) so they update on language switch.
    if (typeof populateLocationDropdowns === 'function') populateLocationDropdowns();
    if (typeof filterTxnItemsByCategory === 'function') filterTxnItemsByCategory();
    if (typeof updateManuringVisibility === 'function') updateManuringVisibility();

    // Re-render stock balance charts so the "Balance as at:" / "Stok setakat:"
    // footer label updates immediately when the language changes.
    if (typeof renderLiveStockChart === 'function') renderLiveStockChart();

    // Re-render dashboard tracker cards — month labels, card header text, and
    // chart tooltips are built from the i18n dict at render time, so they need
    // a full rebuild when the language changes.
    if (typeof renderManuringPctChart === 'function') renderManuringPctChart();
    if (typeof renderMaintPctTracker === 'function') renderMaintPctTracker();
    if (typeof renderChemUsageTracker === 'function') renderChemUsageTracker();
    if (typeof renderRainfallChart  === 'function') renderRainfallChart();
    if (typeof renderSeedlingPlantingChart === 'function') renderSeedlingPlantingChart();
    if (typeof renderRainfallReport  === 'function') renderRainfallReport();
    if (typeof renderRainfallSummary === 'function') renderRainfallSummary();
    if (typeof renderFertRecord === 'function') renderFertRecord();
    if (typeof renderChemRecord === 'function') renderChemRecord();
    if (typeof renderPlantRecord === 'function') renderPlantRecord();
    // Re-render tools tables only when the tools/toolsrecord section is currently active
    var toolsEl = document.getElementById('tools');
    var toolsRecEl = document.getElementById('toolsrecord');
    if (toolsRecEl && toolsRecEl.classList.contains('active')) {
        if (typeof renderToolsRecord === 'function') renderToolsRecord();
    } else if (toolsEl && toolsEl.classList.contains('active')) {
        var recPanel = document.getElementById('toolsTabRecPanel');
        if (recPanel && recPanel.style.display !== 'none') {
            if (typeof renderToolsRecord === 'function') renderToolsRecord();
        } else {
            if (typeof renderToolsTxns === 'function') renderToolsTxns();
            if (typeof renderToolsStockSummary === 'function') renderToolsStockSummary();
        }
    }
}
/* =================================================================
   AUTH SYSTEM
   - Super Admin: hardcoded, full access.
   - Normal Users: stored in Supabase table `port_users` (global, not
     estate-scoped) so any user can log in from any device. Passwords
     are SHA-256 hashed client-side before ever leaving the browser —
     only the hash is sent to / stored in Supabase.
   - A localStorage copy (`opp_auth_users`) is kept ONLY as an instant-
     render cache (so the User Management table isn't empty while the
     network request is in flight); it is never the source of truth.
   - Session persisted in sessionStorage so refresh keeps you logged in.
   ================================================================= */

// ── Constants ──────────────────────────────────────────────────────
const AUTH_KEYS = {
    users:   'opp_auth_users',   // local cache of users (array) — NOT source of truth
    session: 'opp_auth_session', // current session (object)
};
const USERS_TABLE = 'port_users';

// All permission-controlled navigable sections (useradmin is super-admin-only and excluded)
const ALL_SECTIONS = [
    // Overview
    { id: 'dashboard',       label: '📊 Dashboard',                  group: 'Overview' },
    // Stock
    { id: 'transactions',    label: '🔄 Record Stock',               group: 'Stock' },
    { id: 'summary',         label: '📑 Stock Transactions',         group: 'Stock' },
    { id: 'ledger',          label: '📒 Stock Summary',              group: 'Stock' },
    // Field Operations
    { id: 'roundprogress',   label: '📈 Fertilizer Issuance',        group: 'Field Operations' },
    { id: 'maintprogress',   label: '📊 Maintenance Progress',       group: 'Field Operations' },
    { id: 'chemusage',       label: '⚗️ Chemical Usage',             group: 'Field Operations' },
    // Reports
    { id: 'fertrecord',      label: '📋 Fertilizer Issuance Record', group: 'Reports' },
    { id: 'chemrecord',      label: '⚗️ Chemical Issuance Record',   group: 'Reports' },
    { id: 'plantrecord',     label: '🌱 Field Planting Record',      group: 'Reports' },
    // Tools
    { id: 'tools',           label: '🔧 Tools Transactions',         group: 'Tools' },
    { id: 'toolsrecord',     label: '📋 Tools Record',               group: 'Tools' },
];

// Sections shown in user management for Estate Users (mobile interface)
const ESTATE_SECTIONS = [
    { id: 'estate_baja',      label: '🌿 Baja (Fertilizer)',              group: 'Mobile Modules' },
    { id: 'estate_racun',     label: '⚗️ Racun (Chemical)',               group: 'Mobile Modules' },
    { id: 'estate_anak',      label: '🌱 Anak Sawit (Oil Palm Seedling)', group: 'Mobile Modules' },
    { id: 'mobile_rainfall',  label: '🌧️ Hujan (Rainfall)',              group: 'Mobile Modules' },
    { id: 'tools_mobile_cat', label: '🔧 Peralatan (Tools)',              group: 'Mobile Modules' },
];

// Module groupings for the new user management layout (HQ users)
const USER_MODULES = [
    { name: 'Dashboard',        icon: '🏠', iconBg: '#16a34a', sections: ['dashboard'] },
    { name: 'Stock Record',     icon: '📦', iconBg: '#0284c7', sections: ['transactions', 'summary', 'ledger'] },
    { name: 'Field Operations', icon: '🌿', iconBg: '#9333ea', sections: ['roundprogress', 'maintprogress', 'chemusage'] },
    { name: 'Reports',          icon: '📄', iconBg: '#3b82f6', sections: ['fertrecord', 'chemrecord', 'plantrecord'] },
    { name: 'Tools',            icon: '🔧', iconBg: '#f97316', sections: ['tools', 'toolsrecord'] },
];
// Module groupings for estate users (mobile)
const ESTATE_MODULES = [
    { name: 'Fertilizer',  icon: '🌿', iconBg: '#16a34a', sections: ['estate_baja'] },
    { name: 'Chemical',    icon: '⚗️', iconBg: '#8b5cf6', sections: ['estate_racun'] },
    { name: 'Oil Palm',    icon: '🌱', iconBg: '#22c55e', sections: ['estate_anak'] },
    { name: 'Rainfall',    icon: '🌧️', iconBg: '#f59e0b', sections: ['mobile_rainfall'] },
    { name: 'Tools',       icon: '🔧', iconBg: '#f97316', sections: ['tools_mobile_cat'] },
];
// Super Admin — identified by email; password is managed in Supabase Auth.
const SUPER_ADMIN = {
    email: 'hqadmin.puigroups@gmail.com',
    name:  'HQ Admin',
    role:  'superadmin',
};

// Convert a plain User ID to an internal key used for port_users lookup.
// Real email addresses (containing '@') are passed through unchanged.
function toAuthEmail(userId) {
    return userId.includes('@') ? userId : userId + '@psms.app';
}

// SHA-256 hex digest — used to store/verify passwords for non-SA users.
async function sha256Hex(str) {
    const buf = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(str));
    return Array.from(new Uint8Array(buf)).map(b => b.toString(16).padStart(2, '0')).join('');
}

// All account types available in the system.
// 'superadmin' = Super Admin — full access, no custom permissions needed.
// 'hq_user'    = HQ User — website interface, custom permissions.
// 'estate_user'= Estate User — mobile interface only, custom permissions.
const ROLES = [
    { value: 'superadmin',  label: 'Super Admin',  icon: '⭐', badgeClass: 'bg-purple-100 text-purple-800', fullLabel: 'Super Admin — full access to everything' },
    { value: 'admin',       label: 'Admin',        icon: '🛡️', badgeClass: 'bg-orange-100 text-orange-800', fullLabel: 'Admin — website interface, custom permissions, manages users of their companies' },
    { value: 'hq_user',     label: 'Intranet HQ User',icon: '🏢', badgeClass: 'bg-blue-100 text-blue-800',    fullLabel: 'Intranet HQ User — website interface, custom permissions' },
    { value: 'estate_user', label: 'Estate User',  icon: '🌿', badgeClass: 'bg-green-100 text-green-800',  fullLabel: 'Estate User — mobile interface only, custom permissions' },
];

function getRoleDef(roleValue) {
    return ROLES.find(r => r.value === roleValue) || { label: roleValue, icon: '👤', badgeClass: 'bg-gray-100 text-gray-700' };
}

function isEstateMobile(session) {
    return session && session.role === 'estate_user';
}


function stepTxnQty(delta) {
    var inp = document.getElementById('txnQty');
    if (!inp) return;
    var txnType = (document.getElementById('txnType') || {}).value;
    var step = parseFloat(inp.step) || 1;
    var val  = parseFloat(inp.value) || 0;
    var next = parseFloat((val + delta * step).toFixed(3));
    if (txnType !== 'Adj') next = Math.max(0, next);
    inp.value = next;
    updateTxnQtyConversion();
}

function resetTxnTypeBtns() {
    ['In','Out','Adj'].forEach(function(t) {
        var btn = document.getElementById('txnTypeBtn' + t);
        if (btn) { btn.style.borderColor='#E2E8F0'; btn.style.background='#F8FAFC'; btn.style.color='#374151'; }
    });
}

function selectTxnType(type) {
    var sel = document.getElementById('txnType');
    if (!sel) return;
    sel.value = type;
    sel.dispatchEvent(new Event('change'));
    var styles = { In: ['#16a34a','#DCFCE7','#166534'], Out: ['#dc2626','#FEE2E2','#991B1B'], Adj: ['#7c3aed','#EDE9FE','#5b21b6'] };
    ['In','Out','Adj'].forEach(function(t) {
        var btn = document.getElementById('txnTypeBtn' + t);
        if (!btn) return;
        var s = t === type ? styles[t] : null;
        btn.style.borderColor = s ? s[0] : '#E2E8F0';
        btn.style.background  = s ? s[1] : '#F8FAFC';
        btn.style.color       = s ? s[2] : '#374151';
    });
}

function selectEditTxnType(type) {
    var sel = document.getElementById('editTxnType');
    if (!sel) return;
    sel.value = type;
    sel.dispatchEvent(new Event('change'));
    var styles = { In: ['#16a34a','#DCFCE7','#166534'], Out: ['#dc2626','#FEE2E2','#991B1B'], Adj: ['#d97706','#FEF3C7','#92400E'] };
    ['In','Out','Adj'].forEach(function(t) {
        var btn = document.getElementById('editTxnTypeBtn' + t);
        if (!btn) return;
        var s = t === type ? styles[t] : null;
        btn.style.borderColor = s ? s[0] : '#E2E8F0';
        btn.style.background  = s ? s[1] : '#F8FAFC';
        btn.style.color       = s ? s[2] : '#374151';
    });
}

/* ── Photo source picker ───────────────────────────────────────── */
var _photoMenuTarget = null;
var _photoMenuPicking = false;
function showPhotoSelectMenu(target) {
    if (_photoMenuPicking) return; // the sheet's own press on the hidden photo input (it sits inside the photo box): don't reopen
    if (_photoPhotoSets[target] && _photoPhotoSets[target].length >= MAX_PHOTOS) { alert(_photoPhotoText('photo_max', 'You can attach up to 5 photos.')); return; }
    _photoMenuTarget = target;
    var menu = document.getElementById('photoSelectMenu');
    if (menu) menu.style.display = 'flex';
}
function hidePhotoSelectMenu(e) {
    if (e && e.target !== document.getElementById('photoSelectMenu')) return;
    document.getElementById('photoSelectMenu').style.display = 'none';
    _photoMenuTarget = null;
}
function triggerPhotoOption(option) {
    document.getElementById('photoSelectMenu').style.display = 'none';
    var prefix = _photoMenuTarget || 'txn';
    var inputId = option === 'camera' ? (prefix + 'PictureCamera') :
                  option === 'file'   ? (prefix + 'PictureFile')   :
                                        (prefix + 'Picture');
    var inp = document.getElementById(inputId);
    _photoMenuTarget = null;
    if (inp) { _photoMenuPicking = true; try { inp.click(); } finally { _photoMenuPicking = false; } }
}

/* ── Item balance display ──────────────────────────────────────── */
function updateTxnItemBalance() {
    var itemId = document.getElementById('txnItem').value;
    var balEl  = document.getElementById('txnItemBalance');
    if (!balEl) return;
    if (!itemId) { balEl.textContent = ''; return; }
    var item = (typeof items !== 'undefined' ? items : []).find(function(i) { return String(i.id) === String(itemId); });
    if (!item) { balEl.textContent = ''; return; }
    var txns = (typeof transactions !== 'undefined' ? transactions : []);
    var baseBalance = txns.filter(function(t) { return String(t.itemId) === String(itemId); })
        .reduce(function(acc, t) {
            var qty = parseFloat(t.qty) || 0;
            // In and Adj (opening balance / adjustment) add stock, Out takes it away — as in Balance Stock
            if (t.type === 'In' || t.type === 'Adj') return acc + qty;
            if (t.type === 'Out') return acc - qty;
            return acc;
        }, 0);
    var pkgUnit    = item.packageUnit;
    var qtyPerPkg  = parseFloat(item.qtyPerUnit) || 0;
    var dispQty, dispUnit;
    if (pkgUnit && qtyPerPkg > 0) {
        dispQty  = parseFloat((baseBalance / qtyPerPkg).toFixed(2));
        dispUnit = pkgUnit;
    } else {
        dispQty  = parseFloat(baseBalance.toFixed(2));
        dispUnit = item.baseUnit || item.unit || '';
    }
    var _d = I18N[currentLang] || I18N['en'];
    balEl.textContent = (_d.lbl_balance || 'Available stock:') + ' ' + dispQty + ' ' + dispUnit;
    balEl.style.color = dispQty < 0 ? '#DC2626' : '#16a34a';
}

/* ── Block row total ────────────────────────────────────────────── */
function updateTxnRowTotal() {
    var cards   = Array.from(document.querySelectorAll('#txnRowsBody .txn-row-card'));
    var totalEl = document.getElementById('txnRowsTotal');
    var valEl   = document.getElementById('txnRowsTotalVal');
    if (!totalEl || !valEl) return;
    if (cards.length === 0) { valEl.textContent = '—'; return; }
    var itemId = document.getElementById('txnItem').value;
    var item   = (typeof items !== 'undefined' ? items : []).find(function(i) { return String(i.id) === String(itemId); });
    var baseTotal = cards.reduce(function(acc, card) {
        var rawQty  = parseFloat(card.querySelector('.txn-row-qty').value) || 0;
        var unitEl  = card.querySelector('.txn-row-unit');
        var unitVal = unitEl ? unitEl.value : 'base';
        return acc + convertToBase(rawQty, unitVal, item);
    }, 0);
    var pkgUnit   = item && item.packageUnit;
    var qtyPerPkg = item && parseFloat(item.qtyPerUnit);
    var dispQty, dispUnit;
    // Follows the item's Default Input Unit (Package → MT / bags, else the base unit)
    if (pkgUnit && qtyPerPkg > 0 && item.defaultQtyUnit === 'package') {
        dispQty  = parseFloat((baseTotal / qtyPerPkg).toFixed(2));
        dispUnit = pkgUnit;
    } else {
        dispQty  = parseFloat(baseTotal.toFixed(2));
        dispUnit = (item && (item.baseUnit || item.unit)) || '—';
    }
    valEl.textContent = dispQty.toLocaleString('en-US', { maximumFractionDigits: 2 }) + ' ' + dispUnit;
    totalEl.style.display = 'flex';
}

/* ── Success banner ─────────────────────────────────────────────── */
function showTxnSuccessBanner(msg) {
    var existing = document.getElementById('txnSuccessBanner');
    if (existing) existing.remove();
    var banner = document.createElement('div');
    banner.id = 'txnSuccessBanner';
    banner.textContent = msg;
    banner.style.cssText = 'position:fixed;top:20px;left:50%;transform:translateX(-50%);background:#16a34a;color:#fff;font-family:Inter,sans-serif;font-size:15px;font-weight:700;padding:14px 28px;border-radius:14px;box-shadow:0 4px 20px rgba(22,163,74,.35);z-index:9999;pointer-events:none;transition:opacity .4s;';
    document.body.appendChild(banner);
    setTimeout(function() { banner.style.opacity = '0'; }, 2200);
    setTimeout(function() { if (banner.parentNode) banner.remove(); }, 2700);
}

function stepEditTxnQty(delta) {
    var inp = document.getElementById('editTxnQty');
    if (!inp) return;
    var step = parseFloat(inp.step) || 1;
    var val  = parseFloat(inp.value) || 0;
    var next = Math.max(0, parseFloat((val + delta * step).toFixed(3)));
    inp.value = next;
    updateEditTxnQtyConversion();
}

function updateEditTxnQtyConversion() {
    var txn    = transactions.find(function(x) { return String(x.id) === String(document.getElementById('editTxnId').value); });
    var item   = txn ? items.find(function(i) { return String(i.id) === String(txn.itemId); }) : null;
    var convEl = document.getElementById('editTxnQtyConversion');
    if (!convEl) return;
    if (!item || !item.packageUnit || !item.qtyPerUnit) { convEl.classList.add('hidden'); return; }
    var rawQty   = parseFloat(document.getElementById('editTxnQty').value) || 0;
    var unitType = (document.getElementById('editTxnQtyUnit') || {}).value || 'base';
    if (rawQty <= 0) { convEl.classList.add('hidden'); return; }
    var baseUnit = item.baseUnit || item.unit;
    var pkgUnit  = item.packageUnit;
    var factor   = parseFloat(item.qtyPerUnit) || 1;
    if (unitType === 'package') {
        convEl.textContent = '= ' + (rawQty * factor).toFixed(2) + ' ' + baseUnit;
    } else {
        convEl.textContent = '= ' + (factor > 0 ? rawQty / factor : 0).toFixed(2) + ' ' + pkgUnit;
    }
    convEl.classList.remove('hidden');
}

function toggleTxnPhotoMenu() {
    var menu = document.getElementById('txnPhotoMenu');
    if (menu) menu.style.display = menu.style.display === 'none' ? '' : 'none';
}

function closeTxnPhotoMenu() {
    var menu = document.getElementById('txnPhotoMenu');
    if (menu) menu.style.display = 'none';
}



// ── Helpers ────────────────────────────────────────────────────────
// Local cache only — instant render while Supabase request is pending.
function loadUsersCache()    { try { return JSON.parse(localStorage.getItem(AUTH_KEYS.users)) || []; } catch (_e) { return []; } }
function saveUsersCache(u)   { localStorage.setItem(AUTH_KEYS.users, JSON.stringify(u)); }
function loadSession()       { try { return JSON.parse(localStorage.getItem(AUTH_KEYS.session)) || null; } catch (_e) { return null; } }
function saveSession(s)      { localStorage.setItem(AUTH_KEYS.session, JSON.stringify(s)); }
function clearSession()      { localStorage.removeItem(AUTH_KEYS.session); }

// Convert a Supabase row (snake_case) <-> the app's in-memory user shape (camelCase).
// Note: password_hash is preserved in round-trips but is no longer used for auth
// (authentication is handled by Supabase Auth; port_users stores profile data only).
function rowToUser(row) {
    const rawPerms = row.permissions || {};
    const role = (typeof rawPerms === 'object' && !Array.isArray(rawPerms) && rawPerms.__role)
        ? rawPerms.__role : 'user';
    return {
        id:           row.id,
        name:         row.name,
        email:        row.email,
        passwordHash: row.password_hash,
        estates:      row.estates || [],
        permissions:  rawPerms,
        role,
        status:      row.status || 'active',
        lastActive:  row.last_active || null,
    };
}
function userToRow(u) {
    const perms = Object.assign({}, u.permissions || {});
    if (u.role && u.role !== 'user') perms.__role = u.role;
    else delete perms.__role;
    const row = {
        id:            u.id,
        name:          u.name,
        email:         u.email,
        password_hash: u.passwordHash,
        estates:       u.estates || [],
        permissions:   perms,
        status:        u.status || 'active',
    };
    if (u.lastActive !== undefined) row.last_active = u.lastActive;
    return row;
}

// ── Supabase-backed user CRUD ───────────────────────────────────────
// Fetch the full user list from Supabase (source of truth) and refresh
// the local cache. Falls back to the cache if the request fails (e.g.
// offline) so the User Management screen still shows something.
async function fetchUsersFromSupabase() {
    try {
        const { data, error } = await supabaseClient.from(USERS_TABLE).select('id,name,email,estates,permissions,status,last_active');
        if (error) throw error;
        const users = (data || []).map(rowToUser);
        saveUsersCache(users);
        return users;
    } catch (err) {
        console.error('[Supabase] fetch users failed, using local cache', err);
        return loadUsersCache();
    }
}

// Look up a single user by email directly against Supabase (used at
// login time so any device sees the latest account, not a stale cache).
/** This person's current access for the company open now: their PORT → User Access row for it,
 *  else their general access (port_users). null when it cannot be read (keep what the session has). */
async function fetchMyCompanyAccess(session) {
    if (session.company_id) {
        const { data, error } = await supabaseClient
            .from('port_user_company_access').select('role, permissions, status')
            .eq('email', String(session.email || '').toLowerCase()).eq('company_id', session.company_id).maybeSingle();
        if (error) return null; // e.g. offline: keep the session's access
        if (data) return {
            role: data.role,
            permissions: Object.assign({}, data.permissions || {}, { __role: data.role, __configured: true }),
            status: data.status === 'inactive' ? 'inactive' : 'active',
        };
    }
    const u = await fetchUserByEmail(session.email);
    return u ? { role: u.role, permissions: u.permissions, status: u.status, name: u.name } : null;
}

async function fetchUserByEmail(email) {
    try {
        const { data, error } = await supabaseClient
            .from(USERS_TABLE).select('id,name,email,estates,permissions,status,last_active').eq('email', email).maybeSingle();
        if (error) throw error;
        return data ? rowToUser(data) : null;
    } catch (err) {
        console.error('[Supabase] fetch user by email failed, trying local cache', err);
        const cached = loadUsersCache();
        return cached.find(u => u.email === email) || null;
    }
}

// Fetch all Supabase Auth users via the get_auth_users() SECURITY DEFINER function.
// Falls back to empty array if the function doesn't exist yet.
async function fetchAuthUsers() {
    try {
        const { data, error } = await supabaseClient.rpc('get_auth_users');
        if (error) throw error;
        // Filter out test/orphan accounts that should not appear in the UI
        const HIDDEN_EMAILS = ['test@test.com'];
        return (data || []).filter(function(u) { return !HIDDEN_EMAILS.includes((u.email || '').toLowerCase()); });
    } catch (err) {
        console.warn('[Supabase] get_auth_users RPC not available — run the SQL setup first', err);
        return [];
    }
}

async function updateUserInSupabase(user) {
    const { error } = await supabaseClient
        .from(USERS_TABLE).update(userToRow(user)).eq('id', user.id);
    if (error) throw error;
}

// ══════════════════════════════════════════════════════════════════════
// ESTATE MANAGEMENT
// ══════════════════════════════════════════════════════════════════════

// Global list — seeded with hardcoded defaults so the app works even
// before the async Supabase fetch completes.
let GLOBAL_ESTATES = ['Elewsun','Estet Seri Mawar','Gama Menang','Mega Jutamas (Suai)',
    'Meridian Palma','MJM Plantation 1','MJM Plantation 2','MJM Plantation 3',
    'Mono Gaya','Sungai Mak Plantation','Ulu Niah Estate'];

// The estate list follows the MJM Intranet companies (port_estates is synced
// from the Intranet by stock-master-sync). Inactive rows are hidden.
let GLOBAL_ESTATE_ROWS = [];

async function loadEstatesFromSupabase() {
    try {
        let res = await supabaseClient.from('port_estates').select('name, is_active, company_name, intranet_id').order('sort_order').order('name');
        if (res.error) res = await supabaseClient.from('port_estates').select('name').order('name'); // before the 20261123 migration
        if (res.error) throw res.error;
        const data = (res.data || []).filter(r => r.is_active !== false);
        GLOBAL_ESTATE_ROWS = data;
        if (data.length > 0) GLOBAL_ESTATES = data.map(r => r.name);
    } catch (e) {
        console.warn('Could not load estates from Supabase, using defaults:', e.message);
    }
}

function refreshEstateSidebar(session) {
    if (!session) return;
    const isSA = session.role === 'superadmin';
    // A company chosen on the PORT front page: only its locations, for everyone
    const allowed = (session.company_id && session.estates && session.estates.length) ? session.estates
        : isSA ? GLOBAL_ESTATES
        : (session.estates && session.estates.length > 0 ? session.estates : []);
    const html = '<option value="">— Select estate —</option>' +
        allowed.map(e => `<option value="${e}">${e}</option>`).join('');
    const sel  = document.getElementById('sidebarEstate');
    const selV = document.getElementById('sidebarEstateVisible');
    const topLbl = document.getElementById('topEstateLabel');
    if (sel)  { sel.innerHTML  = html; if (activeEstate && allowed.includes(activeEstate)) sel.value  = activeEstate; }
    if (selV) { selV.innerHTML = html; if (activeEstate && allowed.includes(activeEstate)) selV.value = activeEstate; }
    if (topLbl && topLbl.tagName === 'SELECT') {
        topLbl.innerHTML = html;
        if (activeEstate && allowed.includes(activeEstate)) topLbl.value = activeEstate;
        resizeTopEstateSelect(topLbl);
    }
}

// ── Login attempt ──────────────────────────────────────────────────
async function attemptLogin() {
    // Sign-in is only through MJM Intranet (stock-sso); no password login.
    showLoginError('Please open Plantation Operation from MJM Intranet.');
    return;
    // eslint-disable-next-line no-unreachable
    const rawId    = document.getElementById('loginEmail').value.trim().toLowerCase();
    const password = document.getElementById('loginPassword').value;
    const errEl    = document.getElementById('loginError');

    errEl.classList.add('hidden');
    errEl.textContent = '';

    if (!rawId)    { showLoginError('Please enter your User ID.'); return; }
    if (!password) { showLoginError('Please enter your password.'); return; }

    const loginBtn    = document.getElementById('loginBtn');
    const loginBtnTxt = document.getElementById('loginBtnText');
    const loginSpn    = document.getElementById('loginSpinner');
    if (loginBtn) {
        loginBtn.disabled = true;
        if (loginBtnTxt) loginBtnTxt.textContent = 'Signing in…';
        if (loginSpn)    loginSpn.style.display  = 'block';
    }

    try {
        // ── Super Admin: authenticates via Supabase Auth with their real email ──
        if (rawId === SUPER_ADMIN.email) {
            const { error: authError } = await supabaseClient.auth.signInWithPassword({ email: rawId, password });
            if (authError) { showLoginError('Incorrect User ID or password.'); return; }
            // Fetch id from port_users so last_active tracking works
            const saProfile = await fetchUserByEmail(SUPER_ADMIN.email);
            const session = {
                id:          saProfile ? saProfile.id : undefined,
                email:       SUPER_ADMIN.email,
                name:        SUPER_ADMIN.name,
                estate:      '',
                role:        'superadmin',
                permissions: ALL_SECTIONS.map(s => s.id),
            };
            if (saProfile) {
                supabaseClient.from(USERS_TABLE).update({ last_active: new Date().toISOString() }).eq('id', saProfile.id).then(() => {}).catch(() => {});
            }
            saveSession(session);
            bootApp(session);
            return;
        }

        // ── Regular users: look up in port_users and verify SHA-256 password hash ──
        const email = toAuthEmail(rawId);
        const user  = await fetchUserByEmail(email);
        if (!user) {
            showLoginError('User ID not found. Please contact your administrator.');
            return;
        }

        const inputHash = await sha256Hex(password);
        if (!user.passwordHash || user.passwordHash !== inputHash) {
            showLoginError('Incorrect User ID or password.');
            return;
        }

        if (user.status === 'inactive') {
            showLoginError('Your account has been deactivated. Please contact your administrator.');
            return;
        }

        const session = {
            id:          user.id,
            email:       user.email,
            name:        user.name,
            estates:     user.estates || [],
            estate:      '',
            role:        user.role || 'user',
            permissions: user.permissions || {},
        };
        // Record last active time (fire-and-forget, don't block login)
        supabaseClient.from(USERS_TABLE).update({ last_active: new Date().toISOString() }).eq('id', user.id).then(() => {}).catch(() => {});
        saveSession(session);
        bootApp(session);

    } finally {
        if (loginBtn) {
            loginBtn.disabled = false;
            if (loginBtnTxt) loginBtnTxt.textContent = 'Sign In';
            if (loginSpn)    loginSpn.style.display  = 'none';
        }
    }
}

function showLoginError(msg) {
    const errEl = document.getElementById('loginError');
    errEl.textContent = msg;
    errEl.classList.remove('hidden');
}

// ── Sign-in from MJM Intranet ──────────────────────────────────────
// The Intranet opens ?module=stock|report&gw_token=<60-second single-use
// token>. The stock-sso Edge Function redeems it with the Intranet and
// returns the same session object attemptLogin() builds (plus a Supabase
// Auth session). ?module is kept so bootApp() opens Home / Management Report.
const SSO_ERRORS = {
    err_forbidden:       'you do not have access to this module in the Intranet',
    err_inactive:        'your account has been deactivated',
    err_sso_invalid:     'the link has expired or was already used — please open it from the Intranet again',
    err_sso_not_set_up:  'the Intranet connection is not set up yet (missing API key)',
    err_network:         'network error',
    err_no_company:     'MJM Intranet has not given you any company for this module. Ask HR / your admin to give you access in the Intranet',
    err_intranet_unavailable: 'MJM Intranet could not be reached to check your company access. Please try again',
};

function stripGwToken() {
    try {
        const u = new URL(window.location.href);
        ['gw_token', 'gw_estate', 'gw_estate_short', 'gw_company', 'gw_company_name', 'gw_company_short'].forEach((k) => u.searchParams.delete(k));
        history.replaceState(null, '', u.pathname + u.search + u.hash);
    } catch (e) {}
}

// ── Which estate did the Intranet mean? ───────────────────────────
// The Intranet opens us with ?gw_company=<estate name or the code set in its
// Connector tab>&gw_company_name=<company name>&gw_company_short=<short name>.
// Match against the estates this user may open: exact name first, then the
// same name ignoring case / "Sdn Bhd" / "Plantation" / "Estate" / punctuation,
// then one name containing the other.
function gwCompanyHints(params) {
    const p = params || new URLSearchParams(window.location.search);
    // The estate (when the Intranet company has several) comes first, then the company itself.
    return ['gw_estate', 'gw_estate_short', 'gw_company', 'gw_company_name', 'gw_company_short'].map((k) => (p.get(k) || '').trim()).filter(Boolean);
}
function matchEstateForCompany(hints, estates) {
    const GENERIC = /^(sdn|bhd|berhad|sb|plantation|plantations|estate|estates|estet|ladang|the)$/;
    const toks = (x) => String(x || '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').split(' ').filter((w) => w && !GENERIC.test(w));
    const compact = (x) => toks(x).join('');
    // 1. exact name (ignoring case)
    for (const h of hints) {
        const exact = estates.find((e) => e.toLowerCase() === h.toLowerCase());
        if (exact) return { estate: exact };
    }
    // 2. same words once generic words are removed, or the short form is the start of the estate name
    //    ("MJMP" -> "MJM Plantation ..."); several candidates = cannot tell
    let best = [], bestScore = 0;
    for (const h of hints) {
        const ht = toks(h), hc = compact(h);
        if (!ht.length) continue;
        estates.forEach((e) => {
            const et = toks(e), ec = compact(e), ea = String(e).toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim().split(' ');
            let score = 0;
            if (ht.join(' ') === et.join(' ')) score = 3;
            else if (hc.length >= 4 && (ec.startsWith(hc) || hc.startsWith(ec) || ea.join('').startsWith(hc))) score = 2;
            else if (hc.length >= 2 && (hc === ea.map((w) => w[0]).join('') || hc === ea[0] + ea.slice(1).map((w) => w[0]).join(''))) score = 2; // ESM, MJMP2
            else {
                const common = ht.filter((w) => et.includes(w)).length;
                if (common && common === Math.min(ht.length, et.length)) score = 1;
            }
            if (!score) return;
            if (score > bestScore) { bestScore = score; best = [e]; }
            else if (score === bestScore && !best.includes(e)) best.push(e);
        });
        if (best.length === 1) return { estate: best[0] };
    }
    if (best.length === 1) return { estate: best[0] };
    return { estate: '', ambiguous: best };
}
function mrToast(text) {
    let el = document.getElementById('gwCompanyToast');
    if (!el) {
        el = document.createElement('div'); el.id = 'gwCompanyToast';
        el.style.cssText = 'position:fixed;left:50%;top:14px;transform:translateX(-50%);z-index:9999;max-width:92vw;background:#7C2D12;color:#fff;padding:10px 16px;border-radius:12px;font:600 13px Inter,sans-serif;box-shadow:0 10px 30px rgba(0,0,0,.25);';
        document.body.appendChild(el);
    }
    el.textContent = text; el.style.display = '';
    clearTimeout(el._t); el._t = setTimeout(() => { el.style.display = 'none'; }, 9000);
}
// After boot: switch the estate selector to the company the Intranet sent us.
async function applyIntranetCompany(hints) {
    if (!hints || !hints.length) return;
    const sel = document.getElementById('sidebarEstate');
    if (!sel) return;
    const estates = [...sel.options].map((o) => o.value).filter(Boolean);
    const m = matchEstateForCompany(hints, estates);
    let estate = m.estate;
    if (!estate) {
        // The synced estate list knows which company each estate belongs to:
        // a company with several estates opens its first one.
        if (!GLOBAL_ESTATE_ROWS.length) await loadEstatesFromSupabase();
        const byCompany = GLOBAL_ESTATE_ROWS.find((r) => hints.some((h) => (r.company_name || '').toLowerCase() === h.toLowerCase()) && estates.includes(r.name));
        if (byCompany) estate = byCompany.name;
    }
    if (!estate) {
        console.warn('[SSO] no estate matches the Intranet company', hints, m.ambiguous);
        const d = (typeof I18N !== 'undefined' && I18N[currentLang]) || {};
        mrToast((m.ambiguous && m.ambiguous.length > 1
            ? (d.gw_company_ambiguous || 'Intranet company "{c}" could match several estates ({e}). Choose the estate above, or set the exact estate name in Intranet Admin, Master Manage, Connector.').replace('{e}', m.ambiguous.join(', '))
            : (d.gw_company_nomatch || 'No estate here matches Intranet company "{c}". Choose the estate above, or set the exact estate name in Intranet Admin, Master Manage, Connector.')).replace('{c}', hints[0]));
        return;
    }
    if (estate === activeEstate) return;
    sel.value = estate;
    const vis = document.getElementById('sidebarEstateVisible');
    if (vis) vis.value = estate;
    const top = document.getElementById('topEstateLabel');
    if (top && top.tagName === 'SELECT') { top.value = estate; if (typeof resizeTopEstateSelect === 'function') resizeTopEstateSelect(top); }
    onSidebarEstateChange();
}

async function signInFromIntranet(token, module, companyHints) {
    let code = 'err_network';
    try {
        const res = await fetch(SUPABASE_URL + '/functions/v1/stock-sso', {
            method: 'POST',
            headers: {
                'Content-Type': 'application/json',
                apikey: SUPABASE_PUBLISHABLE_KEY,
                Authorization: 'Bearer ' + SUPABASE_PUBLISHABLE_KEY,
            },
            body: JSON.stringify({ token, module }),
        });
        const data = await res.json().catch(() => ({}));
        if (res.ok && data && data.session && data.session.email) {
            saveSession(data.session);
            if (data.auth && data.auth.access_token) {
                try { await supabaseClient.auth.setSession(data.auth); } catch (e) {}
            }
            stripGwToken();
            const splash = document.getElementById('ssoSplash');
            if (splash) splash.remove();
            bootApp(data.session, companyHints);
            applyIntranetCompany(companyHints);
            return true;
        }
        code = (data && data.error) || ('http_' + res.status);
    } catch (e) {
        console.warn('[SSO] sign-in from Intranet failed', e);
    }

    // Failed: back to the normal login form, with the reason.
    stripGwToken();
    clearSession();
    supabaseClient.auth.signOut().catch(() => {});
    const splash = document.getElementById('ssoSplash');
    if (splash) splash.remove();
    const preAuthHide = document.getElementById('pre-auth-hide');
    if (preAuthHide) preAuthHide.remove();
    const overlay = document.getElementById('authOverlay');
    if (overlay) { overlay.scrollTop = 0; overlay.style.display = 'flex'; }
    showLoginError('Sign-in from MJM Intranet failed: ' + (SSO_ERRORS[code] || code) + '. Please open Plantation Operation from MJM Intranet again.');
    return false;
}

function toggleLoginPw() {
    const pw  = document.getElementById('loginPassword');
    const on  = document.getElementById('eyeIconShow');
    const off = document.getElementById('eyeIconHide');
    const hidden = pw.type === 'password';
    pw.type = hidden ? 'text' : 'password';
    if (on)  on.style.display  = hidden ? 'none' : '';
    if (off) off.style.display = hidden ? ''     : 'none';
}


// ── Worker Portal ──────────────────────────────────────────────────
// Estate workers (estate_user) now use the standalone Worker Portal
// (MJMElon/Mantap). When one signs in here they are sent there instead.
// Set to '' to fall back to the old built-in mobile view.
const WORKER_PORTAL_URL = 'https://mjmelon.github.io/Mantap/index.html#/m';

// ── Boot the app after successful login ────────────────────────────
function bootApp(session, _bootHints) {
    if (isEstateMobile(session) && WORKER_PORTAL_URL) {
        clearSession();
        supabaseClient.auth.signOut().catch(() => {});
        window.location.replace(WORKER_PORTAL_URL);
        return;
    }
    startStatusWatcher();
    {

        // If this page load came from the portal with ?module=X, pre-seed
        // sessionStorage NOW — before the section-restore code below reads it —
        // so the restore directly activates the portal-requested section instead
        // of whatever was last open.  The module routing at the end of bootApp
        // also sets the section, but setting it here means the permission guard
        // (lines ~11540) sees the correct section and doesn't redirect to home.
        {
            var _portalEarly = new URLSearchParams(window.location.search).get('module');
            var _portalEarlyMap = { report: 'mgmtreport', ffbrecord: 'ffbrecord', carlos: 'carlos', weighbridge: 'weighbridge', stock: 'home', rainfall: 'rainfall' };
            if (_portalEarly && _portalEarlyMap[_portalEarly]) {
                sessionStorage.setItem('opp_active_section', _portalEarlyMap[_portalEarly]);
            }
        }

        // Resume whichever section the user was last viewing before the page
        // reloaded — sessionStorage survives a refresh but not a fresh visit
        // or logout (see logoutUser(), which clears it). The static HTML
        // always marks Dashboard active by default, so clear that first and
        // let the restore (or the dashboard fallback) decide what's shown.
        // The permission guard further below will redirect away again if
        // the restored section is no longer accessible to this user.
        document.querySelectorAll('.page-section').forEach(sec => sec.classList.remove('active'));
        const lastSectionId = sessionStorage.getItem('opp_active_section');
        const lastSection = lastSectionId ? document.getElementById(lastSectionId) : null;
        if (lastSection) {
            lastSection.classList.add('active');
            document.querySelectorAll('.nav-item[data-target]').forEach(btn => {
                btn.classList.toggle('active', btn.getAttribute('data-target') === lastSectionId);
            });
            // Ensure home-mode is off when resuming a non-home section
            const _layout2 = document.getElementById('appLayout');
            if (_layout2) _layout2.classList.toggle('home-mode', lastSectionId === 'home');
        } else {
            const home = document.getElementById('home');
            if (home) {
                home.classList.add('active');
                document.querySelectorAll('.nav-item[data-target]').forEach(btn => {
                    btn.classList.toggle('active', btn.getAttribute('data-target') === 'home');
                });
                const _layout = document.getElementById('appLayout');
                if (_layout) _layout.classList.add('home-mode');
            } else {
                // Module page — no 'home' section in DOM; show first available section
                const firstSec = document.querySelector('.page-section');
                if (firstSec) {
                    firstSec.classList.add('active');
                    document.querySelectorAll('.nav-item[data-target]').forEach(btn => {
                        btn.classList.toggle('active', btn.getAttribute('data-target') === firstSec.id);
                    });
                    const _layoutMod = document.getElementById('appLayout');
                    if (_layoutMod) _layoutMod.classList.remove('home-mode');
                }
            }
        }
    }

    // Apply gw_company_id from URL (passed by portal) so the right company is active —
    // identical to how estate/index.html initialises: read → apply → strip from URL.
    (function() {
        var _p = new URLSearchParams(window.location.search);
        var _coId = _p.get('gw_company_id');
        if (!_coId) return;
        // Strip ALL Intranet company hint params immediately so applyIntranetCompany()
        // below does not see gw_company_name etc. and try to match the portal company
        // name against estate names (which would show a spurious "no estate matches" error).
        try {
            var _uC = new URL(window.location.href);
            ['gw_company_id','gw_estate','gw_estate_short','gw_company','gw_company_name','gw_company_short'].forEach(function(k){_uC.searchParams.delete(k);});
            history.replaceState(null, '', _uC.pathname + _uC.search + _uC.hash);
        } catch(e0) {}
        var _companies = Array.isArray(session.companies) ? session.companies : [];
        var _co = _companies.find(function(c) { return c.id === _coId; });
        if (!_co) return;
        var _est = session.company_estates && session.company_estates[_co.id];
        var _newEstates = (Array.isArray(_est) && _est.length) ? _est : [_co.name];
        // Skip only when: same company AND it has Intranet-mapped estates AND session
        // already has a non-empty estate list.  When company_estates is empty (e.g.
        // Meridian Palma has no Intranet location mapping), do NOT skip — the [company.name]
        // fallback below must run so the picker and query use the right estate name
        // instead of falling to the first alphabetical name from the global 15-entry list.
        if (_co.id === session.company_id && Array.isArray(_est) && _est.length
                && Array.isArray(session.estates) && session.estates.length > 0) return;
        var _acc = session.company_access && session.company_access[_co.id];
        if (_acc && session.role !== 'superadmin') { session.role = _acc.role; session.permissions = _acc.permissions; }
        // Always ensure estates are non-empty: use configured locations or fall back
        // to the company name so the picker is never empty and queries always filter
        // to the right company's data.
        session.estates = _newEstates;
        if (!_newEstates.includes(session.estate)) session.estate = '';
        session.company_id = _co.id;
        session.company_name = _co.name;
        saveSession(session);
        try { localStorage.setItem('port_company_id', _co.id); localStorage.setItem('port_company', _co.name); } catch(e2) {}
    })();

    // First-SSO auto-company select: stock-sso never includes company_id, and
    // port_estate_company may be stale or empty. Use Intranet locations
    // (company_estates) as the authoritative estate list — identical to what
    // the gw_company_id block does on a company-picker switch.
    // Single company → pick it automatically.
    // Multiple companies + Intranet hints (from signInFromIntranet) → match the
    //   company whose estates fuzzy-match the hints (gw_company / gw_estate).
    console.log('[boot] company_id:', session.company_id, '| companies:', (session.companies||[]).length, '| hints:', _bootHints, '| estates:', session.estates, '| company_estates:', JSON.stringify(session.company_estates));
    if (!session.company_id) {
        var _ssoCompanies = Array.isArray(session.companies) ? session.companies : [];
        var _ssoCo = null;
        if (_ssoCompanies.length === 1) {
            _ssoCo = _ssoCompanies[0];
        } else if (_ssoCompanies.length > 1 && Array.isArray(_bootHints) && _bootHints.length) {
            // Try each company: does matchEstateForCompany find a hit in its estates?
            for (var _ssoI = 0; _ssoI < _ssoCompanies.length && !_ssoCo; _ssoI++) {
                var _ssoC = _ssoCompanies[_ssoI];
                var _ssoE = session.company_estates && session.company_estates[_ssoC.id];
                if (!Array.isArray(_ssoE) || !_ssoE.length) continue;
                if (matchEstateForCompany(_bootHints, _ssoE).estate) _ssoCo = _ssoC;
            }
            // Also try matching hint against company name directly
            if (!_ssoCo) {
                var _hintLow = _bootHints.map(function(h) { return h.toLowerCase(); });
                _ssoCo = _ssoCompanies.find(function(c) {
                    var n = (c.name || '').toLowerCase(), s = (c.short_name || '').toLowerCase(), k = (c.code || '').toLowerCase();
                    return _hintLow.some(function(h) { return h === n || h === s || (k && h === k); });
                });
            }
        }
        if (_ssoCo) {
            var _ssoEst = session.company_estates && session.company_estates[_ssoCo.id];
            var _ssoEstates, _ssoEstateHint = '';
            if (Array.isArray(_ssoEst) && _ssoEst.length) {
                // Company has Intranet-mapped estates — use those exclusively.
                _ssoEstates = _ssoEst;
            } else if (Array.isArray(session.estates) && session.estates.length) {
                // Company has no Intranet-mapped estates; keep the full estate list from
                // port_estate_company (SSO) and find the best-matching estate via hints
                // so the right estate is pre-selected (e.g. "Meridian Palma Sdn Bhd").
                _ssoEstates = session.estates;
                if (Array.isArray(_bootHints) && _bootHints.length) {
                    var _ssoEstMatchResult = matchEstateForCompany(_bootHints, session.estates);
                    if (_ssoEstMatchResult && _ssoEstMatchResult.estate) _ssoEstateHint = _ssoEstMatchResult.estate;
                }
            } else {
                _ssoEstates = [_ssoCo.name];
            }
            var _ssoAcc = session.company_access && session.company_access[_ssoCo.id];
            if (_ssoAcc && session.role !== 'superadmin') {
                session.role = _ssoAcc.role;
                session.permissions = _ssoAcc.permissions;
            }
            session.estates = _ssoEstates;
            if (_ssoEstateHint) session.estate = _ssoEstateHint;
            else if (!_ssoEstates.includes(session.estate)) session.estate = '';
            session.company_id = _ssoCo.id;
            session.company_name = _ssoCo.name;
            saveSession(session);
            try { localStorage.setItem('port_company_id', _ssoCo.id); localStorage.setItem('port_company', _ssoCo.name); } catch(_e3) {}
            console.log('[boot] auto-selected company:', _ssoCo.name, '| estates now:', session.estates, '| estate hint:', _ssoEstateHint);
        } else {
            console.log('[boot] no company auto-selected — _ssoCo null, companies:', _ssoCompanies.length);
        }
    }
    // Portal company override (existing-session path): when PORT (Plantation
    // Operation portal) navigates to Stock without gw_token/gw_company_id, Stock
    // boots from its saved session which may have a stale company_id whose
    // company_estates mapping is empty (causing the wrong estate — e.g.
    // "Batu Niah Nursery" alphabetically first from the 15-name global list —
    // to be active with 0 results).
    // PORT sets localStorage.port_company_id via its own SSO auto-select
    // (same lib.js code path). If that ID differs from the session's current
    // company AND the current company has no Intranet-mapped estates, switch to
    // the portal's company and find the best estate from the full estate list.
    if (session.company_id && session.company_estates) {
        var _portCoIdFromLs = '';
        try { _portCoIdFromLs = localStorage.getItem('port_company_id') || ''; } catch(_ep) {}
        var _curCoEstArr = session.company_estates[session.company_id];
        if (_portCoIdFromLs && _portCoIdFromLs !== session.company_id
                && (!Array.isArray(_curCoEstArr) || !_curCoEstArr.length)) {
            var _portCoFromLs = (Array.isArray(session.companies) ? session.companies : []).find(function(c) { return c.id === _portCoIdFromLs; });
            if (_portCoFromLs) {
                var _portEstArrLs = session.company_estates[_portCoFromLs.id];
                var _portEstatesLs, _portEstHintLs = '';
                if (Array.isArray(_portEstArrLs) && _portEstArrLs.length) {
                    _portEstatesLs = _portEstArrLs;
                } else if (Array.isArray(session.estates) && session.estates.length) {
                    // Company has no Intranet mapping; keep the full estate list
                    // and find the estate that matches the company name (e.g.
                    // "Meridian Palma Sdn Bhd" in the 15-name global list).
                    _portEstatesLs = session.estates;
                    var _portNameHintsLs = [_portCoFromLs.name, _portCoFromLs.short_name, _portCoFromLs.code].filter(Boolean);
                    var _portMatchLs = matchEstateForCompany(_portNameHintsLs, _portEstatesLs);
                    if (_portMatchLs && _portMatchLs.estate) _portEstHintLs = _portMatchLs.estate;
                } else {
                    _portEstatesLs = [_portCoFromLs.name];
                    _portEstHintLs = _portCoFromLs.name;
                }
                var _portAccLs = session.company_access && session.company_access[_portCoFromLs.id];
                if (_portAccLs && session.role !== 'superadmin') {
                    session.role = _portAccLs.role;
                    session.permissions = _portAccLs.permissions;
                }
                session.estates = _portEstatesLs;
                if (_portEstHintLs) session.estate = _portEstHintLs;
                else if (!_portEstatesLs.includes(session.estate)) session.estate = '';
                session.company_id = _portCoFromLs.id;
                session.company_name = _portCoFromLs.name;
                saveSession(session);
                try { localStorage.setItem('port_company_id', _portCoFromLs.id); localStorage.setItem('port_company', _portCoFromLs.name); } catch(_e4) {}
                console.log('[boot] portal override applied:', _portCoFromLs.name, '| estates:', session.estates, '| estate hint:', _portEstHintLs);
            }
        }
    }
    // Belt-and-suspenders: company_id is set but estates list is still empty —
    // populate from Intranet locations so the picker is never blank.
    if (session.company_id && (!Array.isArray(session.estates) || !session.estates.length)) {
        var _bsCo = (Array.isArray(session.companies) ? session.companies : []).find(function(c) { return c.id === session.company_id; });
        if (_bsCo) {
            var _bsEst = session.company_estates && session.company_estates[_bsCo.id];
            // Prefer Intranet-mapped estates; keep SSO estates if available; last resort is company name.
            session.estates = (Array.isArray(_bsEst) && _bsEst.length) ? _bsEst : [_bsCo.name];
            saveSession(session);
        }
    }
    // Safety-net estate match for companies with no Intranet location mapping
    // (e.g. Meridian Palma Sdn Bhd): when the session has a stale estate that is not
    // from the current company (gw_company_id IIFE sets estates=[company.name] when it
    // runs, but the existing-session path may never trigger the IIFE), use
    // matchEstateForCompany to find the right estate in the current list.
    // This runs after ALL company-selection steps so session.company_id is final.
    if (session.company_id && session.company_estates) {
        var _snEst = session.company_estates[session.company_id];
        if (!Array.isArray(_snEst) || !_snEst.length) {
            var _snCo = (Array.isArray(session.companies) ? session.companies : []).find(function(c) { return c.id === session.company_id; });
            if (_snCo && Array.isArray(session.estates) && session.estates.length) {
                var _snHints = [_snCo.name, _snCo.short_name, _snCo.code].filter(Boolean);
                var _snMatch = matchEstateForCompany(_snHints, session.estates);
                if (_snMatch && _snMatch.estate && _snMatch.estate !== session.estate) {
                    session.estate = _snMatch.estate;
                    saveSession(session);
                    console.log('[boot] safety-net estate by company name:', session.estate);
                }
            }
        }
    }

    // Remove the pre-auth flash-prevention style (no longer needed once booted)
    const _preAuthHide = document.getElementById('pre-auth-hide');
    if (_preAuthHide) _preAuthHide.remove();
    const _authOverlayEl = document.getElementById('authOverlay');
    if (_authOverlayEl) _authOverlayEl.style.display = 'none';
    {
        const _appLayoutEl = document.getElementById('appLayout');
        if (_appLayoutEl) _appLayoutEl.classList.remove('hidden');
    }

    // Populate the sidebar estate dropdown with only this user's estates
    const estateSelect = document.getElementById('sidebarEstate');
    const estateSelectVisible = document.getElementById('sidebarEstateVisible');
    const isSuperAdmin = session.role === 'superadmin';

    // A company chosen on the PORT front page: only its locations, for everyone.
    // When a specific company is active, never fall back to GLOBAL_ESTATES — that
    // would mix estates from other companies. GLOBAL_ESTATES is only for superadmin
    // with no company selected (direct access, no portal navigation).
    const allowedEstates = (session.company_id && session.estates && session.estates.length) ? session.estates
        : (isSuperAdmin && !session.company_id) ? GLOBAL_ESTATES
        : (session.estates && session.estates.length > 0 ? session.estates : []);

    const estateOptionsHtml = '<option value="">— Select estate —</option>' +
        allowedEstates.map(e => `<option value="${e}">${e}</option>`).join('');

    if (estateSelect) estateSelect.innerHTML = estateOptionsHtml;
    // Keep the VISIBLE selector (the one users actually interact with) in sync
    // with the user's permitted estates — never show estates they aren't
    // assigned to, even though those options exist statically in HTML.
    if (estateSelectVisible) estateSelectVisible.innerHTML = estateOptionsHtml;
    const topEstateLabelEl = document.getElementById('topEstateLabel');
    if (topEstateLabelEl && topEstateLabelEl.tagName === 'SELECT') {
        topEstateLabelEl.innerHTML = estateOptionsHtml;
        // keep display:none — it's a hidden data-binding SELECT; the visible
        // portal-style picker (topEstatePick) is used instead
    }

    // Company + location pickers in top bar (portal style)
    if (typeof populateTopCompanyPicker === 'function') populateTopCompanyPicker(session);

    // Resume the estate the user had selected before the page reloaded
    // (session.estate, persisted by onSidebarEstateChange) if it's still one
    // they're allowed to access. Also check the per-company key estate/index.html
    // uses ('port_location:<companyId>') as a cross-module fallback.
    var _portLocFallback = '';
    if (session.company_id) { try { _portLocFallback = localStorage.getItem('port_location:' + session.company_id) || ''; } catch(e) {} }
    const defaultEstate = (session.estate && allowedEstates.includes(session.estate))
        ? session.estate
        : (_portLocFallback && allowedEstates.includes(_portLocFallback) ? _portLocFallback
        : (allowedEstates.length > 0 ? allowedEstates[0] : ''));
    estateSelect.value = defaultEstate;
    if (estateSelectVisible) estateSelectVisible.value = defaultEstate;
    if (topEstateLabelEl && topEstateLabelEl.tagName === 'SELECT') {
        topEstateLabelEl.value = defaultEstate;
        resizeTopEstateSelect(topEstateLabelEl);
    }

    // Location picker: only show when this company has locations (mirror portal).
    // company_estates[companyId] is the authoritative list; fall back to
    // allowedEstates when company_estates hasn't been fetched yet (async) or
    // when no company is selected (direct access, no portal).
    const companyLocs = (session.company_id && session.company_estates && Array.isArray(session.company_estates[session.company_id]))
        ? session.company_estates[session.company_id].filter(Boolean)
        : allowedEstates;
    if (typeof populateTopEstatePicker === 'function') populateTopEstatePicker(companyLocs, defaultEstate);

    activeEstate = defaultEstate;

    if (defaultEstate) {
        // Hide the blank state and load this estate's data right away
        hideEstateBlankState();
        loadEstateData(defaultEstate);
    } else {
        // No estate assigned at all (e.g. a brand-new user with no
        // estates yet) — fall back to the original blank-state prompt
        showEstateBlankState();
    }

    // Update app title
    updateAppTitle(activeEstate);

    // Load estates from Supabase asynchronously so dropdowns and checkboxes
    // stay in sync with whatever the super admin has configured in Settings.
    loadEstatesFromSupabase().then(() => {
        refreshEstateSidebar(session);
        // If the estate picker resolved to a different value after the real estate
        // list loaded, the initial activeEstate was wrong (e.g. company-name fallback
        // didn't match the actual estate name in the DB). Re-trigger data loading for
        // the correct estate so the page doesn't stay blank.
        const _reSel = document.getElementById('sidebarEstate');
        const _resolvedEstate = _reSel ? _reSel.value : '';
        if (_resolvedEstate && _resolvedEstate !== activeEstate) {
            activeEstate = _resolvedEstate;
            session.estate = _resolvedEstate;
            saveSession(session);
            if (session.company_id) {
                try { localStorage.setItem('port_location:' + session.company_id, _resolvedEstate); } catch(_e) {}
            }
            loadEstateData(_resolvedEstate);
            refreshAll();
            loadFromSupabase();
        }
    });

    // Update sidebar user info
    // Update sidebar user info (elements removed from sidebar — guard safely)
    const nameEl = document.getElementById('sidebarUserName');
    if (nameEl) nameEl.textContent = session.name;
    const roleEl = document.getElementById('sidebarUserRole');
    if (roleEl) {
        if (isSuperAdmin) {
            roleEl.textContent = '⭐ Super Admin';
            roleEl.style.background = '#b45309';
        } else {
            roleEl.textContent = '👤 User';
            roleEl.style.background = '#166534';
        }
    }

    applyNavPermissions(session);


    {
        // Guard: if the currently-active section is inaccessible to this user,
        // navigate to their first accessible section instead.
        // Skip when arriving from the portal (?module=X) — the portal already
        // verified access before deep-linking here, and skipping the guard
        // prevents it from redirecting away from the portal-requested section.
        // Also skip when the user just explicitly clicked a home card or nav item
        // to navigate here (opp_explicit_nav), because the session may still be
        // refreshing from Supabase and stale cached permissions could cause the
        // guard to redirect them straight back — the "first click does nothing" bug.
        const _guardSkipForPortal = !!(new URLSearchParams(window.location.search).get('module'));
        const _guardSkipExplicit  = sessionStorage.getItem('opp_explicit_nav') === '1';
        try { sessionStorage.removeItem('opp_explicit_nav'); } catch(_e) {}
        const activeSection = document.querySelector('.page-section.active');
        if (!_guardSkipForPortal && !_guardSkipExplicit && activeSection && session.role !== 'superadmin') {
            const sectionAccess = activeSection.id === 'useradmin'
                ? 'none'
                : getSectionAccess(session, activeSection.id);
            if (sectionAccess === 'none') {
                const firstAccessible = ALL_SECTIONS.find(
                    s => getSectionAccess(session, s.id) !== 'none'
                );
                const landId = firstAccessible ? firstAccessible.id : 'home';
                // Cross-module routing: if the landing section lives on a different
                // module page, redirect there instead of blanking the current page.
                if (!document.getElementById(landId) && SECTION_MODULE_MAP[landId]) {
                    sessionStorage.setItem('opp_active_section', landId);
                    window.location.href = './' + SECTION_MODULE_MAP[landId];
                    return;
                }
                document.querySelectorAll('.page-section').forEach(sec => {
                    sec.classList.toggle('active', sec.id === landId);
                });
                document.querySelectorAll('.nav-item[data-target]').forEach(btn => {
                    btn.classList.toggle('active', btn.getAttribute('data-target') === landId);
                });
            }
        }
    }

    // Lock down the section currently shown in case permissions restrict it to view-only
    const currentSection = document.querySelector('.page-section.active');
    if (currentSection && typeof applyViewOnlyLock === 'function') {
        applyViewOnlyLock(currentSection.id);
    }

    const _txnDateEl = document.getElementById('txnDate');
    if (_txnDateEl) _txnDateEl.valueAsDate = new Date();
    try { refreshAll(); } catch (_rErr) { console.error('[refreshAll]', _rErr); }

    // Pull fresh estate data from Supabase in the background
    console.log('[boot] activeEstate:', activeEstate, '| defaultEstate:', defaultEstate, '| allowedEstates:', allowedEstates);
    if (activeEstate) loadFromSupabase();

    setLang(localStorage.getItem('opp_lang') || 'en');
    if (typeof initWeighbridgeFilters === 'function') initWeighbridgeFilters();
    if (sessionStorage.getItem('opp_active_section') === 'weighbridge') {
        wbShowTab('ffb');
        if (typeof loadWeighbridgeData === 'function') loadWeighbridgeData();
    }
    // Deep link from MJM Intranet: ?module=stock opens Home, ?module=report
    // opens Management Report. The parameter is removed after use so a
    // later reload resumes the last page as before.
    // Navigate directly (bypass the user-facing permission alert) — the portal
    // already verified the user may open this module before linking here.
    const _params = new URLSearchParams(window.location.search);
    applyIntranetCompany(gwCompanyHints(_params));
    const _module = _params.get('module');
    if (_module) {
        var _portalTarget = null;
        if (_module === 'report') _portalTarget = 'mgmtreport';
        else if (_module === 'ffbrecord') _portalTarget = 'ffbrecord';
        else if (_module === 'carlos') _portalTarget = 'carlos';
        else if (_module === 'weighbridge') _portalTarget = 'weighbridge';
        else if (_module === 'stock') _portalTarget = 'home';
        if (_portalTarget) {
            var _pl = document.getElementById('appLayout');
            if (_pl) _pl.classList.toggle('home-mode', _portalTarget === 'home');
            document.querySelectorAll('.nav-item').forEach(function(b) { b.classList.remove('active'); });
            var _pnb = document.querySelector('.nav-item[data-target="' + _portalTarget + '"]');
            if (_pnb) _pnb.classList.add('active');
            document.querySelectorAll('.page-section').forEach(function(s) { s.classList.remove('active'); });
            var _psec = document.getElementById(_portalTarget);
            if (_psec) _psec.classList.add('active');
            sessionStorage.setItem('opp_active_section', _portalTarget);
            if (typeof updateMobileBottomNav === 'function') updateMobileBottomNav(_portalTarget);
            // Safety fallback: re-apply after any async post-boot operations.
            // Uses a closure to capture _portalTarget value.
            (function(t) {
                function _reapply() {
                    document.querySelectorAll('.page-section').forEach(function(s) { s.classList.remove('active'); });
                    var _sf = document.getElementById(t);
                    if (_sf) _sf.classList.add('active');
                    sessionStorage.setItem('opp_active_section', t);
                    var _lf = document.getElementById('appLayout');
                    if (_lf) _lf.classList.toggle('home-mode', t === 'home');
                    document.querySelectorAll('.nav-item').forEach(function(b) { b.classList.remove('active'); });
                    var _nb = document.querySelector('.nav-item[data-target="' + t + '"]');
                    if (_nb) _nb.classList.add('active');
                }
                setTimeout(_reapply, 0);    // after current sync task
                setTimeout(_reapply, 1500); // after Supabase async callbacks
            })(_portalTarget);
        } else if (_module === 'rainfall') {
            navigateToFirstRainfallSection();
        }
        const _url = new URL(window.location.href);
        ['module', 'gw_company_id', 'gw_estate', 'gw_estate_short', 'gw_company', 'gw_company_name', 'gw_company_short', '_t', '_lr'].forEach((k) => _url.searchParams.delete(k));
        history.replaceState(null, '', _url.pathname + _url.search + _url.hash);
    }
}

function navToSection(sectionId) {
    // Cross-module routing: if section is not in this page's DOM, redirect
    if (!document.getElementById(sectionId) && SECTION_MODULE_MAP[sectionId]) {
        sessionStorage.setItem('opp_active_section', sectionId);
        sessionStorage.setItem('opp_explicit_nav', '1');
        try { localStorage.removeItem('opp_pending_nav'); } catch(_e) {}
        window.location.href = './' + SECTION_MODULE_MAP[sectionId];
        return;
    }
    // Permission guard: applies to every call path (sidebar, direct calls).
    {
        const _gs = loadSession();
        if (_gs && _gs.role !== 'superadmin' && getSectionAccess(_gs, sectionId) === 'none') {
            return; // silently block — caller has no access to this section
        }
    }

    document.querySelectorAll('.page-section').forEach(sec => {
        sec.classList.toggle('active', sec.id === sectionId);
    });
    document.querySelectorAll('.nav-item[data-target]').forEach(btn => {
        btn.classList.toggle('active', btn.getAttribute('data-target') === sectionId);
    });
    // Remember this section so a page reload resumes here instead of
    // always landing back on the Dashboard.
    sessionStorage.setItem('opp_active_section', sectionId);


    if (typeof applyViewOnlyLock === 'function') applyViewOnlyLock(sectionId);
    updateMobileBottomNav(sectionId);
    refreshAll();

}

// ── Fixed Save bar while the Record Stock form is open ─────────────────
function updateMobileBottomNav(sectionId) {
    // Toggle txn-recording class so CSS scopes the fixed bottom bar correctly
    document.body.classList.toggle('txn-recording', sectionId === 'transactions');
}

// ── Apply nav & section visibility based on session ────────────────
function applyNavPermissions(session) {
    const isSuperAdmin = session.role === 'superadmin';
    const isHQ         = session.role === 'hq_user';
    const isAdmin      = session.role === 'admin';


    // Show Adjustment transaction type only for superadmin, admin and hq_user
    const adjBtn = document.getElementById('txnTypeBtnAdj');
    if (adjBtn) adjBtn.style.display = (isSuperAdmin || isHQ || isAdmin) ? 'flex' : 'none';

    // Show/hide admin-only nav items (setup pages now consolidated in Settings)
    var _navSt = document.getElementById('navSettings');   if (_navSt) _navSt.classList.toggle('hidden', !isSuperAdmin && !isAdmin);
    var _nm = document.getElementById('navManuring'); if (_nm) _nm.classList.toggle('hidden', !isSuperAdmin);
    var _nf = document.getElementById('navFieldmaint'); if (_nf) _nf.classList.toggle('hidden', !isSuperAdmin);

    // Show/hide admin-only home page cards
    const homeCardSettings  = document.getElementById('homeCardSettings');
    if (homeCardSettings)  homeCardSettings.classList.toggle('hidden', !isSuperAdmin && !isAdmin);

    // Dashboard home card: visible only if dashboard is accessible
    const homeCardDashboard = document.getElementById('homeCardDashboard');
    if (homeCardDashboard && !isSuperAdmin) {
        homeCardDashboard.classList.toggle('hidden', getSectionAccess(session, 'dashboard') === 'none');
    }

    // Stock Records home card: visible if ANY stock sub-section is accessible
    const homeCardStockRecords = document.getElementById('homeCardStockRecords');
    if (homeCardStockRecords && !isSuperAdmin) {
        const anyStock = ['transactions', 'summary', 'ledger'].some(s => getSectionAccess(session, s) !== 'none');
        homeCardStockRecords.classList.toggle('hidden', !anyStock);
    }

    // Field Operations home card: visible if ANY field ops sub-section is accessible
    const homeCardFieldOps = document.getElementById('homeCardFieldOps');
    if (homeCardFieldOps && !isSuperAdmin) {
        const anyFieldOps = ['roundprogress', 'maintprogress', 'chemusage'].some(s => getSectionAccess(session, s) !== 'none');
        homeCardFieldOps.classList.toggle('hidden', !anyFieldOps);
    }

    // Reports home card: visible if ANY reports sub-section is accessible
    const homeCardReports = document.getElementById('homeCardReports');
    if (homeCardReports && !isSuperAdmin) {
        const anyReports = ['fertrecord', 'chemrecord', 'plantrecord'].some(s => getSectionAccess(session, s) !== 'none');
        homeCardReports.classList.toggle('hidden', !anyReports);
    }

    // Tools home card: visible if ANY tools sub-section is accessible
    const homeCardTools = document.getElementById('homeCardTools');
    if (homeCardTools && !isSuperAdmin) {
        const anyTools = ['tools', 'toolsrecord'].some(s => getSectionAccess(session, s) !== 'none');
        homeCardTools.classList.toggle('hidden', !anyTools);
    }

    // Show/hide each nav button based on permissions
    document.querySelectorAll('[data-target]').forEach(btn => {
        const target = btn.getAttribute('data-target');
        if (['home','useradmin','settings','items','locations','manuring','fieldmaint'].includes(target)) return; // handled above or always visible

        const access = getSectionAccess(session, target);
        const allowed = isSuperAdmin || access === 'view' || access === 'edit';
        btn.classList.toggle('hidden', !allowed);
    });
}


// ── View-only enforcement ────────────────────────────────────────
// When a user's access level for a section is 'view', every form
// control that can mutate data (inputs, selects, textareas, and any
// button that isn't a pure navigation/cancel/close/export action) is
// disabled, and a small "Read-only" banner is shown. Buttons whose
// onclick handler matches one of the SAFE_ACTION patterns (cancel,
// close, clear filters, export, print, edit-own-profile, etc.) are
// left active since they don't write plantation data.
const VIEW_LOCK_SAFE_ACTIONS = [
    'cancel', 'Cancel', 'close', 'Close', 'clear', 'Clear',
    'export', 'Export', 'print', 'Print', 'toggle', 'Toggle',
    'filter', 'Filter', 'logout', 'Logout', 'showUserProfile', 'toolsRecShiftMonth',
    'showChangePassword', 'submitChangePassword', 'closeChangePasswordModal',
    'attemptLogin', 'onSidebarEstateChange', 'setLang', 'sortSettingsTable',
    // Tab / section navigation — these never mutate data, they only switch views
    'navigateToSection', 'navigateToFirst', 'switchToolsTab',
    // Field Operations table pages — only change which rows are shown
    'fopsGoToPage',
];

// Filter / search input fields that must stay usable even in view-only
// mode, since searching and filtering don't mutate any plantation data.
const VIEW_LOCK_ALLOWED_FIELD_IDS = [
    // Stock Summary filters
    'filterCategory', 'filterItem', 'filterType', 'filterFrom', 'filterTo',
    // Tools Record filters
    'toolsRecWorker', 'toolsRecType',
    // Stock Ledger filters
    'filterLedgerCategory', 'filterLedgerItem', 'ledgerFrom', 'ledgerTo',
    // Rainfall date filters
    'rfFilterFrom', 'rfFilterTo',
    // Manuring Progress filters
    'filterRpRound', 'filterRpFertilizer', 'filterRpBlockRound', 'filterRpBlockFertilizer', 'filterRpBlock',
    // Maintenance Progress filters
    'filterMpRound', 'filterMpBlock', 'filterMpBlockRound',
    // Field Operations "Show N entries" selectors
    'roundProgressBodyPageSize', 'roundProgressBlockBodyPageSize', 'mpByRoundBodyPageSize', 'mpByBlockBodyPageSize',
    // Chemical Usage filters
    'filterChemRound', 'filterChemIngredient', 'filterChemBlockRound', 'filterChemBlock', 'filterChemBlockIngredient',
    // Fertilizer Application Record filters
    'fertRecordRound',
    // Chemical Application Record filters
    'chemRecordItem',
    // Field Planting Record filters
    'plantRecordItem',
    // Dashboard date filter
    'dashFrom', 'dashTo',
];

function isSafeAction(onclickAttr) {
    if (!onclickAttr) return true; // no handler at all → harmless (e.g. plain links)
    return VIEW_LOCK_SAFE_ACTIONS.some(fragment => onclickAttr.includes(fragment));
}

// Tracks which sections already have a MutationObserver attached, so we
// don't create duplicates every time applyViewOnlyLock() is called.
const _viewLockObservedSections = {};

function applyViewOnlyLock(sectionId) {
    _applyViewOnlyLockNow(sectionId);

    // Many sections rebuild their tables/cards with fresh, fully-enabled
    // buttons every time data changes (e.g. Stock Summary after "Apply
    // Filters", Chemical Usage's ingredient table after refreshAll()).
    // A MutationObserver re-asserts the lock automatically whenever the
    // section's DOM changes, so newly-injected Edit/Delete buttons never
    // slip through still enabled — regardless of the order other render
    // calls happen to run in relative to this function.
    if (!_viewLockObservedSections[sectionId]) {
        const section = document.getElementById(sectionId);
        if (section) {
            const observer = new MutationObserver(() => {
                _applyViewOnlyLockNow(sectionId);
            });
            observer.observe(section, { childList: true, subtree: true });
            _viewLockObservedSections[sectionId] = observer;
        }
    }
}

// Applies (or clears) the read-only lock for one section. Designed to be
// safely re-entrant: it only ever writes a property/class when the value
// actually needs to change, so when the MutationObserver above reacts to
// this function's own DOM edits and calls it again, the second pass finds
// nothing left to change and does not trigger a further mutation — no
// guard flags or timers required, and no risk of an infinite loop.
function _applyViewOnlyLockNow(sectionId) {
    const session = loadSession();
    if (!session) return;

    const section = document.getElementById(sectionId);
    if (!section) return;

    const access     = getSectionAccess(session, sectionId);
    // 'view' is intentionally read-only. 'none' means the user has no
    // business being in this section at all (e.g. useradmin for a normal
    // user) — lock it down the same way, as a safety net in case this
    // section ever ends up displayed despite the normal nav guard (for
    // example, a stale "active" class left over from a previous user's
    // session on a shared device).
    const isReadOnly = session.role !== 'superadmin' && (access === 'view' || access === 'none');

    if (!isReadOnly) {
        // Re-enable everything (covers the case where access just changed
        // from view to edit, or the section was unlocked).
        // Skip elements explicitly frozen by the estate module — those stay
        // disabled regardless of access level.
        section.querySelectorAll('input, select, textarea, button').forEach(el => {
            if (el.disabled) el.disabled = false;
            if (el.classList.contains('view-locked-field')) el.classList.remove('view-locked-field');
        });
        // Restore clickable non-button elements (e.g. photo upload card divs)
        section.querySelectorAll('div[onclick], span[onclick]').forEach(el => {
            el.style.pointerEvents = '';
            el.style.opacity = '';
            el.style.cursor = '';
            el.classList.remove('view-locked-field');
        });
        const existingBanner = section.querySelector('.view-only-banner');
        if (existingBanner) existingBanner.remove();
        return;
    }

    // Lock all native form controls EXCEPT the filter/search fields that
    // are explicitly allowed to remain usable in view-only mode.
    section.querySelectorAll('input, select, textarea').forEach(el => {
        if (VIEW_LOCK_ALLOWED_FIELD_IDS.includes(el.id)) {
            if (el.disabled) el.disabled = false;
            return;
        }
        if (!el.disabled) el.disabled = true;
        if (!el.classList.contains('view-locked-field')) el.classList.add('view-locked-field');
    });

    // Lock buttons that perform a mutating action (anything not in the
    // safe-action allow-list above)
    section.querySelectorAll('button').forEach(btn => {
        const handler = btn.getAttribute('onclick') || '';
        if (isSafeAction(handler)) {
            if (btn.disabled) btn.disabled = false;
            return;
        }
        if (!btn.disabled) btn.disabled = true;
        if (!btn.classList.contains('view-locked-field')) btn.classList.add('view-locked-field');
    });

    // Lock non-button clickable elements (e.g. photo upload card divs) that
    // perform a mutating action. These can't use the `disabled` attribute so
    // pointer-events:none is used instead.
    section.querySelectorAll('div[onclick], span[onclick]').forEach(el => {
        const handler = el.getAttribute('onclick') || '';
        if (isSafeAction(handler)) {
            el.style.pointerEvents = '';
            el.style.opacity = '';
            el.style.cursor = '';
            return;
        }
        el.style.pointerEvents = 'none';
        el.style.opacity = '0.5';
        el.style.cursor = 'default';
        if (!el.classList.contains('view-locked-field')) el.classList.add('view-locked-field');
    });

    // Export buttons use addEventListener (no onclick attribute) so they pass
    // through isSafeAction undetected — disable them explicitly for view-only users.
    ['#exportExcelBtn', '#exportLedgerBtn'].forEach(sel => {
        const exportBtn = section.querySelector(sel);
        if (exportBtn) {
            if (!exportBtn.disabled) exportBtn.disabled = true;
            if (!exportBtn.classList.contains('view-locked-field')) exportBtn.classList.add('view-locked-field');
        }
    });

    // Friendly read-only banner at the top of the section — only inserted
    // if not already present, so re-runs don't keep removing/re-adding it.
    if (!section.querySelector('.view-only-banner')) {
        const banner = document.createElement('div');
        banner.className = 'view-only-banner';
        banner.setAttribute('data-i18n', 'view_only_banner');
        banner.style.cssText = 'background:#FEF3C7;border:1px solid #FCD34D;color:#92400E;' +
            'padding:10px 16px;border-radius:8px;margin-bottom:16px;font-size:13px;font-weight:600;' +
            'display:flex;align-items:center;gap:8px;';
        banner.innerHTML = (I18N[currentLang] || I18N['en']).view_only_banner;
        section.insertBefore(banner, section.firstChild);
    }
}

// Nav click permission guard is now enforced directly inside the primary
// navButtons click handler above (see NAVIGATION section), so it actually
// blocks restricted section switches instead of just showing an alert
// after the section has already changed.

// ── Logout ─────────────────────────────────────────────────────────
function logoutUser() {
    if (!confirm('Sign out?')) return;
    stopStatusWatcher();
    clearSession();
    sessionStorage.removeItem('opp_active_section');
    try { Object.keys(localStorage).filter((k) => /^sb-.*-auth-token$/.test(k)).forEach((k) => localStorage.removeItem(k)); } catch (e) {}
    // Sign out of PORT and of MJM Intranet (no automatic Super Admin sign-in any more)
    supabaseClient.auth.signOut().catch(e => console.warn('[Auth] signOut error', e)).finally(() => {
        window.location.href = 'https://mjm.opispro.com/?gw_logout=1';
    });
}

// Auto-logout when an admin deactivates the currently logged-in user.
// Called by the status watcher — no confirmation dialog.
function forceLogoutInactive() {
    clearSession();
    supabaseClient.auth.signOut().catch(() => {});
    ['loginEmail', 'loginPassword'].forEach(function(id) {
        var el = document.getElementById(id);
        if (el) el.value = '';
    });
    var errEl = document.getElementById('loginError');
    if (errEl) { errEl.textContent = 'Your account has been deactivated. Please contact your administrator.'; errEl.classList.remove('hidden'); }
    document.getElementById('sidebarEstate').value = '';
    updateAppTitle('');
    document.getElementById('appLayout').classList.add('hidden');
    var overlay = document.getElementById('authOverlay');
    overlay.scrollTop = 0;
    overlay.style.display = 'flex';
    document.querySelectorAll('.page-section').forEach(function(sec) {
        sec.classList.toggle('active', sec.id === 'dashboard');
    });
    document.querySelectorAll('.nav-item[data-target]').forEach(function(btn) {
        btn.classList.toggle('active', btn.getAttribute('data-target') === 'dashboard');
    });
    sessionStorage.removeItem('opp_active_section');
    stopStatusWatcher();
}

var _statusWatcherInterval = null;
var _statusWatcherVisibility = null;
var _statusRealtimeChannel  = null;
var _activityListener = null;
var _lastActiveFlush = 0;
var _ACTIVITY_THROTTLE_MS = 2 * 60 * 1000; // write at most once per 2 minutes

function _flushLastActive() {
    var session = loadSession();
    if (!session || (!session.id && !session.email)) return;
    var now = Date.now();
    if (now - _lastActiveFlush < _ACTIVITY_THROTTLE_MS) return;
    _lastActiveFlush = now;
    var ts = new Date().toISOString();
    if (session.id) {
        supabaseClient.from(USERS_TABLE).update({ last_active: ts }).eq('id', session.id).then(function(){}).catch(function(){});
    } else {
        supabaseClient.from(USERS_TABLE).update({ last_active: ts }).eq('email', session.email).then(function(){}).catch(function(){});
    }
}

function stopStatusWatcher() {
    if (_statusRealtimeChannel) {
        try { supabaseClient.removeChannel(_statusRealtimeChannel); } catch (e) {}
        _statusRealtimeChannel = null;
    }
    if (_statusWatcherInterval) { clearInterval(_statusWatcherInterval); _statusWatcherInterval = null; }
    if (_statusWatcherVisibility) { document.removeEventListener('visibilitychange', _statusWatcherVisibility); _statusWatcherVisibility = null; }
    if (_activityListener) { document.removeEventListener('click', _activityListener); _activityListener = null; }
}

async function checkSessionStatus() {
    var session = loadSession();
    if (!session || !session.email) return;
    if (session.role === 'superadmin') return;
    try {
        var result = await supabaseClient
            .from(USERS_TABLE)
            .select('status')
            .eq('email', session.email)
            .maybeSingle();
        if (result.error) return;
        if (result.data && result.data.status === 'inactive') forceLogoutInactive();
    } catch (e) {}
}

function startStatusWatcher() {
    stopStatusWatcher();
    var session = loadSession();
    if (!session || !session.email) return;

    // Status polling + realtime deactivation only applies to non-superadmin users
    if (supabaseClient && session.role !== 'superadmin') {
        // Realtime: instant logout the moment the admin flips status to inactive
        _statusRealtimeChannel = supabaseClient
            .channel('status-watch-' + session.email.replace(/[^a-z0-9]/gi, '_'))
            .on('postgres_changes', {
                event: 'UPDATE',
                schema: 'public',
                table: USERS_TABLE,
                filter: 'email=eq.' + session.email
            }, function(payload) {
                if (payload.new && payload.new.status === 'inactive') forceLogoutInactive();
            })
            .subscribe();

        // Fallback: poll every 30s and check on tab focus
        _statusWatcherInterval = setInterval(checkSessionStatus, 30000);
    }
    _statusWatcherVisibility = function() {
        if (document.visibilityState === 'visible') checkSessionStatus();
    };
    document.addEventListener('visibilitychange', _statusWatcherVisibility);

    // Update last_active whenever the user clicks anywhere in the app (throttled)
    _lastActiveFlush = 0;
    _activityListener = function() { _flushLastActive(); };
    document.addEventListener('click', _activityListener);
}

/**
 * Called when the user changes the estate selector in the sidebar after login.
 * Updates the active session so the selected estate is reflected everywhere.
 */
/**
 * Updates the sidebar h1 and mobile top bar h1 to show the selected
 * estate name. Falls back to "🌴 OilPalm Stock" when no estate selected.
 */
function updateAppTitle(estate) { return; // sidebar title is static
    const title = estate ? `🌴 ${estate}` : '';
    const sidebarTitle = document.getElementById('sidebarAppTitle');
    const mobileTitle  = document.getElementById('mobileAppTitle');
    if (sidebarTitle) sidebarTitle.textContent = title;
    if (mobileTitle)  mobileTitle.textContent  = title;
}

function onSidebarEstateChange() {
    const session = loadSession();
    if (!session) return;
    const newEstate = document.getElementById('sidebarEstate').value;
    if (!newEstate) {
        showEstateBlankState();
        return;
    }

    // Hide blank state — estate is now selected
    hideEstateBlankState();

    // Update active estate globally
    activeEstate    = newEstate;
    session.estate  = newEstate;
    saveSession(session);
    if (session.company_id) { try { localStorage.setItem('port_location:' + session.company_id, newEstate); } catch(e) {} }

    // Update the app title
    updateAppTitle(newEstate);

    // Load cached data for new estate immediately, then fetch fresh from Supabase
    loadEstateData(newEstate);
    refreshAll();
    const _mrSec = document.getElementById('mgmtreport');
    if (_mrSec && _mrSec.classList.contains('active')) renderMgmtReport();
    // Explicitly render sections with cached data right away
    renderManuringRounds();
    renderManuringHistory();
    renderRoundProgress();
    renderFieldMaintRounds();
    loadFromSupabase();
}

function toggleEditPermissionsSection() {
    const roleEl      = document.getElementById('editUserRole');
    const role        = roleEl ? roleEl.value : 'estate_user';
    const isAdmin     = role === 'superadmin';
    const permsSection = document.getElementById('editPermissionsSection');
    const estSection   = document.getElementById('editEstatesSection');
    const adminNotice  = document.getElementById('editAdminNotice');
    if (permsSection) permsSection.classList.toggle('hidden', isAdmin);
    if (estSection)   estSection.classList.toggle('hidden', isAdmin);
    if (adminNotice)  adminNotice.classList.toggle('hidden', !isAdmin);
    if (!isAdmin) {
        const sections = role === 'estate_user' ? ESTATE_SECTIONS : ALL_SECTIONS;
        const grid = document.getElementById('editPermissionsGrid');
        if (grid) {
            let _pg = null;
            grid.innerHTML = sections.map(function(s) {
                var header = '';
                if (s.group && s.group !== _pg) {
                    _pg = s.group;
                    header = '<div style="font-size:11px;font-weight:700;color:#15803d;text-transform:uppercase;letter-spacing:.06em;padding:10px 0 4px;border-bottom:1px solid #bbf7d0;margin-bottom:2px;">' + s.group + '</div>';
                }
                return header +
                    '<div class="flex items-center gap-3 py-1 border-b border-green-50 last:border-0">' +
                        '<span class="text-sm flex-1">' + s.label + '</span>' +
                        '<label class="flex items-center gap-1 text-xs cursor-pointer"><input type="radio" name="perm_edit_' + s.id + '" value="none" checked /> None</label>' +
                        '<label class="flex items-center gap-1 text-xs cursor-pointer"><input type="radio" name="perm_edit_' + s.id + '" value="view" /> View</label>' +
                        '<label class="flex items-center gap-1 text-xs cursor-pointer"><input type="radio" name="perm_edit_' + s.id + '" value="edit" /> Edit</label>' +
                    '</div>';
            }).join('');
        }
    }
}

function normalisePermissions(perms) {
    if (!perms) return {};
    if (Array.isArray(perms)) {
        const obj = {};
        perms.forEach(p => { obj[p] = 'edit'; });
        return obj;
    }
    const result = Object.assign({}, perms);
    delete result.__role;
    delete result.__configured;
    return result;
}

// Sections that have a default access level for estate users.
// 'none' is saved explicitly when admin denies one of these so the default
// can be distinguished from "admin never configured this section".
const ESTATE_MOBILE_DEFAULTS = {
    transactions:    'edit',  // estate hub cards — needs edit to record stock
    summary:         'view',  // Stock Transactions bottom nav
    ledger:          'view',  // Stock Summary tab (visible inside summary section)
    dashboard:       'view',  // Dashboard bottom nav
    fertrecord:      'view',  // View Record tab
    chemrecord:      'view',  // View Record tab
    plantrecord:     'view',  // View Record tab
    rainfall:         'edit',  // Rainfall Transactions desktop section
    rainfallreport:   'view',  // Rainfall Report tab
    rainfallsummary:  'none',  // Hidden on mobile — not accessible from Hujan module
    mobile_rainfall:  'edit',  // Mobile-only rainfall add form (hub card)
    tools_mobile_cat: 'edit',  // Mobile Tools category page (navigation hub only)
    estate_baja:      'edit',  // Baja (Fertilizer) mobile module
    estate_racun:     'edit',  // Racun (Chemical) mobile module
    estate_anak:      'edit',  // Anak Sawit (Oil Palm Seedling) mobile module
};

// Maps desktop / sub sections to the Mantap mobile module (permission key) that controls them.
// Keeps permission logic in one place instead of spreading special-cases everywhere.
const ESTATE_SECTION_PARENT = {
    tools:             'tools_mobile_cat', // desktop Tools section → Peralatan mobile
    toolsrecord:       'tools_mobile_cat', // Tools Record tab      → Peralatan mobile
    fertrecord:        'estate_baja',      // Fertilizer Application Record → Baja module
    chemrecord:        'estate_racun',     // Chemical Application Record  → Racun module
    plantrecord:       'estate_anak',      // Field Planting Record        → Anak Sawit module
    rainfallreport:    'mobile_rainfall',  // Monthly Rainfall Record      → Hujan module
    rainfallsummary:   'mobile_rainfall',  // Yearly Rainfall Summary      → Hujan module
};

function getSectionAccess(session, sectionId) {
    if (!session || session.role === 'superadmin') return 'edit';
    // 'home' is the landing/navigation page — never lock it for any role.
    if (sectionId === 'home') return 'edit';
    if (session.role === 'estate_user') {
        // Resolve sub-sections to their controlling parent module permission.
        if (Object.prototype.hasOwnProperty.call(ESTATE_SECTION_PARENT, sectionId)) {
            const parent = ESTATE_SECTION_PARENT[sectionId];
            if (parent === null) return 'edit'; // hub page — always allow
            sectionId = parent;                 // fall through using parent ID
        }
        const perms = normalisePermissions(session.permissions);
        if (sectionId in ESTATE_MOBILE_DEFAULTS) {
            // If admin explicitly saved a value (including 'none'), honour it.
            // If the key is absent the admin never configured it — use the default.
            return Object.prototype.hasOwnProperty.call(perms, sectionId)
                ? perms[sectionId]
                : ESTATE_MOBILE_DEFAULTS[sectionId];
        }
    }
    // hq_user: if permissions have never been configured by an admin
    // (__configured flag absent), default every section to 'view' so the
    // user can at least see data after being assigned an estate.
    // Once an admin saves the user's permissions (even as all-none),
    // __configured is set and the explicit values take over.
    if (session.role === 'hq_user' || session.role === 'admin') { // Admin = HQ User who also manages access (PORT → User Access)
        const rawPerms = session.permissions || {};
        if (!rawPerms.__configured) return 'view';
    }
    const perms = normalisePermissions(session.permissions);
    return perms[sectionId] || 'none';
}

function isEditAllowed(sectionId) {
    const session = loadSession();
    return getSectionAccess(session, sectionId) === 'edit';
}

// useradmin UI functions removed
// ── Auto-resume session on page load ──────────────────────────────
// Last-resort blank-page recovery: if window finishes loading and neither the
// app layout nor the auth overlay is visible, something in the boot sequence
// silently failed (an uncaught async throw, an unresolved await, etc.).
// Force-reveal the app layout when a valid intranet session is cached, or
// show the auth overlay so the user can re-open from MJM Intranet.
// Blank-page watchdog: fires 300 ms after DOMContentLoaded so it catches boot
// failures regardless of how long the page takes to fully load. If the page is
// still blank (neither appLayout nor authOverlay visible) it reloads with a
// fresh cache-busting URL the first time, then force-reveals on the second.
// Skip during the SSO sign-in flow (?gw_token=…) which legitimately takes >300 ms.
document.addEventListener('DOMContentLoaded', function () {
    setTimeout(function () {
        if (window.location.search.indexOf('gw_token=') !== -1) return;
        var _al = document.getElementById('appLayout');
        var _ao = document.getElementById('authOverlay');
        if (_al && getComputedStyle(_al).display !== 'none') return;
        if (_ao && getComputedStyle(_ao).display !== 'none') return;
        // Page is blank — reload once with a fresh URL to bypass all caches.
        var _hasLR = window.location.search.indexOf('_lr=') !== -1;
        if (!_hasLR) {
            try {
                var _u = new URL(window.location.href);
                _u.searchParams.set('_lr', '1');
                _u.searchParams.set('_t', Date.now());
                window.location.replace(_u.pathname + _u.search + (window.location.hash || ''));
            } catch (_e) { window.location.reload(); }
            return;
        }
        // Already reloaded — force-reveal directly.
        var _pa = document.getElementById('pre-auth-hide');   if (_pa) _pa.remove();
        try {
            var _s2 = JSON.parse(localStorage.getItem('opp_auth_session') || 'null');
            if (_s2 && _s2.via === 'intranet' && _al) { _al.classList.remove('hidden'); return; }
        } catch (_e2) {}
        if (_ao) _ao.style.display = 'flex';
    }, 300);
});

window.addEventListener('load', function () {
    setTimeout(function () {
        var _layout  = document.getElementById('appLayout');
        var _overlay = document.getElementById('authOverlay');
        var _layoutVisible  = _layout  && getComputedStyle(_layout).display  !== 'none';
        var _overlayVisible = _overlay && getComputedStyle(_overlay).display !== 'none';
        if (_layoutVisible || _overlayVisible) return; // something is already showing — OK
        console.warn('[last-resort] page still blank after 500 ms; recovering');
        var _preAuth   = document.getElementById('pre-auth-hide');
        if (_preAuth)   _preAuth.remove();
        try {
            var _s = JSON.parse(localStorage.getItem('opp_auth_session') || 'null');
            if (_s && _s.via === 'intranet' && _layout) {
                _layout.classList.remove('hidden');
                return;
            }
        } catch (_e) {}
        if (_overlay) _overlay.style.display = 'flex';
    }, 500);
});

document.addEventListener('DOMContentLoaded', async () => {
    try {
        // Apply saved language preference regardless of login state
        setLang(localStorage.getItem('opp_lang') || 'en');
    } catch (_initErr) {
        console.warn('[DOMContentLoaded init]', _initErr);
    }

    // Sign-in from MJM Intranet: ?gw_token=… wins over any cached session
    // (so switching Intranet users works). See signInFromIntranet().
    const _gwParams = new URLSearchParams(window.location.search);
    if (_gwParams.get('gw_token')) {
        await signInFromIntranet(_gwParams.get('gw_token'), _gwParams.get('module') === 'report' ? 'report' : 'stock', gwCompanyHints(_gwParams));
        if (navigator.onLine) drainSyncQueue();
        return;
    }

    // Only a session that came from MJM Intranet (stock-sso) may open the app.
    // Anything else (old password sign-in, old auto Super Admin) is cleared and
    // the page shows "open from MJM Intranet".
    {
        const _s = loadSession();
        if (!_s || _s.via !== 'intranet') {
            localStorage.removeItem(AUTH_KEYS.session);
            try { await supabaseClient.auth.signOut(); } catch (e) {}
            var _pah0 = document.getElementById('pre-auth-hide'); if (_pah0) _pah0.remove();
            document.getElementById('authOverlay').style.display = 'flex';
            return;
        }
    }

    // Quick resume from sessionStorage so the app appears instantly on refresh.
    const localSession = loadSession();
    if (localSession) {
        try {
            bootApp(localSession);
        } catch (_bootErr) {
            console.error('[boot] bootApp failed', _bootErr);
            // Only show the sign-in screen if the app layout was never revealed.
            // If the reveal already happened, something crashed after boot — keep
            // the layout visible rather than covering it with the sign-in screen.
            const _al = document.getElementById('appLayout');
            if (!_al || _al.classList.contains('hidden')) {
                var _pah1 = document.getElementById('pre-auth-hide'); if (_pah1) _pah1.remove();
                const _ao = document.getElementById('authOverlay');
                if (_ao) _ao.style.display = 'flex';
                return;
            }
        }
        // Portal deep link: re-force section from opp_pending_nav (set by portal before navigation).
        // This runs synchronously right after bootApp and again at several async checkpoints to
        // counteract any post-boot async operation that might reset sections back to home.
        (function() {
            try {
                var _pnav = JSON.parse(localStorage.getItem('opp_pending_nav') || 'null');
                if (!_pnav || !_pnav.section || (Date.now() - (_pnav.ts || 0)) >= 15000) return;
                var _pnavSid = _pnav.section;
                // Don't interfere with rainfall — handled by navigateToFirstRainfallSection
                if (_pnavSid === 'rainfall') { try { localStorage.removeItem('opp_pending_nav'); } catch(e) {} return; }
                var _pnavApplied = false; // true once we've put the section in view at least once
                var _pnavDone = false;   // true once we stop caring (user navigated away or section stable)
                function _pnavApply() {
                    if (_pnavDone) return;
                    // After the first apply, check if the user has manually navigated elsewhere.
                    // navToSection() / nav-item click handlers both update sessionStorage so this
                    // detects user interaction reliably without hooking every click handler.
                    if (_pnavApplied) {
                        var _ss = '';
                        try { _ss = sessionStorage.getItem('opp_active_section') || ''; } catch(e) {}
                        if (_ss && _ss !== _pnavSid) {
                            _pnavDone = true; // user navigated away — respect their choice
                            try { localStorage.removeItem('opp_pending_nav'); } catch(e) {}
                            return;
                        }
                    }
                    var _cur = document.querySelector('.page-section.active');
                    if (_cur && _cur.id === _pnavSid) {
                        _pnavApplied = true;
                        try { localStorage.removeItem('opp_pending_nav'); } catch(e) {} // satisfied — clear so it can't fire on the next page
                        return;
                    }
                    // Cross-module routing: if section is on a different page, redirect
                    if (!document.getElementById(_pnavSid) && SECTION_MODULE_MAP[_pnavSid]) {
                        sessionStorage.setItem('opp_active_section', _pnavSid);
                        sessionStorage.setItem('opp_explicit_nav', '1');
                        try { localStorage.removeItem('opp_pending_nav'); } catch(e) {}
                        window.location.href = './' + SECTION_MODULE_MAP[_pnavSid];
                        return;
                    }
                    document.querySelectorAll('.page-section').forEach(function(s) { s.classList.remove('active'); });
                    var _el = document.getElementById(_pnavSid);
                    if (_el) {
                        _el.classList.add('active');
                        var _ap = document.getElementById('appLayout');
                        if (_ap) _ap.classList.toggle('home-mode', _pnavSid === 'home');
                        document.querySelectorAll('.nav-item').forEach(function(b) { b.classList.remove('active'); });
                        var _nb = document.querySelector('.nav-item[data-target="' + _pnavSid + '"]');
                        if (_nb) _nb.classList.add('active');
                        try { sessionStorage.setItem('opp_active_section', _pnavSid); } catch(e) {}
                        _pnavApplied = true;
                    }
                }
                _pnavApply();                        // synchronous: right after bootApp
                setTimeout(_pnavApply, 50);          // after microtasks
                setTimeout(_pnavApply, 300);         // after fast async (Supabase getSession)
                setTimeout(_pnavApply, 1000);        // after medium async
                setTimeout(_pnavApply, 3000);        // after slow async
                setTimeout(function() {
                    _pnavApply();
                    try { localStorage.removeItem('opp_pending_nav'); } catch(e) {} // cleanup after last attempt
                }, 5000);
            } catch(_pnavErr) {}
        })();
        // Do NOT return — always do the Supabase check below to catch
        // permission changes made by an admin while this user was logged in.
    }

    // Always verify / refresh against Supabase Auth:
    //   - If no localSession: this is the only boot path (tab reopen, etc.)
    //   - If localSession exists: silently sync permissions; re-apply nav if anything changed
    try {
        const { data: { session: authSession } } = await supabaseClient.auth.getSession();
        // If the local session exists but Supabase auth has expired, force re-login so
        // the user gets a fresh JWT. Without it, all Supabase queries run as anon and
        // fail with "permission denied".
        if (!authSession && localSession && localSession.email) {
            console.warn('[Auth] Supabase session expired for', localSession.email, '— forcing re-login');
            clearSession();
            supabaseClient.auth.signOut().catch(() => {});
            window.location.reload();
            return;
        }
        if (authSession && authSession.user) {
            const email = authSession.user.email;

            // Super Admin — only boot if not already booted
            if (email === SUPER_ADMIN.email) {
                if (!localSession) {
                    const saProfile = await fetchUserByEmail(SUPER_ADMIN.email);
                    const session = {
                        id:          saProfile ? saProfile.id : undefined,
                        email:       SUPER_ADMIN.email,
                        name:        SUPER_ADMIN.name,
                        estate:      '',
                        role:        'superadmin',
                        permissions: ALL_SECTIONS.map(s => s.id),
                    };
                    saveSession(session);
                    bootApp(session);
                }
                return;
            }

            const user = await fetchUserByEmail(email);
            if (user) {
                // Role, page access and locations come from the MJM Intranet sign-in and
                // PORT → User Access for the company chosen on the front page; they are
                // kept as they are (changes apply at the next Intranet sign-in). Only the
                // name is refreshed here. Keeping the whole session also keeps its
                // "signed in from MJM Intranet" mark.
                const freshSession = Object.assign({}, localSession || {}, {
                    id:    user.id,
                    email: user.email,
                    name:  user.name,
                });
                if (!localSession) {
                    freshSession.estates = user.estates || [];
                    freshSession.estate = '';
                    freshSession.role = user.role || 'user';
                    freshSession.permissions = user.permissions || {};
                }
                saveSession(freshSession);

                if (!localSession) {
                    // No cached session — full boot with fresh data
                    bootApp(freshSession);
                } else if (localSession.email === freshSession.email) {
                    // Already booted — just re-apply nav if permissions or role changed
                    const permsBefore = JSON.stringify(localSession.permissions);
                    const permsAfter  = JSON.stringify(freshSession.permissions);
                    if (permsBefore !== permsAfter || localSession.role !== freshSession.role) {
                        applyNavPermissions(freshSession);
                        // Also redirect away from any section now inaccessible under new permissions
                        if (freshSession.role !== 'superadmin') {
                            {
                                const _curActive = document.querySelector('.page-section.active');
                                if (_curActive) {
                                    if (getSectionAccess(freshSession, _curActive.id) === 'none') {
                                        const _firstAcc = ALL_SECTIONS.find(s => getSectionAccess(freshSession, s.id) !== 'none');
                                        if (_firstAcc) navToSection(_firstAcc.id);
                                    }
                                }
                            }
                        }
                    }
                }
            }
        }
    } catch (e) {
        console.warn('[Auth] Could not refresh session from Supabase Auth', e);
    }

    // If there are pending offline writes from a previous session, try to
    // sync them now that the page has loaded (and presumably is online).
    if (navigator.onLine) {
        drainSyncQueue();
    }
});
/* =================================================================
   RESPONSIVE SIDEBAR — mobile hamburger toggle
   ================================================================= */
function toggleSidebar() {
    const sidebar  = document.getElementById('sidebar');
    const overlay  = document.getElementById('sidebarOverlay');
    const closeBtn = document.getElementById('sidebarCloseBtn');
    const isOpen   = sidebar.classList.contains('open');
    if (isOpen) {
        closeSidebar();
    } else {
        sidebar.classList.add('open');
        overlay.classList.add('open');
        if (closeBtn) closeBtn.style.display = 'block';
    }
}

function closeSidebar() {
    const sidebar  = document.getElementById('sidebar');
    const overlay  = document.getElementById('sidebarOverlay');
    const closeBtn = document.getElementById('sidebarCloseBtn');
    sidebar.classList.remove('open');
    overlay.classList.remove('open');
    if (closeBtn) closeBtn.style.display = 'none';
}

// Show/hide close button and mobileTopBar based on screen width
function applyResponsiveState() {
    const isMobile = window.innerWidth < 768;
    const topBar   = document.getElementById('mobileTopBar');
    const closeBtn = document.getElementById('sidebarCloseBtn');
    if (topBar)   topBar.style.display   = isMobile ? 'flex' : 'none';
    if (closeBtn) closeBtn.style.display = 'none'; // only show when sidebar is open on mobile
    if (!isMobile) {
        // Ensure sidebar is always visible and overlay is hidden on desktop
        const sidebar = document.getElementById('sidebar');
        const overlay = document.getElementById('sidebarOverlay');
        if (sidebar) sidebar.classList.remove('open');
        if (overlay) overlay.classList.remove('open');
    }
}

window.addEventListener('resize', applyResponsiveState);
document.addEventListener('DOMContentLoaded', applyResponsiveState);

// Auto-close sidebar on mobile when a nav item is tapped
document.addEventListener('DOMContentLoaded', () => {
    document.querySelectorAll('[data-target]').forEach(btn => {
        btn.addEventListener('click', () => {
            if (window.innerWidth < 768) closeSidebar();
        });
    });
});

/* -----------------------------------------------------------------
   ESTATE BLANK STATE
   Shows a centred overlay when no estate is selected, but never on
   the home section (home cards don't need an estate).
   ----------------------------------------------------------------- */
function showEstateBlankState() {
    // On module pages (dashboard.html, records.html, etc.) #home doesn't exist
    // — blank-state hiding is irrelevant there, so bail out immediately.
    if (!document.getElementById('home')) return;
    const homeActive = document.getElementById('home');
    if (homeActive && homeActive.classList.contains('active')) return;
    const el = document.getElementById('estateBlankState');
    if (el) el.style.display = 'flex';
    const mc = document.getElementById('mainContent');
    if (mc) mc.style.visibility = 'hidden';
}

function hideEstateBlankState() {
    const el = document.getElementById('estateBlankState');
    if (el) el.style.display = 'none';
    const mc = document.getElementById('mainContent');
    if (mc) mc.style.visibility = 'visible';
}
/* =================================================================
   FIELD MAINTENANCE PROGRAM
   All functions are purely additive — no existing code is touched.
   ================================================================= */

// Tracks which round (if any) is being edited
let editingFmRoundId = null;

/**
 * Rebuilds the block-checkbox grid inside the Field Maintenance form.
 * Called by refreshAll() so it stays in sync with Location Area.
 * @param {string[]} [checkedBlocks] — pre-tick these block names (used during edit)
 */
function renderFmBlocksGrid(checkedBlocks) {
    const grid = document.getElementById('fmBlocksGrid');
    if (!grid) return;
    if (estateBlocks.length === 0) {
        grid.innerHTML = '<p class="text-xs text-gray-400 col-span-full italic">No blocks registered yet. Add blocks in Estate Info first.</p>';
        return;
    }
    grid.innerHTML = estateBlocks.map(r => {
        const lbl = _estateBlockLabel(r);
        return `
        <label class="flex items-center gap-2 text-sm cursor-pointer select-none">
            <input type="checkbox" class="fm-block-cb accent-green-700 w-4 h-4"
                value="${lbl}"
                ${checkedBlocks && checkedBlocks.includes(lbl) ? 'checked' : ''} />
            <span>${lbl}</span>
            <span class="text-xs text-gray-400">(${r.palm_count || 0} palms)</span>
        </label>`;
    }).join('');
}

/** Tick or untick all block checkboxes in the Field Maintenance form. */
function fmSelectAllBlocks(check) {
    document.querySelectorAll('.fm-block-cb').forEach(cb => cb.checked = check);
}

/** Save or update a Field Maintenance round. Called by the Save Round button. */
function saveFieldMaintRound() {
    const name         = document.getElementById('fmName').value.trim();
    const notes        = document.getElementById('fmNotes').value.trim();
    const targetPeriod = document.getElementById('fmTargetPeriod').value;
    const maintType    = document.getElementById('fmMaintType').value.trim();
    const blocks       = [...document.querySelectorAll('.fm-block-cb:checked')].map(cb => cb.value);

    if (!name) { alert('Please enter a Round Name.'); return; }

    const today = new Date().toISOString().slice(0, 10);
    const fmSubmitBtn = document.getElementById('fmSubmitBtn');
    btnLoadThen(fmSubmitBtn, () => {

    if (editingFmRoundId) {
        // UPDATE existing round
        const idx = fieldMaintRounds.findIndex(r => String(r.id) === String(editingFmRoundId));
        if (idx < 0) { editingFmRoundId = null; btnDone(fmSubmitBtn); return; }
        fieldMaintRounds[idx] = {
            ...fieldMaintRounds[idx],  // preserve id, createdAt, active
            name, blocks, notes, targetPeriod, maintType
        };
        btnDone(fmSubmitBtn);
        cancelEditFieldMaintRound();
    } else {
        // CREATE new round
        fieldMaintRounds.push({ id: Date.now(), name, blocks, notes, targetPeriod, maintType, createdAt: today, active: true });
        document.getElementById('fmName').value          = '';
        document.getElementById('fmNotes').value         = '';
        document.getElementById('fmTargetPeriod').value  = '';
        document.getElementById('fmMaintType').value     = '';
        document.querySelectorAll('.fm-block-cb').forEach(cb => cb.checked = false);
    }

    save(STORAGE_KEYS.fieldMaintRounds, fieldMaintRounds);
    renderFieldMaintRounds();
    btnDone(fmSubmitBtn);
    showMaintListPanel();
    });
}

/** Pre-fill the form to edit an existing round. */
function startEditFmRound(id) {
    const r = fieldMaintRounds.find(x => String(x.id) === String(id));
    if (!r) return;
    document.getElementById('fmName').value          = r.name;
    document.getElementById('fmNotes').value         = r.notes || '';
    document.getElementById('fmTargetPeriod').value  = r.targetPeriod || '';
    document.getElementById('fmMaintType').value     = r.maintType || '';
    renderFmBlocksGrid(r.blocks || []);
    editingFmRoundId = id;
    document.getElementById('fmSubmitBtn').textContent = 'Update Round';
    document.getElementById('fmFormTitle').textContent = 'Edit Maintenance Round';
    showAddMaintPanel(true);
}

function showAddMaintPanel(isEdit) {
    document.getElementById('fmListPanel').classList.add('hidden');
    document.getElementById('fmFormPanel').classList.remove('hidden');
    if (!isEdit) {
        document.getElementById('fmFormTitle').textContent = 'Add Maintenance Round';
        document.getElementById('fmSubmitBtn').textContent = 'Save Round';
    }
}
function showMaintListPanel() {
    document.getElementById('fmFormPanel').classList.add('hidden');
    document.getElementById('fmListPanel').classList.remove('hidden');
}

/** Reset the form back to Add mode. */
function cancelEditFieldMaintRound() {
    editingFmRoundId = null;
    document.getElementById('fmName').value          = '';
    document.getElementById('fmNotes').value         = '';
    document.getElementById('fmTargetPeriod').value  = '';
    document.getElementById('fmMaintType').value     = '';
    document.querySelectorAll('.fm-block-cb').forEach(cb => cb.checked = false);
    document.getElementById('fmSubmitBtn').textContent = 'Save Round';
    document.getElementById('fmFormTitle').textContent = 'Add Maintenance Round';
    showMaintListPanel();
}

/** Delete a maintenance round after confirmation. */
function deleteFmRound(id) {
    const r = fieldMaintRounds.find(x => String(x.id) === String(id));
    if (!r) return;
    if (!confirm(`Delete maintenance round "${r.name}"?\nThis cannot be undone.`)) return;
    fieldMaintRounds = fieldMaintRounds.filter(x => String(x.id) !== String(id));
    save(STORAGE_KEYS.fieldMaintRounds, fieldMaintRounds);
    renderFieldMaintRounds();
}

/** Toggle the active flag on a maintenance round and sync immediately. */
function toggleFmRoundActive(id, isActive) {
    const idx = fieldMaintRounds.findIndex(x => String(x.id) === String(id));
    if (idx < 0) return;
    fieldMaintRounds[idx].active = isActive;
    save(STORAGE_KEYS.fieldMaintRounds, fieldMaintRounds);
    renderFieldMaintRounds();
    // Refresh any open Record Stock dropdown so the change takes effect immediately
    updateManuringVisibility();
}

/** Render the Defined Maintenance Rounds table. */
function renderFieldMaintRounds() {
    const body = document.getElementById('fmRoundsBody');
    if (!body) return;
    body.innerHTML = '';

    if (fieldMaintRounds.length === 0) {
        body.innerHTML = `<tr><td colspan="8" class="px-3 py-4 text-center text-gray-500">${currentLang==='ms'?'Tiada pusingan penyelenggaraan ditetapkan lagi.':'No maintenance rounds defined yet.'}</td></tr>`;
        return;
    }

    const sortedFmRounds = fieldMaintRounds.slice().sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
    sortedFmRounds.forEach(r => {
        const isActive = r.active !== false; // default true when field absent
        const blocksHtml = r.blocks && r.blocks.length > 0
            ? r.blocks.map(b =>
                `<span class="inline-block bg-green-100 text-green-800 text-xs px-2 py-0.5 rounded-full mr-1 mb-1">${b}</span>`
              ).join('')
            : `<span class="text-gray-400 text-xs italic">${currentLang==='ms'?'Semua blok':'All blocks'}</span>`;

        const tr = document.createElement('tr');
        tr.className = `border-b border-green-100 hover:bg-green-50${isActive ? '' : ' opacity-60'}`;
        tr.innerHTML = `
            <td class="px-3 py-2 font-semibold">🔧 ${r.name}</td>
            <td class="px-3 py-2">${r.maintType ? `<span class="inline-block bg-amber-100 text-amber-800 text-xs px-2 py-0.5 rounded-full font-semibold">${r.maintType}</span>` : '<span class="text-gray-400 text-xs">—</span>'}</td>
            <td class="px-3 py-2 text-xs text-gray-500">${r.targetPeriod || '—'}</td>
            <td class="px-3 py-2 text-center">
                <input type="checkbox" ${isActive ? 'checked' : ''}
                    style="width:16px;height:16px;accent-color:#16a34a;cursor:pointer;"
                    onchange="toggleFmRoundActive('${r.id}', this.checked)"
                    title="${isActive ? 'Active — appears in Record Stock dropdown' : 'Inactive — hidden from Record Stock dropdown'}">
            </td>
            <td class="px-3 py-2">${blocksHtml}</td>
            <td class="px-3 py-2 text-gray-600 italic text-sm">${r.notes || '—'}</td>
            <td class="px-3 py-2 text-xs text-gray-400">${r.createdAt || '—'}</td>
            <td class="px-3 py-2 whitespace-nowrap">
                <button class="text-xs bg-blue-100 hover:bg-blue-200 text-blue-800 font-semibold px-3 py-1 rounded mr-1"
                    onclick="startEditFmRound('${r.id}')">✏️ ${currentLang==='ms'?'Edit':'Edit'}</button>
                <button class="text-xs bg-red-100 hover:bg-red-200 text-red-800 font-semibold px-3 py-1 rounded"
                    onclick="deleteFmRound('${r.id}')">🗑 ${currentLang==='ms'?'Padam':'Delete'}</button>
            </td>`;
        body.appendChild(tr);
    });
}
/* =================================================================
   MAINTENANCE PROGRESS & CHEMICAL USAGE
   All functions purely additive — no existing code touched.
   ================================================================= */

/** Populate dropdowns on the Maintenance Progress page */
function renderMaintProgressDropdowns() {
    // ── Maintenance round dropdown — populated from fieldMaintRounds ──
    const mpRoundSel = document.getElementById('mpRound');
    if (mpRoundSel) {
        const prevRound = mpRoundSel.value;
        mpRoundSel.innerHTML = '<option value="">-- Select Round --</option>' +
            fieldMaintRounds.map(r => `<option value="${r.id}">${r.name}</option>`).join('');
        if (prevRound) mpRoundSel.value = prevRound;
    }

    // ── Block dropdown — filter to the selected round's blocks ──────
    updateMpBlocksByRound();

    // ── Chemical item dropdown — only items with category = Chemical ─
    const ciItemSel = document.getElementById('ciItem');
    if (ciItemSel) {
        const prevCi = ciItemSel.value;
        const chemicals = items.filter(i => i.category === 'Chemical');
        ciItemSel.innerHTML = '<option value="">-- Select Chemical --</option>' +
            chemicals.map(i => `<option value="${i.id}">${i.name} (${i.baseUnit || i.unit || ''})</option>`).join('');
        if (prevCi) ciItemSel.value = prevCi;
    }
}

/**
 * Updates the Block dropdown to show only the blocks belonging to the
 * currently selected Maintenance Round. If no round is selected or the
 * round has no blocks defined, falls back to all registered locations.
 */
function updateMpBlocksByRound() {
    const mpBlockSel = document.getElementById('mpBlock');
    if (!mpBlockSel) return;
    const prevBlock = mpBlockSel.value;

    const mpRoundEl = document.getElementById('mpRound');
    const roundId   = mpRoundEl ? mpRoundEl.value : '';
    const round     = fieldMaintRounds.find(r => String(r.id) === String(roundId));

    // Use the round's blocks if set; otherwise all blocks from its estate info
    const blockNames = roundBlockNames(round);
    mpBlockSel.innerHTML = '<option value="">-- Select Block --</option>' +
        blockNames.map(b => `<option value="${b}">${b}</option>`).join('');

    if (prevBlock && blockNames.includes(prevBlock)) {
        mpBlockSel.value = prevBlock;
    }
}

/** Save a new maintenance area claim */
/** Save (create or update) a maintenance area claim */
function saveMaintClaim() {
    const editId      = document.getElementById('mpEditId').value;
    const roundId     = document.getElementById('mpRound').value;
    const blockName   = document.getElementById('mpBlock').value;
    const claimedArea = parseFloat(document.getElementById('mpClaimedArea').value);
    const month       = document.getElementById('mpMonth').value;

    if (!roundId)                          { alert('Please select a Maintenance Round.'); return; }
    if (!blockName)                        { alert('Please select a Block.'); return; }
    if (!claimedArea || claimedArea <= 0)  { alert('Please enter a valid Claimed Area (> 0).'); return; }
    if (!month)                            { alert('Please select a Month of Claim.'); return; }

    const round = fieldMaintRounds.find(r => String(r.id) === String(roundId));
    if (!round) { alert('Selected round not found.'); return; }

    const mpSaveBtn = document.getElementById('mpSaveBtn');

    // Resolve which path we're on (and confirm overwrite) before showing the spinner.
    if (editId) {
        const idx = maintClaims.findIndex(c => String(c.id) === String(editId));
        if (idx < 0) { cancelEditMaintClaim(); return; }
    } else {
        const existing = maintClaims.findIndex(c =>
            String(c.roundId) === String(roundId) &&
            c.blockName === blockName && c.month === month
        );
        if (existing >= 0 && !confirm(`A claim for "${round.name}" / "${blockName}" in ${month} already exists. Update it?`)) return;
    }

    btnLoadThen(mpSaveBtn, () => {
    if (editId) {
        const idx = maintClaims.findIndex(c => String(c.id) === String(editId));
        maintClaims[idx] = {
            ...maintClaims[idx],
            roundId: round.id, roundName: round.name,
            blockName, claimedArea, month
        };
        btnSuccess(mpSaveBtn, cancelEditMaintClaim);
    } else {
        const existing = maintClaims.findIndex(c =>
            String(c.roundId) === String(roundId) &&
            c.blockName === blockName && c.month === month
        );
        if (existing >= 0) {
            maintClaims[existing].claimedArea = claimedArea;
        } else {
            maintClaims.push({ id: Date.now(), roundId: round.id, roundName: round.name,
                               blockName, claimedArea, month });
        }
        btnSuccess(mpSaveBtn);
        document.getElementById('mpClaimedArea').value = '';
        document.getElementById('mpRound').value       = '';
        document.getElementById('mpBlock').value       = '';
        document.getElementById('mpMonth').value       = '';
    }

    save(STORAGE_KEYS.maintClaims, maintClaims);
    renderMaintProgressTables();

    if (mpSaveBtn) {
        const orig = mpSaveBtn.textContent;
        mpSaveBtn.textContent = '✅ Saved!'; mpSaveBtn.style.background = '#15803d';
        setTimeout(() => { mpSaveBtn.textContent = orig; mpSaveBtn.style.background = ''; }, 1500);
    }
    });
}

/** Pre-fill the claim form for editing */
function startEditMaintClaim(id) {
    const c = maintClaims.find(x => String(x.id) === String(id));
    if (!c) return;
    renderMaintProgressDropdowns(); // ensure dropdowns are populated
    document.getElementById('mpEditId').value          = c.id;
    document.getElementById('mpRound').value           = String(c.roundId);
    updateMpBlocksByRound();
    document.getElementById('mpBlock').value           = c.blockName;
    document.getElementById('mpClaimedArea').value     = c.claimedArea;
    document.getElementById('mpMonth').value           = c.month;
    document.getElementById('mpFormTitle').textContent = '✏️ Edit Maintenance Claim';
    document.getElementById('mpSaveBtn').textContent   = 'Update Claim';
    document.getElementById('mpCancelBtn').classList.remove('hidden');
    document.getElementById('mpFormTitle').scrollIntoView({ behavior: 'smooth', block: 'center' });
}

/** Reset the claim form back to Add mode */
function cancelEditMaintClaim() {
    document.getElementById('mpEditId').value          = '';
    document.getElementById('mpRound').value           = '';
    document.getElementById('mpBlock').value           = '';
    document.getElementById('mpClaimedArea').value     = '';
    document.getElementById('mpMonth').value           = '';
    document.getElementById('mpFormTitle').textContent = '➕ Add Maintenance Claim';
    document.getElementById('mpSaveBtn').textContent   = 'Save Claim';
    document.getElementById('mpCancelBtn').classList.add('hidden');
}

/** Delete a maintenance claim */
function deleteMaintClaim(id) {
    const c = maintClaims.find(x => String(x.id) === String(id));
    if (!c || !confirm(`Delete claim for "${c.roundName}" / "${c.blockName}" (${c.month})?`)) return;
    maintClaims = maintClaims.filter(x => String(x.id) !== String(id));
    save(STORAGE_KEYS.maintClaims, maintClaims);
    renderMaintProgressTables();
}

// ── Chemical Ingredient ──────────────────────────────────────────

/** Save (create or update) a chemical ingredient definition */
function saveChemIngredient() {
    const editId    = document.getElementById('ciEditId').value;
    const name      = document.getElementById('ciName').value.trim();
    const itemId    = document.getElementById('ciItem').value;
    const unit      = document.getElementById('ciUnit').value;
    const maxDosage = parseFloat(document.getElementById('ciMaxDosage').value);
    const density   = parseFloat(document.getElementById('ciDensity').value) || null;

    if (!name)    { alert('Please enter an Ingredient Name.'); return; }
    if (!itemId)  { alert('Please select a Chemical Item.'); return; }

    const item = items.find(i => String(i.id) === String(itemId));
    if (!item) { alert('Selected chemical not found.'); return; }

    const ciSaveBtn = document.getElementById('ciSaveBtn');

    if (editId) {
        const idx = chemIngredients.findIndex(c => String(c.id) === String(editId));
        if (idx < 0) { cancelEditChemIngredient(); return; }
    }

    btnLoadThen(ciSaveBtn, () => {
    if (editId) {
        // ── UPDATE existing ingredient ──
        const idx = chemIngredients.findIndex(c => String(c.id) === String(editId));
        chemIngredients[idx] = {
            ...chemIngredients[idx],
            name, itemId: item.id, itemName: item.name, unit, maxDosage, density
        };
        btnDone(ciSaveBtn);
        cancelEditChemIngredient();
    } else {
        // ── CREATE new ingredient ──
        chemIngredients.push({ id: Date.now(), name, itemId: item.id, itemName: item.name,
                               unit, maxDosage, density });
        btnDone(ciSaveBtn);
        document.getElementById('ciName').value      = '';
        document.getElementById('ciItem').value      = '';
        document.getElementById('ciMaxDosage').value = '';
        document.getElementById('ciDensity').value   = '';
    }

    save(STORAGE_KEYS.chemIngredients, chemIngredients);
    renderCiTable();
    renderMaintProgressTables();
    showChemListPanel();
    });
}

function showAddChemPanel(isEdit) {
    document.getElementById('ciListPanel').classList.add('hidden');
    document.getElementById('ciFormPanel').classList.remove('hidden');
    if (!isEdit) {
        document.getElementById('ciFormTitle').textContent = '🧪 Add Chemical Ingredient';
        document.getElementById('ciSaveBtn').textContent   = 'Save Ingredient';
    }
}
function showChemListPanel() {
    document.getElementById('ciFormPanel').classList.add('hidden');
    document.getElementById('ciListPanel').classList.remove('hidden');
}

/** Pre-fill the chemical ingredient form for editing */
function startEditChemIngredient(id) {
    const ci = chemIngredients.find(x => String(x.id) === String(id));
    if (!ci) return;
    document.getElementById('ciEditId').value          = ci.id;
    document.getElementById('ciName').value            = ci.name;
    document.getElementById('ciItem').value            = String(ci.itemId);
    document.getElementById('ciUnit').value            = ci.unit;
    document.getElementById('ciMaxDosage').value       = ci.maxDosage;
    document.getElementById('ciDensity').value         = ci.density || '';
    document.getElementById('ciFormTitle').textContent = '✏️ Edit Chemical Ingredient';
    document.getElementById('ciSaveBtn').textContent   = 'Update Ingredient';
    showAddChemPanel(true);
}

/** Reset the chemical ingredient form back to Add mode */
function cancelEditChemIngredient() {
    document.getElementById('ciEditId').value          = '';
    document.getElementById('ciName').value            = '';
    document.getElementById('ciItem').value            = '';
    document.getElementById('ciMaxDosage').value       = '';
    document.getElementById('ciDensity').value         = '';
    document.getElementById('ciFormTitle').textContent = '🧪 Add Chemical Ingredient';
    document.getElementById('ciSaveBtn').textContent   = 'Save Ingredient';
    showChemListPanel();
}

/** Delete a chemical ingredient */
function deleteChemIngredient(id) {
    const ci = chemIngredients.find(x => String(x.id) === String(id));
    if (!ci || !confirm(`Delete ingredient "${ci.name}"?`)) return;
    chemIngredients = chemIngredients.filter(c => String(c.id) !== String(id));
    save(STORAGE_KEYS.chemIngredients, chemIngredients);
    renderCiTable();
    renderMaintProgressTables();
}

/** Render the chemical ingredient setup table */
function renderCiTable() {
    const body = document.getElementById('ciTableBody');
    if (!body) return;
    body.innerHTML = '';
    if (chemIngredients.length === 0) {
        _settingsSorted('ci', []);
        body.innerHTML = '<tr><td colspan="5" class="px-3 py-3 text-center text-gray-400">No ingredients defined yet.</td></tr>';
        return;
    }
    _settingsSorted('ci', chemIngredients.slice()).forEach(ci => {
        const tr = document.createElement('tr');
        tr.className = 'border-b border-blue-50 hover:bg-blue-50';
        tr.innerHTML = `
            <td class="px-3 py-2 font-semibold">${ci.name}</td>
            <td class="px-3 py-2">${ci.itemName}</td>
            <td class="px-3 py-2">${ci.unit}${ci.density ? ` <span class="text-gray-400 text-xs">(d=${ci.density})</span>` : ''}</td>
            <td class="px-3 py-2 text-right font-bold">${ci.maxDosage}</td>
            <td class="px-3 py-2 whitespace-nowrap">
                <button class="text-xs bg-blue-100 hover:bg-blue-200 text-blue-800 font-semibold px-3 py-1 rounded mr-1"
                    onclick="startEditChemIngredient('${ci.id}')">✏️ Edit</button>
                <button class="text-xs bg-red-100 hover:bg-red-200 text-red-800 font-semibold px-3 py-1 rounded"
                    onclick="deleteChemIngredient('${ci.id}')">🗑 Delete</button>
            </td>`;
        body.appendChild(tr);
    });
}

// ── Progress bar helper ────────────────────────────────────────────
function progressBar(pct) {
    const clamped = Math.min(100, pct);
    const colour  = pct >= 100 ? '#166534' : pct >= 50 ? '#d97706' : '#dc2626';
    return `
        <div style="display:flex;align-items:center;gap:6px;min-width:110px;">
            <div style="flex:1;background:#e5e7eb;border-radius:99px;height:8px;overflow:hidden;">
                <div style="width:${clamped.toFixed(1)}%;background:${colour};height:100%;border-radius:99px;"></div>
            </div>
            <span style="color:${colour};font-weight:700;white-space:nowrap;font-size:0.8rem;">${Math.round(pct)}%</span>
        </div>`;
}

function statusBadge(used, max) {
    if (!max || max <= 0) return '<span class="text-gray-400 text-xs">—</span>';
    if (used > max) return '<span class="inline-block bg-red-100 text-red-700 text-xs font-bold px-2 py-0.5 rounded-full">⚠️ Exceeded</span>';
    return '<span class="inline-block bg-green-100 text-green-700 text-xs font-bold px-2 py-0.5 rounded-full">✅ OK</span>';
}

// ── Render all 4 tables ────────────────────────────────────────────
function renderMaintProgressTables() {
    renderMpByRound();
    renderMpByBlock();
    renderChemByRound();
    renderChemByBlock();
    populateMpFilters();
    populateChemFilters();
    applyFilterMpRound();
    applyFilterMpBlock();
}

/** a) Maintenance Progress by Round */
function renderMpByRound() {
    const body = document.getElementById('mpByRoundBody');
    if (!body) return;
    body.innerHTML = '';

    if (fieldMaintRounds.length === 0 || maintClaims.length === 0) {
        body.innerHTML = '<tr><td colspan="4" class="px-3 py-3 text-center text-gray-400">No data yet. Add maintenance rounds and claims above.</td></tr>';
        return;
    }

    // Group claims by roundId only (aggregate across ALL months)
    const grouped = {};
    maintClaims.forEach(c => {
        const key = String(c.roundId);
        if (!grouped[key]) grouped[key] = { roundId: c.roundId, roundName: c.roundName, totalClaimed: 0 };
        grouped[key].totalClaimed += parseFloat(c.claimedArea) || 0;
    });

    // Sort by targetPeriod of the linked round ascending; no targetPeriod goes last
    const rows = Object.values(grouped).sort((a, b) => {
        const rA = fieldMaintRounds.find(r => String(r.id) === String(a.roundId));
        const rB = fieldMaintRounds.find(r => String(r.id) === String(b.roundId));
        const tpA = (rA && (rA.targetPeriod || rA.targetperiod)) || '';
        const tpB = (rB && (rB.targetPeriod || rB.targetperiod)) || '';
        if (!tpA && !tpB) return 0;
        if (!tpA) return 1;
        if (!tpB) return -1;
        return tpA.localeCompare(tpB);
    });

    rows.forEach(g => {
        const round       = fieldMaintRounds.find(r => String(r.id) === String(g.roundId));
        const roundBlocks = roundBlockNames(round);
        const totalArea   = roundBlocks.reduce((s, b) => s + (blockAreaForRound(round, b) || 0), 0);
        const pct    = totalArea > 0 ? (g.totalClaimed / totalArea) * 100 : 0;
        const colour = pct >= 100 ? 'text-green-700' : pct >= 50 ? 'text-yellow-700' : 'text-red-600';
        const barCol = pct >= 100 ? '#166534' : pct >= 50 ? '#d97706' : '#dc2626';
        const barW   = Math.min(100, pct).toFixed(1);
        const pctCell = `<div style="display:flex;align-items:center;gap:8px;min-width:120px;">
            <div style="flex:1;background:#e5e7eb;border-radius:99px;height:8px;overflow:hidden;">
                <div style="width:${barW}%;background:${barCol};height:100%;border-radius:99px;"></div>
            </div>
            <span class="${colour} font-bold" style="white-space:nowrap;">${Math.round(pct)}%</span>
        </div>`;

        const tr = document.createElement('tr');
        tr.className = 'border-b border-green-100 hover:bg-green-50';
        tr.innerHTML = `
            <td class="px-3 py-2 font-semibold">🔧 ${g.roundName}</td>
            <td class="px-3 py-2 text-right">${totalArea.toFixed(2)}</td>
            <td class="px-3 py-2 text-right font-bold text-green-700">${g.totalClaimed.toFixed(2)}</td>
            <td class="px-3 py-2">${pctCell}</td>`;
        body.appendChild(tr);
    });
}

/** b) Maintenance Progress by Block
 *  One combined row per round + block (claims added up across all months).
 *  A row with more than one claim opens to show one row per month claim,
 *  each with its own Edit / Delete buttons. */
const mpExpandedGroups = new Set();

/** 'YYYY-MM' -> 'Jan 2026' */
function formatMpMonth(ym) {
    if (!ym) return '';
    const [y, m] = String(ym).split('-');
    const names = ['Jan','Feb','Mar','Apr','May','Jun','Jul','Aug','Sep','Oct','Nov','Dec'];
    const name = names[parseInt(m, 10) - 1];
    return name ? `${name} ${y}` : String(ym);
}

/** First to last month of a sorted list: 'Jan – Feb 2026', 'Nov 2025 – Feb 2026' or 'Feb 2026' */
function formatMpMonthRange(months) {
    const list = months.filter(Boolean);
    if (list.length === 0) return '';
    const first = list[0], last = list[list.length - 1];
    if (first === last) return formatMpMonth(first);
    const [fy] = first.split('-'), [ly] = last.split('-');
    const firstLabel = fy === ly ? formatMpMonth(first).split(' ')[0] : formatMpMonth(first);
    return `${firstLabel} – ${formatMpMonth(last)}`;
}

function toggleMpBlockGroup(key) {
    if (mpExpandedGroups.has(key)) mpExpandedGroups.delete(key);
    else mpExpandedGroups.add(key);
    renderMpByBlock();
}

function renderMpByBlock() {
    const body = document.getElementById('mpByBlockBody');
    if (!body) return;
    body.innerHTML = '';

    if (maintClaims.length === 0) {
        body.innerHTML = '<tr><td colspan="7" class="px-3 py-3 text-center text-gray-400">No claims recorded yet.</td></tr>';
        return;
    }

    const dict = I18N[currentLang] || I18N['en'];
    const claimsLabel = n => (dict.mp_n_claims || '{n} claims').replace('{n}', n);

    // Group claims by roundId + blockName (aggregate across ALL months)
    const grouped = {};
    maintClaims.forEach(c => {
        const key = `${c.roundId}||${c.blockName}`;
        if (!grouped[key]) grouped[key] = { key, roundId: c.roundId, roundName: c.roundName, blockName: c.blockName, totalClaimed: 0, claims: [] };
        grouped[key].totalClaimed += parseFloat(c.claimedArea) || 0;
        grouped[key].claims.push(c);
    });
    // Month claims inside each group: oldest month first
    Object.values(grouped).forEach(g => {
        g.claims.sort((a, b) => String(a.month || '').localeCompare(String(b.month || '')) || (Number(a.id) - Number(b.id)));
    });
    // Forget opened rows that no longer have more than one claim
    [...mpExpandedGroups].forEach(k => { if (!grouped[k] || grouped[k].claims.length < 2) mpExpandedGroups.delete(k); });

    // Sort by round targetPeriod ascending, then by blockName
    const rows = Object.values(grouped).sort((a, b) => {
        const rA = fieldMaintRounds.find(r => String(r.id) === String(a.roundId));
        const rB = fieldMaintRounds.find(r => String(r.id) === String(b.roundId));
        const tpA = (rA && (rA.targetPeriod || rA.targetperiod)) || '';
        const tpB = (rB && (rB.targetPeriod || rB.targetperiod)) || '';
        if (tpA !== tpB) {
            if (!tpA) return 1;
            if (!tpB) return -1;
            return tpA.localeCompare(tpB);
        }
        return a.blockName.localeCompare(b.blockName);
    });

    const actionButtons = id => `
                <button class="text-xs bg-blue-100 hover:bg-blue-200 text-blue-800 font-semibold px-3 py-1 rounded mr-1"
                    onclick="startEditMaintClaim('${id}')">✏️ Edit</button>
                <button class="text-xs bg-red-100 hover:bg-red-200 text-red-800 font-semibold px-3 py-1 rounded"
                    onclick="deleteMaintClaim('${id}')">🗑 Delete</button>`;

    rows.forEach(g => {
        const fmRound   = fieldMaintRounds.find(r => String(r.id) === String(g.roundId));
        const bArea     = blockAreaForRound(fmRound, g.blockName) || 0;
        const pct       = bArea > 0 ? (g.totalClaimed / bArea) * 100 : 0;
        const colour    = pct >= 100 ? 'text-green-700' : pct >= 50 ? 'text-yellow-700' : 'text-red-600';
        const barCol    = pct >= 100 ? '#166534' : pct >= 50 ? '#d97706' : '#dc2626';
        const barW      = Math.min(100, pct).toFixed(1);
        const pctCell   = `<div style="display:flex;align-items:center;gap:8px;min-width:120px;">
            <div style="flex:1;background:#e5e7eb;border-radius:99px;height:8px;overflow:hidden;">
                <div style="width:${barW}%;background:${barCol};height:100%;border-radius:99px;"></div>
            </div>
            <span class="${colour} font-bold" style="white-space:nowrap;">${Math.round(pct)}%</span>
        </div>`;

        const multi    = g.claims.length > 1;
        const expanded = multi && mpExpandedGroups.has(g.key);
        const arrow    = expanded ? '▾' : '▸';
        const toggleJs = `toggleMpBlockGroup(this.closest('tr').dataset.mpGroup)`;
        const toggleIcon = multi
            ? `<button type="button" onclick="${toggleJs}" class="text-green-800 mr-1" style="width:18px;background:none;border:0;cursor:pointer;" aria-expanded="${expanded}">${arrow}</button>`
            : `<span class="mr-1" style="display:inline-block;width:18px;"></span>`;
        const months = g.claims.map(c => c.month).filter(Boolean);

        const tr = document.createElement('tr');
        tr.className = 'border-b border-green-100 hover:bg-green-50';
        tr.dataset.mpGroup = g.key;
        tr.innerHTML = `
            <td class="px-3 py-2 font-semibold whitespace-nowrap">${toggleIcon}🔧 ${g.roundName}</td>
            <td class="px-3 py-2">
                <span class="inline-block bg-green-100 text-green-800 text-xs px-2 py-0.5 rounded-full">${g.blockName}</span>
            </td>
            <td class="px-3 py-2 whitespace-nowrap">${formatMpMonthRange(months)}</td>
            <td class="px-3 py-2 text-right">${bArea.toFixed(2)}</td>
            <td class="px-3 py-2 text-right font-bold text-green-700">${g.totalClaimed.toFixed(2)}</td>
            <td class="px-3 py-2">${pctCell}</td>
            <td class="px-3 py-2 whitespace-nowrap">${multi
                ? `<button type="button" onclick="${toggleJs}" class="text-xs bg-sky-100 hover:bg-sky-200 text-sky-800 font-semibold px-3 py-1 rounded">${arrow} ${claimsLabel(g.claims.length)}</button>`
                : actionButtons(g.claims[0].id)}
            </td>`;
        body.appendChild(tr);

        if (!multi) return;
        g.claims.forEach(c => {
            const sub = document.createElement('tr');
            sub.className = 'mp-claim-row border-b border-gray-100';
            sub.style.background = '#f8fafc';
            sub.dataset.mpParent = g.key;
            if (!expanded) sub.style.display = 'none';
            sub.innerHTML = `
                <td class="px-3 py-1.5 text-gray-400" style="padding-left:40px;">↳</td>
                <td class="px-3 py-1.5"></td>
                <td class="px-3 py-1.5 text-sm text-gray-700 whitespace-nowrap">${formatMpMonth(c.month)}</td>
                <td class="px-3 py-1.5"></td>
                <td class="px-3 py-1.5 text-right text-sm text-gray-700">${(parseFloat(c.claimedArea) || 0).toFixed(2)}</td>
                <td class="px-3 py-1.5"></td>
                <td class="px-3 py-1.5 whitespace-nowrap">${actionButtons(c.id)}</td>`;
            body.appendChild(sub);
        });
    });

    applyFilterMpBlock();
}

/** c) Chemical Usage per HA by Round */
function renderChemByRound() {
    const body = document.getElementById('chemByRoundBody');
    if (!body) return;
    body.innerHTML = '';

    if (chemIngredients.length === 0 || maintClaims.length === 0) {
        body.innerHTML = '<tr><td colspan="8" class="px-3 py-3 text-center text-gray-400">No data yet. Add ingredient definitions and maintenance claims.</td></tr>';
        return;
    }

    // Group claims by round only (no month)
    const rounds = {};
    maintClaims.forEach(c => {
        const key = String(c.roundId);
        if (!rounds[key]) rounds[key] = { roundId: c.roundId, roundName: c.roundName, totalClaimed: 0, blocks: [] };
        rounds[key].totalClaimed += parseFloat(c.claimedArea) || 0;
        rounds[key].blocks.push(c.blockName);
    });

    // Sort by linked round's targetPeriod ascending; rounds without targetPeriod go last
    const sortedRounds = Object.values(rounds).sort((a, b) => {
        const rA = fieldMaintRounds.find(r => String(r.id) === String(a.roundId));
        const rB = fieldMaintRounds.find(r => String(r.id) === String(b.roundId));
        const tpA = (rA && (rA.targetPeriod || rA.targetperiod)) || '';
        const tpB = (rB && (rB.targetPeriod || rB.targetperiod)) || '';
        if (!tpA && !tpB) return 0;
        if (!tpA) return 1;
        if (!tpB) return -1;
        return tpA.localeCompare(tpB);
    });

    let hasRows = false;
    const ciGroupsByRound = groupChemIngredientsByName();
    sortedRounds.forEach(rm => {
        ciGroupsByRound.forEach(group => {
            // Sum ALL Out transactions across every chemical item sharing this ingredient name
            let totalQty = 0;
            const breakdown = [];
            group.items.forEach(ciRow => {
                const rawQty = transactions.filter(t =>
                    t.type === 'Out' &&
                    String(t.itemId) === String(ciRow.itemId) &&
                    t.maintRoundId &&
                    fieldMaintRounds.some(r => String(r.id) === String(t.maintRoundId) && String(r.id) === String(rm.roundId))
                ).reduce((s, t) => s + (parseFloat(t.qty) || 0), 0);
                if (rawQty <= 0) return;
                // Convert from THIS item's own stock unit into the group's reporting unit
                const ciItem = items.find(i => String(i.id) === String(ciRow.itemId));
                const fromUnit = ciItem && (ciItem.baseUnit || ciItem.unit);
                const converted = convertChemQtyToCiUnit(rawQty, fromUnit, { unit: group.unit, density: ciRow.density });
                totalQty += converted;
                breakdown.push(`${ciRow.itemName}: ${rawQty} ${fromUnit || '?'} → ${converted.toFixed(2)} ${group.unit}${(fromUnit && String(fromUnit).toLowerCase() !== String(group.unit).toLowerCase() && converted === rawQty) ? ' (⚠ not converted — check unit spelling or set Density)' : ''}`);
            });

            if (totalQty === 0) return;
            hasRows = true;

            const linkedItemNames = group.items.map(r => r.itemName).filter(Boolean).join(', ');
            const usagePerHa = rm.totalClaimed > 0 ? totalQty / rm.totalClaimed : 0;
            const tr = document.createElement('tr');
            tr.className = 'border-b border-orange-50 hover:bg-orange-50';
            tr.innerHTML = `
                <td class="px-3 py-2 font-semibold">🔧 ${rm.roundName}</td>
                <td class="px-3 py-2 font-semibold text-blue-700">${group.name}</td>
                <td class="px-3 py-2">${linkedItemNames}</td>
                <td class="px-3 py-2 text-right">${totalQty.toFixed(2)} ${group.unit}</td>
                <td class="px-3 py-2 text-right">${rm.totalClaimed.toFixed(2)} Ha</td>
                <td class="px-3 py-2 text-right font-bold">${usagePerHa.toFixed(2)} ${group.unit}/Ha</td>
                <td class="px-3 py-2 text-right">${group.maxDosage} ${group.unit}/Ha</td>
                <td class="px-3 py-2">${statusBadge(usagePerHa, group.maxDosage)}</td>`;
            body.appendChild(tr);
        });
    });

    if (!hasRows) {
        body.innerHTML = '<tr><td colspan="8" class="px-3 py-3 text-center text-gray-400">No chemical Out transactions linked to maintenance rounds found.</td></tr>';
    }
}

/** d) Chemical Usage per HA by Block */
function renderChemByBlock() {
    const body = document.getElementById('chemByBlockBody');
    if (!body) return;
    body.innerHTML = '';

    if (chemIngredients.length === 0 || maintClaims.length === 0) {
        body.innerHTML = '<tr><td colspan="9" class="px-3 py-3 text-center text-gray-400">No data yet. Add ingredient definitions and maintenance claims.</td></tr>';
        return;
    }

    // Group claims by round+block (aggregate across all months)
    const claimsByRoundBlock = {};
    maintClaims.forEach(c => {
        const key = `${c.roundId}||${c.blockName}`;
        if (!claimsByRoundBlock[key]) {
            claimsByRoundBlock[key] = { roundId: c.roundId, roundName: c.roundName, blockName: c.blockName, totalClaimed: 0 };
        }
        claimsByRoundBlock[key].totalClaimed += parseFloat(c.claimedArea) || 0;
    });

    // Sort by linked round's targetPeriod ascending, then by blockName
    const sortedRoundBlocks = Object.values(claimsByRoundBlock).sort((a, b) => {
        const rA = fieldMaintRounds.find(r => String(r.id) === String(a.roundId));
        const rB = fieldMaintRounds.find(r => String(r.id) === String(b.roundId));
        const tpA = (rA && (rA.targetPeriod || rA.targetperiod)) || '';
        const tpB = (rB && (rB.targetPeriod || rB.targetperiod)) || '';
        if (tpA !== tpB) {
            if (!tpA) return 1;
            if (!tpB) return -1;
            return tpA.localeCompare(tpB);
        }
        return a.blockName.localeCompare(b.blockName);
    });

    let hasRows = false;
    const ciGroupsByBlock = groupChemIngredientsByName();
    sortedRoundBlocks.forEach(c => {
        ciGroupsByBlock.forEach(group => {
            // Sum ALL Out transactions across every chemical item sharing this ingredient name
            let totalQty = 0;
            const breakdown = [];
            group.items.forEach(ciRow => {
                const rawQty = transactions.filter(t =>
                    t.type === 'Out' &&
                    String(t.itemId) === String(ciRow.itemId) &&
                    t.location === c.blockName &&
                    t.maintRoundId &&
                    fieldMaintRounds.some(r => String(r.id) === String(t.maintRoundId) && String(r.id) === String(c.roundId))
                ).reduce((s, t) => s + (parseFloat(t.qty) || 0), 0);
                if (rawQty <= 0) return;
                // Convert from THIS item's own stock unit into the group's reporting unit
                const ciItem = items.find(i => String(i.id) === String(ciRow.itemId));
                const fromUnit = ciItem && (ciItem.baseUnit || ciItem.unit);
                const converted = convertChemQtyToCiUnit(rawQty, fromUnit, { unit: group.unit, density: ciRow.density });
                totalQty += converted;
                breakdown.push(`${ciRow.itemName}: ${rawQty} ${fromUnit || '?'} → ${converted.toFixed(2)} ${group.unit}${(fromUnit && String(fromUnit).toLowerCase() !== String(group.unit).toLowerCase() && converted === rawQty) ? ' (⚠ not converted — check unit spelling or set Density)' : ''}`);
            });

            if (totalQty === 0) return;
            hasRows = true;

            const linkedItemNames = group.items.map(r => r.itemName).filter(Boolean).join(', ');
            const claimed    = parseFloat(c.totalClaimed) || 0;
            const usagePerHa = claimed > 0 ? totalQty / claimed : 0;

            const tr = document.createElement('tr');
            tr.className = 'border-b border-orange-50 hover:bg-orange-50';
            tr.innerHTML = `
                <td class="px-3 py-2 font-semibold">🔧 ${c.roundName}</td>
                <td class="px-3 py-2">
                    <span class="inline-block bg-green-100 text-green-800 text-xs px-2 py-0.5 rounded-full">${c.blockName}</span>
                </td>
                <td class="px-3 py-2 font-semibold text-blue-700">${group.name}</td>
                <td class="px-3 py-2">${linkedItemNames}</td>
                <td class="px-3 py-2 text-right">${totalQty.toFixed(2)} ${group.unit}</td>
                <td class="px-3 py-2 text-right">${claimed.toFixed(2)} Ha</td>
                <td class="px-3 py-2 text-right font-bold">${usagePerHa.toFixed(2)} ${group.unit}/Ha</td>
                <td class="px-3 py-2 text-right">${group.maxDosage} ${group.unit}/Ha</td>
                <td class="px-3 py-2">${statusBadge(usagePerHa, group.maxDosage)}</td>`;
            body.appendChild(tr);
        });
    });

    if (!hasRows) {
        body.innerHTML = '<tr><td colspan="9" class="px-3 py-3 text-center text-gray-400">No chemical Out transactions linked to maintenance rounds found.</td></tr>';
    }
}

/* =================================================================
   FERTILIZER APPLICATION RECORD
   ================================================================= */

// The unit the Fertilizer Issuance Record shows (screen, print, Excel). An item whose Default
// Input Unit is Base shows everything in its base unit (kg); else in its package unit (MT / bags).
function _fertRecordUnit(round) {
    const item      = items.find(i => String(i.id) === String(round.fertilizerItemId));
    const kgPerUnit = getKgPerUnit(round);
    const useBase   = !!item && (item.defaultQtyUnit || 'base') === 'base';
    return {
        useBase,
        unit: useBase ? (item.baseUnit || item.unit || 'Kg') : getRoundPkgUnit(round),
        toDisplay: (kg) => (useBase || !(kgPerUnit > 0)) ? kg : kg / kgPerUnit,
        budget: (bName) => useBase ? calcBlockBudget(round, bName) * kgPerUnit : calcBlockBudget(round, bName),
    };
}
// 86670 -> "86,670.00"
function _frFmt(v) { return (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }); }

// Every fertilizer of a manuring round (a round can have two or more), each with its own
// stock balance (they are separate items in the store). Rows: one per date per fertilizer,
// of the records tagged to the round. Figures in kg; toDisp converts with that item's kg per unit.
function _fertRoundLedger(round, roundBlocks, fromFilter, toFilter, useBase) {
    const ids = [];
    const add = (id) => { if (id != null && id !== '' && !ids.some(x => String(x) === String(id))) ids.push(id); };
    add(round.fertilizerItemId);
    (Array.isArray(round.fertilizers) ? round.fertilizers : []).forEach(f => add(f && f.itemId));
    const info = ids.map((id, order) => {
        const it  = items.find(i => String(i.id) === String(id));
        const f   = (Array.isArray(round.fertilizers) ? round.fertilizers : []).find(x => x && String(x.itemId) === String(id));
        const kpu = parseFloat(f && f.kgPerUnit) || (it ? parseFloat(it.qtyPerUnit) : 0) || getKgPerUnit(round);
        const name = (it && it.name) || (f && f.name) || (String(id) === String(round.fertilizerItemId) ? round.fertilizerName : '') || '-';
        return { id, order, name, kpu, bfKg: 0 };
    });
    const isRound = (t) => t.manuringRoundId && String(t.manuringRoundId) === String(round.id);
    const ofRound = (t) => ids.some(id => String(id) === String(t.itemId));
    const clean   = (v) => { const r = Math.round(v * 1e6) / 1e6; return r === 0 ? 0 : r; };
    let first = '';
    transactions.forEach(t => { if (isRound(t) && ofRound(t) && t.date && (!first || t.date < first)) first = t.date; });
    const cutoff = fromFilter || first;
    const rows = [];
    info.forEach(f => {
        let bal = 0; const byDate = {}; f.tl = []; f.days = {};
        transactions.filter(t => String(t.itemId) === String(f.id)).slice()
            .sort((a, b) => ((a.date || '') < (b.date || '') ? -1 : (a.date || '') > (b.date || '') ? 1 : 0))
            .forEach(t => {
                const q = parseFloat(t.qty) || 0;
                if (t.type === 'Out') bal -= q; else if (t.type === 'In' || t.type === 'Adj') bal += q;
                bal = clean(bal);
                const dt = t.date || '';
                f.tl.push([dt, bal]);
                if (cutoff && dt < cutoff) f.bfKg = bal;
                if (!isRound(t)) return;
                if (fromFilter && dt < fromFilter) return;
                if (toFilter && dt > toFilter) return;
                // Adjustments are not shown: no row, not in Quantity In. The balance still counts them.
                if (t.type === 'Adj') { if (byDate[dt]) byDate[dt].lastBal = bal; return; }
                let row = byDate[dt];
                if (!row) {
                    row = byDate[dt] = { dt, itemId: f.id, itemName: f.name, order: f.order, qtyInKg: 0, blockOuts: {}, lastBal: 0 };
                    roundBlocks.forEach(b => { row.blockOuts[b] = 0; });
                    rows.push(row); f.days[dt] = 1;
                }
                if (t.type === 'In') row.qtyInKg += q;
                if (t.type === 'Out' && Object.prototype.hasOwnProperty.call(row.blockOuts, t.location || '')) row.blockOuts[t.location] += q;
                row.lastBal = bal;
            });
    });
    rows.sort((a, b) => a.dt < b.dt ? -1 : a.dt > b.dt ? 1 : a.order - b.order);
    const kpuOf = (id) => { const f = info.find(x => String(x.id) === String(id)); return f ? f.kpu : getKgPerUnit(round); };
    // Combined balance: every fertilizer's balance added together at each row
    const balEnd = (f, dt, strict) => { let b = 0; for (const [d, v] of f.tl) { if (strict ? d < dt : d <= dt) b = v; else break; } return b; };
    rows.forEach(row => {
        row.combBal = clean(info.reduce((sum, g) => sum + (String(g.id) === String(row.itemId) ? row.lastBal
            : balEnd(g, row.dt, !!(g.days[row.dt] && g.order > row.order))), 0));
    });
    const sameKpu = info.every(f => f.kpu > 0 && Math.abs(f.kpu - info[0].kpu) < 1e-9);
    const balInKg = info.length > 1 && !useBase && !sameKpu;
    const firstIt = info.length ? items.find(i => String(i.id) === String(info[0].id)) : null;
    return {
        balInKg, baseUnit: (firstIt && (firstIt.baseUnit || firstIt.unit)) || 'kg',
        combBfKg: clean(info.reduce((sum, f) => sum + f.bfKg, 0)),
        balDisp: (kg) => balInKg ? kg : ((useBase || !(info.length && info[0].kpu > 0)) ? kg : kg / info[0].kpu),
        multi: info.length > 1, info, rows,
        names: info.map(f => f.name).join(' + '),
        bfKg: info.length ? info[0].bfKg : 0,
        firstId: info.length ? info[0].id : null,
        toDisp: (kg, id) => { const k = kpuOf(id); return (useBase || !(k > 0)) ? kg : kg / k; },
    };
}

function renderFertRecord() {
    const d = I18N[currentLang] || I18N['en'];

    // Populate round dropdown
    const roundSel = document.getElementById('fertRecordRound');
    if (roundSel) {
        const cur = roundSel.value;
        roundSel.innerHTML = `<option value="">${d.fr_select_round || '-- Select a Round --'}</option>` +
            [...manuringRounds].sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' })).map(r =>
                `<option value="${r.id}"${String(r.id) === String(cur) ? ' selected' : ''}>${r.name}</option>`
            ).join('');
        // Auto-select the round with the most recent Out transaction; fall back to first
        if (!roundSel.value && roundSel.options.length > 1) {
            const latestByRound = {};
            transactions.forEach(t => {
                if (t.type === 'Out' && t.manuringRoundId && t.date) {
                    const rid = String(t.manuringRoundId);
                    if (!latestByRound[rid] || t.date > latestByRound[rid]) latestByRound[rid] = t.date;
                }
            });
            let bestRound = '', bestDate = '';
            Array.from(roundSel.options).forEach(opt => {
                if (!opt.value) return;
                const d = latestByRound[opt.value];
                if (d && (!bestDate || d > bestDate)) { bestDate = d; bestRound = opt.value; }
            });
            roundSel.value = bestRound || roundSel.options[1].value;
        }
    }

    const container = document.getElementById('fertRecordReport');
    if (!container) return;

    const roundId    = roundSel ? roundSel.value : '';
    const fromFilter = (document.getElementById('fertRecordFrom') || {}).value || '';
    const toFilter   = (document.getElementById('fertRecordTo')   || {}).value || '';

    if (!roundId) {
        container.innerHTML = `<div class="bg-white p-8 rounded-xl shadow text-center text-gray-400">
            <p class="text-base">${d.fr_select_round_prompt || 'Please select a Manuring Round above to view the fertilizer application report.'}</p>
        </div>`;
        return;
    }

    const round = manuringRounds.find(r => String(r.id) === String(roundId));
    if (!round) { container.innerHTML = ''; return; }

    const kgPerUnit   = getKgPerUnit(round);
    const pkgUnit     = getRoundPkgUnit(round);
    const fertItem    = items.find(i => String(i.id) === String(round.fertilizerItemId));
    const itemId      = round.fertilizerItemId;

    const useBase     = fertItem ? (fertItem.defaultQtyUnit || 'base') === 'base' : false;
    const baseUnitLabel = fertItem ? (fertItem.baseUnit || fertItem.unit || 'Kg') : 'Kg';
    const displayUnit = useBase ? baseUnitLabel : pkgUnit;
    const toDisplay   = (kgVal) => (useBase || kgPerUnit <= 0) ? kgVal : kgVal / kgPerUnit;

    // Blocks for this round — sorted in natural numeric order
    const roundBlocks = roundBlockNames(round) // else every Estate Info block
        .slice()
        .sort((a, b) => a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }));

    // ── Summary stats per block ────────────────────────────────────
    const blockSummary = roundBlocks.map(bName => {
        const appliedKg  = calcBlockApplied(round.id, bName);
        const appliedPkg = toDisplay(appliedKg);
        const budgetPkg  = useBase
            ? blockPalms(round, bName) * (parseFloat(round.kgPerPalm) || 0)
            : calcBlockBudget(round, bName);
        const pct        = budgetPkg > 0 ? (appliedPkg / budgetPkg) * 100 : 0;
        const palms      = blockPalms(round, bName); // from Estate Info
        return { bName, appliedPkg, budgetPkg, pct, palms };
    });
    const totalApplied = blockSummary.reduce((s, b) => s + b.appliedPkg, 0);
    const totalBudget  = blockSummary.reduce((s, b) => s + b.budgetPkg,  0);
    const totalPct     = totalBudget > 0 ? (totalApplied / totalBudget) * 100 : 0;
    const totalPalms   = blockSummary.reduce((s, b) => s + b.palms, 0);

    // Every fertilizer of the round (one or more), each with its own balance
    const _lg = _fertRoundLedger(round, roundBlocks, fromFilter, toFilter, useBase);
    const dateRows = _lg.rows;
    const bfPkg = _lg.toDisp(_lg.bfKg, _lg.firstId);

    // ── Build HTML ─────────────────────────────────────────────────

    // Header info
    const headerHtml = `
        <div style="margin-bottom:12px;">
            <div style="display:flex;flex-wrap:wrap;align-items:flex-start;gap:6px 16px;margin-bottom:6px;">
                <div style="flex:1;min-width:0;">
                    <div style="font-size:12px;font-weight:600;color:#555;">${d.fr_lbl_round || 'Manuring Round'}:</div>
                    <div style="font-size:13px;font-weight:700;word-break:break-word;">${round.name}</div>
                </div>
                <div style="flex-shrink:0;text-align:right;">
                    <div style="font-size:12px;font-weight:600;color:#555;">${d.fr_lbl_kgperpalm || 'kg Per Palm'}:</div>
                    <div style="font-size:13px;font-weight:700;">${round.kgPerPalm || 0} Kg</div>
                </div>
            </div>
            <div>
                <span style="font-size:12px;font-weight:600;color:#555;">Item: </span>
                <span style="font-size:13px;font-weight:700;word-break:break-word;">${_lg.multi ? _lg.names : (round.fertilizerName || (fertItem && fertItem.name) || '-')}</span>
            </div>
        </div>`;

    // Summary pivot
    const sumColHdrs = blockSummary.map(b =>
        `<th style="padding:6px 10px;text-align:right;background:#f0fdf4;color:#166534;border:1px solid #dcfce7;">${b.bName}</th>`
    ).join('');
    const appliedCells = blockSummary.map(b =>
        `<td style="padding:5px 10px;text-align:right;border:1px solid #f0f0f0;">${_frFmt(b.appliedPkg)}</td>`
    ).join('');
    const budgetCells = blockSummary.map(b =>
        `<td style="padding:5px 10px;text-align:right;background:#f9fafb;border:1px solid #f0f0f0;">${_frFmt(b.budgetPkg)}</td>`
    ).join('');
    const pctCells = blockSummary.map(b => {
        const clr = b.pct >= 95 ? '#166534' : b.pct >= 50 ? '#b45309' : '#dc2626';
        return `<td style="padding:5px 10px;text-align:right;font-weight:600;color:${clr};border:1px solid #f0f0f0;">${b.pct.toFixed(2)}%</td>`;
    }).join('');
    const totalPctClr = totalPct >= 95 ? '#166534' : totalPct >= 50 ? '#b45309' : '#dc2626';

    const summaryHtml = `
        <div style="overflow-x:auto;margin-bottom:12px;">
            <table style="min-width:100%;font-size:13px;border-collapse:collapse;">
                <thead>
                    <tr>
                        <th style="padding:6px 10px;text-align:left;background:#f0fdf4;color:#166534;border:1px solid #dcfce7;"></th>
                        ${sumColHdrs}
                        <th style="padding:6px 10px;text-align:right;background:#f0fdf4;color:#166534;border:1px solid #dcfce7;font-weight:700;">Total</th>
                    </tr>
                </thead>
                <tbody>
                    <tr>
                        <td style="padding:5px 10px;font-weight:600;border:1px solid #f0f0f0;">${d.fr_row_applied || 'Total Applied'} (${displayUnit})</td>
                        ${appliedCells}
                        <td style="padding:5px 10px;text-align:right;font-weight:700;border:1px solid #f0f0f0;">${_frFmt(totalApplied)}</td>
                    </tr>
                    <tr>
                        <td style="padding:5px 10px;font-weight:600;background:#f9fafb;border:1px solid #f0f0f0;">${d.fr_row_budgeted || 'Budgeted Fertilizer Needed'} (${displayUnit})</td>
                        ${budgetCells}
                        <td style="padding:5px 10px;text-align:right;font-weight:700;background:#f9fafb;border:1px solid #f0f0f0;">${_frFmt(totalBudget)}</td>
                    </tr>
                    <tr>
                        <td style="padding:5px 10px;font-weight:600;border:1px solid #f0f0f0;">${d.fr_row_pct || '% Applied'}</td>
                        ${pctCells}
                        <td style="padding:5px 10px;text-align:right;font-weight:700;color:${totalPctClr};border:1px solid #f0f0f0;">${totalPct.toFixed(2)}%</td>
                    </tr>
                </tbody>
            </table>
        </div>`;

    // Status line with Bring Forward
    const statusHtml = `<div style="display:flex;justify-content:space-between;align-items:center;flex-wrap:wrap;gap:8px;margin-bottom:14px;padding:6px 2px;border-bottom:1px solid #f0f0f0;">
        <p style="font-size:13px;font-weight:600;color:${totalPctClr};margin:0;">${totalPct >= 95 ? '&gt; 95% ' : totalPct.toFixed(1) + '% '}${d.fr_status_completed || 'Completed'}</p>
        <p style="font-size:13px;color:#555;margin:0;">${d.fr_bring_forward || 'Bring Forward'} : <strong>${_lg.multi ? _frFmt(_lg.balDisp(_lg.combBfKg)) + ' ' + (_lg.balInKg ? _lg.baseUnit : displayUnit) : _frFmt(bfPkg) + ' ' + displayUnit}</strong></p>
    </div>`;

    // Detail pivot table
    const nCols   = 2 + roundBlocks.length + 2 + (_lg.multi ? 1 : 0); // Date + QtyIn + blocks + TotalOut + Balance
    const blockHdrs = roundBlocks.map(b => {
        const palms = blockPalms(round, b); // from Estate Info
        return `<th style="padding:5px 8px;text-align:right;border:1px solid #dcfce7;min-width:80px;background:#dcfce7;">${b}<br/><span style="font-weight:400;font-size:11px;">${palms.toLocaleString()} palms</span></th>`;
    }).join('');
    const totalPalmsStr = totalPalms.toLocaleString() + ' palms';

    let detailRows = '';
    if (dateRows.length === 0) {
        detailRows = `<tr><td colspan="${nCols}" style="padding:14px;text-align:center;color:#9ca3af;">${d.fr_no_data || 'No records found.'}</td></tr>`;
    } else {
        detailRows = dateRows.map(row => {
            const qtyInPkg   = _lg.toDisp(row.qtyInKg, row.itemId);
            const blockCells = roundBlocks.map(b => {
                const outKg  = row.blockOuts[b] || 0;
                const outPkg = _lg.toDisp(outKg, row.itemId);
                return `<td style="padding:5px 8px;text-align:right;border-bottom:1px solid #f0fdf4;font-size:13px;">${outPkg > 0 ? _frFmt(outPkg) : '<span style="color:#d1d5db;">-</span>'}</td>`;
            }).join('');
            const totalOutKg  = roundBlocks.reduce((s, b) => s + (row.blockOuts[b] || 0), 0);
            const totalOutPkg = _lg.toDisp(totalOutKg, row.itemId);
            const balPkg      = _lg.balDisp(row.combBal);
            const balStyle    = balPkg < 0 ? 'color:#dc2626;font-weight:700;' : 'font-weight:600;';
            return `<tr style="border-bottom:1px solid #f0fdf4;" onmouseover="this.style.background='#f0fdf4';this.cells[0].style.background='#f0fdf4'" onmouseout="this.style.background='';this.cells[0].style.background='#fff'">
                <td style="padding:5px 8px;font-size:13px;white-space:nowrap;position:sticky;left:0;z-index:1;background:#fff;">${fmtDate(row.dt)}</td>
                ${_lg.multi ? '<td style="padding:5px 8px;font-size:13px;white-space:nowrap;">' + row.itemName + '</td>' : ''}
                <td style="padding:5px 8px;text-align:right;font-size:13px;color:#15803d;">${qtyInPkg > 0 ? _frFmt(qtyInPkg) : '<span style="color:#d1d5db;">-</span>'}</td>
                ${blockCells}
                <td style="padding:5px 8px;text-align:right;font-size:13px;font-weight:600;">${totalOutPkg > 0 ? _frFmt(totalOutPkg) : '<span style="color:#d1d5db;">-</span>'}</td>
                <td style="padding:5px 8px;text-align:right;font-size:13px;${balStyle}">${_frFmt(balPkg)}</td>
            </tr>`;
        }).join('');
    }

    const detailHtml = `
        <div style="overflow:auto;max-height:420px;">
            <table style="min-width:100%;font-size:13px;border-collapse:collapse;">
                <thead style="position:sticky;top:0;z-index:3;background:#dcfce7;color:#166534;">
                    <tr>
                        <th rowspan="2" style="padding:6px 8px;text-align:left;border:1px solid #bbf7d0;position:sticky;left:0;z-index:4;background:#dcfce7;">${d.col_date || 'Date'}</th>
                        ${_lg.multi ? '<th rowspan="2" style="padding:6px 8px;text-align:left;border:1px solid #bbf7d0;background:#dcfce7;">' + (d.col_item || 'Item') + '</th>' : ''}
                        <th rowspan="2" style="padding:6px 8px;text-align:right;border:1px solid #bbf7d0;background:#dcfce7;">${d.fr_col_qty_in || 'Quantity In'} (${displayUnit})</th>
                        <th colspan="${roundBlocks.length}" style="padding:6px 8px;text-align:center;background:#fef9c3;color:#92400e;border:1px solid #fde68a;">${d.fr_col_qty_out || 'Quantity Out'} (${displayUnit})</th>
                        <th rowspan="2" style="padding:6px 8px;text-align:right;border:1px solid #bbf7d0;background:#dcfce7;">${d.fr_col_total_out || 'Total Quantity Out'} (${displayUnit})</th>
                        <th rowspan="2" style="padding:6px 8px;text-align:right;border:1px solid #bbf7d0;background:#dcfce7;">${d.col_balance || 'Balance'} (${_lg.balInKg ? _lg.baseUnit : displayUnit})</th>
                    </tr>
                    <tr>
                        ${blockHdrs}
                    </tr>
                </thead>
                <tbody>${detailRows}</tbody>
            </table>
        </div>`;

    container.innerHTML = `<div class="bg-white p-6 rounded-xl shadow">${headerHtml}${summaryHtml}${statusHtml}${detailHtml}</div>`;
}

// Store pivot data for export
function _getFertRecordPivotData() {
    const roundSel = document.getElementById('fertRecordRound');
    const roundId  = roundSel ? roundSel.value : '';
    if (!roundId) return null;
    const round = manuringRounds.find(r => String(r.id) === String(roundId));
    if (!round) return null;
    const kgPerUnit   = getKgPerUnit(round);
    const pkgUnit     = getRoundPkgUnit(round);
    const _fu         = _fertRecordUnit(round); // base unit (kg) or package unit, by the item's Default Input Unit
    const itemId      = round.fertilizerItemId;
    const roundBlocks = roundBlockNames(round); // else every Estate Info block
    const fromFilter = (document.getElementById('fertRecordFrom') || {}).value || '';
    const toFilter   = (document.getElementById('fertRecordTo')   || {}).value || '';

    const blockSummary = roundBlocks.map(bName => {
        const appliedKg  = calcBlockApplied(round.id, bName);
        const appliedPkg = _fu.toDisplay(appliedKg);
        const budgetPkg  = _fu.budget(bName);
        const pct        = budgetPkg > 0 ? (appliedPkg / budgetPkg) * 100 : 0;
        return { bName, appliedPkg, budgetPkg, pct };
    });
    const totalApplied = blockSummary.reduce((s, b) => s + b.appliedPkg, 0);
    const totalBudget  = blockSummary.reduce((s, b) => s + b.budgetPkg, 0);
    const totalPct     = totalBudget > 0 ? (totalApplied / totalBudget) * 100 : 0;

    const _lg = _fertRoundLedger(round, roundBlocks, fromFilter, toFilter, _fu.useBase);
    const dateRows = _lg.rows;
    const bfPkg = _lg.toDisp(_lg.bfKg, _lg.firstId);

    return { round, kgPerUnit, pkgUnit: _fu.unit, _fu, roundBlocks, blockSummary, totalApplied, totalBudget, totalPct, dateRows, bfPkg, _lg };
}

function clearFertRecord() {
    const roundSel = document.getElementById('fertRecordRound');
    if (roundSel) roundSel.value = '';
    renderFertRecord();
}

function exportFertRecord() {
    if (!window.XLSX) { needXLSX().then(() => exportFertRecord()).catch(() => {}); return; }
    if (typeof XLSX === 'undefined') { alert('Excel library not loaded.'); return; }
    const data = _getFertRecordPivotData();
    if (!data) { alert('Please select a Manuring Round first.'); return; }
    const { round, kgPerUnit, pkgUnit, _fu, roundBlocks, blockSummary, totalApplied, totalBudget, totalPct, dateRows, bfPkg, _lg } = data;

    if (dateRows.length === 0) { alert('No data to export.'); return; }

    const wsRows = [];
    // Title
    wsRows.push(['Fertilizer Issuance Record']);
    wsRows.push([]);
    // Header info
    wsRows.push(['Manuring Round:', round.name, '', '', '', 'kg Per Palm:', round.kgPerPalm + ' Kg']);
    wsRows.push(['Item:', _lg.multi ? _lg.names : (round.fertilizerName || '')]);
    wsRows.push([]);

    // Summary headers
    wsRows.push(['', ...roundBlocks, 'Total']);
    wsRows.push(['Total Applied (' + pkgUnit + ')', ...blockSummary.map(b => parseFloat(b.appliedPkg.toFixed(2))), parseFloat(totalApplied.toFixed(2))]);
    wsRows.push(['Budgeted Fertilizer Needed (' + pkgUnit + ')', ...blockSummary.map(b => parseFloat(b.budgetPkg.toFixed(2))), parseFloat(totalBudget.toFixed(2))]);
    wsRows.push(['% Applied', ...blockSummary.map(b => parseFloat(b.pct.toFixed(2)) + '%'), parseFloat(totalPct.toFixed(2)) + '%']);
    wsRows.push([]);

    // Bring Forward
    if (_lg.multi) wsRows.push(['', '', 'Bring Forward :', parseFloat(_lg.balDisp(_lg.combBfKg).toFixed(2))]);
    else wsRows.push(['', '', 'Bring Forward :', parseFloat((bfPkg || 0).toFixed(2))]);
    wsRows.push([]);

    // Detail headers
    const blockCols = roundBlocks.length;
    wsRows.push(['Date', ...(_lg.multi ? ['Item'] : []), 'Quantity In (' + pkgUnit + ')', ...roundBlocks.map(b => {
        const palms = blockPalms(round, b); // from Estate Info
        return b + '\n(' + palms.toLocaleString() + ' palms)';
    }), 'Total Quantity Out (' + pkgUnit + ')', 'Balance (' + (_lg.balInKg ? _lg.baseUnit : pkgUnit) + ')']);

    // Detail rows
    dateRows.forEach(row => {
        const qtyInPkg   = _lg.toDisp(row.qtyInKg, row.itemId);
        const blockVals  = roundBlocks.map(b => {
            const outKg  = row.blockOuts[b] || 0;
            const outPkg = _lg.toDisp(outKg, row.itemId);
            return outPkg > 0 ? parseFloat(outPkg.toFixed(2)) : '';
        });
        const totalOutKg  = roundBlocks.reduce((s, b) => s + (row.blockOuts[b] || 0), 0);
        const totalOutPkg = _lg.toDisp(totalOutKg, row.itemId);
        const balPkg      = _lg.balDisp(row.combBal);
        wsRows.push([fmtDate(row.dt), ...(_lg.multi ? [row.itemName] : []), qtyInPkg > 0 ? parseFloat(qtyInPkg.toFixed(2)) : '', ...blockVals, parseFloat(totalOutPkg.toFixed(2)), parseFloat(balPkg.toFixed(2))]);
    });

    const ws = XLSX.utils.aoa_to_sheet(wsRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Fertilizer Application');
    XLSX.writeFile(wb, 'FertilizerApplicationRecord.xlsx');
}

function printFertRecord() {
    const reportEl = document.getElementById('fertRecordReport');
    if (!reportEl || !reportEl.innerHTML.trim()) {
        alert('Please select a Manuring Round first.');
        return;
    }

    // Gather context for the page header
    const roundSel   = document.getElementById('fertRecordRound');
    const roundName  = roundSel ? (roundSel.options[roundSel.selectedIndex] || {}).text || '' : '';
    const fromVal    = (document.getElementById('fertRecordFrom') || {}).value || '';
    const toVal      = (document.getElementById('fertRecordTo')   || {}).value || '';
    const estateEl   = document.querySelector('.estate-name-display, #estateNameDisplay, [data-estate-name]');
    const estateName = estateEl ? (estateEl.textContent || estateEl.getAttribute('data-estate-name') || '').trim() : '';
    const dateRange  = (fromVal || toVal) ? `${(fromVal && fmtDate(fromVal)) || '—'} to ${(toVal && fmtDate(toVal)) || '—'}` : 'All dates';
    const printDate  = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

    const win = window.open('', '_blank');
    if (!win) { alert('Pop-up blocked. Please allow pop-ups for this page.'); return; }

    win.document.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<title>Fertilizer Issuance Record</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; font-size: 12px; color: #111; background: #fff; padding: 20px 24px; }
  h1 { font-size: 16px; font-weight: 700; margin-bottom: 2px; }
  .sub { font-size: 11px; color: #555; margin-bottom: 12px; }
  .meta { display: flex; justify-content: space-between; font-size: 11px; color: #444; border-bottom: 1px solid #ccc; padding-bottom: 6px; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11.5px; }
  th, td { border: 1px solid #ccc; padding: 4px 7px; }
  th { background: #e8f5e9; font-weight: 700; }
  td { vertical-align: middle; }
  .text-right { text-align: right; }
  .text-center { text-align: center; }
  .summary-section { margin-bottom: 14px; }
  .status-bar { display: flex; justify-content: space-between; font-size: 12px; font-weight: 600; border-bottom: 1px solid #ddd; padding: 5px 2px 8px; margin-bottom: 10px; }
  @media print {
    body { padding: 10px 14px; }
    @page { margin: 12mm 10mm; size: A4 landscape; }
  }
</style>
</head>
<body>
<h1>&#128203; Fertilizer Issuance Record</h1>
${estateName ? `<div class="sub">${estateName}</div>` : ''}
<div class="meta">
  <span><strong>Round:</strong> ${roundName}</span>
  <span><strong>Period:</strong> ${dateRange}</span>
  <span><strong>Printed:</strong> ${printDate}</span>
</div>
${reportEl.innerHTML}
<script>
  // Remove interactive elements not needed in print
  document.querySelectorAll('button, input, select').forEach(el => el.remove());
  window.onload = function() { window.print(); };
<\/script>
</body>
</html>`);
    win.document.close();
}

/* =================================================================
   CHEMICAL APPLICATION RECORD
   ================================================================= */

// Chemical Issuance / Field Planting Record columns: the blocks of the current Estate Info, in
// its order, then any other block a record was saved against (e.g. one removed from Estate Info).
function recordBlocks(txns) {
    var names = estateBlocks.slice()
        .sort(function(a, b) { return (a.sort_order || 0) - (b.sort_order || 0); })
        .map(_estateBlockLabel);
    var seen = new Set(names), extra = [];
    (txns || []).forEach(function(t) {
        if (t.type === 'Out' && t.location && t.location !== 'None/Storage' && !seen.has(t.location)) { seen.add(t.location); extra.push(t.location); }
    });
    extra.sort(function(a, b) { return a.localeCompare(b, undefined, { numeric: true, sensitivity: 'base' }); });
    return names.concat(extra);
}
// A block's area (Ha) from the current Estate Info; the old block list as a fallback; null when unknown
function blockArea(name) {
    var b = estateBlocks.find(function(r) { return _estateBlockLabel(r) === name; });
    if (b && b.area_ha != null && b.area_ha !== '') return parseFloat(b.area_ha) || 0;
    var l = locations.find(function(x) { return x.name === name; });
    return l ? (parseFloat(l.area) || 0) : null;
}

// The unit the Chemical Issuance Record shows (screen, print, Excel). An item whose Default
// Input Unit is Package shows everything in its package unit (jar, ...); else its base unit (litre).
function _chemRecordUnit(item) {
    const pkg    = item && item.packageUnit;
    const factor = item ? parseFloat(item.qtyPerUnit) : 0;
    const usePkg = !!(pkg && factor > 0 && item.defaultQtyUnit === 'package');
    const conv   = (x) => usePkg ? (Number(x) || 0) / factor : x;
    return {
        usePkg,
        unit: usePkg ? pkg : ((item && (item.unit || item.baseUnit)) || ''),
        conv,
        convertRows: (rows) => rows.forEach(r => {
            r.qtyIn = conv(r.qtyIn); r.lastBal = conv(r.lastBal);
            Object.keys(r.blockOuts).forEach(b => { r.blockOuts[b] = conv(r.blockOuts[b]); });
        }),
        fmt: (v) => (Number(v) || 0).toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 }),
        // 2 decimals, rounding the decimal value (11.975 -> 11.98, like the screen)
        r2: (v) => { const n = Number(v) || 0; const a = Number(Math.round(Number(Math.abs(n) + 'e2')) + 'e-2'); return isFinite(a) ? (n < 0 ? -a : a) : n; },
    };
}

function renderChemRecord() {
    const d = I18N[currentLang] || I18N['en'];

    // Populate item dropdown (Chemical items only)
    const itemSel = document.getElementById('chemRecordItem');
    if (itemSel) {
        const cur = itemSel.value;
        const chemItems = items.filter(i => i.category === 'Chemical').sort((a, b) => (a.name || '').localeCompare(b.name || '', undefined, { sensitivity: 'base' }));
        itemSel.innerHTML = `<option value="">${d.cr_select_item || '-- Select a Chemical Item --'}</option>` +
            chemItems.map(i =>
                `<option value="${i.id}"${String(i.id) === String(cur) ? ' selected' : ''}>${i.name}</option>`
            ).join('');
        // Auto-select first item if none selected
        if (!itemSel.value && itemSel.options.length > 1) itemSel.value = itemSel.options[1].value;
    }

    const container = document.getElementById('chemRecordReport');
    if (!container) return;

    const itemId     = itemSel ? itemSel.value : '';
    const fromFilter = (document.getElementById('chemRecordFrom') || {}).value || '';
    const toFilter   = (document.getElementById('chemRecordTo')   || {}).value || '';

    if (!itemId) {
        container.innerHTML = `<div class="bg-white p-8 rounded-xl shadow text-center text-gray-400">
            <p class="text-base">${d.cr_select_item_prompt || 'Please select a Chemical Item above to view the application record.'}</p>
        </div>`;
        return;
    }

    const item = items.find(i => String(i.id) === String(itemId));
    if (!item) { container.innerHTML = ''; return; }

    const _cu  = _chemRecordUnit(item); // base unit (litre) or package unit (jar), by the item's Default Input Unit
    const unit = _cu.unit;

    // All txns for this item with running balance
    const allItemTxns = transactions
        .filter(t => String(t.itemId) === String(itemId))
        .slice()
        .sort((a, b) => ((a.date || '') < (b.date || '') ? -1 : (a.date || '') > (b.date || '') ? 1 : 0));

    let runBal = 0;
    const txnWithBal = allItemTxns.map(t => {
        const q = parseFloat(t.qty) || 0;
        if (t.type === 'In')  runBal += q;
        if (t.type === 'Out') runBal -= q;
        if (t.type === 'Adj') runBal += q;
        return Object.assign({}, t, { _bal: runBal });
    });

    // Dynamic block columns from Out transactions
    const dynamicBlocks = recordBlocks(allItemTxns); // the blocks of Estate Info

    // Bring Forward = balance just before fromFilter (0 if no date filter)
    let bfQty = 0;
    if (fromFilter) {
        const bfRows = txnWithBal.filter(t => (t.date || '') < fromFilter);
        bfQty = bfRows.length > 0 ? bfRows[bfRows.length - 1]._bal : 0;
    }

    // Filter display
    let display = [...txnWithBal];
    if (fromFilter) display = display.filter(t => (t.date || '') >= fromFilter);
    if (toFilter)   display = display.filter(t => (t.date || '') <= toFilter);

    // Group by date
    const dateMap = {};
    display.forEach(t => {
        const dt = t.date || '';
        // Adjustments are not shown: no row, not in Quantity In. The balance still counts them.
        if (t.type === 'Adj') { if (dateMap[dt]) dateMap[dt].lastBal = t._bal; return; }
        if (!dateMap[dt]) {
            dateMap[dt] = { dt, qtyIn: 0, blockOuts: {}, lastBal: 0 };
            dynamicBlocks.forEach(b => { dateMap[dt].blockOuts[b] = 0; });
        }
        if (t.type === 'In') dateMap[dt].qtyIn += parseFloat(t.qty) || 0;
        if (t.type === 'Out') {
            const b = t.location || '';
            if (Object.prototype.hasOwnProperty.call(dateMap[dt].blockOuts, b))
                dateMap[dt].blockOuts[b] += parseFloat(t.qty) || 0;
        }
        dateMap[dt].lastBal = t._bal;
    });
    const dateRows = Object.values(dateMap).sort((a, b) => a.dt < b.dt ? -1 : a.dt > b.dt ? 1 : 0);
    _cu.convertRows(dateRows); bfQty = _cu.conv(bfQty);

    // Header
    const headerHtml = `
        <div style="margin-bottom:12px;">
            <span style="font-size:12px;font-weight:600;color:#555;">Item: </span>
            <span style="font-size:13px;font-weight:700;word-break:break-word;">${item.name}</span>
        </div>`;

    // Status / BF line
    const statusHtml = `<div style="display:flex;justify-content:flex-end;margin-bottom:14px;padding:6px 2px;border-bottom:1px solid #f0f0f0;">
        <p style="font-size:13px;color:#555;margin:0;">${d.fr_bring_forward || 'Bring Forward'} : <strong>${_cu.fmt(bfQty)} ${unit}</strong></p>
    </div>`;

    // Detail pivot table
    const nCols = 2 + dynamicBlocks.length + 2;
    const totalHa = dynamicBlocks.reduce((s, b) => s + (blockArea(b) || 0), 0); // area from Estate Info
    const blockHdrs = dynamicBlocks.map(b => {
        const ha   = blockArea(b);
        const area = ha != null ? ha.toFixed(2) : '—';
        return `<th style="padding:5px 8px;text-align:right;border:1px solid #dbeafe;min-width:80px;background:#dbeafe;">${b}<br/><span style="font-weight:400;font-size:11px;">${area} Ha</span></th>`;
    }).join('');

    let detailRows = '';
    if (dateRows.length === 0) {
        detailRows = `<tr><td colspan="${nCols}" style="padding:14px;text-align:center;color:#9ca3af;">${d.fr_no_data || 'No records found.'}</td></tr>`;
    } else {
        detailRows = dateRows.map(row => {
            const blockCells = dynamicBlocks.map(b => {
                const outQty = row.blockOuts[b] || 0;
                return `<td style="padding:5px 8px;text-align:right;border-bottom:1px solid #eff6ff;font-size:13px;">${outQty > 0 ? _cu.fmt(outQty) : '<span style="color:#d1d5db;">-</span>'}</td>`;
            }).join('');
            const totalOut = dynamicBlocks.reduce((s, b) => s + (row.blockOuts[b] || 0), 0);
            const bal = row.lastBal;
            const balStyle = bal < 0 ? 'color:#dc2626;font-weight:700;' : 'font-weight:600;';
            return `<tr style="border-bottom:1px solid #eff6ff;" onmouseover="this.style.background='#eff6ff';this.cells[0].style.background='#eff6ff'" onmouseout="this.style.background='';this.cells[0].style.background='#fff'">
                <td style="padding:5px 8px;font-size:13px;white-space:nowrap;position:sticky;left:0;z-index:1;background:#fff;">${fmtDate(row.dt)}</td>
                <td style="padding:5px 8px;text-align:right;font-size:13px;color:#1d4ed8;">${row.qtyIn > 0 ? _cu.fmt(row.qtyIn) : '<span style="color:#d1d5db;">-</span>'}</td>
                ${blockCells}
                <td style="padding:5px 8px;text-align:right;font-size:13px;font-weight:600;">${totalOut > 0 ? _cu.fmt(totalOut) : '<span style="color:#d1d5db;">-</span>'}</td>
                <td style="padding:5px 8px;text-align:right;font-size:13px;${balStyle}">${_cu.fmt(bal)}</td>
            </tr>`;
        }).join('');
    }

    const detailHtml = `
        <div style="overflow:auto;max-height:420px;">
            <table style="min-width:100%;font-size:13px;border-collapse:collapse;">
                <thead style="position:sticky;top:0;z-index:3;background:#dbeafe;color:#1e40af;">
                    <tr>
                        <th rowspan="2" style="padding:6px 8px;text-align:left;border:1px solid #bfdbfe;position:sticky;left:0;z-index:4;background:#dbeafe;">${d.col_date || 'Date'}</th>
                        <th rowspan="2" style="padding:6px 8px;text-align:right;border:1px solid #bfdbfe;background:#dbeafe;">${d.fr_col_qty_in || 'Quantity In'}<br/><span style="font-weight:400;font-size:11px;">(${unit})</span></th>
                        <th colspan="${dynamicBlocks.length || 1}" style="padding:6px 8px;text-align:center;background:#fef3c7;color:#92400e;border:1px solid #fde68a;">${d.fr_col_qty_out || 'Quantity Out'}<br/><span style="font-weight:400;font-size:11px;">(${unit})</span></th>
                        <th rowspan="2" style="padding:6px 8px;text-align:right;border:1px solid #bfdbfe;background:#dbeafe;">${d.fr_col_total_out || 'Total Quantity Out'}<br/><span style="font-weight:400;font-size:11px;">(${unit})</span></th>
                        <th rowspan="2" style="padding:6px 8px;text-align:right;border:1px solid #bfdbfe;background:#dbeafe;">${d.col_balance || 'Balance'}<br/><span style="font-weight:400;font-size:11px;">(${unit})</span></th>
                    </tr>
                    <tr>${dynamicBlocks.length ? blockHdrs : '<th style="border:1px solid #dbeafe;padding:5px 8px;background:#dbeafe;">—</th>'}</tr>
                </thead>
                <tbody>${detailRows}</tbody>
            </table>
        </div>`;

    container.innerHTML = `<div class="bg-white p-6 rounded-xl shadow">
        ${headerHtml}
        ${statusHtml}
        ${detailHtml}
    </div>`;
}

function clearChemRecord() {
    const itemSel = document.getElementById('chemRecordItem');
    if (itemSel) itemSel.value = '';
    renderChemRecord();
}

function exportChemRecord() {
    if (!window.XLSX) { needXLSX().then(() => exportChemRecord()).catch(() => {}); return; }
    if (typeof XLSX === 'undefined') { alert('Excel library not loaded.'); return; }
    const itemSel = document.getElementById('chemRecordItem');
    const itemId  = itemSel ? itemSel.value : '';
    if (!itemId) { alert('Please select a Chemical Item first.'); return; }

    const item       = items.find(i => String(i.id) === String(itemId));
    const fromFilter = (document.getElementById('chemRecordFrom') || {}).value || '';
    const toFilter   = (document.getElementById('chemRecordTo')   || {}).value || '';
    const _cu        = _chemRecordUnit(item); // base unit (litre) or package unit (jar), by the item's Default Input Unit
    const unit       = _cu.unit;

    const allItemTxns = transactions
        .filter(t => String(t.itemId) === String(itemId))
        .slice()
        .sort((a, b) => ((a.date || '') < (b.date || '') ? -1 : 1));

    let runBal = 0;
    const txnWithBal = allItemTxns.map(t => {
        const q = parseFloat(t.qty) || 0;
        if (t.type === 'In')  runBal += q;
        if (t.type === 'Out') runBal -= q;
        if (t.type === 'Adj') runBal += q;
        return Object.assign({}, t, { _bal: runBal });
    });

    const dynamicBlocks = recordBlocks(allItemTxns); // the blocks of Estate Info

    let bfQty = 0;
    if (fromFilter) {
        const bfRows = txnWithBal.filter(t => (t.date || '') < fromFilter);
        bfQty = bfRows.length > 0 ? bfRows[bfRows.length - 1]._bal : 0;
    }

    let display = [...txnWithBal];
    if (fromFilter) display = display.filter(t => (t.date || '') >= fromFilter);
    if (toFilter)   display = display.filter(t => (t.date || '') <= toFilter);

    const dateMap = {};
    display.forEach(t => {
        const dt = t.date || '';
        // Adjustments are not shown: no row, not in Quantity In. The balance still counts them.
        if (t.type === 'Adj') { if (dateMap[dt]) dateMap[dt].lastBal = t._bal; return; }
        if (!dateMap[dt]) { dateMap[dt] = { dt, qtyIn: 0, blockOuts: {}, lastBal: 0 }; dynamicBlocks.forEach(b => { dateMap[dt].blockOuts[b] = 0; }); }
        if (t.type === 'In') dateMap[dt].qtyIn += parseFloat(t.qty) || 0;
        if (t.type === 'Out' && Object.prototype.hasOwnProperty.call(dateMap[dt].blockOuts, t.location || ''))
            dateMap[dt].blockOuts[t.location] += parseFloat(t.qty) || 0;
        dateMap[dt].lastBal = t._bal;
    });
    const dateRows = Object.values(dateMap).sort((a, b) => a.dt < b.dt ? -1 : 1);
    _cu.convertRows(dateRows); bfQty = _cu.conv(bfQty);

    if (dateRows.length === 0) { alert('No data to export.'); return; }

    const wsRows = [];
    wsRows.push(['Chemical Issuance Record']);
    wsRows.push([]);
    wsRows.push(['Item:', item ? item.name : '']);
    wsRows.push([]);
    wsRows.push(['', '', 'Bring Forward :', _cu.r2(bfQty)]);
    wsRows.push([]);

    const blockAreaLabels = dynamicBlocks.map(b => {
        const ha   = blockArea(b); // area from Estate Info
        const area = ha != null ? ha.toFixed(2) : '—';
        return `${b}\n(${area} Ha)`;
    });
    wsRows.push([`Date`, `Quantity In (${unit})`, ...blockAreaLabels, `Total Quantity Out (${unit})`, `Balance (${unit})`]);

    dateRows.forEach(row => {
        const blockVals = dynamicBlocks.map(b => row.blockOuts[b] > 0 ? _cu.r2(row.blockOuts[b]) : '');
        const totalOut  = dynamicBlocks.reduce((s, b) => s + (row.blockOuts[b] || 0), 0);
        wsRows.push([fmtDate(row.dt), row.qtyIn > 0 ? _cu.r2(row.qtyIn) : '', ...blockVals, _cu.r2(totalOut), _cu.r2(row.lastBal)]);
    });

    const ws = XLSX.utils.aoa_to_sheet(wsRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Chemical Application');
    XLSX.writeFile(wb, 'ChemicalApplicationRecord.xlsx');
}

function printChemRecord() {
    const reportEl = document.getElementById('chemRecordReport');
    if (!reportEl || !reportEl.innerHTML.trim()) { alert('Please select a Chemical Item first.'); return; }

    const itemSel    = document.getElementById('chemRecordItem');
    const itemName   = itemSel ? (itemSel.options[itemSel.selectedIndex] || {}).text || '' : '';
    const fromVal    = (document.getElementById('chemRecordFrom') || {}).value || '';
    const toVal      = (document.getElementById('chemRecordTo')   || {}).value || '';
    const estateEl   = document.querySelector('.estate-name-display, #estateNameDisplay, [data-estate-name]');
    const estateName = estateEl ? (estateEl.textContent || estateEl.getAttribute('data-estate-name') || '').trim() : '';
    const dateRange  = (fromVal || toVal) ? `${(fromVal && fmtDate(fromVal)) || '—'} to ${(toVal && fmtDate(toVal)) || '—'}` : 'All dates';
    const printDate  = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

    const win = window.open('', '_blank');
    if (!win) { alert('Pop-up blocked. Please allow pop-ups for this page.'); return; }

    win.document.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<title>Chemical Issuance Record</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; font-size: 12px; color: #111; background: #fff; padding: 20px 24px; }
  h1 { font-size: 16px; font-weight: 700; margin-bottom: 2px; }
  .sub { font-size: 11px; color: #555; margin-bottom: 12px; }
  .meta { display: flex; justify-content: space-between; font-size: 11px; color: #444; border-bottom: 1px solid #ccc; padding-bottom: 6px; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11.5px; }
  th, td { border: 1px solid #ccc; padding: 4px 7px; }
  th { background: #dbeafe; font-weight: 700; }
  .text-right { text-align: right; }
  @media print { body { padding: 10px 14px; } @page { margin: 12mm 10mm; size: A4 landscape; } }
</style>
</head>
<body>
<h1>&#9879;&#65039; Chemical Issuance Record</h1>
${estateName ? `<div class="sub">${estateName}</div>` : ''}
<div class="meta">
  <span><strong>Item:</strong> ${itemName}</span>
  <span><strong>Period:</strong> ${dateRange}</span>
  <span><strong>Printed:</strong> ${printDate}</span>
</div>
${reportEl.innerHTML}
<script>
  document.querySelectorAll('button, input, select').forEach(el => el.remove());
  window.onload = function() { window.print(); };
<\/script>
</body>
</html>`);
    win.document.close();
}

/* =================================================================
   FIELD PLANTING RECORD
   ================================================================= */

function renderPlantRecord() {
    const d = I18N[currentLang] || I18N['en'];

    // Populate item dropdown (Oil Palm Seedling items only)
    const itemSel = document.getElementById('plantRecordItem');
    if (itemSel) {
        const cur = itemSel.value;
        const seedlingItems = items.filter(i => i.category === 'Oil Palm Seedling');
        itemSel.innerHTML = `<option value="">${d.pr_select_item || '-- Select a Seedling Item --'}</option>` +
            seedlingItems.map(i =>
                `<option value="${i.id}"${String(i.id) === String(cur) ? ' selected' : ''}>${i.name}</option>`
            ).join('');
        // Auto-select first item if none selected
        if (!itemSel.value && itemSel.options.length > 1) itemSel.value = itemSel.options[1].value;
    }

    const container = document.getElementById('plantRecordReport');
    if (!container) return;

    const itemId     = itemSel ? itemSel.value : '';
    const fromFilter = (document.getElementById('plantRecordFrom') || {}).value || '';
    const toFilter   = (document.getElementById('plantRecordTo')   || {}).value || '';

    if (!itemId) {
        container.innerHTML = `<div class="bg-white p-8 rounded-xl shadow text-center text-gray-400">
            <p class="text-base">${d.pr_select_item_prompt || 'Please select a Seedling Item above to view the planting record.'}</p>
        </div>`;
        return;
    }

    const item = items.find(i => String(i.id) === String(itemId));
    if (!item) { container.innerHTML = ''; return; }

    const unit = item.unit || '';

    // All txns for this item with running balance
    const allItemTxns = transactions
        .filter(t => String(t.itemId) === String(itemId))
        .slice()
        .sort((a, b) => ((a.date || '') < (b.date || '') ? -1 : (a.date || '') > (b.date || '') ? 1 : 0));

    let runBal = 0;
    const txnWithBal = allItemTxns.map(t => {
        const q = parseFloat(t.qty) || 0;
        if (t.type === 'In')  runBal += q;
        if (t.type === 'Out') runBal -= q;
        if (t.type === 'Adj') runBal += q;
        return Object.assign({}, t, { _bal: runBal });
    });

    // Dynamic block columns from Out transactions
    const dynamicBlocks = recordBlocks(allItemTxns); // the blocks of Estate Info

    // Bring Forward = balance just before fromFilter (0 if no date filter)
    let bfQty = 0;
    if (fromFilter) {
        const bfRows = txnWithBal.filter(t => (t.date || '') < fromFilter);
        bfQty = bfRows.length > 0 ? bfRows[bfRows.length - 1]._bal : 0;
    }

    // Filter display
    let display = [...txnWithBal];
    if (fromFilter) display = display.filter(t => (t.date || '') >= fromFilter);
    if (toFilter)   display = display.filter(t => (t.date || '') <= toFilter);

    // Group by date
    const dateMap = {};
    display.forEach(t => {
        const dt = t.date || '';
        // Adjustments are not shown: no row, not in Quantity In. The balance still counts them.
        if (t.type === 'Adj') { if (dateMap[dt]) dateMap[dt].lastBal = t._bal; return; }
        if (!dateMap[dt]) {
            dateMap[dt] = { dt, qtyIn: 0, blockOuts: {}, lastBal: 0 };
            dynamicBlocks.forEach(b => { dateMap[dt].blockOuts[b] = 0; });
        }
        if (t.type === 'In') dateMap[dt].qtyIn += parseFloat(t.qty) || 0;
        if (t.type === 'Out') {
            const b = t.location || '';
            if (Object.prototype.hasOwnProperty.call(dateMap[dt].blockOuts, b))
                dateMap[dt].blockOuts[b] += parseFloat(t.qty) || 0;
        }
        dateMap[dt].lastBal = t._bal;
    });
    const dateRows = Object.values(dateMap).sort((a, b) => a.dt < b.dt ? -1 : a.dt > b.dt ? 1 : 0);

    // Header
    const headerHtml = `
        <div style="margin-bottom:12px;">
            <span style="font-size:12px;font-weight:600;color:#555;">Item: </span>
            <span style="font-size:13px;font-weight:700;word-break:break-word;">${item.name}</span>
        </div>`;

    // Bring Forward line
    const statusHtml = `<div style="display:flex;justify-content:flex-end;margin-bottom:14px;padding:6px 2px;border-bottom:1px solid #f0f0f0;">
        <p style="font-size:13px;color:#555;margin:0;">${d.fr_bring_forward || 'Bring Forward'} : <strong>${bfQty.toFixed(2)}</strong></p>
    </div>`;

    // Pivot table
    const nCols = 2 + dynamicBlocks.length + 2;
    const blockHdrs = dynamicBlocks.map(b =>
        `<th style="padding:5px 8px;text-align:right;border:1px solid #fde68a;min-width:80px;background:#fef3c7;">${b}</th>`
    ).join('');

    let detailRows = '';
    if (dateRows.length === 0) {
        detailRows = `<tr><td colspan="${nCols}" style="padding:14px;text-align:center;color:#9ca3af;">${d.pr_no_data || 'No records found.'}</td></tr>`;
    } else {
        detailRows = dateRows.map(row => {
            const blockCells = dynamicBlocks.map(b => {
                const outQty = row.blockOuts[b] || 0;
                return `<td style="padding:5px 8px;text-align:right;border-bottom:1px solid #fef9c3;font-size:13px;">${outQty > 0 ? outQty.toFixed(2) : '<span style="color:#d1d5db;">-</span>'}</td>`;
            }).join('');
            const totalOut = dynamicBlocks.reduce((s, b) => s + (row.blockOuts[b] || 0), 0);
            const bal = row.lastBal;
            const balStyle = bal < 0 ? 'color:#dc2626;font-weight:700;' : 'font-weight:600;';
            return `<tr style="border-bottom:1px solid #fef9c3;" onmouseover="this.style.background='#fefce8';this.cells[0].style.background='#fefce8'" onmouseout="this.style.background='';this.cells[0].style.background='#fff'">
                <td style="padding:5px 8px;font-size:13px;white-space:nowrap;position:sticky;left:0;z-index:1;background:#fff;">${fmtDate(row.dt)}</td>
                <td style="padding:5px 8px;text-align:right;font-size:13px;color:#b45309;">${row.qtyIn > 0 ? row.qtyIn.toFixed(2) : '<span style="color:#d1d5db;">-</span>'}</td>
                ${blockCells}
                <td style="padding:5px 8px;text-align:right;font-size:13px;font-weight:600;">${totalOut > 0 ? totalOut.toFixed(2) : '<span style="color:#d1d5db;">-</span>'}</td>
                <td style="padding:5px 8px;text-align:right;font-size:13px;${balStyle}">${bal.toFixed(2)}</td>
            </tr>`;
        }).join('');
    }

    const detailHtml = `
        <div style="overflow:auto;max-height:420px;">
            <table style="min-width:100%;font-size:13px;border-collapse:collapse;">
                <thead style="position:sticky;top:0;z-index:3;background:#fef3c7;color:#92400e;">
                    <tr>
                        <th rowspan="2" style="padding:6px 8px;text-align:left;border:1px solid #fde68a;position:sticky;left:0;z-index:4;background:#fef3c7;">${d.col_date || 'Date'}</th>
                        <th rowspan="2" style="padding:6px 8px;text-align:right;border:1px solid #fde68a;background:#fef3c7;">${d.pr_col_penerimaan || 'Quantity In'}<br/><span style="font-weight:400;font-size:11px;">(${unit})</span></th>
                        <th colspan="${dynamicBlocks.length || 1}" style="padding:6px 8px;text-align:center;background:#d97706;color:#fff;border:1px solid #b45309;">${d.pr_col_pengeluaran || 'Quantity Out'}<br/><span style="font-weight:400;font-size:11px;">(${unit})</span></th>
                        <th rowspan="2" style="padding:6px 8px;text-align:right;border:1px solid #fde68a;background:#fef3c7;">${d.pr_col_jumlah || 'Total Quantity Out'}<br/><span style="font-weight:400;font-size:11px;">(${unit})</span></th>
                        <th rowspan="2" style="padding:6px 8px;text-align:right;border:1px solid #fde68a;background:#fef3c7;">${d.col_balance || 'Balance'}<br/><span style="font-weight:400;font-size:11px;">(${unit})</span></th>
                    </tr>
                    <tr>${dynamicBlocks.length ? blockHdrs : '<th style="border:1px solid #fde68a;padding:5px 8px;background:#fef3c7;">—</th>'}</tr>
                </thead>
                <tbody>${detailRows}</tbody>
            </table>
        </div>`;

    container.innerHTML = `<div class="bg-white p-6 rounded-xl shadow">
        ${headerHtml}
        ${statusHtml}
        ${detailHtml}
    </div>`;
}

function clearPlantRecord() {
    const itemSel = document.getElementById('plantRecordItem');
    if (itemSel) itemSel.value = '';
    renderPlantRecord();
}

function exportPlantRecord() {
    if (!window.XLSX) { needXLSX().then(() => exportPlantRecord()).catch(() => {}); return; }
    if (typeof XLSX === 'undefined') { alert('Excel library not loaded.'); return; }
    const itemSel = document.getElementById('plantRecordItem');
    const itemId  = itemSel ? itemSel.value : '';
    if (!itemId) { alert('Please select a Seedling Item first.'); return; }

    const item       = items.find(i => String(i.id) === String(itemId));
    const fromFilter = (document.getElementById('plantRecordFrom') || {}).value || '';
    const toFilter   = (document.getElementById('plantRecordTo')   || {}).value || '';
    const unit       = item ? item.unit || '' : '';

    const allItemTxns = transactions
        .filter(t => String(t.itemId) === String(itemId))
        .slice()
        .sort((a, b) => ((a.date || '') < (b.date || '') ? -1 : 1));

    let runBal = 0;
    const txnWithBal = allItemTxns.map(t => {
        const q = parseFloat(t.qty) || 0;
        if (t.type === 'In')  runBal += q;
        if (t.type === 'Out') runBal -= q;
        if (t.type === 'Adj') runBal += q;
        return Object.assign({}, t, { _bal: runBal });
    });

    const dynamicBlocks = recordBlocks(allItemTxns); // the blocks of Estate Info

    let bfQty = 0;
    if (fromFilter) {
        const bfRows = txnWithBal.filter(t => (t.date || '') < fromFilter);
        bfQty = bfRows.length > 0 ? bfRows[bfRows.length - 1]._bal : 0;
    }

    let display = [...txnWithBal];
    if (fromFilter) display = display.filter(t => (t.date || '') >= fromFilter);
    if (toFilter)   display = display.filter(t => (t.date || '') <= toFilter);

    const dateMap = {};
    display.forEach(t => {
        const dt = t.date || '';
        // Adjustments are not shown: no row, not in Quantity In. The balance still counts them.
        if (t.type === 'Adj') { if (dateMap[dt]) dateMap[dt].lastBal = t._bal; return; }
        if (!dateMap[dt]) { dateMap[dt] = { dt, qtyIn: 0, blockOuts: {}, lastBal: 0 }; dynamicBlocks.forEach(b => { dateMap[dt].blockOuts[b] = 0; }); }
        if (t.type === 'In') dateMap[dt].qtyIn += parseFloat(t.qty) || 0;
        if (t.type === 'Out' && Object.prototype.hasOwnProperty.call(dateMap[dt].blockOuts, t.location || ''))
            dateMap[dt].blockOuts[t.location] += parseFloat(t.qty) || 0;
        dateMap[dt].lastBal = t._bal;
    });
    const dateRows = Object.values(dateMap).sort((a, b) => a.dt < b.dt ? -1 : 1);

    if (dateRows.length === 0) { alert('No data to export.'); return; }

    const wsRows = [];
    wsRows.push(['Field Planting Record']);
    wsRows.push([]);
    wsRows.push(['Item:', item ? item.name : '']);
    wsRows.push([]);
    wsRows.push(['', '', 'Bring Forward :', parseFloat(bfQty.toFixed(2))]);
    wsRows.push([]);
    wsRows.push([`Date`, `Quantity In (${unit})`, ...dynamicBlocks, `Total Quantity Out (${unit})`, `Balance (${unit})`]);

    dateRows.forEach(row => {
        const blockVals = dynamicBlocks.map(b => row.blockOuts[b] > 0 ? parseFloat(row.blockOuts[b].toFixed(2)) : '');
        const totalOut  = dynamicBlocks.reduce((s, b) => s + (row.blockOuts[b] || 0), 0);
        wsRows.push([fmtDate(row.dt), row.qtyIn > 0 ? parseFloat(row.qtyIn.toFixed(2)) : '', ...blockVals, parseFloat(totalOut.toFixed(2)), parseFloat(row.lastBal.toFixed(2))]);
    });

    const ws = XLSX.utils.aoa_to_sheet(wsRows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Field Planting Record');
    XLSX.writeFile(wb, 'FieldPlantingRecord.xlsx');
}

function printPlantRecord() {
    const reportEl = document.getElementById('plantRecordReport');
    if (!reportEl || !reportEl.innerHTML.trim()) { alert('Please select a Seedling Item first.'); return; }

    const itemSel    = document.getElementById('plantRecordItem');
    const itemName   = itemSel ? (itemSel.options[itemSel.selectedIndex] || {}).text || '' : '';
    const fromVal    = (document.getElementById('plantRecordFrom') || {}).value || '';
    const toVal      = (document.getElementById('plantRecordTo')   || {}).value || '';
    const estateEl   = document.querySelector('.estate-name-display, #estateNameDisplay, [data-estate-name]');
    const estateName = estateEl ? (estateEl.textContent || estateEl.getAttribute('data-estate-name') || '').trim() : '';
    const dateRange  = (fromVal || toVal) ? `${(fromVal && fmtDate(fromVal)) || '—'} to ${(toVal && fmtDate(toVal)) || '—'}` : 'All dates';
    const printDate  = new Date().toLocaleDateString(undefined, { year: 'numeric', month: 'long', day: 'numeric' });

    const win = window.open('', '_blank');
    if (!win) { alert('Pop-up blocked. Please allow pop-ups for this page.'); return; }

    win.document.write(`<!doctype html>
<html>
<head>
<meta charset="utf-8"/>
<title>Field Planting Record</title>
<style>
  * { box-sizing: border-box; margin: 0; padding: 0; }
  body { font-family: Arial, sans-serif; font-size: 12px; color: #111; background: #fff; padding: 20px 24px; }
  h1 { font-size: 16px; font-weight: 700; margin-bottom: 2px; }
  .sub { font-size: 11px; color: #555; margin-bottom: 12px; }
  .meta { display: flex; justify-content: space-between; font-size: 11px; color: #444; border-bottom: 1px solid #ccc; padding-bottom: 6px; margin-bottom: 14px; }
  table { width: 100%; border-collapse: collapse; margin-bottom: 14px; font-size: 11.5px; }
  th, td { border: 1px solid #ccc; padding: 4px 7px; }
  th { background: #fef3c7; font-weight: 700; }
  .text-right { text-align: right; }
  @media print { body { padding: 10px 14px; } @page { margin: 12mm 10mm; size: A4 landscape; } }
</style>
</head>
<body>
<h1>&#127807; Field Planting Record</h1>
${estateName ? `<div class="sub">${estateName}</div>` : ''}
<div class="meta">
  <span><strong>Item:</strong> ${itemName}</span>
  <span><strong>Period:</strong> ${dateRange}</span>
  <span><strong>Printed:</strong> ${printDate}</span>
</div>
${reportEl.innerHTML}
<script>
  document.querySelectorAll('button, input, select').forEach(el => el.remove());
  window.onload = function() { window.print(); };
<\/script>
</body>
</html>`);
    win.document.close();
}

/* =================================================================
   TRANSACTION PICTURE HELPERS
   ================================================================= */

/** Called when the user selects a file — shows thumbnail preview */
function previewTxnPicture(input) { _photoAddPhotos('txn', input); } // up to 5, shrunk

/** Returns the first chosen picture, or null if none (_photoGetPhotos('txn') has them all) */
function getTxnPictureBase64() { return _photoGetPhotos('txn')[0] || null; }

/* Shrink a photo: longest side at most maxPx, JPEG at the given quality (as the Rainfall page does) */
function _compressImageDataUrl(dataUrl, maxPx, quality, callback) {
    const img = new Image();
    img.onload = function() {
        let w = img.width, h = img.height;
        if (w > maxPx || h > maxPx) {
            if (w >= h) { h = Math.round(h * maxPx / w); w = maxPx; }
            else        { w = Math.round(w * maxPx / h); h = maxPx; }
        }
        const canvas = document.createElement('canvas');
        canvas.width = w; canvas.height = h;
        canvas.getContext('2d').drawImage(img, 0, 0, w, h);
        callback(canvas.toDataURL('image/jpeg', quality));
    };
    img.onerror = function() { callback(dataUrl); }; // fallback: keep original
    img.src = dataUrl;
}

/* ── up to 5 photos per form, each shrunk like rainfall photos (800 px, JPEG 0.6) ── */
var _photoPhotoSets = { txn: [], toolsTxnPic: [], editTxn: [] };
var _PHOTO_UI = {
    txn:         { wrap: 'txnPicturePreviewWrap',     inputs: ['txnPicture', 'txnPictureCamera', 'txnPictureFile'],                         fn: 'txnPictureFilename' },
    toolsTxnPic: { wrap: 'toolsTxnPicPreviewWrap',    inputs: ['toolsTxnPicPicture', 'toolsTxnPicPictureCamera', 'toolsTxnPicPictureFile'], fn: 'toolsTxnPicFilename' },
    editTxn:     { wrap: 'editTxnPicturePreviewWrap', inputs: ['editTxnPicture', 'editTxnPictureCamera', 'editTxnPictureFile'] }
};
function _photoGetPhotos(prefix) { return (_photoPhotoSets[prefix] || []).slice(); }
function _photoSetPhotos(prefix, list) {
    _photoPhotoSets[prefix] = (list || []).filter(Boolean).slice(0, MAX_PHOTOS);
    var ui = _PHOTO_UI[prefix];
    if (ui) ui.inputs.forEach(function(id) { var el = document.getElementById(id); if (el) el.value = ''; });
    _photoRenderPhotos(prefix);
}
function _photoRemovePhoto(prefix, i) {
    var l = _photoGetPhotos(prefix); l.splice(i, 1);
    _photoPhotoSets[prefix] = l; _photoRenderPhotos(prefix);
}
function _photoPhotoText(k, fb) { var d = I18N[currentLang] || I18N['en']; return d[k] || fb; }
function _photoAddPhotos(prefix, input) {
    var files = Array.prototype.slice.call((input && input.files) || []);
    if (input) input.value = '';
    if (!files.length) return;
    var room = MAX_PHOTOS - _photoGetPhotos(prefix).length;
    if (files.length > room) alert(_photoPhotoText('photo_max', 'You can attach up to 5 photos.'));
    files.slice(0, Math.max(0, room)).forEach(function(file) {
        var reader = new FileReader();
        reader.onload = function(e) {
            _compressImageDataUrl(e.target.result, 800, 0.6, function(small) {
                if (_photoPhotoSets[prefix].length >= MAX_PHOTOS) return;
                _photoPhotoSets[prefix].push(small);
                _photoRenderPhotos(prefix);
            });
        };
        reader.readAsDataURL(file);
    });
}
function _photoRenderPhotos(prefix) {
    var ui = _PHOTO_UI[prefix]; if (!ui) return;
    var wrap = document.getElementById(ui.wrap); if (!wrap) return;
    var list = _photoPhotoSets[prefix] || [];
    var grid = wrap.querySelector('.mtp-photo-grid');
    if (!grid) {
        Array.prototype.forEach.call(wrap.children, function(c) { c.style.display = 'none'; }); // the old single preview
        grid = document.createElement('div');
        grid.className = 'mtp-photo-grid';
        grid.style.cssText = 'display:grid;grid-template-columns:repeat(auto-fill,minmax(76px,1fr));gap:10px;width:100%;';
        var cnt = document.createElement('div');
        cnt.className = 'mtp-photo-count';
        cnt.style.cssText = 'font-size:12px;color:#166534;font-weight:600;font-family:Inter,sans-serif;';
        wrap.appendChild(grid); wrap.appendChild(cnt);
    }
    grid.innerHTML = list.map(function(u, i) {
        return '<div style="position:relative;aspect-ratio:1/1;">'
            + '<img src="' + u + '" alt="" onclick="_photoViewPhotos(_photoGetPhotos(\'' + prefix + '\'),' + i + ')" style="width:100%;height:100%;object-fit:cover;border-radius:10px;border:2px solid #86EFAC;cursor:pointer;" />'
            + '<button type="button" aria-label="Remove" onclick="_photoRemovePhoto(\'' + prefix + '\',' + i + ')" style="position:absolute;top:-7px;right:-7px;width:24px;height:24px;border-radius:50%;border:2px solid #fff;background:#DC2626;color:#fff;font-size:12px;line-height:18px;cursor:pointer;padding:0;">✕</button>'
            + '</div>';
    }).join('');
    wrap.querySelector('.mtp-photo-count').textContent = list.length + ' / ' + MAX_PHOTOS + ' ' + _photoPhotoText('photo_count', 'photos');
    wrap.style.display = list.length ? 'flex' : 'none';
    wrap.classList.toggle('hidden', !list.length);
    if (ui.fn) { var fn = document.getElementById(ui.fn); if (fn) { fn.textContent = ''; fn.classList.add('hidden'); } }
}
// Full-screen viewer for a record's photos, with previous / next
function _photoViewPhotos(list, start) {
    list = (list || []).filter(Boolean); if (!list.length) return;
    var i = Math.min(Math.max(start || 0, 0), list.length - 1);
    var ov = document.createElement('div');
    ov.style.cssText = 'position:fixed;inset:0;z-index:9999;background:rgba(0,0,0,.88);display:flex;align-items:center;justify-content:center;padding:16px;';
    var img = document.createElement('img');
    img.style.cssText = 'max-width:100%;max-height:84vh;border-radius:12px;box-shadow:0 8px 40px rgba(0,0,0,.6);';
    var cnt = document.createElement('div');
    cnt.style.cssText = 'position:absolute;bottom:18px;left:0;right:0;text-align:center;color:#fff;font:600 14px Inter,sans-serif;';
    var btn = function(txt, css, fn) { var b = document.createElement('button'); b.type = 'button'; b.textContent = txt; b.style.cssText = 'position:absolute;background:rgba(255,255,255,.18);border:none;color:#fff;font-size:24px;width:44px;height:44px;border-radius:50%;cursor:pointer;' + css; b.onclick = function(e) { e.stopPropagation(); fn(); }; return b; };
    var show = function() { img.src = list[i]; cnt.textContent = list.length > 1 ? (i + 1) + ' / ' + list.length : ''; };
    ov.appendChild(img); ov.appendChild(cnt);
    ov.appendChild(btn('✕', 'top:16px;right:16px;font-size:20px;', function() { ov.remove(); }));
    if (list.length > 1) {
        ov.appendChild(btn('‹', 'left:10px;top:50%;margin-top:-22px;', function() { i = (i - 1 + list.length) % list.length; show(); }));
        ov.appendChild(btn('›', 'right:10px;top:50%;margin-top:-22px;', function() { i = (i + 1) % list.length; show(); }));
    }
    ov.onclick = function(e) { if (e.target === ov) ov.remove(); };
    show(); document.body.appendChild(ov);
}

/** Clears the picture upload field and preview */
function clearTxnPicture() {
    _photoSetPhotos('txn', []); // up to 5 photos
}

/* =================================================================
   VIEW TRANSACTION PICTURE
   ================================================================= */
function viewTxnPicture(id) {
    const txn = transactions.find(t => String(t.id) === String(id));
    if (!txn || !txn.picture) { alert('No picture available for this transaction.'); return; }
    _photoViewPhotos(_photoRecordPhotos(txn), 0); // every photo of the record
}

/* =================================================================
   TABLE FILTER / SEARCH HELPERS
   ================================================================= */

/** Generic: filter tbody rows by hiding non-matching ones */
function filterTableRows(tbodyId, query) {
    const q = query.trim().toLowerCase();
    const rows = document.querySelectorAll('#' + tbodyId + ' tr');
    let visible = 0;
    rows.forEach(tr => {
        const text = tr.textContent.toLowerCase();
        const show = !q || text.includes(q);
        tr.style.display = show ? '' : 'none';
        if (show) visible++;
    });
    return visible;
}

/* -- Manuring Progress -- */
function applyFilterRpRound() {
    const roundSel = (document.getElementById('filterRpRound') || {}).value || '';
    const fertSel  = (document.getElementById('filterRpFertilizer') || {}).value || '';
    document.querySelectorAll('#roundProgressBody tr').forEach(tr => {
        const roundCell = tr.cells && tr.cells[0] ? tr.cells[0].textContent.trim() : '';
        const fertCell  = tr.cells && tr.cells[1] ? tr.cells[1].textContent.trim() : '';
        const roundOk = !roundSel || roundCell.includes(roundSel);
        const fertOk  = !fertSel  || fertCell.includes(fertSel);
        tr.dataset.fOut = (roundOk && fertOk) ? '' : '1';
    });
    applyFopsPaging('roundProgressBody');
}
function applyFilterRpBlock() {
    const roundSel = (document.getElementById('filterRpBlockRound') || {}).value || '';
    const fertSel  = (document.getElementById('filterRpBlockFertilizer') || {}).value || '';
    const blockSel = (document.getElementById('filterRpBlock') || {}).value || '';
    document.querySelectorAll('#roundProgressBlockBody tr').forEach(tr => {
        const roundCell = tr.cells && tr.cells[0] ? tr.cells[0].textContent.trim() : '';
        const fertCell  = tr.cells && tr.cells[1] ? tr.cells[1].textContent.trim() : '';
        const blockCell = tr.cells && tr.cells[2] ? tr.cells[2].textContent.trim() : '';
        const roundOk = !roundSel || roundCell.includes(roundSel);
        const fertOk  = !fertSel  || fertCell.includes(fertSel);
        const blockOk = !blockSel || blockCell.includes(blockSel);
        tr.dataset.fOut = (roundOk && fertOk && blockOk) ? '' : '1';
    });
    applyFopsPaging('roundProgressBlockBody');
}
function populateRpFilters() {
    const roundNames = [...new Set(manuringRounds.map(r => r.name).filter(Boolean))]
        .sort(compareRoundNames);
    const fertNames  = [...new Set(manuringRounds.map(r => {
        const it = items.find(i => String(i.id) === String(r.fertilizerItemId));
        return it ? it.name : null;
    }).filter(Boolean))].sort();
    const blockNames = [...new Set(
        manuringRounds.flatMap(r => (r.blocks || []).map(b => b.blockName || b.name || b).filter(Boolean))
    )].sort();

    function repopulateSelect(elId, placeholder, opts) {
        const el = document.getElementById(elId);
        if (!el) return;
        const prev = el.value;
        el.innerHTML = `<option value="">${placeholder}</option>` +
            opts.map(n => `<option value="${n}"${n === prev ? ' selected' : ''}>${n}</option>`).join('');
    }

    repopulateSelect('filterRpRound',           '— All Rounds —',      roundNames);
    repopulateSelect('filterRpFertilizer',       '— All Fertilizers —', fertNames);
    repopulateSelect('filterRpBlockRound',       '— All Rounds —',      roundNames);
    repopulateSelect('filterRpBlockFertilizer',  '— All Fertilizers —', fertNames);
    repopulateSelect('filterRpBlock',            '— All Blocks —',      blockNames);
}

/* -- Maintenance Progress -- */
function applyFilterMpRound() {
    const sel = (document.getElementById('filterMpRound') || {}).value || '';
    document.querySelectorAll('#mpByRoundBody tr').forEach(tr => {
        const roundCell = tr.cells && tr.cells[0] ? tr.cells[0].textContent.trim() : '';
        tr.dataset.fOut = (!sel || roundCell.includes(sel)) ? '' : '1';
    });
    applyFopsPaging('mpByRoundBody');
}
function applyFilterMpBlock() {
    const roundSel = (document.getElementById('filterMpBlockRound') || {}).value || '';
    const blockSel = (document.getElementById('filterMpBlock') || {}).value || '';
    // Combined rows are matched on Round / Block; month claim rows follow their combined row (see applyFopsPaging)
    document.querySelectorAll('#mpByBlockBody tr').forEach(tr => {
        if (tr.dataset.mpParent !== undefined) return;
        const roundCell = tr.cells && tr.cells[0] ? tr.cells[0].textContent.trim() : '';
        const blockCell = tr.cells && tr.cells[1] ? tr.cells[1].textContent.trim() : '';
        const roundOk = !roundSel || roundCell.includes(roundSel);
        const blockOk = !blockSel || blockCell.includes(blockSel);
        tr.dataset.fOut = (roundOk && blockOk) ? '' : '1';
    });
    applyFopsPaging('mpByBlockBody');
}

/* -- Field Operations table pages (Fertilizer Issuance / Maintenance Progress) --
   Each table keeps its own page and page size. Filters mark rows with
   data-f-out; applyFopsPaging shows only the matching rows of the current page.
   Month claim rows (data-mp-parent) are not counted: they follow their combined
   row, and only when that row is opened. */
const fopsPaging = {};
function _fopsState(bodyId) {
    return fopsPaging[bodyId] || (fopsPaging[bodyId] = { page: 1, size: 25 });
}
function applyFopsPaging(bodyId) {
    const body = document.getElementById(bodyId);
    if (!body) return;
    const st = _fopsState(bodyId);
    const rows = [...body.rows];
    const isPlaceholder = tr => tr.cells.length === 1;
    const entries = rows.filter(tr => tr.dataset.mpParent === undefined && !isPlaceholder(tr) && tr.dataset.fOut !== '1');

    const total      = entries.length;
    const totalPages = Math.max(1, Math.ceil(total / st.size));
    st.page          = Math.min(Math.max(1, st.page), totalPages);
    const start      = (st.page - 1) * st.size;
    const end        = Math.min(start + st.size, total);
    const onPage     = new Set(entries.slice(start, end));
    const shownGroups = new Set();

    rows.forEach(tr => {
        if (tr.dataset.mpParent !== undefined) return;
        const show = isPlaceholder(tr) || onPage.has(tr);
        tr.style.display = show ? '' : 'none';
        if (show && tr.dataset.mpGroup !== undefined) shownGroups.add(tr.dataset.mpGroup);
    });
    rows.forEach(tr => {
        if (tr.dataset.mpParent === undefined) return;
        const key = tr.dataset.mpParent;
        tr.style.display = (shownGroups.has(key) && mpExpandedGroups.has(key)) ? '' : 'none';
    });

    const infoEl = document.getElementById(bodyId + 'PageInfo');
    if (infoEl) infoEl.textContent = total === 0 ? '' : `Showing ${start + 1}–${end} of ${total} entries`;
    const sizeSel = document.getElementById(bodyId + 'PageSize');
    if (sizeSel && sizeSel.value !== String(st.size)) sizeSel.value = String(st.size);
    _renderFopsPagination(bodyId, total, totalPages);
}
function _renderFopsPagination(bodyId, total, totalPages) {
    const el = document.getElementById(bodyId + 'Pagination');
    if (!el) return;
    if (total === 0 || totalPages <= 1) { el.innerHTML = ''; return; }

    const btnCls  = 'px-3 py-1 rounded border text-xs font-semibold transition-colors';
    const actCls  = 'bg-green-700 text-white border-green-700';
    const idleCls = 'bg-white text-gray-700 border-gray-300 hover:bg-green-50';
    const disCls  = 'bg-white text-gray-300 border-gray-200 cursor-default';
    const cur = _fopsState(bodyId).page;
    function btn(label, page, disabled, active) {
        const cls = disabled ? disCls : (active ? actCls : idleCls);
        const click = (!disabled && !active) ? `onclick="fopsGoToPage('${bodyId}', ${page})"` : '';
        return `<button type="button" class="${btnCls} ${cls}" ${click} ${disabled ? 'disabled' : ''}>${label}</button>`;
    }
    // First, last, current ±2, with ellipsis
    const show = new Set([1, totalPages]);
    for (let p = Math.max(1, cur - 2); p <= Math.min(totalPages, cur + 2); p++) show.add(p);
    let html = btn('First', 1, cur === 1, false) + btn('Previous', cur - 1, cur === 1, false);
    let prev = 0;
    for (const p of [...show].sort((a, b) => a - b)) {
        if (prev && p - prev > 1) html += `<span class="px-1 text-gray-400 text-xs self-center">…</span>`;
        html += btn(p, p, false, p === cur);
        prev = p;
    }
    html += btn('Next', cur + 1, cur === totalPages, false) + btn('Last', totalPages, cur === totalPages, false);
    el.innerHTML = html;
}
function fopsGoToPage(bodyId, page) {
    _fopsState(bodyId).page = page;
    applyFopsPaging(bodyId);
    const tbl = document.getElementById(bodyId);
    if (tbl) tbl.closest('.bg-white')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
}
function onFopsPageSizeChange(bodyId) {
    const sel = document.getElementById(bodyId + 'PageSize');
    const st = _fopsState(bodyId);
    st.size = parseInt(sel && sel.value) || 25;
    st.page = 1;
    applyFopsPaging(bodyId);
}
/** Called by the filter dropdowns before they filter: start again at page 1 */
function fopsFirstPage(bodyId) {
    _fopsState(bodyId).page = 1;
}
function populateMpFilters() {
    // Table a: round dropdown
    const roundSel = document.getElementById('filterMpRound');
    if (roundSel) {
        const prevR = roundSel.value;
        const roundNames = [...new Set(maintClaims.map(c => c.roundName).filter(Boolean))].sort();
        roundSel.innerHTML = '<option value="">— All Rounds —</option>' +
            roundNames.map(n => `<option value="${n}"${n === prevR ? ' selected' : ''}>${n}</option>`).join('');
    }
    // Table b: round + block dropdowns
    const roundSelB = document.getElementById('filterMpBlockRound');
    const blockSelB = document.getElementById('filterMpBlock');
    if (roundSelB) {
        const prevRB = roundSelB.value;
        const roundNamesB = [...new Set(maintClaims.map(c => c.roundName).filter(Boolean))].sort();
        roundSelB.innerHTML = '<option value="">— All Rounds —</option>' +
            roundNamesB.map(n => `<option value="${n}"${n === prevRB ? ' selected' : ''}>${n}</option>`).join('');
    }
    if (blockSelB) {
        const prevB = blockSelB.value;
        const blockNames = [...new Set(maintClaims.map(c => c.blockName).filter(Boolean))].sort();
        blockSelB.innerHTML = '<option value="">— All Blocks —</option>' +
            blockNames.map(n => `<option value="${n}"${n === prevB ? ' selected' : ''}>${n}</option>`).join('');
    }
}

/* -- Chemical Usage -- */
function applyFilterChemRound() {
    const roundSel = (document.getElementById('filterChemRound') || {}).value || '';
    const ingrSel  = (document.getElementById('filterChemIngredient') || {}).value || '';
    document.querySelectorAll('#chemByRoundBody tr').forEach(tr => {
        const roundCell = tr.cells && tr.cells[0] ? tr.cells[0].textContent.trim() : '';
        const ingrCell  = tr.cells && tr.cells[1] ? tr.cells[1].textContent.trim() : '';
        const roundOk = !roundSel || roundCell.includes(roundSel);
        const ingrOk  = !ingrSel  || ingrCell.includes(ingrSel);
        tr.style.display = (roundOk && ingrOk) ? '' : 'none';
    });
}
function applyFilterChemBlock() {
    const roundSel = (document.getElementById('filterChemBlockRound') || {}).value || '';
    const blockSel = (document.getElementById('filterChemBlock') || {}).value || '';
    const ingrSel  = (document.getElementById('filterChemBlockIngredient') || {}).value || '';
    document.querySelectorAll('#chemByBlockBody tr').forEach(tr => {
        const roundCell = tr.cells && tr.cells[0] ? tr.cells[0].textContent.trim() : '';
        const blockCell = tr.cells && tr.cells[1] ? tr.cells[1].textContent.trim() : '';
        const ingrCell  = tr.cells && tr.cells[2] ? tr.cells[2].textContent.trim() : '';
        const roundOk = !roundSel || roundCell.includes(roundSel);
        const blockOk = !blockSel || blockCell.includes(blockSel);
        const ingrOk  = !ingrSel  || ingrCell.includes(ingrSel);
        tr.style.display = (roundOk && blockOk && ingrOk) ? '' : 'none';
    });
}
function populateChemFilters() {
    const roundNames = [...new Set(maintClaims.map(c => c.roundName).filter(Boolean))].sort();
    const blockNames = [...new Set(maintClaims.map(c => c.blockName).filter(Boolean))].sort();
    const ingrNames  = [...new Set(chemIngredients.map(i => i.name || i.itemName).filter(Boolean))].sort();

    function repopulateSelect(elId, placeholder, opts) {
        const el = document.getElementById(elId);
        if (!el) return;
        const prev = el.value;
        el.innerHTML = `<option value="">${placeholder}</option>` +
            opts.map(n => `<option value="${n}"${n === prev ? ' selected' : ''}>${n}</option>`).join('');
    }

    repopulateSelect('filterChemRound',          '— All Rounds —',      roundNames);
    repopulateSelect('filterChemIngredient',      '— All Ingredients —', ingrNames);
    repopulateSelect('filterChemBlockRound',      '— All Rounds —',      roundNames);
    repopulateSelect('filterChemBlock',           '— All Blocks —',      blockNames);
    repopulateSelect('filterChemBlockIngredient', '— All Ingredients —', ingrNames);
}
(function(){
    function toggleSidebarCollapse(){
        var layout = document.getElementById('appLayout');
        if(!layout) return;
        layout.classList.toggle('sidebar-collapsed');
        var isCollapsed = layout.classList.contains('sidebar-collapsed');
        var btn1 = document.getElementById('sidebarCollapseBtn');
        if(btn1){
            btn1.innerHTML = isCollapsed ? '&#8250;' : '&#8249;';
            btn1.title = isCollapsed ? 'Expand sidebar' : 'Collapse sidebar';
        }
        try { localStorage.setItem('opp_sidebar_collapsed', isCollapsed ? '1' : '0'); } catch(e){}
    }
    // Restore the user's last collapse preference on page load (desktop only —
    // mobile always uses the slide-out overlay sidebar, never the collapsed rail)
    try {
        if (localStorage.getItem('opp_sidebar_collapsed') === '1') {
            var layoutInit = document.getElementById('appLayout');
            var btnInit = document.getElementById('sidebarCollapseBtn');
            if (layoutInit) layoutInit.classList.add('sidebar-collapsed');
            if (btnInit) { btnInit.innerHTML = '&#8250;'; btnInit.title = 'Expand sidebar'; }
        }
    } catch(e){}
    function updateTopHeaderTitle(target){
        // topHeaderTitle removed; estate label and welcome msg handled by bootApp/onSidebarEstateChange
    }
    function resizeTopEstateSelect(sel) {
        if (!sel || sel.tagName !== 'SELECT') return;
        var opt = sel.options[sel.selectedIndex];
        if (!opt) { sel.style.width = ''; return; }
        var span = document.getElementById('_estateSelectMeasure');
        if (!span) {
            span = document.createElement('span');
            span.id = '_estateSelectMeasure';
            span.style.cssText = 'position:fixed;visibility:hidden;font-size:13px;font-weight:600;font-family:Inter,sans-serif;white-space:nowrap;top:-999px;left:-999px;pointer-events:none;';
            document.body.appendChild(span);
        }
        span.textContent = opt.text;
        // 28px horizontal padding + ~28px for native select arrow indicator
        sel.style.width = Math.min(span.offsetWidth + 56, window.innerWidth - 160) + 'px';
    }
    window.resizeTopEstateSelect = resizeTopEstateSelect;
    function updateTopEstateLabel(estate){
        var el = document.getElementById('topEstateLabel');
        if(el && el.tagName === 'SELECT'){
            el.value = estate || '';
            resizeTopEstateSelect(el);
        }
        // Sync visible portal-style estate button
        var btn = document.getElementById('topEstateBtn');
        if(btn) btn.textContent = estate || '— Location —';
        // Update active state in estate menu
        var menu = document.getElementById('topEstateMenu');
        if(menu) menu.querySelectorAll('button').forEach(function(b){ b.classList.toggle('on', b.dataset.es === estate); });
    }
    function updateTopWelcome(name){
        var el = document.getElementById('topWelcomeMsg');
        if(el) el.textContent = name ? 'Welcome back, ' + name : '';
    }
    // Patch bootApp to update welcome + estate on login
    var _origBootApp = window.bootApp;
    window.bootApp = function(session){
        _origBootApp(session);
        // activeEstate is now auto-selected on login (the user's first
        // permitted estate) rather than always starting blank, so reflect
        // whatever was actually selected instead of forcing it empty.
        var hidSel = document.getElementById('sidebarEstate');
        updateTopEstateLabel(hidSel ? hidSel.value : '');
        updateAvatarFromSession(session);
    };
    // Avatar helpers
    function updateAvatarFromSession(session){
        if(!session) return;
        var name  = session.name  || '';
        var email = session.email || '';
        var role  = session.role  || '';
        var initials = name ? (name.trim().split(' ')[0][0]||'').toUpperCase() : (email[0]||'?').toUpperCase();
        var circle = document.getElementById('avatarCircle');
        var aname  = document.getElementById('avatarName');
        var aemail = document.getElementById('avatarEmail');
        var cleanEmail = email.replace(/@psms\.app$/, '');
        if(circle) circle.textContent = initials;
        if(aname)  aname.textContent  = name || email;
        if(aemail) aemail.textContent = cleanEmail;
    }
    window.toggleAvatarDropdown = function(e){
        e.stopPropagation();
        var dd = document.getElementById('avatarDropdown');
        if(!dd) return;
        dd.style.display = dd.style.display==='none'?'block':'none';
    };
    window.closeAvatarDropdown = function(){
        var dd = document.getElementById('avatarDropdown');
        if(dd) dd.style.display='none';
    };
    document.addEventListener('click', function(e){
        var photoMenu = document.getElementById('txnPhotoMenu');
        var photoBtn  = document.getElementById('txnPhotoMenuBtn');
        if(photoMenu && photoBtn && !photoBtn.contains(e.target) && !photoMenu.contains(e.target)){
            photoMenu.style.display='none';
        }
    });
    window.showUserProfile = function(){
        var session = window.loadSession ? loadSession() : null;
        if(!session) return;
        var name  = session.name  || '';
        var email = session.email || '';
        var role  = session.role  || '';
        var roleLabel = role === 'superadmin' ? 'Super Admin' : (getRoleDef(role).label || role || 'User');
        var initials = name ? name.trim().split(' ').map(function(w){return w[0]||'';}).slice(0,2).join('').toUpperCase() : (email[0]||'?').toUpperCase();
        var el = function(id){return document.getElementById(id);};
        if(el('profileAvatarCircle')) el('profileAvatarCircle').textContent = initials;
        if(el('profileName'))        el('profileName').textContent        = name;
        if(el('profileRole'))        el('profileRole').textContent        = roleLabel;
        if(el('profileEmail'))       el('profileEmail').textContent       = email.replace(/@psms\.app$/, '');
        if(el('profileRoleDetail'))  el('profileRoleDetail').textContent  = roleLabel;
        var m = el('profileModal');
        if(m){ m.style.display='flex'; }
    };
    window.showChangePassword = function(){
        var m = document.getElementById('changePasswordModal');
        if(!m) return;
        ['cpCurrentPw','cpNewPw','cpConfirmPw'].forEach(function(id){
            var f=document.getElementById(id); if(f) f.value='';
        });
        ['cpError','cpSuccess'].forEach(function(id){
            var p=document.getElementById(id); if(p){p.style.display='none';p.textContent='';}
        });
        m.style.display='flex';
    };
    window.closeChangePasswordModal = function(){
        var m = document.getElementById('changePasswordModal');
        if(m) m.style.display='none';
    };
    window.submitChangePassword = async function(){
        var errEl = document.getElementById('cpError');
        var sucEl = document.getElementById('cpSuccess');
        var showErr = function(msg){ if(errEl){errEl.textContent=msg;errEl.style.display='block';} if(sucEl)sucEl.style.display='none'; };
        var cur  = (document.getElementById('cpCurrentPw')  ||{}).value||'';
        var nw   = (document.getElementById('cpNewPw')      ||{}).value||'';
        var conf = (document.getElementById('cpConfirmPw')  ||{}).value||'';
        if(!cur)           return showErr('Please enter your current password.');
        if(nw.length < 6)  return showErr('New password must be at least 6 characters.');
        if(nw !== conf)    return showErr('New passwords do not match.');
        var session = loadSession();
        if(!session)       return showErr('Session expired. Please log in again.');

        var saveBtn = document.getElementById('cpSaveBtn');
        btnLoad(saveBtn, 'Saving…');

        try {
            if (session.role === 'superadmin') {
                // Super Admin uses Supabase Auth
                var verifyRes = await supabaseClient.auth.signInWithPassword({
                    email: session.email, password: cur
                });
                if (verifyRes.error) { btnDone(saveBtn); return showErr('Current password is incorrect.'); }
                var updateRes = await supabaseClient.auth.updateUser({ password: nw });
                if (updateRes.error) throw updateRes.error;
            } else {
                // Regular users: password stored as SHA-256 hash in port_users
                var curHash = await sha256Hex(cur);
                var dbUser  = await fetchUserByEmail(session.email);
                if (!dbUser || dbUser.passwordHash !== curHash) {
                    btnDone(saveBtn);
                    return showErr('Current password is incorrect.');
                }
                var newHash = await sha256Hex(nw);
                await updateUserInSupabase({ ...dbUser, passwordHash: newHash });
            }

            if(errEl) errEl.style.display='none';
            if(sucEl){ sucEl.textContent='Password changed successfully!'; sucEl.style.display='block'; }
            setTimeout(function(){ closeChangePasswordModal(); }, 1500);
        } catch (err) {
            console.error('[Supabase] change password failed', err);
            showErr('Could not change password — please check your connection and try again.');
        } finally {
            btnDone(saveBtn);
        }
    };
    // Populate header from session — avatar synchronously; pickers + language
    // after DOMContentLoaded (belt-and-suspenders in case bootApp didn't run).
    (function(){
        var KEY = 'opp_auth_session';
        function _readSess() {
            try { var s = JSON.parse(localStorage.getItem(KEY) || 'null'); return (s && s.via === 'intranet') ? s : null; } catch(e) { return null; }
        }
        function _initHeader() {
            var s = _readSess(); if (!s) return;
            updateAvatarFromSession(s);
            if (typeof populateTopCompanyPicker === 'function') populateTopCompanyPicker(s);
            if (typeof populateTopEstatePicker === 'function') {
                var cid = s.company_id, ce = s.company_estates;
                var locs = (cid && ce && Array.isArray(ce[cid])) ? ce[cid].filter(Boolean) : (Array.isArray(s.estates) ? s.estates : []);
                var def = s.estate || (locs.length ? locs[0] : '');
                populateTopEstatePicker(locs, def);
            }
            try { if (typeof setLang === 'function') setLang(localStorage.getItem('opp_lang') || 'en'); } catch(e) {}
        }
        var _s0 = _readSess(); if (_s0) updateAvatarFromSession(_s0);
        if (document.readyState === 'loading') {
            document.addEventListener('DOMContentLoaded', function(){ setTimeout(_initHeader, 150); });
        } else {
            setTimeout(_initHeader, 0);
        }
    })();
    // Patch onSidebarEstateChange to update estate label
    var _origOnEstate = window.onSidebarEstateChange;
    window.onSidebarEstateChange = function(){
        // sync the hidden select from the visible one (in case called externally)
        var vis = document.getElementById('sidebarEstateVisible');
        var hid = document.getElementById('sidebarEstate');
        var lbl = document.getElementById('topEstateLabel');
        if(vis && hid && vis.value !== hid.value) hid.value = vis.value;
        _origOnEstate();
        var estate = hid ? hid.value : '';
        updateTopEstateLabel(estate);
        // keep all selects in sync
        if(vis && estate) vis.value = estate;
        if(lbl && lbl.tagName === 'SELECT' && estate) lbl.value = estate;
    };
    var colBtn = document.getElementById('sidebarCollapseBtn');
    if(colBtn) colBtn.onclick = toggleSidebarCollapse;
    var topBtn = document.getElementById('topCollapseBtn');
    if(topBtn) topBtn.onclick = function(){
        // Below the desktop breakpoint, this button acts as the mobile
        // hamburger menu (slide-out sidebar) instead of the icon-rail
        // collapse toggle, since mobile has no separate top bar anymore.
        if (window.innerWidth < 768) { toggleSidebar(); }
        else { toggleSidebarCollapse(); }
    };
    document.querySelectorAll('[data-target]').forEach(function(btn){
        btn.addEventListener('click',function(){
            updateTopHeaderTitle(btn.getAttribute('data-target'));
        });
    });
    var active = document.querySelector('[data-target].active');
    if(active) updateTopHeaderTitle(active.getAttribute('data-target'));
    // Patch showSyncError to use new toast style
    window.showSyncError = function(msg){
        var t = document.createElement('div');
        t.className = 'sync-toast';
        t.innerHTML = '<span style="color:#F87171;font-size:15px;">&#9888;</span>' + msg;
        t.onclick = function(){ t.remove(); };
        document.body.appendChild(t);
        setTimeout(function(){ t.remove(); }, 8000);
    };
})();

// ══════════════════════════════════════════════════════════════════════
// RAINFALL MODULE
// ══════════════════════════════════════════════════════════════════════













function _setTxnDateToday() {
    var el = document.getElementById('txnDate'); if (el) el.valueAsDate = new Date();
}










// ══════════════════════════════════════════════════════════════════════
// TOOLS / PERALATAN MODULE
// ══════════════════════════════════════════════════════════════════════

function renderToolsPage() {
    rebuildToolsItemDropdown();
    renderToolsTxns();
    renderToolsStockSummary();
}

function renderToolsStockSummary() {
    var el = document.getElementById('toolsStockSummary');
    if (!el) return;
    var _items = (typeof items !== 'undefined' ? items : (window.items || []));
    if (!Array.isArray(_items)) _items = [];
    var toolItems = _items.filter(function(i) { return i.category === 'Tools'; });
    if (!toolItems.length) { el.innerHTML = ''; return; }
    var d = (window.I18N && window.I18N[localStorage.getItem('opp_lang') || 'en']) || {};
    var cards = toolItems.map(function(item) {
        var bal = calcToolsBalance(item.name);
        var isLow = bal <= 0;
        var cardBg    = isLow ? '#FEF2F2' : '#F0FDF4';
        var borderCol = isLow ? '#FCA5A5' : '#86EFAC';
        var numCol    = isLow ? '#DC2626'  : '#15803D';
        return '<div style="background:' + cardBg + ';border:1px solid ' + borderCol + ';border-radius:10px;padding:10px 14px;text-align:center;min-width:0;display:flex;flex-direction:column;align-items:center;">' +
            '<div style="font-size:11px;color:#6B7280;font-weight:600;word-break:break-word;line-height:1.4;">' + item.name + '</div>' +
            '<div style="flex:1;min-height:6px;"></div>' +
            '<div style="font-size:20px;font-weight:800;color:' + numCol + ';line-height:1.2;">' + bal + '</div>' +
            '<div style="font-size:11px;color:#9CA3AF;margin-top:2px;">' + (item.unit || '') + '</div>' +
            '</div>';
    }).join('');
    el.innerHTML =
        '<p style="font-size:12px;font-weight:700;color:#374151;margin-bottom:8px;">' + (d.tools_stock_balance || 'Current Stock Balance') + '</p>' +
        '<div style="display:grid;grid-template-columns:repeat(auto-fill,minmax(130px,1fr));gap:8px;">' + cards + '</div>';
}

function selectToolsTxnType(type) {
    var hidden = document.getElementById('toolsTxnType');
    if (hidden) hidden.value = type;
    var btnIn  = document.getElementById('toolsTypeBtnIn');
    var btnOut = document.getElementById('toolsTypeBtnOut');
    var activeStyle  = 'flex:1;padding:12px 8px;border-radius:10px;border:2px solid #16A34A;background:#F0FDF4;color:#166534;font-size:14px;font-weight:700;cursor:pointer;font-family:Inter,sans-serif;display:flex;align-items:center;justify-content:center;gap:7px;transition:all .15s;';
    var inactiveStyle = 'flex:1;padding:12px 8px;border-radius:10px;border:2px solid #E2E8F0;background:#F8FAFC;color:#374151;font-size:14px;font-weight:700;cursor:pointer;font-family:Inter,sans-serif;display:flex;align-items:center;justify-content:center;gap:7px;transition:all .15s;';
    if (btnIn)  btnIn.style.cssText  = type === 'In Store'  ? activeStyle : inactiveStyle;
    if (btnOut) btnOut.style.cssText = type === 'Out Store' ? activeStyle : inactiveStyle;
    var outPanel    = document.getElementById('toolsOutStorePanel');
    var inPanel     = document.getElementById('toolsInStorePanel');
    var workerField = document.getElementById('toolsWorkerField');
    if (outPanel)    outPanel.style.display    = type === 'Out Store' ? '' : 'none';
    if (inPanel)     inPanel.style.display     = type === 'In Store'  ? '' : 'none';
    if (workerField) workerField.style.display = type === 'Out Store' ? '' : 'none';
    var issueField = document.getElementById('toolsIssueField');
    if (issueField)  issueField.style.display  = type === 'Out Store' ? '' : 'none';
}

function rebuildToolsItemDropdown() {
    var _items = (typeof items !== 'undefined' ? items : (window.items || []));
    if (!Array.isArray(_items)) _items = [];
    var toolItems = _items.filter(function(i) { return i.category === 'Tools'; });
    // Rebuild filter select for transactions list
    var filterSel = document.getElementById('toolsFilterItem');
    if (filterSel) {
        var cur = filterSel.value;
        filterSel.innerHTML = '<option value="">All Items</option>' + toolItems.map(function(i) {
            return '<option value="' + i.name + '">' + i.name + '</option>';
        }).join('');
        if (cur) filterSel.value = cur;
    }
    // Rebuild In Store item select
    var inStoreSel = document.getElementById('toolsInStoreItem');
    if (inStoreSel) {
        var curIn = inStoreSel.value;
        inStoreSel.innerHTML = '<option value="">-- Select Item --</option>' + toolItems.map(function(i) {
            return '<option value="' + i.name + '">' + i.name + '</option>';
        }).join('');
        if (curIn) inStoreSel.value = curIn;
    }
    // Out Store rows: refresh the dropdowns and balances (rows already filled in are kept)
    _toolsRefreshOutRows();
}

// ── Tools Out Store: one row per tool (item dropdown + quantity + unit) ─────
var _toolsEditOrig = null; // the Keluar Stor record being edited: {itemName, qty} (its own quantity counts back in the balance)
function _toolsDict() { return (typeof I18N !== 'undefined' && (I18N[currentLang] || I18N['en'])) || {}; }
function _toolsItemList() {
    var _items = (typeof items !== 'undefined' ? items : (window.items || []));
    return (Array.isArray(_items) ? _items : []).filter(function(i) { return i.category === 'Tools'; });
}
function _toolsAvailable(name) {
    var bal = calcToolsBalance(name);
    if (_toolsEditOrig && _toolsEditOrig.itemName === name) bal += parseFloat(_toolsEditOrig.qty) || 0;
    return bal;
}
function _toolsAddOutRow(name, qty) {
    var box = document.getElementById('toolsOutRows');
    if (!box) return;
    var fs = 'border:1.5px solid #86EFAC;border-radius:9px;padding:10px 12px;font-size:15px;font-family:Inter,sans-serif;color:#0F172A;background:#fff;outline:none;box-sizing:border-box;';
    var row = document.createElement('div');
    row.className = 'tools-out-row';
    row.style.cssText = 'margin-bottom:10px;';
    row.innerHTML =
        '<div style="display:flex;gap:8px;align-items:center;">' +
            '<select class="tools-out-item" style="flex:1;min-width:0;' + fs + '"></select>' +
            '<input type="number" class="tools-out-qty" min="1" step="1" inputmode="numeric" placeholder="0" style="width:60px;flex-shrink:0;text-align:center;' + fs + 'padding:10px 4px;" />' +
            '<span class="tools-out-unit" style="width:40px;flex-shrink:0;font-size:12px;color:#64748B;font-family:Inter,sans-serif;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;"></span>' +
            '<button type="button" class="tools-out-del" style="width:38px;height:42px;flex-shrink:0;border-radius:9px;border:1px solid #FECACA;background:#FEF2F2;color:#DC2626;font-size:16px;font-weight:700;cursor:pointer;-webkit-tap-highlight-color:transparent;">&#10005;</button>' +
        '</div>' +
        '<div class="tools-out-bal" style="font-size:12px;font-weight:600;margin:5px 0 0 2px;min-height:16px;font-family:Inter,sans-serif;"></div>';
    var sel = row.querySelector('.tools-out-item'), q = row.querySelector('.tools-out-qty');
    if (name) sel.dataset.name = name;
    q.value = qty || 1; // a new row starts at 1; the user changes it if needed
    sel.onchange = function() {
        sel.dataset.name = sel.value;
        if (sel.value && !(parseFloat(q.value) > 0)) q.value = 1;
        _toolsRefreshOutRows();
    };
    q.oninput = function() { _toolsRefreshOutRows(); };
    row.querySelector('.tools-out-del').onclick = function() {
        row.remove();
        if (!box.querySelector('.tools-out-row')) _toolsAddOutRow();
        _toolsRefreshOutRows();
    };
    box.appendChild(row);
    _toolsRefreshOutRows();
}
function _toolsResetOutRows(rows) {
    var box = document.getElementById('toolsOutRows');
    if (!box) return;
    box.innerHTML = '';
    (rows && rows.length ? rows : [{}]).forEach(function(r) { _toolsAddOutRow(r.name, r.qty); });
}
function _toolsRefreshOutRows() {
    var box = document.getElementById('toolsOutRows');
    if (!box) return;
    var d = _toolsDict(), list = _toolsItemList();
    var rows = Array.prototype.slice.call(box.querySelectorAll('.tools-out-row'));
    var chosen = rows.map(function(r) { return r.querySelector('.tools-out-item').dataset.name || ''; });
    rows.forEach(function(r, i) {
        var sel = r.querySelector('.tools-out-item'), q = r.querySelector('.tools-out-qty'), balEl = r.querySelector('.tools-out-bal'), unitEl = r.querySelector('.tools-out-unit');
        var mine = chosen[i];
        // A tool already chosen in another row is not offered again
        var names = list.map(function(it) { return it.name; }).filter(function(n) { return n === mine || chosen.indexOf(n) === -1; });
        if (mine && names.indexOf(mine) === -1) names.unshift(mine); // an old record's tool no longer in Item Files
        sel.innerHTML = '';
        var ph = document.createElement('option'); ph.value = ''; ph.textContent = d.select_item || '-- Pilih Barang --'; sel.appendChild(ph);
        names.forEach(function(n) { var o = document.createElement('option'); o.value = n; o.textContent = n; sel.appendChild(o); });
        sel.value = mine;
        sel.style.color = mine ? '#0F172A' : '#9CA3AF';
        var it0 = mine ? (list.find(function(x) { return x.name === mine; }) || {}) : {};
        if (unitEl) { unitEl.textContent = it0.unit || ''; unitEl.title = it0.unit || ''; } // the tool's unit beside Kuantiti
        if (!mine) { balEl.textContent = ''; q.style.borderColor = '#86EFAC'; q.style.background = '#fff'; return; }
        var it = list.find(function(x) { return x.name === mine; }) || {};
        var bal = _toolsAvailable(mine), over = (parseFloat(q.value) || 0) > bal;
        balEl.textContent = (d.tools_baki || 'Baki') + ': ' + bal + (it.unit ? ' ' + it.unit : '') + (over ? ' \u2014 ' + (d.tools_over_baki || 'kuantiti melebihi baki') : '');
        balEl.style.color = over || bal < 0 ? '#DC2626' : '#16a34a';
        q.style.borderColor = over ? '#FCA5A5' : '#86EFAC';
        q.style.background  = over ? '#FEF2F2' : '#fff';
    });
    var editing = !!(document.getElementById('toolsTxnEditId') || {}).value;
    var noItems = document.getElementById('toolsNoItems'), addBtn = document.getElementById('toolsAddRowBtn');
    if (noItems) noItems.style.display = list.length ? 'none' : '';
    box.style.display = list.length || chosen.some(Boolean) ? '' : 'none';
    // Editing changes that one record: no extra rows. Otherwise + Tambah Barang until every tool has a row
    if (addBtn) addBtn.style.display = !editing && list.length && rows.length < list.length ? '' : 'none';
    box.querySelectorAll('.tools-out-del').forEach(function(x) { x.style.visibility = editing ? 'hidden' : ''; });
    if (typeof _updateToolsTxnTotal === 'function') _updateToolsTxnTotal();
}
function _toolsReadOutRows() {
    return Array.prototype.slice.call(document.querySelectorAll('#toolsOutRows .tools-out-row')).map(function(r) {
        return { name: r.querySelector('.tools-out-item').value, qty: parseFloat(r.querySelector('.tools-out-qty').value) || 0 };
    }).filter(function(r) { return r.name; });
}

function renderToolsTxns() {
    rebuildToolsItemDropdown();
    var body = document.getElementById('toolsTxnTableBody');
    if (!body) return;
    var d = (window.I18N && window.I18N[localStorage.getItem('opp_lang') || 'en']) || {};
    var typeFilter   = (document.getElementById('toolsFilterType')   || {}).value || '';
    var itemFilter   = (document.getElementById('toolsFilterItem')   || {}).value || '';
    var workerFilter = (document.getElementById('toolsFilterWorker') || {}).value || '';

    var _txns = (typeof transactions !== 'undefined' ? transactions : (window.transactions || []));
    if (!Array.isArray(_txns)) _txns = [];
    var toolsTxns = _txns.filter(function(t) {
        return t.category === 'Tools';
    });

    // Rebuild worker filter
    var workerSel = document.getElementById('toolsFilterWorker');
    if (workerSel) {
        var workers = [...new Set([].concat.apply([], toolsTxns.map(function(t) { return _toolsSplitWorkers(t.remarks); })))].sort();
        var curWorker = workerSel.value;
        workerSel.innerHTML = '<option value="">' + (d.opt_all_workers || 'All Workers') + '</option>' +
            workers.map(function(w) { return '<option value="' + _toolsEsc(w) + '">' + _toolsEsc(w) + '</option>'; }).join('');
        if (curWorker) workerSel.value = curWorker;
    }

    var filtered = toolsTxns.filter(function(t) {
        if (typeFilter   && t.type    !== typeFilter)   return false;
        if (itemFilter   && t.itemName !== itemFilter)  return false;
        if (workerFilter && _toolsSplitWorkers(t.remarks).indexOf(workerFilter) < 0) return false;
        return true;
    });

    filtered.sort(function(a, b) {
        var d = (b.date || '').localeCompare(a.date || '');
        if (d !== 0) return d;
        return Number(b.id) - Number(a.id); // same date → newer transaction first
    });

    if (!filtered.length) {
        body.innerHTML = '<tr><td colspan="8" class="text-center text-gray-400 py-8">' + (d.tools_no_txn || 'No tools transactions yet.') + '</td></tr>';
        return;
    }
    body.innerHTML = filtered.map(function(t) {
        var typeBadge = t.type === 'In Store'
            ? '<span style="background:#D1FAE5;color:#065F46;padding:2px 8px;border-radius:12px;font-size:11px;font-weight:600;">In Store</span>'
            : '<span style="background:#FEF3C7;color:#92400E;padding:2px 8px;border-radius:12px;font-size:11px;font-weight:600;">Out Store</span>';
        var photoCell = t.picture
            ? '<button onclick="viewToolsTxnPicture(\'' + t.id + '\')" style="background:#F0FDF4;color:#166534;border:1px solid #BBF7D0;cursor:pointer;padding:3px 8px;border-radius:6px;font-size:12px;font-weight:600;">📷 View' + (_photoRecordPhotos(t).length > 1 ? ' (' + _photoRecordPhotos(t).length + ')' : '') + '</button>'
            : '<span style="color:#9CA3AF;font-size:12px;">—</span>';
        var bal = calcToolsBalanceUpTo(t.itemName, t);
        var balColor = bal < 0 ? '#DC2626' : '#166534';
        var balCell = '<span style="font-weight:600;color:' + balColor + ';">' + bal + ' ' + (t.unit || '') + '</span>';
        return '<tr class="hover:bg-gray-50">' +
            '<td class="px-3 py-2 border border-gray-100">' + fmtDate(t.date) + '</td>' +
            '<td class="px-3 py-2 border border-gray-100">' + typeBadge + '</td>' +
            '<td class="px-3 py-2 border border-gray-100">' + (t.itemName || '') + '</td>' +
            '<td class="px-3 py-2 border border-gray-100">' + (t.qty || '') + ' ' + (t.unit || '') + '</td>' +
            '<td class="px-3 py-2 border border-gray-100">' + (t.remarks ? _toolsEsc(t.remarks) : '-') + (t.type === 'Out Store' && (t.issueType || t.issueRemark || _toolsSplitWorkers(t.remarks).length > 1) ? '<div style="margin-top:4px;">' + _toolsIssueHtml(t) + '</div>' : '') + '</td>' +
            '<td class="px-3 py-2 border border-gray-100 text-right">' + balCell + '</td>' +
            '<td class="px-3 py-2 border border-gray-100 text-center">' + photoCell + '</td>' +
            '<td class="px-3 py-2 border border-gray-100" style="white-space:nowrap;">' +
                '<button onclick="editToolsTxn(\'' + t.id + '\')" style="background:#EFF6FF;color:#1d4ed8;border:none;cursor:pointer;padding:4px 10px;border-radius:6px;font-size:12px;font-weight:600;margin-right:4px;">Edit</button>' +
                '<button onclick="deleteToolsTxn(\'' + t.id + '\')" style="background:#FEF2F2;color:#dc2626;border:none;cursor:pointer;padding:4px 10px;border-radius:6px;font-size:12px;font-weight:600;">Delete</button>' +
            '</td></tr>';
    }).join('');
}

function showToolsTxnForm(editId) {
    document.getElementById('toolsTxnListPanel').classList.add('hidden');
    var panel = document.getElementById('toolsTxnFormPanel');
    panel.classList.remove('hidden');
    var formHeader  = document.getElementById('toolsFormHeader');
    var typeSection = document.getElementById('toolsTxnTypeSection');
    var tabBar      = document.getElementById('toolsTabBar');
    var secTitle    = document.getElementById('toolsSectionTitle');
    var secSub      = document.getElementById('toolsSectionSubtitle');
    if (formHeader)  formHeader.style.display  = '';
    if (typeSection) typeSection.style.display = '';
    if (tabBar)      tabBar.style.display      = '';
    if (secTitle)    secTitle.style.display    = '';
    if (secSub)      secSub.style.display      = '';
    var cancelBtn = document.getElementById('toolsTxnCancelBtn');
    var totalWrap = document.getElementById('toolsTxnTotal');
    var saveBtn   = document.getElementById('toolsTxnSaveBtn');
    if (cancelBtn) cancelBtn.style.display = '';
    if (totalWrap) totalWrap.style.display = 'none';
    if (saveBtn)   { var _d2 = (window.I18N && window.I18N[localStorage.getItem('opp_lang') || 'en']) || {}; saveBtn.textContent = _d2.btn_save || 'Save'; }
    var d = (window.I18N && window.I18N[localStorage.getItem('opp_lang') || 'en']) || {};
    rebuildToolsItemDropdown();
    if (editId) {
        document.getElementById('toolsTxnFormTitle').textContent = d.tools_form_edit_title || 'Edit Tools Transaction';
        document.getElementById('toolsTxnEditId').value = editId;
        var txn = transactions.find(function(t) { return String(t.id) === String(editId); });
        _toolsEditOrig = null;
        _toolsResetOutRows();
        if (txn) {
            document.getElementById('toolsTxnDate').value   = txn.date   || '';
            _toolsSetWorkers(txn.remarks || '');
            _toolsSetIssue(txn.issueType || '', txn.repayPeriod || '', txn.issueRemark || '');
            selectToolsTxnType(txn.type || 'Out Store');
            if (txn.type === 'In Store') {
                var inSel = document.getElementById('toolsInStoreItem');
                if (inSel) inSel.value = txn.itemName || '';
                var inQtyEl = document.getElementById('toolsInStoreQty');
                if (inQtyEl) inQtyEl.value = txn.qty || 1;
                updateToolsInStoreBalance(); // balance + unit for the record's tool
            } else {
                // The record's tool and quantity in one row (its own quantity counts back in the balance)
                _toolsEditOrig = { itemName: txn.itemName || '', qty: txn.qty || 0 };
                _toolsResetOutRows([{ name: txn.itemName || '', qty: txn.qty || 1 }]);
            }
            // Pre-populate photos (up to 5)
            _photoSetPhotos('toolsTxnPic', _photoRecordPhotos(txn));
        }
    } else {
        document.getElementById('toolsTxnFormTitle').textContent = d.tools_form_add_title || 'Add Tools Transaction';
        document.getElementById('toolsTxnEditId').value = '';
        var dateEl = document.getElementById('toolsTxnDate');
        if (!dateEl.value) dateEl.valueAsDate = new Date();
        _toolsSetWorkers('');
        _toolsSetIssue('', '', '');
        selectToolsTxnType('Out Store');
        _toolsEditOrig = null;
        _toolsResetOutRows();
        var inSelNew = document.getElementById('toolsInStoreItem');
        if (inSelNew) inSelNew.value = '';
        var inQtyNew = document.getElementById('toolsInStoreQty');
        if (inQtyNew) inQtyNew.value = 1;
        updateToolsInStoreBalance(); // clears the balance + unit
        clearToolsTxnPicture();
    }
}

// ── Tools Out Store: workers (one box each) and Jenis Pengeluaran ─────
function _toolsSplitWorkers(v) { return String(v || '').split(',').map(function(x) { return x.trim(); }).filter(Boolean); }
function _toolsEsc(v) { return String(v == null ? '' : v).replace(/[&<>"']/g, function(c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
function _toolsAddWorkerRow(name, focus) {
    var box = document.getElementById('toolsWorkerRows');
    if (!box) return;
    var row = document.createElement('div');
    row.className = 'tools-worker-row';
    row.style.cssText = 'display:flex;gap:8px;align-items:center;margin-bottom:8px;';
    row.innerHTML = '<input type="text" class="tools-worker-name" maxlength="80" style="flex:1;min-width:0;border:1.5px solid #86EFAC;border-radius:9px;padding:10px 12px;font-size:15px;font-family:Inter,sans-serif;color:#0F172A;background:#fff;outline:none;box-sizing:border-box;" />' +
        '<button type="button" class="tools-worker-del" style="width:38px;height:42px;flex-shrink:0;border-radius:9px;border:1px solid #FECACA;background:#FEF2F2;color:#DC2626;font-size:16px;font-weight:700;cursor:pointer;-webkit-tap-highlight-color:transparent;">&#10005;</button>';
    var inp = row.querySelector('input');
    inp.value = name || '';
    inp.placeholder = _toolsDict().tools_worker_ph || 'Nama pekerja';
    inp.oninput = _toolsWorkersSync;
    row.querySelector('button').onclick = function() {
        row.remove();
        if (!box.querySelector('.tools-worker-row')) _toolsAddWorkerRow('');
        _toolsWorkersSync();
    };
    box.appendChild(row);
    _toolsWorkersSync();
    if (focus) inp.focus();
}
function _toolsSetWorkers(v) {
    var box = document.getElementById('toolsWorkerRows');
    if (!box) return;
    box.innerHTML = '';
    var names = _toolsSplitWorkers(v);
    (names.length ? names : ['']).forEach(function(n) { _toolsAddWorkerRow(n); });
}
function _toolsGetWorkers() {
    return Array.prototype.slice.call(document.querySelectorAll('#toolsWorkerRows .tools-worker-name'))
        .map(function(i) { return i.value.replace(/,/g, ' ').replace(/\s+/g, ' ').trim(); }).filter(Boolean);
}
function _toolsWorkersSync() {
    var hid = document.getElementById('toolsTxnWorker');
    if (hid) hid.value = _toolsGetWorkers().join(', ');
    var rows = document.querySelectorAll('#toolsWorkerRows .tools-worker-row');
    rows.forEach(function(r) { r.querySelector('.tools-worker-del').style.visibility = rows.length > 1 ? '' : 'hidden'; });
    _toolsIssueSync();
}
function _toolsPickPeriod(p) {
    var hid = document.getElementById('toolsRepayPeriod');
    if (hid) hid.value = p;
    _toolsIssueSync();
}
function _toolsSetIssue(type, period, remark) {
    document.querySelectorAll('input[name="toolsIssueType"]').forEach(function(r) { r.checked = r.value === type; });
    var hid = document.getElementById('toolsRepayPeriod'); if (hid) hid.value = period || '';
    var ta = document.getElementById('toolsIssueRemark'); if (ta) ta.value = remark || '';
    _toolsIssueSync();
}
function _toolsGetIssue() {
    var r = document.querySelector('input[name="toolsIssueType"]:checked');
    var type = r ? r.value : '';
    return {
        type: type,
        period: type === 'salary' ? ((document.getElementById('toolsRepayPeriod') || {}).value || '') : '',
        remark: ((document.getElementById('toolsIssueRemark') || {}).value || '').trim()
    };
}
function _toolsIssueSync() {
    var d = _toolsDict(), is = _toolsGetIssue();
    document.querySelectorAll('.tools-issue-opt').forEach(function(o) { o.classList.toggle('on', o.dataset.issue === is.type); });
    var wrap = document.getElementById('toolsRepayWrap');
    if (wrap) wrap.style.display = is.type === 'salary' ? '' : 'none';
    var pv = (document.getElementById('toolsRepayPeriod') || {}).value || '';
    document.querySelectorAll('.tools-repay-chip').forEach(function(c) { c.classList.toggle('on', c.dataset.period === pv); });
    var n = _toolsGetWorkers().length, note = document.getElementById('toolsSharedNote');
    if (note) {
        note.style.display = is.type === 'salary' && n > 1 ? '' : 'none';
        note.textContent = '\uD83D\uDC65 ' + (d.tools_shared || 'Dikongsi oleh {n} pekerja — potongan dibahagi sama rata').replace('{n}', n);
    }
    var need = is.type === 'salary' && pv === 'other';
    var req = document.getElementById('toolsIssueRemarkReq'), opt = document.getElementById('toolsIssueRemarkOpt'), hint = document.getElementById('toolsIssueRemarkHint');
    if (req)  req.style.display  = need ? '' : 'none';
    if (opt)  opt.style.display  = need ? 'none' : '';
    if (hint) hint.style.display = need ? '' : 'none';
}
/** The tags on a Tools stock-out card: issue type (+ period), how many workers, and the remark. */
function _toolsIssueHtml(t) {
    if (t.type !== 'Out Store') return '';
    var d = _toolsDict(), tags = [];
    var pl = { '1': d.tools_month_1 || '1 bulan', '2': d.tools_month_2 || '2 bulan', '3': d.tools_month_3 || '3 bulan', other: d.tools_other || 'Lain-lain' };
    var tg = 'display:inline-block;font-size:11px;font-weight:700;padding:3px 9px;border-radius:10px;margin:0 6px 4px 0;font-family:Inter,sans-serif;';
    if (t.issueType === 'salary') tags.push('<span style="' + tg + 'background:#FEF3C7;color:#92400E;">' + _toolsEsc((d.tools_tag_salary || 'Potongan Gaji') + (pl[t.repayPeriod] ? ' \u00B7 ' + pl[t.repayPeriod] : '')) + '</span>');
    if (t.issueType === 'free_new') tags.push('<span style="' + tg + 'background:#DBEAFE;color:#1E40AF;">' + _toolsEsc(d.tools_tag_free || 'Pekerja Baru \u00B7 Percuma') + '</span>');
    var n = _toolsSplitWorkers(t.remarks).length;
    if (n > 1) tags.push('<span style="' + tg + 'background:#EFF6FF;color:#1E40AF;">\uD83D\uDC65 ' + _toolsEsc((d.tools_n_workers || '{n} pekerja').replace('{n}', n)) + '</span>');
    var out = tags.length ? '<div style="margin-bottom:4px;">' + tags.join('') + '</div>' : '';
    if (t.issueRemark) out += '<div style="font-size:12px;color:#475569;margin-bottom:8px;font-family:Inter,sans-serif;white-space:pre-wrap;">' + _toolsEsc(t.issueRemark) + '</div>';
    return out;
}

function cancelToolsTxnForm() {
    document.getElementById('toolsTxnFormPanel').classList.add('hidden');
    document.getElementById('toolsTxnListPanel').classList.remove('hidden');
    clearToolsTxnPicture();
}

function saveToolsTransaction() {
    var btn    = document.getElementById('toolsTxnSaveBtn');
    var date   = (document.getElementById('toolsTxnDate')   || {}).value || '';
    var type   = (document.getElementById('toolsTxnType')   || {}).value || 'Out Store';
    var worker = type === 'In Store' ? ((document.getElementById('toolsTxnWorker') || {}).value || '').trim() : _toolsGetWorkers().join(', ');
    var issue  = _toolsGetIssue();
    var editId = (document.getElementById('toolsTxnEditId') || {}).value || '';

    // Out Store: the rows with a tool chosen (empty rows are left out)
    var outRows = type === 'In Store' ? [] : _toolsReadOutRows();

    if (!date) { alert('Please select a date.'); return; }
    if (type !== 'In Store' && !outRows.length) { alert('Please select at least one item.'); return; }
    if (outRows.some(function(r) { return !(r.qty > 0); })) { alert(_toolsDict().tools_alert_qty || 'Please fill in the quantity for each tool.'); return; }
    if (type !== 'In Store') {
        var _dI = _toolsDict();
        // An older record (saved before Jenis Pengeluaran) can still be edited without choosing one
        var _old = editId ? transactions.find(function(t) { return String(t.id) === String(editId); }) : null;
        var _needIssue = !_old || !!_old.issueType;
        if (!worker) { alert(_dI.tools_alert_worker || 'Sila isi nama pekerja.'); return; }
        if (!issue.type && _needIssue) { alert(_dI.tools_alert_issue || 'Sila pilih Jenis Pengeluaran.'); return; }
        if (issue.type === 'salary' && !issue.period) { alert(_dI.tools_alert_period || 'Sila pilih Tempoh Bayaran Balik.'); return; }
        if (issue.type === 'salary' && issue.period === 'other' && !issue.remark) { alert(_dI.tools_alert_remark || 'Sila isi Catatan untuk Lain-lain.'); return; }
    }
    var issueFields = { issueType: issue.type || null, repayPeriod: issue.type === 'salary' ? (issue.period || null) : null, issueRemark: issue.remark ? issue.remark.slice(0, 500) : null };

    var session = (typeof loadSession === 'function') ? loadSession() : null;
    var username = session ? (session.username || '') : '';

    btnLoad(btn);
    setTimeout(function() {
        try {
            var toolsPhotos = _photoGetPhotos('toolsTxnPic'); // up to 5 photos
            var pictureData = toolsPhotos[0] || null;
            var photoFields = { picture: pictureData, pictures: toolsPhotos.length ? toolsPhotos : null, _photoSync: true };
            var photoFieldsFor = function(old) { // edit: mark for sending only when the photos changed
                var same = JSON.stringify(toolsPhotos) === JSON.stringify(_photoRecordPhotos(old));
                return Object.assign({}, photoFields, { _photoSync: !same || !!old._photoSync });
            };
            if (type === 'In Store') {
                // In Store: single item + quantity
                var inItemName = ((document.getElementById('toolsInStoreItem') || {}).value || '').trim();
                var inQty = parseFloat((document.getElementById('toolsInStoreQty') || {}).value) || 1;
                if (!inItemName) { btnDone(btn); alert('Please select an item.'); return; }
                var inItem = items.find(function(i) { return i.name === inItemName; });
                if (editId) {
                    var idx = transactions.findIndex(function(t) { return String(t.id) === String(editId); });
                    if (idx !== -1) {
                        transactions[idx] = Object.assign({}, transactions[idx], {
                            date: date, type: type, itemName: inItemName,
                            itemId: inItem ? inItem.id : transactions[idx].itemId,
                            qty: inQty, unit: inItem ? (inItem.unit || '') : '',
                            category: 'Tools', remarks: worker
                        }, photoFieldsFor(transactions[idx]));
                    }
                } else {
                    transactions.push({
                        id: Date.now(), date: date, type: type,
                        itemId: inItem ? inItem.id : '', itemName: inItemName,
                        category: 'Tools', qty: inQty,
                        unit: inItem ? (inItem.unit || '') : '',
                        location: activeEstate || '', remarks: worker,
                        picture: pictureData, user: username,
                        pictures: photoFields.pictures, _photoSync: toolsPhotos.length > 0
                    });
                }
            } else {
                // Out Store: one transaction per row, with its quantity
                if (editId) {
                    var itemName = outRows[0].name;
                    var item = items.find(function(i) { return i.name === itemName; });
                    var unit = item ? (item.unit || '') : '';
                    var idx = transactions.findIndex(function(t) { return String(t.id) === String(editId); });
                    if (idx !== -1) {
                        transactions[idx] = Object.assign({}, transactions[idx], {
                            date: date, type: type, itemName: itemName, unit: unit,
                            itemId: item ? item.id : transactions[idx].itemId,
                            qty: outRows[0].qty,
                            category: 'Tools', remarks: worker
                        }, issueFields, photoFieldsFor(transactions[idx]));
                    }
                } else {
                    var baseId = Date.now();
                    outRows.forEach(function(r, idx) {
                        var itemName = r.name;
                        var item = items.find(function(i) { return i.name === itemName; });
                        transactions.push({
                            id:       baseId + idx,
                            date:     date,
                            type:     type,
                            itemId:   item ? item.id : '',
                            itemName: itemName,
                            category: 'Tools',
                            qty:      r.qty,
                            unit:     item ? (item.unit || '') : '',
                            location: activeEstate || '',
                            remarks:  worker,
                            issueType:   issueFields.issueType,
                            repayPeriod: issueFields.repayPeriod,
                            issueRemark: issueFields.issueRemark,
                            picture:  pictureData,
                            pictures: photoFields.pictures,
                            _photoSync: toolsPhotos.length > 0,
                            user:     username
                        });
                    });
                }
            }
            save(STORAGE_KEYS.transactions, transactions);
            refreshAll();
            btnSuccess(btn, function() { cancelToolsTxnForm(); });
        } catch(e) {
            btnDone(btn);
            alert('Error saving transaction: ' + e.message);
        }
    }, 300);
}

function editToolsTxn(id) {
    showToolsTxnForm(id);
}

function deleteToolsTxn(id) {
    if (!confirm('Delete this tools transaction?')) return;
    var tombKey = 'opp_deleted_txn_ids::' + (activeEstate || '');
    try {
        var tombSet = new Set(JSON.parse(localStorage.getItem(tombKey) || '[]'));
        tombSet.add(String(id));
        localStorage.setItem(tombKey, JSON.stringify([...tombSet]));
    } catch(e) {}
    transactions = transactions.filter(function(t) { return String(t.id) !== String(id); });
    save(STORAGE_KEYS.transactions, transactions);
    refreshAll();
    if (typeof supabaseClient !== 'undefined') {
        supabaseClient.from('port_transactions').delete().eq('id', id).then(function(res) {
            if (res.error) console.error('[Delete tools txn]', res.error);
        });
    }
}

/* ── Tools Record: the tools issued out (Out Store) in one month ──
   Date, item, quantity, worker(s), type of issuance and remark, with a summary. */
var _toolsRecMonth = null;   // 'YYYY-MM'
function toolsRecShiftMonth(n) {
    var p = (_toolsRecMonth || new Date().toISOString().slice(0, 7)).split('-').map(Number);
    var d = new Date(p[0], p[1] - 1 + n, 1);
    _toolsRecMonth = d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0');
    renderToolsRecord();
}
function _toolsRecLabels() {
    var bm = currentLang === 'ms', d = _toolsDict();
    return {
        bm: bm, d: d,
        months: bm ? ['Januari','Februari','Mac','April','Mei','Jun','Julai','Ogos','September','Oktober','November','Disember']
                   : ['January','February','March','April','May','June','July','August','September','October','November','December'],
        title: bm ? 'LAPORAN PENGELUARAN PERALATAN' : 'TOOLS ISSUANCE REPORT',
        estate: bm ? 'Ladang' : 'Estate',
        no: 'No.', date: bm ? 'Tarikh' : 'Date', item: bm ? 'Peralatan Dikeluarkan' : 'Item Issued', qty: bm ? 'Kuantiti' : 'Qty',
        worker: bm ? 'Pekerja' : 'Worker', type: bm ? 'Jenis Pengeluaran' : 'Type of Issuance', remark: bm ? 'Catatan' : 'Remark',
        allWorkers: d.opt_all_workers || (bm ? 'Semua Pekerja' : 'All Workers'), allTypes: bm ? 'Semua Jenis' : 'All issue types',
        free: d.tools_issue_free || (bm ? 'Pekerja Baru — Percuma' : 'New Worker — Free'),
        salary: d.tools_issue_salary || (bm ? 'Potongan Gaji' : 'Salary Deduction'),
        noType: bm ? 'Tiada jenis' : 'No type given',
        issuances: bm ? 'pengeluaran' : 'issuances', workers: bm ? 'pekerja' : 'workers', itemsIssued: bm ? 'Peralatan dikeluarkan' : 'Items issued',
        none: bm ? 'Tiada peralatan dikeluarkan dalam bulan ini.' : 'No tools were issued in this month.',
        print: bm ? 'Cetak' : 'Print', prev: bm ? '‹ Sebelum' : '‹ Prev', next: bm ? 'Seterusnya ›' : 'Next ›',
    };
}
function _toolsRecFmtQty(q) { var n = parseFloat(q) || 0; return Math.round(n * 100) / 100; }
function renderToolsRecord() {
    var container = document.getElementById('toolsRecordContainer');
    if (!container) return;
    var L = _toolsRecLabels(), d = L.d;
    if (!_toolsRecMonth) _toolsRecMonth = new Date().toISOString().slice(0, 7);
    var ym = _toolsRecMonth, y = +ym.slice(0, 4), m = +ym.slice(5, 7);
    var monthName = L.months[m - 1] + ' ' + y;

    var _txns = [], _items = [];
    try { _txns = transactions; } catch (e) {}
    if (!Array.isArray(_txns)) _txns = [];
    try { _items = items; } catch (e) {}
    if (!Array.isArray(_items)) _items = [];
    var unitOf = {};
    _items.forEach(function(i) { unitOf[i.name] = i.baseUnit || i.unit || ''; });

    var monthTxns = _txns.filter(function(t) { return t.category === 'Tools' && t.type === 'Out Store' && String(t.date || '').slice(0, 7) === ym; });

    // filters: the workers and types found in this month
    var wSel = document.getElementById('toolsRecWorker'), tSel = document.getElementById('toolsRecType');
    var workerList = [];
    monthTxns.forEach(function(t) { _toolsSplitWorkers(t.remarks).forEach(function(w) { if (workerList.indexOf(w) === -1) workerList.push(w); }); });
    workerList.sort(function(a, b) { return a.localeCompare(b); });
    var wVal = wSel ? wSel.value : '', tVal = tSel ? tSel.value : '';
    if (wSel) {
        if (wVal && workerList.indexOf(wVal) === -1) wVal = '';
        wSel.innerHTML = '<option value="">' + _toolsEsc(L.allWorkers) + '</option>' +
            workerList.map(function(w) { return '<option value="' + _toolsEsc(w) + '"' + (w === wVal ? ' selected' : '') + '>' + _toolsEsc(w) + '</option>'; }).join('');
    }
    if (tSel) {
        tSel.innerHTML = [['', L.allTypes], ['free_new', L.free], ['salary', L.salary], ['none', L.noType]].map(function(o) {
            return '<option value="' + o[0] + '"' + (o[0] === tVal ? ' selected' : '') + '>' + _toolsEsc(o[1]) + '</option>'; }).join('');
    }
    var label = document.getElementById('toolsRecMonthLabel'); if (label) label.textContent = monthName;
    ['toolsRecPrev', 'toolsRecNext', 'toolsRecPrint'].forEach(function(id, i) { var b = document.getElementById(id); if (b) b.textContent = [L.prev, L.next, '🖨 ' + L.print][i]; });

    var rows = monthTxns.filter(function(t) {
        if (wVal && _toolsSplitWorkers(t.remarks).indexOf(wVal) === -1) return false;
        if (tVal === 'none') return !t.issueType;
        if (tVal && t.issueType !== tVal) return false;
        return true;
    }).sort(function(a, b) { return String(a.date).localeCompare(String(b.date)) || (Number(a.id) || 0) - (Number(b.id) || 0); });

    // summary
    var workersSeen = {}, nFree = 0, nSalary = 0, perItem = {}, itemOrder = [];
    rows.forEach(function(t) {
        _toolsSplitWorkers(t.remarks).forEach(function(w) { workersSeen[w] = 1; });
        if (t.issueType === 'free_new') nFree++;
        if (t.issueType === 'salary') nSalary++;
        var n = t.itemName || '—';
        if (!(n in perItem)) { perItem[n] = 0; itemOrder.push(n); }
        perItem[n] += parseFloat(t.qty) || 0;
    });
    itemOrder.sort(function(a, b) { return perItem[b] - perItem[a] || a.localeCompare(b); });
    var chip = function(num, txt) { return '<div style="background:#f0fdf4;border:1px solid #bbf7d0;border-radius:10px;padding:8px 12px;font-size:12px;color:#166534;"><b style="display:block;font-size:18px;color:#14532d;">' + num + '</b>' + _toolsEsc(txt) + '</div>'; };
    var sum = document.getElementById('toolsRecSummary');
    if (sum) {
        sum.innerHTML = !rows.length ? '' :
            chip(rows.length, L.issuances) + chip(Object.keys(workersSeen).length, L.workers) + chip(nFree, L.free) + chip(nSalary, L.salary) +
            '<div style="background:#fff7ed;border:1px solid #fed7aa;border-radius:10px;padding:8px 12px;font-size:12px;color:#9a3412;max-width:620px;"><b style="display:block;font-size:13px;color:#7c2d12;margin-bottom:2px;">' + _toolsEsc(L.itemsIssued) + '</b>' +
            itemOrder.map(function(n) { return _toolsEsc(n) + ' ' + _toolsRecFmtQty(perItem[n]) + (unitOf[n] ? ' ' + _toolsEsc(unitOf[n]) : ''); }).join(' · ') + '</div>';
    }

    // the report
    var pl = { '1': d.tools_month_1 || '1 month', '2': d.tools_month_2 || '2 months', '3': d.tools_month_3 || '3 months', other: d.tools_other || 'Others' };
    var tg = 'display:inline-block;font-size:11px;font-weight:700;padding:2px 8px;border-radius:10px;white-space:nowrap;';
    var B = 'border:1px solid #D1D5DB;', th = 'background:#F5F0E8;color:#1F2937;font-weight:700;font-size:12px;text-align:left;padding:8px 10px;white-space:nowrap;' + B;
    var td = 'padding:8px 10px;color:#1F2937;font-size:13px;vertical-align:top;' + B;
    var html = '<div style="text-align:center;font-weight:800;font-size:15px;letter-spacing:.04em;color:#111827;">' + _toolsEsc(L.title) + ' — ' + _toolsEsc(monthName.toUpperCase()) + '</div>' +
        (activeEstate ? '<div style="text-align:center;font-size:12px;color:#6B7280;margin:2px 0 10px;">' + _toolsEsc(L.estate) + ': ' + _toolsEsc(activeEstate) + '</div>' : '<div style="height:10px;"></div>');
    html += '<table style="border-collapse:collapse;width:100%;min-width:760px;font-family:Inter,sans-serif;"><thead><tr>' +
        '<th style="' + th + 'text-align:center;width:44px;">' + L.no + '</th><th style="' + th + '">' + L.date + '</th><th style="' + th + '">' + L.item + '</th>' +
        '<th style="' + th + 'text-align:center;">' + L.qty + '</th><th style="' + th + '">' + L.worker + '</th><th style="' + th + '">' + L.type + '</th><th style="' + th + '">' + L.remark + '</th></tr></thead><tbody>';
    if (!rows.length) {
        html += '<tr><td colspan="7" style="' + td + 'text-align:center;padding:28px;color:#9CA3AF;">' + _toolsEsc(L.none) + '</td></tr>';
    } else rows.forEach(function(t, i) {
        var p = String(t.date || '').split('-');
        var date = p.length === 3 ? p[2] + '/' + p[1] + '/' + p[0] : _toolsEsc(t.date || '');
        var unit = t.unit || unitOf[t.itemName] || '';
        var type = t.issueType === 'salary'
            ? '<span style="' + tg + 'background:#FEF3C7;color:#92400E;">' + _toolsEsc(L.salary + (pl[t.repayPeriod] ? ' · ' + pl[t.repayPeriod] : '')) + '</span>'
            : t.issueType === 'free_new' ? '<span style="' + tg + 'background:#DBEAFE;color:#1E40AF;">' + _toolsEsc(L.free) + '</span>' : '<span style="color:#9CA3AF;">—</span>';
        var workers = _toolsSplitWorkers(t.remarks);
        html += '<tr' + (i % 2 ? ' style="background:#F9FAFB;"' : '') + '>' +
            '<td style="' + td + 'text-align:center;">' + (i + 1) + '</td>' +
            '<td style="' + td + 'white-space:nowrap;">' + date + '</td>' +
            '<td style="' + td + '">' + _toolsEsc(t.itemName || '—') + '</td>' +
            '<td style="' + td + 'text-align:center;white-space:nowrap;">' + _toolsRecFmtQty(t.qty) + (unit ? ' ' + _toolsEsc(unit) : '') + '</td>' +
            '<td style="' + td + '">' + (workers.length ? workers.map(_toolsEsc).join('<br>') : '<span style="color:#9CA3AF;">—</span>') + '</td>' +
            '<td style="' + td + '">' + type + '</td>' +
            '<td style="' + td + 'color:#475569;font-size:12px;white-space:pre-wrap;">' + (t.issueRemark ? _toolsEsc(t.issueRemark) : '<span style="color:#9CA3AF;">—</span>') + '</td></tr>';
    });
    html += '</tbody></table>';
    container.innerHTML = html;
}
function printToolsRecord() {
    var c = document.getElementById('toolsRecordContainer'); if (!c) return;
    var w = window.open('', '_blank'); if (!w) return;
    // the paper report: title, estate and table only (no summary boxes), then the print date and signatures
    var bm = currentLang === 'ms', now = new Date();
    var printed = String(now.getDate()).padStart(2, '0') + '/' + String(now.getMonth() + 1).padStart(2, '0') + '/' + now.getFullYear();
    var sign = function(t) { return '<div style="flex:1;"><div style="height:48px;border-bottom:1px solid #374151;"></div><div style="font-size:12px;color:#374151;margin-top:6px;">' + t + '</div><div style="font-size:11px;color:#6B7280;margin-top:14px;">' + (bm ? 'Nama' : 'Name') + ':</div><div style="font-size:11px;color:#6B7280;margin-top:10px;">' + (bm ? 'Tarikh' : 'Date') + ':</div></div>'; };
    var foot = '<div style="margin-top:36px;page-break-inside:avoid;"><div style="display:flex;gap:40px;">' +
        sign(bm ? 'Disediakan oleh' : 'Prepared by') + sign(bm ? 'Disahkan oleh' : 'Verified by') + sign(bm ? 'Diluluskan oleh' : 'Approved by') + '</div></div>' +
        // at the bottom of the page (of every page when the report runs over more than one)
        '<div style="position:fixed;left:24px;right:24px;bottom:0;font-size:11px;color:#6B7280;">' + (bm ? 'Dicetak pada ' : 'Printed on ') + printed + '</div>';
    // an empty footer row repeats at the foot of each printed page: the table never runs under the print date
    var table = c.innerHTML.replace('</tbody></table>', '</tbody><tfoot><tr><td colspan="7" style="height:26px;border:0;padding:0;"></td></tr></tfoot></table>');
    w.document.write('<!DOCTYPE html><html><head><meta charset="utf-8"><title>' + _toolsEsc(_toolsRecLabels().title) + '</title>' +
        '<style>body{font-family:Inter,Arial,sans-serif;margin:24px;-webkit-print-color-adjust:exact;print-color-adjust:exact;}@page{size:A4 landscape;margin:12mm;}</style></head><body>' +
        table + foot + '</body></html>');
    w.document.close();
    w.focus();
    setTimeout(function() { w.print(); }, 300);
}
window.toolsRecShiftMonth = toolsRecShiftMonth;
window.printToolsRecord   = printToolsRecord;

window.renderToolsStockSummary  = renderToolsStockSummary;
window.renderToolsPage          = renderToolsPage;
window.renderToolsTxns          = renderToolsTxns;
window.renderToolsRecord        = renderToolsRecord;
window.showToolsTxnForm         = showToolsTxnForm;
window.cancelToolsTxnForm       = cancelToolsTxnForm;
window.saveToolsTransaction     = saveToolsTransaction;
window.editToolsTxn             = editToolsTxn;
window.deleteToolsTxn           = deleteToolsTxn;
window.rebuildToolsItemDropdown = rebuildToolsItemDropdown;
window.selectToolsTxnType       = selectToolsTxnType;

function calcToolsBalance(itemName) {
    var txns = (typeof transactions !== 'undefined' ? transactions : []);
    if (!Array.isArray(txns)) txns = [];
    return txns.filter(function(t) { return t.category === 'Tools' && t.itemName === itemName; })
        .reduce(function(acc, t) {
            var qty = parseFloat(t.qty) || 0;
            return acc + (t.type === 'In Store' ? qty : -qty);
        }, 0);
}
function calcToolsBalanceUpTo(itemName, refTxn) {
    var txns = (typeof transactions !== 'undefined' ? transactions : []);
    if (!Array.isArray(txns)) txns = [];
    var itemTxns = txns.filter(function(t) { return t.category === 'Tools' && t.itemName === itemName; });
    itemTxns.sort(function(a, b) {
        var d = (a.date || '').localeCompare(b.date || '');
        if (d !== 0) return d;
        return String(a.id).localeCompare(String(b.id));
    });
    var bal = 0;
    for (var i = 0; i < itemTxns.length; i++) {
        var qty = parseFloat(itemTxns[i].qty) || 0;
        bal += itemTxns[i].type === 'In Store' ? qty : -qty;
        if (String(itemTxns[i].id) === String(refTxn.id)) break;
    }
    return bal;
}
function updateToolsInStoreBalance() {
    var sel   = document.getElementById('toolsInStoreItem');
    var balEl = document.getElementById('toolsInStoreBalance');
    if (!balEl) return;
    var itemName = sel ? sel.value : '';
    var _items = (typeof items !== 'undefined' ? items : (window.items || []));
    if (!Array.isArray(_items)) _items = [];
    var item = itemName ? _items.find(function(i) { return i.name === itemName; }) : null;
    // The item's unit beside Quantity (empty until an item is chosen)
    var unitEl = document.getElementById('toolsInStoreUnit');
    if (unitEl) unitEl.textContent = item ? (item.unit || '') : '';
    if (!itemName) { balEl.textContent = ''; return; }
    var bal = calcToolsBalance(itemName);
    balEl.textContent = 'Baki: ' + bal + ' ' + (item ? (item.unit || '') : '');
    balEl.style.color = bal < 0 ? '#DC2626' : '#16a34a';
}
window.calcToolsBalance          = calcToolsBalance;
window.calcToolsBalanceUpTo      = calcToolsBalanceUpTo;
window.updateToolsInStoreBalance = updateToolsInStoreBalance;

function previewToolsTxnPicture(input) { _photoAddPhotos('toolsTxnPic', input); } // up to 5, shrunk
function getToolsTxnPictureBase64() { return _photoGetPhotos('toolsTxnPic')[0] || null; }
function clearToolsTxnPicture() {
    _photoSetPhotos('toolsTxnPic', []); // up to 5 photos
}
function viewToolsTxnPicture(id) {
    var txn = (typeof transactions !== 'undefined' ? transactions : []).find(function(t) { return String(t.id) === String(id); });
    if (!txn || !txn.picture) { alert('No picture available.'); return; }
    _photoViewPhotos(_photoRecordPhotos(txn), 0); // every photo of the record
}
window.previewToolsTxnPicture = previewToolsTxnPicture;
window.clearToolsTxnPicture   = clearToolsTxnPicture;
window.viewToolsTxnPicture    = viewToolsTxnPicture;

function switchToolsTab(tab) {
    if (tab === 'rec') {
        var _sess = loadSession();
        if (_sess && _sess.role !== 'superadmin') {
            var _access = typeof getSectionAccess === 'function' ? getSectionAccess(_sess, 'toolsrecord') : 'none';
            if (_access === 'none') { alert('You do not have permission to access this section.'); return; }
        }
    }
    var txnPanel = document.getElementById('toolsTabTxnPanel');
    var recPanel = document.getElementById('toolsTabRecPanel');
    var txnBtn   = document.getElementById('toolsTabTxnBtn');
    var recBtn   = document.getElementById('toolsTabRecBtn');
    var title    = document.getElementById('toolsSectionTitle');
    var subtitle = document.getElementById('toolsSectionSubtitle');
    var dict = (window.I18N && window.I18N[localStorage.getItem('opp_lang') || 'en']) || {};
    if (tab === 'rec') {
        if (txnPanel) txnPanel.style.display = 'none';
        if (recPanel) recPanel.style.display = '';
        if (txnBtn)   { txnBtn.classList.remove('active'); }
        if (recBtn)   { recBtn.classList.add('active'); }
        if (title)    { title.setAttribute('data-i18n', 'page_toolsrecord');    title.innerHTML    = dict['page_toolsrecord']    || '📋 Tools Record'; }
        if (subtitle) { subtitle.setAttribute('data-i18n', 'page_toolsrecord_sub'); subtitle.innerHTML = dict['page_toolsrecord_sub'] || 'View tools issuance records grouped by worker.'; }
        renderToolsRecord();
    } else {
        if (txnPanel) txnPanel.style.display = '';
        if (recPanel) recPanel.style.display = 'none';
        if (txnBtn)   { txnBtn.classList.add('active'); }
        if (recBtn)   { recBtn.classList.remove('active'); }
        if (title)    { title.setAttribute('data-i18n', 'page_tools');    title.innerHTML    = dict['page_tools']    || '🔧 Tools Transactions'; }
        if (subtitle) { subtitle.setAttribute('data-i18n', 'page_tools_sub'); subtitle.innerHTML = dict['page_tools_sub'] || 'Record tools issued and received at the store.'; }
    }
}
window.switchToolsTab = switchToolsTab;

function _updateToolsTxnTotal() {
    var type    = (document.getElementById('toolsTxnType') || {}).value || 'Out Store';
    var totalEl = document.getElementById('toolsTxnTotalVal');
    if (!totalEl) return;
    var count;
    if (type === 'In Store') {
        count = parseFloat((document.getElementById('toolsInStoreQty') || {}).value || 0) || 0;
    } else {
        count = _toolsReadOutRows().reduce(function(a, r) { return a + r.qty; }, 0);
    }
    totalEl.textContent = count + ' —';
}
window._updateToolsTxnTotal = _updateToolsTxnTotal;










// ══════════════════════════════════════════════════════════════════════
// SETTINGS TAB SWITCHING
// ══════════════════════════════════════════════════════════════════════

// ── Home page navigation helper ──────────────────────────────────────
function navigateToFirstStockSection() {
    const session = loadSession();
    const stockOrder = ['transactions', 'summary', 'ledger'];
    if (session && session.role !== 'superadmin') {
        const first = stockOrder.find(s => getSectionAccess(session, s) !== 'none');
        if (!first) { alert('You do not have permission to access this section.'); return; }
        navigateToSection(first);
    } else {
        navigateToSection('transactions');
    }
}

function navigateToFirstFieldOpsSection() {
    const session = loadSession();
    const order = ['roundprogress', 'maintprogress', 'chemusage'];
    if (session && session.role !== 'superadmin') {
        const first = order.find(s => getSectionAccess(session, s) !== 'none');
        if (!first) { alert('You do not have permission to access this section.'); return; }
        navigateToSection(first);
    } else {
        navigateToSection('roundprogress');
    }
}

function navigateToFirstReportsSection() {
    const session = loadSession();
    const order = ['fertrecord', 'chemrecord', 'plantrecord'];
    if (session && session.role !== 'superadmin') {
        const first = order.find(s => getSectionAccess(session, s) !== 'none');
        if (!first) { alert('You do not have permission to access this section.'); return; }
        navigateToSection(first);
    } else {
        navigateToSection('fertrecord');
    }
}

function navigateToFirstToolsSection() {
    const session = loadSession();
    if (session && session.role !== 'superadmin') {
        if (getSectionAccess(session, 'tools') !== 'none') {
            navigateToSection('tools');
        } else if (getSectionAccess(session, 'toolsrecord') !== 'none') {
            navigateToSection('toolsrecord');
        } else {
            alert('You do not have permission to access this section.');
        }
    } else {
        navigateToSection('tools');
    }
}

function navigateToSection(target) {
    // Cross-module routing: if section is not in this page's DOM, redirect
    if (!document.getElementById(target) && SECTION_MODULE_MAP[target]) {
        sessionStorage.setItem('opp_active_section', target);
        sessionStorage.setItem('opp_explicit_nav', '1');
        try { localStorage.removeItem('opp_pending_nav'); } catch(_e) {}
        window.location.href = './' + SECTION_MODULE_MAP[target];
        return;
    }
    if (target === 'toolsrecord') {
        const _trSession = loadSession();
        if (_trSession && _trSession.role !== 'superadmin') {
            const _trAccess = typeof getSectionAccess === 'function' ? getSectionAccess(_trSession, 'toolsrecord') : 'none';
            if (_trAccess === 'none') { alert('You do not have permission to access this section.'); return; }
        }
        // Navigate directly to the tools section DOM (bypassing its own permission check),
        // since toolsrecord is a tab panel inside the tools page, not a separate page-section.
        const _tl = document.getElementById('appLayout');
        if (_tl) _tl.classList.remove('home-mode');
        document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
        const _tnb = document.querySelector('.nav-item[data-target="toolsrecord"]');
        if (_tnb) _tnb.classList.add('active');
        document.querySelectorAll('.page-section').forEach(s => s.classList.remove('active'));
        const _tSec = document.getElementById('tools');
        if (_tSec) _tSec.classList.add('active');
        sessionStorage.setItem('opp_active_section', 'tools');
        if (typeof updateMobileBottomNav === 'function') updateMobileBottomNav('tools');
        if (typeof renderToolsPage === 'function') renderToolsPage();
        if (typeof switchToolsTab === 'function') switchToolsTab('rec');
        if (typeof applyViewOnlyLock === 'function') applyViewOnlyLock('toolsrecord');
        return;
    }
    const session = loadSession();
    if (session && session.role !== 'superadmin') {
        // 'settings' is accessible to admin role; all other setup-only pages remain superadmin-only.
        if (['useradmin','items','locations','manuring','fieldmaint'].includes(target)) return;
        if (target === 'settings' && session.role !== 'admin' && session.role !== 'hq_user') return;
        if (target !== 'home') {
            const access = typeof getSectionAccess === 'function' ? getSectionAccess(session, target) : 'none';
            if (access === 'none') { alert('You do not have permission to access this section.'); return; }
        }
    }
    // Toggle home-mode (hides sidebar on home page)
    const layout = document.getElementById('appLayout');
    if (layout) layout.classList.toggle('home-mode', target === 'home');
    document.querySelectorAll('.nav-item').forEach(b => b.classList.remove('active'));
    const navBtn = document.querySelector('.nav-item[data-target="' + target + '"]');
    if (navBtn) navBtn.classList.add('active');
    document.querySelectorAll('.page-section').forEach(s => s.classList.remove('active'));
    const sec = document.getElementById(target);
    if (sec) sec.classList.add('active');
    // Home section is always accessible regardless of estate selection
    if (target === 'home') hideEstateBlankState();
    sessionStorage.setItem('opp_active_section', target);
    if (typeof updateMobileBottomNav === 'function') updateMobileBottomNav(target);
    // Show the tools section's tab bar and title
    if (target === 'tools') {
        var _tb  = document.getElementById('toolsTabBar');
        var _st  = document.getElementById('toolsSectionTitle');
        var _ss  = document.getElementById('toolsSectionSubtitle');
        if (_tb)  _tb.style.display  = '';
        if (_st)  _st.style.display  = '';
        if (_ss)  _ss.style.display  = '';
    }
    refreshAll();
    if (target === 'maintprogress') renderMaintProgressDropdowns();
    if (target === 'chemusage') { renderCiTable(); renderChemByRound(); renderChemByBlock(); }
    if (target === 'fertrecord') renderFertRecord();
    if (target === 'chemrecord') renderChemRecord();
    if (target === 'plantrecord') renderPlantRecord();
    if (target === 'tools') renderToolsPage();
    if (target === 'toolsrecord') renderToolsRecord();
    if (target === 'settings') { renderItemsTable(); renderManuringRounds(); renderMrBlocksGrid(); renderFieldMaintRounds(); renderFmBlocksGrid(); renderCiTable(); }
    if (typeof applyViewOnlyLock === 'function') applyViewOnlyLock(target);
}

function switchSettingsTab(tab) {
    document.querySelectorAll('.stab-panel').forEach(p => p.classList.add('hidden'));
    document.querySelectorAll('.stab-btn').forEach(b => {
        b.classList.remove('border-green-200', 'bg-white', 'text-green-800');
        b.classList.add('border-transparent', 'bg-transparent', 'text-gray-500');
    });
    const panel = document.getElementById('stab-' + tab);
    if (panel) panel.classList.remove('hidden');
    const btn = document.getElementById('stab-btn-' + tab);
    if (btn) {
        btn.classList.add('border-green-200', 'bg-white', 'text-green-800');
        btn.classList.remove('border-transparent', 'bg-transparent', 'text-gray-500');
    }
    if (tab === 'item-files')    { renderItemsTable(); }
    if (tab === 'manuring-prog') { renderManuringRounds(); renderMrBlocksGrid(); }
    if (tab === 'maint-prog')    { renderFieldMaintRounds(); renderFmBlocksGrid(); }
    if (tab === 'chem-limits')   { renderCiTable(); }
}

function populateTopCompanyPicker(session) {
    var companies = Array.isArray(session && session.companies) ? session.companies : [];
    var companyName = (session && session.company_name) || (companies[0] && companies[0].name) || '';
    var pick = document.getElementById('topCompanyPick');
    var btn  = document.getElementById('topCompanyBtn');
    var menu = document.getElementById('topCompanyMenu');
    if (!pick) return;
    if (!companyName) { pick.style.display = 'none'; return; }
    pick.style.display = '';
    if (btn) btn.textContent = companyName;
    if (menu) {
        menu.innerHTML = companies.map(function(c) {
            var on = c.name === companyName;
            return '<button type="button" data-co="' + c.id + '" class="' + (on ? 'on' : '') + '">' + c.name + '</button>';
        }).join('');
        menu.onclick = function(e) {
            var b = e.target.closest('[data-co]'); if (!b) return;
            menu.classList.remove('open');
            switchTopCompany(b.dataset.co);
        };
    }
    if (btn) {
        btn.onclick = function() { menu && menu.classList.toggle('open'); };
    }
}
function populateTopEstatePicker(allowedEstates, currentEstate) {
    var pick = document.getElementById('topEstatePick');
    var btn  = document.getElementById('topEstateBtn');
    var menu = document.getElementById('topEstateMenu');
    if (!pick) return;
    if (!allowedEstates || !allowedEstates.length) { pick.style.display = 'none'; return; }
    pick.style.display = '';
    if (btn) btn.textContent = currentEstate || allowedEstates[0] || '— Location —';
    if (menu) {
        menu.innerHTML = allowedEstates.map(function(e) {
            return '<button type="button" data-es="' + e + '" class="' + (e === currentEstate ? 'on' : '') + '">' + e + '</button>';
        }).join('');
        menu.onclick = function(ev) {
            var b = ev.target.closest('[data-es]'); if (!b) return;
            menu.classList.remove('open');
            var estate = b.dataset.es;
            if (btn) btn.textContent = estate;
            // Sync all hidden selects + sidebar
            ['sidebarEstate', 'sidebarEstateVisible', 'topEstateLabel'].forEach(function(id) {
                var sel = document.getElementById(id);
                if (sel && sel.tagName === 'SELECT') sel.value = estate;
            });
            // Update active class
            menu.querySelectorAll('button').forEach(function(x) { x.classList.toggle('on', x.dataset.es === estate); });
            onSidebarEstateChange();
        };
    }
    if (btn) {
        btn.onclick = function() { menu && menu.classList.toggle('open'); };
    }
}
function switchTopCompany(id) {
    var sess = loadSession();
    if (!sess) return;
    var companies = Array.isArray(sess.companies) ? sess.companies : [];
    var c = companies.find(function(x) { return x.id === id; });
    if (!c || (sess.company_id && c.id === sess.company_id)) return;
    // Mirror estate/index.html: save shared keys then reload (clean state for new company)
    try { localStorage.setItem('port_company_id', c.id); localStorage.setItem('port_company', c.name); } catch(e) {}
    var sw = document.createElement('div');
    sw.style.cssText = 'position:fixed;inset:0;z-index:9999;display:grid;place-items:center;background:rgba(248,250,252,.92);backdrop-filter:blur(6px);font-family:Inter,sans-serif;font-weight:600;color:#14532D;font-size:15px;';
    sw.textContent = 'Switching to ' + c.name + '…';
    document.body.appendChild(sw);
    var _url = new URL(window.location.href);
    _url.searchParams.set('gw_company_id', c.id);
    var _sec = sessionStorage.getItem('opp_active_section') || '';
    var _modMap = {};
    if (_modMap[_sec]) _url.searchParams.set('module', _modMap[_sec]);
    setTimeout(function() { location.href = _url.pathname + _url.search; }, 350);
}
// Close menus when clicking outside
document.addEventListener('click', function(e) {
    if (!e.target.closest('#topCompanyPick')) {
        var m = document.getElementById('topCompanyMenu');
        if (m) m.classList.remove('open');
    }
    if (!e.target.closest('#topEstatePick')) {
        var m2 = document.getElementById('topEstateMenu');
        if (m2) m2.classList.remove('open');
    }
});

if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register('./sw.js')
        .catch(function(err) { console.warn('[SW] Registration failed:', err); });
}
