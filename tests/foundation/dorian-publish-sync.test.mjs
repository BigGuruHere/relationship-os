import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { PGlite } from '@electric-sql/pglite';
import { PGLiteSocketServer } from '@electric-sql/pglite-socket';
import { createServer } from 'vite';

test('publish sync saves new wording before acknowledgement and protects it against a late refresh', async t => {
  const db = new PGlite();
  const socket = new PGLiteSocketServer({ db, host: '127.0.0.1', port: 0, maxConnections: 1 });
  const token = 't'.repeat(32);
  const agentId = 'agent_test_phone';
  let vite, prisma;
  const env = {
    SECRET_MASTER_KEY: 'a'.repeat(64),
    DB_KEEPALIVE_ENABLED: 'NO',
    RELISH_CONTROL_PLANE_ENABLED: 'YES',
    RELISH_CONTROL_PLANE_ENV: 'dev',
    RELISH_CONTROL_PLANE_URL: 'https://console.example.test',
    RELISH_CONTROL_PLANE_READ_TOKEN: 'r'.repeat(32),
    RELISH_DORIAN_DEPLOYMENT_OWNER_USER_ID: 'synthetic',
    RELISH_DORIAN_DEPLOYMENT_REGISTRATION_TOKEN: token,
    RELISH_FOUNDATION_DORIAN_CONSOLE: 'YES',
    RELISH_FOUNDATION_DORIAN: 'YES',
    RELISH_FOUNDATION_DORIAN_AGENT_ID: 'agent_test_browser',
    RELISH_FOUNDATION_DORIAN_PHONE_AGENT_ID: agentId,
    RELISH_FOUNDATION_DORIAN_TOOL_SECRET: 'synthetic',
    RELISH_CONTROL_PLANE_REFRESH_SECONDS: '60'
  };
  const previous = Object.fromEntries([...Object.keys(env), 'DATABASE_URL'].map(key => [key, process.env[key]]));
  t.after(async () => {
    await prisma?.$disconnect();
    await vite?.close();
    await socket.stop();
    await db.close();
    for (const [key, value] of Object.entries(previous)) {
      if (value === undefined) delete process.env[key];
      else process.env[key] = value;
    }
  });
  await db.exec(await readFile('prisma/migrations/20261028093000_stage8_20_dorian_agent_config_snapshot/migration.sql', 'utf8'));
  await socket.start();
  Object.assign(process.env, env, {
    DATABASE_URL: 'postgresql://postgres:postgres@' + socket.getServerConn() + '/postgres?connection_limit=1'
  });
  vite = await createServer({
    configFile: false,
    server: { middlewareMode: true },
    resolve: { alias: { $lib: resolve('src/lib') } }
  });
  ({ prisma } = await vite.ssrLoadModule('/src/lib/db.ts'));
  const { GET, POST } = await vite.ssrLoadModule('/src/routes/api/internal/agent-management/dorian/deployment/+server.ts');
  const { fetchPublishedDorianConfig, readPublishedDorianConfigSnapshot, readFoundationDorianScenarios, foundationDorianWordingAgentIds } =
    await vite.ssrLoadModule('/src/lib/server/integrations/elevenlabs/dorianControlPlane.ts');

  assert.deepEqual(foundationDorianWordingAgentIds(), ['agent_test_browser', agentId]);
  process.env.RELISH_FOUNDATION_DORIAN_CONSOLE = 'NO';
  assert.deepEqual(foundationDorianWordingAgentIds(), []);
  process.env.RELISH_FOUNDATION_DORIAN_CONSOLE = 'YES';

  const config = revision => ({
    agentId, personaInstruction: 'persona',
    openingNew: 'opening', instructionNew: 'instruction',
    openingReturningUnnamed: 'opening', instructionReturningUnnamed: 'instruction',
    openingReturningNamed: 'opening', instructionReturningNamed: 'instruction',
    contextBusiness: 'business', contextGeneral: 'general', contextDating: 'dating',
    foundationScenarios: {
      phoneFirst: { greeting: 'Hi {{user_name}}.', instruction: 'Answer introduction requests plainly.' },
      phoneConsent: { greeting: `Greeting ${revision}`, instruction: 'Give time to read.' }
    }
  });
  const published = revision => Response.json({ agentKey: 'DORIAN', environment: 'dev', revision, config: config(revision) });
  let respond = () => published(1);
  let respondForBrowser;
  const requestConfig = t.mock.method(globalThis, 'fetch', async (url, options) => {
    const requestedAgent = url.searchParams.get('agent_id');
    assert.equal(url.searchParams.get('env'), 'dev');
    assert.equal(options.headers.Authorization, `Bearer ${env.RELISH_CONTROL_PLANE_READ_TOKEN}`);
    if (requestedAgent === 'agent_test_browser' && respondForBrowser) return respondForBrowser();
    assert.equal(requestedAgent, agentId);
    return respond();
  });

  const operation = 'SYNC_PUBLISHED_REVISION';
  const sync = (revision, fields = {}, bearer = token) => POST({
    request: new Request('https://dev.example.test/', {
      method: 'POST',
      headers: { authorization: `Bearer ${bearer}`, 'content-type': 'application/json' },
      body: JSON.stringify({ operation, confirm: operation, environment: 'dev', agentId, revision, ...fields })
    })
  });
  assert.equal((await sync(1, {}, 'invalid')).status, 401);
  assert.equal((await sync(1, { confirm: 'REGISTER' })).status, 400);
  assert.equal((await sync(1, { environment: 'prod' })).status, 409);
  assert.equal((await sync(1, { agentId: 'agent_unassigned' })).status, 409);
  assert.equal(requestConfig.mock.callCount(), 0);

  await fetchPublishedDorianConfig(agentId);
  assert.equal((await readPublishedDorianConfigSnapshot(agentId)).revision, 1);
  respond = () => published(2);
  assert.deepEqual(await (await sync(2)).json(), { status: 'SYNCED', environment: 'dev', agentId, revision: 2 });
  // These are the same readers used by call initiation.
  assert.equal((await readPublishedDorianConfigSnapshot(agentId)).revision, 2);
  assert.equal((await readFoundationDorianScenarios(agentId)).scenarios.phoneConsent.greeting, 'Greeting 2');

  const preview = (provider = agentId, bearer = token) => {
    const url = new URL('https://dev.example.test/');
    url.searchParams.set('preview_agent_id', provider);
    return GET({ url, request: new Request(url, { headers: { authorization: `Bearer ${bearer}` } }) });
  };
  assert.equal((await preview(agentId, 'invalid')).status, 401);
  assert.equal((await preview('agent_unassigned')).status, 404);
  const shown = await (await preview()).json();
  assert.equal(shown.revision, 2);
  assert.deepEqual(shown.scenarios.map(row => row.label),
    ['Phone · First call', 'Phone · Returning call', 'Phone · Consent required']);
  const [first,, consent] = shown.scenarios;
  assert.equal(first.greeting, 'Hi Alex.');
  assert.equal(first.guidanceSource, 'console');
  assert.match(first.fixedRules, /Do not promise a match/);
  assert.doesNotMatch(first.instruction, /network is still in its early stages/);
  const { foundationCallInitiation } = await vite.ssrLoadModule('/src/lib/server/integrations/elevenlabs/foundationCallContext.ts');
  const call = foundationCallInitiation({
    name: 'Alex', channel: 'TELEPHONE', returning: false,
    copy: config(2).foundationScenarios.phoneFirst, topics: [], lastCallAt: '', lastCallSummary: ''
  });
  assert.equal(first.instruction, call.dynamicVariables.call_instruction);
  assert.equal(first.context, call.dynamicVariables.call_context);
  assert.equal(consent.greeting, 'Greeting 2');
  assert.equal(consent.instruction, consent.fixedRules + ' ' + consent.guidance);
  assert.deepEqual((await (await preview('agent_test_browser')).json()).scenarios.map(row => row.label),
    ['In-app · First call', 'In-app · Returning call']);

  const { promise: started, resolve: markStarted } = Promise.withResolvers();
  const { promise: delayed, resolve: release } = Promise.withResolvers();
  respond = () => { markStarted(); return delayed; };
  await prisma.dorianAgentConfigSnapshot.updateMany({ data: { fetchedAt: new Date(0) } });
  const background = fetchPublishedDorianConfig(agentId, { background: true });
  await started;
  try {
    respond = () => published(3);
    assert.equal((await sync(3)).status, 200);
  } finally {
    release(published(2));
    await background;
  }
  assert.equal((await readPublishedDorianConfigSnapshot(agentId)).revision, 3);

  respond = () => new Response(null, { status: 503 });
  const failed = await sync(4);
  assert.equal(failed.status, 503);
  assert.deepEqual(await failed.json(), { error: 'REVISION_NOT_SAVED' });
  assert.equal((await readPublishedDorianConfigSnapshot(agentId)).revision, 3);

  // A blank phone publication replaces its saved copy, while the effective
  // preview can still show wording inherited from a separately synced browser agent.
  const browser = 'agent_test_browser';
  const browserPublication = (revision, foundationScenarios) => Response.json({
    agentKey: 'DORIAN', environment: 'dev', revision,
    config: { ...config(revision), agentId: browser, foundationScenarios }
  });
  respondForBrowser = () => browserPublication(1, {
    phoneFirst: { instruction: 'Shared phone guidance.' }
  });
  assert.equal((await sync(1, { agentId: browser })).status, 200);
  respond = () => Response.json({
    agentKey: 'DORIAN', environment: 'dev', revision: 4,
    config: { ...config(4), foundationScenarios: {} }
  });
  assert.equal((await sync(4)).status, 200);
  assert.deepEqual((await readPublishedDorianConfigSnapshot(agentId)).config.foundationScenarios, {});
  const inherited = await (await preview()).json();
  assert.equal(inherited.revision, 4);
  assert.equal(inherited.scenarios[0].guidance, 'Shared phone guidance.');
  assert.equal(inherited.scenarios[2].greetingSource, 'elevenlabs');

  respondForBrowser = () => browserPublication(2, {});
  assert.equal((await sync(2, { agentId: browser })).status, 200);
  const defaults = await (await preview()).json();
  assert.equal(defaults.revision, 4);
  assert.equal(defaults.scenarios[0].guidanceSource, 'default');
  assert.match(defaults.scenarios[0].guidance, /Follow the caller’s lead/);
  assert.doesNotMatch(defaults.scenarios[0].instruction, /Shared phone guidance|Answer introduction requests plainly/);
});
