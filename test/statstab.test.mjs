/**
 * The statistics tab: everything at once, rather than one link at a time.
 *
 * Three things are being checked, and the third is the one that matters
 * most. The screen has to answer the questions a short-link service is
 * asked - which links are working, who followed them, from where, through
 * what. It has to say which of its numbers are counters (every arrival
 * since the link was made) and which are arrival records (a bounded
 * window), because they are not the same kind of fact. And it must never
 * show one person another person's
 * arrivals: the window is read per domain and narrowed by permission
 * afterwards, which is exactly the sort of filtering that is easy to get
 * right once and lose later.
 */
import { Harness } from './harness.js';
import { byDirectory, clickTotals } from '../admin-stats.js';
import { csvOf, listArrivals, twinOf } from '../hits.js';
import { columnChart, statRow } from '../views.js';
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
  // A column that says nothing about what it is worth sends the reader to
  // a tooltip for every single figure on the screen.
  const few = columnChart([
    { label: 'Monday', n: 3 },
    { label: 'Tuesday', n: 0 },
  ]);
  ok('a chart prints what each column is worth', few.includes('>3</span>'), few);
  ok('including the columns worth nothing',
     few.includes('class="z">0</span>'), few);
  ok('a handful of columns keep a column\'s width rather than stretching',
     few.includes('class="chart sparse"'), few.slice(0, 80));
  const month = columnChart(
    Array.from({ length: 30 }, (_, i) => ({ label: 'd' + i, n: i }))
  );
  ok('a month of them is marked so the labels can thin when they must',
     month.includes('class="cols-vals dense"') && month.includes('class="cols-axis dense"'),
     month.slice(0, 120));
  ok('and is not called sparse', !month.includes('chart sparse'));
  const long = columnChart(
    Array.from({ length: 90 }, (_, i) => ({ label: 'd' + i, n: i })),
    { maxTicks: 12 }
  );
  ok('a chart too wide for a figure under every column prints the ones it can',
     (long.match(/<span[^>]*>[0-9]+<\/span>/g) || []).length === 12,
     String((long.match(/<span[^>]*>[0-9]+<\/span>/g) || []).length));
  ok('and is not thinned further, which would empty it',
     !long.includes('cols-vals dense') && !long.includes('cols-axis dense'));

  // A figure and a phrase are not the same thing and are not set the same.
  const tiles = statRow([
    { n: 106, label: 'Arrivals' },
    { n: '2026-12-10 10:30:38Z', label: 'Most recent' },
  ]);
  ok('a figure is set as a figure', tiles.includes('<span class="stat-n">106</span>'), tiles);
  ok('a phrase is set as a phrase', tiles.includes('<span class="stat-n text">'), tiles);
  ok('and its words are kept whole, so a date is not split after its month',
     tiles.includes('<span>2026-12-10</span> <span>10:30:38Z</span>'), tiles);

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

async function setSettings(extra, who = root) {
  const page = await (await who.req('https://ptra.dev/admin/settings')).text();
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
  return who.req('https://ptra.dev/admin/settings', { form: { ...form, ...extra } });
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

const mkDir = async (who, path) =>
  who.req('https://ptra.dev/admin/directories/new', {
    form: {
      _csrf: Harness.csrfFor(
        await (await who.req('https://ptra.dev/admin/directories')).text(),
        '/admin/directories/new'
      ),
      host: 'ptra.cc',
      path,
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
  ok('and a counter reads as the exact figure it now is',
     page.includes('in total across') && !page.includes('or more'), 'still hedging');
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
     page.includes('sort=link') && page.includes('>Link</a>'), 'no link column');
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

/* ------------------------------------------------- a screen with a lot on it */
section('a busy screen stays legible: every figure, every page, several answers');
{
  // Its own store, because this one is about what a screen does with more
  // rows than fit on it and the sections above count what they wrote.
  const busy = new Harness();
  await busy.signIn('root@pontera.com');
  await setSettings(
    { hitLogEnabled: '1', hitRetentionDays: '14', hitIp: 'hashed', hitReferrer: '1', hitClient: '1' },
    busy
  );
  await mkDir(busy, 'eng');
  await mkDir(busy, 'sales');
  await mkLink(busy, { path: 'deploy', dir: 'ptra.cc/eng', target: 'https://example.com/deploy' });
  await mkLink(busy, { path: 'deck', dir: 'ptra.cc/sales', target: 'https://example.com/deck' });

  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';
  for (let i = 0; i < 105; i++) {
    await busy.req('https://ptra.cc/eng/deploy', {
      country: 'US',
      cf: { continent: 'NA', city: 'Boston', asOrganization: 'Example Cable', colo: 'BOS' },
      headers: { 'User-Agent': UA, Referer: 'https://news.example/story/1' },
    });
  }
  await busy.req('https://ptra.cc/sales/deck', { country: 'GB', headers: { 'User-Agent': UA } });

  const page = await tabAt(busy);

  // What a column is worth, printed rather than left to a tooltip.
  const vals = page.match(/<div class="cols-vals[^"]*">([\s\S]*?)<\/div>/);
  const plot = page.match(/<div class="cols-plot">([\s\S]*?)<\/div>\s*<div class="cols-axis/);
  ok('a chart prints a figure for its columns', !!vals, 'no row of figures');
  ok('one for every column there is',
     vals && plot &&
       (vals[1].match(/<span/g) || []).length ===
         (plot[1].match(/<span class="col"/g) || []).length,
     vals && plot
       ? (vals[1].match(/<span/g) || []).length + ' vs ' + (plot[1].match(/<span class="col"/g) || []).length
       : 'nothing to compare');
  ok('a day nothing happened on says nothing happened',
     page.includes('class="z">0<'), 'an empty column said nothing at all');
  ok('the busiest column carries its real figure', page.includes('>106</span>') ||
     page.includes('>105</span>'), 'the peak was not printed');
  ok('a crowded row is marked so it can step back when it has to',
     page.includes('class="cols-vals dense"'), 'a month of columns was not marked crowded');
  ok('and the axis underneath it keeps its labels',
     page.includes('class="cols-axis dense"'), 'the axis was not marked');

  // The table is paged rather than cut off at a hundred with no way on.
  ok('the table has a foot', page.includes('class="tablefoot"'));
  ok('which says where in the rows the reader is',
     page.includes('1&ndash;100 of 106'), 'no count of what is shown');
  ok('there is a way to the next page', page.includes('>Next</a>'));
  ok('and to the last one', page.includes('>Last</a>'));
  ok('while the way back is spent rather than missing',
     page.includes('aria-disabled="true">First<') &&
       page.includes('aria-disabled="true">Previous<'),
     'the first page offered a page before it');

  const second = await tabAt(busy, '?page=2');
  ok('the second page is the rest of them',
     second.includes('101&ndash;106 of 106'), 'the second page showed the wrong rows');
  ok('and offers the way back', second.includes('>First</a>') && second.includes('>Previous</a>'));
  ok('while the way on is spent',
     second.includes('aria-disabled="true">Next<') &&
       second.includes('aria-disabled="true">Last<'),
     'a page past the last one was offered');
  const past = await tabAt(busy, '?page=99');
  ok('a page past the end lands on the last one rather than on nothing',
     past.includes('101&ndash;106 of 106'), 'an out-of-range page emptied the table');
  ok('changing how many rows starts again at the first page',
     page.includes('href="/admin/stats?rows=250"'), 'a resize kept the page number');

  // Several answers to one question, chosen on the screen itself.
  ok('domains are chosen several at a time', page.includes('name="host" multiple'));
  ok('so are directories', page.includes('name="r" multiple'));
  ok('and links', page.includes('name="k" multiple'));
  ok('the directories offered are the ones in view',
     page.includes('<option value="eng">eng</option>') &&
       page.includes('<option value="sales">sales</option>'),
     'the directory list was not drawn from the links');

  const both = await tabAt(busy, '?r=eng&r=sales');
  ok('two directories at once keeps both', both.includes('Boston') && both.includes('ptra.cc/sales/deck'),
     'naming two directories lost one of them');
  const one = await tabAt(busy, '?r=sales');
  ok('and one keeps only that one',
     one.includes('ptra.cc/sales/deck') && !one.includes('Boston'),
     'a directory filter let another directory through');
  ok('each answer is a chip of its own',
     (both.match(/class="chip"/g) || []).length >= 2, 'two values made one chip');

  // The window, including the two that are shorter than a day.
  ok('an hour is on offer', page.includes('>Last hour<'));
  ok('so is a day', page.includes('>Last 24 hours<'));
  ok('and a range of one\'s own', page.includes('>Custom range</option>'));
  const hour = await tabAt(busy, '?win=1h');
  ok('an hour keeps what happened in it', hour.includes('Boston'), 'the last hour was empty');
  const custom = await tabAt(busy, '?win=custom&from=2020-01-01T00:00&to=2020-01-02T00:00');
  ok('a range that is over shows nothing rather than everything',
     custom.includes('<tbody></tbody>'), 'a custom range was ignored');
  ok('and says what it was narrowed to', custom.includes('Period'), 'no chip for the window');

  // Where the address lives now.
  ok('the address has a card of its own', page.includes('<h2>Who arrived</h2>'));
  ok('rather than sitting under what the visitor was served',
     page.indexOf('<h2>Who arrived</h2>') > page.indexOf('<h2>What they were served</h2>'),
     'the visitor panel is still inside another card');
  ok('a cell that holds two facts separates them',
     page.includes('class="sub-cell"'), 'the second line ran into the first');
  ok('a time reads left to right whatever the text around it does',
     page.includes('<td class="when">'), 'the time column has no direction of its own');
  ok('and so does an address', page.includes('<td class="addr">'));
}

section('every cell is a way in, every list has an end, and a word finds a row');
{
  // Its own store, and addresses kept in full, because this is the one
  // section about reading an address back out of what was recorded.
  const seen = new Harness();
  await seen.signIn('root@pontera.com');
  await setSettings(
    { hitLogEnabled: '1', hitRetentionDays: '14', hitIp: 'full', hitReferrer: '1', hitClient: '1' },
    seen
  );
  await mkLink(seen, { path: 'deploy', target: 'https://example.com/deploy' });

  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';
  const arrive = (extra = {}, headers = {}) =>
    seen.req('https://ptra.cc/deploy', {
      country: 'US',
      cf: { continent: 'NA', city: 'Boston', asOrganization: 'Example Cable', colo: 'BOS', ...extra },
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-GB,en', ...headers },
    });

  await arrive({}, { Referer: 'https://www.linkedin.com/feed', 'CF-Connecting-IP': '203.0.113.7' });
  await arrive({}, { Referer: 'https://news.example/story', 'CF-Connecting-IP': '198.51.100.9' });
  // Enough different networks that the breakdown has to leave some out.
  for (const name of ['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H', 'J', 'K', 'L']) {
    await arrive({ asOrganization: 'Net ' + name }, { 'CF-Connecting-IP': '198.51.100.20' });
  }

  const body = (html) => html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
  const panelOf = (html, title) => {
    const start = html.indexOf('<h3>' + title + '</h3>');
    if (start < 0) return '';
    const list = html.indexOf('</ul>', start);
    return list < 0 ? '' : html.slice(start, html.indexOf('</div>', list));
  };

  const page = await tabAt(seen);

  // (a) Reading a value off a row and typing it into a box above is work
  //     the page can do, so every cell that names something is a link.
  const row = page.slice(page.indexOf('<tbody>'), page.indexOf('</tr>', page.indexOf('<tbody>')));
  const unlinked = row
    .split('<td')
    .slice(1)
    .filter((td) => !td.startsWith(' class="when"') && !td.includes('<a href='));
  ok('every cell but the time is a way into the filter', unlinked.length === 0,
     unlinked.join(' | ') || 'none');
  for (const [what, bit] of [
    ['the network', 'n=Example+Cable'],
    ['the edge it came through', 'o=BOS'],
    ['the city', 'y=Boston'],
    ['the device', 'd=desktop'],
    ['the operating system', 'p=Windows'],
    ['the browser', 'b=Chrome'],
    ['the language', 'l=en'],
    ['how they arrived', 'h=social'],
  ]) {
    ok('and it narrows by ' + what, page.includes(bit), bit);
  }
  ok('the destination served is one too, named rather than dashed out',
     page.includes('s=default') && row.includes('Main destination'),
     'the served cell lost its name');
  ok('following a cell starts again at the first page',
     !page.includes('n=Example+Cable&amp;page='), 'a drill-down kept the page number');

  // (b) A value outside the biggest few is still reachable.
  const networks = panelOf(page, 'Network');
  ok('a breakdown keeps to its biggest few', networks.includes('Everything else'),
     'nothing was left out of a breakdown of twelve');
  ok('and the rest are one link away', networks.includes('>List every value</a>'),
     'the rest of the list had no way in');
  ok('which is how the screen is looked at, not what it holds',
     networks.includes('all=network'), 'the link did not name the breakdown');

  const opened = await tabAt(seen, '?all=network');
  const openedNetworks = panelOf(opened, 'Network');
  ok('asking for it in full lists the value that was left out',
     openedNetworks.includes('Net L'), 'a value outside the biggest few stayed out of reach');
  ok('and offers the way back', openedNetworks.includes('>Show the biggest few again</a>'));
  ok('the breakdowns nobody asked about keep to their few',
     panelOf(opened, 'Browser').includes('>List every value</a>') === false,
     'opening one breakdown opened another');
  ok('and it survives narrowing the screen from the form',
     opened.includes('name="all" value="network"'), 'a submission would fold it back up');

  // (c) A word, or a network.
  ok('there is a box to type in', page.includes('name="q"') && page.includes('class="field search"'));
  const word = await tabAt(seen, '?q=linkedin');
  ok('a word finds the row that holds it', body(word).includes('linkedin'), 'the word found nothing');
  ok('and leaves out the rows that do not',
     !body(word).includes('news.example'), 'the word matched a row without it');
  ok('the screen says what it was narrowed to', word.includes('Search'), 'no chip for the term');

  const net = await tabAt(seen, '?q=203.0.113.0%2F24');
  ok('a network finds the address inside it', body(net).includes('203.0.113.7'));
  ok('and leaves out the one outside it', !body(net).includes('198.51.100.9'));
  ok('and says it was read as a network rather than as a word',
     net.includes('Network</span>') || net.includes('>Network<'), 'no chip naming the network');

  const widened = await tabAt(seen, '?q=chrome');
  ok('a word matching every row narrows to none of them',
     body(widened).includes('203.0.113.7') && body(widened).includes('198.51.100.9'),
     'a term every row holds dropped rows');

  // Clearing is about what the screen holds, not how it is being read.
  const both = await tabAt(seen, '?q=linkedin&all=network');
  const clearHref = (both.match(/href="([^"]*)"[^>]*>Clear</) || [])[1] || '';
  ok('the way out of a filter keeps the breakdown open',
     clearHref.includes('all=network'), clearHref || 'no clear link');
  ok('and drops the typed term', !clearHref.includes('q='), clearHref);
  ok('a wide screen is used rather than left empty beside the table',
     page.includes('class="wrap roomy"'), 'the statistics screen kept the narrow measure');
}

section('a value can be left out, and the table read in an order somebody chose');
{
  const seen = new Harness();
  await seen.signIn('root@pontera.com');
  await setSettings(
    { hitLogEnabled: '1', hitRetentionDays: '14', hitIp: 'full', hitReferrer: '1', hitClient: '1' },
    seen
  );
  await mkLink(seen, { path: 'deploy', target: 'https://example.com/deploy' });

  const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';
  const arrive = (org, ip, country = 'US') =>
    seen.req('https://ptra.cc/deploy', {
      country,
      cf: { continent: 'NA', city: 'Boston', asOrganization: org, colo: 'BOS' },
      headers: { 'User-Agent': UA, 'Accept-Language': 'en-GB,en', 'CF-Connecting-IP': ip },
    });

  // Three networks, and addresses whose numeric order is not their
  // alphabetical one: .9 reads after .20 as text and before it as an
  // address, which is the whole point of sorting a column of addresses.
  await arrive('Zebra Net', '198.51.100.20');
  await arrive('Alpha Net', '198.51.100.9');
  await arrive('Middle Net', '203.0.113.7');

  const body = (html) => html.slice(html.indexOf('<tbody>'), html.indexOf('</tbody>'));
  // One value per row, read off that row's own drill-down link. The
  // lookbehind matters: a screen leaving a network out carries `xn=` on
  // every cell of every row, and `n=` on its own is inside it.
  const cells = (html, param, chars) =>
    body(html)
      .split('<tr>')
      .slice(1)
      .map((tr) => (tr.match(new RegExp('(?<![a-zA-Z])' + param + '=([' + chars + ']+)')) || [])[1])
      .filter(Boolean)
      .map((v) => v.replace(/\+/g, ' '));
  const nets = (html) => cells(html, 'n', 'A-Za-z+');
  const addrs = (html) => cells(html, 'i', '0-9.');
  const firstHeading = (html) => {
    const head = html.slice(html.indexOf('<thead>'), html.indexOf('</thead>'));
    return head.slice(0, head.indexOf('</th>'));
  };
  const panelOf = (html, title) => {
    const start = html.indexOf('<h3>' + title + '</h3>');
    if (start < 0) return '';
    const list = html.indexOf('</ul>', start);
    return list < 0 ? '' : html.slice(start, html.indexOf('</div>', list));
  };

  // (d) Leaving a value out.
  const plain = await tabAt(seen, '');
  const network = panelOf(plain, 'Network');
  ok('every bar offers a way to take its value out of the question',
     network.includes('class="bl-off"') && network.includes('xn=Zebra+Net'),
     'no way to leave a value out');
  ok('and says so in words, for a reader who cannot see the sign',
     network.includes('aria-label="Leave out Zebra Net"'), 'the control is a bare glyph');
  ok('a breakdown with one value and nothing else does not offer it, because it could only empty the screen',
     !panelOf(plain, 'Continent').includes('class="bl-off"'),
     'a control that can do nothing was drawn');

  const without = await tabAt(seen, '?xn=Zebra+Net');
  ok('the rows holding that value go', !nets(without).includes('Zebra Net'), nets(without).join(','));
  ok('and the rest stay',
     nets(without).includes('Alpha Net') && nets(without).includes('Middle Net'), nets(without).join(','));
  ok('the screen says what it is leaving out', without.includes('Not network'), 'no chip for it');
  const chipBack = (html, kind) => {
    const at = html.indexOf('>' + kind + '</span>');
    return at < 0 ? '' : (html.slice(at).match(/class="chip-x" href="([^"]*)"/) || [])[1] || '';
  };
  ok('and that chip is the way back, putting only its own value back',
     chipBack(without, 'Not network') === '/admin/stats',
     chipBack(without, 'Not network') || 'no chip to click');

  const two = await tabAt(seen, '?xn=Zebra+Net&xn=Alpha+Net');
  ok('two values can be left out at once',
     nets(two).join(',') === 'Middle Net', nets(two).join(','));
  ok('a chip among several puts back only itself',
     chipBack(two, 'Not network').includes('xn=Alpha+Net') &&
       !chipBack(two, 'Not network').includes('Zebra'),
     chipBack(two, 'Not network'));

  ok('taking a value out while narrowed to it takes it off both lists at once',
     panelOf(await tabAt(seen, '?n=Zebra+Net&n=Alpha+Net'), 'Network')
       .includes('xn=Zebra+Net&amp;n=Alpha+Net'),
     'excluding a chosen value would have asked for an empty screen');
  ok('and a form submission carries what the screen is leaving out',
     without.includes('name="xn" value="Zebra Net"'), 'a date range would have widened the screen');

  // (e) Reading the table in an order.
  ok('a heading is the control that sorts by its column',
     plain.includes('sort=network') && plain.includes('>Network<'), 'no sortable headings');
  ok('the column in force says which way round it is',
     plain.includes('aria-sort="descending"') && plain.includes('class="sorted"'),
     'nothing said how the table was ordered');
  ok('the heading in force offers the other way round',
     firstHeading(plain).includes('sort=when&amp;ord=asc'), firstHeading(plain));
  const flipped = firstHeading(await tabAt(seen, '?sort=when&ord=asc'));
  ok('and asking for the default order back drops the parameters rather than spelling them out',
     (flipped.match(/href="([^"]*)"/) || [])[1] === '/admin/stats',
     flipped);

  const byNet = await tabAt(seen, '?sort=network&ord=asc');
  ok('a text column reads A to Z',
     nets(byNet).join(',') === 'Alpha Net,Middle Net,Zebra Net', nets(byNet).join(','));
  ok('and the heading then offers the other way round',
     byNet.includes('sort=network&amp;ord=desc'), 'the heading did not flip');
  const byNetDesc = await tabAt(seen, '?sort=network&ord=desc');
  ok('which reverses it',
     nets(byNetDesc).join(',') === 'Zebra Net,Middle Net,Alpha Net', nets(byNetDesc).join(','));

  const byIp = await tabAt(seen, '?sort=visitor&ord=asc');
  ok('an address column is ordered as addresses and not as words',
     addrs(byIp).join(',') === '198.51.100.9,198.51.100.20,203.0.113.7', addrs(byIp).join(','));

  ok('re-ordering starts at the first page rather than wherever the reader was',
     !/sort=network[^"]*&amp;page=/.test(plain), 'a heading kept the page number');

  // The order is how the screen is being read, not what it holds.
  const mixed = await tabAt(seen, '?sort=network&ord=asc&xn=Zebra+Net');
  const clearHref = (mixed.match(/href="([^"]*)"[^>]*>Clear</) || [])[1] || '';
  ok('clearing the filters keeps the order', clearHref.includes('sort=network'), clearHref || 'no clear link');
  ok('and drops what was being left out', !clearHref.includes('xn='), clearHref);

  const csv = await (await seen.req('https://ptra.dev/admin/stats.csv?sort=network&ord=asc')).text();
  const col = csv.split('\n')[0].split(',').map((c) => c.replace(/"/g, '')).indexOf('Network');
  ok('and the export comes out in the order the screen was in',
     csv.split('\n').slice(1, 4).map((l) => (l.split(',')[col] || '').replace(/"/g, '')).join(',') ===
       'Alpha Net,Middle Net,Zebra Net',
     csv.split('\n').slice(1, 4).map((l) => l.split(',')[col]).join(','));
}

console.log('\nstatistics tab: ' + passed + ' passed, ' + failed + ' failed');
process.exit(failed ? 1 : 0);
