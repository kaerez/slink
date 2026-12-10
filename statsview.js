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
  channelOf,
  DEFAULT_RANGE,
  DEFAULT_SORT,
  FACET_BY_KEY,
  FACETS,
  facetLabel,
  FULL_TOP,
  naturalDesc,
  NONE,
  RANGE_BY_KEY,
  RANGES,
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
 * The breakdowns the reader has asked to see in full, named in `all`.
 *
 * This is how the screen is being looked at rather than what it is
 * narrowed to, so it is read here and not in `parseFilter`: it changes
 * nothing about which arrivals count.
 */
export function expandedFacets(params) {
  const out = [];
  for (const value of params.getAll('all')) {
    const f = FACET_BY_KEY.get(String(value));
    if (f && !out.includes(f.key)) out.push(f.key);
  }
  return out;
}

/**
 * This screen's own query with some names changed, which is what every
 * `href` passed into this file is built on.
 *
 * A value may be a list, because a facet can be narrowed to several values
 * at once; null, '' and the empty list all mean "drop this name". Repeats
 * already in the query are carried over rather than collapsed, which is
 * what keeps a multi-value filter alive across a drill-down.
 */
export function queryWith(from, changes = {}) {
  const out = new URLSearchParams();
  for (const [name, value] of from.entries()) {
    if (value !== '') out.append(name, value);
  }
  for (const [name, value] of Object.entries(changes)) {
    out.delete(name);
    if (value === null || value === undefined || value === '') continue;
    for (const one of Array.isArray(value) ? value : [value]) {
      if (one === null || one === undefined || one === '') continue;
      out.append(name, String(one));
    }
  }
  return out;
}

/**
 * One breakdown: its heading, its bars, and a link out of every bar.
 *
 * Clicking a bar narrows the screen to that value; clicking the one already
 * chosen widens it again, which is also why it is still drawn.
 */
export function facetPanel(
  f,
  entries,
  total,
  { href, chosen = [], banned = [], note = '', expanded = false, full = [] }
) {
  const picked = chosen || [];
  const out = banned || [];
  const rest = (entries || []).some((e) => e.rest);
  // A breakdown with one value and nothing else is every arrival in view
  // answering the same way, so leaving that value out could only empty the
  // screen. A control that can do nothing useful is not drawn.
  const sole = !rest && (entries || []).length <= 1;
  const rows = (entries || []).map((e) => {
    if (e.rest) return e;
    const value = e.value === '' ? NONE : e.value;
    const on = picked.includes(value);
    // Clicking a bar adds its value and clicking it again takes it away, so
    // a panel narrows to several things at once with no separate control.
    const next = on ? picked.filter((v) => v !== value) : picked.concat([value]);
    return {
      ...e,
      on,
      // Narrowing changes which rows there are, so it starts at the
      // first page rather than wherever the reader had got to.
      href: href({ [f.param]: next, page: null }),
      title: on
        ? 'Stop narrowing to ' + e.label
        : (picked.length ? 'Also include ' : 'Narrow to ') + e.label,
      // Leaving a value out while also asking for it would describe an
      // empty screen, so taking it out takes it off both lists at once.
      off: sole
        ? undefined
        : href({
            [f.not]: out.concat([value]),
            [f.param]: picked.filter((v) => v !== value),
            page: null,
          }),
    };
  });
  // The biggest few are what a glance is for, but the value somebody came
  // here for may not be among them, so the rest of the list is one link
  // away rather than out of reach.
  const widen = expanded
    ? `<a href="${esc(
        href({ all: full.filter((k) => k !== f.key), page: null })
      )}">Show the biggest few again</a>`
    : rest
      ? `<a href="${esc(href({ all: full.concat([f.key]), page: null }))}">List every value</a>`
      : '';
  const capped = expanded && rest ? `Only the first ${FULL_TOP} are listed. ` : '';
  return `<div><h3>${esc(f.title)}</h3>${
    note ? `<p class="note">${esc(note)}</p>` : ''
  }${barList(rows, { total, empty: 'Nothing recorded.' })}${
    widen ? `<p class="note">${esc(capped)}${widen}</p>` : ''
  }</div>`;
}

/** Several panels side by side. */
export function panels(inner) {
  return `<div class="panels">${inner.filter(Boolean).join('')}</div>`;
}

/** Everything the screen is narrowed to, each with the way back out. */
export function filterChips(filter, href) {
  const out = [];
  for (const f of FACETS) {
    const values = filter.picks[f.key];
    if (values === undefined) continue;
    // One chip per value, each removing only itself: narrowing to four
    // domains and wanting three of them back is the ordinary case.
    for (const value of values) {
      out.push({
        kind: f.title,
        label: value === NONE ? f.blank : facetLabel(f, value),
        href: href({ [f.param]: values.filter((v) => v !== value), page: null }),
      });
    }
  }
  for (const f of FACETS) {
    const values = filter.bans[f.key];
    if (values === undefined) continue;
    for (const value of values) {
      out.push({
        kind: 'Not ' + f.title.toLowerCase(),
        label: value === NONE ? f.blank : facetLabel(f, value),
        href: href({ [f.not]: values.filter((v) => v !== value), page: null }),
      });
    }
  }
  if (filter.win !== DEFAULT_RANGE) {
    out.push({
      kind: 'Period',
      label:
        filter.win === 'custom'
          ? (filter.from || 'the beginning') + ' to ' + (filter.to || 'now')
          : (RANGE_BY_KEY.get(filter.win) || {}).label || filter.win,
      href: href({ win: null, from: null, to: null, days: null, page: null }),
    });
  }
  if (filter.bots !== 'all') {
    out.push({
      kind: 'Crawlers',
      label: filter.bots === 'only' ? 'Crawlers only' : 'People only',
      href: href({ bots: null, page: null }),
    });
  }
  if (filter.q) {
    out.push({
      kind: filter.net ? 'Network' : 'Search',
      label: filter.q,
      href: href({ q: null, page: null }),
    });
  }
  return chips(out);
}

/**
 * The date and crawler controls, with every other filter carried along as
 * a hidden field so applying a range does not quietly widen the screen.
 */
export function filterForm({ action, carry = '', filter, clearHref = '', extra = '', except = [] }) {
  // A facet with a control of its own in `extra` must not also be carried
  // as a hidden field, or the form would submit both and the choice made
  // in the control would be the one that lost.
  const skip = new Set(except);
  const kept = FACETS.filter((f) => !skip.has(f.key))
    .flatMap((f) => [
      ...(filter.picks[f.key] || []).map((v) => hidden(f.param, v)),
      ...(filter.bans[f.key] || []).map((v) => hidden(f.not, v)),
    ])
    .join('');
  // A datetime box will not show a bare date, and a screen from before
  // there were times in this filter carries bare dates. Widen them to the
  // moments they already meant rather than showing the reader an empty box.
  const moment = (value, end) =>
    value && value.length === 10 ? value + (end ? 'T23:59' : 'T00:00') : value;
  return `<form method="get" action="${esc(action)}">
    ${carry}${kept}
    <div class="filters">
      ${extra}
      ${field({
        name: 'q',
        label: 'Search',
        type: 'search',
        value: filter.q,
        cls: 'search',
        placeholder: 'A word, or a network',
        note: 'Matches anything recorded about an arrival. A term like 203.0.113.0/24 matches the address instead.',
      })}
      ${select({
        name: 'win',
        label: 'Period',
        cls: 'period',
        value: filter.win,
        options: RANGES.map((r) => ({ value: r.key, label: r.label })),
        note: 'A custom range reads the two boxes beside this one.',
      })}
      ${field({
        name: 'from',
        label: 'From (UTC)',
        type: 'datetime-local',
        cls: 'when',
        value: moment(filter.from, false),
      })}
      ${field({
        name: 'to',
        label: 'To (UTC)',
        type: 'datetime-local',
        cls: 'when',
        value: moment(filter.to, true),
      })}
      ${select({
        name: 'bots',
        label: 'Crawlers and unfurls',
        cls: 'bots',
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
  // The axis prints the hour on its own and the weekday abbreviated, which
  // is all that fits under a column; the full reading stays on the tooltip.
  const hours = sum.hours.map((h) => ({ ...h, tick: h.label.slice(0, 2) }));
  const weekdays = sum.weekdays.map((d) => ({ ...d, tick: d.label.slice(0, 3) }));
  return panels([
    `<div><h3>Hour of the day (UTC)</h3>${columnChart(hours, {
      caption: 'Midnight to 23:00, UTC',
      empty: 'Nothing recorded.',
      maxTicks: 24,
      dense: true,
    })}</div>`,
    `<div><h3>Day of the week</h3>${columnChart(weekdays, {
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
export function facetCards(
  sum,
  { href, filter, wide = false, showIp = false, ipMode = '', full = [] }
) {
  const chosen = (key) => filter.picks[key] || [];
  const panel = (key, note) =>
    facetPanel(facet(key), sum.facets[key], sum.total, {
      href,
      chosen: chosen(key),
      banned: filter.bans[key] || [],
      note,
      expanded: full.includes(key),
      full,
    });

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
  ${panels([panel('slot')])}
</div>

<div class="card">
  <h2>Who arrived</h2>
  ${panels([
    showIp
      ? panel('visitor', addressNote(ipMode).trim())
      : `<div><h3>Visitor address</h3><p class="note">No address is recorded, so one visitor arriving twice cannot be told from two arriving once.</p></div>`,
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
export function arrivalsTable(
  rows,
  { href, sort = { key: DEFAULT_SORT, desc: true }, showIp = false, wide = false }
) {
  // A heading is a link to the same screen ordered by its column. The
  // column already being sorted by flips; any other starts the way round
  // that column reads naturally. Re-ordering moves rows between pages, so
  // it starts at the first one.
  const way = (key, desc) =>
    key === DEFAULT_SORT
      ? desc
        ? 'newest first'
        : 'oldest first'
      : (facet(key) || {}).sortAs === 'ip'
        ? desc
          ? 'highest address first'
          : 'lowest address first'
        : desc
          ? 'Z to A'
          : 'A to Z';
  const head = (label, key) => {
    const on = sort.key === key;
    const next = on ? !sort.desc : naturalDesc(key);
    // The default order is what the screen has with no parameters at all,
    // so asking for it again drops them rather than spelling them out.
    const plain = key === DEFAULT_SORT && next;
    return `<th${on ? ` aria-sort="${sort.desc ? 'descending' : 'ascending'}"` : ''}><a href="${esc(
      href({
        sort: plain ? null : key,
        ord: plain ? null : next ? 'desc' : 'asc',
        page: null,
      })
    )}" title="${esc('Sort by ' + label.toLowerCase() + ', ' + way(key, next))}">${esc(label)}${
      on ? `<span class="sorted" aria-hidden="true">${sort.desc ? '\u2193' : '\u2191'}</span>` : ''
    }</a></th>`;
  };

  // Every cell is a way into the same filter the breakdowns use. A value
  // on a row is interesting because of what else shares it, and reading
  // one off the table only to type it into a box is work the page can do.
  const cell = (key, value, text, blank = '\u2014') => {
    const f = facet(key);
    const shown = text === undefined ? facetLabel(f, value) : text;
    const absent = !shown || shown === f.blank;
    return `<a href="${esc(
      href({ [f.param]: value === '' ? NONE : value, page: null })
    )}" title="${esc(f.title + ': ' + (shown || f.blank))}">${esc(absent ? blank : shown)}</a>`;
  };
  const sub = (inner) => `<span class="sub-cell">${inner}</span>`;

  const body = rows
    .map(
      (r) => `<tr>
      <td class="when">${esc(fmtTime(r.t))}</td>
      ${wide ? `<td>${cell('link', r.h && r.w ? r.h + '/' + r.w : '')}</td>` : ''}
      <td>${cell('country', r.c || '')}${whereFrom(r) ? sub(cell('place', whereFrom(r))) : ''}${
        r.x ? ' <span class="badge ro">crawler</span>' : ''
      }</td>
      <td>${cell('network', r.n || '')}${r.o ? sub(cell('edge', r.o)) : ''}</td>
      <td>${
        [r.d ? cell('device', r.d) : '', r.p ? cell('platform', r.p) : '', r.b ? cell('browser', r.b) : '']
          .filter(Boolean)
          .join(' \u00b7 ') || '\u2014'
      }${r.l ? sub(cell('language', r.l)) : ''}</td>
      <td>${cell('referrer', r.f || '', r.f || 'Direct')}${
        r.f ? sub(cell('channel', channelOf(r.f))) : ''
      }</td>
      <td>${cell('slot', r.s || '', undefined, facet('slot').blank)}</td>
      ${showIp ? `<td class="addr">${cell('visitor', r.i || '')}</td>` : ''}
    </tr>`
    )
    .join('');

  return `<div class="tablewrap"><table class="cards-sm"><thead><tr>
    ${head('When', 'when')}${wide ? head('Link', 'link') : ''}${head('Where', 'country')}${head(
      'Network',
      'network'
    )}${head('Device', 'device')}${head('Came from', 'referrer')}${head('Served', 'slot')}${
      showIp ? head('Visitor', 'visitor') : ''
    }
  </tr></thead><tbody>${body}</tbody></table></div>`;
}

export function pageOf(rows, { limit = TABLE_ROWS, page = 0 } = {}) {
  const size = Math.max(1, limit);
  const total = rows.length;
  const pages = Math.max(1, Math.ceil(total / size));
  const at = Math.min(Math.max(0, Math.floor(page) || 0), pages - 1);
  const from = at * size;
  const slice = rows.slice(from, from + size);
  return { slice, at, pages, from, to: from + slice.length, total };
}

/** One step through the pages, or the same thing greyed out at either end. */
function pageStep(href, label, to, stop) {
  if (stop) {
    return `<span class="btn secondary small current" aria-disabled="true">${esc(label)}</span>`;
  }
  // Pages are counted from one in the query string and from zero here.
  return `<a class="btn secondary small" href="${esc(
    href({ page: to === 0 ? null : to + 1 })
  )}">${esc(label)}</a>`;
}

/**
 * Under the table: which page, how many rows on it, and the export.
 *
 * Changing the page size returns to the first page, because page seven of a
 * hundred-row listing is not page seven of a thousand-row one and silently
 * landing somewhere else is worse than starting again.
 */
export function tableActions({ href, shown, csvHref, page = null }) {
  const sizes = TABLE_SIZES.map((n) =>
    n === shown
      ? `<span class="btn secondary small current" aria-current="true">${esc(n)} rows</span>`
      : `<a class="btn secondary small" href="${esc(
          href({ rows: n === TABLE_ROWS ? null : n, page: null })
        )}">${esc(n)} rows</a>`
  ).join('');

  const first = page && page.at === 0;
  const lastOne = page && page.at >= page.pages - 1;
  const nav =
    page && page.pages > 1
      ? `${pageStep(href, 'First', 0, first)}${pageStep(href, 'Previous', page.at - 1, first)}
    <span class="pagenote">${esc(page.from + 1)}&ndash;${esc(page.to)} of ${esc(
      page.total
    )}</span>${pageStep(href, 'Next', page.at + 1, lastOne)}${pageStep(
          href,
          'Last',
          page.pages - 1,
          lastOne
        )}`
      : page
        ? `<span class="pagenote">${esc(page.total)} row${page.total === 1 ? '' : 's'}</span>`
        : '';

  return `<div class="tablefoot">${nav}<span class="grow"></span>${sizes}
    <a class="btn secondary small" href="${esc(csvHref)}">Download as CSV</a>
  </div>`;
}

/**
 * The period control: every named window as a button, the one in force
 * marked. A custom range is set in the filter form below rather than here,
 * so it appears as a button only while it is the window being used.
 */
export function rangeButtons(href, win) {
  const named = RANGES.filter((r) => r.key !== 'custom')
    .map((r) =>
      r.key === win
        ? `<span class="btn secondary small current" aria-current="true">${esc(r.label)}</span>`
        : `<a class="btn secondary small" href="${esc(
            href({ win: r.key === DEFAULT_RANGE ? null : r.key, days: null, page: null })
          )}">${esc(r.label)}</a>`
    )
    .join('');
  return `<div class="actions tight">${named}${
    win === 'custom'
      ? '<span class="btn secondary small current" aria-current="true">Custom range</span>'
      : ''
  }</div>`;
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
