'use strict';
const { registerHooks } = require('node:module');
const { resolve } = require('node:path');

// Unlike Nx/tsx, ts-node's CJS runner does not apply tsconfig.paths.
module.exports = function registerOvhSeedPaths() {
  const shared = resolve(__dirname, '../libs/shared/src/index.ts');
  return registerHooks({ resolve(specifier, context, nextResolve) {
    return nextResolve(specifier === '@mej-allegria/shared' ? shared : specifier, context);
  }});
};
