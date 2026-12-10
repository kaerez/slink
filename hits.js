/**
 * hits.js - one record per arrival, and the statistics read from them.
 *
 * `cnt:<host>:<pathLc>` answers "how many". This answers "when, and from
 * roughly where, on what, and which destination replied" - the questions a
 * count cannot. Each arrival is its own key, so unlike the counter there is
 * nothing to lose to a simultaneous write: KV's one-write-per-second ceiling
 * is per key, and no two arrivals share one.
 *
 * Keys are `hit:<host>:<pathLc>:<invTs>:<rand>`, the same inverted-timestamp
 * trick the audit log uses, so a prefix listing comes back newest first. The
 * row the screen shows is in the key's metadata as well as in the record, so
 * one list call renders a page instead of one read per arrival.
 *
 * On what is kept
 * ---------------
 * This is off until an administrator turns it on, and what it keeps about a
 * visitor is a setting rather than a given. A network address and a city
 * identify a person in the sense data-protection law means, so the default
 * is the quiet one - no address at all - and an installation that wants more
 * says so explicitly and picks how long it is kept. Nothing here stores the
 * raw user agent or the path a visitor came from: the browser and the
 * referring site are derived and the originals are dropped, because the
 * derived form answers the question and the original says more about a
 * person than the question asked.
 *
 * Whether any of this may be collected at all, on what basis, with what
 * notice and for how long, is a decision for whoever is accountable for the
 * installation. This file only makes the decision explicit and keeps to it.
 */

import { clientGeo } from './geo.js';
import { invTs, K } from './kv.js';
import { isCrawler } from './preview.js';
import { deviceClass, SLOT_LABELS } from './targets.js';
import { now, randomId, sha256Hex } from './util.js';

/** What may be kept of a visitor's address. */
export const IP_MODES = ['none', 'masked', 'hashed', 'full'];

export const IP_LABELS = {
  none: 'Do not record it',
  masked: 'Record it with the last part removed',
  hashed: 'Record a one-way pseudonym',
  full: 'Record it in full',
};

/** What a device class is called on a screen. See deviceClass in targets.js. */
export const DEVICE_LABELS = {
  desktop: 'Desktop',
  mobileAndroid: 'Android phone',
  mobileIos: 'iPhone',
  tabletAndroid: 'Android tablet',
  tabletIos: 'iPad',
};

/** Longest retention the screen will accept, in days. */
export const MAX_RETENTION_DAYS = 365;

/**
 * How many arrivals one screen covers.
 *
 * A KV list returns the keys and their metadata in one operation, so this is
 * one call rather than a read per row; the ceiling is there so the summary
 * describes a bounded, stated window rather than however much history
 * happens to exist.
 */
export const WINDOW = 500;

/** How many rows the table itself shows, newest first. */
export const TABLE_ROWS = 100;

/** How many keys one delete pass removes; see purgeAudit for the reasoning. */
export const DELETE_LIMIT = 400;

/** The settings this module reads, with the quiet defaults filled in. */
export function hitPolicy(cfg) {
  const raw = (cfg.settings && cfg.settings.hitLog) || {};
  const days = Number(raw.retentionDays);
  return {
    enabled: raw.enabled === true,
    retentionDays:
      Number.isFinite(days) && days >= 1 ? Math.min(MAX_RETENTION_DAYS, Math.floor(days)) : 30,
    ip: IP_MODES.includes(raw.ip) ? raw.ip : 'none',
    // Both default on: they say nothing about an individual once derived,
    // and they are the two breakdowns the screen is for.
    referrer: raw.referrer !== false,
    client: raw.client !== false,
  };
}

/**
 * Drop the part of an address that names the household rather than the
 * network: the last octet of an IPv4 address, everything past the routing
 * prefix of an IPv6 one. What is left still says "this network" - which is
 * what a statistics screen is actually asking.
 */
export function maskIp(ip) {
  const value = String(ip || '').trim();
  if (!value) return '';
  if (value.includes(':')) {
    const parts = value.split(':');
    return parts.slice(0, 3).join(':') + '::';
  }
  const octets = value.split('.');
  if (octets.length !== 4) return '';
  return octets.slice(0, 3).join('.') + '.0';
}

/**
 * A pseudonym for an address: the same visitor reads the same on two rows,
 * and the address itself is not there to read.
 *
 * Salted with the installation's own secret, because an unsalted hash of an
 * address is not a pseudonym at all - the whole of IPv4 can be hashed in
 * minutes, so the hash is the address with extra steps.
 */
export async function pseudonym(cfg, ip) {
  if (!ip) return '';
  const salt = cfg.authSecret || '';
  return (await sha256Hex(salt + ':hit:' + ip)).slice(0, 16);
}

/** The site a visitor came from, or '' when they arrived without one. */
export function referrerHost(raw) {
  const value = String(raw || '').trim();
  if (!value) return '';
  try {
    return new URL(value).hostname.toLowerCase().slice(0, 80);
  } catch {
    return '';
  }
}

/**
 * Which browser, from what it says it is.
 *
 * Order matters: the ones built on another engine name that engine too, so
 * the more specific token has to be looked for first. This is a label for a
 * chart, not an identification - anything unrecognised is "Other" rather
 * than a guess.
 */
export function browserClass(ua) {
  const value = String(ua || '');
  if (!value) return '';
  if (/\bEdgA?\//.test(value)) return 'Edge';
  if (/\bOPR\/|\bOpera\b/.test(value)) return 'Opera';
  if (/\bSamsungBrowser\//.test(value)) return 'Samsung Internet';
  if (/\bFirefox\/|\bFxiOS\//.test(value)) return 'Firefox';
  if (/\bCriOS\//.test(value)) return 'Chrome';
  if (/\bChrome\//.test(value)) return 'Chrome';
  if (/\bSafari\//.test(value)) return 'Safari';
  return 'Other';
}

/** The address to store, in the form the setting asks for. */
export async function storedIp(cfg, policy, ip) {
  if (!ip || policy.ip === 'none') return '';
  if (policy.ip === 'masked') return maskIp(ip);
  if (policy.ip === 'hashed') return pseudonym(cfg, ip);
  return String(ip).slice(0, 64);
}

/**
 * Record one arrival. Never throws: a statistic must not be able to break a
 * redirect, which is also why the caller hands this to `waitUntil`.
 */
export async function recordHit(cfg, { host, pathLc, request, ip, slot = 'default' }) {
  try {
    const policy = hitPolicy(cfg);
    if (!policy.enabled) return null;

    const geo = clientGeo(request);
    const ua = policy.client ? request.headers.get('User-Agent') || '' : '';
    const ts = now();

    const hit = {
      t: ts,
      c: geo.country || '',
      y: policy.client ? String(geo.city || '').slice(0, 60) : '',
      g: policy.client ? String(geo.region || '').slice(0, 60) : '',
      n: String(geo.asOrganization || '').slice(0, 60),
      o: geo.colo || '',
      s: slot,
      d: policy.client ? deviceClass(request) : '',
      b: policy.client ? browserClass(ua) : '',
      f: policy.referrer ? referrerHost(request.headers.get('Referer')) : '',
      i: await storedIp(cfg, policy, ip),
      k: policy.ip,
      // An unfurl by a chat client or a crawler is an arrival, but it is not
      // a person; counted separately rather than quietly inflating the rest.
      x: isCrawler(request) ? 1 : 0,
    };

    await cfg.store.put(K.hit(host, pathLc, invTs(ts), randomId(6)), hit, {
      ttl: policy.retentionDays * 86400,
      // The same row again, so a listing renders without a read per arrival.
      metadata: hit,
    });
    return hit;
  } catch {
    /* recording is best effort and must never break a redirect */
    return null;
  }
}

/**
 * The most recent arrivals for one link, newest first.
 *
 * One list call: the rows ride along in the keys' metadata. A key whose
 * metadata is missing is skipped rather than read - it would be one row out
 * of a page, and a read per row is the cost this design exists to avoid.
 */
export async function listHits(cfg, host, pathLc, { limit = WINDOW } = {}) {
  const page = await cfg.store.listPage(K.hitPrefix(host, pathLc), {
    limit: Math.max(1, Math.min(1000, limit)),
  });
  const rows = page.keys.map((k) => k.metadata).filter((m) => m && typeof m === 'object');
  return { rows, done: page.done, more: !page.done };
}

/** Count one key per row, biggest first, and keep the top few. */
function tally(rows, pick, { top = 8, blank = null } = {}) {
  const counts = new Map();
  for (const row of rows) {
    const raw = pick(row);
    const key = raw === undefined || raw === null || raw === '' ? blank : String(raw);
    if (key === null) continue;
    counts.set(key, (counts.get(key) || 0) + 1);
  }
  const all = [...counts.entries()]
    .map(([label, n]) => ({ label, n }))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  if (all.length <= top) return all;
  const rest = all.slice(top).reduce((sum, e) => sum + e.n, 0);
  return all.slice(0, top).concat([{ label: 'Everything else', n: rest, rest: true }]);
}

/**
 * Where an arrival came from, as finely as the record knows: a city and a
 * region when Cloudflare supplied them, otherwise the country code on its
 * own, which it always supplies.
 */
export function whereFrom(row) {
  const parts = [row.y, row.g].filter(Boolean);
  const where = parts.length ? parts.join(', ') : '';
  if (row.c && where) return where + ' (' + row.c + ')';
  return where || row.c || '';
}

/** The destination slot that answered, named as the editor names it. */
export function slotLabel(slot) {
  if (slot === 'default') return 'Main destination';
  return SLOT_LABELS[slot] || String(slot || '');
}

/** Everything the statistics screen shows about a window of arrivals. */
export function summarize(rows) {
  const people = rows.filter((r) => !r.x);
  return {
    total: rows.length,
    bots: rows.length - people.length,
    first: rows.length ? rows[rows.length - 1].t : 0,
    last: rows.length ? rows[0].t : 0,
    countries: tally(rows, (r) => r.c, { blank: 'Unknown' }),
    places: tally(rows, whereFrom, { blank: null }),
    referrers: tally(rows, (r) => r.f, { blank: 'Direct or unknown' }),
    devices: tally(rows, (r) => DEVICE_LABELS[r.d] || r.d, { blank: null }),
    browsers: tally(rows, (r) => r.b, { blank: null }),
    networks: tally(rows, (r) => r.n, { blank: null }),
    slots: tally(rows, (r) => slotLabel(r.s), { blank: null }),
  };
}

/**
 * Remove the records for one link.
 *
 * Bounded, because each delete is an operation against the request's budget;
 * `more` says another pass would remove further rows. Whatever a pass leaves
 * behind expires on its own, since every record was written with the
 * retention period as its lifetime.
 */
export async function deleteHits(cfg, host, pathLc, { limit = DELETE_LIMIT } = {}) {
  let deleted = 0;
  let cursor;
  for (;;) {
    const page = await cfg.store.listPage(K.hitPrefix(host, pathLc), { cursor, limit: 1000 });
    for (const key of page.keys) {
      await cfg.store.delete(key.name);
      deleted++;
      if (deleted >= limit) return { deleted, more: true };
    }
    cursor = page.cursor;
    if (page.done || !cursor) break;
  }
  return { deleted, more: false };
}
