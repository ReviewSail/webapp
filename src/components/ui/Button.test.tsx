import { render, screen } from '@testing-library/react';
import { describe, expect, it } from 'vitest';
import { Button, buttonClass } from './Button';

const files = import.meta.glob('../../**/*.tsx', { query: '?raw', import: 'default', eager: true }) as Record<string, string>;

/** Every opening <Button>, <button>, <Link>, <a> and <label> tag in the app. */
function tags(source: string) {
  const found: { name: string; tag: string }[] = [];
  for (const start of source.matchAll(/<(Button|button|Link|a|label)\b/g)) {
    let depth = 0, quote = '', at = start.index! + start[0].length;
    for (; at < source.length; at++) {
      const c = source[at];
      if (quote) { if (c === quote) quote = ''; }
      else if (c === '"' || c === '`' || (c === "'" && depth > 0)) quote = c;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0) break;
    }
    found.push({ name: start[1], tag: source.slice(start.index!, at + 1).replace(/\s+/g, ' ') });
  }
  return found;
}

describe('one set of buttons', () => {
  const pages = Object.entries(files).filter(([path]) => !path.includes('.test.') && !path.endsWith('/Button.tsx'));

  it('looks the same as a button and as a link', () => {
    render(<Button size="lg">Save</Button>);
    expect(screen.getByRole('button', { name: 'Save' }).className).toBe(buttonClass({ size: 'lg' }));
  });

  it('leaves no page to make its own filled or outlined button', () => {
    // A choice that lights up when it is picked is not a button of this kind.
    const choice = /aria-pressed|aria-checked|role="(tab|radio|switch)"/;
    const own = pages.flatMap(([path, source]) => tags(source)
      .filter(({ name, tag }) => name !== 'Button' && name !== 'label' && !choice.test(tag))
      .filter(({ tag }) => /\b(bg-brand-(50|500|600)|bg-ink|bg-critical|bg-muted|bg-white|btn-primary)[ "'`]/.test(tag.replace(/(hover|focus|active):[\w-]+/g, ''))
        && /rounded|btn-primary/.test(tag) && !/rounded-full/.test(tag))
      .map(({ tag }) => `${path}: ${tag.slice(0, 160)}`));
    expect(own).toEqual([]);
  });

  it('lets no page change a button’s shape, size, weight or colour', () => {
    const changed = pages.flatMap(([path, source]) => tags(source)
      .filter(({ name, tag }) => name === 'Button' && /className=.*[ "'`](h-\S+|p[xy]-\S+|rounded\S*|bg-\S+|font-\S+|text-(\[|xs|sm|base|lg|brand|white)\S*)/.test(tag))
      .map(({ tag }) => `${path}: ${tag.slice(0, 160)}`));
    expect(changed).toEqual([]);
  });
});
