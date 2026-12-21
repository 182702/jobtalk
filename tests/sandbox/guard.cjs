// Safety guard for every browser and API test in tests/sandbox.
// These tests create fictional accounts, stop and start the local Auth container, and upload files.
// They must never point at production. This guard refuses to run unless every target is local.
const fs = require('fs');
const { execSync } = require('child_process');

const PRODUCTION_REFS = ['vkrnpqsritvagumzmjus']; // production Supabase project ref (also in lib/deploy-guard.ts)
const LOCAL_APP = /^http:\/\/(127\.0\.0\.1|localhost):(3100|3123)$/;
const LOCAL_API = 'http://127.0.0.1:54321';

function fail(msg) {
  console.error('REFUSED: ' + msg);
  console.error('These tests run only against the local sandbox (see tests/sandbox/run-sandbox.sh).');
  process.exit(9);
}

function assertSandbox(appBase) {
  if (process.env.VBP_SANDBOX_CONFIRM !== '1') fail('set VBP_SANDBOX_CONFIRM=1 to confirm this is the local sandbox.');
  if (!LOCAL_APP.test(appBase)) fail('app address ' + appBase + ' is not a local sandbox port (3100 or 3123 on 127.0.0.1/localhost).');
  const dir = process.env.VBP_SANDBOX_DIR;
  if (!dir || !fs.existsSync(dir + '/api_url.txt') || !fs.existsSync(dir + '/svc_key.txt')) fail('VBP_SANDBOX_DIR must hold api_url.txt and svc_key.txt.');
  const api = fs.readFileSync(dir + '/api_url.txt', 'utf8').trim();
  if (api !== LOCAL_API) fail('API address ' + api + ' is not the local sandbox API ' + LOCAL_API + '.');
  for (const ref of PRODUCTION_REFS) {
    if (api.includes(ref) || appBase.includes(ref)) fail('a production project reference is in use.');
  }
  // The local database container must exist and be the sandbox stack.
  try {
    const name = execSync('docker inspect -f "{{.Name}}" supabase_db_jobtalk', { stdio: ['ignore', 'pipe', 'ignore'] }).toString().trim();
    if (name !== '/supabase_db_jobtalk') throw new Error('unexpected name');
  } catch {
    fail('the local Supabase database container (supabase_db_jobtalk) is not running.');
  }
  return { api, dir };
}

module.exports = { assertSandbox, LOCAL_API, PRODUCTION_REFS };
