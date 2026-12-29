// A pure release decision. No service client, credentials, CLI, or mutation.
const sha = /^[a-f0-9]{40}$/;
const digest = /^sha256:[a-f0-9]{64}$/;
const nullableSha = (v) => v===null || sha.test(v);
const targetKeys = ['renderWorkspace','renderService','renderOrigin','neonProject','neonBaseline'];
const thisRepo = 'manudss/intranet-allegria-2027';

export function decide({run,live,desired,observed,journal,history,candidate}) {
  if (run.event!=='push'||run.ref!=='refs/heads/main'||run.repository!==thisRepo||!sha.test(run.source)) return 'reject-source';
  if (run.conclusion!=='success') return 'no-deploy-failed-ci';
  if (!sha.test(live.main)||run.source!==live.main) return 'superseded';
  if (targetKeys.some(k=>typeof desired[k]!=='string'||desired[k].length<4||desired[k]!==observed[k])||
      !/^https:\/\/[a-z0-9-]+\.onrender\.com$/.test(desired.renderOrigin)||observed.customDomains!==0||observed.free!==true||observed.imageBacked!==true||
      observed.autodeploy!==false||observed.scopedTestOnly!==true||observed.protectedProjectIds?.includes(desired.neonProject)!==false||
      live.serviceBoundToDedicatedTest!==true) return 'reject-target';
  if (!nullableSha(journal.lastServed)||!nullableSha(live.renderRevision)||live.renderRevision!==journal.lastServed||
      journal.unresolved!==false||live.lockHeld!==true) return 'freeze-and-reconcile';
  if (run.source===journal.lastServed) return 'already-live';
  // The caller must derive this exact relation from the trusted git graph, not queue order, timestamps or user input.
  if (journal.lastServed!==null && (history.from!==journal.lastServed||history.to!==run.source||history.descends!==true)) return 'reject-older-or-divergent';
  if (candidate===null) return live.hasFreeBudget===true?'plan-fresh-generation':'no-free-capacity';
  if (!digest.test(candidate.digest)||candidate.digest!==run.runtimeDigest||candidate.source!==run.source||candidate.project!==desired.neonProject||
      candidate.branch===desired.neonBaseline||candidate.branch===live.branch||candidate.seedMarker!==run.source||candidate.rolesDistinct!==true||candidate.fictionalOnly!==true||
      candidate.neonAuthPublication!=='off') return 'refuse-candidate';
  return 'plan-pinned-cutover-only';
}
