'use strict';
require('reflect-metadata');
require('ts-node').register({ transpileOnly: true, compilerOptions: {
  module: 'Node16', moduleResolution: 'Node16', target: 'ES2022',
} });
if (process.argv[2] === 'managed-demo-seed') require('./ovh-seed-ts-paths.cjs')();
require('../apps/api/src/database/run-ovh-persistent-step.ts');
