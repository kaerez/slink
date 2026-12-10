/**
 * assets.js - the stylesheet and script served as same-origin static files.
 *
 * Keeping these out of the HTML is what lets the CSP forbid inline script
 * entirely. Page-specific values reach the script through `data-` attributes.
 */

import { HASH_PREFIX, LEGACY_PASSWORD_PARAM, PASSWORD_PARAM } from './linkpass.js';
import { LOGO_SVG } from './logo.js';
import { harden } from './security.js';

export const ASSET_PREFIX = '/__slink';

// ASSET_VERSION is derived from the asset bodies themselves, further down,
// once they exist. It used to be a number to bump by hand and it was never
// bumped: see the note there for what that cost.

export const CSS = `
:root{
  --bg:#f6f7f9; --panel:#ffffff; --ink:#15181d; --muted:#5c6470; --line:#e2e5ea;
  --accent:#2f6df6; --accent-ink:#ffffff; --danger:#c0392b; --ok:#1b7f4b; --warn:#9a6700;
  --radius:10px; --shadow:0 1px 2px rgba(16,24,40,.06),0 1px 3px rgba(16,24,40,.08);
}
@media (prefers-color-scheme:dark){
  :root{
    --bg:#0f1216; --panel:#171b21; --ink:#e8eaed; --muted:#9aa4b2; --line:#262c35;
    --accent:#5b8dff; --accent-ink:#0b0e12; --danger:#ff6b5e; --ok:#4ade80; --warn:#fbbf24;
    --shadow:0 1px 2px rgba(0,0,0,.4);
  }
}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);
  font:15px/1.55 ui-sans-serif,system-ui,-apple-system,"Segoe UI",Roboto,Helvetica,Arial,sans-serif;
  -webkit-text-size-adjust:100%}
a{color:var(--accent)}
code,kbd,.mono{font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace}
.wrap{max-width:1040px;margin:0 auto;padding:16px}
.wrap.roomy{max-width:1480px}
.narrow{max-width:440px}
header.top{border-bottom:1px solid var(--line);background:var(--panel)}
/* Two rows on purpose: who you are on the first, where you can go on the
   second. Squeezing nine sections, a domain picker, an address and a sign
   out onto one line either wraps unpredictably or scrolls the last
   sections out of sight. */
header.top .wrap{display:flex;align-items:center;gap:8px 14px;flex-wrap:wrap;
  padding-top:10px;padding-bottom:6px}
.brand{font-weight:650;letter-spacing:-.01em;text-decoration:none;color:var(--ink);
  white-space:nowrap;flex:none}
.brand span{color:var(--muted);font-weight:400}
nav.main{display:flex;gap:2px;align-items:center;order:3;flex:0 0 100%;margin:0 -10px;
  padding:0 10px 4px;min-width:0;overflow-x:auto;scrollbar-width:none}
nav.main::-webkit-scrollbar{display:none}
nav.main a{padding:5px 10px;border-radius:7px;text-decoration:none;color:var(--muted);font-size:14px;
  white-space:nowrap}
nav.main a:hover{background:var(--bg);color:var(--ink)}
nav.main a[aria-current=page]{background:var(--bg);color:var(--ink);font-weight:550}
/* Who you are and what you can do to the session, kept apart from where
   you can go so neither reads as the other. */
.acct{display:flex;gap:10px;align-items:center;margin-left:auto;flex:none}
.who{font-size:13px;color:var(--muted);white-space:nowrap;overflow:hidden;text-overflow:ellipsis;
  max-width:22ch}
.signout{font-size:13px;color:var(--muted);text-decoration:none;white-space:nowrap;
  padding:6px 10px;border-radius:7px;border:1px solid transparent}
.signout:hover{color:var(--ink);border-color:var(--line)}
.hostname{font-size:13px;color:var(--muted)}
.hostpick{display:flex;gap:6px;align-items:center}
.hostpick select{width:auto;min-width:7.5rem;padding:5px 8px;font-size:13px;border-radius:7px}
.hostpick .nojs{padding:5px 10px;font-size:13px}
.js .hostpick .nojs{display:none}
/* The QR that follows the shortcut field. Floated into the corner of the
   content, rather than taking a full-width band of its own; pinned out in
   the margin beside the column where there is genuinely room for it.

   The pinned branch is offset from the centre with a percentage rather
   than from the edge with vw. A fixed element's percentages and the media
   query below both resolve against the viewport without its scrollbar,
   where vw counts the scrollbar in: the two disagreeing by that much is
   what used to leave the panel hanging over the edge of the window. */
.qrfloat{display:block;float:right;width:174px;margin:0 0 14px 18px;padding:12px;
  border:1px solid var(--line);border-radius:var(--radius);background:var(--panel);
  box-shadow:var(--shadow);text-align:center}
/* An explicit display beats the browser's own [hidden] rule, so say it
   again here or the panel can never hide itself. */
.qrfloat[hidden],.qrfloat img[hidden]{display:none}
.qrfloat img{display:block;width:150px;height:150px;margin:0 auto;border-radius:6px}
.qrfloat .note{margin:8px 0 0;word-break:break-all}
/* Half the 1040 column is 520, plus 16 of gap is where the panel starts,
   plus its own 174 is 710 either side of the centre: 1420 is the width at
   which it first fits at all. The breakpoint keeps a margin over that,
   because a panel that only just fits is the one that stops fitting. */
@media (min-width:1500px){
  .qrfloat{position:fixed;float:none;top:96px;left:calc(50% + 536px);margin:0;z-index:5}
}
@media (max-width:620px){
  .qrfloat{float:none;width:auto;max-width:210px;margin:0 auto 14px}
}
.tip{display:inline-flex;align-items:center;justify-content:center;flex:none;
  width:16px;height:16px;margin-left:6px;border:1px solid var(--line);border-radius:50%;
  font-size:11px;line-height:1;color:var(--muted);cursor:help;user-select:none}
.tip:hover,.tip:focus{color:var(--ink);border-color:var(--muted);outline:none}
.visually-hidden{position:absolute;width:1px;height:1px;margin:-1px;padding:0;overflow:hidden;
  clip:rect(0 0 0 0);white-space:nowrap;border:0}
.badge{display:inline-block;padding:1px 7px;border-radius:999px;border:1px solid var(--line);
  font-size:11.5px;color:var(--muted);vertical-align:middle}
.badge.ok{color:var(--ok);border-color:currentColor}
.badge.ro{color:var(--warn);border-color:currentColor}
.badge.off{color:var(--danger);border-color:currentColor}
.impbar{display:flex;align-items:center;justify-content:space-between;gap:12px;flex-wrap:wrap;
  margin:0 0 18px;padding:10px 14px;border:1px solid var(--warn);border-radius:8px;
  color:var(--warn);background:color-mix(in srgb,var(--warn) 10%,transparent)}
.impbar strong{color:inherit}
.impbar .btn{flex:none}
/* The chart is its own sizing context, so the rules that thin a crowded
   axis answer to the width of the chart rather than of the window: these
   sit two to a row inside cards, and a wide window is no promise of a
   wide chart. */
.chart{--plot-h:56px;margin:8px 0 0;container-type:inline-size}
/* A row of columns with a label under each one. The plot and the axis are
   two grids that size their columns automatically, so they line up for any
   number of buckets without a single inline style. The bar itself is a
   one-unit-wide SVG scaled by its viewBox, which is how a height becomes an
   attribute rather than a style. Labels are HTML under the plot, never SVG
   text: the preserveAspectRatio of none is what lets a bar stretch, and it
   would stretch lettering into illegibility along with it. */
.cols-vals,.cols-plot,.cols-axis{display:grid;grid-auto-flow:column;grid-auto-columns:1fr;gap:2px}
/* The figure each column stands for, printed above it. A reader should not
   have to hover a bar to learn what it is worth, and a bar on its own only
   says which one is tallest. */
.cols-vals{margin-bottom:3px;font-size:10.5px;line-height:1.2;color:var(--muted);
  text-align:center;font-variant-numeric:tabular-nums;overflow:visible}
.cols-vals span{white-space:nowrap;min-width:0}
.cols-vals span:empty{visibility:hidden}
.cols-vals .z{opacity:.45}
/* Every height here is stated outright. A percentage one would be measured
   against a row track that is sized by its own contents, which is circular:
   the browser gives up, falls back to the bar's own proportions, and a
   one-unit-wide viewBox then draws a column a hundred times its own width
   straight through the bottom of the card. */
.cols-plot{align-items:stretch;height:var(--plot-h);grid-auto-rows:var(--plot-h)}
/* A window of a day or two is still a chart rather than a slab: a handful
   of columns keep a column's width instead of stretching across the card. */
.chart.sparse .cols-vals,.chart.sparse .cols-plot,.chart.sparse .cols-axis{
  grid-auto-columns:56px;justify-content:start}
.cols-plot .col{display:block;min-width:0;height:var(--plot-h)}
.cols-plot svg{display:block;width:100%;height:var(--plot-h)}
.cols-plot rect{fill:var(--accent,currentColor);opacity:.75}
.cols-plot .col:hover rect{opacity:1}
.cols-plot .col.on rect{opacity:1}
/* A thinned axis leaves most cells empty, so a label is allowed to spill
   sideways into them rather than being clipped to its own column's width. */
.cols-axis{margin-top:5px;font-size:10.5px;line-height:1.25;color:var(--muted);
  text-align:center;overflow:visible}
.cols-axis span{white-space:nowrap;min-width:0}
.cols-axis span:empty{visibility:hidden}
/* A breakdown: label, bar, count. One grid for the whole list rather than
   one per row, so the rows share its tracks and every bar in a breakdown
   starts at the same place however long the label above or below it is.
   A row of its own would size its own label column and leave the bars
   ragged. */
.barlist{list-style:none;margin:8px 0 0;padding:0;display:grid;
  grid-template-columns:minmax(0,auto) minmax(48px,1fr) auto;
  gap:6px 10px;align-items:center;font-size:13px}
.barlist li{display:contents}
/* A label wraps to a second line rather than ending in an ellipsis: these
   are country names, referrers and addresses, and half of one of those
   tells the reader nothing they can act on. */
.barlist .bl-label{min-width:0;overflow-wrap:anywhere;hyphens:auto}
.barlist .bl-bar{min-width:0}
.barlist .bl-bar svg{display:block;width:100%;height:8px}
.barlist .bl-bar rect{fill:var(--accent,currentColor);opacity:.75}
.barlist .rest .bl-bar rect{opacity:.35}
.barlist .rest .bl-label{color:var(--muted)}
.barlist .bl-n{font-variant-numeric:tabular-nums;color:var(--muted);text-align:right}
/* The way to take a value out of the question, beside that value's figure.
   Quiet until it is wanted: it is on every row and must not compete with
   the numbers it sits next to. */
.barlist .bl-off{display:inline-block;width:16px;line-height:16px;text-align:center;
  border-radius:4px;color:var(--muted);text-decoration:none;font-size:15px}
.barlist .bl-off:hover,.barlist .bl-off:focus{color:var(--bg);background:var(--accent)}
.barlist .bl-off:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.barlist .bl-pct{opacity:.7}
.barlist .bl-label a{color:inherit;text-decoration:none;border-bottom:1px dotted var(--line)}
.barlist .bl-label a:hover,.barlist .bl-label a:focus{color:var(--accent);border-bottom-color:var(--accent)}
/* The row the screen is already narrowed to: its link leads back out. */
.barlist .on .bl-label a{color:var(--accent);border-bottom-style:solid}
.barlist .on .bl-bar rect{opacity:1}
/* Several breakdowns side by side, one per question. */
.panels{display:grid;grid-template-columns:repeat(auto-fit,minmax(260px,1fr));gap:18px}
.panels h3{margin:0 0 4px}
.panels>div{min-width:0}
/* The figures a statistics screen opens with. */
.stats{list-style:none;margin:0 0 14px;padding:0;display:grid;
  grid-template-columns:repeat(auto-fit,minmax(130px,1fr));gap:12px}
.stats li{display:flex;flex-direction:column;gap:1px;padding:10px 12px;min-width:0;
  border:1px solid var(--line);border-radius:8px;
  background:color-mix(in srgb,var(--line) 12%,transparent)}
.stats .stat-n{font-size:20px;font-weight:650;letter-spacing:-.01em;
  font-variant-numeric:tabular-nums;min-width:0;overflow-wrap:anywhere}
/* A tile holding text rather than a figure - a timestamp, a name - gets a
   size it can actually finish in. The big weight is for digits. */
/* Words break only where words break. A timestamp split after its month
   reads as two different dates, so a line is allowed to run long before a
   token is cut in half. */
.stats .stat-n.text{font-size:13.5px;font-weight:600;letter-spacing:0;line-height:1.35}
.stats .stat-n.text span{white-space:nowrap}
.stats .stat-k{color:var(--muted);font-size:12.5px}
.stats .stat-note{color:var(--muted);font-size:11.5px;opacity:.85}
/* What the screen is narrowed to, each with the way back out. */
.chips{list-style:none;margin:0 0 12px;padding:0;display:flex;flex-wrap:wrap;gap:8px}
.chips .chip{display:inline-flex;align-items:center;gap:6px;max-width:100%;
  padding:3px 4px 3px 9px;border:1px solid var(--line);border-radius:999px;font-size:12.5px;
  background:var(--panel)}
.chips .chip-k{color:var(--muted)}
.chips .chip-v{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600}
.chips .chip-x{display:inline-flex;align-items:center;justify-content:center;
  width:18px;height:18px;border-radius:999px;text-decoration:none;color:var(--muted);
  background:color-mix(in srgb,var(--line) 40%,transparent)}
.chips .chip-x:hover,.chips .chip-x:focus{color:var(--accent-ink);background:var(--danger)}
/* A select that takes several answers. It is given its own height rather
   than the one-line height every other control has, and a little more of
   the filter row, because the whole point is seeing what is chosen. */
.field select[multiple]{height:auto;min-height:0;padding:4px;line-height:1.5}
.field select[multiple] option{padding:3px 6px;border-radius:4px}
/* The filter row: dates and a switch, laid out like any other field row. */
/* Controls of different heights sit side by side here - a one-line select
   beside a list of three - so they hang from the top and their labels read
   as one row. The buttons keep to the bottom, next to the shortest of
   them, where a reader's hand expects them. */
.filters{display:flex;flex-wrap:wrap;gap:12px;align-items:flex-start}
/* A label's own line plus the gap under it, so the buttons stand level
   with the controls rather than with the deepest note on the row. */
.filters>.actions{align-self:flex-start;margin-top:calc(13px * 1.55 + 5px)}
.filters .field{margin:0;flex:1 1 150px;min-width:0}
.filters .field.multi{flex:1 1 230px}
.filters .field.search{flex:2 1 280px}
/* A window's longest name is "Everything recorded"; at the shared basis
   the box clipped it. A date and time box, by contrast, never needs more
   room than the value it holds. */
.filters .field.period{flex:1 1 200px}
.filters .field.when{flex:0 1 250px}
.filters .field.bots{flex:0 1 230px}
.filters .actions{margin-top:0}
@media (max-width:640px){
  .cols-axis.dense span:nth-last-child(2n),
  .cols-vals.dense span:nth-last-child(2n){visibility:hidden}
}
/* A row of figures is only printed in full while the figures have room to
   stand apart. Narrower than that, every second one steps back, then three
   in four, so what is left stays readable and evenly spaced instead of
   running together. Only a row that carries an entry under every column is
   thinned this way; an already-sparse axis would lose all of its labels.

   Counted from the end, so the last column keeps its figure whatever the
   count is. It is the newest hour or day, which is the one a reader came
   for; thinning from the front drops it on half of all charts. */
@container (max-width:520px){
  .cols-axis.dense span:nth-last-child(2n),
  .cols-vals.dense span:nth-last-child(2n){visibility:hidden}
}
@container (max-width:300px){
  .cols-axis.dense span:nth-last-child(4n+3),
  .cols-vals.dense span:nth-last-child(4n+3){visibility:hidden}
}
.qrwrap{display:flex;gap:18px;flex-wrap:wrap;align-items:flex-start}
.qrwrap form{flex:1 1 260px;min-width:0}
/* The big code on the QR card. Scoped to that card, because the floating
   panel uses the same class at 150: an unscoped img.qr has exactly the
   specificity of .qrfloat img, so whichever came last in this file won.
   This one did, and the panel's code drew at 220 inside a 174 box - out
   over the edge of its own card, and off the side of the page. */
.qrwrap img.qr{flex:none;width:220px;height:220px;
  border:1px solid var(--line);border-radius:8px;background:#fff}
details.group{border-top:1px solid var(--line);padding:10px 0 2px}
details.group:first-of-type{border-top:0}
details.group>summary{cursor:pointer;font-weight:600;padding:4px 0;list-style:revert}
details.group>summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
details.group[open]>summary{margin-bottom:6px}
.sso{margin:0 0 4px}
.sso .btn{display:block;text-align:center}
.divider{display:flex;align-items:center;gap:12px;color:var(--muted);margin:16px 0;font-size:.9em}
.divider::before,.divider::after{content:"";flex:1;height:1px;background:var(--line)}
.target-big{word-break:break-all;font-family:ui-monospace,SFMono-Regular,Menlo,monospace;
  font-size:1.05em;margin:14px 0;padding:12px;border:1px solid var(--line);border-radius:8px;
  background:color-mix(in srgb,var(--line) 18%,transparent)}
/* The share line under a password field: the same address, said quietly,
   so it reads as a consequence of the field above it rather than as a
   second thing to fill in. */
.sharepw{margin:0 0 14px;padding:0 0 0 10px;border-left:3px solid var(--line)}
.sharepw .note{margin:0}
.sharepw .target-big{margin:6px 0 0;font-size:.95em;padding:9px}
.sharepw .actions{margin-top:8px}
body.framed{margin:0;padding:0;height:100vh;overflow:hidden;display:flex;flex-direction:column}
.slink-frame{flex:1 1 auto;width:100%;border:0;display:block}
.card{background:var(--panel);border:1px solid var(--line);border-radius:var(--radius);
  box-shadow:var(--shadow);padding:18px;margin:0 0 16px}
.card h2{margin:0 0 4px;font-size:16px;font-weight:600}
.card h2+.hint{margin-top:0}
/* A long form is several sections in one card. Without a rule between them
   the headings float in the middle of the previous section's fields. */
.card h2~h2,.card>h3{margin-top:26px;padding-top:20px;border-top:1px solid var(--line)}
.card>h3{font-size:14px;font-weight:600}
.card h2~h2+.hint,.card>h3+.hint{margin-top:4px}
.hint{color:var(--muted);font-size:13px;margin:0 0 14px}
/* A status line with nothing in it yet still reserved its margin, which
   on the sign-in page opened a gap under the passkey button. It reappears
   the moment the script writes a message into it. */
.hint:empty{display:none}
h1{font-size:21px;font-weight:650;letter-spacing:-.01em;margin:0 0 4px}
.sub{color:var(--muted);font-size:13.5px;margin:0 0 18px}
label{display:block;font-size:13px;line-height:1.55;font-weight:550;margin:0 0 5px}
input[type=text],input[type=email],input[type=url],input[type=number],input[type=password],
input[type=date],input[type=time],input[type=datetime-local],input[type=search],select,textarea{
  width:100%;padding:9px 11px;border:1px solid var(--line);border-radius:8px;background:var(--bg);
  color:var(--ink);font:inherit;font-size:14px}
textarea{min-height:68px;resize:vertical}
input:focus,select:focus,textarea:focus{outline:2px solid var(--accent);outline-offset:-1px;border-color:var(--accent)}
.field{margin:0 0 14px}
.field .note{font-size:12px;color:var(--muted);margin:5px 0 0}
.row{display:flex;gap:12px;flex-wrap:wrap}
.row>*{flex:1 1 180px;min-width:0}
/* One domain to copy a link onto: the tick, and the directory on that
   domain to put it in. Beside each other where there is room, stacked
   where there is not, and the tick centred against the select rather
   than against its label. */
.alsodomain{display:grid;grid-template-columns:minmax(9rem,1fr) 2fr;
  gap:2px 16px;align-items:center;margin:0 0 12px}
.alsodomain .check,.alsodomain .field{margin:0}
@media (max-width:620px){
  .alsodomain{grid-template-columns:1fr;gap:6px}
}
.check{display:flex;align-items:flex-start;gap:8px;margin:0 0 9px;font-size:14px}
.check input{margin-top:3px;flex:none}
.check label{margin:0;font-weight:400}
button,.btn{display:inline-block;padding:9px 15px;border-radius:8px;border:1px solid var(--accent);
  background:var(--accent);color:var(--accent-ink);font:inherit;font-size:14px;font-weight:550;
  cursor:pointer;text-decoration:none;text-align:center}
button:hover,.btn:hover{filter:brightness(1.06)}
button.secondary,.btn.secondary{background:transparent;color:var(--ink);border-color:var(--line)}
button.danger,.btn.danger{background:transparent;color:var(--danger);border-color:var(--danger)}
button.link{background:none;border:none;color:var(--accent);padding:0;font-weight:400;
  text-decoration:underline;width:auto}
button.small,.btn.small{padding:5px 10px;font-size:13px}
/* The one of a row of choices you are already looking at: the same shape as
   the links beside it, and plainly not another one of them. */
.btn.current{background:var(--line);border-color:var(--line);color:var(--ink);cursor:default}
/* Icon buttons: square, quiet until pointed at, and large enough to hit on
   a touch screen even though the glyph inside is 16px. */
.iconbtn{display:inline-flex;align-items:center;justify-content:center;gap:6px;width:32px;height:32px;
  padding:0;border:1px solid var(--line);border-radius:8px;background:transparent;color:var(--muted)}
.iconbtn.haslabel{width:auto;padding:0 11px;font-size:13px}
.iconbtn:hover{color:var(--ink);border-color:var(--muted);filter:none}
.iconbtn:focus-visible{outline:2px solid var(--accent);outline-offset:1px}
.iconbtn .ic-done{display:none}
.iconbtn.copied{color:var(--ok);border-color:var(--ok)}
.iconbtn.copied .ic-idle{display:none}
.iconbtn.copied .ic-done{display:inline}
.iconbtn.copyfail{color:var(--danger);border-color:var(--danger)}
svg.ic{flex:none;vertical-align:-3px}
/* The marker on a link that opens in a new tab. */
.ic-out{opacity:.5;margin-left:4px}
a:hover .ic-out{opacity:1}
.rowtools{display:flex;gap:6px;align-items:center;justify-content:flex-end}
.rowtools form{margin:0;display:inline-flex}
.actions{display:flex;gap:9px;flex-wrap:wrap;align-items:center;margin-top:16px}
.actions.tight{margin-top:0}
/* The button that applies a row of filters lines up with the controls it
   applies, rather than hanging below them under a blank label. */
.filterdo{align-self:flex-end;margin-bottom:14px;flex:0 0 auto}
.alert{padding:11px 13px;border-radius:8px;margin:0 0 16px;font-size:14px;border:1px solid}
.alert.err{background:color-mix(in srgb,var(--danger) 9%,transparent);border-color:var(--danger);color:var(--danger)}
.alert.ok{background:color-mix(in srgb,var(--ok) 10%,transparent);border-color:var(--ok);color:var(--ok)}
.alert.info{background:color-mix(in srgb,var(--accent) 9%,transparent);border-color:var(--accent);color:var(--accent)}
table{width:100%;border-collapse:collapse;font-size:14px}
th,td{text-align:left;padding:9px 10px;border-bottom:1px solid var(--line);vertical-align:top}
th{font-size:12px;text-transform:uppercase;letter-spacing:.05em;color:var(--muted);font-weight:600}
tr:last-child td{border-bottom:0}
td.num{text-align:right;font-variant-numeric:tabular-nums}
/* The second line of a table cell: a city under its country, an edge
   location under its network, a language under its browser. There was no
   rule for this at all, which is why those pairs ran together into one
   word - "IsraelTel Aviv", "Chromeen-us" - instead of stacking. */
.sub-cell{display:block;margin-top:2px;color:var(--muted);font-size:12px;
  line-height:1.35;overflow-wrap:anywhere}
/* A timestamp or an address reads left to right whatever surrounds it, is
   never split mid-value, and is not pushed to the right-hand edge the way a
   quantity is: it is an identifier, not a figure to compare down a column. */
td.when{text-align:left;white-space:nowrap;font-variant-numeric:tabular-nums;
  direction:ltr;unicode-bidi:isolate}
td.addr,td.addr a{text-align:left;overflow-wrap:anywhere;
  font-variant-numeric:tabular-nums;direction:ltr;unicode-bidi:isolate}
/* Nearly every cell is a way into the filter. Painting them all in the
   accent colour would turn a table of facts into a wall of blue, so a cell
   reads as text and shows what it is only under the pointer, the way a bar
   label does. */
.cards-sm td a{color:inherit;text-decoration:none;
  border-bottom:1px dotted color-mix(in srgb,var(--line) 70%,transparent)}
.cards-sm td a:hover,.cards-sm td a:focus{color:var(--accent);border-bottom-color:var(--accent)}
.cards-sm td a:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:2px}
/* A heading is the control that sorts by its column, so it reads as a
   heading and not as a link, with the arrow saying which way round it is.
   The arrow is spaced away from the word rather than glued to it. */
.cards-sm th a{color:inherit;text-decoration:none;white-space:nowrap}
.cards-sm th a:hover,.cards-sm th a:focus{color:var(--accent)}
.cards-sm th a:focus-visible{outline:2px solid var(--accent);outline-offset:2px;border-radius:2px}
.cards-sm th[aria-sort] a{color:var(--accent)}
.cards-sm th .sorted{margin-left:4px;font-size:11px}
/* The row under a table: paging on the left, size and export on the right. */
.tablefoot{display:flex;gap:9px;flex-wrap:wrap;align-items:center;margin-top:14px}
.tablefoot .grow{flex:1 1 auto;min-width:0}
.tablefoot .pagenote{color:var(--muted);font-size:12.5px;white-space:nowrap}
/* A table that does not fit says so: the edge fades where there is more
   to the right, and the tools column stays reachable rather than being
   the first thing to disappear. */
.tablewrap{overflow-x:auto;margin:0 -4px;
  background:linear-gradient(to right,var(--panel) 30%,transparent),
    linear-gradient(to left,var(--panel) 30%,transparent) 100% 0,
    linear-gradient(to right,rgba(0,0,0,.08),transparent),
    linear-gradient(to left,rgba(0,0,0,.08),transparent) 100% 0;
  background-repeat:no-repeat;background-size:36px 100%,36px 100%,10px 100%,10px 100%;
  background-attachment:local,local,scroll,scroll}
.tablewrap table{min-width:100%}
.target{display:block;max-width:40ch;overflow:hidden;text-overflow:ellipsis;white-space:nowrap;color:var(--muted);font-size:13px}
.empty{text-align:center;color:var(--muted);padding:28px 10px;font-size:14px}
.pager{display:flex;gap:9px;justify-content:flex-end;margin-top:14px}
.otp{font-size:27px;letter-spacing:.42em;text-align:center;font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;padding:12px}
.cf-turnstile{margin:0 0 14px;min-height:65px}
.center{text-align:center}
.count{font-size:38px;font-weight:650;font-variant-numeric:tabular-nums;margin:8px 0}
.dest{word-break:break-all;font-size:14px;margin:0 0 18px}
footer.foot{color:var(--muted);font-size:12px;text-align:center;padding:22px 16px}
footer.foot div+div{margin-top:4px}
.kv{display:grid;grid-template-columns:auto 1fr;gap:5px 14px;font-size:13.5px;margin:0}
.kv dt{color:var(--muted)}
.kv dd{margin:0;word-break:break-word}
.grants{border:1px solid var(--line);border-radius:8px;padding:10px 12px;margin:0 0 10px}
.grants legend{padding:0 6px}
.ogcard{border:1px solid var(--line);border-radius:10px;overflow:hidden;max-width:520px;background:var(--bg)}
.ogimg{aspect-ratio:1.91/1;background:var(--line);display:flex;align-items:center;justify-content:center}
.ogimg img{width:100%;height:100%;object-fit:cover;display:block}
.ogimg-none{color:var(--muted);font-size:13px}
.ogbody{padding:10px 12px}
.oghost{font-size:11.5px;color:var(--muted);text-transform:uppercase;letter-spacing:.04em}
.ogtitle{font-weight:600;margin:2px 0}
.ogdesc{font-size:13px;color:var(--muted)}
.tools{display:flex;gap:7px;flex-wrap:wrap}
.tools form{display:inline-flex;gap:6px;align-items:center}
.tools input[type=text]{width:auto;min-width:9rem;padding:5px 8px;font-size:13px}
/* A tall viewport with a short card: put it where the eye already is. */
.wrap.narrow{padding-top:max(16px,min(12vh,96px))}
@media (max-width:620px){
  .wrap{padding:12px}
  header.top .wrap{gap:6px 8px}
  .acct{margin-left:auto}
  .acct .who{max-width:46vw;overflow:hidden;text-overflow:ellipsis}
  .hostpick select{min-width:7rem}
  .target{max-width:none;white-space:normal;word-break:break-all}
  /* A row of a link listing is wider than a phone, and the columns that
     fall off the right are the ones with the controls on them. Below this
     width each row becomes a stacked block instead. */
  .cards-sm thead{display:none}
  .cards-sm,.cards-sm tbody,.cards-sm tr,.cards-sm td{display:block}
  .cards-sm tr{padding:10px 0;border-bottom:1px solid var(--line)}
  .cards-sm tr:last-child{border-bottom:0}
  .cards-sm td{border:0;padding:2px 10px}
  .cards-sm td.num,.cards-sm td.when{text-align:left;font-size:13px;color:var(--muted)}
  .cards-sm .rowtools{justify-content:flex-start;margin-top:8px}
  .tablewrap{background:none}
}
`.trim();

export const JS = `
(function () {
  'use strict';

  // Lets CSS hide controls that only exist for the no-JavaScript path.
  document.documentElement.classList.add('js');

  // The two halves of one address: the directory select carries its own
  // domain inside its value, the way the server reads it, so the place is
  // taken from there rather than paired together from two controls that
  // can disagree. The QR panel and the share line both read it this way.
  var place = function (dirSel) {
    var raw = String((dirSel && dirSel.value) || '');
    var cut = raw.indexOf('/');
    if (cut < 0) return { host: raw, dir: '' };
    return { host: raw.slice(0, cut), dir: raw.slice(cut + 1).replace(/^\\/+|\\/+$/g, '') };
  };

  // The same shape the server accepts, so a half-typed path asks for
  // nothing rather than producing a request that can only be refused.
  var usable = function (value) {
    var v = String(value || '').replace(/^\\/+|\\/+$/g, '');
    return v !== '' && /^[A-Za-z0-9_-]+(\\/[A-Za-z0-9_-]+)*$/.test(v) ? v : '';
  };

  // A password carried in the fragment: \`#${HASH_PREFIX}secret\`.
  //
  // A fragment never reaches the server, so this is the only place it can
  // be read. It is cleared from the address bar before anything else
  // happens, so it does not survive into the next page, get carried to the
  // destination by the redirect, or sit in the history for the next person
  // at this machine.
  //
  // It is never written into the field, either: it stays in this closure
  // and is posted from there, so the prompt can be put away and nothing is
  // left in the page for a bystander, an extension or the elements panel
  // to read back. A closed shadow root would not do instead - an input
  // inside one is not part of the form and never gets submitted.
  var unlock = document.querySelector('[data-slink-unlock]');
  if (unlock && location.hash) {
    var carried = '';
    var parts = location.hash.replace(/^#/, '').split('&');
    for (var i = 0; i < parts.length; i++) {
      var eq = parts[i].indexOf('=');
      if (eq < 0) continue;
      var named = parts[i].slice(0, eq);
      if (named !== '${PASSWORD_PARAM}' && named !== '${LEGACY_PASSWORD_PARAM}') continue;
      var raw = parts[i].slice(eq + 1).replace(/\\+/g, ' ');
      try { carried = decodeURIComponent(raw); } catch (e) { carried = raw; }
      break;
    }
    if (carried) {
      try {
        history.replaceState(null, '', location.pathname + location.search);
      } catch (e) {
        location.hash = '';
      }

      var pwField = unlock.querySelector('input[type="password"]');
      var pwBox = unlock.querySelector('[data-slink-unlock-field]');
      var pwGo = unlock.querySelector('[data-slink-unlock-go]');
      var pwSay = unlock.querySelector('[data-slink-unlock-msg]');
      var pwAsk = function (on) {
        if (pwBox) pwBox.hidden = !on;
        if (pwGo) pwGo.hidden = !on;
      };
      var pwFail = function (message) {
        carried = '';
        pwAsk(true);
        if (pwSay) pwSay.textContent = message;
        // The challenge token is spent whether or not the answer was
        // right, so the widget has to be asked for another one.
        try {
          if (window.turnstile && window.turnstile.reset) window.turnstile.reset();
        } catch (e) {}
        if (pwField) { try { pwField.focus(); } catch (e) {} }
      };

      // Anything without fetch falls back to what this did before: fill
      // the field in and submit the form.
      var pwPost = window.fetch && window.FormData && window.URLSearchParams
        ? function () {
            var sending = new FormData(unlock);
            sending.set('password', carried);
            window.fetch(unlock.getAttribute('action') || location.pathname, {
              method: 'POST',
              credentials: 'same-origin',
              redirect: 'manual',
              headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
              body: new URLSearchParams(sending).toString()
            }).then(function (res) {
              // A redirect we are not allowed to read is the success: the
              // unlock cookie arrived with it, so asking for the link
              // again now goes straight through.
              if (res.type === 'opaqueredirect' || res.status === 0 ||
                  (res.status > 299 && res.status < 400)) {
                carried = '';
                location.replace(location.pathname + location.search);
                return;
              }
              pwFail('That password was not accepted. Type it to try again.');
            }, function () {
              pwFail('The link could not be opened just now. Type the password to try again.');
            });
          }
        : function () {
            if (pwField) pwField.value = carried;
            pwAsk(true);
            unlock.submit();
          };

      pwAsk(false);
      if (pwSay) pwSay.textContent = 'Opening the link…';

      // Wait for the challenge to produce a token, then send. If it never
      // arrives the prompt comes back, rather than the page sitting there
      // looking like it is still working.
      var waited = 0;
      var poll = setInterval(function () {
        var token = unlock.querySelector('[name="cf-turnstile-response"]');
        if (!unlock.querySelector('.cf-turnstile') || (token && token.value)) {
          clearInterval(poll);
          pwPost();
        } else if (++waited > 60) {
          clearInterval(poll);
          pwFail('The check did not finish. Type the password to try again.');
        }
      }, 250);
    }
  }

  // The domain picker in the header applies as soon as it changes.
  var picker = document.querySelector('[data-slink-autosubmit] select');
  if (picker) {
    picker.addEventListener('change', function () {
      var form = picker.form;
      if (form) form.submit();
    });
  }

  // Domain and Directory describe one choice between them, so the second
  // is narrowed to the first. Every option is in the markup for a browser
  // without JavaScript, which is why this prunes rather than fetches; the
  // submit checks the pair whichever way it arrives. Two pages use it: the
  // create form, where a place belongs to exactly one domain, and the links
  // filter, where a directory name can exist on several and "All domains"
  // is a choice.
  var dirPick = document.querySelector('select[data-slink-places]');
  var hostPick = document.getElementById('f_host');
  if (dirPick && hostPick) {
    var every = [];
    for (var p = 0; p < dirPick.options.length; p++) {
      var src = dirPick.options[p];
      every.push({ value: src.value, label: src.textContent, host: src.getAttribute('data-host') });
    }
    // The domains an option belongs to, space separated. An option naming
    // none belongs to all of them - that is the filter's "Anywhere" row -
    // and so does every option while the domain chosen is "all".
    var fits = function (owners, want) {
      if (owners === null || want === 'all') return true;
      var list = owners.split(' ');
      for (var r = 0; r < list.length; r++) if (list[r] === want) return true;
      return false;
    };
    var narrow = function (keep) {
      var want = hostPick.value;
      while (dirPick.options.length) dirPick.remove(0);
      for (var q = 0; q < every.length; q++) {
        if (!fits(every[q].host, want)) continue;
        var made = new Option(every[q].label, every[q].value);
        if (every[q].host !== null) made.setAttribute('data-host', every[q].host);
        dirPick.add(made);
      }
      if (keep) dirPick.value = keep;
      if (!dirPick.value && dirPick.options.length) dirPick.selectedIndex = 0;
    };
    hostPick.addEventListener('change', function () { narrow(dirPick.value); });
    narrow(dirPick.value);
  }

  // Bulk selection on the search page. Without JavaScript the checkboxes
  // still work one by one; these only save the clicking.
  var batch = document.querySelector('[data-slink-batch]');
  if (batch) {
    var setAll = function (on) {
      var boxes = batch.querySelectorAll('[data-slink-pick]');
      for (var i = 0; i < boxes.length; i++) boxes[i].checked = on;
    };
    var all = batch.querySelector('[data-slink-pick-all]');
    var none = batch.querySelector('[data-slink-pick-none]');
    if (all) all.addEventListener('click', function () { setAll(true); });
    if (none) none.addEventListener('click', function () { setAll(false); });
  }

  // Delayed-redirect interstitial. The destination is carried in a data
  // attribute; a <meta http-equiv="refresh"> in the page is the no-JS path.
  var hold = document.querySelector('[data-slink-redirect]');
  if (hold) {
    var dest = hold.getAttribute('data-slink-redirect');
    var left = parseInt(hold.getAttribute('data-slink-delay') || '0', 10);
    // The number the visitor watches is in the card; the element holding
    // the destination is an empty hidden one further down. Searching the
    // document rather than inside it is what makes the digits move.
    var out = document.querySelector('[data-slink-count]');
    var tick = function () {
      if (out) out.textContent = String(left);
      if (left <= 0) { window.location.replace(dest); return; }
      left -= 1;
      window.setTimeout(tick, 1000);
    };
    tick();
  }

  // Destructive actions confirm before submitting.
  document.addEventListener('submit', function (ev) {
    var form = ev.target;
    if (!(form instanceof HTMLFormElement)) return;
    var msg = form.getAttribute('data-confirm');
    if (msg && !window.confirm(msg)) { ev.preventDefault(); return; }
    var btn = form.querySelector('button[type=submit],button:not([type])');
    if (btn && !form.hasAttribute('data-no-busy')) {
      window.setTimeout(function () { btn.disabled = true; }, 0);
    }
  });

  // Copy a short link to the clipboard.
  //
  // The confirmation is a class rather than new text, so the button keeps
  // its size and a row does not jump. The accessible name changes with it,
  // because a colour swap alone says nothing to a screen reader, and a
  // failure says so instead of looking like success.
  document.addEventListener('click', function (ev) {
    var el = ev.target.closest ? ev.target.closest('[data-copy]') : null;
    if (!el) return;
    ev.preventDefault();
    var value = el.getAttribute('data-copy');
    var was = el.getAttribute('aria-label') || el.textContent;
    var settle = function (cls, say) {
      el.classList.add(cls);
      el.setAttribute('aria-label', say);
      window.setTimeout(function () {
        el.classList.remove(cls);
        el.setAttribute('aria-label', was);
      }, 1400);
    };
    var done = function () { settle('copied', el.getAttribute('data-copied-label') || 'Copied'); };
    var failed = function () { settle('copyfail', 'Could not copy. Select the link and copy it.'); };

    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard.writeText(value).then(done, failed);
      return;
    }
    // No clipboard API: an insecure origin, or an older browser. The old
    // selection route still works in both.
    try {
      var pad = document.createElement('textarea');
      pad.value = value;
      pad.setAttribute('readonly', '');
      pad.style.position = 'fixed';
      pad.style.opacity = '0';
      document.body.appendChild(pad);
      pad.select();
      var ok = document.execCommand && document.execCommand('copy');
      document.body.removeChild(pad);
      if (ok) { done(); } else { failed(); }
    } catch (e) {
      failed();
    }
  });

  // Code entry: digits only, submit as soon as it is complete.
  var code = document.querySelector('[data-slink-code]');
  if (code) {
    code.focus();
    code.addEventListener('input', function () {
      var want = parseInt(code.getAttribute('maxlength') || '6', 10);
      code.value = code.value.replace(/[^0-9]/g, '').slice(0, want);
      if (code.value.length === want) {
        var form = code.form;
        // Only auto-submit once Turnstile has produced a token.
        var token = form && form.querySelector('[name="cf-turnstile-response"]');
        if (form && (!token || token.value)) form.requestSubmit();
      }
    });
  }

  // ---------------------------------------------------------- passkeys
  //
  // Everything here is progressive: the buttons start hidden and are only
  // revealed once this browser is known to support WebAuthn, so a browser
  // that cannot do it never shows a control that would fail.

  var b64url = function (buffer) {
    var bytes = new Uint8Array(buffer);
    var out = '';
    for (var i = 0; i < bytes.length; i++) out += String.fromCharCode(bytes[i]);
    return btoa(out).replace(/\\+/g, '-').replace(/\\//g, '_').replace(/=+$/, '');
  };

  var fromB64url = function (value) {
    var padded = String(value).replace(/-/g, '+').replace(/_/g, '/');
    while (padded.length % 4) padded += '=';
    var raw = atob(padded);
    var bytes = new Uint8Array(raw.length);
    for (var i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
    return bytes;
  };

  var postJson = function (url, payload) {
    return fetch(url, {
      method: 'POST',
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload)
    }).then(function (res) {
      return res.json().catch(function () { return {}; }).then(function (data) {
        if (!res.ok || data.error) {
          throw new Error(data.error || 'That did not work. Please try again.');
        }
        return data;
      });
    });
  };

  var hasWebAuthn = function () {
    return !!(window.PublicKeyCredential && navigator.credentials && navigator.credentials.get);
  };

  // Adding a passkey, on the account's own page.
  var add = document.querySelector('[data-slink-passkey-add]');
  if (add) {
    var addBtn = add.querySelector('[data-slink-passkey-go]');
    var addMsg = add.querySelector('[data-slink-passkey-msg]');
    var nameField = add.querySelector('[data-slink-passkey-name]');
    // Say so rather than leaving a field with no button beside it.
    if (!hasWebAuthn() && addMsg) {
      addMsg.textContent = 'This browser cannot use passkeys. The emailed code still works.';
    }
    if (addBtn && hasWebAuthn()) {
      addBtn.hidden = false;
      addBtn.addEventListener('click', function () {
        addBtn.disabled = true;
        if (addMsg) addMsg.textContent = 'Follow your device’s prompt…';
        var token = add.getAttribute('data-token');
        postJson('/admin/passkeys/register/begin', { _csrf: token })
          .then(function (opts) {
            return navigator.credentials.create({
              publicKey: {
                challenge: fromB64url(opts.challenge),
                rp: opts.rp,
                user: {
                  id: new TextEncoder().encode(opts.user.id),
                  name: opts.user.name,
                  displayName: opts.user.displayName
                },
                pubKeyCredParams: opts.algorithms.map(function (alg) {
                  return { type: 'public-key', alg: alg };
                }),
                timeout: opts.timeout,
                attestation: 'none',
                excludeCredentials: (opts.exclude || []).map(function (id) {
                  return { type: 'public-key', id: fromB64url(id) };
                }),
                authenticatorSelection: { residentKey: 'preferred', userVerification: 'preferred' }
              }
            }).then(function (credential) {
              if (!credential) throw new Error('No passkey was created.');
              return postJson('/admin/passkeys/register/finish', {
                _csrf: token,
                token: opts.token,
                name: nameField ? nameField.value : '',
                attestationObject: b64url(credential.response.attestationObject),
                clientDataJSON: b64url(credential.response.clientDataJSON)
              });
            });
          })
          .then(function () {
            window.location.assign('/admin/passkeys?m=passkey.added');
          })
          .catch(function (err) {
            addBtn.disabled = false;
            if (addMsg) {
              addMsg.textContent =
                err && err.name === 'NotAllowedError'
                  ? 'That was cancelled, or it timed out.'
                  : (err && err.message) || 'That did not work.';
            }
          });
      });
    }
  }

  // Signing in with a passkey, on the sign-in page. The whole block is
  // revealed at once, so a browser that cannot do this shows nothing at
  // all rather than a dead control.
  var login = document.querySelector('[data-slink-passkey-login]');
  if (login && hasWebAuthn()) {
    var inBtn = login.querySelector('[data-slink-passkey-go]');
    var inMsg = login.querySelector('[data-slink-passkey-msg]');
    if (inBtn) {
      login.hidden = false;
      inBtn.addEventListener('click', function () {
        inBtn.disabled = true;
        if (inMsg) inMsg.textContent = 'Follow your device’s prompt…';
        var token = login.getAttribute('data-token');
        postJson('/__slink/passkey/login/begin', { _csrf: token })
          .then(function (opts) {
            return navigator.credentials.get({
              publicKey: {
                challenge: fromB64url(opts.challenge),
                rpId: opts.rpId,
                timeout: opts.timeout,
                userVerification: 'preferred'
              },
              mediation: 'optional'
            }).then(function (assertion) {
              if (!assertion) throw new Error('No passkey was offered.');
              return postJson('/__slink/passkey/login/finish', {
                _csrf: token,
                token: opts.token,
                next: login.getAttribute('data-next') || '/admin',
                id: assertion.id,
                authenticatorData: b64url(assertion.response.authenticatorData),
                clientDataJSON: b64url(assertion.response.clientDataJSON),
                signature: b64url(assertion.response.signature)
              });
            });
          })
          .then(function (done) {
            window.location.assign(done.next || '/admin');
          })
          .catch(function (err) {
            inBtn.disabled = false;
            if (inMsg) {
              inMsg.textContent =
                err && err.name === 'NotAllowedError'
                  ? 'That was cancelled, or no passkey was available.'
                  : (err && err.message) || 'That did not work.';
            }
          });
      });
    }
  }

  // The QR that follows the shortcut field.
  //
  // The code encodes the short URL, which is known from the form alone, so
  // this works on the create screen before the link exists. It is filled in
  // here rather than server-side because it has to track what is being
  // typed, and it stays hidden until there is a shortcut to encode.
  var qrBox = document.querySelector('[data-slink-qr]');
  if (qrBox) {
    var qrImg = qrBox.querySelector('img');
    var qrLabel = qrBox.querySelector('[data-slink-qr-label]');
    var pathField = document.querySelector(
      '[name="' + (qrBox.getAttribute('data-path-field') || 'path') + '"]'
    );
    var dirField = document.querySelector(
      'select[name="' + (qrBox.getAttribute('data-dir-field') || 'dir') + '"]'
    );
    var hostField = document.querySelector('select[name="host"]');
    var timer = null;

    // The directory is half of the short link and was being left out, so a
    // link in a directory advertised a code for a shortcut at the domain
    // root - a working code for the wrong link, which is worse than none.
    var paint = function () {
      var at = place(dirField);
      var segment = usable(pathField && pathField.value);
      var host = at.host || (hostField && hostField.value) || qrBox.getAttribute('data-host') || '';
      var dir = usable(at.dir);
      if (!segment || !host) {
        qrBox.hidden = true;
        return;
      }
      var path = dir ? dir + '/' + segment : segment;
      var logo = qrBox.getAttribute('data-logo');
      var src =
        qrBox.getAttribute('data-base') +
        '?host=' + encodeURIComponent(host) +
        '&path=' + encodeURIComponent(path) +
        '&size=300' +
        '&ecc=' + encodeURIComponent(qrBox.getAttribute('data-ecc') || 'M') +
        (logo
          ? '&logo=' + encodeURIComponent(logo) +
            '&logoscale=' + encodeURIComponent(qrBox.getAttribute('data-logoscale') || '')
          : '');
      if (qrImg) {
        qrImg.hidden = false;
        if (qrImg.getAttribute('src') !== src) qrImg.setAttribute('src', src);
      }
      if (qrLabel) qrLabel.textContent = host + '/' + path;
      qrBox.hidden = false;
    };

    var schedule = function () {
      window.clearTimeout(timer);
      timer = window.setTimeout(paint, 250);
    };

    if (pathField) {
      pathField.addEventListener('input', schedule);
      pathField.addEventListener('change', schedule);
    }
    if (dirField) dirField.addEventListener('change', schedule);
    // The domain select rewrites the directory list rather than the value
    // read above, so this still has to be listened for.
    if (hostField) hostField.addEventListener('change', schedule);
    paint();
  }

  // The link to share with the password inside it. The password is still
  // being typed, and on the create screen so are the domain, the directory
  // and the shortcut, so this is drawn from what the form holds right now
  // rather than from anything saved.
  var share = document.querySelector('[data-slink-share]');
  if (share) {
    var shareOut = share.querySelector('[data-slink-share-url]');
    var shareCopy = share.querySelector('[data-copy]');
    var sharePw = document.querySelector('[data-slink-share-password]');
    var shareNamed = function (attr, prefix) {
      var named = share.getAttribute(attr);
      return named ? document.querySelector(prefix + '[name="' + named + '"]') : null;
    };
    var sharePath = shareNamed('data-path-field', '');
    var shareDir = shareNamed('data-dir-field', 'select');
    var shareHost = sharePath ? document.querySelector('select[name="host"]') : null;

    var shareDraw = function () {
      var secret = sharePw ? String(sharePw.value || '') : '';
      var atHost = share.getAttribute('data-host') || '';
      var atPath = share.getAttribute('data-path') || '';
      // Where the screen carries the fields, they are the truth; the
      // attributes are for the screen that has none of them to read.
      if (sharePath) {
        var at = place(shareDir);
        var segment = usable(sharePath.value);
        var dir = usable(at.dir);
        atHost = at.host || (shareHost && shareHost.value) || atHost;
        atPath = segment ? (dir ? dir + '/' + segment : segment) : '';
      }
      if (!secret || !atHost || !atPath) {
        share.hidden = true;
        return;
      }
      var made = 'https://' + atHost + '/' + atPath + '#${HASH_PREFIX}' + encodeURIComponent(secret);
      if (shareOut) shareOut.textContent = made;
      if (shareCopy) shareCopy.setAttribute('data-copy', made);
      share.hidden = false;
    };

    if (sharePw) {
      sharePw.addEventListener('input', shareDraw);
      sharePw.addEventListener('change', shareDraw);
    }
    if (sharePath) {
      sharePath.addEventListener('input', shareDraw);
      sharePath.addEventListener('change', shareDraw);
    }
    if (shareDir) shareDir.addEventListener('change', shareDraw);
    if (shareHost) shareHost.addEventListener('change', shareDraw);
    shareDraw();
  }

  // Suggest the shortcut path from the destination when the field is empty.
  var slug = document.querySelector('[data-slink-slug]');
  if (slug) {
    slug.addEventListener('input', function () {
      slug.setCustomValidity(
        /^[A-Za-z0-9_-]+(\\/[A-Za-z0-9_-]+)*$/.test(slug.value) || slug.value === ''
          ? ''
          : 'Use letters, digits, underscore and hyphen, with / between segments.'
      );
    });
  }
})();
`.trim();

/**
 * The cache key for the three static assets, derived from the assets.
 *
 * This was a number to bump by hand whenever their bodies changed. It was
 * never once bumped -- it read `11` from the first commit of this
 * repository to the day this was written -- while the stylesheet under it
 * was rewritten repeatedly. They are served `immutable` for a year, so
 * every browser holding a copy kept a stylesheet that no longer matched
 * the markup, and a CSS fix could be deployed, verified in the file, and
 * still be invisible to the person who reported the bug. A step that must
 * be remembered on every change to a file that changes often is a step
 * that will be missed; this cannot be.
 *
 * FNV-1a over the bodies: not a secure digest, and it does not need to be.
 * The only requirement is that it changes when they change, and that it
 * does not change when they do not, so `immutable` keeps on meaning it.
 */
export function assetVersion(...parts) {
  let hash = 0x811c9dc5;
  // The FNV prime, by shifts, so this stays in 32 bits without rounding
  // through a double on the way.
  const mix = (code) => {
    hash ^= code;
    hash = (hash + ((hash << 1) + (hash << 4) + (hash << 7) + (hash << 8) + (hash << 24))) >>> 0;
  };
  for (const part of parts) {
    // Each body's length goes in ahead of the body. Without it the parts
    // are one run of characters, and a byte moving across the join between
    // two of them cancels out: a change to both files that happened to
    // balance would keep the old version and the old cached copy.
    const n = part.length;
    mix(n & 0xff);
    mix((n >>> 8) & 0xff);
    mix((n >>> 16) & 0xff);
    mix((n >>> 24) & 0xff);
    for (let i = 0; i < n; i++) mix(part.charCodeAt(i));
  }
  return hash.toString(36);
}

export const ASSET_VERSION = assetVersion(CSS, JS, LOGO_SVG);

/**
 * Serve a static asset, or null when the path is not one.
 *
 * These go through harden() like every other response. They are answered
 * before configuration is even loaded, so without it a browser whose very
 * first request here is for the stylesheet would get no HSTS, and the
 * script would be served without `nosniff`.
 *
 * `store: true` keeps each asset's own caching; the SVG's stricter policy
 * is re-applied after hardening because that one has to stay inert.
 */
const SVG_CSP = "default-src 'none'; style-src 'unsafe-inline'; sandbox";
const IMMUTABLE = 'public, max-age=31536000, immutable';

export function serveAsset(pathname) {
  if (pathname === ASSET_PREFIX + '/app.css') {
    return harden(
      new Response(CSS, {
        headers: { 'Content-Type': 'text/css; charset=utf-8', 'Cache-Control': IMMUTABLE },
      }),
      { store: true }
    );
  }
  if (pathname === ASSET_PREFIX + '/app.js') {
    return harden(
      new Response(JS, {
        headers: { 'Content-Type': 'text/javascript; charset=utf-8', 'Cache-Control': IMMUTABLE },
      }),
      { store: true }
    );
  }
  if (pathname === ASSET_PREFIX + '/logo.svg') {
    const response = harden(
      new Response(LOGO_SVG, {
        headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': IMMUTABLE },
      }),
      { store: true }
    );
    // An SVG is active content when a browser navigates straight to it, so
    // this one keeps the inert policy rather than the ordinary page one.
    response.headers.set('Content-Security-Policy', SVG_CSP);
    return response;
  }
  return null;
}
