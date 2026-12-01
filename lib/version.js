// Version du logiciel : numéro (package.json), commit déployé (fourni par Render) et nouveautés récentes.
const pkg = require('../package.json');
const CHANGELOG = require('./changelog');
const started = new Date().toISOString();
const commit = (process.env.RENDER_GIT_COMMIT || process.env.GIT_COMMIT || '').slice(0, 7);
const info = () => ({ version: pkg.version, label: `v${pkg.version.split('.')[0]}`, commit: commit || null, startedAt: started, changelog: CHANGELOG.slice(0, 8) });
module.exports = { info };
