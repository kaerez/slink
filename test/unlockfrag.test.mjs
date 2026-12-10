/**
 * The password carried in the link fragment, run rather than read.
 *
 * Everything else about this feature is asserted by looking for strings in
 * the script's source, which cannot tell the difference between a password
 * that is posted from a closure and one that is typed into the field for
 * anyone with the elements panel open to read back. The whole point of the
 * change is which of those two happens, so this suite runs the script the
 * browser is served against a stub of the few DOM calls it makes, and reads
 * back what was posted, what the page was left showing, and - the part that
 * matters - what the field ended up holding.
 *
 * The stub's selectors are taken from the markup the server really renders,
 * so a page that stops carrying one of them fails here rather than quietly
 * leaving the script looking at nothing.
 */
import { Harness } from './harness.js';
import { JS } from '../assets.js';
import { HASH_PREFIX } from '../linkpass.js';

let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) { passed++; return; }
  failed++;
  console.log('  FAIL: ' + name + (extra ? ' -- ' + extra : ''));
}
function section(n) { console.log('\n' + n); }

/* ------------------------------------------------------------- the stub */

/** One element: the handful of members the script touches, nothing more. */
function node(attrs = {}, inside = {}) {
  const self = {
    attrs: { ...attrs },
    value: attrs.value === undefined ? '' : String(attrs.value),
    hidden: false,
    textContent: '',
    focused: 0,
    submitted: 0,
    fired: {},
    inside,
    getAttribute: (name) => (name in self.attrs ? String(self.attrs[name]) : null),
    setAttribute: (name, value) => { self.attrs[name] = String(value); },
    addEventListener: (name, fn) => { (self.fired[name] = self.fired[name] || []).push(fn); },
    querySelector: (sel) => inside[sel] || null,
    focus: () => { self.focused++; },
    submit: () => { self.submitted++; },
    emit: (name) => { for (const fn of self.fired[name] || []) fn({}); },
  };
  return self;
}

/** What a browser would hand `new FormData(form)` for this form. */
function fakeFormData(form) {
  const pairs = Object.entries(form.fields || {}).map(([k, v]) => [k, String(v)]);
  return {
    pairs,
    set(k, v) {
      const at = pairs.findIndex(([n]) => n === k);
      if (at >= 0) pairs[at] = [k, String(v)]; else pairs.push([k, String(v)]);
    },
  };
}
function fakeParams(data) {
  return {
    toString: () =>
      data.pairs
        .map(([k, v]) => encodeURIComponent(k) + '=' + encodeURIComponent(v))
        .join('&'),
  };
}

/**
 * Run the served script against a page.
 *
 * `by` is the selector map; everything not in it answers null, the way a
 * real page without those controls would.
 */
function run({ by, hash = '', fetchWith = null, haveFetch = true, turnstile = null }) {
  const ticks = [];
  const pending = [];
  const went = [];
  const calls = [];
  const loc = {
    hash,
    pathname: '/deck',
    search: '?keep=1',
    replace: (to) => went.push(to),
  };
  const replaced = [];
  const win = {
    setTimeout: (fn) => { pending.push(fn); return pending.length; },
    clearTimeout: (id) => { if (id) pending[id - 1] = null; },
    confirm: () => true,
    turnstile,
    FormData: haveFetch ? fakeFormData : undefined,
    URLSearchParams: haveFetch ? fakeParams : undefined,
    fetch: haveFetch
      ? (where, init) => {
          calls.push({ where, init });
          return fetchWith ? fetchWith(where, init) : Promise.resolve({ status: 200, type: 'basic' });
        }
      : undefined,
  };
  const doc = {
    documentElement: { classList: { add() {} } },
    body: node(),
    addEventListener() {},
    createElement: () => node(),
    getElementById: () => null,
    querySelector: (sel) => (sel in by ? by[sel] : null),
  };

  // eslint-disable-next-line no-new-func
  new Function(
    'window', 'document', 'location', 'history', 'navigator', 'screen',
    'setInterval', 'clearInterval', 'FormData', 'URLSearchParams',
    JS
  )(
    win,
    doc,
    loc,
    { replaceState: (a, b, to) => replaced.push(to) },
    {},
    {},
    (fn) => { ticks.push(fn); return ticks.length; },
    (id) => { if (id) ticks[id - 1] = null; },
    fakeFormData,
    fakeParams
  );

  return {
    loc, went, calls, replaced,
    /** One turn of the challenge poll. */
    tick: () => { for (const fn of ticks.slice()) if (fn) fn(); },
    settle: () => { for (const fn of pending.splice(0)) if (fn) fn(); },
    /** Let the fetch promise and its handlers run. */
    flush: () => new Promise((r) => setTimeout(r, 0)),
  };
}

/** The unlock prompt as a stub, built from the markers the server renders. */
function prompt({ token = '' } = {}) {
  const field = node({ type: 'password' });
  const box = node();
  const go = node();
  const say = node();
  const widget = node();
  const tokenField = node({ value: token });
  const form = node(
    { action: '/deck' },
    {
      'input[type="password"]': field,
      '[data-slink-unlock-field]': box,
      '[data-slink-unlock-go]': go,
      '[data-slink-unlock-msg]': say,
      '.cf-turnstile': widget,
      '[name="cf-turnstile-response"]': tokenField,
    }
  );
  form.fields = {
    _csrf: 'csrf-value',
    'slink-unlock': '1',
    password: '',
    'cf-turnstile-response': token,
  };
  return { form, field, box, go, say, tokenField, by: { '[data-slink-unlock]': form } };
}

/* ------------------------------------- 1. the page carries the markers */

/** A second browser against the same store: a visitor, not an administrator. */
function peer(base) {
  const p = new Harness();
  p.env.KV = base.env.KV;
  p.env.EMAIL = base.env.EMAIL;
  p.mail = base.mail;
  return p;
}

const root = new Harness();
await root.signIn('root@pontera.com');
const mk = async (form) =>
  root.req('https://ptra.dev/admin/links/new', {
    form: {
      _csrf: Harness.csrf(await (await root.req('https://ptra.dev/admin/links/new')).text()),
      status: '302',
      ...form,
    },
  });
await mk({ host: 'ptra.cc', dir: 'ptra.cc', path: 'deck', target: 'https://example.com/deck',
           password: 'hello' });

section('the prompt gives the script everything the stub assumes');
{
  const page = await (await peer(root).req('https://ptra.cc/deck')).text();
  for (const marker of [
    'data-slink-unlock', 'data-slink-unlock-field', 'data-slink-unlock-go',
    'data-slink-unlock-msg', 'cf-turnstile',
  ]) {
    ok('the prompt carries ' + marker, page.includes(marker));
  }
  // The token field is not in the markup: Turnstile's own script puts it
  // inside the form once the challenge is solved, which is exactly why the
  // script waits for it rather than reading it straight away.
  ok('and leaves the token field to the challenge',
     !page.includes('name="cf-turnstile-response"'));
  ok('the field is a password field', /id="f_linkpw"[^>]*type="password"/.test(page));
}

/* --------------------------------- 2. the password never enters the page */
section('a password in the fragment is posted without entering the page');
{
  const p = prompt({ token: 'tk' });
  const r = run({
    by: p.by,
    hash: '#' + HASH_PREFIX + 'hello',
    fetchWith: () => Promise.resolve({ status: 0, type: 'opaqueredirect' }),
  });

  ok('the address bar is cleared first', r.replaced[0] === '/deck?keep=1', String(r.replaced[0]));
  ok('the prompt is put away', p.box.hidden === true && p.go.hidden === true);
  ok('and says what it is doing', p.say.textContent.indexOf('Opening') === 0, p.say.textContent);
  ok('nothing is posted before the challenge answers', r.calls.length === 0);

  r.tick();
  ok('the password is posted once it has', r.calls.length === 1);
  const sent = r.calls[0];
  ok('to the form’s own action', sent.where === '/deck', String(sent.where));
  ok('as a POST that carries the cookies', sent.init.method === 'POST' &&
     sent.init.credentials === 'same-origin');
  ok('with the redirect left unread', sent.init.redirect === 'manual');
  ok('and the password in the body', sent.init.body.indexOf('password=hello') >= 0, sent.init.body);
  ok('along with the rest of the form', sent.init.body.indexOf('_csrf=csrf-value') >= 0 &&
     sent.init.body.indexOf('slink-unlock=1') >= 0, sent.init.body);

  // The whole point: the field is still empty, so there is nothing in the
  // page for the elements panel, an extension or a bystander to read.
  ok('the field never held it', p.field.value === '', p.field.value);
  ok('and the form was never submitted', p.form.submitted === 0);

  await r.flush();
  ok('the link is then asked for again', r.went[0] === '/deck?keep=1', String(r.went[0]));
}

/* ----------------------------------- 3. a wrong one brings the prompt back */
section('a password that is not right hands the prompt back');
{
  const reset = [];
  const p = prompt({ token: 'tk' });
  const r = run({
    by: p.by,
    hash: '#' + HASH_PREFIX + 'wrong',
    fetchWith: () => Promise.resolve({ status: 400, type: 'basic' }),
    turnstile: { reset: () => reset.push(1) },
  });
  r.tick();
  await r.flush();

  ok('the prompt comes back', p.box.hidden === false && p.go.hidden === false);
  ok('and says so', /not accepted/.test(p.say.textContent), p.say.textContent);
  ok('the field is put in focus', p.field.focused === 1);
  ok('the spent challenge is asked for another token', reset.length === 1);
  ok('and the password still never reached the field', p.field.value === '');
  ok('the page is not replaced', r.went.length === 0);
}

section('a challenge that never answers hands it back too');
{
  const p = prompt({ token: '' });
  const r = run({ by: p.by, hash: '#' + HASH_PREFIX + 'hello' });
  for (let i = 0; i < 61; i++) r.tick();
  ok('nothing was posted', r.calls.length === 0);
  ok('the prompt is back', p.box.hidden === false);
  ok('with a reason', /did not finish/.test(p.say.textContent), p.say.textContent);
}

section('a request that fails outright hands it back as well');
{
  const p = prompt({ token: 'tk' });
  const r = run({
    by: p.by,
    hash: '#' + HASH_PREFIX + 'hello',
    fetchWith: () => Promise.reject(new Error('offline')),
  });
  r.tick();
  await r.flush();
  ok('the prompt is back', p.box.hidden === false);
  ok('with a reason', /could not be opened/.test(p.say.textContent), p.say.textContent);
}

/* ------------------------------------------- 4. the name it used to have */
section('the name it used to have still opens the link');
{
  const p = prompt({ token: 'tk' });
  const r = run({
    by: p.by,
    hash: '#ptrap=hello',
    fetchWith: () => Promise.resolve({ status: 0, type: 'opaqueredirect' }),
  });
  r.tick();
  ok('the old fragment is read', r.calls.length === 1 &&
     r.calls[0].init.body.indexOf('password=hello') >= 0);

  const other = prompt({ token: 'tk' });
  const none = run({ by: other.by, hash: '#utm_source=mail', fetchWith: () => Promise.resolve({}) });
  none.tick();
  ok('an unrelated fragment is left alone', none.calls.length === 0);
  ok('and the prompt is not touched', other.box.hidden === false && other.say.textContent === '');
}

/* ------------------------------------------ 5. a browser without fetch */
section('a browser without fetch still gets in');
{
  const p = prompt({ token: 'tk' });
  const r = run({ by: p.by, hash: '#' + HASH_PREFIX + 'hello', haveFetch: false });
  r.tick();
  ok('the form is submitted the old way', p.form.submitted === 1);
  ok('which means the field has to hold it', p.field.value === 'hello');
  ok('so the prompt is shown rather than hidden', p.box.hidden === false);
  ok('and nothing was fetched', r.calls.length === 0);
}

/* ---------------------------------------- 6. the link to share, as typed */
section('the share line is built from what the form holds right now');
{
  // Straight from the create screen, so the script and the markup are
  // tested against each other rather than against a copy of either.
  const form = await (await root.req('https://ptra.dev/admin/links/new')).text();
  const tag = (form.match(/<div class="sharepw"[^>]*>/) || [])[0] || '';
  ok('the create screen carries the line', !!tag, tag);
  ok('and it starts out of the way', /\shidden>/.test(tag), tag);
  ok('with the tip above it', form.indexOf('#' + HASH_PREFIX) < form.indexOf('class="sharepw"'));
  const attrs = {};
  for (const m of tag.matchAll(/([a-z-]+)="([^"]*)"/g)) attrs[m[1]] = m[2];
  ok('it names the shortcut field', attrs['data-path-field'] === 'path', String(attrs['data-path-field']));
  ok('and the directory select', attrs['data-dir-field'] === 'dir', String(attrs['data-dir-field']));
  ok('both of which the screen really has',
     new RegExp('name="' + attrs['data-path-field'] + '"').test(form) &&
     new RegExp('<select[^>]*name="' + attrs['data-dir-field'] + '"').test(form));

  const out = node();
  const copy = node({ 'data-copy': '' });
  const line = node(attrs, { '[data-slink-share-url]': out, '[data-copy]': copy });
  const pw = node();
  const path = node();
  const dir = node({ value: 'ptra.cc/eng' });
  const host = node({ value: 'ptra.cc' });
  run({
    by: {
      '[data-slink-share]': line,
      '[data-slink-share-password]': pw,
      '[name="path"]': path,
      'select[name="dir"]': dir,
      'select[name="host"]': host,
    },
  });

  ok('nothing to show yet', line.hidden === true);
  path.value = 'deck';
  path.emit('input');
  ok('a shortcut on its own is not a link to share', line.hidden === true);

  pw.value = 'hello';
  pw.emit('input');
  ok('a password makes one', line.hidden === false);
  ok('and it is the whole address, directory included',
     out.textContent === 'https://ptra.cc/eng/deck#' + HASH_PREFIX + 'hello', out.textContent);
  ok('the copy button carries the same', copy.getAttribute('data-copy') === out.textContent,
     String(copy.getAttribute('data-copy')));

  dir.value = 'ptra.dev/eng/sub';
  dir.emit('change');
  ok('moving it follows the directory and its domain',
     out.textContent === 'https://ptra.dev/eng/sub/deck#' + HASH_PREFIX + 'hello', out.textContent);

  pw.value = 'p@ss word';
  pw.emit('input');
  ok('and the password is escaped for a URL',
     out.textContent.endsWith('#' + HASH_PREFIX + 'p%40ss%20word'), out.textContent);

  pw.value = '';
  pw.emit('input');
  ok('taking the password away takes the line away', line.hidden === true);
}


console.log(`\nfragment unlock: ${passed} passed, ${failed} failed`);
root.restore();
process.exit(failed ? 1 : 0);
