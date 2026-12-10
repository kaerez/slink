/**
 * links.js - shortcut records, their indexes and lookup.
 *
 * `lnk:<host>:<pathLc>` is the record; `own:<userId>:<host>:<pathLc>` is the
 * owner index carrying a summary in its KV metadata so "my links" renders
 * without a read per row. Links inside a directory need no extra index: a link
 * under `pub` has a path starting `pub/`, so the `lnk:<host>:pub/` prefix
 * finds them.
 */

import {
  bumpCounter,
  clearCounter,
  CLICK_HISTORY_DAYS,
  clickDay,
  counterFor,
  countOne,
  readCounter,
} from './counter.js';
import { deleteHits } from './hits.js';
import { K } from './kv.js';
import { mergeNames } from './pending.js';
import { REDIRECT_STATUSES } from './domains.js';
import { emptyPreview } from './preview.js';
import { emptyRouting } from './targets.js';
import { now } from './util.js';

export const MAX_DELAY_SECONDS = 60;

export function newLink(host, parsed, target, owner, overrides = {}) {
  const ts = now();
  return {
    host,
    path: parsed.path,
    pathLc: parsed.pathLc,
    target,
    status: 302,
    /** Seconds of countdown. 0 means "use the policy default". */
    delay: 0,
    /** An uploaded image for the centre of the QR code. See qrlogo.js. */
    qrLogo: null,
    /** null inherits the policy; true or false overrides it where allowed. */
    countdown: null,
    showTarget: null,
    /** Optional per-device and per-country destinations. See targets.js. */
    routing: emptyRouting(),
    /** Which destination slots are shown inside a frame rather than
     *  redirected to. One flag per slot; see targets.js for the slots. */
    frame: {},
    /** Encrypted link password, empty when the link is open. See
     *  linkpass.js. */
    password: '',
    /** Optional unfurling card, public domains only. See preview.js. */
    preview: emptyPreview(),
    ownerId: owner ? owner.id : null,
    ownerEmail: owner ? owner.emailNorm : null,
    /** Read-only links may only be changed by administrators. */
    readonly: false,
    enabled: true,
    note: '',
    /** Unix seconds before which the link is not yet live. 0 means now. */
    activeFrom: 0,
    expiresAt: 0,
    createdAt: ts,
    updatedAt: ts,
    createdBy: owner ? owner.emailNorm : null,
    ...overrides,
  };
}

/** Compact summary stored in the owner index metadata (KV caps it at 1 KiB). */
function summary(link) {
  return {
    p: link.path,
    t: String(link.target || '').slice(0, 300),
    s: link.status,
    d: link.delay,
    ro: link.readonly ? 1 : 0,
    en: link.enabled ? 1 : 0,
    u: link.updatedAt,
  };
}

export async function getLink(cfg, host, pathLc, { fresh = true } = {}) {
  if (!pathLc) return null;
  return cfg.store.get(K.link(host, pathLc), { fresh });
}

export async function putLink(cfg, link, { previousOwnerId } = {}) {
  link.updatedAt = now();
  await cfg.store.put(K.link(link.host, link.pathLc), link, { metadata: summary(link) });
  if (previousOwnerId && previousOwnerId !== link.ownerId) {
    await cfg.store.delete(K.owner(previousOwnerId, link.host, link.pathLc));
  }
  if (link.ownerId) {
    await cfg.store.put(K.owner(link.ownerId, link.host, link.pathLc), { p: link.pathLc }, {
      metadata: summary(link),
    });
  }
  return link;
}

export async function deleteLink(cfg, link) {
  await cfg.store.delete(K.link(link.host, link.pathLc));
  if (link.ownerId) await cfg.store.delete(K.owner(link.ownerId, link.host, link.pathLc));
  // The counter's object goes first. It owns the key, and a snapshot
  // still pending would be written back over the delete a second later.
  const counter = counterFor(cfg, link.host, link.pathLc);
  if (counter) {
    try {
      await clearCounter(counter);
    } catch {
      /* the key is deleted below either way */
    }
  }
  await cfg.store.delete(K.clicks(link.host, link.pathLc));
  // The arrivals go with it: a shortcut that no longer exists has no reason
  // to leave a record of who followed it behind. One bounded pass - whatever
  // a very busy link leaves over expires on the retention it was written
  // with, rather than this spending the request's whole budget on deletes.
  await deleteHits(cfg, link.host, link.pathLc);
}

/** One page of links on a host, optionally scoped to a directory prefix. */
export async function listLinks(cfg, host, { dirPathLc = '', cursor, limit = 50, pending } = {}) {
  const prefix = K.linkPrefix(host, dirPathLc ? dirPathLc + '/' : '');
  const page = await cfg.store.listPage(prefix, { cursor, limit });
  const strip = K.linkPrefix(host, '');
  // Only the first page is corrected: a later page is a window into an
  // ordering the correction knows nothing about, and the record someone
  // just wrote is what they are looking at the first page to find.
  // The listing carries a summary of each link in the key's metadata, which
  // saves a read per row. A name the correction adds has none, so those
  // rows come back without one and whatever needs the detail reads the
  // record itself.
  const meta = new Map(page.keys.map((k) => [k.name, k.metadata || null]));
  const names = cursor ? [...meta.keys()] : mergeNames([...meta.keys()], pending);
  await fillMeta(cfg, meta, names);
  return {
    items: names.map((name) => ({
      pathLc: name.slice(strip.length),
      meta: meta.get(name) || null,
      key: name,
    })),
    cursor: page.cursor,
    done: page.done,
  };
}

/**
 * Fill in the summary for names a listing correction supplied, which carry
 * no metadata of their own because they never came from the listing. A
 * handful of reads at most, and it keeps a just-created link from showing
 * up in a list with its destination blank.
 */
async function fillMeta(cfg, meta, names) {
  const missing = names.filter((name) => !meta.has(name));
  if (!missing.length) return;
  const got = await Promise.all(missing.map((name) => cfg.store.getWithMeta(name)));
  missing.forEach((name, i) => meta.set(name, (got[i] && got[i].metadata) || null));
}

/** One page of a user's own links, across every host. */
export async function listOwnedLinks(cfg, userId, { cursor, limit = 50, pending } = {}) {
  const prefix = K.ownerPrefix(userId);
  const page = await cfg.store.listPage(prefix, { cursor, limit });
  const meta = new Map(page.keys.map((k) => [k.name, k.metadata || null]));
  const names = cursor ? [...meta.keys()] : mergeNames([...meta.keys()], pending);
  await fillMeta(cfg, meta, names);
  return {
    items: names.map((name) => {
      const rest = name.slice(prefix.length);
      const sep = rest.indexOf(':');
      return {
        host: rest.slice(0, sep),
        pathLc: rest.slice(sep + 1),
        meta: meta.get(name) || null,
      };
    }),
    cursor: page.cursor,
    done: page.done,
  };
}

/** Hydrate index rows into full records. */
export async function hydrate(cfg, host, rows) {
  const keys = rows.map((r) => K.link(r.host || host, r.pathLc));
  const records = await cfg.store.getMany(keys);
  return records.filter(Boolean);
}

/** Has the link passed its expiry? */
export function isExpired(link, at = now()) {
  return !!(link && link.expiresAt && link.expiresAt > 0 && link.expiresAt <= at);
}

/** Is the link scheduled to start later than now? */
export function isPending(link, at = now()) {
  return !!(link && link.activeFrom && link.activeFrom > 0 && link.activeFrom > at);
}

/** Is the link servable right now? */
export function isServable(link, at = now()) {
  return !!link && link.enabled !== false && !isExpired(link, at) && !isPending(link, at);
}

/** Clamp a redirect status to the supported set. */
export function clampStatus(value, fallback = 302) {
  const n = Number.parseInt(value, 10);
  return REDIRECT_STATUSES.includes(n) ? n : fallback;
}

/** Clamp an interstitial delay in seconds. */
export function clampDelay(value, fallback = 0) {
  const n = Number.parseInt(value, 10);
  if (!Number.isFinite(n) || n < 0) return fallback;
  return Math.min(MAX_DELAY_SECONDS, n);
}

/**
 * Click counting.
 *
 * The arithmetic lives in counter.js, which runs it inside a Durable
 * Object: one object per link, reached one request at a time, so arrivals
 * landing in the same moment are all counted instead of overwriting one
 * another. The object mirrors its record into the same KV key this used to
 * write, which is what keeps the screens that read many counters at once
 * as cheap as they were.
 *
 * Failures are swallowed on purpose: a counter must never break a redirect.
 */
export async function bumpClicks(cfg, host, pathLc) {
  try {
    const counter = counterFor(cfg, host, pathLc);
    if (counter) {
      await bumpCounter(counter);
      return;
    }
    // No binding configured. This is the read-modify-write the object
    // replaced, kept so that such a deployment still counts - and still
    // undercounts, since KV has no compare-and-set.
    const key = K.clicks(host, pathLc);
    const cur = (await cfg.store.get(key, { fresh: false })) || { n: 0 };
    await cfg.store.put(key, countOne(cur, now()));
  } catch {
    /* counting is best effort */
  }
}

/**
 * One link's record. A single link is a single object, so this asks it for
 * the figure as it stands rather than reading the snapshot, which can be a
 * second behind. The snapshot is the fallback, and is what the screens
 * covering many links read instead.
 */
async function clickRecord(cfg, host, pathLc) {
  const counter = counterFor(cfg, host, pathLc);
  if (counter) {
    try {
      return await readCounter(counter);
    } catch {
      /* fall through to the snapshot rather than show nothing */
    }
  }
  return (await cfg.store.get(K.clicks(host, pathLc), { fresh: false })) || {};
}

export async function readClicks(cfg, host, pathLc) {
  const rec = await clickRecord(cfg, host, pathLc);
  return rec && rec.n ? rec.n : 0;
}

export async function readClickHistory(cfg, host, pathLc, { days = 30 } = {}) {
  const rec = await clickRecord(cfg, host, pathLc);
  const stored = rec.days || {};
  const span = Math.max(1, Math.min(days, CLICK_HISTORY_DAYS));
  const out = [];
  const startOfToday = Math.floor(now() / 86400) * 86400;
  for (let i = span - 1; i >= 0; i--) {
    const day = clickDay(startOfToday - i * 86400);
    out.push({ day, n: stored[day] || 0 });
  }
  return { total: rec.n || 0, lastAt: rec.at || 0, series: out };
}
