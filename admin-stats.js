/**
 * admin-stats.js - statistics across every link a person can reach.
 *
 * The per-link screen answers "how is this one doing". This answers the
 * question people actually arrive with: which of my links are working, who
 * is following them, and from where. It is its own tab because it is a
 * place you go to look rather than a panel hanging off one record.
 *
 * Two sources, deliberately different in kind, and the screen says which is
 * which rather than blending them into one number:
 *
 *   The counters (`cnt:`) are kept for every link on every installation,
 *   whether or not arrival records are switched on, and they go back ninety
 *   days. They are a floor, not a count - see bumpClicks - so they carry
 *   the leaderboard, the totals and the daily shape, and nothing finer.
 *
 *   The arrival records (`arr:`) are off until an administrator turns them
 *   on and cover a bounded window of the most recent arrivals. They carry
 *   everything a count cannot: country, city, network, referrer, device,
 *   system, browser, language, and the filter over all of it.
 *
 * Permission is applied to the rows, not to the query. KV cannot be asked
 * for "arrivals on links this person may manage", so the window is read for
 * the domains in view and then narrowed to the links in scope. The screen
 * states how many rows it looked at before narrowing, because "ten arrivals"
 * out of three thousand read is a different claim from "ten arrivals in
 * total", and a reader who is not told cannot tell them apart.
 */

import { adminPage, flashFrom, hostsFilter } from './admin.js';
import {
  csvOf,
  dirOf,
  filtered,
  hitPolicy,
  listArrivals,
  matches,
  parseFilter,
  rangeDays,
  summarize,
  TABLE_ROWS,
  TABLE_SIZES,
  WINDOW,
} from './hits.js';
import {
  addressNote,
  arrivalsTable,
  facetCards,
  filterChips,
  filterForm,
  glance,
  pageOf,
  queryWith,
  rangeButtons,
  tableActions,
  timePanels,
} from './statsview.js';
import { CLICK_HISTORY_DAYS, clickDay, listLinks, listOwnedLinks } from './links.js';
import { directoryAuthority } from './permissions.js';
import { K } from './kv.js';
import { harden } from './security.js';
import { esc, fmtTime, now } from './util.js';
import { barList, clickChart, hidden, multiSelect, select, statRow } from './views.js';

/** How many links one pass of the leaderboard will read counters for. */
export const MAX_LINKS = 400;

/** How many links the leaderboard names before it stops. */
export const TOP_LINKS = 12;

/**
 * Which links this screen covers.
 *
 * The three scopes are the ones the links list already uses, and for the
 * same reasons: your own links are what you came for, a directory
 * administrator's are the ones they govern, and an administrator may ask
 * for everything. A scope nobody is entitled to falls back to their own.
 */
export function scopeOf(ctx, authority) {
  const asked = ctx.url.searchParams.get('scope');
  if (asked === 'all' && ctx.isAdmin) return 'all';
  if (asked === 'managed' && authority.any) return 'managed';
  return 'mine';
}

/**
 * The links in scope, as `{ host, pathLc }`.
 *
 * Only the index is read, never the records: the leaderboard needs a name
 * and a counter and nothing else, and hydrating a few hundred link records
 * to print a list of paths would be a read per row for information already
 * in the key.
 */
export async function linksInScope(ctx, { scope, authority, hosts = [], dir }) {
  const { cfg } = ctx;
  // An empty set is every domain, which is what an unanswered filter means.
  const only = new Set(hosts);
  const seen = new Map();
  const add = (host, pathLc) => {
    if (!pathLc) return;
    if (only.size && !only.has(host)) return;
    if (dir && !pathLc.startsWith(dir + '/')) return;
    seen.set(host + ':' + pathLc, { host, pathLc });
  };
  let truncated = false;

  if (scope === 'managed') {
    for (const place of authority.places) {
      if (only.size && !only.has(place.host)) continue;
      const page = await listLinks(cfg, place.host, {
        dirPathLc: place.dirPathLc,
        limit: 200,
      });
      for (const row of page.items) {
        // A directory nested inside one they administer can belong to
        // somebody else; keep only what they actually govern.
        if (authority.manages(place.host, row.pathLc)) add(place.host, row.pathLc);
      }
      if (page.cursor) truncated = true;
      if (seen.size >= MAX_LINKS) break;
    }
  } else if (scope === 'all') {
    for (const host of only.size ? [...only] : ctx.cfg.knownHosts) {
      const page = await listLinks(cfg, host, { dirPathLc: dir, limit: 200 });
      for (const row of page.items) add(host, row.pathLc);
      if (page.cursor) truncated = true;
      if (seen.size >= MAX_LINKS) break;
    }
  } else {
    const page = await listOwnedLinks(cfg, ctx.session.user.id, { limit: 200 });
    for (const row of page.items) add(row.host, row.pathLc);
    if (page.cursor) truncated = true;
  }

  const links = [...seen.values()];
  return { links: links.slice(0, MAX_LINKS), truncated: truncated || links.length > MAX_LINKS };
}

/**
 * Totals and a daily series across a set of links, from the counters.
 *
 * One read per link, run together, which is the same cost the links list
 * already pays to show a page. The per-day buckets live inside each
 * counter record, so the whole ninety-day history comes back with the
 * totals rather than costing anything extra.
 */
export async function clickTotals(cfg, links, { days = 30 } = {}) {
  if (!links.length) return { total: 0, series: [], top: [], lastAt: 0, counted: 0 };
  const records = await cfg.store.getMany(
    links.map((l) => K.clicks(l.host, l.pathLc)),
    { fresh: false }
  );

  const span = Math.max(1, Math.min(days, CLICK_HISTORY_DAYS));
  const startOfToday = Math.floor(now() / 86400) * 86400;
  const wanted = [];
  for (let i = span - 1; i >= 0; i--) wanted.push(clickDay(startOfToday - i * 86400));
  const byDay = new Map(wanted.map((d) => [d, 0]));

  let total = 0;
  let lastAt = 0;
  let counted = 0;
  const top = [];

  records.forEach((rec, i) => {
    if (!rec) return;
    counted++;
    const n = rec.n || 0;
    total += n;
    if (rec.at && rec.at > lastAt) lastAt = rec.at;
    if (n) top.push({ ...links[i], n });
    for (const [day, hits] of Object.entries(rec.days || {})) {
      if (byDay.has(day)) byDay.set(day, byDay.get(day) + hits);
    }
  });

  top.sort((a, b) => b.n - a.n || a.pathLc.localeCompare(b.pathLc));
  return {
    total,
    counted,
    lastAt,
    series: wanted.map((day) => ({ day, n: byDay.get(day) })),
    top,
  };
}

/** Clicks grouped by the first segment of the path, which is the directory. */
export function byDirectory(top) {
  const counts = new Map();
  for (const row of top) {
    const cut = row.pathLc.indexOf('/');
    const key = cut > 0 ? row.host + '/' + row.pathLc.slice(0, cut) : row.host + '/ (no directory)';
    counts.set(key, (counts.get(key) || 0) + row.n);
  }
  return [...counts.entries()]
    .map(([label, n]) => ({ label, n }))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label))
    .slice(0, TOP_LINKS);
}

/* --------------------------------------------------------------- the page */

function hrefFor(params, changes = {}, { csv = false } = {}) {
  const q = queryWith(params, changes).toString();
  return '/admin/stats' + (csv ? '.csv' : '') + (q ? '?' + q : '');
}

/**
 * The same screen with every filter dropped.
 *
 * What it keeps is what chose the screen rather than narrowed it - which
 * links, which domain, which directory, and how the two charts are sized.
 * Clearing a filter should leave you where you were looking, not send you
 * back to somebody else's default.
 */
function clearHref(params) {
  const keep = new URLSearchParams();
  for (const name of ['scope', 'host', 'dir', 'win', 'from', 'to', 'rows']) {
    // `host` can be answered several times over, so every answer is kept.
    for (const value of params.getAll(name)) {
      if (value) keep.append(name, value);
    }
  }
  const q = keep.toString();
  return '/admin/stats' + (q ? '?' + q : '');
}

/** One link's own statistics screen, which is where every bar leads. */
function linkStatsHref(host, pathLc) {
  return (
    '/admin/links/stats?host=' + encodeURIComponent(host) + '&path=' + encodeURIComponent(pathLc)
  );
}

/**
 * Everything the screen needs, gathered once.
 *
 * Both the page and the CSV come through here, so what downloads is what
 * was on screen rather than a second query that might answer differently.
 */
async function gather(ctx) {
  const { cfg, url } = ctx;
  const chosen = hostsFilter(ctx, url);
  // What to read, which is every domain when the filter names none.
  const hosts = chosen.length ? chosen : cfg.knownHosts;
  const dir = String(url.searchParams.get('dir') || '').trim().toLowerCase();

  const authority = await directoryAuthority(cfg, ctx.session.user, hosts);
  const scope = scopeOf(ctx, authority);
  const { links, truncated } = await linksInScope(ctx, { scope, authority, hosts: chosen, dir });

  const policy = hitPolicy(cfg);
  const filter = parseFilter(url.searchParams);

  if (!policy.enabled) {
    return { chosen, hosts, dir, authority, scope, links, truncated, policy, filter,
      all: [], rows: [], scanned: 0, more: false };
  }

  // Permission is applied here, to the rows: the store cannot be asked for
  // "arrivals on links this person may manage", so the window is read for
  // the domains in view and narrowed afterwards. An administrator asking
  // for everything skips the narrowing, which is also the only way the
  // figures can describe the whole installation.
  const reach = new Set(links.map((l) => l.host + ':' + l.pathLc));
  const everything = scope === 'all' && !dir;
  const log = await listArrivals(cfg, hosts, {
    keep: everything ? null : (row) => reach.has(row.h + ':' + row.w),
  });

  return {
    chosen,
    hosts,
    dir,
    authority,
    scope,
    links,
    truncated,
    policy,
    filter,
    all: log.rows,
    rows: filtered(filter) ? log.rows.filter((r) => matches(r, filter)) : log.rows,
    scanned: log.scanned,
    more: log.more,
  };
}

/**
 * The scope, domain, directory and link controls, which sit with the other
 * filters.
 *
 * Each of the three takes several answers at once, and choosing nothing in
 * one means every value of it rather than none - a filter nobody answered
 * should not empty the screen. The directories and links offered are the
 * ones already in scope, so a control can never ask for something this
 * screen would refuse to show anyway.
 */
function scopeControls(ctx, { scope, authority, chosen, dir, links, filter }) {
  const options = [{ value: 'mine', label: 'Links I own' }];
  if (authority.any) options.push({ value: 'managed', label: 'Directories I administer' });
  if (ctx.isAdmin) options.push({ value: 'all', label: 'Every link' });

  const dirs = [...new Set(links.map((l) => dirOf(l.pathLc)).filter(Boolean))].sort();
  const paths = [...new Set(links.map((l) => l.host + '/' + l.pathLc))].sort();
  const anyOf = 'Choose none for all of them.';

  return (
    (options.length > 1
      ? select({ name: 'scope', label: 'Which links', value: scope, options })
      : hidden('scope', scope)) +
    multiSelect({
      name: 'host',
      label: 'Domains',
      values: chosen,
      options: ctx.cfg.knownHosts.map((h) => ({ value: h, label: h })),
      note: anyOf,
    }) +
    (dirs.length
      ? multiSelect({
          name: 'r',
          label: 'Directories',
          values: filter.picks.directory || [],
          options: dirs.map((d) => ({ value: d, label: d })),
          note: anyOf,
        })
      : '') +
    (paths.length
      ? multiSelect({
          name: 'k',
          label: 'Links',
          values: filter.picks.link || [],
          options: paths.map((one) => ({ value: one, label: one })),
          note: anyOf,
        })
      : '') +
    (dir ? hidden('dir', dir) : '')
  );
}

export async function statsOverview(ctx) {
  const { cfg, url } = ctx;
  const params = url.searchParams;
  const href = (changes) => hrefFor(params, changes);

  const data = await gather(ctx);
  const { policy, filter, links, truncated, scope, chosen, dir } = data;

  // One period control drives both halves: the counter chart as far as a
  // per-day counter can follow it, and the arrivals exactly.
  const days = rangeDays(filter);
  const counts = await clickTotals(cfg, links, { days });

  const narrowed = filtered(filter);
  const sum = summarize(data.rows);
  const showIp = policy.ip !== 'none';
  const wantRows = Number.parseInt(params.get('rows'), 10);
  const tableRows = TABLE_SIZES.includes(wantRows) ? wantRows : TABLE_ROWS;
  const page = pageOf(data.rows, {
    limit: tableRows,
    page: (Number.parseInt(params.get('page'), 10) || 1) - 1,
  });
  const everything = scope === 'all' && !dir;
  // Named while there are few enough to read; counted after that.
  const domainName = !chosen.length
    ? ''
    : chosen.length <= 3
      ? chosen.join(', ')
      : chosen.length + ' domains';
  const onDomains = domainName ? ' on ' + domainName : '';

  // Plain text, escaped wherever it is put into the page: `dir` comes
  // from the query string and is whatever was typed there.
  const scopeName =
    scope === 'all'
      ? dir
        ? 'every link under ' + dir + '/'
        : 'every link'
      : scope === 'managed'
        ? 'the links in the directories you administer'
        : 'the links you own';

  const topLinks = counts.top.slice(0, TOP_LINKS).map((row) => ({
    label: row.host + '/' + row.pathLc,
    n: row.n,
    href: linkStatsHref(row.host, row.pathLc),
    title: 'Open the statistics for ' + row.host + '/' + row.pathLc,
  }));

  const leaderboard = `<div class="card">
  <h2>How often they are followed</h2>
  <p class="hint">${esc(counts.total)} or more in total across ${esc(links.length)} link${
    links.length === 1 ? '' : 's'
  } — ${esc(scopeName)}${esc(onDomains)}. These are the counters, which every installation keeps
  whether or not it records arrivals: two people clicking in the same second can overwrite one
  another in them, so each figure is a floor rather than an exact count. They are kept a day at a
  time, so a period shorter than a day shows that day's column; the arrivals below follow the
  period exactly.${
    truncated
      ? ` More than ${esc(MAX_LINKS)} links match, so this covers the first ${esc(MAX_LINKS)}.`
      : ''
  }</p>
  ${statRow([
    { n: counts.total, label: 'Clicks or more', note: 'since each link was made' },
    { n: links.length, label: 'Links in view' },
    { n: counts.top.length, label: 'Links with a click', note: links.length - counts.top.length + ' with none' },
    counts.top.length ? { n: counts.top[0].n, label: 'Busiest link', note: counts.top[0].pathLc } : null,
    counts.lastAt ? { n: fmtTime(counts.lastAt), label: 'Last click' } : null,
  ])}
  ${clickChart(counts.series)}
  ${rangeButtons(href, filter.win)}
</div>

<div class="card">
  <h2>Which links are working</h2>
  <div class="panels">
    <div><h3>Top links</h3>${barList(topLinks, {
      total: counts.total,
      empty: 'No clicks counted yet.',
    })}</div>
    <div><h3>By directory</h3>${barList(byDirectory(counts.top), {
      total: counts.total,
      empty: 'No clicks counted yet.',
    })}</div>
  </div>
  <p class="note">Every bar opens that link's own statistics. A link with no clicks is not listed;
  the count above says how many those are.</p>
</div>`;

  // What the arrival half of the screen is actually describing. The
  // difference between "read" and "yours" is the whole reason this is said
  // out loud: on a busy installation a quiet link can be entirely true and
  // entirely absent from a window that stopped earlier in the day.
  const windowNote = everything
    ? data.more
      ? `The most recent ${WINDOW} arrivals on ${
          domainName || 'each domain'
        }; anything older is not read here.`
      : `Every arrival still on record: ${data.all.length}, kept for ${policy.retentionDays} day${
          policy.retentionDays === 1 ? '' : 's'
        }.`
    : data.more || data.scanned > data.all.length
      ? `${data.all.length} arrival${data.all.length === 1 ? '' : 's'} on ${scopeName}, out of the ${
          data.scanned
        } most recent read${
          data.more ? ` (the window stops at ${WINDOW} per domain)` : ''
        }. An arrival older than that window is not counted here even though it is still on record; one link's own screen reads that link's whole history and will show it.`
      : `Every arrival still on record for ${scopeName}: ${data.all.length}, kept for ${
          policy.retentionDays
        } day${policy.retentionDays === 1 ? '' : 's'}.`;

  const arrivals = !policy.enabled
    ? `<div class="card">
  <h2>Who is following them</h2>
  <p class="hint">Records of individual arrivals are switched off, so the counters above are all
  there is. Turning them on starts recording when each link was followed, roughly where from, how
  the visitor got there and what they were using — and lets this screen be narrowed by any of
  it.${ctx.isAdmin ? ' It is a setting for the whole installation.' : ''}</p>
  ${
    ctx.isAdmin
      ? '<div class="actions"><a class="btn secondary" href="/admin/settings">Open settings</a></div>'
      : '<p class="note">An administrator can turn it on in Settings.</p>'
  }
</div>`
    : !data.all.length
      ? `<div class="card">
  <h2>Who is following them</h2>
  <p class="hint">Nothing recorded yet for these links. Records started when the setting was turned
  on and are kept for ${esc(policy.retentionDays)} day${
    policy.retentionDays === 1 ? '' : 's'
  }, so a link followed before then, or longer ago than that, has nothing here.</p>
</div>`
      : `<div class="card">
  <h2>Narrow it down</h2>
  <p class="hint">${esc(windowNote)}${
          sum.bots
            ? ` ${esc(sum.bots)} of the arrivals shown look like a crawler or a chat client
            unfurling a link rather than a person.`
            : ''
        } Every bar below is a link: follow one to narrow by it, follow it again to widen back
        out.</p>
  ${filterChips(filter, href)}
  ${filterForm({
    action: '/admin/stats',
    carry: tableRows === TABLE_ROWS ? '' : hidden('rows', String(tableRows)),
    filter,
    extra: scopeControls(ctx, {
      scope,
      authority: data.authority,
      chosen,
      dir,
      links,
      filter,
    }),
    except: ['directory', 'link'],
    clearHref: narrowed ? clearHref(params) : '',
  })}
</div>

<div class="card">
  <h2>At a glance</h2>
  ${glance(sum, {
    total: data.all.length,
    narrowed,
    showIp,
    lead: [{ n: sum.facets.link.filter((e) => !e.rest).length, label: 'Links followed' }],
  })}
  ${clickChart(sum.days)}
  ${timePanels(sum)}
</div>

${facetCards(sum, { href, filter, wide: true, showIp, ipMode: policy.ip })}

<div class="card">
  <h2>Arrivals</h2>
  <p class="hint">Newest first${
          page.pages > 1 ? `, ${page.from + 1} to ${page.to} of ${page.total}` : ''
        }. Times are UTC.${esc(addressNote(policy.ip))}</p>
  ${arrivalsTable(page.slice, { href, showIp, wide: true })}
  ${tableActions({ href, shown: tableRows, page, csvHref: hrefFor(params, {}, { csv: true }) })}
  <p class="note">The CSV holds every arrival this screen is showing, not just the rows in the
  table, and names the link each one belongs to.</p>
</div>`;

  const body = `
${flashFrom(url)}
<h1>Statistics</h1>
<p class="sub">Across ${esc(scopeName)}${esc(onDomains)}. One link's own screen goes further
back: open it from any bar below, or from the link itself.</p>
${leaderboard}
${arrivals}`;

  return adminPage(ctx, { title: 'Statistics', nav: 'stats', body });
}

/**
 * The same window and the same filter, as a file.
 *
 * It goes through `gather`, so the permission narrowing that the screen
 * applies is applied here too: an export can never reach further than the
 * screen it was downloaded from.
 */
export async function statsCsv(ctx) {
  const data = await gather(ctx);
  const file = csvOf(data.rows, { address: data.policy.ip !== 'none', wide: true });
  const name =
    'arrivals-' + data.scope + '-' + new Date().toISOString().slice(0, 10) + '.csv';

  return harden(
    new Response(file, {
      headers: {
        'Content-Type': 'text/csv; charset=utf-8',
        // Downloaded, never rendered: the cells are other people's text.
        'Content-Disposition': 'attachment; filename="' + name + '"',
        'Cache-Control': 'no-store',
      },
    })
  );
}

/** Route the statistics tab. */
export async function adminStats(ctx, path) {
  if (path === '/admin/stats.csv') return statsCsv(ctx);
  return statsOverview(ctx);
}
