// Outlines of the cards, tables and charts that are still empty while their data arrives. The real content fades in
// where its outline was. What already has data is not replaced: it stays visible until the new data arrives.

const outlined = new Set();       // elements that show their outline now
const filled = new WeakSet();     // elements that already had their first data, even if it was none
let outlineTimer = null;

const bar = width => `<span class="skeleton-bar" style="width:${width}%"></span>`;
const outlineRow = `<tr>${`<td>${bar(70)}</td>`.repeat(4)}</tr>`;
const outlineCard = cls => `<div class="${cls}" data-skeleton aria-hidden="true"><div class="card h-100"><div class="card-body">${bar(45)}${bar(70)}${bar(55)}</div></div></div>`;

function outlineOf(el) {
  if (el.matches('.chart')) return '<div class="skeleton-chart" data-skeleton aria-hidden="true"></div>';
  if (el.tagName === 'TABLE') return `<tbody data-skeleton aria-hidden="true">${outlineRow.repeat(6)}</tbody>`;
  if (el.tagName === 'TBODY') return `<tr data-skeleton aria-hidden="true"><td colspan="20">${bar(95)}</td></tr>`.repeat(4);
  return outlineCard(/row-cols/.test(el.className) ? 'col' : 'col-6 col-lg-3').repeat(4);
}
const isEmpty = el => el.matches('.chart') ? !Chart.getChart(el.querySelector('canvas')) : !el.childElementCount;

// Returns whether the open tab shows any outline
function showOutlines() {
  clearTimeout(outlineTimer);
  const section = $('#tab-' + currentTab());
  for (const el of section.querySelectorAll('table[id], tbody[id], .row[id], .chart')) {
    if (outlined.has(el) || filled.has(el) || !isEmpty(el) || el.closest('[hidden]')) continue;
    el.insertAdjacentHTML('beforeend', outlineOf(el));
    el.classList.add('skeleton');
    outlined.add(el);
  }
  if (outlined.size) section.setAttribute('aria-busy', 'true');
  return outlined.size > 0;
}

// A moment later, because some tabs ask for a second group of data when the first one arrives
function hideOutlines() {
  clearTimeout(outlineTimer);
  outlineTimer = setTimeout(() => {
    for (const el of outlined) {
      filled.add(el);
      for (const outline of el.querySelectorAll(':scope > [data-skeleton]')) {
        outline.classList.add('leaving');
        setTimeout(() => outline.remove(), el.matches('.chart') ? 250 : 0);
      }
      setTimeout(() => el.classList.remove('skeleton'), 300);
    }
    outlined.clear();
    document.querySelectorAll('section[aria-busy]').forEach(s => s.removeAttribute('aria-busy'));
  }, 60);
}
