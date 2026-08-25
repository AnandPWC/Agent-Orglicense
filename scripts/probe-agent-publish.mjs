/*
 * Diagnostic probe for `sf agent publish authoring-bundle`.
 *
 * The CLI retries the publish call against api / test.api / dev.api on a 404,
 * and `test.api.salesforce.com` is unreachable from this network, so the
 * connect timeout replaces the original response and the real failure is lost.
 * This probe calls production only and prints the status and body verbatim.
 *
 * Usage:
 *   SF_CORE_PATH=<sf-cli>/node_modules/@salesforce/core/lib/index.js \
 *   SF_TARGET_USERNAME=<username> \
 *   node scripts/probe-agent-publish.mjs <bundleApiName>
 */
import { readFileSync } from 'node:fs';
import { join } from 'node:path';

const API_BASE = 'https://api.salesforce.com/einstein/ai-agent';
const USERNAME = process.env.SF_TARGET_USERNAME;
const bundleName = process.argv[2];

if (!USERNAME || !bundleName || !process.env.SF_CORE_PATH) {
  console.error(
    'Set SF_CORE_PATH and SF_TARGET_USERNAME, and pass a bundle API name.'
  );
  process.exit(2);
}

const { AuthInfo, Connection } = await import(process.env.SF_CORE_PATH);

const bundleDir = join(
  process.cwd(),
  'force-app/main/default/aiAuthoringBundles',
  bundleName
);
const agentScript = readFileSync(join(bundleDir, `${bundleName}.agent`), 'utf-8');

/** Mirrors the CLI's named-user JWT exchange without mutating any cached auth. */
async function jwtConnection() {
  const connection = await Connection.create({
    authInfo: await AuthInfo.create({ username: USERNAME }),
  });
  const { accessToken, instanceUrl } = connection.getConnectionOptions();
  delete connection.accessToken;
  const response = await connection.request({
    method: 'GET',
    url: `${instanceUrl}/agentforce/bootstrap/nameduser`,
    headers: { 'Content-Type': 'application/json', Cookie: `sid=${accessToken}` },
  });
  connection.accessToken = response.accessToken ?? response.access_token;
  return { connection, instanceUrl };
}

async function call(connection, url, body) {
  try {
    const response = await connection.request({
      method: 'POST',
      url,
      headers: { 'x-client-name': 'afdx', 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    return { ok: true, response };
  } catch (error) {
    return {
      ok: false,
      status: error.errorCode ?? error.name,
      body: error.data ?? error.message,
    };
  }
}

const { connection, instanceUrl } = await jwtConnection();

const compiled = await call(connection, `${API_BASE}/v1.1/authoring/scripts`, {
  assets: [{ type: 'AFScript', name: 'AFScript', content: agentScript }],
  afScriptVersion: '2.0.0',
});

if (!compiled.ok || compiled.response.status !== 'success') {
  console.log('COMPILE FAILED');
  console.log(JSON.stringify(compiled, null, 2).slice(0, 4000));
  process.exit(1);
}

const agentJson = compiled.response.compiledArtifact;
console.log('COMPILE OK');
console.log('  agentType:', agentJson.globalConfiguration.agentType);
console.log('  developerName:', agentJson.globalConfiguration.developerName);
console.log('  defaultAgentUser:', agentJson.globalConfiguration.defaultAgentUser);

const published = await call(connection, `${API_BASE}/v1.1/authoring/agents`, {
  agentDefinition: agentJson,
  instanceConfig: { endpoint: instanceUrl },
});

console.log('\nPUBLISH RESULT');
console.log(JSON.stringify(published, null, 2).slice(0, 6000));
