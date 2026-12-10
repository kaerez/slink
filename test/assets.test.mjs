import fs from 'node:fs';
import { Harness } from './harness.js';
import { assetVersion, CSS, JS, serveAsset, ASSET_VERSION } from '../assets.js';
import { LOGO_SVG } from '../logo.js';

let passed = 0;
let failed = 0;
function ok(name, cond, extra = '') {
  if (cond) { passed++; return; }
  failed++;
  console.log('  FAIL: ' + name + (extra ? ' -- ' + extra : ''));
}

// logo.svg is the artwork; logo.js mirrors it so the Worker can serve it and
// Node can run the tests. This check is what keeps the two from drifting.
const onDisk = fs.readFileSync(new URL('../logo.svg', import.meta.url), 'utf8');
ok('logo.js matches logo.svg', LOGO_SVG.trim() === onDisk.trim(),
   `js=${LOGO_SVG.length} svg=${onDisk.length} - regenerate logo.js from logo.svg`);
ok('logo carries no script', !/<script|javascript:|onload=/i.test(LOGO_SVG));

// The cache key for the assets, which are served immutable for a year.
//
// It was a number to bump by hand and was never bumped once, so a browser
// holding a copy kept a stylesheet that no longer matched the markup: a CSS
// fix could be deployed, be correct in the file, and still not reach the
// person who reported it. These check it is derived rather than declared.
{
  ok('the version is stable for the same bodies',
     assetVersion('a', 'b') === assetVersion('a', 'b'));
  ok('and moves when any body does',
     assetVersion(CSS, JS) !== assetVersion(CSS + ' ', JS));
  ok('each body is part of it, not just the first',
     assetVersion(CSS, JS) !== assetVersion(CSS, JS + ' '));
  ok('a boundary between bodies is not a place to hide a change',
     assetVersion('ab', 'c') !== assetVersion('a', 'bc'));
  ok('the live version is the one the bodies give',
     ASSET_VERSION === assetVersion(CSS, JS, LOGO_SVG), ASSET_VERSION);
  ok('and it is no longer the literal that never moved', ASSET_VERSION !== '11');
}

// A chart column is a one-unit-wide SVG stretched to the column's height.
// A percentage height there is measured against a row track that is sized
// by its own contents, which is circular: the browser gives up, falls back
// to the bar's own proportions, and draws a column a hundred times its own
// width straight through the bottom of the card. It did exactly that.
{
  const plot = CSS.slice(CSS.indexOf('.cols-plot{'), CSS.indexOf('.cols-axis{margin'));
  ok('a chart column states its height outright',
     plot.includes('height:var(--plot-h)') && !plot.includes('height:100%'), plot);
  ok('and so does the row it sits in', plot.includes('grid-auto-rows:var(--plot-h)'));
  ok('the height it reads is defined on the chart', /\.chart\{--plot-h:\d/.test(CSS));
  // Thinned from the end, because the newest column is the one a reader
  // came for and half of all counts would otherwise drop it.
  ok('a thinned row of figures keeps its last column',
     !/cols-vals\.dense span:nth-child/.test(CSS) &&
       /cols-vals\.dense span:nth-last-child\(2n\)/.test(CSS));
  ok('and so does the axis under it',
     !/cols-axis\.dense span:nth-child/.test(CSS) &&
       /cols-axis\.dense span:nth-last-child\(2n\)/.test(CSS));
  ok('the thinning answers to the chart rather than to the window',
     CSS.includes('container-type:inline-size') && CSS.includes('@container'));
  ok('a date box is styled like every other control',
     CSS.includes('input[type=datetime-local]'));
}

// A bar's track is flexible and the label's was capped in `em`. A grid
// hands free space to a track with a definite maximum before a flexible
// one gets any, so on a card of five breakdowns - panels about 270px wide
// - the label took the lot and every bar was sized to nothing. It did
// exactly that, and no string test caught it, so here is the string test.
{
  const bars = CSS.slice(CSS.indexOf('.barlist{'), CSS.indexOf('.barlist .bl-bar{'));
  ok('a bar keeps a width it cannot be squeezed below',
     bars.includes('minmax(48px,1fr)'), bars);
  ok('and every bar in one breakdown starts where the others do',
     /\.barlist\{[^}]*grid-template-columns:/.test(CSS) &&
       /\.barlist li\{display:contents\}/.test(CSS),
     'a grid per row sizes its own label column and leaves the bars ragged');
  ok('and the label beside it is never capped at a fixed measure',
     !/grid-template-columns:minmax\(0,\d+em\)/.test(CSS),
     'a label track with an em maximum can starve the bar');
  ok('a screen of tables and breakdowns is given the room',
     /\.wrap\.roomy\{max-width:\d/.test(CSS));
  ok('a table full of links still reads as a table',
     CSS.includes('.cards-sm td a{color:inherit'), 'every cell would be painted as a link');
  ok('and the box to type a search into has room to type in',
     CSS.includes('.filters .field.search{'));
  ok('the way to leave a value out rides with its figure rather than in a column of its own',
     CSS.includes('.barlist .bl-off{display:inline-block') &&
       !/grid-template-columns:[^;}]*auto auto/.test(CSS),
     'a fourth track costs every narrow panel its gap as well as its width');
  ok('and the figures it sits beside line up with the ones above them',
     /\.barlist \.bl-n\{[^}]*text-align:right/.test(CSS),
     'a control after a ragged figure is a ragged control');
  ok('a sortable heading still reads as a heading',
     CSS.includes('.cards-sm th a{color:inherit'), 'the headings would be painted as links');
  ok('and the column in force is marked',
     CSS.includes('.cards-sm th[aria-sort] a{'));
}

const direct = serveAsset('/__slink/logo.svg');
ok('logo route exists', !!direct && direct.status === 200);
ok('logo served as svg', (direct.headers.get('Content-Type') || '').startsWith('image/svg+xml'));
ok('logo is immutable', (direct.headers.get('Cache-Control') || '').includes('immutable'));
ok('logo is served inert', (direct.headers.get('Content-Security-Policy') || '').includes("default-src 'none'"));
ok('logo is sandboxed', (direct.headers.get('Content-Security-Policy') || '').includes('sandbox'));
ok('logo has nosniff', direct.headers.get('X-Content-Type-Options') === 'nosniff');

const h = new Harness();

const served = await h.req('https://ptra.dev/__slink/logo.svg');
ok('logo reachable through the worker', served.status === 200);
const bytes = await served.text();
ok('logo bytes are the artwork', bytes.trim() === onDisk.trim());
ok('logo keeps the brand colour', bytes.includes('#FF651A'));

// The favicon must be referenced on pages a signed-out visitor sees, and on
// the admin pages, without needing a session for the icon itself.
const login = await h.req('https://ptra.dev/admin');
const loginBody = await login.text();
ok('login page links the favicon',
   loginBody.includes(`<link rel="icon" type="image/svg+xml" href="/__slink/logo.svg?v=${ASSET_VERSION}">`),
   (loginBody.match(/<link rel="icon"[^>]*>/) || [''])[0]);
ok('apple-touch-icon present', loginBody.includes('rel="apple-touch-icon"'));
ok('emoji data-URI favicon is gone', !loginBody.includes('data:image/svg+xml,%3Csvg'));

await h.signIn('root@pontera.com');
const admin = await h.req('https://ptra.dev/admin');
ok('admin page links the favicon', (await admin.text()).includes('/__slink/logo.svg'));

// A short-link host root redirects, so check the favicon on a page it does
// render: the signed-out admin screen on the hub.
ok('hub pages link the favicon', loginBody.includes('/__slink/logo.svg'));

// The icon is same-origin, which img-src 'self' already permits.
const csp = login.headers.get('Content-Security-Policy') || '';
ok('CSP permits a same-origin icon', /img-src [^;]*'self'/.test(csp), csp);


// The floating QR can actually hide itself.
{
  // An explicit display beats the browser's own [hidden] rule, so the
  // stylesheet has to repeat it or the panel is stuck on screen.
  ok('the panel has a display of its own', /\.qrfloat\{[^}]*display:block/.test(CSS));
  ok('and a rule that lets it hide', /\.qrfloat\[hidden\][^{]*\{display:none\}/.test(CSS));
  ok('the image inside can hide too', /\.qrfloat img\[hidden\]|img\[hidden\]\{display:none\}/.test(CSS));
  ok('the script hides and shows it', JS.includes('qrBox.hidden = true') && JS.includes('qrBox.hidden = false'));
  ok('and debounces rather than firing per keystroke', JS.includes('window.clearTimeout(timer)'));
}

// One link, so the listings below have a row to render.
{
  const form = await (await h.req('https://ptra.dev/admin/links/new')).text();
  await h.req('https://ptra.dev/admin/links/new', {
    form: {
      _csrf: Harness.csrf(form),
      host: 'ptra.cc',
      dir: 'ptra.cc/',
      path: 'chrome',
      target: 'example.com/chrome',
      status: '302',
    },
  });
}

// The chrome: where you can go, and who you are, are two groups.
{
  const page = await (await h.req('https://ptra.dev/admin')).text();
  const navBlock = (page.match(/<nav class="main"[\s\S]*?<\/nav>/) || [''])[0];
  ok('the sections are a nav', navBlock.includes('href="/admin/links"'), navBlock.slice(0, 80));
  ok('signing out is not one of them', !navBlock.includes('Sign out'), navBlock);
  ok('it is with the account instead', /<div class="acct">[\s\S]*?class="signout"/.test(page),
     (page.match(/<div class="acct">[\s\S]*?<\/div>/) || [''])[0].slice(0, 160));
  ok('the nav says what it is', navBlock.includes('aria-label="Sections"'));

  // A phone cannot show a link row as a table row, so it is told to stack.
  ok('link listings can stack on a narrow screen', page.includes('<table class="cards-sm"'));
  ok('and the stylesheet knows how', CSS.includes('.cards-sm thead{display:none}'));

  // Sections inside one card are separated rather than run together.
  ok('a second heading in a card draws a rule', /\.card h2~h2[^{]*\{[^}]*border-top/.test(CSS));

  // The floating QR only pins itself where there is room beside the column.
  ok('the QR floats rather than taking a band', /\.qrfloat\{[^}]*float:right/.test(CSS));

  // Checked as arithmetic rather than as a number somebody has to remember:
  // the panel hangs off the edge of the window exactly when the breakpoint
  // is narrower than the column, the panel and the gap between them need.
  const pin = CSS.match(/@media \(min-width:(\d+)px\)\{\s*\.qrfloat\{position:fixed[^}]*\}/);
  ok('it pins on a wide screen', !!pin, 'no pinned rule found at all');
  const wrapMax = Number((CSS.match(/\.wrap\{max-width:(\d+)px/) || [])[1]);
  const panel = Number((CSS.match(/\.qrfloat\{[^}]*width:(\d+)px/) || [])[1]);
  const offset = Number((pin && pin[0].match(/left:calc\(50% \+ (\d+)px\)/) || [])[1]);
  ok('the panel clears the content column', offset >= wrapMax / 2,
     `offset ${offset} against half a column of ${wrapMax / 2}`);
  ok('and the breakpoint is wide enough to hold both',
     Number(pin && pin[1]) >= 2 * (offset + panel),
     `breakpoint ${pin && pin[1]} needs ${2 * (offset + panel)}`);

  // Measured from the centre, not the edge: vw counts the scrollbar and the
  // media query does not, so the pair of them cannot be mixed.
  ok('it is offset from the centre rather than the viewport edge',
     !!pin && !/vw/.test(pin[0]), pin && pin[0]);

  // Both codes carry class="qr", at two sizes. An unscoped `img.qr` ties
  // with `.qrfloat img` on specificity, so source order decides, and the
  // big one drew inside the small panel and hung out over the page. Each
  // rule names the container it belongs to, so neither can reach the other.
  const big = CSS.match(/([^{}]*)img\.qr\{[^}]*width:220px/);
  ok('the 220 code is scoped to its own card', !!big && /\.qrwrap\s*$/.test(big[1]),
     big ? `selector was "${big[1].trim()}img.qr"` : 'no 220px rule found');
  const panelImg = CSS.match(/\.qrfloat img\{[^}]*width:(\d+)px/);
  ok('and the panel code is smaller than the panel', !!panelImg && !!panel &&
     Number(panelImg[1]) <= panel, `${panelImg && panelImg[1]} inside ${panel}`);
}

// Copy and duplicate must not read as the same glyph.
{
  const list = await (await h.req('https://ptra.dev/admin/links')).text();
  const copyIcon = (list.match(/class="ic ic-idle"[\s\S]*?<\/svg>/) || [''])[0];
  ok('copy is drawn', copyIcon.length > 0);
  ok('and is not the duplicate glyph', !copyIcon.includes('M12 9.5v5'), copyIcon.slice(0, 120));
}

// The countdown digits.
{
  // The number the visitor watches is in the card; the element carrying the
  // destination is an empty hidden one further down the page. A lookup
  // scoped to the latter finds nothing and the digits sit still, which is
  // exactly the bug this guards.
  ok('the script looks for the counter in the document',
     JS.includes("document.querySelector('[data-slink-count]')"),
     (JS.match(/querySelector\('\[data-slink-count\]'\)/g) || []).join(' '));
  ok('and nowhere narrower', !/hold\.querySelector\('\[data-slink-count\]'\)/.test(JS));
  ok('it decrements', JS.includes('left -= 1'));
}

console.log(`\nassets: ${passed} passed, ${failed} failed`);
h.restore();
if (failed) process.exit(1);
