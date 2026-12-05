// This opt-in runner starts a disposable PostgreSQL and the actual Ktor application.
// Playwright keeps its OAuth double. Only the request credentials are exchanged for
// locally signed JWTs, which Ktor validates through its normal HTTP JWKS client.
'use strict';
const { spawn, execFileSync } = require('node:child_process');
const { randomUUID, generateKeyPairSync, sign } = require('node:crypto');
const { createServer } = require('node:http');
const { setTimeout: delay } = require('node:timers/promises');

const root = require('node:path').resolve(__dirname, '../../..');
const name = 'dyh-f8-' + randomUUID();
const password = randomUUID();
const javaHome = process.env.DYH_F8_JAVA_HOME || (process.platform === 'darwin'
  ? execFileSync('/usr/libexec/java_home', ['-v', '21'], { encoding: 'utf8' }).trim()
  : process.env.JAVA_HOME);
const keyId = 'f8-local';
const { privateKey, publicKey } = generateKeyPairSync('ec', { namedCurve: 'P-256' });
const jwks = { keys: [{ ...publicKey.export({ format: 'jwk' }), alg: 'ES256', use: 'sig', kid: keyId }] };

const docker = (...args) => execFileSync('docker', args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
const listen = (server) => new Promise((resolve, reject) => {
  server.once('error', reject);
  server.listen(0, '127.0.0.1', () => resolve(server.address().port));
});
const close = (server) => new Promise((resolve) => server.close(resolve));
async function eventually(task, timeout = 45000, signal) {
  const limit = Date.now() + timeout;
  let last;
  do {
    try { if (await task()) return; } catch (err) { last = err; }
    await delay(250, undefined, { signal });
  } while (Date.now() < limit);
  throw new Error('격리 서버가 기동하지 않았어요.', { cause: last });
}
function token(issuer, subject, name) {
  const encode = (value) => Buffer.from(JSON.stringify(value)).toString('base64url');
  const input = encode({ alg: 'ES256', kid: keyId, typ: 'JWT' }) + '.' + encode({
    iss: issuer, aud: 'authenticated', sub: subject, email: name.toLowerCase() + '@example.test',
    user_metadata: { full_name: name }, exp: Math.floor(Date.now() / 1000) + 3600,
  });
  return input + '.' + sign('sha256', Buffer.from(input), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
}

async function main() {
  const auth = createServer((req, res) => {
    if (req.url !== '/auth/v1/.well-known/jwks.json') {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify(jwks));
  });
  const publish = process.argv.includes('--f9-publish');
  let backend, worker, container = false;
  try {
    const authPort = await listen(auth);
    const reserved = createServer();
    const port = await listen(reserved);
    await close(reserved);
    docker('run', '--rm', '--detach', '--name', name, '--publish', '127.0.0.1::5432',
      '--env', 'POSTGRES_PASSWORD=' + password, 'postgres:17');
    container = true;
    const published = docker('port', name, '5432/tcp').split(':').at(-1);
    await eventually(() => docker('exec', name, 'pg_isready', '-U', 'postgres'));
    execFileSync('bash', ['./gradlew', 'installDist', '--no-daemon'], { cwd: root + '/backend', stdio: 'inherit' });
    const authUrl = 'http://127.0.0.1:' + authPort;
    const base = 'http://127.0.0.1:' + port;
    const origin = 'http://127.0.0.1:' + (process.env.PW_PORT || '3000');
    const startBackend = () => spawn(root + '/backend/build/install/drawyourhtml-backend/bin/drawyourhtml-backend', [], {
      cwd: root,
      env: { ...process.env, ...(javaHome ? { JAVA_HOME: javaHome } : {}), HOST: '127.0.0.1', PORT: String(port), APP_ENV: 'development',
        SUPABASE_URL: authUrl, DATABASE_URL: 'jdbc:postgresql://127.0.0.1:' + published + '/postgres',
        DB_USER: 'postgres', DB_PASSWORD: password, ALLOWED_ORIGINS: origin, ...(publish ? {PUBLISH_APP_ORIGIN: origin} : {}) },
      stdio: 'inherit',
    });
    backend = startBackend();
    const started = new Promise((_, reject) => {
      backend.once('error', reject);
      backend.once('exit', (code) => reject(new Error('Ktor process exited: ' + code)));
    });
    const actor = (id, displayName) => token(authUrl + '/auth/v1', id, displayName);
    const u1 = actor('00000000-0000-4000-8000-0000000000a1', 'Kim');
    const u2 = actor('00000000-0000-4000-8000-0000000000a2', 'Lee');
    const startup = new AbortController();
    try {
      await Promise.race([started, eventually(async () =>
        (await fetch(base + '/api/v1/me', { headers: { Authorization: 'Bearer ' + u1 }, signal: startup.signal })).ok,
      45000, startup.signal)]);
    } finally {
      startup.abort();
    }
    const startWorker = () => spawn(javaHome ? javaHome + '/bin/java' : 'java', ['-cp', root + '/backend/build/install/drawyourhtml-backend/lib/*',
        'dyh.mcp.publish.PublishWorkerKt'], {cwd: root, stdio: 'inherit', env: {...process.env,
        DATABASE_URL: 'jdbc:postgresql://127.0.0.1:' + published + '/postgres', DB_USER: 'postgres', DB_PASSWORD: password,
        ALLOWED_ORIGINS: origin, PUBLISH_APP_ORIGIN: origin}});
    if (publish) worker = startWorker();
    const preflight = await fetch(base + '/api/v1/projects', { method: 'OPTIONS', headers: {
      Origin: origin, 'Access-Control-Request-Method': 'GET',
      'Access-Control-Request-Headers': 'authorization,x-dyh-documents',
    } });
    if (!preflight.ok || !preflight.headers.get('Access-Control-Allow-Headers')?.toLowerCase().includes('x-dyh-documents'))
      throw new Error('실제 서버의 X-DYH-Documents CORS 검증 실패: ' + preflight.status);
    const test = spawn('npm', ['run', 'test:e2e', '--', 'test/e2e/design-files-cloud.spec.js', '--workers=1', ...(publish ? ['-g', 'F9-2 SDK'] : [])], {
      cwd: root, env: { ...process.env, DYH_F9_PUBLISH: publish ? '1' : '', DYH_F8_REAL_API: base + '/api/v1', DYH_F8_JWT_U1: u1, DYH_F8_JWT_U2: u2 },
      stdio: 'inherit',
    });
    process.exitCode = await new Promise((resolve, reject) => {
      test.once('error', reject);
      test.once('exit', (code) => resolve(code ?? 1));
    });
    if (publish && process.exitCode === 0) {
      // 큐가 비어 있는 시점에서 처리기를 정지하고, 접수한 작업을 새 API·처리기 프로세스가 완료하는지 확인한다.
      const stop = proc => new Promise(resolve => { proc.once('exit',resolve); proc.kill(); });
      await stop(worker);
      const post = async (path,body) => {
        const res = await fetch(base + '/api/v1' + path,{method:'POST',headers:{
          Authorization:'Bearer ' + u1,'Content-Type':'application/json'
        },body:JSON.stringify(body)});
        if (!res.ok) throw Error('restart fixture HTTP ' + res.status);
        return res.json();
      };
      const issued = await post('/mcp/project-setup-tickets',{mode:'new',projectName:'재시작'});
      const redeemed = await post('/mcp/setup-tickets/redeem',{ticket:issued.ticket,clientName:'restart'});
      const operationId = randomUUID();
      async function rpc(name,args) {
        const res = await fetch(base + '/mcp',{method:'POST',headers:{
          Authorization:'Bearer ' + redeemed.token,'Content-Type':'application/json','MCP-Protocol-Version':'2025-11-25'
        },body:JSON.stringify({jsonrpc:'2.0',id:1,method:'tools/call',params:{name,arguments:args}})});
        if (!res.ok) throw Error('restart fixture MCP ' + res.status);
        return (await res.json()).result.structuredContent;
      }
      const request = {operationId,intent:'create',html:'<p>재시작</p>',fileKey:'restart',title:'재시작'};
      if ((await rpc('publish_design',request)).status !== 'queued') throw Error('Expected queued before restart');
      await stop(backend);
      backend = startBackend();
      await eventually(async () => (await rpc('get_publish_status',{operationId})).status === 'queued');
      worker = startWorker();
      await eventually(async () => (await rpc('get_publish_status',{operationId})).status === 'succeeded');
      const replay = await rpc('publish_design',request);
      if (!replay.documentId || replay.documentRevision !== 1) throw Error('Expected successful replay after restart');
      console.log('F9-2 API and processor restart: queued → succeeded, identical operation replayed');
    }
  } finally {
    if (worker?.pid) worker.kill();
    if (backend?.pid) backend.kill();
    if (container) docker('stop', name);
    await close(auth);
  }
}

main().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
