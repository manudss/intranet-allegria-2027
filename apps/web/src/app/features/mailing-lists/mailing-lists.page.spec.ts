import { provideHttpClient } from '@angular/common/http';
import { HttpTestingController, provideHttpClientTesting } from '@angular/common/http/testing';
import { TestBed } from '@angular/core/testing';
import { beforeEach, describe, expect, it } from 'vitest';
import type { MailingListOverview, MailingListOverviewEntry } from '../../models/models';
import type { MailingListSyncState } from '../../services/api.services';
import { MailingListsPage } from './mailing-lists.page';

function entry(
  id: number,
  teamId: number,
  teamKind: MailingListOverviewEntry['teamKind'],
  teamName: string,
  more: Partial<MailingListOverviewEntry> = {},
): MailingListOverviewEntry {
  return {
    id,
    teamId,
    teamName,
    teamKind,
    parentTeamId: null,
    localPart: 'alegria-exemple',
    address: 'alegria-exemple@lists.alegria.example',
    policy: 'moderated-broadcast',
    audience: 'team-and-descendants',
    managerTeamId: teamId,
    managerTeamName: teamName,
    includeManagersInAudience: true,
    weeklyDigestEnabled: false,
    enabled: false,
    ready: true,
    recipients: 3,
    managers: 1,
    blocked: [],
    excluded: [],
    sync: {
      requested: 0,
      processed: 0,
      pending: false,
      lastResult: null,
      lastSyncedAt: null,
    },
    ...more,
  };
}

const overview: MailingListOverview = {
  namespace: {
    ready: true,
    mode: 'lab',
    domain: 'lists.alegria.example',
    instance: null,
    error: null,
  },
  lists: [
    entry(1, 10, 'COPIL', 'COPIL', {
      localPart: 'alegria-copil',
      address: 'alegria-copil@lists.alegria.example',
      policy: 'copil-broadcast',
      audience: 'all-volunteers',
      excluded: [{ reason: 'unverified-address', count: 4 }],
    }),
    entry(2, 11, 'COMMISSION', 'Logistique', { parentTeamId: 10, recipients: 12 }),
    entry(3, 12, 'SUB_COMMISSION', 'Transport', {
      parentTeamId: 11,
      ready: false,
      recipients: null,
      managers: 0,
      blocked: [{ reason: 'no-managers', count: 1 }],
    }),
  ],
  candidates: [],
  totals: { configured: 3, enabled: 0, ready: 2, blocked: 1 },
};

const runningLoop: MailingListSyncState = {
  enabled: true,
  intervalSeconds: 60,
  lastPassAt: '2026-12-28T12:00:00.000Z',
  lastStatus: 'ok',
  stale: false,
  runs: [],
};

async function render(data: MailingListOverview = overview, sync: MailingListSyncState = runningLoop) {
  TestBed.resetTestingModule();
  TestBed.configureTestingModule({
    imports: [MailingListsPage],
    providers: [provideHttpClient(), provideHttpClientTesting()],
  });
  const fixture = TestBed.createComponent(MailingListsPage);
  const http = TestBed.inject(HttpTestingController);
  fixture.detectChanges();
  http.expectOne('/api/mailing-lists').flush(data);
  await fixture.whenStable();
  for (const request of http.match('/api/mailing-lists/runs')) request.flush(sync);
  await fixture.whenStable();
  fixture.detectChanges();
  return { fixture, http, text: () => fixture.nativeElement.textContent as string };
}

describe('Écran des listes de diffusion', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
  });

  it('affiche chaque commission avec son adresse et sa sous-commission', async () => {
    const { text } = await render();
    const content = text();
    expect(content).toContain('Logistique');
    expect(content).toContain('alegria-exemple@lists.alegria.example');
    expect(content).toContain('Transport');
    expect(content.indexOf('Logistique')).toBeLessThan(content.indexOf('Transport'));
    expect(content).toContain('12 destinataires');
  });

  it('dit qu’aucun mail ne part et combien de bénévoles sont écartés', async () => {
    const content = (await render()).text();
    expect(content).toContain('Aucun mail ne sort de cette installation');
    expect(content).toContain('Sans compte à adresse confirmée : 4');
  });

  it('explique pourquoi une liste est bloquée', async () => {
    const content = (await render()).text();
    expect(content).toContain('Bloquée');
    expect(content).toContain('Aucun responsable rattaché (1)');
  });

  it('bloque l’ouverture d’une liste non prête', async () => {
    const { fixture } = await render();
    const buttons = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ) as HTMLButtonElement[];
    const open = buttons.filter((button) => button.textContent?.includes("Ouvrir l'envoi"));
    expect(open).toHaveLength(3);
    expect(open[2].disabled).toBe(true);
    expect(open[0].disabled).toBe(false);
  });

  it('crée une liste sur une équipe Jour J sans liste', async () => {
    const { fixture, http, text } = await render({
      ...overview,
      candidates: [{ teamId: 13, name: 'Accueil des cars', kind: 'TEAM', parentTeamId: 12 }],
    });
    expect(text()).toContain('Ajouter une liste sur');
    const select = (fixture.nativeElement as HTMLElement).querySelector(
      '.creator select',
    ) as HTMLSelectElement;
    expect(select.value).toBe('13');
    const form = (fixture.nativeElement as HTMLElement).querySelector('.creator') as HTMLFormElement;
    form.dispatchEvent(new Event('submit'));
    const request = http.expectOne('/api/mailing-lists');
    expect(request.request.method).toBe('POST');
    expect(request.request.body).toEqual({ teamId: 13 });
    request.flush({ id: 4, localPart: 'alegria-accueil-cars' });
    await fixture.whenStable();
    http.expectOne('/api/mailing-lists').flush(overview);
    for (const request of http.match('/api/mailing-lists/runs')) request.flush(runningLoop);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(text()).toContain('Liste créée : alegria-accueil-cars');
  });

  it('signale un espace d’adresses non configuré', async () => {
    const content = (
      await render({
        ...overview,
        candidates: [],
        namespace: {
          ready: false,
          mode: 'production',
          domain: null,
          instance: null,
          error: 'domaine-non-configure',
        },
        lists: [entry(1, 10, 'COPIL', 'COPIL', { address: null })],
      })
    ).text();
    expect(content).toContain("Espace d'adresses non configuré");
  });

  it('n’offre pas la synchronisation quand la boucle n’est pas activée', async () => {
    const { fixture, text } = await render(overview, { ...runningLoop, enabled: false });
    expect(text()).toContain("La synchronisation n'est pas activée");
    const buttons = Array.from(
      (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
    ) as HTMLButtonElement[];
    const sync = buttons.find((button) => button.textContent?.includes('Synchroniser maintenant'));
    const recreate = buttons.find((button) => button.textContent?.includes('Tout recréer'));
    expect(sync?.disabled).toBe(true);
    expect(recreate?.disabled).toBe(true);
  });

  it('dit que la boucle s’est arrêtée quand le battement est en retard', async () => {
    const { text } = await render(overview, { ...runningLoop, stale: true });
    expect(text()).toContain("La boucle s'est arrêtée");
  });

  it('demande une reconstruction après confirmation, avec le récapitulatif de ce qui sera fait', async () => {
    const open = {
      ...overview,
      lists: overview.lists.map((item) => (item.id === 3 ? item : { ...item, enabled: true })),
    };
    const { fixture, http, text } = await render(open);
    expect(text()).toContain('À installer : 2 liste(s)');
    expect(text()).toContain('15 destinataire(s)');
    expect(text()).toContain('4 personne(s) sans compte confirmé');
    expect(text()).toContain('1 liste(s) bloquée(s)');

    const click = (label: string) => {
      const button = (
        Array.from(
          (fixture.nativeElement as HTMLElement).querySelectorAll('button'),
        ) as HTMLButtonElement[]
      ).find((candidate) => candidate.textContent?.trim() === label);
      expect(button, label).toBeTruthy();
      button?.click();
    };

    click('Tout recréer');
    fixture.detectChanges();
    expect(text()).toContain('Confirmer la reconstruction');

    click('Confirmer la reconstruction');
    const request = http.expectOne('/api/mailing-lists/recreate');
    expect(request.request.method).toBe('POST');
    request.flush({ runId: 7, lists: 2 });
    await fixture.whenStable();
    http.expectOne('/api/mailing-lists').flush(open);
    for (const request of http.match('/api/mailing-lists/runs')) request.flush(runningLoop);
    await fixture.whenStable();
    fixture.detectChanges();
    expect(text()).toContain('Reconstruction demandée pour 2 liste(s)');
  });
});
