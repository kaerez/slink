/**
 * hits.js - one record per arrival, and the statistics read from them.
 *
 * `cnt:<host>:<pathLc>` answers "how many". This answers "when, and from
 * roughly where, on what, through what, and which destination replied" - the
 * questions a count cannot. Each arrival is its own key, so unlike the
 * counter there is nothing to lose to a simultaneous write: KV's
 * one-write-per-second ceiling is per key, and no two arrivals share one.
 *
 * Keys are `hit:<host>:<pathLc>:<invTs>:<rand>`, the same inverted-timestamp
 * trick the audit log uses, so a prefix listing comes back newest first. The
 * row the screen shows is in the key's metadata as well as in the record, so
 * a few list calls render a page instead of one read per arrival.
 *
 * Reading, filtering and summarising all happen here; the screen only
 * decides what to put where. A facet (see FACETS) is one dimension: how to
 * read it off a row, what to call it, and what to call a row that has none.
 * The same table drives the breakdown panels, the drill-down links, the
 * filter chips and the CSV, so a dimension is added in one place.
 *
 * On what is kept
 * ---------------
 * This is off until an administrator turns it on, and what it keeps about a
 * visitor is a setting rather than a given. A network address and a city
 * identify a person in the sense data-protection law means, so the default
 * is the quiet one - no address at all - and an installation that wants more
 * says so explicitly and picks how long it is kept. Nothing here stores the
 * raw user agent, the full Accept-Language header or the page a visitor came
 * from: the browser, the system, the language and the referring site are
 * derived and the originals are dropped, because the derived form answers
 * the question and the original says more about a person than the question
 * asked. Co-ordinates and postal codes are not recorded at all, on any plan
 * that offers them, for the same reason.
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

export const CONTINENT_LABELS = {
  AF: 'Africa',
  AN: 'Antarctica',
  AS: 'Asia',
  EU: 'Europe',
  NA: 'North America',
  OC: 'Oceania',
  SA: 'South America',
};

/** How a visitor reached the link, one step above the referring site. */
export const CHANNEL_LABELS = {
  direct: 'Direct, or kept private',
  search: 'Search',
  social: 'Social',
  email: 'Email',
  chat: 'Chat and messaging',
  other: 'Another site',
};

/** Longest retention the screen will accept, in days. */
export const MAX_RETENTION_DAYS = 365;

/** Keys per list call, and how many calls one screen may make. */
export const PAGE_KEYS = 1000;
export const MAX_PAGES = 3;

/**
 * How many arrivals one screen covers.
 *
 * A KV list returns the keys and their metadata in one operation, so this is
 * a few calls rather than a read per row; the ceiling is there so the
 * summary describes a bounded, stated window rather than however much
 * history happens to exist. Filters narrow this window - they do not reach
 * past it, and the screen says so.
 */
export const WINDOW = PAGE_KEYS * MAX_PAGES;

/** How many rows the table itself shows, newest first. */
export const TABLE_ROWS = 100;

/** What the table will stretch to when asked. */
export const TABLE_SIZES = [100, 250, 1000];

/** How many keys one delete pass removes; see purgeAudit for the reasoning. */
export const DELETE_LIMIT = 400;

/** The value that stands for "this dimension was not recorded" in a filter. */
export const NONE = '-';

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
    // and they are most of what the screen is for.
    referrer: raw.referrer !== false,
    client: raw.client !== false,
  };
}

/* ------------------------------------------------------------ derivations */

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

const SEARCH_HOST =
  /^(www\.|search\.|m\.)?(google|bing|duckduckgo|yahoo|yandex|baidu|ecosia|qwant|startpage|searx|brave|naver|seznam|ask|aol)\./;
const SOCIAL_HOST = new Set([
  't.co', 'twitter.com', 'x.com', 'facebook.com', 'm.facebook.com', 'l.facebook.com',
  'lm.facebook.com', 'linkedin.com', 'www.linkedin.com', 'lnkd.in', 'instagram.com',
  'l.instagram.com', 'reddit.com', 'www.reddit.com', 'out.reddit.com', 'youtube.com',
  'www.youtube.com', 'youtu.be', 'pinterest.com', 'tiktok.com', 'www.tiktok.com',
  'bsky.app', 'threads.net', 'mastodon.social', 'vk.com', 'news.ycombinator.com',
  'medium.com', 'substack.com', 'quora.com', 'tumblr.com', 'weibo.com',
]);
const CHAT_HOST = new Set([
  'slack.com', 'app.slack.com', 'files.slack.com', 'teams.microsoft.com',
  'teams.live.com', 'statics.teams.cdn.office.net', 'discord.com', 'discordapp.com',
  'ptb.discord.com', 'web.whatsapp.com', 'wa.me', 'api.whatsapp.com', 't.me',
  'telegram.org', 'web.telegram.org', 'chat.google.com', 'signal.org', 'webex.com',
  'zoom.us', 'line.me', 'messenger.com', 'www.messenger.com',
]);
const MAIL_HOST = new Set([
  'mail.google.com', 'outlook.live.com', 'outlook.office.com', 'outlook.office365.com',
  'outlook.com', 'mail.yahoo.com', 'mail.proton.me', 'mail.protonmail.com', 'mail.aol.com',
  'mail.zoho.com', 'mail.yandex.com', 'webmail.gandi.net', 'roundcube.net', 'mail.qq.com',
  'e.mail.ru', 'superhuman.com', 'app.hey.com',
]);

/**
 * Which kind of place a visitor came through.
 *
 * A label for a chart, not an identification: the lists below are the hosts
 * that actually turn up, and anything unrecognised is "Another site" rather
 * than a guess. A link shared in a native app usually arrives with no
 * referrer at all, which is why "Direct" says "or kept private" - it is the
 * absence of a referrer, not evidence that the address was typed.
 */
export function channelOf(host) {
  const value = String(host || '').toLowerCase();
  if (!value) return 'direct';
  if (SEARCH_HOST.test(value)) return 'search';
  if (SOCIAL_HOST.has(value)) return 'social';
  if (CHAT_HOST.has(value)) return 'chat';
  if (MAIL_HOST.has(value)) return 'email';
  // The long tail of each is a subdomain of the same handful of sites.
  if (/(^|\.)(facebook|linkedin|instagram|reddit|youtube|pinterest|tiktok|twitter)\.[a-z.]+$/.test(value)) {
    return 'social';
  }
  if (/(^|\.)(slack|discord|whatsapp|telegram)\.[a-z.]+$/.test(value)) return 'chat';
  if (/^(mail|webmail|email|mx)\./.test(value)) return 'email';
  return 'other';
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

/**
 * Which system it is running on. Same rules as browserClass, and the same
 * order problem: Android and ChromeOS both say Linux, and an iPhone says it
 * is like a Mac.
 */
export function platformClass(ua) {
  const value = String(ua || '');
  if (!value) return '';
  if (/\bWindows NT\b|\bWindows Phone\b/.test(value)) return 'Windows';
  if (/\bAndroid\b/.test(value)) return 'Android';
  if (/\b(iPhone|iPad|iPod)\b/.test(value)) return 'iOS';
  if (/\bCrOS\b/.test(value)) return 'ChromeOS';
  if (/\bMac OS X\b|\bMacintosh\b/.test(value)) return 'macOS';
  if (/\bLinux\b|\bX11\b/.test(value)) return 'Linux';
  return 'Other';
}

/**
 * The language the browser asked for, first choice only and without the
 * quality values. The full header is a fingerprint; the first tag is the
 * answer to "what should this page have been written in".
 */
export function languageOf(request) {
  const raw = String(request.headers.get('Accept-Language') || '').trim();
  if (!raw) return '';
  const first = raw.split(',')[0].split(';')[0].trim().toLowerCase();
  return /^[a-z]{2,3}(-[a-z0-9]{2,8})*$/.test(first) ? first.slice(0, 12) : '';
}

/**
 * A country code or language tag said in words.
 *
 * Intl is in the runtime, so there is no 250-row table to keep in step with
 * the world. Where the runtime was built without the data, the code itself
 * is shown, which is still the truth.
 */
const named = new Map();
function displayName(kind, code) {
  const value = String(code || '').trim();
  if (!value) return '';
  const at = kind + ':' + value;
  if (named.has(at)) return named.get(at);
  let out = value;
  try {
    const got = new Intl.DisplayNames(['en'], { type: kind }).of(
      kind === 'region' ? value.toUpperCase() : value
    );
    if (got && got !== value) out = got;
  } catch {
    /* no ICU data for this type: the code says it well enough */
  }
  named.set(at, out);
  return out;
}

export function countryName(code) {
  const value = String(code || '').toUpperCase();
  // Cloudflare's own two: not countries, and Intl would not know them.
  if (value === 'T1') return 'Tor exit node';
  if (value === 'XX') return 'Unknown';
  if (!/^[A-Z]{2}$/.test(value)) return value;
  return displayName('region', value);
}

export function languageName(tag) {
  const value = String(tag || '');
  if (!value) return '';
  const said = displayName('language', value);
  return said === value ? value : said + ' (' + value + ')';
}

/** The address to store, in the form the setting asks for. */
export async function storedIp(cfg, policy, ip) {
  if (!ip || policy.ip === 'none') return '';
  if (policy.ip === 'masked') return maskIp(ip);
  if (policy.ip === 'hashed') return pseudonym(cfg, ip);
  return String(ip).slice(0, 64);
}

/**
 * Where an arrival came from, as finely as the record knows: a city and a
 * region when Cloudflare supplied them, otherwise nothing - the country has
 * a column of its own.
 */
export function whereFrom(row) {
  return [row.y, row.g].filter(Boolean).join(', ');
}

/** The destination slot that answered, named as the editor names it. */
export function slotLabel(slot) {
  if (slot === 'default' || !slot) return 'Main destination';
  return SLOT_LABELS[slot] || String(slot);
}

/* -------------------------------------------------------------- recording */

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
      e: geo.continent || '',
      y: policy.client ? String(geo.city || '').slice(0, 60) : '',
      g: policy.client ? String(geo.region || '').slice(0, 60) : '',
      n: String(geo.asOrganization || '').slice(0, 60),
      a: geo.asn || 0,
      o: geo.colo || '',
      s: slot,
      d: policy.client ? deviceClass(request) : '',
      p: policy.client ? platformClass(ua) : '',
      b: policy.client ? browserClass(ua) : '',
      l: policy.client ? languageOf(request) : '',
      f: policy.referrer ? referrerHost(request.headers.get('Referer')) : '',
      i: await storedIp(cfg, policy, ip),
      k: policy.ip,
      // An unfurl by a chat client or a crawler is an arrival, but it is not
      // a person; counted separately rather than quietly inflating the rest.
      x: isCrawler(request) ? 1 : 0,
    };

    const inv = invTs(ts);
    const rand = randomId(6);
    const ttl = policy.retentionDays * 86400;

    // Twice, under two keys that differ only in what they sort by: `hit:`
    // by link, `arr:` by domain and then time. One link's screen reads the
    // first; a screen covering every link reads the second, which is the
    // only way to get the newest arrivals across links without reading
    // every link's history. The `arr:` row carries the link it belongs to,
    // because its key no longer says.
    const wide = { ...hit, h: host, w: pathLc };
    await Promise.all([
      // The same row again in the metadata, so a listing renders without a
      // read per arrival.
      cfg.store.put(K.hit(host, pathLc, inv, rand), hit, { ttl, metadata: hit }),
      cfg.store.put(K.arrival(host, inv, rand), wide, { ttl, metadata: wide }),
    ]);
    return hit;
  } catch {
    /* recording is best effort and must never break a redirect */
    return null;
  }
}

/**
 * The most recent arrivals for one link, newest first.
 *
 * The rows ride along in the keys' metadata, so this is a handful of list
 * calls rather than thousands of reads. A key whose metadata is missing is
 * skipped rather than read - it would be one row out of a page, and a read
 * per row is the cost this design exists to avoid.
 */
export async function listHits(cfg, host, pathLc, { limit = WINDOW } = {}) {
  const want = Math.max(1, Math.min(WINDOW, limit));
  const rows = [];
  let cursor;
  let done = false;
  for (let page = 0; page < MAX_PAGES; page++) {
    const got = await cfg.store.listPage(K.hitPrefix(host, pathLc), { cursor, limit: PAGE_KEYS });
    for (const key of got.keys) {
      if (key.metadata && typeof key.metadata === 'object') rows.push(key.metadata);
    }
    cursor = got.cursor;
    done = got.done || !cursor;
    if (done || rows.length >= want) break;
  }
  return { rows: rows.slice(0, want), done, more: !done || rows.length > want };
}

/**
 * The most recent arrivals across every link on the given domains.
 *
 * Each domain is its own prefix, so this is one listing per domain merged
 * on the timestamp rather than a listing per link: an installation with a
 * thousand links reads the same handful of keys as one with ten. `keep`
 * decides which rows survive the merge, which is how a screen shows only
 * the links its reader is allowed to see without the store knowing
 * anything about permissions.
 *
 * `more` means the window ended before the records did. `scanned` is how
 * many rows were looked at before `keep` had its say, so a screen can say
 * "of the N most recent on this domain, these are yours" rather than
 * implying it read everything.
 */
export async function listArrivals(cfg, hosts, { limit = WINDOW, keep = null } = {}) {
  const want = Math.max(1, Math.min(WINDOW, limit));
  const rows = [];
  let scanned = 0;
  let more = false;

  for (const host of hosts) {
    let cursor;
    let read = 0;
    for (let page = 0; page < MAX_PAGES; page++) {
      const got = await cfg.store.listPage(K.arrivalPrefix(host), { cursor, limit: PAGE_KEYS });
      for (const key of got.keys) {
        const row = key.metadata;
        if (!row || typeof row !== 'object') continue;
        read++;
        scanned++;
        if (!keep || keep(row)) rows.push(row);
      }
      cursor = got.cursor;
      if (got.done || !cursor) break;
      if (read >= want) {
        more = true;
        break;
      }
      if (page === MAX_PAGES - 1) more = true;
    }
  }

  // One domain comes back in order; several have to be merged, and the
  // sort is stable enough on the second key for two arrivals in the same
  // second to keep a fixed order rather than shuffling between loads.
  if (hosts.length > 1) {
    rows.sort((a, b) => (b.t || 0) - (a.t || 0) || String(a.h).localeCompare(String(b.h)));
  }
  return { rows: rows.slice(0, want), scanned, more: more || rows.length > want };
}

/* ------------------------------------------------------- facets and filter */

/**
 * Every dimension the screen can break down, drill into and filter by.
 *
 * `of` reads the stored value, which is what a filter compares and what a
 * drill-down link carries; `name` turns that into something to read. A row
 * with nothing for a facet reads as '' and is filtered for with NONE.
 */
export const FACETS = [
  // `wide` marks a dimension that only means something on a screen covering
  // more than one link: on one link's own screen every row would answer the
  // same, so those two panels are left off there. The filter and the CSV
  // still know about them, which is what makes a drill-down from the
  // all-links screen into one link a link rather than a special case.
  { key: 'link', param: 'k', title: 'Link', blank: 'Not recorded', wide: true,
    of: (r) => (r.h && r.w ? r.h + '/' + r.w : ''), name: (v) => v },
  { key: 'domain', param: 'm', title: 'Domain', blank: 'Not recorded', wide: true,
    of: (r) => r.h || '', name: (v) => v },
  { key: 'directory', param: 'r', title: 'Directory', blank: 'No directory', wide: true,
    of: (r) => dirOf(r.w), name: (v) => v },
  { key: 'country', param: 'c', title: 'Country', blank: 'Unknown',
    of: (r) => r.c || '', name: countryName },
  { key: 'place', param: 'y', title: 'City and region', blank: 'Not recorded',
    of: whereFrom, name: (v) => v },
  { key: 'continent', param: 'e', title: 'Continent', blank: 'Unknown',
    of: (r) => r.e || '', name: (v) => CONTINENT_LABELS[v] || v },
  { key: 'channel', param: 'h', title: 'How they arrived', blank: 'Unknown',
    of: (r) => channelOf(r.f), name: (v) => CHANNEL_LABELS[v] || v },
  { key: 'referrer', param: 'f', title: 'Referring site', blank: 'Direct, or kept private',
    of: (r) => r.f || '', name: (v) => v },
  { key: 'network', param: 'n', title: 'Network', blank: 'Not recorded',
    of: (r) => r.n || '', name: (v) => v },
  { key: 'device', param: 'd', title: 'Device', blank: 'Not recorded',
    of: (r) => r.d || '', name: (v) => DEVICE_LABELS[v] || v },
  { key: 'platform', param: 'p', title: 'Operating system', blank: 'Not recorded',
    of: (r) => r.p || '', name: (v) => v },
  { key: 'browser', param: 'b', title: 'Browser', blank: 'Not recorded',
    of: (r) => r.b || '', name: (v) => v },
  { key: 'language', param: 'l', title: 'Language', blank: 'Not recorded',
    of: (r) => r.l || '', name: languageName },
  { key: 'slot', param: 's', title: 'Destination served', blank: 'Main destination',
    of: (r) => r.s || '', name: slotLabel },
  { key: 'edge', param: 'o', title: 'Edge location', blank: 'Unknown',
    of: (r) => r.o || '', name: (v) => v },
  { key: 'visitor', param: 'i', title: 'Visitor', blank: 'Not recorded', sortAs: 'ip',
    of: (r) => r.i || '', name: (v) => v },
  // `not` is derived rather than written out sixteen times: one letter
  // typed twice would silently give two facets the same exclusion
  // parameter, and the screens would start leaving out the wrong rows.
].map((f) => ({ ...f, not: 'x' + f.param }));

export const FACET_BY_KEY = new Map(FACETS.map((f) => [f.key, f]));

/**
 * The directory a shortcut sits in, or '' for one at the top level.
 *
 * Everything before the last slash, so `sales/emea/deck` reads as
 * `sales/emea` rather than as `sales`: a filter that silently widened to
 * the outermost folder would answer a question nobody asked.
 */
export function dirOf(pathLc) {
  const value = String(pathLc || '');
  const cut = value.lastIndexOf('/');
  return cut > 0 ? value.slice(0, cut) : '';
}

/** How a facet value reads on a screen, including the one that is absent. */
export function facetLabel(facet, value) {
  if (value === '' || value === null || value === undefined) return facet.blank;
  return facet.name(value) || value;
}

/** The UTC day an arrival belongs to, as `YYYY-MM-DD`. */
export function dayOf(ts) {
  if (!ts) return '';
  return new Date(ts * 1000).toISOString().slice(0, 10);
}

/** A date on its own, or a date and a time, both read as UTC. */
function validMoment(raw) {
  const value = String(raw || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return value;
  return '';
}

/** The first second a moment covers. */
export function momentStart(value) {
  if (!value) return 0;
  const iso = value.length === 10 ? value + 'T00:00:00Z' : value + ':00Z';
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

/** The last second a moment covers: a bare date means all of that day. */
export function momentEnd(value) {
  if (!value) return 0;
  const iso = value.length === 10 ? value + 'T23:59:59Z' : value + ':59Z';
  const ms = Date.parse(iso);
  return Number.isFinite(ms) ? Math.floor(ms / 1000) : 0;
}

/**
 * The windows a statistics screen offers.
 *
 * `seconds` is how far back a relative window reaches. `days` is how much
 * of the daily counter to draw alongside it - the counters are kept per
 * day and cannot answer anything shorter, so an hour and a day both show
 * the one column, and the screen says so rather than implying otherwise.
 */
export const RANGES = [
  { key: '1h', label: 'Last hour', seconds: 3600, days: 1 },
  { key: '24h', label: 'Last 24 hours', seconds: 86400, days: 1 },
  { key: '7d', label: '7 days', seconds: 7 * 86400, days: 7 },
  { key: '30d', label: '30 days', seconds: 30 * 86400, days: 30 },
  { key: '90d', label: '90 days', seconds: 90 * 86400, days: 90 },
  { key: 'all', label: 'Everything recorded', seconds: 0, days: 30 },
  { key: 'custom', label: 'Custom range', seconds: 0, days: 30 },
];

export const RANGE_BY_KEY = new Map(RANGES.map((r) => [r.key, r]));

/** The default window: everything the records still hold. */
export const DEFAULT_RANGE = 'all';

/** How many values one facet may be narrowed to at once. */
export const MAX_PICKS = 20;

/**
 * How many values one breakdown lists when it is asked for all of them.
 *
 * A breakdown normally shows its biggest few; asking for the rest should
 * not be able to put one row per address on the page, so the full list is
 * still a list with an end to it.
 */
export const FULL_TOP = 200;

export const BOT_MODES = ['all', 'none', 'only'];

/**
 * Read a filter off a query string. Everything is optional, every value is
 * bounded, and anything unrecognised is simply not a filter.
 *
 * A facet name repeated is a list of alternatives rather than a narrowing:
 * `?m=one.example&m=two.example` asks for either domain, which is what lets
 * one screen cover several domains, directories or links at once.
 */
export function parseFilter(params, { now: nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const picks = {};
  const bans = {};
  for (const facet of FACETS) {
    const raw = params
      .getAll(facet.param)
      .map((v) => String(v).slice(0, 120))
      .filter((v) => v !== '');
    // Duplicates are dropped so a link carrying a value twice does not read
    // differently from one carrying it once.
    if (raw.length) picks[facet.key] = [...new Set(raw)].slice(0, MAX_PICKS);

    // The other half of the same question: not these. Several of them are
    // all left out at once, which is the opposite of how several picks
    // read, because "anything but these two" is the only thing it could
    // sensibly mean.
    const out = params
      .getAll(facet.not)
      .map((v) => String(v).slice(0, 120))
      .filter((v) => v !== '');
    if (out.length) bans[facet.key] = [...new Set(out)].slice(0, MAX_PICKS);
  }
  // One typed term, matched against everything the records hold about an
  // arrival - or, when it names a network, against the address alone.
  const q = String(params.get('q') || '').trim().slice(0, 120);
  const net = parseCidr(q);
  const bots = String(params.get('bots') || 'all');
  let from = validMoment(params.get('from'));
  let to = validMoment(params.get('to'));
  // A range typed backwards is a range, not an empty screen.
  if (from && to && momentStart(from) > momentStart(to)) [from, to] = [to, from];

  // A screen from before there were named windows carries only from and to,
  // and still means what it meant: a range somebody chose.
  const asked = String(params.get('win') || '');
  // Before there were named windows the day buttons wrote ?days=; a link
  // somebody kept still means the stretch of time it named.
  const legacy = { 7: '7d', 30: '30d', 90: '90d' }[Number.parseInt(params.get('days'), 10)];
  const win = RANGE_BY_KEY.has(asked)
    ? asked
    : from || to
      ? 'custom'
      : legacy || DEFAULT_RANGE;
  const range = RANGE_BY_KEY.get(win);

  return {
    picks,
    bans,
    q,
    // Both resolved once here, for the reason `since` is: matching a row
    // stays a comparison rather than a parse repeated for every row.
    net,
    needle: net ? '' : q.toLowerCase(),
    bots: BOT_MODES.includes(bots) ? bots : 'all',
    from,
    to,
    win,
    // Resolved once here so that matching a row stays a pure comparison and
    // every row on one screen is measured against the same instant.
    since: range.seconds ? nowSec - range.seconds : win === 'custom' ? momentStart(from) : 0,
    until: win === 'custom' ? momentEnd(to) : 0,
  };
}

/**
 * How many days of the daily counter to draw beside a window.
 *
 * The counters are kept per day, so anything shorter than a day shows the
 * one column. That is a real limit of what is stored rather than a choice,
 * and the screens that use this say so next to the chart.
 */
export function rangeDays(filter, { now: nowSec = Math.floor(Date.now() / 1000) } = {}) {
  const range = RANGE_BY_KEY.get(filter.win) || RANGE_BY_KEY.get(DEFAULT_RANGE);
  if (filter.win !== 'custom' || !filter.since) return range.days;
  const until = filter.until || nowSec;
  return Math.min(90, Math.max(1, Math.ceil((until - filter.since) / 86400)));
}

/** Is this filter asking for anything at all? */
export function filtered(filter) {
  return (
    Object.keys(filter.picks).length > 0 ||
    Object.keys(filter.bans).length > 0 ||
    !!filter.q ||
    filter.bots !== 'all' ||
    !!filter.since ||
    !!filter.until
  );
}

/**
 * An address as a number, with how many bits it is written in.
 *
 * Returns null for anything that is not an address, which is what a
 * pseudonym is: an installation recording hashed addresses answers no
 * question about networks, and says so rather than matching nothing
 * quietly.
 */
function bitsOfV4(text) {
  const parts = String(text).split('.');
  if (parts.length !== 4) return null;
  let value = 0n;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const n = Number(part);
    if (n > 255) return null;
    value = (value << 8n) | BigInt(n);
  }
  return value;
}

function bitsOfV6(text) {
  if (!/^[0-9a-f:.]+$/i.test(text)) return null;
  const halves = String(text).split('::');
  if (halves.length > 2) return null;
  const head = halves[0] === '' ? [] : halves[0].split(':');
  const tail = halves.length === 2 && halves[1] !== '' ? halves[1].split(':') : [];
  // `::ffff:203.0.113.5` writes an address of the older kind in the last
  // two groups, so it is widened into them before anything is counted.
  const groups = tail.length ? tail : head;
  const last = groups[groups.length - 1];
  if (last !== undefined && last.includes('.')) {
    const four = bitsOfV4(last);
    if (four === null) return null;
    groups.splice(groups.length - 1, 1, (four >> 16n).toString(16), (four & 0xffffn).toString(16));
  }
  const missing = 8 - (head.length + tail.length);
  if (halves.length === 2 ? missing < 0 : missing !== 0) return null;
  const all = head.concat(new Array(halves.length === 2 ? missing : 0).fill('0'), tail);
  let value = 0n;
  for (const group of all) {
    if (!/^[0-9a-f]{1,4}$/i.test(group)) return null;
    value = (value << 16n) | BigInt(Number.parseInt(group, 16));
  }
  return value;
}

function ipToBits(text) {
  const value = String(text).includes(':') ? bitsOfV6(text) : bitsOfV4(text);
  return value === null ? null : { value, width: String(text).includes(':') ? 128 : 32 };
}

/**
 * A search term that names a network rather than a word.
 *
 * `203.0.113.0/24` and `2001:db8::/32` are networks. A bare address is
 * not: as a word it already finds itself, and reading it as a network
 * would quietly turn one address into a question about millions.
 */
export function parseCidr(value) {
  const text = String(value || '').trim();
  const slash = text.lastIndexOf('/');
  if (slash < 1) return null;
  const addr = ipToBits(text.slice(0, slash));
  if (!addr) return null;
  const bits = Number.parseInt(text.slice(slash + 1), 10);
  if (!Number.isInteger(bits) || bits < 0 || bits > addr.width) return null;
  if (!/^\d{1,3}$/.test(text.slice(slash + 1))) return null;
  const shift = BigInt(addr.width - bits);
  return { width: addr.width, bits, shift, base: (addr.value >> shift) << shift };
}

/** Does this address sit inside that network? */
export function ipInNet(ip, net) {
  if (!ip || !net) return false;
  const addr = ipToBits(String(ip));
  if (!addr || addr.width !== net.width) return false;
  return ((addr.value >> net.shift) << net.shift) === net.base;
}

/**
 * Everything about one arrival that a typed search can match, lowercased.
 *
 * Both the stored value and the way it reads on screen go in, so `il`
 * finds Israel through the country code and `Israel` finds it through the
 * label, and whoever is typing need not know which of the two is kept.
 * A value that is absent contributes nothing: `-` is how a filter asks
 * for that, and a word should not match the words standing in for it.
 */
export function textOf(row) {
  const parts = [];
  for (const facet of FACETS) {
    const value = facet.of(row) || '';
    if (!value) continue;
    parts.push(value);
    const label = facetLabel(facet, value);
    if (label && label !== value) parts.push(label);
  }
  return parts.join('\n').toLowerCase();
}

/** Does one arrival belong on a filtered screen? */
export function matches(row, filter) {
  if (filter.bots === 'only' && !row.x) return false;
  if (filter.bots === 'none' && row.x) return false;
  // Compared as instants, not as dates, so "the last hour" is an hour.
  if (filter.since && !(row.t >= filter.since)) return false;
  if (filter.until && !(row.t <= filter.until)) return false;
  for (const facet of FACETS) {
    const want = filter.picks[facet.key];
    const not = filter.bans[facet.key];
    if (want === undefined && not === undefined) continue;
    const have = facet.of(row) || '';
    // Several values of one facet are alternatives: any of them will do.
    // NONE stands for the value being absent, so it matches an empty one.
    const is = (v) => (v === NONE ? have === '' : have === v);
    if (want !== undefined && !want.some(is)) return false;
    // Leaving a value out beats asking for it, so a screen carrying both
    // shows nothing rather than quietly ignoring one of the two.
    if (not !== undefined && not.some(is)) return false;
  }
  // Last, because it is the one test that reads the whole row rather than
  // one value of it.
  if (filter.net) return ipInNet(row.i, filter.net);
  if (filter.needle) return textOf(row).includes(filter.needle);
  return true;
}

/* ---------------------------------------------------------------- sorting */

/**
 * The column the arrivals table is ordered by, and which way round.
 *
 * Every column but the first is a facet, so the parameter names the facet
 * rather than the column: `?sort=network` says what it sorts by in the URL
 * as well as on the screen. `when` is not a facet - no breakdown of
 * individual timestamps would tell anyone anything - so it is named here.
 */
export const DEFAULT_SORT = 'when';

/**
 * The way round a column reads when it is first asked for: time newest
 * first, because that is what a log is for, and everything else A to Z.
 */
export function naturalDesc(key) {
  return key === DEFAULT_SORT;
}

export function parseSort(params) {
  const asked = String(params.get('sort') || '');
  const key = asked === DEFAULT_SORT || FACET_BY_KEY.has(asked) ? asked : DEFAULT_SORT;
  const ord = String(params.get('ord') || '');
  return { key, desc: ord === 'desc' ? true : ord === 'asc' ? false : naturalDesc(key) };
}

/** Is this the order the screen has when nobody has asked for one? */
export function defaultSort(sort) {
  return sort.key === DEFAULT_SORT && sort.desc;
}

/**
 * Addresses compared as addresses.
 *
 * Sorted as text, 198.51.100.9 lands after 198.51.100.20 and a visitor
 * column sorted by address answers nothing. A pseudonym or a masked
 * address is not a number at all, so those keep to themselves at the end
 * rather than interleaving with the real ones.
 */
function compareIp(a, b) {
  const x = ipToBits(a);
  const y = ipToBits(b);
  if (!x || !y) return !x && !y ? a.localeCompare(b) : x ? -1 : 1;
  if (x.width !== y.width) return x.width - y.width;
  return x.value < y.value ? -1 : x.value > y.value ? 1 : 0;
}

/**
 * The rows in the order a column asks for, newest first within a tie.
 *
 * Sorting is done on what the reader sees rather than on what is stored,
 * so a country column reads A to Z by name and not by two-letter code.
 * The copy is deliberate: the caller's array is also the one the
 * breakdowns were counted from.
 */
export function sortRows(rows, sort) {
  const out = (rows || []).slice();
  const dir = sort.desc ? -1 : 1;
  const newest = (a, b) => (b.t || 0) - (a.t || 0);
  if (sort.key === DEFAULT_SORT) {
    out.sort((a, b) => dir * ((a.t || 0) - (b.t || 0)) || newest(a, b));
    return out;
  }
  const f = FACET_BY_KEY.get(sort.key);
  if (!f) return out;
  const value = (r) => f.of(r) || '';
  const shown = (r) => facetLabel(f, value(r)).toLowerCase();
  const cmp =
    f.sortAs === 'ip'
      ? (a, b) => compareIp(value(a), value(b))
      : (a, b) => shown(a).localeCompare(shown(b));
  out.sort((a, b) => dir * cmp(a, b) || newest(a, b));
  return out;
}

/* ------------------------------------------------------------ summarising */

/** Count one facet across the rows, biggest first, and keep the top few. */
function tally(rows, facet, { top = 8 } = {}) {
  const counts = new Map();
  for (const row of rows) {
    const value = facet.of(row) || '';
    counts.set(value, (counts.get(value) || 0) + 1);
  }
  const all = [...counts.entries()]
    .map(([value, n]) => ({ value, label: facetLabel(facet, value), n }))
    .sort((a, b) => b.n - a.n || a.label.localeCompare(b.label));
  if (all.length <= top) return all;
  const rest = all.slice(top).reduce((sum, e) => sum + e.n, 0);
  return all.slice(0, top).concat([
    { value: null, label: 'Everything else (' + (all.length - top) + ' more)', n: rest, rest: true },
  ]);
}

/** Arrivals per day, with the quiet days left in so the shape is honest. */
export function byDay(rows) {
  if (!rows.length) return [];
  const counts = new Map();
  for (const row of rows) {
    const day = dayOf(row.t);
    if (day) counts.set(day, (counts.get(day) || 0) + 1);
  }
  const days = [...counts.keys()].sort();
  if (!days.length) return [];
  const out = [];
  const at = new Date(days[0] + 'T00:00:00Z');
  const end = new Date(days[days.length - 1] + 'T00:00:00Z');
  // A long window with one arrival at each end is still a bounded walk: the
  // records themselves cannot outlive the retention period.
  for (let guard = 0; at <= end && guard <= MAX_RETENTION_DAYS + 1; guard++) {
    const day = at.toISOString().slice(0, 10);
    out.push({ day, n: counts.get(day) || 0 });
    at.setUTCDate(at.getUTCDate() + 1);
  }
  return out;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

/** Arrivals by hour of the UTC day, all twenty-four of them. */
export function byHour(rows) {
  const counts = new Array(24).fill(0);
  for (const row of rows) {
    if (!row.t) continue;
    counts[new Date(row.t * 1000).getUTCHours()]++;
  }
  return counts.map((n, hour) => ({
    value: String(hour),
    label: String(hour).padStart(2, '0') + ':00 UTC',
    n,
  }));
}

/** Arrivals by day of the week. */
export function byWeekday(rows) {
  const counts = new Array(7).fill(0);
  for (const row of rows) {
    if (!row.t) continue;
    counts[new Date(row.t * 1000).getUTCDay()]++;
  }
  return counts.map((n, day) => ({ value: String(day), label: WEEKDAYS[day], n }));
}

/** The biggest entry, or null when there is nothing to pick. */
export function busiest(entries) {
  let best = null;
  for (const entry of entries) {
    if (entry.n > 0 && (!best || entry.n > best.n)) best = entry;
  }
  return best;
}

/** Everything the statistics screen shows about a set of arrivals. */
export function summarize(rows, { top = 8, full = [] } = {}) {
  const whole = new Set(full);
  const people = rows.filter((r) => !r.x);
  const seen = new Set();
  for (const row of rows) if (row.i) seen.add(row.i);

  const facets = {};
  for (const facet of FACETS) {
    facets[facet.key] = tally(rows, facet, { top: whole.has(facet.key) ? FULL_TOP : top });
  }

  const days = byDay(rows);
  const hours = byHour(rows);
  const weekdays = byWeekday(rows);

  return {
    total: rows.length,
    people: people.length,
    bots: rows.length - people.length,
    visitors: seen.size,
    // Newest first in, so the oldest row is at the end.
    first: rows.length ? rows[rows.length - 1].t : 0,
    last: rows.length ? rows[0].t : 0,
    facets,
    days,
    hours,
    weekdays,
    busiestDay: busiest(days.map((d) => ({ value: d.day, label: d.day, n: d.n }))),
    busiestHour: busiest(hours),
    busiestWeekday: busiest(weekdays),
  };
}

/* ------------------------------------------------------------------- CSV */

/**
 * One cell, quoted.
 *
 * A cell that starts with `=`, `+`, `-`, `@` or a control character is a
 * formula to Excel and to Sheets, and the contents of these rows come from
 * whoever sent the request - a referring host or a network name is theirs to
 * choose. The leading apostrophe is what both treat as "this is text", and
 * it is how a downloaded file stays a file rather than something the
 * spreadsheet runs.
 */
export function csvCell(value) {
  let out = value === null || value === undefined ? '' : String(value);
  if (/^[=+\-@\t\r]/.test(out)) out = "'" + out;
  return '"' + out.replace(/"/g, '""') + '"';
}

const CSV_COLUMNS = [
  { head: 'When (UTC)', of: (r) => (r.t ? new Date(r.t * 1000).toISOString() : '') },
  { head: 'Unix time', of: (r) => r.t || '' },
  { head: 'Country code', of: (r) => r.c || '' },
  { head: 'Country', of: (r) => countryName(r.c) },
  { head: 'Continent', of: (r) => CONTINENT_LABELS[r.e] || r.e || '' },
  { head: 'City', of: (r) => r.y || '' },
  { head: 'Region', of: (r) => r.g || '' },
  { head: 'Network', of: (r) => r.n || '' },
  { head: 'ASN', of: (r) => r.a || '' },
  { head: 'Edge location', of: (r) => r.o || '' },
  { head: 'How they arrived', of: (r) => CHANNEL_LABELS[channelOf(r.f)] },
  { head: 'Referring site', of: (r) => r.f || '' },
  { head: 'Device', of: (r) => DEVICE_LABELS[r.d] || r.d || '' },
  { head: 'Operating system', of: (r) => r.p || '' },
  { head: 'Browser', of: (r) => r.b || '' },
  { head: 'Language', of: (r) => r.l || '' },
  { head: 'Destination served', of: (r) => slotLabel(r.s) },
  { head: 'Crawler or unfurl', of: (r) => (r.x ? 'yes' : 'no') },
];

const CSV_LINK_COLUMNS = [
  { head: 'Domain', of: (r) => r.h || '' },
  { head: 'Link', of: (r) => r.w || '' },
];

/**
 * The rows as a CSV file.
 *
 * The address column is only there when an address is kept, and the two
 * link columns only when the rows span more than one link - on one link's
 * own export they would repeat the heading of the page in every row.
 */
export function csvOf(rows, { address = false, wide = false } = {}) {
  let columns = wide ? CSV_LINK_COLUMNS.concat(CSV_COLUMNS) : CSV_COLUMNS;
  if (address) columns = columns.concat([{ head: 'Visitor', of: (r) => r.i || '' }]);
  const out = [columns.map((c) => csvCell(c.head)).join(',')];
  for (const row of rows) out.push(columns.map((c) => csvCell(c.of(row))).join(','));
  // A trailing newline: the last row is a row, not the end of the file.
  return out.join('\r\n') + '\r\n';
}

/* ------------------------------------------------------------- forgetting */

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
      // Both copies go, and the second is named by the first: the two keys
      // share their `<invTs>:<rand>` tail precisely so that forgetting a
      // link's arrivals does not leave them legible on the screen that
      // covers every link.
      await Promise.all([cfg.store.delete(key.name), cfg.store.delete(twinOf(key.name, host))]);
      deleted++;
      if (deleted >= limit) return { deleted, more: true };
    }
    cursor = page.cursor;
    if (page.done || !cursor) break;
  }
  return { deleted, more: false };
}

/**
 * `arr:<host>:<invTs>:<rand>` for a given `hit:<host>:<pathLc>:<invTs>:<rand>`.
 *
 * Read off the end rather than by splitting, because a path contains
 * separators of its own and only the last two fields are fixed. A key that
 * does not have them is returned unchanged, so a delete of it is a delete
 * of the row we already have rather than of something else.
 */
export function twinOf(hitKey, host) {
  const parts = String(hitKey).split(':');
  if (parts.length < 4) return hitKey;
  return K.arrival(host, parts[parts.length - 2], parts[parts.length - 1]);
}
