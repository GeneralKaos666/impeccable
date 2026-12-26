/**
 * Fork-only Termux release tooling: ELF gate, cross-build script, .deb
 * packaging, and the release workflow. These tests stay off the network and
 * run the scripts against stubbed NDK/readelf/nm tools.
 */
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const POSIX = process.platform !== 'win32';
const posixOnly = POSIX ? {} : { skip: 'POSIX shell scripts' };

function run(cmd, args, { env = {}, cwd = ROOT } = {}) {
  return spawnSync(cmd, args, { cwd, encoding: 'utf8', env: { ...process.env, ...env } });
}

function tempDir(t, prefix) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), prefix));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function writeExecutable(file, body) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body, { mode: 0o755 });
}

function fakeNdk(root, { api = 29, prebuilt = 'linux-x86_64' } = {}) {
  const ndk = path.join(root, 'android-ndk-r28b');
  const bin = path.join(ndk, 'toolchains', 'llvm', 'prebuilt', prebuilt, 'bin');
  for (const name of [`aarch64-linux-android${api}-clang`, `aarch64-linux-android${api}-clang++`, 'llvm-ar']) {
    writeExecutable(path.join(bin, name), '#!/bin/sh\nexit 0\n');
  }
  return ndk;
}

const GOOD_HEADER = [
  '  Class:                             ELF64',
  '  Data:                              2\'s complement, little endian',
  '  Type:                              DYN (Position-Independent Executable file)',
  '  Machine:                           AArch64',
  '',
].join('\n');
const GOOD_PROGRAMS = [
  '  INTERP         0x0000000000000318 0x0000000000000318 0x0000000000000318',
  '                 0x000000000000001b 0x000000000000001b  R      0x1',
  '      [Requesting program interpreter: /system/bin/linker64]',
  '',
].join('\n');
const GOOD_DYNAMIC = [
  ' 0x0000000000000001 (NEEDED)             Shared library: [libc.so]',
  ' 0x0000000000000001 (NEEDED)             Shared library: [libdl.so]',
  ' 0x0000000000000001 (NEEDED)             Shared library: [libm.so]',
  '',
].join('\n');
const GOOD_NM = '         U malloc\n         U free\n';

function runElfGate(t, { header = GOOD_HEADER, programs = GOOD_PROGRAMS, dynamic = GOOD_DYNAMIC, nm = GOOD_NM } = {}) {
  const dir = tempDir(t, 'impeccable-elf-');
  const elf = path.join(dir, 'impeccable');
  fs.writeFileSync(elf, 'not really an elf');
  for (const [name, text] of Object.entries({ header, programs, dynamic, nm })) {
    fs.writeFileSync(path.join(dir, `${name}.txt`), text);
  }
  writeExecutable(path.join(dir, 'readelf'), [
    '#!/bin/sh',
    'case "$1" in',
    '  -h) cat "$FAKE_HEADER" ;;',
    '  -l) cat "$FAKE_PROGRAMS" ;;',
    '  -d) cat "$FAKE_DYNAMIC" ;;',
    '  *) exit 2 ;;',
    'esac',
    '',
  ].join('\n'));
  writeExecutable(path.join(dir, 'nm'), '#!/bin/sh\ncat "$FAKE_NM"\n');
  return run('bash', [path.join(ROOT, 'scripts/check-termux-elf.sh'), elf], {
    env: {
      READELF: path.join(dir, 'readelf'),
      NM: path.join(dir, 'nm'),
      FAKE_HEADER: path.join(dir, 'header.txt'),
      FAKE_PROGRAMS: path.join(dir, 'programs.txt'),
      FAKE_DYNAMIC: path.join(dir, 'dynamic.txt'),
      FAKE_NM: path.join(dir, 'nm.txt'),
    },
  });
}

test('ELF gate accepts an AArch64 PIE linking Android Bionic linker', posixOnly, (t) => {
  const res = runElfGate(t);
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /check-termux-elf: .* OK/);
});

test('ELF gate rejects wrong architecture, non-PIE, wrong interpreter, glibc, musl and __errno_location', posixOnly, (t) => {
  const bad = [
    ['machine', { header: GOOD_HEADER.replace('AArch64', 'Advanced Micro Devices X86-64') }, /AArch64/],
    ['type', { header: GOOD_HEADER.replace('DYN (Position-Independent Executable file)', 'EXEC (Executable file)') }, /PIE|DYN/],
    ['interpreter', { programs: GOOD_PROGRAMS.replace('/system/bin/linker64', '/lib/ld-linux-aarch64.so.1') }, /linker64/],
    ['glibc', { dynamic: GOOD_DYNAMIC + ' 0x0000000000000001 (NEEDED)             Shared library: [libc.so.6]\n' }, /glibc/],
    ['musl', { dynamic: GOOD_DYNAMIC + ' 0x0000000000000001 (NEEDED)             Shared library: [libc.musl-aarch64.so.1]\n' }, /musl/],
    ['errno', { nm: GOOD_NM + '         U __errno_location\n' }, /__errno_location/],
  ];
  for (const [name, opts, expected] of bad) {
    const res = runElfGate(t, opts);
    assert.notEqual(res.status, 0, `${name} must fail`);
    assert.match(res.stderr, expected, `${name}: ${res.stderr}`);
  }
});

test('build-termux dry run resolves NDK r28b, API 29, cargo and ELF gate commands', posixOnly, (t) => {
  const dir = tempDir(t, 'impeccable-build-');
  const ndk = fakeNdk(dir, { api: 29 });
  const out = path.join(dir, 'out');
  const target = path.join(dir, 'target');
  const res = run('bash', [path.join(ROOT, 'scripts/build-termux.sh')], {
    env: {
      TERMUX_DRY_RUN: '1',
      ANDROID_NDK_HOME: `${ndk}/`,
      ANDROID_NDK_LATEST_HOME: '',
      ANDROID_HOME: '',
      ANDROID_SDK_ROOT: '',
      ANDROID_API: '',
      CARGO_TARGET_DIR: target,
      OUT: out,
    },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /aarch64-linux-android29-clang/);
  assert.match(res.stdout, /cargo build --locked --release -p impeccable --target aarch64-linux-android/);
  assert.match(res.stdout, /scripts\/check-termux-elf\.sh/);
  assert.match(res.stdout, new RegExp(out.replaceAll('\\', '\\\\')));
  assert.doesNotMatch(res.stdout, /\/\/toolchains/);
});

test('build-termux honours ANDROID_API and fails clearly without an NDK', posixOnly, (t) => {
  const dir = tempDir(t, 'impeccable-build-api-');
  const ndk = fakeNdk(dir, { api: 30 });
  const res = run('bash', [path.join(ROOT, 'scripts/build-termux.sh')], {
    env: {
      TERMUX_DRY_RUN: '1',
      ANDROID_NDK_HOME: ndk,
      ANDROID_NDK_LATEST_HOME: '',
      ANDROID_HOME: '',
      ANDROID_SDK_ROOT: '',
      ANDROID_API: '30',
    },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.match(res.stdout, /aarch64-linux-android30-clang/);

  const missing = run('bash', [path.join(ROOT, 'scripts/build-termux.sh')], {
    env: {
      TERMUX_DRY_RUN: '1',
      ANDROID_NDK_HOME: path.join(dir, 'none'),
      ANDROID_NDK_LATEST_HOME: '',
      ANDROID_HOME: '',
      ANDROID_SDK_ROOT: '',
    },
  });
  assert.notEqual(missing.status, 0);
  assert.match(missing.stderr, /Android NDK not found/);
});

function hasDpkgDeb() {
  return spawnSync('dpkg-deb', ['--version'], { encoding: 'utf8' }).status === 0;
}
const packaging = POSIX && hasDpkgDeb() ? {} : { skip: 'needs POSIX shell and dpkg-deb' };

function stageFakeEngine(dir) {
  const bin = path.join(dir, 'fake-impeccable');
  writeExecutable(bin, '#!/bin/sh\nprintf \'fake-engine %s\\n\' "$*"\n');
  return bin;
}

test('package-termux-deb builds raw binary, Termux deb and SHA256SUMS', packaging, (t) => {
  const dir = tempDir(t, 'impeccable-pkg-');
  const bin = stageFakeEngine(dir);
  const out = path.join(dir, 'out');
  const work = path.join(dir, 'work');
  const res = run('bash', [path.join(ROOT, 'scripts/package-termux-deb.sh')], {
    env: { VERSION: '1.2.3', REVISION: '4', BIN: bin, OUT: out, WORK: work },
  });
  assert.equal(res.status, 0, res.stderr);

  const raw = path.join(out, 'impeccable-1.2.3-android-aarch64');
  const deb = path.join(out, 'impeccable_1.2.3-4_aarch64.deb');
  const sums = path.join(out, 'SHA256SUMS');
  for (const f of [raw, deb, sums]) assert.ok(fs.existsSync(f), f);
  assert.deepEqual(fs.readFileSync(raw), fs.readFileSync(bin));
  assert.equal(fs.statSync(raw).mode & 0o777, 0o755);
  assert.equal(fs.statSync(deb).mode & 0o777, 0o644);
  assert.equal(fs.statSync(sums).mode & 0o777, 0o644);

  const expected = new Map([
    [path.basename(raw), createHash('sha256').update(fs.readFileSync(raw)).digest('hex')],
    [path.basename(deb), createHash('sha256').update(fs.readFileSync(deb)).digest('hex')],
  ]);
  const lines = fs.readFileSync(sums, 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  for (const line of lines) {
    const [digest, name] = line.split(/\s+/);
    assert.equal(digest, expected.get(name), name);
  }

  const info = run('dpkg-deb', ['-I', deb]).stdout;
  assert.match(info, /^\s*Package: impeccable$/m);
  assert.match(info, /^\s*Version: 1\.2\.3-4$/m);
  assert.match(info, /^\s*Architecture: aarch64$/m);
  assert.match(info, /^\s*Depends: ca-certificates$/m);
  assert.match(info, /^\s*Description: Impeccable engine binary for Android\/Termux$/m);

  const contents = run('dpkg-deb', ['-c', deb]).stdout;
  for (const [mode, item] of [
    ['-rwxr-xr-x', 'usr/bin/impeccable'],
    ['-rwxr-xr-x', 'usr/libexec/impeccable/impeccable'],
    ['-rw-r--r--', 'usr/share/doc/impeccable/LICENSE'],
    ['-rw-r--r--', 'usr/share/doc/impeccable/NOTICE.md'],
  ]) {
    assert.match(contents, new RegExp(`${mode}[^\\n]*${item.replaceAll('/', '\\/')}$`, 'm'), item);
  }

  const extract = path.join(dir, 'extract');
  const x = run('dpkg-deb', ['-x', deb, extract]);
  assert.equal(x.status, 0, x.stderr);
  const prefix = path.join(extract, 'data/data/com.termux/files/usr');
  const engine = path.join(prefix, 'libexec/impeccable/impeccable');
  const wrapper = path.join(prefix, 'bin/impeccable');
  assert.deepEqual(fs.readFileSync(engine), fs.readFileSync(bin));
  assert.match(fs.readFileSync(wrapper, 'utf8'), /^#!\/data\/data\/com\.termux\/files\/usr\/bin\/sh/);
  assert.equal(fs.statSync(engine).mode & 0o777, 0o755);
  assert.equal(fs.statSync(wrapper).mode & 0o777, 0o755);
  assert.deepEqual(fs.readFileSync(path.join(prefix, 'share/doc/impeccable/LICENSE')), fs.readFileSync(path.join(ROOT, 'LICENSE')));
  assert.deepEqual(fs.readFileSync(path.join(prefix, 'share/doc/impeccable/NOTICE.md')), fs.readFileSync(path.join(ROOT, 'NOTICE.md')));

  const wrapped = run('sh', [wrapper, 'probe-ok']);
  assert.equal(wrapped.status, 0, wrapped.stderr);
  assert.equal(wrapped.stdout.trim(), 'fake-engine probe-ok');
});

test('package-termux-deb defaults version/revision and rejects invalid inputs or missing binary', packaging, (t) => {
  const dir = tempDir(t, 'impeccable-pkg-defaults-');
  const bin = stageFakeEngine(dir);
  const out = path.join(dir, 'out');
  const work = path.join(dir, 'work');
  const engineVersion = fs.readFileSync(path.join(ROOT, 'ENGINE_VERSION'), 'utf8').trim();
  const res = run('bash', [path.join(ROOT, 'scripts/package-termux-deb.sh')], {
    env: { VERSION: '', REVISION: '', BIN: bin, OUT: out, WORK: work },
  });
  assert.equal(res.status, 0, res.stderr);
  assert.ok(fs.existsSync(path.join(out, `impeccable_${engineVersion}-1_aarch64.deb`)));

  for (const [name, env, pattern] of [
    ['bad revision', { VERSION: '1.2.3', REVISION: '0', BIN: bin }, /REVISION/],
    ['bad version', { VERSION: 'v1.2', REVISION: '1', BIN: bin }, /VERSION/],
    ['missing binary', { VERSION: '1.2.3', REVISION: '1', BIN: path.join(dir, 'nope') }, /missing binary|not executable/],
  ]) {
    const bad = run('bash', [path.join(ROOT, 'scripts/package-termux-deb.sh')], {
      env: { OUT: path.join(dir, 'bad-out'), WORK: path.join(dir, 'bad-work'), ...env },
    });
    assert.notEqual(bad.status, 0, name);
    assert.match(bad.stderr, pattern, `${name}: ${bad.stderr}`);
  }
});

test('termux release workflow builds NDK r28b API 29 target and publishes release assets', () => {
  const file = path.join(ROOT, '.github/workflows/termux-release.yml');
  assert.ok(fs.existsSync(file), 'workflow exists');
  const text = fs.readFileSync(file, 'utf8');
  assert.match(text, /workflow_dispatch:/);
  assert.match(text, /termux-v\*/);
  assert.match(text, /contents:\s*write/);
  assert.match(text, /actions\/checkout@[a-f0-9]{40}/);
  assert.match(text, /r28b/);
  assert.match(text, /ndk-?r?28b|android-ndk-r28b/i);
  assert.match(text, /ANDROID_API:\s*['"]?29['"]?/);
  assert.match(text, /aarch64-linux-android/);
  assert.match(text, /scripts\/build-termux\.sh/);
  assert.match(text, /scripts\/package-termux-deb\.sh/);
  assert.match(text, /scripts\/check-termux-elf\.sh/);
  assert.match(text, /gh release create/);
  assert.match(text, /SHA256SUMS/);
});
