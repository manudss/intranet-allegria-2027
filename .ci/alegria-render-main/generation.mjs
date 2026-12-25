// Offline contract only. Inputs are normalised observations, never credentials. No I/O.
const schema = 'alegria-render-test-main/v1';
const id = (v, prefix) => typeof v === 'string' && new RegExp(`^${prefix}[a-z0-9][a-z0-9-]{5,95}$`).test(v);
const sha = (v) => typeof v === 'string' && /^[a-f0-9]{40}$/.test(v);
const digest = (v) => typeof v === 'string' && /^sha256:[a-f0-9]{64}$/.test(v);
const role = (v) => typeof v === 'string' && /^alrt_[a-z0-9_]{6,40}$/.test(v);
const integer = (v) => Number.isSafeInteger(v) && v > 0;
const blank = (a) => Array.isArray(a) && a.length === 0;
const row = (a, b, keys) => a != null && b != null && keys.every(k => a[k] === b[k]);
const identity = ['project', 'branch', 'endpoint', 'database', 'source', 'lease', 'intent'];
const markerKeys = [...identity, 'purpose', 'migrationRole', 'runtimeRole'];
const releaseKeys = [...identity, 'image', 'marker', 'service', 'origin'];
const database = 'allegria_render_test';
const registry = 'ghcr.io/manudss/intranet-allegria-2027-render-main-test@';

export function databaseGate({ phase, target, observed, direct, marker, inventory, proof } = {}) {
  if (!target || !observed || !direct || !marker || !inventory || !proof) return 'deny-missing-evidence';
  if (phase !== 'before-migration' && phase !== 'before-seed') return 'deny-phase';
  if (!id(target.project, '[a-z]+-[a-z]+-') || !id(target.branch, 'br-') || !id(target.endpoint, 'ep-') ||
      !id(target.baseline, 'br-') || (target.baselineEndpoint !== null && !id(target.baselineEndpoint, 'ep-')) ||
      target.branch === target.baseline || target.endpoint === target.baselineEndpoint || !Array.isArray(target.protectedProjects) ||
      !target.protectedProjects.includes('noisy-wind-48690750') || target.protectedProjects.includes(target.project) ||
      !Array.isArray(target.retainedBranches) || target.retainedBranches.includes(target.branch) ||
      !Array.isArray(target.retainedEndpoints) || target.retainedEndpoints.includes(target.endpoint) ||
      target.database !== database || !sha(target.source) || !integer(target.lease) || !integer(target.intent) ||
      !role(target.migrationRole) || !role(target.runtimeRole) || target.migrationRole === target.runtimeRole) return 'deny-target';
  if (!row(target, observed, ['project', 'branch', 'endpoint', 'baseline', 'baselineEndpoint']) || observed.endpointBranch !== target.branch ||
      observed.readWrite !== true || observed.freshGeneration !== true || observed.dedicatedProject !== true ||
      observed.auth !== 'off' || observed.mailRoute !== 'none' || observed.attachedServices !== 0) return 'deny-control-plane';
  if (!row(target, direct, ['database', 'branch', 'endpoint']) || direct.login !== target.migrationRole ||
      direct.tlsVerified !== true || direct.pooled !== false || direct.readWrite !== true ||
      direct.effectiveRole !== target.migrationRole || direct.runtimeCanMigrate !== false || direct.runtimeCanChangeMarker !== false ||
      direct.superuser !== false || direct.canCreateDatabase !== false || direct.canCreateRole !== false) return 'deny-database-binding';
  if (target.purpose !== schema || marker.count !== 1 || marker.writableByApp !== false || marker.ownerIndependent !== true ||
      !row(target, marker, markerKeys)) return 'deny-marker';
  if (proof.lockHeld !== true || proof.lease !== target.lease || proof.intent !== target.intent ||
      proof.currentMain !== target.source || proof.seedNeverStarted !== true || proof.seedProfile !== 'medium-fictional-no-auth' ||
      proof.externalMail !== false || proof.legacyPreviewMode !== false || proof.fixtureIssuer !== false ||
      proof.truncate !== false || proof.liveOrRetainedBranch !== false) return 'deny-intent';
  if (!blank(inventory.unexpectedSchemas) || !blank(inventory.unexpectedDataRelations) ||
      !blank(inventory.authSchemas) || inventory.aclChecked !== true || inventory.inventoryComplete !== true ||
      inventory.seedMarker !== null) return 'deny-existing-data';
  if (phase === 'before-migration') {
    return blank(inventory.userRelations) && blank(inventory.migrationIds) && inventory.referenceRowsFingerprint === null &&
      proof.migrationNeverStarted === true ? 'plan-migrate-fresh-database' : 'deny-not-empty';
  }
  if (!digest(proof.expectedMigrationManifest) || inventory.migrationManifest !== proof.expectedMigrationManifest ||
      !Array.isArray(inventory.userRelations) || inventory.userRelations.length === 0 ||
      !Array.isArray(inventory.migrationIds) || inventory.migrationIds.length === 0 ||
      !digest(proof.expectedSchemaFingerprint) || inventory.schemaFingerprint !== proof.expectedSchemaFingerprint ||
      !digest(proof.expectedReferenceRowsFingerprint) || inventory.referenceRowsFingerprint !== proof.expectedReferenceRowsFingerprint) return 'deny-migration-receipt';
  return 'plan-seed-empty-schema';
}

function releaseIsValid(r) {
  return r && id(r.project,'[a-z]+-[a-z]+-') && r.project !== 'noisy-wind-48690750' &&
    id(r.branch,'br-') && id(r.endpoint,'ep-') && id(r.service,'srv-') && sha(r.source) &&
    integer(r.lease) && integer(r.intent) && typeof r.origin === 'string' && /^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(r.origin) &&
    typeof r.image === 'string' && r.image.startsWith(registry) && digest(r.image.slice(registry.length)) &&
    digest(r.marker) && r.database === database;
}

// Lifecycle suggestions require a caller that can persist each intent with compare-and-swap AND
// exclude other writers. A ticket/flag in a job alone does not fence the Render API.
export function cutoverGate({ phase, candidate, journal, live, isolation, readback } = {}) {
  if (!releaseIsValid(candidate) || !journal || !live || !isolation) return 'freeze-invalid-release';
  if (!integer(journal.version) || live.observedJournalVersion !== journal.version || live.lease !== candidate.lease ||
      live.lockHeld !== true || isolation.exclusiveWriter !== true || isolation.autoDeploy !== false ||
      isolation.configurationRolloutDrainsOldPair !== true || isolation.preTrafficHealthBindsMarker !== true ||
      isolation.fixedTestTarget !== true || !row(candidate, isolation, ['project','service','origin'])) return 'freeze-no-fencing';
  if (journal.active !== null && !releaseIsValid(journal.active)) return 'freeze-invalid-active';
  if (journal.active !== null && (journal.active.source === candidate.source || journal.active.branch === candidate.branch ||
      journal.active.endpoint === candidate.endpoint || journal.active.project !== candidate.project ||
      journal.active.service !== candidate.service || journal.active.origin !== candidate.origin || live.candidateDescendsFromActive !== true))
    return 'freeze-unsafe-replacement';
  if (phase === 'reserve') {
    if (live.main !== candidate.source) return 'superseded';
    if (journal.pending !== null || live.operation !== 'none' || !row(candidate, live, ['service', 'origin']) ||
        !(journal.active === null ? live.serving === null : row(journal.active, live.serving, releaseKeys))) return 'freeze-provider-drift';
    if (!row(candidate, readback, releaseKeys) || readback.seedCompleted !== true || readback.auth !== 'off') return 'freeze-no-candidate-proof';
    return 'plan-cas-intent-before-provider-write';
  }
  if (!row(candidate, journal.pending, releaseKeys)) return 'freeze-intent-mismatch';
  if (phase === 'dispatch') {
    if (journal.pending.state !== 'reserved' || live.operation !== 'none' || live.writeNeverAttempted !== true) return 'freeze-no-replay';
    if (live.main !== candidate.source) return 'plan-cas-abandon-unattempted-intent';
    if (!row(candidate, live, ['service','origin']) ||
        !(journal.active === null ? live.serving === null : row(journal.active, live.serving, releaseKeys))) return 'freeze-provider-drift';
    return 'plan-cas-dispatch-started-before-one-cutover';
  }
  if (phase !== 'observe' || journal.pending.state !== 'dispatched' || !readback ||
      !row(candidate, live, ['service','origin']) || !row(candidate, readback, releaseKeys) ||
      typeof journal.pending.operation !== 'string' || journal.pending.operation.length < 8 ||
      live.operation !== journal.pending.operation || readback.operation !== journal.pending.operation) return 'freeze-no-replay';
  if (readback.result === 'pending') return 'wait-read-only';
  if (readback.result !== 'success' || readback.health !== 'ready' || readback.auth !== 'off' ||
      readback.retainedPrevious !== true || !row(candidate, live.serving, releaseKeys)) return 'freeze-health-or-provider-mismatch';
  // Once dispatched and actually served, record it even if main advanced. Never use this to deploy again.
  return 'plan-cas-record-live-retain-previous';
}
