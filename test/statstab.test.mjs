/**
 * The statistics tab: everything at once, rather than one link at a time.
 *
 * Three things are being checked, and the third is the one that matters
 * most. The screen has to answer the questions a short-link service is
 * asked - which links are working, who followed them, from where, through
 * what. It has to say which of its numbers are counters (a floor) and which
 * are arrival records (a bounded window), because they are not the same
 * kind of fact. And it must never show one person another person's
 * arrivals: the window is read per domain and narrowed by permission
 * afterwards, which is exactly the sort of filtering that is easy to get
 * right once and lose later.
 */
import { Harness } from './harness.js';
import { byDirectory, clickTotals } from '../admin-stats.js';
import { csvOf, listArrivals, twinOf } from '../hits.js';
import { K } from '../kv.js';

let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) { passed++; return; }
  failed++;
  console.log('  FAIL: ' + name + (extra ? ' -- ' + extra : ''));
}
function section(n) { console.log('\n' + n); }

/** A second signed-in person sharing one store with the first. */
function peer(base) {
  const p = new Harness();
  p.env.KV = base.env.KV;
  p.env.EMAIL = base.env.EMAIL;
  p.mail = base.mail;
  return p;
}

/* ------------------------------------------------------------- the parts */
section('the pieces the screen is built from');
{
  ok('a hit key names its twin',
     twinOf('hit:ptra.cc:a/b:0000000123:xyzabc', 'ptra.cc') === 'arr:ptra.cc:0000000123:xyzabc',
     twinOf('hit:ptra.cc:a/b:0000000123:xyzabc', 'ptra.cc'));
  ok('even when the path has separators in it',
     twinOf('hit:ptra.cc:a:b:c:0000000123:xyzabc', 'ptra.cc') ===
       'arr:ptra.cc:0000000123:xyzabc');
  ok('and a key that is not one is left alone',
     twinOf('nonsense', 'ptra.cc') === 'nonsense');

  const top = [
    { host: 'ptra.cc', pathLc: 'eng/deploy', n: 10 },
    { host: 'ptra.cc', pathLc: 'eng/oncall', n: 4 },
    { host: 'ptra.cc', pathLc: 'sales/deck', n: 7 },
    { host: 'ptra.cc', pathLc: 'loose', n: 2 },
  ];
  const dirs = byDirectory(top);
  ok('clicks group by the directory a link sits in',
     dirs[0].label === 'ptra.cc/eng' && dirs[0].n === 14, JSON.stringify(dirs));
  ok('a link at the root is its own group',
     dirs.some((d) => d.label.includes('no directory') && d.n === 2), JSON.stringify(dirs));
  ok('and the busiest directory comes first', dirs[1].label === 'ptra.cc/sales');

  const wide = csvOf([{ t: 100, h: 'ptra.cc', w: 'eng/deploy', c: 'US' }], { wide: true });
  ok('a cross-link export names the link in every row',
     wide.split('\r\n')[0].startsWith('"Domain","Link","When (UTC)"'), wide.split('\r\n')[0]);
  ok('and carries the value', wide.includes('"eng/deploy"'), wide);
  const narrow = csvOf([{ t: 100, c: 'US' }]);
  ok("one link's own export does not repeat its own name",
     !narrow.includes('"Domain"'), narrow.split('\r\n')[0]);

  // The whole design rests on the row riding in the key's metadata, which
  // KV caps at 1024 bytes. The per-domain copy carries a host and a path on
  // top of everything the per-link copy holds, so the worst case is worth
  // measuring rather than assuming.
  const worst = {
    t: 1764300000, c: 'US', e: 'NA', y: 'X'.repeat(60), g: 'Y'.repeat(60),
    n: 'Z'.repeat(60), a: 4294967295, o: 'IAD', s: 'mobileAndroid',
    d: 'tabletAndroid', p: 'ChromeOS', b: 'Chrome', l: 'pt-br',
    f: 'very-long-subdomain.example.co.uk',
    i: 'ffff:ffff:ffff:ffff:ffff:ffff:ffff:ffff', k: 'full', x: 1,
    h: 'a'.repeat(63) + '.' + 'b'.repeat(63) + '.com',
    w: 'p'.repeat(255),
  };
  const bytes = new TextEncoder().encode(JSON.stringify(worst)).length;
  ok('the widest possible record still fits in a key\'s metadata',
     bytes < 1024, bytes + ' bytes');
}

/* --------------------------------------------------------------- the page */
const root = new Harness();
await root.signIn('root@pontera.com');

async function setSettings(extra) {
  const page = await (await root.req('https://ptra.dev/admin/settings')).text();
  const form = { _csrf: Harness.csrfFor(page, '/admin/settings') };
  for (const m of page.matchAll(/<input[^>]*name="([^"]+)"[^>]*value="([^"]*)"[^>]*>/g)) {
    if (m[1] === '_csrf') continue;
    if (/type="checkbox"/.test(m[0]) && !/\schecked/.test(m[0])) continue;
    form[m[1]] = m[2];
  }
  for (const m of page.matchAll(/<select[^>]*name="([^"]+)"[\s\S]*?<\/select>/g)) {
    const sel = m[0].match(/<option value="([^"]*)"[^>]*selected/);
    if (sel) form[m[1]] = sel[1];
  }
  return root.req('https://ptra.dev/admin/settings', { form: { ...form, ...extra } });
}

const mkLink = async (who, form) =>
  who.req('https://ptra.dev/admin/links/new', {
    form: {
      _csrf: Harness.csrf(await (await who.req('https://ptra.dev/admin/links/new')).text()),
      host: 'ptra.cc',
      dir: 'ptra.cc/',
      status: '302',
      ...form,
    },
  });

const tabAt = async (who, query = '') =>
  (await who.req('https://ptra.dev/admin/stats' + query)).text();

section('the tab is there, and says what it can say');
{
  const overview = await (await root.req('https://ptra.dev/admin')).text();
  ok('the navigation offers it', overview.includes('href="/admin/stats"'), 'no tab');

  const page = await tabAt(root);
  ok('it stands on its own', page.includes('<h1>Statistics</h1>'), 'no heading');
  ok('the counters are there before anything is recorded',
     page.includes('How often they are followed'));
  ok('and it says what a counter is worth',
     page.includes('floor rather than an exact count'));
  ok('arrival records are off, and it says so rather than showing nothing',
     page.includes('switched off'), 'no explanation');
  ok('so there is no table to read', !page.includes('<h2>Arrivals</h2>'));
}

section('the leaderboard counts what the counters know');
{
  await mkLink(root, { path: 'deploy', dir: 'ptra.cc/', target: 'https://example.com/deploy' });
  await mkLink(root, { path: 'oncall', target: 'https://example.com/oncall' });
  await mkLink(root, { path: 'never', target: 'https://example.com/never' });

  for (let i = 0; i < 3; i++) await root.req('https://ptra.cc/deploy');
  await root.req('https://ptra.cc/oncall');

  const page = await tabAt(root);
  ok('the busiest link is named', page.includes('ptra.cc/deploy'), 'no leaderboard');
  ok('a quieter one is there too', page.includes('ptra.cc/oncall'));
  ok('a link nobody followed is counted, not listed',
     page.includes('Links with a click') && page.includes('with none'));
  ok('every bar opens that link',
     page.includes('/admin/links/stats?host=ptra.cc&amp;path=deploy'), 'no way through');
  ok('the window can be resized', page.includes('7 days') && page.includes('90 days'));
}

section('who followed them, once the records are on');
{
  await setSettings({
    hitLogEnabled: '1',
    hitRetentionDays: '14',
    hitIp: 'hashed',
    hitReferrer: '1',
    hitClient: '1',
  });

  const CHROME =
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';
  const SAFARI =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';

  await root.req('https://ptra.cc/deploy', {
    country: 'IL',
    cf: { continent: 'AS', city: 'Tel Aviv', asOrganization: 'Example Telecom', colo: 'TLV' },
    headers: {
      'User-Agent': SAFARI,
      Referer: 'https://news.example/story/1',
      'Accept-Language': 'he-IL,he;q=0.9',
    },
  });
  await root.req('https://ptra.cc/oncall', {
    country: 'US',
    cf: { continent: 'NA', city: 'Boston', asOrganization: 'Example Cable', colo: 'BOS' },
    headers: {
      'User-Agent': CHROME,
      Referer: 'https://www.google.com/search?q=x',
      'Accept-Language': 'en-US,en;q=0.9',
    },
  });
  await root.req('https://ptra.cc/oncall', {
    country: 'GB',
    headers: { 'User-Agent': 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)' },
  });

  const wide = root.env.KV.dump('arr:ptra.cc:');
  ok('each arrival is indexed by domain as well as by link',
     wide.length === 3, String(wide.length));
  const meta = root.env.KV.map.get(wide[0]).metadata;
  ok('and that copy knows which link it belongs to',
     meta.h === 'ptra.cc' && typeof meta.w === 'string' && meta.w.length > 0,
     JSON.stringify(meta));

  const page = await tabAt(root);
  ok('the arrivals are summarised', page.includes('<h2>At a glance</h2>'));
  ok('across more than one link', page.includes('Links followed'));
  ok('the links themselves are a breakdown',
     page.includes('<h2>Which link they followed</h2>'));
  ok('so is where they came from',
     page.includes('Where they came from') && page.includes('Israel'));
  ok('how they got there', page.includes('How they got here') && page.includes('Search'));
  ok('and what they were holding',
     page.includes('Operating system') && page.includes('Windows') && page.includes('iOS'));
  ok('crawlers are counted apart from people', page.includes('Likely people'));
  ok('the table names the link each arrival was on',
     page.includes('<th>Link</th>'), 'no link column');
  ok('and the hour and weekday shapes are drawn',
     page.includes('Hour of the day') && page.includes('Day of the week'));
}

section('narrowing it, and saying what it is narrowed to');
{
  const byCountry = await tabAt(root, '?c=IL');
  ok('a country filter is a query string', byCountry.includes('Arrivals shown'));
  ok('and shows as a chip that removes itself', byCountry.includes('class="chips"'));
  ok('one arrival survives it', byCountry.includes('Tel Aviv'), 'the wrong rows survived');
  ok('and the others do not', !byCountry.includes('Boston'), 'a filtered row stayed');

  const byLink = await tabAt(root, '?k=' + encodeURIComponent('ptra.cc/oncall'));
  ok('the screen narrows to one link', byLink.includes('Arrivals shown'));
  ok('and that link is what it says it is', byLink.includes('ptra.cc/oncall'));
  ok('while a drill-down out of it exists', byLink.includes('k='), 'no way back');

  const people = await tabAt(root, '?bots=none');
  ok('crawlers can be left out', people.includes('People only'), 'no chip for it');
  const bots = await tabAt(root, '?bots=only');
  ok('or asked for on their own', bots.includes('Crawlers only'));

  const nothing = await tabAt(root, '?c=ZZ');
  ok('a filter that matches nothing says so rather than lying',
     nothing.includes('<tbody></tbody>'), 'rows survived a filter that matches nothing');

  const cleared = await tabAt(root, '?c=IL&days=7');
  ok('clearing keeps what chose the screen', cleared.includes('days=7'), 'the window was lost');
}

section('an export is the screen, not a second question');
{
  const res = await root.req('https://ptra.dev/admin/stats.csv?c=IL');
  ok('it downloads', res.headers.get('Content-Type').includes('text/csv'));
  ok('as a file', (res.headers.get('Content-Disposition') || '').includes('attachment'));
  const body = await res.text();
  const lines = body.trim().split('\r\n');
  ok('with a heading and the filtered rows', lines.length === 2, String(lines.length));
  ok('and it names the link', lines[0].startsWith('"Domain","Link"'), lines[0]);
  ok('the filter applied to the file too', body.includes('"IL"') && !body.includes('"Boston"'));
}

section('nobody sees another person\'s arrivals');
{
  const them = peer(root);
  await them.signIn('peer@pontera.com');
  await mkLink(them, { path: 'theirs', target: 'https://example.com/theirs' });
  await them.req('https://ptra.cc/theirs', { country: 'FR' });

  const mine = await tabAt(them);
  ok('their own link is there', mine.includes('ptra.cc/theirs'), 'their own link is missing');
  ok('somebody else\'s is not', !mine.includes('ptra.cc/deploy'), 'another owner\'s link leaked');
  ok('and neither are its arrivals', !mine.includes('Tel Aviv'), 'another owner\'s arrival leaked');
  ok('the screen says the window is bigger than what it showed',
     mine.includes('most recent read'), 'no account of what was left out');

  const theirCsv = await (await them.req('https://ptra.dev/admin/stats.csv')).text();
  ok('the export obeys the same narrowing',
     !theirCsv.includes('Tel Aviv'), 'the export reached past the screen');

  const asked = await tabAt(them, '?scope=all');
  ok('asking for everything does not grant it',
     !asked.includes('ptra.cc/deploy'), 'scope=all was honoured for a non-administrator');

  const admin = await tabAt(root, '?scope=all');
  ok('while an administrator may ask',
     admin.includes('ptra.cc/theirs') && admin.includes('ptra.cc/deploy'),
     'an administrator could not see every link');
}

section('deleting a link\'s records deletes both copies');
{
  const before = root.env.KV.dump('arr:ptra.cc:').length;
  const page = await (
    await root.req('https://ptra.dev/admin/links/stats?host=ptra.cc&path=deploy')
  ).text();
  await root.req('https://ptra.dev/admin/links/stats/clear', {
    form: {
      _csrf: Harness.csrfFor(page, '/admin/links/stats/clear'),
      host: 'ptra.cc',
      path: 'deploy',
    },
  });

  ok('the link\'s own records are gone',
     root.env.KV.dump('hit:ptra.cc:deploy:').length === 0);
  const after = root.env.KV.dump('arr:ptra.cc:').length;
  ok('and so is its row on the screen that covers every link',
     after === before - 1, before + ' -> ' + after);
  const tab = await tabAt(root, '?scope=all');
  ok('which is to say it is no longer readable there',
     !tab.includes('Tel Aviv'), 'a deleted arrival was still legible');
}

section('the store is asked once per domain, not once per link');
{
  const env = root.env;
  let lists = 0;
  const realList = env.KV.list.bind(env.KV);
  env.KV.list = (opts) => {
    if (String(opts.prefix || '').startsWith('arr:')) lists++;
    return realList(opts);
  };
  const cfg = { store: new (await import('../kv.js')).Store(env.KV) };
  const got = await listArrivals(cfg, ['ptra.cc', 'ptra.dev']);
  env.KV.list = realList;
  ok('two domains, two listings', lists === 2, String(lists));
  ok('and the rows come back newest first',
     got.rows.every((r, i) => i === 0 || got.rows[i - 1].t >= r.t), 'out of order');

  const kept = await listArrivals(cfg, ['ptra.cc'], { keep: (r) => r.c === 'FR' });
  ok('a keep narrows the rows', kept.rows.every((r) => r.c === 'FR'), 'keep was ignored');
  ok('while still saying how many it looked at',
     kept.scanned >= kept.rows.length, String(kept.scanned));
}

section('the counters are read in one pass');
{
  const cfg = { store: new (await import('../kv.js')).Store(root.env.KV) };
  const links = [
    { host: 'ptra.cc', pathLc: 'oncall' },
    { host: 'ptra.cc', pathLc: 'never' },
  ];
  const got = await clickTotals(cfg, links, { days: 7 });
  ok('a total comes back', got.total >= 1, String(got.total));
  ok('a link with no clicks is not in the leaderboard',
     !got.top.some((t) => t.pathLc === 'never'), JSON.stringify(got.top));
  ok('and the series covers the days asked for', got.series.length === 7, String(got.series.length));
  ok('oldest first, so a chart reads left to right',
     got.series[0].day < got.series[6].day, JSON.stringify(got.series.map((d) => d.day)));
  ok('an empty set of links answers without reading anything',
     (await clickTotals(cfg, [], {})).total === 0);
  ok('the counter key is the one the rest of the service writes',
     K.clicks('ptra.cc', 'oncall') === 'cnt:ptra.cc:oncall');
}

console.log('\nstatistics tab: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
