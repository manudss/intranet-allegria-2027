import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

const read = (p: string) => readFileSync(new URL(p, import.meta.url), 'utf8');

/** Champs de texte long qui doivent utiliser l'éditeur et le rendu génériques. */
const edited = [
  '../../features/places/place-form.component.html',
  '../../features/programme/programme.html',
  '../../features/programme/fiche-evenement/fiche-evenement.html',
  '../../features/programme/event-mission-links/event-quick-editor.html',
  '../../features/consignes-docs/consignes-docs-manage.html',
  '../../features/volunteer-teams/volunteer-teams.html',
  '../../features/delegations/delegation-detail.html',
  '../../features/host-families/host-families.html',
  '../../features/groups/groups.html',
  '../../features/teams/teams.html',
  '../../features/volunteers/volunteers.html',
  '../../pages/transports.html',
];
const rendered = [
  '../../features/places/place-fiche-page.html',
  '../../features/programme/fiche-evenement/fiche-evenement.html',
  '../../features/consignes-docs/consignes-docs-catalog.html',
  '../../features/delegations/delegation-detail.html',
  '../../features/delegations/fiche/delegation-fiche.page.html',
  '../../pages/transports.html',
];
const plain = [
  // volontairement en texte brut : santé, textes juridiques validés, journal signé
  '../../features/participants/participants.html',
  '../../features/family-registrations/family-rules-editor.ts',
  '../../features/delegations/person-notes.html',
];

describe('éditeur Markdown générique : où il est utilisé', () => {
  it.each(edited)('%s utilise app-markdown-editor', (p) => {
    expect(read(p)).toContain('<app-markdown-editor');
  });
  it.each(rendered)('%s affiche avec app-rich-text', (p) => {
    expect(read(p)).toContain('<app-rich-text');
  });
  it.each(plain)('%s reste en texte brut', (p) => {
    expect(read(p)).not.toContain('<app-markdown-editor');
  });
});
