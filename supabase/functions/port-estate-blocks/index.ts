// Estate Info → other MJM systems (CMMS 2 / MachTrek): the blocks of every estate,
// read-only. Called server to server with a shared key, never from a browser.
//   POST {}   header  x-api-key: <ESTATE_BLOCKS_KEY>
//   → { ok, estates: [{ name, intranet_id, intranet_kind, company_name, short_name }],
//       blocks:  [{ id, estate, company_id, division, phase, block, area_ha, palm_count, year_planted, sort_order }] }
// Only the blocks of each estate's CURRENT Estate Info are sent (not the archived ones).
// Secret (Supabase → Edge Functions → Secrets):
//   ESTATE_BLOCKS_KEY   a long random key (32+ characters); the same value is set in CMMS 2.
//   Until it is set this function answers "not set up" and gives nothing.
// Deployed with --no-verify-jwt: the key above is the only way in.
import { ApiError, handler, serviceClient, timingSafeEqual } from '../_shared/common.ts';

Deno.serve(handler(async (req) => {
  const key = (Deno.env.get('ESTATE_BLOCKS_KEY') ?? '').trim();
  if (key.length < 32) throw new ApiError('err_not_set_up', 503);
  const given = (req.headers.get('x-api-key') ?? '').trim();
  if (!given || !(await timingSafeEqual(given, key))) throw new ApiError('err_forbidden', 403);

  const db = serviceClient();
  const [estates, projects] = await Promise.all([
    db.from('port_estates').select('name, intranet_id, intranet_kind, company_name, short_name, is_active'),
    db.from('port_estate_projects').select('id, estate, status'),
  ]);
  if (estates.error) throw estates.error;
  if (projects.error) throw projects.error;
  const archived = new Set((projects.data ?? []).filter((p) => p.status !== 'current').map((p) => p.id));

  // every block, a page at a time (the API gives at most 1000 rows a call)
  const blocks: Record<string, unknown>[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await db
      .from('port_estate_blocks')
      .select('id, estate, company_id, project_id, division, phase, block, area_ha, palm_count, year_planted, sort_order')
      .order('id')
      .range(from, from + 999);
    if (error) throw error;
    blocks.push(...(data ?? []));
    if (!data || data.length < 1000) break;
  }

  return {
    ok: true,
    estates: (estates.data ?? []).filter((e) => e.is_active !== false).map(({ is_active: _a, ...e }) => e),
    blocks: blocks
      .filter((b) => b.project_id == null || !archived.has(b.project_id as number))
      .map(({ project_id: _p, ...b }) => b),
  };
}));
