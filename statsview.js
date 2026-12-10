/**
 * statsview.js - the parts of a statistics screen that do not care whose
 * arrivals they are.
 *
 * There are two such screens: one link's, reached from its edit page, and
 * every link's, which is its own tab. They ask the same questions and must
 * answer them the same way, so the panels, the chips, the glance figures,
 * the time charts, the filter form and the arrivals table live here once
 * and are handed a `href` instead of knowing which page they are on.
 *
 * `href(changes)` returns this screen's own URL with those query parameters
 * added, replaced or (with null) removed. That one function is the whole
 * difference between the two callers: every drill-down, every chip's way
 * out and every table cell is built from it, so a screen that adds a filter
 * of its own gets working links everywhere without touching this file.
 *
 * Nothing here reads the store or decides who may see what. It is handed
 * rows that were already filtered by permission and a summary already
 * computed, and turns them into markup.
 */

import {
  CHANNEL_LABELS,
  channelOf,
  DEVICE_LABELS,
  FACET_BY_KEY,
  FACETS,
  facetLabel,
  NONE,
  slotLabel,
  TABLE_ROWS,
  TABLE_SIZES,
  whereFrom,
} from './hits.js';
import { barList, chips, columnChart, field, hidden, select, statRow } from './views.js';
import { esc, fmtTime } from './util.js';

/** The facets a screen covering a single link has no use for. */
export const WIDE_FACETS = FACETS.filter((f) => f.wide);
export const NARROW_FACETS = FACETS.filter((f) => !f.wide);

/** A facet by name, for the screens that lay their panels out by hand. */
export function facet(key) {
  return FACET_BY_KEY.get(key);
}

/**
 * One breakdown: its heading, its bars, and a link out of every bar.
 *
 * Clicking a bar narrows the screen to that value; clicking the one already
 * chosen widens it again, which is also why it is still drawn.
 */
export function facetPanel(f, entries, total, { href, chosen = null, note = '' }) {
  const rows = (entries || []).map((e) => {
    if (e.rest) return e;
    const value = e.value === '' ? NONE : e.value;
    const on = chosen !== null && chosen !== undefined && chosen === value;
    return {
      ...e,
      on,
      href: href({ [f.param]: on ? null : value }),
      title: on ? 'Stop narrowing to ' + e.label : 'Narrow to ' + e.label,
    };
  });
  return `<div><h3>${esc(f.title)}</h3>${
    note ? `<p class="note">${esc(note)}</p>` : ''
  }${barList(rows, { total, empty: 'Nothing recorded.' })}</div>`;
}

/** Several panels side by side. */
export function panels(inner) {
  return `<div class="panels">${inner.filter(Boolean).join('')}</div>`;
}

/** Everything the screen is narrowed to, each with the way back out. */
export function filterChips(filter, href) {
  const out = [];
  for (const f of FACETS) {
    const value = filter.picks[f.key];
    if (value === undefined) continue;
    out.push({
      kind: f.title,
      label: value === NONE ? f.blank : facetLabel(f, value),
      href: href({ [f.param]: null }),
    });
  }
  if (filter.from || filter.to) {
    out.push({
      kind: 'Dates',
      label: (filter.from || 'the beginning') + ' to ' + (filter.to || 'now'),
      href: href({ from: null, to: null }),
    });
  }
  if (filter.bots !== 'all') {
    out.push({
      kind: 'Crawlers',
      label: filter.bots === 'only' ? 'Crawlers only' : 'People only',
      href: href({ bots: null }),
    });
  }
  return chips(out);
}

/**
 * The date and crawler controls, with every other filter carried along as
 * a hidden field so applying a range does not quietly widen the screen.
 */
export function filterForm({ action, carry = '', filter, clearHref = '', extra = '' }) {
  const kept = FACETS.filter((f) => filter.picks[f.key] !== undefined)
    .map((f) => hidden(f.param, filter.picks[f.key]))
    .join('');
  return `<form method="get" action="${esc(action)}">
    ${carry}${kept}
    <div class="filters">
      ${extra}
      ${field({ name: 'from', label: 'From (UTC)', type: 'date', value: filter.from })}
      ${field({ name: 'to', label: 'To (UTC)', type: 'date', value: filter.to })}
      ${select({
        name: 'bots',
        label: 'Crawlers and unfurls',
        value: filter.bots,
        options: [
          { value: 'all', label: 'Include them' },
          { value: 'none', label: 'Leave them out' },
          { value: 'only', label: 'Only them' },
        ],
      })}
      <div class="actions">
        <button type="submit" class="secondary">Apply</button>
        ${clearHref ? `<a class="btn secondary" href="${esc(clearHref)}">Clear</a>` : ''}
      </div>
    </div>
  </form>`;
}

/**
 * The numbers a statistics screen opens with.
 *
 * `shown` against `of` is the difference a filter makes, said as a figure
 * rather than left for the reader to work out. A count that cannot be known
 * is left out instead of printed as zero: with no address kept, "how many
 * people" has no answer, and nothing is a truer answer than none.
 */
export function glance(sum, { total = 0, narrowed = false, showIp = false, lead = [] } = {}) {
  return statRow(
    lead.concat([
      {
        n: sum.total,
        label: narrowed ? 'Arrivals shown' : 'Arrivals',
        note: narrowed ? 'of ' + total : '',
      },
      {
        n: sum.people,
        label: 'Likely people',
        note: sum.bots ? sum.bots + ' crawler or unfurl' : 'no crawlers',
      },
      showIp ? { n: sum.visitors, label: 'Distinct visitors', note: 'by recorded address' } : null,
      { n: sum.facets.country.filter((e) => !e.rest).length, label: 'Countries' },
      sum.busiestDay
        ? { n: sum.busiestDay.n, label: 'Busiest day', note: sum.busiestDay.label }
        : null,
      sum.busiestHour
        ? { n: sum.busiestHour.n, label: 'Busiest hour', note: sum.busiestHour.label }
        : null,
      sum.busiestWeekday
        ? { n: sum.busiestWeekday.n, label: 'Busiest weekday', note: sum.busiestWeekday.label }
        : null,
      { n: fmtTime(sum.last), label: 'Most recent' },
      { n: fmtTime(sum.first), label: 'Oldest shown' },
    ])
  );
}

/** The two shape-of-the-week charts that sit under the daily one. */
export function timePanels(sum) {
  return panels([
    `<div><h3>Hour of the day (UTC)</h3>${columnChart(sum.hours, {
      caption: 'Midnight to 23:00, UTC',
      empty: 'Nothing recorded.',
    })}</div>`,
    `<div><h3>Day of the week</h3>${columnChart(sum.weekdays, {
      caption: 'Sunday to Saturday',
      empty: 'Nothing recorded.',
    })}</div>`,
  ]);
}

/**
 * The breakdown cards, in the order a reader asks the questions: who came,
 * how they got here, what they were holding, and what we gave them.
 *
 * `wide` adds the two that only mean something across links. The visitor
 * panel is replaced by a sentence rather than drawn empty when no address
 * is kept, because an empty panel reads as "nobody" instead of "not asked".
 */
export function facetCards(sum, { href, filter, wide = false, showIp = false }) {
  const chosen = (key) => {
    const value = filter.picks[key];
    return value === undefined ? null : value;
  };
  const panel = (key, note) =>
    facetPanel(facet(key), sum.facets[key], sum.total, { href, chosen: chosen(key), note });

  return `${
    wide
      ? `<div class="card">
  <h2>Which link they followed</h2>
  ${panels([panel('link'), panel('domain')])}
</div>`
      : ''
  }
<div class="card">
  <h2>Where they came from</h2>
  ${panels([panel('country'), panel('place'), panel('continent'), panel('network'), panel('edge')])}
</div>

<div class="card">
  <h2>How they got here</h2>
  ${panels([panel('channel'), panel('referrer')])}
</div>

<div class="card">
  <h2>What they used</h2>
  ${panels([panel('device'), panel('platform'), panel('browser'), panel('language')])}
</div>

<div class="card">
  <h2>What they were served</h2>
  ${panels([
    panel('slot'),
    showIp
      ? panel('visitor')
      : `<div><h3>Visitor</h3><p class="note">No address is recorded, so one visitor arriving twice cannot be told from two arriving once.</p></div>`,
  ])}
</div>`;
}

/**
 * The arrivals themselves, newest first.
 *
 * Every cell that names a facet value is a link into that value, so the
 * table is a way into the filter rather than only a way out of it. A cell
 * with nothing in it is an em dash and not a link: there is nowhere for it
 * to go that the reader meant.
 */
export function arrivalsTable(rows, { href, showIp = false, wide = false, limit = TABLE_ROWS }) {
  const cell = (key, value, text) => {
    const f = facet(key);
    const shown = text === undefined ? facetLabel(f, value) : text;
    if (!shown || shown === f.blank) return '—';
    return `<a href="${esc(href({ [f.param]: value === '' ? NONE : value }))}">${esc(shown)}</a>`;
  };

  const body = rows
    .slice(0, limit)
    .map(
      (r) => `<tr>
      <td class="num">${esc(fmtTime(r.t))}</td>
      ${wide ? `<td>${cell('link', r.h && r.w ? r.h + '/' + r.w : '')}</td>` : ''}
      <td>${cell('country', r.c || '')}${
        whereFrom(r) ? `<span class="sub-cell">${esc(whereFrom(r))}</span>` : ''
      }${r.x ? ' <span class="badge ro">crawler</span>' : ''}</td>
      <td>${esc(r.n || '—')}${r.o ? `<span class="sub-cell">${esc(r.o)}</span>` : ''}</td>
      <td>${esc(
        [DEVICE_LABELS[r.d] || r.d, r.p, r.b].filter(Boolean).join(' · ') || '—'
      )}${r.l ? `<span class="sub-cell">${esc(r.l)}</span>` : ''}</td>
      <td>${cell('referrer', r.f || '', r.f || 'Direct')}<span class="sub-cell">${esc(
        CHANNEL_LABELS[channelOf(r.f)]
      )}</span></td>
      <td>${esc(slotLabel(r.s))}</td>
      ${showIp ? `<td class="num">${cell('visitor', r.i || '')}</td>` : ''}
    </tr>`
    )
    .join('');

  return `<div class="tablewrap"><table class="cards-sm"><thead><tr>
    <th>When</th>${wide ? '<th>Link</th>' : ''}<th>Where</th><th>Network</th>
    <th>Device</th><th>Came from</th><th>Served</th>${showIp ? '<th>Visitor</th>' : ''}
  </tr></thead><tbody>${body}</tbody></table></div>`;
}

/** The row-count buttons and the export, under the table. */
export function tableActions({ href, shown, csvHref }) {
  return `<div class="actions">
    ${TABLE_SIZES.map((n) =>
      n === shown
        ? `<span class="btn secondary small current" aria-current="page">${esc(n)} rows</span>`
        : `<a class="btn secondary small" href="${esc(
            href({ rows: n === TABLE_ROWS ? null : n })
          )}">${esc(n)} rows</a>`
    ).join('')}
    <a class="btn secondary small" href="${esc(csvHref)}">Download as CSV</a>
  </div>`;
}

/** How a screen should describe the address column it is showing. */
export function addressNote(ipMode) {
  if (ipMode === 'masked') return ' Addresses are recorded with the last part removed.';
  if (ipMode === 'hashed') {
    return ' Addresses are recorded as a one-way pseudonym: the same visitor reads the same twice, and the address itself is not stored.';
  }
  if (ipMode === 'full') return ' Addresses are recorded in full.';
  return '';
}
