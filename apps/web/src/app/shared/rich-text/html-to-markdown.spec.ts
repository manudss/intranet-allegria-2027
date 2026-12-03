import { describe, expect, it } from 'vitest';
import { htmlToMarkdown } from './html-to-markdown';
import { renderMarkdown } from './markdown';

const md = (html: string) => {
  const div = document.createElement('div');
  div.innerHTML = html;
  return htmlToMarkdown(div);
};

describe('htmlToMarkdown', () => {
  it('convertit paragraphes, gras et italique', () => {
    expect(md('<p>Un <strong>gras</strong> et <em>italique</em></p><p>Deux</p>')).toBe('Un **gras** et *italique*\n\nDeux');
    expect(md('<b>g</b> <i>i</i>')).toBe('**g** *i*');
  });
  it('convertit titres, listes et liens', () => {
    expect(md('<h5>Titre</h5><ul><li>a</li><li>b</li></ul>')).toBe('### Titre\n\n- a\n- b');
    expect(md('<h3>Grand</h3><h4>Moyen</h4>')).toBe('# Grand\n\n## Moyen');
    expect(md('<a href="https://x.fr">site</a>')).toBe('[site](https://x.fr)');
  });
  it('ignore les liens non sûrs et aplatit les balises inconnues', () => {
    expect(md('<a href="javascript:alert(1)">clic</a>')).toBe('clic');
    expect(md('<span style="color:red">rouge</span><script>x</script>')).toContain('rouge');
  });
  it('gère div et br produits par le navigateur', () => {
    expect(md('Ligne 1<div>Ligne 2<br>Ligne 3</div>')).toBe('Ligne 1\n\nLigne 2\nLigne 3');
  });
  it('place les marqueurs sans espaces de bord', () => {
    expect(md('<b>mot </b>suite')).toBe('**mot** suite');
  });
  it('fait un aller-retour stable avec renderMarkdown', () => {
    const src = '### Titre\n\nTexte **gras** *italique* [lien](https://a.b)\n\n- un\n- deux';
    expect(md(renderMarkdown(src))).toBe(src);
  });
  it('rend vide un contenu vide', () => {
    expect(md('<div><br></div>')).toBe('');
  });
});
