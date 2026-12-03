import { toClassName } from '../../scripts/aem.js';
import loadColorSwatches from '../../scripts/color-swatches.js';

const STACK_MAX_COLUMNS = 3;

function hasContent(el) {
  return !!(el.querySelector('img, picture, svg') || el.textContent.trim());
}

function buildRow(row, cellType = 'td') {
  const tr = document.createElement('tr');
  [...row.children].forEach((col) => {
    const cell = document.createElement(cellType);
    cell.innerHTML = col.innerHTML;
    if (cellType === 'th') cell.setAttribute('scope', 'col');
    tr.appendChild(cell);
  });
  return tr;
}

function buildRowWithRowHeaders(row) {
  const tr = document.createElement('tr');
  [...row.children].forEach((col, index) => {
    const cell = document.createElement(index === 0 ? 'th' : 'td');
    cell.innerHTML = col.innerHTML;
    if (index === 0) cell.setAttribute('scope', 'row');
    tr.appendChild(cell);
  });
  return tr;
}

function buildSectionRow(col, colCount) {
  const tr = document.createElement('tr');
  const th = document.createElement('th');
  th.className = 'table-comparison-section-title';
  th.setAttribute('scope', 'rowgroup');
  th.setAttribute('aria-colspan', colCount);
  th.colSpan = colCount;
  th.innerHTML = col.innerHTML;
  tr.appendChild(th);
  return tr;
}

function buildComparisonTable(rows, { stacked = false } = {}) {
  const table = document.createElement('table');
  const colCount = rows[0]?.children?.length || 0;

  // colgroup: first column 2x width of others (2/(n+1) vs 1/(n+1))
  if (!stacked && colCount > 0) {
    const colgroup = document.createElement('colgroup');
    const firstPct = (200 / (1 + colCount)).toFixed(2);
    const otherPct = (100 / (1 + colCount)).toFixed(2);
    for (let i = 0; i < colCount; i += 1) {
      const col = document.createElement('col');
      col.style.width = `${i === 0 ? firstPct : otherPct}%`;
      colgroup.appendChild(col);
    }
    table.appendChild(colgroup);
  }

  const thead = document.createElement('thead');
  if (rows.length > 0) {
    const headerRow = buildRow(rows[0], 'th');
    const firstHeaderCell = headerRow.querySelector('th');
    if (!stacked && firstHeaderCell && !hasContent(firstHeaderCell)) {
      headerRow.classList.add('table-comparison-row-header-empty');
    }
    thead.appendChild(headerRow);
  }

  let tbody = document.createElement('tbody');
  const tbodies = [tbody];
  rows.slice(1).forEach((row) => {
    const cols = [...row.children];
    const isSection = stacked
      && cols.length > 1
      && hasContent(cols[0])
      && cols.slice(1).every((col) => !hasContent(col));

    if (isSection) {
      if (tbody.children.length) {
        tbody = document.createElement('tbody');
        tbodies.push(tbody);
      }
      tbody.appendChild(buildSectionRow(cols[0], colCount));
      return;
    }

    const tr = document.createElement('tr');
    let rowHeaderEmpty = false;
    cols.forEach((col, index) => {
      const cell = document.createElement(index === 0 ? 'th' : 'td');
      if (index === 0) {
        cell.setAttribute('scope', 'row');
        const wrap = document.createElement('div');
        wrap.className = 'table-comparison-cell-content';
        wrap.innerHTML = col.innerHTML;
        cell.appendChild(wrap);
        rowHeaderEmpty = !hasContent(wrap);
      } else {
        cell.innerHTML = col.innerHTML;
      }
      tr.appendChild(cell);
    });
    if (rowHeaderEmpty) tr.classList.add('table-comparison-row-header-empty');
    tbody.appendChild(tr);
  });

  table.append(thead, ...tbodies);
  return table;
}

function decorateHeaderCell(th) {
  const parts = [...th.children].filter((el) => el.matches('p, div, h2, h3, h4, h5, h6, picture'));
  if (!parts.length) {
    if (!th.textContent.trim()) return;
    const name = document.createElement('p');
    name.className = 'table-comparison-name';
    name.append(...th.childNodes);
    th.append(name);
    return;
  }

  let hasName = false;
  parts.forEach((el) => {
    const link = el.querySelector('a');
    if (el.matches('picture') || el.querySelector('picture, img')) {
      el.classList.add('table-comparison-image');
    } else if (link && el.textContent.trim() === link.textContent.trim()) {
      el.classList.add('table-comparison-cta');
    } else if (!hasName) {
      el.classList.add('table-comparison-name');
      hasName = true;
    } else if (el.querySelector('strong, em')) {
      el.classList.add('table-comparison-price');
    } else {
      el.classList.add('table-comparison-meta');
    }
  });
}

function addTableRoles(table) {
  table.setAttribute('role', 'table');
  table.querySelectorAll('thead, tbody').forEach((el) => el.setAttribute('role', 'rowgroup'));
  table.querySelectorAll('tr').forEach((el) => el.setAttribute('role', 'row'));
  table.querySelectorAll('th').forEach((th) => {
    th.setAttribute('role', th.getAttribute('scope') === 'col' ? 'columnheader' : 'rowheader');
  });
  table.querySelectorAll('td').forEach((el) => el.setAttribute('role', 'cell'));
}

function decorateStackedTable(block, table, comparedCount) {
  block.classList.add('comparison-stacked');
  table.style.setProperty('--compare-cols', comparedCount);

  const [corner, ...models] = table.querySelectorAll('thead th');
  corner?.classList.add('table-comparison-corner');
  models.forEach((th) => {
    th.classList.add('table-comparison-model');
    decorateHeaderCell(th);
  });
  table.querySelectorAll('tbody th[scope="row"]').forEach((th) => th.classList.add('table-comparison-label'));
  table.querySelectorAll('tbody td').forEach((td) => td.classList.add('table-comparison-value'));

  addTableRoles(table);
}

function freezeHeader(block, table) {
  const thead = table.querySelector('thead');
  if (!thead || !('IntersectionObserver' in window)) return;

  const sentinel = document.createElement('div');
  sentinel.className = 'table-comparison-sentinel';
  sentinel.setAttribute('aria-hidden', 'true');
  table.before(sentinel);

  let stuck = false;
  const setStuck = (value) => {
    stuck = value;
    thead.style.marginBottom = '';
    block.classList.remove('is-stuck');
    if (!value) return;
    const fullHeight = thead.offsetHeight;
    block.classList.add('is-stuck');
    thead.style.marginBottom = `${fullHeight - thead.offsetHeight}px`;
  };

  let observer;
  const observe = () => {
    observer?.disconnect();
    const offset = parseInt(
      getComputedStyle(document.documentElement).getPropertyValue('--header-height'),
      10,
    ) || 0;
    observer = new IntersectionObserver(([entry]) => {
      const value = !entry.isIntersecting && entry.boundingClientRect.top < offset;
      if (value !== stuck) setStuck(value);
    }, { rootMargin: `-${offset}px 0px 0px 0px` });
    observer.observe(sentinel);
  };

  observe();
  window.matchMedia('(min-width: 1000px)').addEventListener('change', observe);
  window.addEventListener('resize', () => {
    if (stuck) setStuck(true);
  });
}

function createColorSwatch(slug, label) {
  const swatch = document.createElement('div');
  swatch.className = 'table-comparison-color-swatch color-swatch';
  swatch.title = label || slug;
  swatch.style.backgroundColor = `var(--color-${slug})`;
  return swatch;
}

/**
 * Replace color name text in comparison table cells with visual swatches.
 * Uses a hidden .color-swatch probe element so getComputedStyle can resolve
 * --color-* variables loaded from the shared color swatches configuration.
 * @param {HTMLTableElement} table
 */
function replaceColorsRowWithSwatches(table) {
  const bodyRows = table.querySelectorAll('tbody tr');
  if (!bodyRows.length) return;

  const probe = document.createElement('div');
  probe.className = 'color-swatch';
  probe.style.display = 'none';
  document.body.appendChild(probe);

  const colorCache = {};
  const isKnownColor = (slug) => {
    if (slug in colorCache) return colorCache[slug];
    const el = document.createElement('div');
    el.style.backgroundColor = `var(--color-${slug})`;
    probe.appendChild(el);
    const bg = getComputedStyle(el).backgroundColor;
    probe.removeChild(el);
    colorCache[slug] = bg !== 'rgba(0, 0, 0, 0)' && bg !== 'transparent';
    return colorCache[slug];
  };

  bodyRows.forEach((tr) => {
    tr.querySelectorAll('td').forEach((td) => {
      const tokens = td.textContent.trim().split(',').map((t) => t.trim()).filter(Boolean);
      if (!tokens.length) return;
      if (!tokens.some((t) => isKnownColor(toClassName(t)))) return;
      const swatchContainer = document.createElement('div');
      swatchContainer.className = 'table-comparison-color-swatches';
      tokens.forEach((token) => {
        const slug = toClassName(token);
        if (isKnownColor(slug)) {
          swatchContainer.appendChild(createColorSwatch(slug, token));
        } else {
          const span = document.createElement('span');
          span.className = 'table-comparison-color-text';
          span.textContent = token;
          swatchContainer.appendChild(span);
        }
      });
      td.textContent = '';
      td.appendChild(swatchContainer);
    });
  });

  probe.remove();
}

export default function decorate(block) {
  const table = document.createElement('table');
  const rows = [...block.children];
  const hasRowHeaders = block.classList.contains('row-headers');
  const isComparison = block.classList.contains('comparison');

  if (isComparison) {
    loadColorSwatches();
    const comparedCount = (rows[0]?.children?.length || 1) - 1;
    const stacked = comparedCount > 0
      && comparedCount <= STACK_MAX_COLUMNS
      && !block.classList.contains('scroll');
    const comparisonTable = buildComparisonTable(rows, { stacked });
    if (stacked) decorateStackedTable(block, comparisonTable, comparedCount);

    const scrollWrapper = document.createElement('div');
    scrollWrapper.className = 'table-comparison-scroll';
    scrollWrapper.appendChild(comparisonTable);
    block.replaceChildren(scrollWrapper);
    replaceColorsRowWithSwatches(comparisonTable);
    if (stacked) freezeHeader(block, comparisonTable);
  } else if (hasRowHeaders) {
    // build table with row headers (first column is header)
    const tbody = document.createElement('tbody');
    rows.forEach((row) => {
      tbody.appendChild(buildRowWithRowHeaders(row));
    });
    table.appendChild(tbody);
    block.replaceChildren(table);
  } else {
    // build table head
    const thead = document.createElement('thead');
    if (rows.length > 0) {
      thead.appendChild(buildRow(rows[0], 'th'));
    }

    // build table body
    const tbody = document.createElement('tbody');
    rows.slice(1).forEach((row) => {
      tbody.appendChild(buildRow(row, 'td'));
    });

    table.append(thead, tbody);
    block.replaceChildren(table);
  }
}
