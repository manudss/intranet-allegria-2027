#!/usr/bin/env node
// Single place that names the isolated tools proof target. Changing the target is a reviewed
// commit on this file, not an edit of the guards in several scripts.
export const SUITE_PROOF_REF = 'refs/heads/feat/alegria-tools-proof-runner';
export const SUITE_PROOF_BRANCH = SUITE_PROOF_REF.replace('refs/heads/', '');
// Second Render workspace only. The first workspace stays out of this proof: its credits are
// exhausted and it is not the account this suite may create services in.
export const SUITE_RENDER_WORKSPACE = 'tea-dbppb5d9fdbs73f1fqf0';
export const SUITE_RENDER_MARKER_SERVICE = 'srv-dbppdod9fdbs73f1o5d0';
export const SUITE_RENDER_SERVICE_CEILING = 25;
export const SUITE_NEON_PROJECT = 'noisy-wind-48690750';
export const FIRST_RENDER_WORKSPACE = 'tea-dagn51gu01pc738kbmgg';

if (SUITE_RENDER_WORKSPACE === FIRST_RENDER_WORKSPACE) {
  throw new Error('The tools proof must never target the first Render workspace.');
}
