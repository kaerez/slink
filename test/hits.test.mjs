/**
 * The record of each arrival, and the statistics screen that reads it.
 *
 * Two things are being checked here and they pull in opposite directions.
 * One is that the screen answers the question it exists for: when somebody
 * followed a link, roughly where from, on what, and which destination
 * replied. The other is that nothing is recorded until an installation says
 * so, that what is recorded is only what was asked for, and that it goes
 * away - on its retention, when the records are deleted, and when the link
 * is deleted.
 */
import { Harness } from './harness.js';
import {
  DEFAULT_RANGE,
  FACETS,
  NONE,
  FULL_TOP,
  MAX_PICKS,
  browserClass,
  channelOf,
  countryName,
  csvCell,
  csvOf,
  dirOf,
  filtered,
  languageOf,
  maskIp,
  matches,
  momentEnd,
  momentStart,
  parseFilter,
  parseSort,
  platformClass,
  pseudonym,
  rangeDays,
  referrerHost,
  sortRows,
  summarize,
  whereFrom,
} from '../hits.js';

let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) { passed++; return; }
  failed++;
  console.log('  FAIL: ' + name + (extra ? ' -- ' + extra : ''));
}
function section(n) { console.log('\n' + n); }

/* ------------------------------------------------------------- the parts */
section('what a record is made of');
{
  ok('an IPv4 address keeps its network', maskIp('203.0.113.42') === '203.0.113.0', maskIp('203.0.113.42'));
  ok('an IPv6 address keeps its prefix',
     maskIp('2001:db8:1234:5678::1') === '2001:db8:1234::', maskIp('2001:db8:1234:5678::1'));
  ok('nonsense masks to nothing', maskIp('not-an-address') === '' && maskIp('') === '');

  ok('a referrer becomes its host',
     referrerHost('https://news.example/a/b?c=d') === 'news.example',
     referrerHost('https://news.example/a/b?c=d'));
  ok('and the page it was on is not kept', !referrerHost('https://news.example/secret').includes('secret'));
  ok('an unparseable referrer is no referrer', referrerHost('://') === '' && referrerHost('') === '');

  const UAS = [
    ['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/120 Safari/537.36', 'Chrome'],
    ['Mozilla/5.0 (Windows NT 10.0) AppleWebKit/537.36 Chrome/120 Safari/537.36 Edg/120', 'Edge'],
    ['Mozilla/5.0 (Macintosh) AppleWebKit/605.1.15 Version/17.0 Safari/605.1.15', 'Safari'],
    ['Mozilla/5.0 (X11; Linux) Gecko/20100101 Firefox/121.0', 'Firefox'],
    ['Mozilla/5.0 (Linux; Android 13) Chrome/120 Mobile Safari/537.36 OPR/79', 'Opera'],
    ['curl/8.4.0', 'Other'],
  ];
  for (const [ua, want] of UAS) {
    ok(`${want} is recognised`, browserClass(ua) === want, browserClass(ua));
  }
  ok('nothing said is nothing recorded', browserClass('') === '');

  const SYSTEMS = [
    ['Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/120', 'Windows'],
    ['Mozilla/5.0 (Linux; Android 13; Pixel 7) Chrome/120 Mobile', 'Android'],
    ['Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) Version/17.0', 'iOS'],
    ['Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) Chrome/120', 'ChromeOS'],
    ['Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) Version/17.0 Safari/605', 'macOS'],
    ['Mozilla/5.0 (X11; Linux x86_64) Firefox/121.0', 'Linux'],
    ['curl/8.4.0', 'Other'],
  ];
  for (const [ua, want] of SYSTEMS) {
    ok(`${want} is recognised`, platformClass(ua) === want, platformClass(ua));
  }
  // Android and ChromeOS both say Linux, and an iPhone says it is like a
  // Mac, so the order these are tested in is the whole of the logic.
  ok('nothing said is no system either', platformClass('') === '');

  const lang = (value) => languageOf({ headers: { get: () => value } });
  ok('the first language asked for is the one kept', lang('en-GB,en;q=0.9,he;q=0.8') === 'en-gb');
  ok('and the weights are not', lang('fr;q=0.7') === 'fr');
  ok('a header that is not a language tag is dropped', lang('*') === '' && lang('') === '');

  ok('a search engine is search', channelOf('www.google.com') === 'search');
  ok('a link shortener for a social site is social', channelOf('t.co') === 'social');
  ok('a subdomain of one is too', channelOf('l.facebook.com') === 'social');
  ok('a chat client is chat', channelOf('app.slack.com') === 'chat');
  ok('webmail is email', channelOf('mail.google.com') === 'email');
  ok('anything else is another site', channelOf('news.example') === 'other');
  ok('and no referrer at all is direct', channelOf('') === 'direct');

  ok('a country code is said in words', countryName('IL') === 'Israel', countryName('IL'));
  ok('Cloudflare\u2019s own two are not countries',
     countryName('T1') === 'Tor exit node' && countryName('XX') === 'Unknown');
  ok('and anything else is left as it was', countryName('ZZZ') === 'ZZZ');

  ok('a city and a region read together',
     whereFrom({ y: 'Tel Aviv', g: 'Tel Aviv District' }) === 'Tel Aviv, Tel Aviv District');
  ok('the country has a column of its own', whereFrom({ c: 'US' }) === '');

  // The top few, biggest first, with the tail gathered rather than dropped.
  const many = [];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 12 - i; n++) many.push({ c: 'C' + i, t: 1, s: 'default' });
  const sum = summarize(many);
  const top = sum.facets.country;
  ok('a breakdown keeps the top eight', top.length === 9, String(top.length));
  ok('biggest first', top[0].label === 'C0' && top[0].n === 12);
  ok('and the rest are counted, not lost',
     top[8].rest === true && top.reduce((t, e) => t + e.n, 0) === many.length,
     JSON.stringify(top[8]));
  ok('every row carries the value a filter would use', top[0].value === 'C0', String(top[0].value));
}

/* ------------------------------------------------------------ the filter */
section('a filter reads a query string and nothing else');
{
  const q = (s) => parseFilter(new URLSearchParams(s));
  const row = {
    t: 1764547200, c: 'IL', e: 'AS', y: 'Tel Aviv', g: '', n: 'Example Telecom',
    d: 'desktop', p: 'macOS', b: 'Safari', l: 'en-gb', f: 'news.example', s: 'default',
    o: 'TLV', i: 'abc', x: 0,
  };
  ok('an empty query asks for everything', matches(row, q('')));
  ok('a country that matches keeps the row', matches(row, q('c=IL')));
  ok('one that does not drops it', !matches(row, q('c=US')));
  ok('two filters are both applied',
     matches(row, q('c=IL&b=Safari')) && !matches(row, q('c=IL&b=Firefox')));
  ok('a dash asks for the rows that have none',
     matches({ ...row, f: '' }, q('f=-')) && !matches(row, q('f=-')));
  ok('a channel is derived rather than stored', matches(row, q('h=other')));
  ok('a crawler can be left out',
     !matches({ ...row, x: 1 }, q('bots=none')) && matches(row, q('bots=none')));
  ok('or asked for on its own',
     matches({ ...row, x: 1 }, q('bots=only')) && !matches(row, q('bots=only')));
  ok('a date range is inclusive at both ends',
     matches(row, q('from=2025-12-01&to=2025-12-01')), new Date(row.t * 1000).toISOString());
  ok('and excludes what falls outside it',
     !matches(row, q('from=2025-12-02')) && !matches(row, q('to=2025-11-30')));
  ok('a range typed backwards still means the range',
     matches(row, q('from=2025-12-05&to=2025-11-28')));
  ok('nonsense dates are not a filter', matches(row, q('from=yesterday&to=')));
  ok('an unknown name is not a filter either', matches(row, q('zzz=1')));
}

/* ------------------------------------------- several answers, and a window */
section('a filter can name several of a thing, and a stretch of time');
{
  // Midnight on the first of December, so every figure below is one that
  // can be checked by hand rather than one taken from the clock.
  const NOW = 1764547200;
  const q = (s) => parseFilter(new URLSearchParams(s), { now: NOW });
  const at = (t, extra = {}) => ({
    t, c: 'IL', e: 'AS', y: '', g: '', n: '', d: 'desktop', p: 'macOS', b: 'Safari',
    l: 'en', f: '', s: 'default', o: '', i: 'a', x: 0, h: 'ptra.cc', w: 'eng/deploy',
    ...extra,
  });

  ok('a name repeated asks for either of them',
     matches(at(NOW, { c: 'IL' }), q('c=IL&c=US')) &&
       matches(at(NOW, { c: 'US' }), q('c=IL&c=US')),
     JSON.stringify(q('c=IL&c=US').picks));
  ok('and still excludes the rest', !matches(at(NOW, { c: 'FR' }), q('c=IL&c=US')));
  ok('the same value twice reads as once',
     q('c=IL&c=IL').picks.country.length === 1, JSON.stringify(q('c=IL&c=IL').picks));
  const many = new URLSearchParams();
  for (let i = 0; i < MAX_PICKS + 9; i++) many.append('c', 'C' + i);
  ok('a list is bounded rather than taken at its word',
     parseFilter(many, { now: NOW }).picks.country.length === MAX_PICKS,
     String(parseFilter(many, { now: NOW }).picks.country.length));
  ok('one of several may be the absent value',
     matches(at(NOW, { f: '' }), q('f=-&f=news.example')) &&
       matches(at(NOW, { f: 'news.example' }), q('f=-&f=news.example')));

  ok('a typed word is a filter too',
     q('q=linkedin').q === 'linkedin' && q('q=linkedin').needle === 'linkedin' &&
       q('q=linkedin').net === null,
     JSON.stringify(q('q=linkedin').q));
  ok('and the screen counts as narrowed by it', filtered(q('q=linkedin')));
  ok('it matches what the records keep',
     matches(at(NOW, { f: 'www.linkedin.com' }), q('q=linkedin')) &&
       !matches(at(NOW, { f: 'news.example' }), q('q=linkedin')));
  ok('whatever case it was typed in',
     matches(at(NOW, { f: 'www.LinkedIn.com' }), q('q=LINKEDIN')));
  ok('it matches the way a value reads as well as the way it is stored',
     matches(at(NOW, { c: 'IL' }), q('q=israel')) && matches(at(NOW, { c: 'IL' }), q('q=il')),
     'a country was findable by only one of its two names');
  ok('a value that is absent contributes no words of its own',
     !matches(at(NOW, { n: '' }), q('q=not+recorded')),
     'the words standing in for an empty value were searchable');
  ok('and a term nothing holds narrows to nothing',
     !matches(at(NOW), q('q=nothing-here-at-all')));
  ok('a term is bounded rather than taken at its word',
     q('q=' + 'x'.repeat(400)).q.length === 120, String(q('q=' + 'x'.repeat(400)).q.length));
  ok('and trimmed, so a stray space is not a different question',
     q('q=%20%20chrome%20%20').q === 'chrome');

  // A network is a question about addresses, and only about addresses.
  const net24 = q('q=203.0.113.0/24');
  ok('a term that names a network is read as one', !!net24.net && net24.needle === '');
  ok('an address inside it belongs', matches(at(NOW, { i: '203.0.113.5' }), net24));
  ok('one outside it does not', !matches(at(NOW, { i: '203.0.114.5' }), net24));
  ok('a masked address is still inside its own network',
     matches(at(NOW, { i: '203.0.113.0' }), net24),
     'masking an address put it outside the network it came from');
  ok('a pseudonym is not an address, so it answers no question about networks',
     !matches(at(NOW, { i: 'a3f91c02b7d4e8c1' }), net24),
     'a hashed address matched a network');
  ok('the newer kind of address works the same way',
     matches(at(NOW, { i: '2001:db8:1:2::1' }), q('q=2001:db8::/32')) &&
       !matches(at(NOW, { i: '2001:db9::1' }), q('q=2001:db8::/32')));
  ok('and the two kinds never match each other',
     !matches(at(NOW, { i: '2001:db8::1' }), net24));
  ok('a bare address is a word, not a network',
     q('q=203.0.113.5').net === null && matches(at(NOW, { i: '203.0.113.50' }), q('q=203.0.113.5')),
     'an address on its own was widened into a network');
  for (const bad of ['203.0.113.0/33', '203.0.113.0/-1', '999.0.0.0/8', '2001:db8::/129']) {
    ok('a network that cannot be read is left as a word: ' + bad,
       parseFilter(new URLSearchParams({ q: bad }), { now: NOW }).net === null, bad);
  }

  ok('a directory is read off the path rather than stored',
     dirOf('sales/emea/deck') === 'sales/emea' && dirOf('deploy') === '',
     dirOf('sales/emea/deck'));
  ok('and is a filter of its own',
     matches(at(NOW, { w: 'eng/deploy' }), q('r=eng')) &&
       !matches(at(NOW, { w: 'sales/deck' }), q('r=eng')));
  ok('with the top level as its own answer',
     matches(at(NOW, { w: 'loose' }), q('r=-')) &&
       !matches(at(NOW, { w: 'eng/deploy' }), q('r=-')));
  ok('two directories at once', matches(at(NOW, { w: 'sales/deck' }), q('r=eng&r=sales')));

  ok('no window named is everything there is',
     q('').win === DEFAULT_RANGE && q('').since === 0 && q('').until === 0);
  ok('an hour is an hour, not a day', q('win=1h').since === NOW - 3600, String(q('win=1h').since));
  ok('a row inside it is kept and one outside it is not',
     matches(at(NOW - 60), q('win=1h')) && !matches(at(NOW - 3700), q('win=1h')));
  ok('a day is a day', q('win=24h').since === NOW - 86400);
  ok('a window nobody offers is not a window', q('win=fortnight').win === DEFAULT_RANGE);
  ok('the buttons that used to write days still mean what they said',
     q('days=7').win === '7d' && q('days=90').win === '90d', q('days=7').win);

  ok('a range on its own is a custom window', q('from=2025-12-01').win === 'custom');
  ok('a custom window can be set to the minute',
     q('from=2025-12-01T09:30').since === 1764581400, String(q('from=2025-12-01T09:30').since));
  ok('and its end covers that whole minute',
     q('to=2025-12-01T09:30').until === 1764581459, String(q('to=2025-12-01T09:30').until));
  ok('a bare date still means the whole of it',
     momentStart('2025-12-01') === NOW && momentEnd('2025-12-01') === NOW + 86399);
  ok('a range typed backwards is still the range',
     q('from=2025-12-02&to=2025-12-01').from === '2025-12-01');
  ok('a moment that is not one is not a filter', q('from=lunchtime').win === DEFAULT_RANGE);

  ok('a window shorter than a day still draws the one counter column',
     rangeDays(q('win=1h')) === 1 && rangeDays(q('win=24h')) === 1);
  ok('and a named one draws its own length',
     rangeDays(q('win=7d')) === 7 && rangeDays(q('win=90d')) === 90);
  ok('a custom range draws the days it covers',
     rangeDays(q('from=2025-12-01&to=2025-12-10')) === 10,
     String(rangeDays(q('from=2025-12-01&to=2025-12-10'))));
  ok('however long it is asked for',
     rangeDays(q('from=2024-01-01&to=2025-12-10')) === 90);
}

/* --------------------------------------------------------------- the CSV */
section('the file is a file, not something a spreadsheet runs');
{
  ok('an ordinary cell is just quoted', csvCell('news.example') === '"news.example"');
  ok('a quote inside one is doubled', csvCell('a"b') === '"a""b"');
  // The contents of these rows are chosen by whoever sent the request: a
  // network name or a referring host is theirs to write.
  for (const bad of ['=1+1', '+1', '-1', '@SUM(A1)']) {
    ok('a formula is made text: ' + bad, csvCell(bad) === '"\'' + bad + '"', csvCell(bad));
  }

  const rows = [{ t: 1764547200, c: 'IL', f: 'news.example', b: 'Safari', s: 'default', i: 'abc' }];
  const plain = csvOf(rows);
  ok('the first line names the columns', plain.split('\r\n')[0].includes('"When (UTC)"'));
  ok('the country is given in words as well as in code',
     plain.includes('"IL"') && plain.includes('"Israel"'));
  ok('with no address column when there is no address', !plain.includes('"Visitor"'));
  ok('and one when there is', csvOf(rows, { address: true }).includes('"Visitor"'));
  ok('the row is there', plain.includes('"news.example"'));
  ok('and the file ends with a newline', plain.endsWith('\r\n'));
}

/* ------------------------------------------------------------- fixtures */

const root = new Harness();
await root.signIn('root@pontera.com');

/** Post the whole settings form, as a browser would, changing only `extra`. */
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

const mkLink = async (form) =>
  root.req('https://ptra.dev/admin/links/new', {
    form: {
      _csrf: Harness.csrf(await (await root.req('https://ptra.dev/admin/links/new')).text()),
      host: 'ptra.cc',
      dir: 'ptra.cc/',
      status: '302',
      ...form,
    },
  });

const keys = (path) => root.env.KV.dump('hit:ptra.cc:' + path + ':');
const rowsOf = (path) => keys(path).map((k) => root.env.KV.map.get(k).metadata);
const statsAt = async (path, query = '') =>
  (await root.req(
    'https://ptra.dev/admin/links/stats?host=ptra.cc&path=' + path + query
  )).text();
const statsOf = (path) => statsAt(path);

await mkLink({ path: 'quiet', target: 'https://example.com/quiet' });
await mkLink({ path: 'loud', target: 'https://example.com/loud' });

/* ------------------------------------------------------ 1. off by default */
section('nothing is recorded until it is turned on');
{
  const hit = await root.req('https://ptra.cc/quiet');
  ok('the link still redirects', hit.status === 302, String(hit.status));
  ok('and nothing was written about it', keys('quiet').length === 0, keys('quiet').join(','));

  const page = await statsOf('quiet');
  ok('the screen says so rather than showing an empty table',
     page.includes('switched off'), 'no explanation on the screen');
  ok('the count is still there', page.includes('How often it is followed'));
  ok('and there is no table of arrivals to look at', !page.includes('<h2>Arrivals</h2>'));
  ok('nor anything to narrow', !page.includes('Narrow it down'));
}

/* ------------------------------------------------------- 2. switched on */
section('an arrival, once it is');
{
  await setSettings({ hitLogEnabled: '1', hitRetentionDays: '14', hitIp: 'masked' });

  await root.req('https://ptra.cc/loud', {
    country: 'IL',
    cf: { city: 'Tel Aviv', region: 'Tel Aviv District', asOrganization: 'Example Telecom' },
    headers: {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1',
      Referer: 'https://news.example/story/1',
    },
  });

  const rows = rowsOf('loud');
  ok('one arrival, one record', rows.length === 1, String(rows.length));
  const r = rows[0] || {};
  ok('it knows when', r.t > 0);
  ok('it knows the country', r.c === 'IL', r.c);
  ok('and the city, where the plan supplies one', r.y === 'Tel Aviv', r.y);
  ok('it names the network', r.n === 'Example Telecom', r.n);
  ok('it knows the device', r.d === 'mobileIos', r.d);
  ok('and the browser', r.b === 'Safari', r.b);
  ok('it knows the site they came from', r.f === 'news.example', r.f);
  ok('but not the page on it', JSON.stringify(r).indexOf('/story/1') < 0);
  ok('and never the user agent itself', JSON.stringify(r).indexOf('AppleWebKit') < 0);
  ok('it says which destination answered', r.s === 'default', r.s);
  ok('and it is not a crawler', !r.x);

  // Written with the retention as its lifetime, not kept until swept up.
  const stored = root.env.KV.map.get(keys('loud')[0]);
  const left = stored.expires - Date.now() / 1000;
  ok('it expires on the retention period',
     left > 13 * 86400 && left <= 14 * 86400, String(Math.round(left / 86400)) + ' days');

  const page = await statsOf('loud');
  ok('the screen lists it', page.includes('<h2>Arrivals</h2>'));
  ok('with where it came from', page.includes('Tel Aviv'));
  ok('the network', page.includes('Example Telecom'));
  ok('the device and browser', page.includes('iPhone') && page.includes('Safari'));
  ok('the referring site', page.includes('news.example'));
  ok('and which destination replied', page.includes('Main destination'));
}

/* ------------------------------------------------------- 3. the address */
section('the address is kept the way the setting says');
{
  const ip = root.ip;

  await setSettings({ hitIp: 'masked' });
  await root.req('https://ptra.cc/quiet');
  let r = rowsOf('quiet')[0];
  ok('masked keeps the network and drops the rest',
     r.i === maskIp(ip) && r.i !== ip, r.i + ' from ' + ip);
  ok('and the screen says which it is showing',
     (await statsOf('quiet')).includes('with the last part removed'));

  await setSettings({ hitIp: 'hashed' });
  await root.req('https://ptra.cc/quiet');
  const hashed = rowsOf('quiet').find((x) => x.k === 'hashed');
  ok('a pseudonym is not the address', hashed.i !== ip && hashed.i.length === 16, hashed.i);
  ok('and it is the one this installation would make',
     hashed.i === (await pseudonym({ authSecret: root.env.AUTH_SECRET }, ip)), hashed.i);
  ok('another installation would make a different one',
     hashed.i !== (await pseudonym({ authSecret: 'some-other-secret' }, ip)));

  await setSettings({ hitIp: 'none' });
  await root.req('https://ptra.cc/quiet');
  const none = rowsOf('quiet').find((x) => x.k === 'none');
  ok('none means none', none.i === '', JSON.stringify(none.i));
  ok('and the screen has no column for it',
     !(await statsOf('quiet')).includes('<th>Visitor</th>'));
  ok('and says why it cannot count visitors',
     (await statsOf('quiet')).includes('cannot be told from two arriving once'));

  await setSettings({ hitIp: 'full' });
  await root.req('https://ptra.cc/quiet');
  const full = rowsOf('quiet').find((x) => x.k === 'full');
  ok('full means the address', full.i === ip, full.i);
}

/* ------------------------------------------- 4. what the switches switch */
section('the other two switches');
{
  await setSettings({ hitIp: 'none', hitReferrer: '', hitClient: '' });
  await root.req('https://ptra.cc/loud', {
    cf: { city: 'Haifa', asOrganization: 'Example Telecom' },
    headers: { 'User-Agent': 'Mozilla/5.0 (X11; Linux) Firefox/121.0', Referer: 'https://news.example/x' },
  });
  const r = rowsOf('loud').find((x) => x.k === 'none' && !x.f);
  ok('with the referrer off there is none', r && r.f === '', r ? r.f : 'no row');
  ok('with the client off there is no device or browser', r.d === '' && r.b === '');
  ok('and no city either', r.y === '', r.y);
  ok('the country is still there, because the country is the policy one',
     r.c === 'IL', r.c);
  ok('and so is the network', r.n === 'Example Telecom', r.n);

  await setSettings({ hitReferrer: '1', hitClient: '1' });
}

/* ------------------------------------------------- 5. crawlers and skips */
section('an unfurl is an arrival but not a person');
{
  await mkLink({ path: 'shared', target: 'https://example.com/shared' });
  await root.req('https://ptra.cc/shared', {
    headers: { 'User-Agent': 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)' },
  });
  const r = rowsOf('shared')[0];
  ok('it is recorded', !!r);
  ok('and marked as a crawler', r && r.x === 1, JSON.stringify(r && r.x));
  ok('the screen counts those separately',
     (await statsOf('shared')).includes('crawler or unfurl'));

  // Continuing past a countdown comes back through us; that is one arrival.
  const before = rowsOf('shared').length;
  await root.req('https://ptra.cc/shared?slink-go=1');
  ok('continuing is not a second arrival', rowsOf('shared').length === before,
     String(rowsOf('shared').length));
}

/* ------------------------------------------- 5b. narrowing it down */
section('the screen can be narrowed, and what it shows can be taken away');
{
  await setSettings({ hitIp: 'hashed', hitReferrer: '1', hitClient: '1' });
  await mkLink({ path: 'spread', target: 'https://example.com/spread' });

  const CHROME = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120 Safari/537.36';
  const SAFARI =
    'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile/15E148 Safari/604.1';

  await root.req('https://ptra.cc/spread', {
    country: 'IL',
    cf: { continent: 'AS', city: 'Tel Aviv', asOrganization: 'Example Telecom', colo: 'TLV' },
    headers: { 'User-Agent': SAFARI, Referer: 'https://news.example/story/1',
               'Accept-Language': 'he-IL,he;q=0.9' },
  });
  await root.req('https://ptra.cc/spread', {
    country: 'US',
    cf: { continent: 'NA', city: 'Boston', asOrganization: 'Example Cable', colo: 'BOS' },
    headers: { 'User-Agent': CHROME, Referer: 'https://www.google.com/search?q=x',
               'Accept-Language': 'en-US,en;q=0.9' },
  });
  await root.req('https://ptra.cc/spread', {
    country: 'US',
    // A network name is whatever the network calls itself, which is where
    // a spreadsheet formula would come from if nothing stopped it.
    cf: { continent: 'NA', city: 'Boston', asOrganization: '=cmd|calc', colo: 'BOS' },
    headers: { 'User-Agent': CHROME, 'Accept-Language': 'en-US' },
  });
  await root.req('https://ptra.cc/spread', {
    country: 'GB',
    headers: { 'User-Agent': 'Slackbot-LinkExpanding 1.0 (+https://api.slack.com/robots)' },
  });

  const rows = rowsOf('spread');
  ok('four arrivals, four records', rows.length === 4, String(rows.length));
  ok('the continent is recorded too', rows.some((r) => r.e === 'AS'), JSON.stringify(rows.map((r) => r.e)));
  ok('and the system', rows.some((r) => r.p === 'iOS') && rows.some((r) => r.p === 'Windows'));
  ok('and the language asked for', rows.some((r) => r.l === 'he-il'), JSON.stringify(rows.map((r) => r.l)));
  ok('but never the whole header',
     JSON.stringify(rows).indexOf('q=0.9') < 0, 'the weights were kept');

  const all = await statsAt('spread');
  ok('the screen says how many are shown', all.includes('Arrivals</span>'));
  ok('it counts the ones that are not crawlers', all.includes('Likely people'));
  ok('it counts distinct visitors when there is an address to count them by',
     all.includes('Distinct visitors'));
  ok('it breaks down how they arrived', all.includes('How they arrived') && all.includes('Search'));
  ok('the system they used', all.includes('Operating system') && all.includes('Windows'));
  ok('and the language', all.includes('Language'));
  ok('every bar is a way in', all.includes('/admin/links/stats?') && all.includes('c=US'));
  ok('the hour of the day is drawn', all.includes('Hour of the day'));
  ok('and the day of the week', all.includes('Day of the week'));

  // Narrowing by a country: the other countries go, and so do their rows.
  const us = await statsAt('spread', '&c=US');
  ok('narrowing keeps what matches', us.includes('Example Cable'));
  ok('and drops what does not', !us.includes('Example Telecom'), 'an Israeli arrival survived');
  ok('the screen says what it is narrowed to', us.includes('class="chip"') && us.includes('United States'));
  ok('and offers the way back out', us.includes('>Clear</a>'));

  const direct = await statsAt('spread', '&f=-');
  ok('a dash narrows to the rows with none', direct.includes('Direct'));
  ok('and the one with a referrer is gone', !direct.includes('news.example'),
     'a referred arrival survived a filter for none');

  const bots = await statsAt('spread', '&bots=only');
  ok('crawlers can be looked at on their own', bots.includes('crawler'));
  ok('and the people are gone', !bots.includes('Example Telecom'));

  const nobots = await statsAt('spread', '&bots=none');
  ok('or left out', !nobots.includes('<span class="badge ro">crawler</span>'));

  const nothing = await statsAt('spread', '&c=ZZ');
  ok('a filter that matches nothing says so rather than breaking',
     nothing.includes('Arrivals shown') && !nothing.includes('Example Cable'), 'no glance');
  ok('and leaves the table empty rather than full of everything',
     nothing.includes('<tbody></tbody>'), 'rows survived a filter nothing matches');

  // The file: the same window, the same filter.
  const csv = await root.req(
    'https://ptra.dev/admin/links/stats.csv?host=ptra.cc&path=spread'
  );
  ok('the CSV is served', csv.status === 200, String(csv.status));
  ok('as a file to download rather than a page to render',
     (csv.headers.get('Content-Disposition') || '').startsWith('attachment;'),
     String(csv.headers.get('Content-Disposition')));
  ok('and as CSV', (csv.headers.get('Content-Type') || '').startsWith('text/csv'),
     String(csv.headers.get('Content-Type')));
  const file = await csv.text();
  const lines = file.trim().split('\r\n');
  ok('a header and a line per arrival', lines.length === 5, String(lines.length));
  ok('it names its columns', lines[0].includes('"Referring site"'));
  ok('the address column is there, because an address is kept',
     lines[0].includes('"Visitor"'));
  // The whole reason csvCell exists.
  ok('a network name that looks like a formula is text',
     file.includes('"\'=cmd|calc"'), 'a formula went out unescaped');

  const someCsv = await root.req(
    'https://ptra.dev/admin/links/stats.csv?host=ptra.cc&path=spread&c=US'
  );
  const someLines = (await someCsv.text()).trim().split('\r\n');
  ok('the file is narrowed by the same filter as the screen',
     someLines.length === 3, String(someLines.length));
}

/* ------------------------------------------------------- 6. who may look */
section('the records are for whoever holds the link');
{
  const other = new Harness();
  other.env.KV = root.env.KV;
  other.env.EMAIL = root.env.EMAIL;
  other.mail = root.mail;
  await other.signIn('nosy@pontera.com');

  const refused = await other.req('https://ptra.dev/admin/links/stats?host=ptra.cc&path=loud');
  ok('somebody else is refused', refused.status === 403, String(refused.status));
  ok('and told nothing about the arrivals',
     !(await refused.text()).includes('Example Telecom'));

  // The file is the same records by another door, so it is the same answer.
  const noFile = await other.req('https://ptra.dev/admin/links/stats.csv?host=ptra.cc&path=spread');
  ok('and cannot download them either', noFile.status === 403, String(noFile.status));
  ok('nothing of them comes out that way',
     !(await noFile.text()).includes('Example Cable'));
  other.restore();
}

/* ---------------------------------------------------- 7. getting rid of it */
section('the records go away');
{
  ok('there are some to get rid of', rowsOf('loud').length > 0);
  const page = await statsOf('loud');
  const token = Harness.csrfFor(page, '/admin/links/stats/clear');
  const cleared = await root.req('https://ptra.dev/admin/links/stats/clear', {
    form: { _csrf: token, host: 'ptra.cc', path: 'loud' },
  });
  ok('deleting them redirects back to the screen', cleared.status === 303, String(cleared.status));
  ok('and they are gone', rowsOf('loud').length === 0, String(rowsOf('loud').length));

  // The counter is a different record and is left alone.
  ok('the count is still there', (await statsOf('loud')).includes('How often it is followed'));

  // Deleting the link takes its records with it.
  await root.req('https://ptra.cc/quiet');
  ok('the other link has records', rowsOf('quiet').length > 0);
  const edit = await (
    await root.req('https://ptra.dev/admin/links/edit?host=ptra.cc&path=quiet')
  ).text();
  await root.req('https://ptra.dev/admin/links/delete', {
    form: { _csrf: Harness.csrfFor(edit, '/admin/links/delete'), host: 'ptra.cc', path: 'quiet' },
  });
  ok('deleting the link deletes them too', rowsOf('quiet').length === 0, keys('quiet').join(','));
}

section('a breakdown can be asked for in full');
{
  const many = [];
  for (let i = 0; i < 300; i++) {
    many.push({
      t: 1764547200, c: 'IL', e: 'AS', y: '', g: '', n: 'Net ' + i, d: 'desktop',
      p: 'macOS', b: 'Safari', l: 'en', f: '', s: '', o: '', i: '', x: 0,
      h: 'ptra.cc', w: 'eng/deploy',
    });
  }
  const few = summarize(many);
  const whole = summarize(many, { full: ['network'] });
  ok('a glance keeps to the biggest few, and says how many it left out',
     few.facets.network.length === 9 && few.facets.network[8].rest === true,
     String(few.facets.network.length));
  ok('asking for one in full lists far more of it',
     whole.facets.network.length > few.facets.network.length, String(whole.facets.network.length));
  ok('but still ends somewhere rather than printing one row per value',
     whole.facets.network.filter((e) => !e.rest).length === FULL_TOP,
     String(whole.facets.network.filter((e) => !e.rest).length));
  ok('and says so, because there is more past the end of it',
     whole.facets.network[whole.facets.network.length - 1].rest === true);
  ok('the breakdowns nobody asked about are untouched',
     whole.facets.browser.length === few.facets.browser.length);
}

section('a filter can leave a value out as well as narrow to one');
{
  const rowOf = (over) => ({
    t: 1764547200, c: 'US', e: 'NA', y: 'Boston', g: 'MA', n: 'Example Cable',
    d: 'desktop', p: 'Windows', b: 'Chrome', l: 'en', f: '', s: '', o: 'BOS',
    i: '198.51.100.9', x: 0, h: 'ptra.cc', w: 'eng/deploy', ...over,
  });
  const f = (q) => parseFilter(new URLSearchParams(q));

  const not = f('xn=Example+Cable');
  ok('an excluded value is read off the query string',
     JSON.stringify(not.bans.network) === JSON.stringify(['Example Cable']),
     JSON.stringify(not.bans));
  ok('and leaving something out is itself a filter', filtered(not));
  ok('a screen that asks for nothing is not filtered', !filtered(f('')));
  ok('the row holding it is left out', !matches(rowOf({}), not));
  ok('and every other row stays', matches(rowOf({ n: 'Other Net' }), not));

  const two = f('xn=Example+Cable&xn=Other+Net');
  ok('several exclusions of one facet are all applied at once',
     !matches(rowOf({}), two) && !matches(rowOf({ n: 'Other Net' }), two) &&
       matches(rowOf({ n: 'Third Net' }), two));
  ok('and a value named twice counts once', f('xn=A&xn=A').bans.network.length === 1);

  const caps = new URLSearchParams();
  for (let i = 0; i < MAX_PICKS + 9; i++) caps.append('xn', 'Net ' + i);
  ok('a query string cannot name more than the cap',
     parseFilter(caps).bans.network.length === MAX_PICKS,
     String(parseFilter(caps).bans.network.length));
  ok('and one value cannot be longer than the cap',
     parseFilter(new URLSearchParams('xn=' + 'a'.repeat(400))).bans.network[0].length === 120);

  const blank = f('xy=' + encodeURIComponent(NONE));
  ok('the value that is absent can be left out like any other',
     !matches(rowOf({ y: '', g: '' }), blank) && matches(rowOf({}), blank));

  ok('leaving a value out beats asking for it, rather than one quietly winning',
     !matches(rowOf({}), f('n=Example+Cable&xn=Example+Cable')));
  ok('a facet can be narrowed and another one pruned at the same time',
     matches(rowOf({}), f('c=US&xb=Safari')) &&
       !matches(rowOf({ b: 'Safari' }), f('c=US&xb=Safari')));
  ok('every facet has an exclusion parameter of its own, and no two share one',
     new Set(FACETS.map((x) => x.not)).size === FACETS.length &&
       FACETS.every((x) => x.not === 'x' + x.param));
  ok('and none of them collides with the parameter that narrows',
     FACETS.every((x) => !FACETS.some((y) => y.param === x.not)));
}

section('the arrivals can be read in an order somebody chose');
{
  const at = (t, over) => ({
    t, c: 'US', e: 'NA', y: '', g: '', n: 'Zebra Net', d: '', p: '', b: '',
    l: '', f: '', s: '', o: '', i: '', x: 0, h: 'ptra.cc', w: 'eng/deploy', ...over,
  });
  const S = (q) => parseSort(new URLSearchParams(q));

  ok('nothing asked for is the newest first', S('').key === 'when' && S('').desc === true);
  ok('a column names the facet it sorts by', S('sort=network').key === 'network');
  ok('and a column that is not one falls back rather than emptying the screen',
     S('sort=nonsense').key === 'when');
  ok('text starts at A rather than at Z', S('sort=network').desc === false);
  ok('but the way round can be asked for', S('sort=network&ord=desc').desc === true);
  ok('and time can be read oldest first', S('sort=when&ord=asc').desc === false);

  const rows = [
    at(300, { n: 'Zebra Net', i: '198.51.100.20' }),
    at(100, { n: 'Alpha Net', i: '2a06:c701::1' }),
    at(200, { n: 'Middle Net', i: '198.51.100.9' }),
    at(250, { n: 'alpha net', i: '203.0.113.7' }),
  ];
  const order = (sort, read) => sortRows(rows, sort).map(read).join(',');

  ok('newest first is what the table has by default',
     order(S(''), (r) => r.t) === '300,250,200,100');
  ok('and oldest first is one click away',
     order(S('sort=when&ord=asc'), (r) => r.t) === '100,200,250,300');
  ok('a text column reads A to Z, and two spellings of one name sort together',
     order(S('sort=network&ord=asc'), (r) => r.n) === 'alpha net,Alpha Net,Middle Net,Zebra Net',
     order(S('sort=network&ord=asc'), (r) => r.n));
  ok('and Z to A the other way round, the newest of a tie still first',
     order(S('sort=network&ord=desc'), (r) => r.n) === 'Zebra Net,Middle Net,alpha net,Alpha Net',
     order(S('sort=network&ord=desc'), (r) => r.n));
  ok('an address is ordered as an address and not as a word',
     order(S('sort=visitor&ord=asc'), (r) => r.i) ===
       '198.51.100.9,198.51.100.20,203.0.113.7,2a06:c701::1',
     order(S('sort=visitor&ord=asc'), (r) => r.i));
  ok('which the other way round still is',
     order(S('sort=visitor&ord=desc'), (r) => r.i) ===
       '2a06:c701::1,203.0.113.7,198.51.100.20,198.51.100.9');

  const tied = [at(100, { n: 'Same' }), at(300, { n: 'Same' }), at(200, { n: 'Same' })];
  ok('rows that answer the same keep the newest of them first',
     sortRows(tied, S('sort=network&ord=asc')).map((r) => r.t).join(',') === '300,200,100');

  const before = rows.map((r) => r.t).join(',');
  sortRows(rows, S('sort=network&ord=asc'));
  ok('ordering the table leaves the rows the breakdowns were counted from alone',
     rows.map((r) => r.t).join(',') === before);
}

console.log(`\nhits: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
