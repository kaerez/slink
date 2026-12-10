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
import { browserClass, maskIp, pseudonym, referrerHost, summarize, whereFrom } from '../hits.js';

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

  ok('a city and a country read together',
     whereFrom({ y: 'Tel Aviv', g: 'Tel Aviv District', c: 'IL' }) === 'Tel Aviv, Tel Aviv District (IL)',
     whereFrom({ y: 'Tel Aviv', g: 'Tel Aviv District', c: 'IL' }));
  ok('a country on its own is enough', whereFrom({ c: 'US' }) === 'US');

  // The top few, biggest first, with the tail gathered rather than dropped.
  const many = [];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 12 - i; n++) many.push({ c: 'C' + i, t: 1, s: 'default' });
  const sum = summarize(many);
  ok('a breakdown keeps the top eight', sum.countries.length === 9, String(sum.countries.length));
  ok('biggest first', sum.countries[0].label === 'C0' && sum.countries[0].n === 12);
  ok('and the rest are counted, not lost',
     sum.countries[8].rest === true &&
       sum.countries.reduce((t, e) => t + e.n, 0) === many.length,
     JSON.stringify(sum.countries[8]));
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
const statsOf = async (path) =>
  (await root.req('https://ptra.dev/admin/links/stats?host=ptra.cc&path=' + path)).text();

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
  ok('the count is still there', page.includes('Over time'));
  ok('and there is no table of arrivals to look at', !page.includes('Recent arrivals'));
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
  ok('the screen lists it', page.includes('Recent arrivals'));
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
     !(await statsOf('quiet')).includes('<th>Address</th>'));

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
     (await statsOf('shared')).includes('look like a crawler'));

  // Continuing past a countdown comes back through us; that is one arrival.
  const before = rowsOf('shared').length;
  await root.req('https://ptra.cc/shared?slink-go=1');
  ok('continuing is not a second arrival', rowsOf('shared').length === before,
     String(rowsOf('shared').length));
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
  ok('the count is still there', (await statsOf('loud')).includes('Over time'));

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

console.log(`\nhits: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
