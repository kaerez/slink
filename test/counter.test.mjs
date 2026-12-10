/**
 * Counting every arrival.
 *
 * The counter used to be a read-modify-write on one KV key, and KV has no
 * compare-and-set: arrivals landing in the same moment read the same number
 * and wrote it back plus one, so all but one of them were lost. The figure
 * was a floor rather than a count, and the screens said so.
 *
 * It is a Durable Object now - one per link, reached one request at a time.
 * The thing worth asserting is therefore not that counting works but that
 * it works under exactly the condition that used to break it, so the first
 * section fires a burst at one link and the second fires the same burst at
 * the fallback to show what the object is for.
 *
 * The rest is what makes that affordable and safe to deploy: the snapshot
 * in KV that the screens covering many links still read, the history an
 * object inherits from the counter it replaces, and the object going away
 * with the link rather than writing itself back over the delete.
 */
import { Harness } from './harness.js';
import { FakeDurableObjects, makeEnv } from './fakekv.js';
import { clickTotals } from '../admin-stats.js';
import { ClickCounter, CLICK_HISTORY_DAYS, clickDay, counterFor, countOne } from '../counter.js';
import { bumpClicks, deleteLink, readClickHistory, readClicks } from '../links.js';
import { K, Store } from '../kv.js';

let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) { passed++; return; }
  failed++;
  console.log('  FAIL: ' + name + (extra ? ' -- ' + extra : ''));
}
function section(n) { console.log('\n' + n); }

/** A context with nothing in it but what counting actually touches. */
function world(overrides) {
  const env = makeEnv(overrides);
  return { env, store: new Store(env.KV) };
}

/** `n` arrivals at one link, all in flight at once. */
const burst = (cfg, path, n) =>
  Promise.all(Array.from({ length: n }, () => bumpClicks(cfg, 'ptra.cc', path)));

/** What KV holds for a link, which is the snapshot and not the object. */
const snapshot = (cfg, path) => cfg.store.get(K.clicks('ptra.cc', path));

/* ------------------------------------------- the race that used to be lost */
section('arrivals at the same moment are all counted');
{
  const cfg = world();
  await burst(cfg, 'deploy', 20);

  ok('twenty at once are twenty', (await readClicks(cfg, 'ptra.cc', 'deploy')) === 20,
     String(await readClicks(cfg, 'ptra.cc', 'deploy')));

  const history = await readClickHistory(cfg, 'ptra.cc', 'deploy', { days: 2 });
  ok('and the day they landed on agrees with the total',
     history.series[history.series.length - 1].n === 20,
     JSON.stringify(history.series));
  ok('the last one is recorded', history.lastAt > 0, String(history.lastAt));

  // Three more bursts, to be sure the second and later touches of an object
  // that already holds a record count the same way the first did.
  await burst(cfg, 'deploy', 7);
  await burst(cfg, 'deploy', 7);
  await burst(cfg, 'deploy', 6);
  ok('and a link that keeps being followed keeps every hit',
     (await readClicks(cfg, 'ptra.cc', 'deploy')) === 40,
     String(await readClicks(cfg, 'ptra.cc', 'deploy')));

  ok('two links do not share a counter',
     (await readClicks(cfg, 'ptra.cc', 'other')) === 0);
}

/* ----------------------------------------------- what the object is for */
section('the same burst without one, which is what this replaced');
{
  // `COUNTERS: null` is a deployment with no binding: the read-modify-write
  // in KV that the object took over from.
  const cfg = world({ COUNTERS: null });
  await burst(cfg, 'deploy', 20);
  const lost = await readClicks(cfg, 'ptra.cc', 'deploy');
  ok('twenty at once overwrite one another and come back as fewer',
     lost > 0 && lost < 20, String(lost));

  // It is not broken, only racy: arrivals that do not overlap all land, and
  // a deployment without the binding still counts rather than failing.
  const steady = world({ COUNTERS: null });
  for (let i = 0; i < 20; i++) await bumpClicks(steady, 'ptra.cc', 'steady');
  ok('one at a time, the fallback still counts them all',
     (await readClicks(steady, 'ptra.cc', 'steady')) === 20,
     String(await readClicks(steady, 'ptra.cc', 'steady')));
}

/* --------------------------------------------- the snapshot the tab reads */
section('the screens that read many counters at once still read KV');
{
  const cfg = world();
  await burst(cfg, 'deploy', 12);
  await burst(cfg, 'oncall', 5);

  const mirrored = await snapshot(cfg, 'deploy');
  ok('the object wrote its record to the key the rest of the service reads',
     mirrored && mirrored.n === 12, JSON.stringify(mirrored));
  ok('under the key that names the link',
     K.clicks('ptra.cc', 'deploy') === 'cnt:ptra.cc:deploy');

  const totals = await clickTotals(
    cfg,
    [{ host: 'ptra.cc', pathLc: 'deploy' }, { host: 'ptra.cc', pathLc: 'oncall' }, { host: 'ptra.cc', pathLc: 'never' }],
    { days: 7 }
  );
  ok('so the leaderboard adds up without asking a single object',
     totals.total === 17, String(totals.total));
  ok('and still leaves out a link nobody followed',
     !totals.top.some((t) => t.pathLc === 'never'), JSON.stringify(totals.top));
}

/* -------------------------------------------------- deploying over history */
section('an object inherits the count it finds');
{
  const cfg = world();
  // What the approximate counter left behind on a link that has been live
  // for a while: a total, and buckets from days before this was deployed.
  const old = clickDay(Math.floor(Date.now() / 1000) - 3 * 86400);
  await cfg.store.put(K.clicks('ptra.cc', 'veteran'), {
    n: 41,
    at: Math.floor(Date.now() / 1000) - 3 * 86400,
    days: { [old]: 41 },
  });

  await bumpClicks(cfg, 'ptra.cc', 'veteran');
  ok('the first arrival after the change adds to what was there',
     (await readClicks(cfg, 'ptra.cc', 'veteran')) === 42,
     String(await readClicks(cfg, 'ptra.cc', 'veteran')));

  const history = await readClickHistory(cfg, 'ptra.cc', 'veteran', { days: 7 });
  ok('and the days before it are still in the chart',
     history.series.some((d) => d.day === old && d.n === 41),
     JSON.stringify(history.series));

  // The seed is read once. A later KV write by anything else is ignored,
  // which is the point of the object being the only writer of the key.
  await cfg.store.put(K.clicks('ptra.cc', 'veteran'), { n: 9999, at: 0, days: {} });
  await bumpClicks(cfg, 'ptra.cc', 'veteran');
  ok('after which the object is the only thing that decides the figure',
     (await readClicks(cfg, 'ptra.cc', 'veteran')) === 43,
     String(await readClicks(cfg, 'ptra.cc', 'veteran')));
}

/* ------------------------------------------------- forgetting a link */
section('deleting a link takes its counter with it');
{
  const cfg = world();
  await burst(cfg, 'retired', 6);
  ok('there is something to forget', (await readClicks(cfg, 'ptra.cc', 'retired')) === 6);

  await deleteLink(cfg, { host: 'ptra.cc', pathLc: 'retired' });
  ok('the key is gone', (await snapshot(cfg, 'retired')) === null,
     JSON.stringify(await snapshot(cfg, 'retired')));
  ok('and so is the object behind it',
     (await readClicks(cfg, 'ptra.cc', 'retired')) === 0,
     String(await readClicks(cfg, 'ptra.cc', 'retired')));

  // The snapshot is written on an alarm, so an object that survived the
  // delete would put the old figure back a moment later.
  await bumpClicks(cfg, 'ptra.cc', 'retired');
  ok('a link made again at the same path starts from nothing',
     (await readClicks(cfg, 'ptra.cc', 'retired')) === 1,
     String(await readClicks(cfg, 'ptra.cc', 'retired')));
}

/* ------------------------------------------------- the record stays small */
section('the history is bounded however long a link lives');
{
  const today = clickDay();
  let rec = { n: 0, at: 0, days: {} };
  const start = Math.floor(Date.now() / 1000) - 400 * 86400;
  for (let i = 0; i < 400; i++) rec.days[clickDay(start + i * 86400)] = 1;
  rec = countOne(rec, Math.floor(Date.now() / 1000));

  const kept = Object.keys(rec.days);
  ok('an old record is trimmed to the window it keeps',
     kept.length <= CLICK_HISTORY_DAYS + 1, String(kept.length));
  ok('today is one of the days it keeps', kept.includes(today), kept.slice(-3).join(','));
  ok('and the oldest day went', !kept.includes(clickDay(start)), kept[0]);
  ok('counting one arrival adds exactly one', rec.n === 1, String(rec.n));
}

/* ------------------------------------------ the object answers carefully */
section('an object only does the three things it is asked for');
{
  const cfg = world();
  const counter = counterFor(cfg, 'ptra.cc', 'careful');
  ok('there is an object to address', !!counter);

  const unknown = await counter.stub.fetch('https://counter.invalid/drop?key=' + counter.key);
  ok('an operation it does not have is refused', unknown.status === 404, String(unknown.status));

  const nameless = counterFor(cfg, 'ptra.cc', 'nameless');
  const bare = await nameless.stub.fetch('https://counter.invalid/bump');
  ok('and an object that has never been told which key it owns will not guess',
     bare.status === 400, String(bare.status));

  await bumpClicks(cfg, 'ptra.cc', 'careful');
  const read = await counter.stub.fetch('https://counter.invalid/read?key=' + counter.key);
  ok('reading does not count', read.status === 200 && (await read.json()).n === 1);
  ok('still one', (await readClicks(cfg, 'ptra.cc', 'careful')) === 1);
}

/* ------------------------------------------- an object outliving a request */
section('a counter survives the instance that was holding it');
{
  // A Durable Object is evicted when it goes quiet and built again from its
  // own storage on the next request; nothing may be lost in between.
  const cfg = world();
  await burst(cfg, 'longlived', 4);
  const held = cfg.env.KV.objects.get(K.clicks('ptra.cc', 'longlived'));
  held.obj = new ClickCounter({ storage: held.storage, blockConcurrencyWhile: (fn) => fn() }, cfg.env);

  ok('what it had counted is read back from its storage',
     (await readClicks(cfg, 'ptra.cc', 'longlived')) === 4,
     String(await readClicks(cfg, 'ptra.cc', 'longlived')));
  await bumpClicks(cfg, 'ptra.cc', 'longlived');
  ok('and counting carries on from there',
     (await readClicks(cfg, 'ptra.cc', 'longlived')) === 5,
     String(await readClicks(cfg, 'ptra.cc', 'longlived')));
}

/* ------------------------------------------------- what a person is shown */
section('a figure nobody has to hedge');
{
  const root = new Harness();
  await root.signIn('root@pontera.com');
  const newPage = await (await root.req('https://ptra.dev/admin/links/new')).text();
  await root.req('https://ptra.dev/admin/links/new', {
    form: {
      _csrf: Harness.csrf(newPage),
      host: 'ptra.cc',
      dir: 'ptra.cc/',
      status: '302',
      path: 'launch',
      target: 'https://example.com/launch',
    },
  });

  // Twelve arrivals through the real redirect path rather than through
  // bumpClicks, so what the screens below show was counted the way a
  // visitor causes it to be. The race itself is the first section's job.
  const hits = await Promise.all(
    Array.from({ length: 12 }, () => root.req('https://ptra.cc/launch'))
  );
  ok('each one is redirected', hits.every((r) => r.status === 302),
     hits.map((r) => r.status).join(','));

  const page = await (await root.req(
    'https://ptra.dev/admin/links/edit?host=ptra.cc&path=launch'
  )).text();
  ok('the link says how many followed it', page.includes('12 hits'), 'no count');
  ok('without calling the number a floor', !page.includes('or more'), 'still hedging');
  ok('and without explaining that arrivals overwrite one another',
     !page.includes('overwrite') && !page.includes('Counted approximately'), 'note still there');

  const stats = await (await root.req(
    'https://ptra.dev/admin/links/stats?host=ptra.cc&path=launch'
  )).text();
  ok('the link’s own statistics agree', stats.includes('12 in total'), 'no total');
  ok('and do not hedge either', !stats.includes('or more'), 'still hedging');

  const tab = await (await root.req('https://ptra.dev/admin/stats')).text();
  ok('nor does the tab covering every link', !tab.includes('or more'), 'still hedging');
  ok('which counts the same twelve', tab.includes('12 in total across'), 'wrong total');
  root.restore();
}

/* ------------------------------------------------- the deployment itself */
section('the binding is declared where the runtime looks for it');
{
  const { readFileSync } = await import('node:fs');
  const toml = readFileSync(new URL('../wrangler.toml', import.meta.url), 'utf8');
  ok('the worker binds a durable object namespace',
     /\[\[durable_objects\.bindings\]\][\s\S]*?name = "COUNTERS"/.test(toml), 'no binding');
  ok('to the class the counter exports',
     /class_name = "ClickCounter"/.test(toml), 'no class');
  ok('and a migration creates it, on the storage every plan has',
     /new_sqlite_classes = \["ClickCounter"\]/.test(toml), 'no migration');

  const entry = readFileSync(new URL('../index.js', import.meta.url), 'utf8');
  ok('the entry module re-exports the class, which is where it is looked up',
     entry.includes("export { ClickCounter } from './counter.js';"), 'not exported');

  // The stand-in only stands in if it is the same shape as the thing it
  // replaces, so the suite is worth nothing if this drifts.
  const ns = new FakeDurableObjects(ClickCounter, makeEnv({ COUNTERS: null }));
  ok('and a namespace is addressed by name', typeof ns.idFromName === 'function');
  ok('one name, one object', String(ns.idFromName('a')) === String(ns.idFromName('a')));
}

console.log(`\nexact counting: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
