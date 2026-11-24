import assert from 'node:assert/strict'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { forwardAdbPort, reverseAdbPort, selectAdbDevice } from '../src/client/adb-device.js'

if (process.platform === 'win32') {
  console.log('ADB fixture test skipped on Windows')
  process.exit(0)
}

const dir = await mkdtemp(path.join(tmpdir(), 'assists-adb-test-'))
const originalPath = process.env.PATH
const logPath = path.join(dir, 'calls')
try {
  await writeFile(path.join(dir, 'adb'), `#!/bin/sh
printf '%s\n' "$*" >> "$ASSISTS_TEST_ADB_LOG"
if [ "$1" = devices ]; then
  printf 'List of devices attached\n%s\n' "$ASSISTS_TEST_ADB_DEVICES"
elif [ "$3" = forward ] && [ "$4" = tcp:0 ]; then
  printf '42381\n'
elif [ "$3" = reverse ] && [ "$4" = tcp:0 ]; then
  printf '42382\n'
fi
`, { mode: 0o700 })
  process.env.PATH = `${dir}${path.delimiter}${originalPath ?? ''}`
  process.env.ASSISTS_TEST_ADB_LOG = logPath
  process.env.ASSISTS_TEST_ADB_DEVICES = 'device-a\tdevice'
  assert.equal((await selectAdbDevice()).serial, 'device-a')
  process.env.ASSISTS_TEST_ADB_DEVICES = 'device-a\tdevice\ndevice-b\tdevice'
  await assert.rejects(selectAdbDevice(), /Multiple ADB devices/)
  assert.equal((await selectAdbDevice('device-b')).serial, 'device-b')
  process.env.ASSISTS_TEST_ADB_DEVICES = 'device-a\tunauthorized'
  await assert.rejects(selectAdbDevice(), /unauthorized/)
  const forward = await forwardAdbPort('device-a', 39173)
  assert.equal(forward.port, 42381)
  await forward.close()
  await forward.close()
  const reverse = await reverseAdbPort('device-a', 12345)
  assert.equal(reverse.port, 42382)
  await reverse.close()
  const calls = await readFile(logPath, 'utf8')
  assert.equal((calls.match(/forward --remove tcp:42381/g) ?? []).length, 1)
  assert.equal((calls.match(/reverse --remove tcp:42382/g) ?? []).length, 1)
  console.log('ADB discovery and port forwarding: PASSED')
} finally {
  process.env.PATH = originalPath
  delete process.env.ASSISTS_TEST_ADB_LOG
  delete process.env.ASSISTS_TEST_ADB_DEVICES
  await rm(dir, { recursive: true, force: true })
}
