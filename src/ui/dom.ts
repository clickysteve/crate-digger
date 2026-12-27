/** Building elements. Text always goes in as text: nothing from an archive is ever parsed as HTML. */
type Child = Node | string | null | undefined | false;
type Props = Record<string, unknown>;

export function h<K extends keyof HTMLElementTagNameMap>(tag: K, props: Props = {}, ...children: (Child | Child[])[]): HTMLElementTagNameMap[K] {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (v === undefined || v === null || v === false) continue;
    if (k.startsWith('on')) e.addEventListener(k.slice(2), v as EventListener);
    else if (k === 'class') e.className = String(v);
    else if (k === 'style') e.setAttribute('style', String(v));
    else if (k in e && typeof v !== 'string') (e as unknown as Props)[k] = v;
    else e.setAttribute(k, v === true ? '' : String(v));
  }
  e.append(...children.flat().filter((c): c is Node | string => c !== null && c !== undefined && c !== false));
  return e;
}

export const link = (url: string, text: string, cls = ''): HTMLElement =>
  /^https:\/\//.test(url) ? h('a', { href: url, target: '_blank', rel: 'noopener noreferrer', class: cls }, text, h('span', { class: 'sr' }, ' (opens in a new tab)')) : h('span', { class: cls }, text);

/** One page of the right-hand column. */
export function page(title: string, body: Child[], opts: { class?: string } = {}): HTMLElement {
  return h('section', { class: `page ${opts.class ?? ''}`, 'aria-label': title }, h('h2', {}, title), body);
}

export function select<T extends string>(label: string, options: { id: T; label: string }[], value: T, onpick: (v: T) => void): HTMLElement {
  return h(
    'label',
    { class: 'field' },
    h('span', {}, label),
    h('select', { onchange: (e: Event) => onpick((e.target as HTMLSelectElement).value as T) }, options.map((o) => h('option', { value: o.id, selected: o.id === value }, o.label))),
  );
}

/** Ask something in a dialog. Resolves to the text (or 'ok'), or null when cancelled. */
export function ask(o: { title: string; text: string; ok: string; value?: string; danger?: boolean; hint?: string; max?: number }): Promise<string | null> {
  return new Promise((resolve) => {
    const input = o.value !== undefined ? h('input', { type: 'text', value: o.value, 'aria-label': o.title, maxlength: String(o.max ?? 60), placeholder: o.hint }) : null;
    const d = h(
      'dialog',
      { class: 'ask' },
      h('form', { method: 'dialog' }, h('h2', {}, o.title), h('p', {}, o.text), input, h('div', { class: 'row end' }, h('button', { type: 'submit', value: '', formnovalidate: true }, 'Cancel'), h('button', { type: 'submit', value: 'ok', class: 'primary' }, o.ok))),
    );
    input?.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') {
        e.preventDefault();
        d.close('ok');
      }
    });
    d.addEventListener('close', () => {
      d.remove();
      resolve(d.returnValue === 'ok' ? (input?.value ?? 'ok') : null);
    });
    document.body.append(d);
    d.showModal();
    input?.select();
  });
}

let hush: ReturnType<typeof setTimeout>;
export function toast(text: string, bad = false): void {
  let t = document.querySelector<HTMLElement>('#toast');
  if (!t) document.body.append((t = h('div', { id: 'toast', role: 'status' })));
  t.textContent = text;
  t.className = bad ? 'show bad' : 'show';
  clearTimeout(hush);
  hush = setTimeout(() => (t.className = ''), bad ? 7000 : 3500);
}
