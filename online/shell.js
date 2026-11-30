import { installHelp } from './help.js';

export function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

export function link(text, href, className = 'button') {
  const element = node('a', text, className);
  element.href = href;
  return element;
}

export function download(text, type, name) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const anchor = link('', url);
  anchor.download = name;
  document.body.append(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function table(container, headers, rows) {
  const element = node('table'), head = node('thead'), headerRow = node('tr'), body = node('tbody');
  headers.forEach(header => { const cell = node('th', header); cell.scope = 'col'; headerRow.append(cell); });
  head.append(headerRow);
  rows.slice(0, 5).forEach(row => { const tr = node('tr'); row.forEach(value => tr.append(node('td', value))); body.append(tr); });
  element.append(head, body);
  container.replaceChildren(element);
}

const navigation = document.querySelector('.online-nav nav');
const pages = [['/', 'Dashboard', '01'], ['/repair', 'Repair workspace', '02'], ['/history', 'Run history', '03'], ['/lab', 'Safety lab', '04'], ['/evidence', 'Evidence', '05']];
navigation.replaceChildren(...pages.map(([href, title, number]) => {
  const anchor = link('', href, 'product-nav-link');
  anchor.append(node('span', number, 'nav-number'), node('span', title));
  if (location.pathname.replace(/\/$/, '') === href.replace(/\/$/, '')) anchor.setAttribute('aria-current', 'page');
  return anchor;
}));
const note = node('div', undefined, 'device-note');
note.append(node('span', 'PRIVATE WORKSPACE', 'eyebrow'), node('strong', 'This browser. Your data.'), node('p', 'No account. No cloud file storage. Saved runs stay on this device.'));
document.querySelector('.online-nav').append(note);
const skip = link('Skip to content', '#main-content', 'skip-link');
document.body.prepend(skip);
const main = document.querySelector('main');
main.id = 'main-content';
main.tabIndex = -1;
installHelp(node);
