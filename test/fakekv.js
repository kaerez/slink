import { ClickCounter } from '../counter.js';

/**
 * In-memory stand-in for a Workers KV namespace, good enough for the
 * behaviours this project relies on: JSON values, per-key metadata, prefix
 * listing in lexicographic order, cursors and TTL expiry.
 */
export class FakeKV {
  constructor() {
    this.map = new Map();
    // The stand-in Durable Objects live here too. A test that wants two
    // sessions against one deployment shares the store by assigning this
    // object across harnesses, and the objects have to come with it or the
    // second session would address counters of its own.
    this.objects = new Map();
  }

  _live(key) {
    const rec = this.map.get(key);
    if (!rec) return null;
    if (rec.expires && rec.expires <= Date.now() / 1000) {
      this.map.delete(key);
      return null;
    }
    return rec;
  }

  async get(key, opts) {
    const rec = this._live(key);
    if (!rec) return null;
    const type = typeof opts === 'string' ? opts : opts && opts.type;
    return type === 'json' ? JSON.parse(rec.value) : rec.value;
  }

  async getWithMetadata(key, opts) {
    const rec = this._live(key);
    if (!rec) return { value: null, metadata: null };
    const type = typeof opts === 'string' ? opts : opts && opts.type;
    return {
      value: type === 'json' ? JSON.parse(rec.value) : rec.value,
      metadata: rec.metadata || null,
    };
  }

  async put(key, value, opts = {}) {
    const meta = opts.metadata || null;
    if (meta && JSON.stringify(meta).length > 1024) {
      throw new Error('KV metadata exceeds 1024 bytes: ' + key);
    }
    if (key.length > 512) throw new Error('KV key exceeds 512 bytes: ' + key);
    this.map.set(key, {
      value: String(value),
      metadata: meta,
      expires: opts.expirationTtl ? Date.now() / 1000 + opts.expirationTtl : 0,
    });
  }

  async delete(key) {
    this.map.delete(key);
  }

  async list({ prefix = '', limit = 1000, cursor } = {}) {
    const all = [...this.map.keys()].filter((k) => k.startsWith(prefix) && this._live(k)).sort();
    const start = cursor ? all.indexOf(cursor) + 1 : 0;
    const slice = all.slice(start, start + limit);
    const last = slice[slice.length - 1];
    const complete = start + slice.length >= all.length;
    return {
      keys: slice.map((name) => ({ name, metadata: this.map.get(name).metadata })),
      list_complete: complete,
      cursor: complete ? undefined : last,
    };
  }

  dump(prefix = '') {
    return [...this.map.keys()].filter((k) => k.startsWith(prefix)).sort();
  }
}

/**
 * One Durable Object's storage. Enough of the real interface for what the
 * counter uses: a key-value map and a single alarm.
 */
class FakeDoStorage {
  constructor() {
    this.map = new Map();
    this.alarmAt = null;
  }

  async get(key) {
    return this.map.has(key) ? this.map.get(key) : undefined;
  }

  async put(key, value) {
    this.map.set(key, value);
  }

  async delete(key) {
    return this.map.delete(key);
  }

  /** Takes the pending alarm with it, as the real one does. */
  async deleteAll() {
    this.map.clear();
    this.alarmAt = null;
  }

  async getAlarm() {
    return this.alarmAt;
  }

  async setAlarm(at) {
    this.alarmAt = at;
  }
}

/**
 * In-memory stand-in for a Durable Object namespace holding one class.
 *
 * Two things here are the point rather than scaffolding. Calls to one
 * object are queued, because that single-threadedness is the property the
 * counter is built on, and a fake that let them interleave would pass a
 * test the real thing would too but for no reason. And a due alarm is run
 * as soon as the call that asked for it finishes, rather than a second
 * later, so a test can read the snapshot without waiting - while an object
 * that never asks for one still never writes it.
 */
export class FakeDurableObjects {
  constructor(cls, env) {
    this.cls = cls;
    this.env = env;
    this.objects = env.KV.objects;
  }

  idFromName(name) {
    return { name, toString: () => name };
  }

  get(id) {
    const name = String(id);
    if (!this.objects.has(name)) {
      const storage = new FakeDoStorage();
      const state = { storage, blockConcurrencyWhile: (fn) => fn() };
      this.objects.set(name, {
        storage,
        obj: new this.cls(state, this.env),
        queue: Promise.resolve(),
      });
    }
    const held = this.objects.get(name);
    return {
      fetch: (input, init) => {
        const run = async () => {
          const res = await held.obj.fetch(new Request(input, init));
          if (held.storage.alarmAt !== null) {
            held.storage.alarmAt = null;
            await held.obj.alarm();
          }
          return res;
        };
        const turn = held.queue.then(run, run);
        held.queue = turn.then(
          () => {},
          () => {}
        );
        return turn;
      },
    };
  }
}

export function makeEnv(overrides = {}) {
  const env = {
    KV: new FakeKV(),
    AUTH_SECRET: 'test-secret-value-that-is-long-enough-123456',
    'turnstile-sitekey': '1x00000000000000000000AA',
    'turnstile-secret': '1x0000000000000000000000000000000AA',
    'oauth-secret': 'test-oauth-client-secret',
    ADMIN: 'root@pontera.com',
    DEFAULT_ALLOWED_DOMAINS: 'pontera.com',
    // Mirrors wrangler.toml: dots and +tags are stripped for identity.
    IGNORE_EMAIL_DOT: 'true',
    IGNORE_EMAIL_PLUS: 'true',
    HUB_HOST: 'ptra.dev',
    DOMAINS: 'ptra.cc,ptra.dev',
    MAIL_FROM: 'no-reply@ptra.dev',
    MISSING: 'https://fallback.example/home',
    FOOTER_TEXT: '© Example Inc. All rights reserved',
    ...overrides,
  };
  // Every deployment of this service binds the counters, so the tests do
  // too. Naming COUNTERS in the overrides - as null, say - is how a test
  // asks for the fallback path instead.
  if (!('COUNTERS' in env)) env.COUNTERS = new FakeDurableObjects(ClickCounter, env);
  return env;
}
