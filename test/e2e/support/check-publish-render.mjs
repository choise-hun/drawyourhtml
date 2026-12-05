import {build} from 'vite';
import {execFile,execFileSync} from 'node:child_process';
import {createServer} from 'node:http';
import {mkdirSync,copyFileSync,writeFileSync,readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {strict as assert} from 'node:assert';
const dir = resolve('test-results/f9-render-baseline');
mkdirSync(dir,{recursive:true});
await build({root:'frontend',mode:'test',build:{outDir:dir+'/site',emptyOutDir:true}});
await build({configFile:false,publicDir:false,build:{outDir:dir,emptyOutDir:false,
  lib:{entry:'test/e2e/support/publish-baseline.ts',formats:['iife'],name:'ORACLE',fileName:()=>'oracle.js'}}});
copyFileSync('test/e2e/support/publish-baseline.cjs',dir+'/baseline.cjs');
writeFileSync(dir+'/Dockerfile','FROM dyh-render:f9-2\nCOPY . /opt/check\nCOPY baseline.cjs ./baseline.cjs\nENTRYPOINT ["node","baseline.cjs"]\n');
execFileSync('docker',['build','-q','-t','dyh-render-check:f9-2',dir],{stdio:'inherit'});
const flags = ['run','--rm','-i','--network','none','--read-only','--cap-drop','ALL','--security-opt','no-new-privileges',
  '--security-opt','seccomp=render-worker/seccomp.json','--tmpfs','/tmp:rw,nosuid,nodev,size=256m','--pids-limit','128','--memory','768m','--cpus','2'];
const sort = frames => frames.sort((a,b) => (a.variantId+'/'+a.stateId).localeCompare(b.variantId+'/'+b.stateId));
let hits = 0;
const receiver = createServer((_req,res) => { hits++; res.writeHead(204).end(); });
await new Promise(resolve => receiver.listen(0,'127.0.0.1',resolve));
const port = receiver.address().port;
await fetch('http://127.0.0.1:' + port + '/control');
assert.equal(hits,1);
hits = 0;
try {
for (const html of ['<p>일반 HTML</p><img src="data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'8\' height=\'8\'%3E%3Crect width=\'8\' height=\'8\'/%3E%3C/svg%3E">',
  readFileSync('test/fixtures/dyh-spec-v1.html','utf8').replace('https://example.org/remote.png','http://host.docker.internal:' + port + '/remote.png')]) {
  const run = image => new Promise((resolve,reject) => {
    const proc = execFile('docker',[...flags,image],{maxBuffer:64*1024*1024},(err,stdout) => {
      if (err) reject(err); else resolve(JSON.parse(stdout));
    });
    proc.stdin.end(JSON.stringify({html}));
  });
  const [actual,expected] = await Promise.all([run('dyh-render:f9-2'),run('dyh-render-check:f9-2')]);
  assert.deepEqual(sort(actual.frames),sort(expected));
  console.log(actual.kind,expected.length,'frames match including content, actions, warnings and asset hashes');
}
  assert.equal(hits,0);
  console.log('HTTP receiver: control 1, import and render 0');
} finally { await new Promise(resolve => receiver.close(resolve)); }
