import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { existsSync, writeFileSync, unlinkSync } from 'node:fs';
import { setTimeout as delay } from 'node:timers/promises';

// node-launchers supplies a private workspace and maps yarn to this file.
const role = process.argv[2];
if (role === 'helper') {
  process.on('SIGTERM', () => console.error('helper received TERM'));
  console.error('helper ready');
  setTimeout(() => process.exit(1), 15_000);
} else if (role === 'admin' || role === 'public') {
  console.error(`${role} wrapper ${process.pid}`);
  const server = spawn(process.execPath, [process.argv[1], 'server', role], { stdio: 'inherit' });
  spawn(process.execPath, [process.argv[1], 'helper'], { stdio: 'inherit' });
  server.once('exit', (_, signal) => {
    console.error(`${role} server exited ${signal}`);
    if (!existsSync('linger')) process.exit(23);
    // The referenced helper keeps this wrapper alive even after reaping the server.
  });
} else if (role === 'server') {
  setTimeout(() => process.exit(1), 15_000).unref();
  const marker = 'abort-' + process.argv[3];
  setInterval(() => {
    if (!existsSync(marker)) return;
    unlinkSync(marker);
    unlinkSync(process.argv[3] === 'admin' ? 'listening-4201' : 'listening-4000');
    if (existsSync('ordinary-exit')) process.exit(1);
    process.kill(process.pid, 'SIGABRT');
  }, 20);
} else {
  await exerciseSupervisor();
}

async function exerciseSupervisor() {
  const child = spawn(process.execPath, ['--require', './clock.cjs', role], {
    stdio: ['ignore', 'ignore', 'pipe'],
  });
  let log = '';
  child.stderr.on('data', data => { log += data; });
  const closed = once(child, 'close');
  async function until(pattern) {
    for (let i = 0; i < 250; i++) {
      if (pattern.test(log)) return;
      await delay(20);
    }
    assert.fail(`Missing ${pattern} in:\n${log}`);
  }

  async function listen(port) {
    if (existsSync(`probed-${port}`)) unlinkSync(`probed-${port}`);
    writeFileSync(`listening-${port}`, '');
    for (let i = 0; i < 100; i++) {
      if (existsSync(`probed-${port}`)) {
        unlinkSync(`probed-${port}`);
        return;
      }
      await delay(20);
    }
    assert.fail(`No successful probe for ${port}: ${log}`);
  }

  try {
    await until(/helper ready.*helper ready/s);
    await delay(600);
    assert.doesNotMatch(log, /restart|retrying/);
    await listen(4000);
    await listen(4201);
    writeFileSync('abort-admin', '');
    // Under load the probes miss the lost port before Yarn's exit arrives. Either one starts the same recovery.
    await until(/admin watcher exited \((?:23|port 4201 gone for 3 probes)\); restart #1 in 3s/);
    await until(/admin wrapper .*admin wrapper /s);
    await listen(4201);
    writeFileSync('linger', '');
    writeFileSync('abort-admin', '');
    await until(/admin server exited SIGABRT.*admin server exited SIGABRT/s);
    await until(/admin wrapper .*admin wrapper .*admin wrapper /s);
    assert.match(log, /port 4201 gone for 3 probes.*restart #2 in 6s/);
    assert.match(log, /helper received TERM/);
    assert.equal(log.match(/public wrapper/g).length, 1);
    // Force further wrapper exits to exercise the cap without waiting real minutes.
    unlinkSync('linger');
    writeFileSync('ordinary-exit', '');
    for (const [count, seconds] of [[3, 12], [4, 24], [5, 48], [6, 60]]) {
      await listen(4201);
      writeFileSync('abort-admin', '');
      await until(new RegExp(`restart #${count} in ${seconds}s`));
      if (count < 6) await until(new RegExp(`(admin wrapper .*?){${count + 1}}`, 's'));
    }
    writeFileSync('linger', '');
    unlinkSync('ordinary-exit');
    writeFileSync('abort-public', '');
    await until(/public watcher exited .*port 4000 gone.*restarting dev container/);
    assert.deepEqual(await closed, [1, null]);
  } finally {
    child.kill('SIGTERM');
    await closed;
  }
}
