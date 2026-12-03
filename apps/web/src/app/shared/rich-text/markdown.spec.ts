import { describe, expect, it } from 'vitest';
import { renderMarkdown } from './markdown';

describe('renderMarkdown', () => {
  it('rend un texte vide ou null', () => {
    expect(renderMarkdown('')).toBe('');
    expect(renderMarkdown(null)).toBe('');
    expect(renderMarkdown('   ')).toBe('');
  });

  it('conserve un texte existant sans syntaxe, avec ses sauts de ligne', () => {
    expect(renderMarkdown('Bonjour tout le monde')).toBe('<p>Bonjour tout le monde</p>');
    expect(renderMarkdown('Ligne 1\nLigne 2')).toBe('<p>Ligne 1<br>Ligne 2</p>');
    expect(renderMarkdown('Paragraphe 1\n\nParagraphe 2')).toBe('<p>Paragraphe 1</p><p>Paragraphe 2</p>');
  });

  it('rend le gras et l\u2019italique', () => {
    expect(renderMarkdown('**important**')).toBe('<p><strong>important</strong></p>');
    expect(renderMarkdown('*léger* et _aussi_')).toBe('<p><em>léger</em> et <em>aussi</em></p>');
  });

  it('rend les listes à puces', () => {
    expect(renderMarkdown('- un\n- deux')).toBe('<ul><li>un</li><li>deux</li></ul>');
    expect(renderMarkdown('* un\n* deux')).toBe('<ul><li>un</li><li>deux</li></ul>');
  });

  it('rend les titres simples', () => {
    expect(renderMarkdown('# Grand titre')).toBe('<h3>Grand titre</h3>');
    expect(renderMarkdown('### Sous-titre')).toBe('<h5>Sous-titre</h5>');
  });

  it('rend les liens http(s) cliquables, ouverts dans un nouvel onglet', () => {
    expect(renderMarkdown('[le site](https://example.com)')).toBe(
      '<p><a href="https://example.com" target="_blank" rel="noopener noreferrer">le site</a></p>',
    );
    expect(renderMarkdown('[écrire](mailto:a@b.c)')).toContain('href="mailto:a@b.c"');
  });

  it('refuse les liens javascript: (rendus en texte brut, jamais cliquables)', () => {
    const html = renderMarkdown('[clique](javascript:alert(1))');
    expect(html).not.toContain('<a');
    expect(html).not.toContain('href');
  });

  it('échappe tout HTML saisi (aucun script ni attribut d\u2019événement ne passe)', () => {
    const html = renderMarkdown('<script>alert("x")</script><img src=x onerror=alert(1)>');
    expect(html).not.toContain('<script');
    expect(html).not.toContain('<img');
    expect(html).toContain('&lt;script&gt;');
    expect(html).toContain('&lt;img');
  });

  it('neutralise les quotes dans une URL', () => {
    const html = renderMarkdown('[x](https://a.b/"onmouseover="alert(1))');
    expect(html).not.toContain('onmouseover="');
  });
});
