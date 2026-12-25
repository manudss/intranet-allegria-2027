export const RENDER_MAIN_FIXTURE_DB = 'alegria_render_main_fixture';
export const RENDER_TEST_DB = 'allegria_render_test';
export const RENDER_TEST_PURPOSE = 'alegria-render-test-main/v1';
export const RENDER_IMAGE_REVISION_FILE = '/app/.alegria-render-main-revision';
export const revisionPattern = /^[a-f0-9]{40}$/;
export const markerPattern = /^sha256:[a-f0-9]{64}$/;

export const READ_RENDER_RELEASE = `SELECT current_database() AS db, purpose, source, marker, state,
    nullif(current_setting('neon.branch_id',true),'') AS branch, nullif(current_setting('neon.endpoint_id',true),'') AS endpoint
  FROM alegria_render_control.release WHERE singleton`;

type ReleaseRow = {db: string; purpose: string; source: string; marker: string; state: string; branch: string | null; endpoint: string | null};

// This surface discloses only the non-secret source SHA and an opaque seed receipt.
// Connection info, account data and errors stay private.
export function checkRenderReadiness(input: {
  built: string; expectedSource: string; expectedMarker: string; expectedDb: string;
  expectedBranch: string; expectedEndpoint: string; rows: ReleaseRow[];
}) {
  const { built, expectedSource, expectedMarker, expectedDb, expectedBranch, expectedEndpoint, rows } = input;
  const record = rows[0];
  const targetBound = expectedDb === RENDER_MAIN_FIXTURE_DB
    ? !expectedBranch && !expectedEndpoint && record?.branch === null && record.endpoint === null
    : /^br-[a-z0-9-]{6,96}$/.test(expectedBranch) && /^ep-[a-z0-9-]{6,96}$/.test(expectedEndpoint) &&
      record?.branch === expectedBranch && record.endpoint === expectedEndpoint;
  if (!revisionPattern.test(built) || expectedSource !== built || !markerPattern.test(expectedMarker) ||
      ![RENDER_MAIN_FIXTURE_DB, RENDER_TEST_DB].includes(expectedDb) || !targetBound || rows.length !== 1 ||
      !record || record.db !== expectedDb || record.purpose !== RENDER_TEST_PURPOSE ||
      record.state !== 'seed-complete' || record.source !== built || record.marker !== expectedMarker) {
    throw new Error('Render generation is not ready.');
  }
  return { revision: built, seedMarker: expectedMarker };
}
