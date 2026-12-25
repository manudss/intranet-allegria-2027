const button = document.querySelector('#run');
const status = document.querySelector('#status');
const checks = document.querySelector('#checks');
const states = {
  ready: 'Prêt. Ce conteneur accepte un seul scénario.',
  running: 'Test en cours. Installation, mutations et relance sont vérifiées.',
  passed: 'Test réussi.',
  failed: 'Le test n’a pas abouti. Aucune livraison externe n’a été tentée.',
};
async function refresh() {
  try {
    const response = await fetch('/api/rehearsal', { cache: 'no-store' });
    if (!response.ok) throw new Error('rehearsal status unavailable');
    const state = await response.json();
    status.textContent = states[state.status] ?? 'État indisponible.';
    button.disabled = state.status !== 'ready';
    checks.replaceChildren(...state.checks.map((label) => {
      const item = document.createElement('li');
      item.textContent = label;
      return item;
    }));
    if (state.status === 'running') setTimeout(refresh, 1200);
  } catch {
    button.disabled = true;
    status.textContent = 'La recette est momentanément indisponible.';
  }
}
button.addEventListener('click', async () => {
  button.disabled = true;
  try {
    const response = await fetch('/api/rehearsal', { method: 'POST', headers: { 'X-Alegria-Fixture': 'run' } });
    if (response.status !== 202 && response.status !== 409) throw new Error('rehearsal request refused');
    await refresh();
  } catch {
    status.textContent = 'La demande n’a pas pu être confirmée. Recharge la page pour vérifier son état.';
  }
});
void refresh();
