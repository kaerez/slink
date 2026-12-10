/**
 * The Domain field on the links filter, and the directory list it narrows.
 *
 * The filter row names one place in two halves: a domain and a directory
 * on it. A directory name can exist on more than one domain, so the list
 * of directories only means something once the domain is settled - which
 * is why the two sit together, and why picking a domain prunes the list
 * rather than leaving every domain's directories in it.
 *
 * Both halves are checked here: what the server renders and filters on,
 * and what the served script does to the list between reloads. The script
 * is run against a stub of the DOM calls it makes rather than read for
 * strings, because a list that prunes to the wrong set still contains the
 * word it would have been searched for.
 */
import { Harness } from './harness.js';
import { JS } from '../assets.js';

let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) { passed++; return; }
  failed++;
  console.log('  FAIL: ' + name + (extra ? ' -- ' + extra : ''));
}
function section(n) { console.log('\n' + n); }

/* ------------------------------------------------- reading the markup */

const unesc = (s) =>
  String(s)
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** The filter form on the links list, which is the only GET form there. */
function filterForm(html) {
  const m = html.match(/<form method="get" action="\/admin\/links"[\s\S]*?<\/form>/);
  return m ? m[0] : '';
}

/** One named select, found by the id the field helper gives it. */
function selectOf(html, name) {
  const m = html.match(new RegExp('<select id="f_' + name + '"[\\s\\S]*?</select>'));
  return m ? m[0] : '';
}

/** Every option in a select: value, label, the domains it names, selected. */
function optionsOf(block) {
  const out = [];
  const re = /<option value="([^"]*)"((?:\s+[a-z-]+(?:="[^"]*")?)*)>([^<]*)<\/option>/g;
  let m;
  while ((m = re.exec(block))) {
    const rest = m[2] || '';
    const host = rest.match(/\sdata-host="([^"]*)"/);
    out.push({
      value: unesc(m[1]),
      label: unesc(m[3]),
      host: host ? unesc(host[1]) : null,
      selected: /\sselected\b/.test(rest),
    });
  }
  return out;
}

/* ------------------------------------------------------------ the stub */

function optionNode(value, label, host) {
  const self = {
    value: String(value),
    textContent: String(label),
    attrs: host === null || host === undefined ? {} : { 'data-host': String(host) },
    getAttribute: (n) => (n in self.attrs ? self.attrs[n] : null),
    setAttribute: (n, v) => { self.attrs[n] = String(v); },
  };
  return self;
}

// `new Option(label, value)` is how the script builds a row. A constructor
// returning an object hands that object back, so this is the whole of it.
globalThis.Option = function (label, value) {
  return optionNode(value, label, null);
};

/**
 * A select with the parts the script uses: an options list it empties and
 * refills, and a value that follows the selection the way a real one does -
 * including going blank when the option that was chosen is no longer there.
 */
function selectNode(options) {
  const self = {
    options: options.slice(),
    selectedIndex: options.length ? 0 : -1,
    fired: {},
    addEventListener: (n, fn) => { (self.fired[n] = self.fired[n] || []).push(fn); },
    emit: (n) => { for (const fn of self.fired[n] || []) fn({}); },
    add: (opt) => {
      self.options.push(opt);
      if (self.selectedIndex < 0) self.selectedIndex = 0;
    },
    remove: (i) => {
      self.options.splice(i, 1);
      if (!self.options.length) self.selectedIndex = -1;
      else if (self.selectedIndex >= self.options.length) self.selectedIndex = self.options.length - 1;
    },
    values: () => self.options.map((o) => o.value),
    labels: () => self.options.map((o) => o.textContent),
  };
  Object.defineProperty(self, 'value', {
    get: () =>
      self.selectedIndex >= 0 && self.options[self.selectedIndex]
        ? self.options[self.selectedIndex].value
        : '',
    set: (v) => {
      self.selectedIndex = self.options.findIndex((o) => o.value === String(v));
    },
  });
  return self;
}

/** Build the two selects out of what the server rendered, then run the script. */
function screen(html, { form = true } = {}) {
  const where = form ? filterForm(html) : html;
  const dir = selectNode(
    optionsOf(selectOf(where, 'dir')).map((o) => optionNode(o.value, o.label, o.host))
  );
  const hostOpts = optionsOf(selectOf(where, 'host'));
  const host = selectNode(hostOpts.map((o) => optionNode(o.value, o.label, o.host)));
  // Whatever the server marked selected is what the browser starts on.
  const startDir = optionsOf(selectOf(where, 'dir')).findIndex((o) => o.selected);
  const startHost = hostOpts.findIndex((o) => o.selected);
  if (startDir >= 0) dir.selectedIndex = startDir;
  if (startHost >= 0) host.selectedIndex = startHost;

  const by = { 'select[data-slink-places]': dir };
  const doc = {
    documentElement: { classList: { add() {} } },
    body: { appendChild() {}, removeChild() {} },
    addEventListener() {},
    createElement: () => ({ setAttribute() {}, style: {}, focus() {}, select() {} }),
    getElementById: (id) => (id === 'f_host' ? host : null),
    querySelector: (sel) => (sel in by ? by[sel] : null),
  };
  const win = { setTimeout: () => 0, clearTimeout() {}, confirm: () => true };

  // eslint-disable-next-line no-new-func
  new Function('window', 'document', 'location', 'history', 'navigator', 'screen', JS)(
    win,
    doc,
    { hash: '', pathname: '/admin/links', search: '' },
    { replaceState() {} },
    {},
    {}
  );

  /** Choose a domain the way a person does, and let the script react. */
  const choose = (value) => {
    host.value = value;
    host.emit('change');
  };
  return { dir, host, choose };
}

/* ---------------------------------------------------------- the fixture */

const root = new Harness();
await root.signIn('root@pontera.com');

const mkDir = async (host, path) => {
  const token = Harness.csrfFor(
    await (await root.req('https://ptra.dev/admin/directories')).text(),
    '/admin/directories/new'
  );
  return root.req('https://ptra.dev/admin/directories/new', {
    form: { _csrf: token, host, path },
  });
};
const mkLink = async (form) =>
  root.req('https://ptra.dev/admin/links/new', {
    form: {
      _csrf: Harness.csrf(await (await root.req('https://ptra.dev/admin/links/new')).text()),
      status: '302',
      ...form,
    },
  });
const list = async (query) => (await root.req('https://ptra.dev/admin/links' + query)).text();

// `eng` on both domains, `ops` on one: the whole point of pairing the two
// fields is that the second list depends on the first.
await mkDir('ptra.cc', 'eng');
await mkDir('ptra.dev', 'eng');
await mkDir('ptra.cc', 'ops');

await mkLink({ host: 'ptra.cc', dir: 'ptra.cc/eng', path: 'a', target: 'https://example.com/a' });
await mkLink({ host: 'ptra.dev', dir: 'ptra.dev/eng', path: 'b', target: 'https://example.com/b' });
await mkLink({ host: 'ptra.cc', dir: 'ptra.cc/ops', path: 'c', target: 'https://example.com/c' });
await mkLink({ host: 'ptra.cc', dir: 'ptra.cc/', path: 'top', target: 'https://example.com/top' });

/* ------------------------------------------- 1. the field is on the page */
section('the filter row names a domain');
{
  const page = await list('?scope=all');
  const form = filterForm(page);
  const domains = optionsOf(selectOf(form, 'host'));

  ok('the filter row has a Domain field', form.includes('name="host"'), form.slice(0, 120));
  ok('it offers every domain plus all of them',
     domains.map((o) => o.value).join(',') === 'all,ptra.cc,ptra.dev',
     domains.map((o) => o.value).join(','));
  ok('all domains is the default', domains[0].selected && domains[0].label === 'All domains');
  ok('and it is in the same form as the other filters',
     form.includes('name="scope"') && form.includes('name="dir"'));

  const one = filterForm(await list('?scope=all&host=ptra.cc'));
  const chosen = optionsOf(selectOf(one, 'host')).find((o) => o.selected);
  ok('a chosen domain comes back selected', chosen && chosen.value === 'ptra.cc',
     chosen ? chosen.value : 'none');

  // The header picker is for pages with nowhere of their own to put it.
  ok('and the header is not asking the same question twice', !page.includes('hostpick'));
}

/* --------------------------------- 2. each directory names its domains */
section('a directory option names the domains it exists on');
{
  const form = filterForm(await list('?scope=all'));
  const dirs = optionsOf(selectOf(form, 'dir'));
  const at = (value) => dirs.find((o) => o.value === value);

  ok('the directory field is paired with the domain one',
     selectOf(form, 'dir').includes('data-slink-places'));
  ok('Anywhere is first and belongs to no domain in particular',
     dirs[0].value === '' && dirs[0].host === null, JSON.stringify(dirs[0]));
  ok('a directory on both domains names both',
     at('eng') && at('eng').host === 'ptra.cc ptra.dev',
     at('eng') ? at('eng').host : 'missing');
  ok('a directory on one names one',
     at('ops') && at('ops').host === 'ptra.cc', at('ops') ? at('ops').host : 'missing');
  ok('and it is listed once rather than once per domain',
     dirs.filter((o) => o.value === 'eng').length === 1);

  // With a domain chosen the server has already narrowed it.
  const narrowed = optionsOf(selectOf(filterForm(await list('?scope=all&host=ptra.dev')), 'dir'));
  ok('choosing a domain drops the directories it does not have',
     narrowed.some((o) => o.value === 'eng') && !narrowed.some((o) => o.value === 'ops'),
     narrowed.map((o) => o.value).join(','));
}

/* ------------------------------------- 3. the list narrows without a reload */
section('picking a domain prunes the list in the browser');
{
  const page = await list('?scope=all');

  const a = screen(page);
  ok('every directory is there to begin with',
     a.dir.values().join(',') === ',eng,ops', a.dir.values().join(','));

  a.choose('ptra.dev');
  ok('a domain with one directory shows that one',
     a.dir.values().join(',') === ',eng', a.dir.values().join(','));

  a.choose('ptra.cc');
  ok('a domain with two shows both',
     a.dir.values().join(',') === ',eng,ops', a.dir.values().join(','));

  a.choose('all');
  ok('and all domains puts them all back',
     a.dir.values().join(',') === ',eng,ops', a.dir.values().join(','));

  // A directory that survives the change stays chosen; one that does not
  // falls back to Anywhere rather than to whatever happens to be first.
  const b = screen(page);
  b.dir.value = 'eng';
  b.choose('ptra.dev');
  ok('a directory the new domain has stays chosen', b.dir.value === 'eng', b.dir.value);

  const c = screen(page);
  c.dir.value = 'ops';
  c.choose('ptra.dev');
  ok('one it does not have falls back to Anywhere', c.dir.value === '', c.dir.value);
  ok('which is a real option and not an empty list', c.dir.options.length === 2,
     c.dir.values().join(','));
}

/* ------------------------------------- 4. the create form still behaves */
section('the create form narrows the way it always did');
{
  // The same script runs there, where a place belongs to exactly one domain
  // and "all domains" is not on offer. Generalising the pruning for the
  // filter must not have loosened it here.
  const page = await (await root.req('https://ptra.dev/admin/links/new?host=ptra.cc')).text();
  const made = screen(page, { form: false });

  ok('it starts on the chosen domain', made.host.value === 'ptra.cc', made.host.value);
  ok('and offers only that domain\'s places',
     made.dir.values().every((v) => v.startsWith('ptra.cc/')) && made.dir.options.length > 1,
     made.dir.values().join(','));

  made.choose('ptra.dev');
  ok('switching domain switches the places',
     made.dir.values().every((v) => v.startsWith('ptra.dev/')) && made.dir.options.length > 1,
     made.dir.values().join(','));
  ok('and none of the other domain\'s are left behind',
     !made.dir.values().some((v) => v.startsWith('ptra.cc/')), made.dir.values().join(','));
}

/* ---------------------------------------------- 5. the filter filters */
section('the two halves filter together');
{
  const both = await list('?scope=all&dir=eng');
  ok('a directory on its own covers every domain',
     both.includes('ptra.cc/eng/a') && both.includes('ptra.dev/eng/b'));
  ok('and leaves the rest out', !both.includes('ptra.cc/ops/c') && !both.includes('ptra.cc/top'));

  const one = await list('?scope=all&host=ptra.cc&dir=eng');
  ok('with a domain it is that domain only',
     one.includes('ptra.cc/eng/a') && !one.includes('ptra.dev/eng/b'));

  const whole = await list('?scope=all&host=ptra.cc');
  ok('a domain on its own keeps every directory on it',
     whole.includes('ptra.cc/eng/a') && whole.includes('ptra.cc/ops/c') && whole.includes('ptra.cc/top'));
  ok('and still none of the other domain', !whole.includes('ptra.dev/eng/b'));

  // A directory that does not exist on the chosen domain is an empty list,
  // not every link on it.
  const none = await list('?scope=all&host=ptra.dev&dir=ops');
  ok('a directory the domain does not have shows nothing',
     none.includes('No links to show'), 'listed something');
}

console.log(`\nlink filter: ${passed} passed, ${failed} failed`);
process.exit(failed ? 1 : 0);
