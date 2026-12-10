/**
 * counter.js - counting every arrival, exactly.
 *
 * KV has no compare-and-set. A counter kept there is a read-modify-write,
 * so two arrivals in the same moment both read the same number and both
 * write it back plus one, and one of them is lost: twenty at once were
 * measured to record one. The figure was a floor rather than a count, and
 * every screen that showed it had to say so.
 *
 * A Durable Object removes the race by construction. Requests addressed to
 * one object reach one instance, one at a time, so an increment cannot
 * overlap another increment however many arrive together.
 *
 * One object per link, named after the counter key it owns, and that
 * object is the only writer of the key. It keeps the running record in its
 * own storage and mirrors a snapshot into KV on a short alarm. The mirror
 * is what makes this affordable: a link's own screen reads one counter and
 * can ask the object for the figure as it stands, but the statistics tab
 * reads every link's counter in a single batched KV call, and asking
 * several hundred objects instead would spend the request's whole
 * subrequest budget. The snapshot keeps that read exactly as cheap as it
 * was, at most a second behind.
 *
 * The alarm also keeps the writes inside what KV allows, about one per
 * second per key: a burst of arrivals becomes one write when the alarm
 * comes round rather than one write each, so the busier a link gets the
 * fewer writes per hit it costs.
 *
 * An object seeds itself from whatever the previous approximate counter
 * left in KV the first time it is touched, so turning this on carries the
 * history over rather than starting again from zero.
 */

import { K, Store } from './kv.js';
import { isSafeKey, now } from './util.js';

/** Days of per-day history kept alongside the running total. */
export const CLICK_HISTORY_DAYS = 90;

/** How long arrivals may gather before the snapshot goes out to KV. */
const MIRROR_MS = 1000;

/** Where an object keeps its record, and the key it is responsible for. */
const REC = 'rec';
const KEY = 'key';

/**
 * A Durable Object is addressed by its id rather than by DNS, so the origin
 * on these requests is never resolved. It names a host that cannot exist,
 * to make it plain that nothing is being fetched over the network.
 */
const ORIGIN = 'https://counter.invalid';

/** The UTC day a timestamp falls in, as YYYY-MM-DD. */
export function clickDay(at = now()) {
  return new Date(at * 1000).toISOString().slice(0, 10);
}

/** Keep the window bounded so the record cannot grow without limit. */
export function pruneDays(days, today) {
  const keys = Object.keys(days).sort();
  if (keys.length <= CLICK_HISTORY_DAYS) return days;
  const out = {};
  for (const k of keys.slice(-CLICK_HISTORY_DAYS)) if (isSafeKey(k)) out[k] = days[k];
  if (!(today in out)) out[today] = days[today] || 0;
  return out;
}

/**
 * What one arrival turns a record into. Pure, and shared, so the object and
 * the fallback below cannot drift into counting differently.
 */
export function countOne(rec, at) {
  const today = clickDay(at);
  const days = { ...((rec && rec.days) || {}) };
  days[today] = (days[today] || 0) + 1;
  return { n: ((rec && rec.n) || 0) + 1, at, days: pruneDays(days, today) };
}

/** A usable record, whatever shape the seed in KV turned out to be. */
function tidy(rec) {
  const days = rec && rec.days && typeof rec.days === 'object' ? rec.days : {};
  return {
    n: rec && Number.isFinite(rec.n) ? rec.n : 0,
    at: rec && Number.isFinite(rec.at) ? rec.at : 0,
    days,
  };
}

function json(body, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

/**
 * One link's counter.
 *
 * Three operations, each addressed as a path: `bump` counts an arrival and
 * answers with the record it produced, `read` answers with the record as it
 * stands, and `reset` forgets the link entirely.
 */
export class ClickCounter {
  constructor(state, env) {
    this.state = state;
    this.store = new Store(env.KV);
    // Delivery waits on this, so no request can see an object that has
    // merely not finished reading its own storage yet.
    this.ready = state.blockConcurrencyWhile(async () => {
      this.rec = (await state.storage.get(REC)) || null;
      this.key = (await state.storage.get(KEY)) || '';
    });
  }

  async fetch(request) {
    await this.ready;
    const url = new URL(request.url);
    if (url.pathname === '/reset') return this.reset();

    const asked = url.searchParams.get('key') || '';
    if (!this.key && !asked.startsWith('cnt:')) return json({ error: 'no counter key' }, 400);
    const rec = await this.load(asked);

    if (url.pathname === '/read') return json(rec);
    if (url.pathname !== '/bump') return json({ error: 'no such operation' }, 404);

    this.rec = countOne(rec, now());
    await this.state.storage.put(REC, this.rec);
    await this.mirrorSoon();
    return json(this.rec);
  }

  /**
   * The record, seeding it on the first touch. A KV read that fails is left
   * to throw rather than caught: the caller counts on a best-effort basis
   * and the next arrival tries again, which costs one hit instead of
   * writing a fresh record over the history this link already had.
   */
  async load(asked) {
    if (asked && !this.key) {
      this.key = asked;
      await this.state.storage.put(KEY, asked);
    }
    if (this.rec) return this.rec;
    this.rec = tidy(await this.store.get(this.key));
    await this.state.storage.put(REC, this.rec);
    return this.rec;
  }

  /**
   * Ask for a snapshot, unless one is already due. Leaving a pending alarm
   * alone is what turns a burst into a single write.
   */
  async mirrorSoon() {
    const due = await this.state.storage.getAlarm();
    if (due === null || due === undefined) {
      await this.state.storage.setAlarm(Date.now() + MIRROR_MS);
    }
  }

  /**
   * The snapshot the cheap read paths see. Nothing is caught here: a failed
   * alarm is retried by the runtime, and the object's own figure is safe in
   * its storage either way.
   */
  async alarm() {
    await this.ready;
    if (!this.key || !this.rec) return;
    await this.store.put(this.key, this.rec);
  }

  /**
   * Forget the link. `deleteAll` takes the pending alarm with it, which is
   * the point: an alarm that survived would write the snapshot back over
   * the deleted key a second later.
   */
  async reset() {
    const key = this.key;
    await this.state.storage.deleteAll();
    this.rec = null;
    this.key = '';
    if (key) await this.store.delete(key);
    return json({ ok: true });
  }
}

/**
 * The object that owns a link's counter, or null where the deployment has
 * no binding for them - in which case the caller falls back to counting in
 * KV, the way this did before.
 */
export function counterFor(cfg, host, pathLc) {
  const ns = cfg && cfg.env && cfg.env.COUNTERS;
  if (!ns || typeof ns.idFromName !== 'function') return null;
  const key = K.clicks(host, pathLc);
  // Named after the key, so every colo addresses one object per link and
  // the name says what that object is responsible for.
  return { stub: ns.get(ns.idFromName(key)), key };
}

async function ask(counter, op) {
  const res = await counter.stub.fetch(
    ORIGIN + '/' + op + '?key=' + encodeURIComponent(counter.key)
  );
  if (!res.ok) throw new Error('counter ' + op + ' answered ' + res.status);
  return res.json();
}

/** Count one arrival, and answer with the record it produced. */
export function bumpCounter(counter) {
  return ask(counter, 'bump');
}

/** The record as it stands, rather than as KV last saw it. */
export function readCounter(counter) {
  return ask(counter, 'read');
}

/** Forget a link, counter key and all. */
export function clearCounter(counter) {
  return ask(counter, 'reset');
}
