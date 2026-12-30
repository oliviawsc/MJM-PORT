// Sign-in from MJM Intranet (Intranet "level 2: token redirect").
//   { token, module: 'stock' | 'report' | 'mantap' } → { session, auth, module }
//   { action: 'fork' } + the caller's sign-in → { auth }: a separate sign-in for MANTAP
// The Intranet opens the app with ?gw_token=<60-second single-use token>.
// We redeem it once with the Intranet's gw-check-access (server to server,
// with that module's API key), then look the person up in port_users — and
// create an HQ User row for them if this is their first visit. The browser
// gets the same session object the classic login builds, plus a Supabase
// Auth session (so the Super Admin / React paths work too).
import {
  ApiError, anonClient, handler, roleOf, serviceClient, SUPER_ADMIN_EMAIL, toAuthEmail, USERS_TABLE, type UserRow,
} from '../_shared/common.ts';
import { companyAccessRows, newUserPermissions, resolveAccess } from '../_shared/companyAccess.ts';
import {
  companiesForUser, intranetEstatesOf, matchLocations, moduleApiKey, intranetLocationIds, intranetLocationShortNames, intranetMasterData, linkEstates, saveCompanies, saveUserCompanies, type PortCompany,
} from '../_shared/masterSync.ts';

const INTRANET_URL = Deno.env.get('INTRANET_SUPABASE_URL') ?? 'https://briqzyxfxsvulyizzbiu.supabase.co';

// Each Intranet icon: Plantation Operation (stock), Management Report (report), Mantap (mantap)
type Module = 'stock' | 'report' | 'mantap';

// Must match ALL_SECTIONS in the classic app (root index.html) — the Super
// Admin's session carries every section id as an array.
export const ALL_SECTION_IDS = [
  'dashboard',
  'transactions', 'summary', 'ledger',
  'roundprogress', 'maintprogress', 'chemusage',
  'fertrecord', 'chemrecord', 'plantrecord',
  'rainfall', 'rainfallreport', 'rainfallsummary',
  'tools', 'toolsrecord',
  'mgmtreport',
];

interface CheckResult {
  allowed: boolean;
  module_code?: string;
  user?: { id: string; email: string; full_name?: string | null; avatar_url?: string | null; is_super_admin?: boolean };
  error?: string;
}

/** One API key per Intranet module (the token's audience is the module code). */
function apiKeyFor(module: Module): string {
  const key = moduleApiKey(module);
  if (!key) throw new ApiError('err_sso_not_set_up', 500);
  return key;
}

async function redeem(token: string, module: Module): Promise<CheckResult> {
  const res = await fetch(`${INTRANET_URL}/functions/v1/gw-check-access`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-gw-api-key': apiKeyFor(module) },
    body: JSON.stringify({ token }),
  });
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError('err_sso_invalid', 401);
  return body as CheckResult;
}

/** Case-insensitive lookup; also tries the legacy "<local part>@psms.app" User ID form. */
async function findUser(email: string): Promise<UserRow | null> {
  const db = serviceClient();
  const candidates = [email];
  const legacy = toAuthEmail(email.split('@')[0]);
  if (legacy !== email) candidates.push(legacy);
  for (const candidate of candidates) {
    const { data, error } = await db.from(USERS_TABLE).select('*').ilike('email', candidate);
    if (error) throw error;
    const row = ((data ?? []) as UserRow[]).find((r) => (r.email ?? '').toLowerCase() === candidate);
    if (row) return row;
  }
  return null;
}

/** First visit: create an HQ User row that can open the module they came from.
 *  - stock:  no __configured flag → the app defaults every section to 'view'
 *  - report: only Management Report ('view'); everything else 'none'
 *  - mantap: only Worker Manage ('view'); everything else 'none'
 *  Estates are left empty — an admin assigns them in User Management. */
async function createUser(email: string, name: string, module: Module): Promise<UserRow> {
  const permissions: Record<string, unknown> = module === 'report'
    ? { __role: 'hq_user', __configured: true, mgmtreport: 'view' }
    : module === 'mantap'
      ? { __role: 'hq_user', __configured: true, workers: 'view' }
      : { __role: 'hq_user' };
  const row = {
    id: Date.now(), // same id scheme as the app / mantap-worker-admin
    // First sign-in was MANTAP (OPIS PRO) → Site OPP User; else Intranet HQ User
    name, email, password_hash: '', estates: [], permissions: await newUserPermissions(email, permissions), status: 'active',
  };
  const { data, error } = await serviceClient().from(USERS_TABLE).insert(row).select('*').single();
  if (error) throw error;
  return (data ?? { ...row, last_active: null }) as UserRow;
}

/** Creates the user's Supabase Auth account if needed and returns a session for it. */
async function issueSession(row: { email: string; id?: number; name?: string }) {
  const admin = serviceClient().auth.admin;
  // Returning users already have an Auth account: ask for the link first and
  // create the account only when it is missing (one round trip less per sign-in)
  let link = await admin.generateLink({ type: 'magiclink', email: row.email });
  if (link.error) {
    const created = await admin.createUser({
      email: row.email, email_confirm: true, user_metadata: { opp_user_id: row.id, name: row.name },
    });
    if (created.error && !/already|exists|registered/i.test(created.error.message)) throw created.error;
    link = await admin.generateLink({ type: 'magiclink', email: row.email });
  }
  if (link.error) throw link.error;
  const { data, error } = await anonClient().auth.verifyOtp({ type: 'magiclink', token_hash: link.data.properties.hashed_token });
  if (error || !data.session) throw error ?? new Error('no session');
  return { access_token: data.session.access_token, refresh_token: data.session.refresh_token };
}

/** The session object exactly as the classic app's attemptLogin builds it. */
function toSession(row: UserRow, companies: PortCompany[], avatar = '', intranetSuper = false,
  companyAccess: Record<string, { role: string; permissions: Record<string, unknown>; status: string }> = {},
  companyEstates: Record<string, string[]> = {},
  companyLocationShort: Record<string, Record<string, string>> = {},
  companyLocationIds: Record<string, Record<string, string>> = {}) {
  // The Intranet Super Admin is the Super Admin here too
  const role = row.email.toLowerCase() === SUPER_ADMIN_EMAIL || intranetSuper ? 'superadmin' : roleOf(row);
  return {
    id: row.id,
    email: row.email,
    name: row.name,
    estates: row.estates ?? [],
    estate: '',
    role,
    permissions: role === 'superadmin' ? ALL_SECTION_IDS : (row.permissions ?? {}),
    // Companies this person was given for this module's icon in the Intranet
    // (business + company), in Intranet company code order: { id, code, name, short_name }
    companies,
    // The person's Intranet profile photo (public storage URL), shown in the portal
    avatar,
    // Signed in through MJM Intranet: the pages open only with such a session
    via: 'intranet',
    // PORT → User Access, per company: the front page applies the chosen
    // company's role / permissions / locations to this session
    company_access: companyAccess,
    company_estates: companyEstates,
    // Short name of each location (Intranet → Company → Locations), by company then location name
    company_location_short: companyLocationShort,
    // Opispro Location ID of each location (a company without locations: its own), by company then name
    company_location_ids: companyLocationIds,
  };
}

// When this function instance last linked old estate names to companies
let lastLink = 0;

// The Intranet's master data per module icon, kept for a short while by this
// function instance: people opening modules one after another do not each
// wait for the whole company / people list again.
const MD_TTL = 30 * 1000;
const mdCache = new Map<Module, { at: number; md: Promise<Awaited<ReturnType<typeof intranetMasterData>>> }>();
function masterData(module: Module) {
  const hit = mdCache.get(module);
  if (hit && Date.now() - hit.at < MD_TTL) return hit.md;
  const md = intranetMasterData(module);
  mdCache.set(module, { at: Date.now(), md });
  md.catch(() => mdCache.delete(module));
  return md;
}

Deno.serve(handler(async (req, body) => {
  // A separate sign-in for another site of this system (MANTAP, on its own web
  // address). Handing over this page's own sign-in made both sites renew the same
  // key, and the database then ends the sign-in ("refresh token already used").
  //   { action: 'fork' } with the caller's access token → { auth }
  if (body.action === 'fork') {
    const jwt = (req.headers.get('Authorization') ?? '').replace(/^Bearer\s+/i, '');
    if (!jwt) throw new ApiError('err_unauthorized', 401);
    const { data, error } = await serviceClient().auth.getUser(jwt);
    const email = (data?.user?.email ?? '').toLowerCase();
    if (error || !email) throw new ApiError('err_unauthorized', 401);
    if (email !== SUPER_ADMIN_EMAIL) {
      const row = await findUser(email);
      if (!row || row.status === 'inactive') throw new ApiError('err_forbidden', 403);
    }
    return { auth: await issueSession({ email }) };
  }

  const token = String(body.token ?? '');
  if (!token || token.length > 4000) throw new ApiError('err_sso_invalid', 400);
  const module: Module = body.module === 'report' || body.module === 'mantap' ? body.module : 'stock';

  // Fast path: everything that does not depend on each other runs at the same time.
  // 1) redeem the token  ‖  the Intranet's master data (who has which companies)
  const mdP = masterData(module);
  mdP.catch(() => {}); // awaited below; never an unhandled rejection
  const check = await redeem(token, module);
  if (!check.allowed || !check.user?.email) throw new ApiError('err_forbidden', 403);
  const email = check.user.email.toLowerCase();
  const fullName = (check.user.full_name ?? '').trim() || email.split('@')[0];

  // 2) the sign-in session (it needs only the email)  ‖  the person's row  ‖  master data
  const authP = issueSession({ email, name: fullName });
  authP.catch(() => {});
  const [md, found] = await Promise.all([
    mdP.catch((e) => {
      console.error('[stock-sso] Intranet master data:', e instanceof Error ? e.message : e);
      throw new ApiError(e instanceof Error && e.message === 'err_sso_not_set_up' ? 'err_sso_not_set_up' : 'err_intranet_unavailable', 503);
    }),
    findUser(email),
  ]);
  // Which companies the Intranet gives this person for this module's icon.
  // No company → no entry: the Intranet decides who may open what.
  const companies = companiesForUser(email, md);
  if (!companies.length) throw new ApiError('err_no_company', 403);
  let row = found ?? await createUser(email, fullName, module);
  if (row.status === 'inactive') throw new ApiError('err_inactive', 403);
  // The person is who the Intranet says they are: the row carries the Intranet
  // email and profile name. A row found by the legacy "<user id>@psms.app" form
  // is adopted (its rights stay) and takes the real email.
  const fix: Record<string, unknown> = {};
  if ((row.email ?? '').toLowerCase() !== email && /@psms\.app$/i.test(row.email ?? '')) fix.email = email;
  if ((check.user.full_name ?? '').trim() && row.name !== fullName) fix.name = fullName;
  // The Intranet Super Admin is Super Admin in PORT: marked on the row so User
  // Access knows it too (and unmarked when the Intranet takes it away)
  const intranetSuper = check.user.is_super_admin === true;
  // User Access: Web unticked, Mobile ticked → only the MANTAP mobile view, no web pages
  // (the Intranet Super Admin is never shut out)
  if (!intranetSuper) {
    const { data: mp } = await serviceClient().from('mantap_portal_users').select('web_access, mobile_access').eq('email', email).maybeSingle();
    const m = mp as { web_access?: boolean; mobile_access?: boolean } | null;
    if (m && m.web_access === false && m.mobile_access === true) throw new ApiError('err_mobile_only', 403);
  }
  const p0 = row.permissions && typeof row.permissions === 'object' && !Array.isArray(row.permissions) ? row.permissions as Record<string, unknown> : {};
  if (intranetSuper && (p0.__role !== 'superadmin' || !p0.__intranet_super)) {
    fix.permissions = { ...p0, __role: 'superadmin', __intranet_super: true, __role_before: p0.__role_before ?? p0.__role ?? 'hq_user' };
  } else if (!intranetSuper && p0.__intranet_super) {
    const { __intranet_super: _s, __role_before, ...rest } = p0;
    fix.permissions = { ...rest, __role: __role_before ?? 'hq_user' };
  }
  row = { ...row, ...fix } as UserRow;

  // 3) their companies' locations  ‖  per-company User Access  ‖  the sign-in session
  const ids = companies.map((c) => c.id);
  const [estRes, perCoMap, auth] = await Promise.all([
    serviceClient().from('port_estate_company').select('estate, company_id').in('company_id', ids).order('estate'),
    companyAccessRows([email], ids),
    authP,
  ]);
  if (estRes.error) throw estRes.error;
  const estRows = (estRes.data ?? []) as { estate: string; company_id: string }[];
  const estates = estRows.map((r) => r.estate);
  // Per company: its locations exactly as set in the Intranet (gw_company_estates);
  // a company without Intranet locations gets none. And the access set for it in
  // PORT → User Access (else the person's global access)
  const companyEstates: Record<string, string[]> = {};
  for (const c of companies) companyEstates[c.id] = intranetEstatesOf(md, c.id);
  const companyLocationShort: Record<string, Record<string, string>> = {};
  for (const c of companies) companyLocationShort[c.id] = intranetLocationShortNames(md, c.id);
  const companyLocationIds: Record<string, Record<string, string>> = {};
  for (const c of companies) companyLocationIds[c.id] = intranetLocationIds(md, c.id);
  const perCo = perCoMap.get(email);
  const companyAccess: Record<string, { role: string; permissions: Record<string, unknown>; status: string }> = {};
  for (const c of companies) {
    const a = resolveAccess(row, perCo?.get(c.id));
    companyAccess[c.id] = { role: a.role, permissions: a.permissions, status: a.status };
  }
  row = { ...row, estates };

  // 4) After the answer: PORT's copy of the company list and of this person's
  //    companies, one write for the row, and the old-estate → company link (it
  //    scans every data table, so at most once every 10 minutes)
  const after = (async () => {
    try {
      await saveCompanies(md);
      await saveUserCompanies(email, module, companies);
    } catch (e) { console.warn('[stock-sso] company list skipped:', e instanceof Error ? e.message : e); }
    const { error } = await serviceClient().from(USERS_TABLE)
      .update({ ...fix, last_active: new Date().toISOString(), companies: ids, estates }).eq('id', row.id);
    if (error) console.warn('[stock-sso] user row update skipped:', error.message);
    if (Date.now() - lastLink > 10 * 60 * 1000) {
      lastLink = Date.now();
      try { await linkEstates(); } catch (e) { console.warn('[stock-sso] estate link skipped:', e instanceof Error ? e.message : e); }
      try { await matchLocations(md); } catch (e) { console.warn('[stock-sso] location match skipped:', e instanceof Error ? e.message : e); }
    }
  })();
  // deno-lint-ignore no-explicit-any
  const rt = (globalThis as any).EdgeRuntime;
  if (rt?.waitUntil) rt.waitUntil(after); else await after;

  return { session: toSession(row, companies, String(check.user.avatar_url ?? ''), intranetSuper, companyAccess, companyEstates, companyLocationShort, companyLocationIds), auth, module };
}));
