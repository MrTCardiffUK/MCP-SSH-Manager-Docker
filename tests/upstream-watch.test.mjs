import assert from 'node:assert/strict'
import test from 'node:test'
import { watch } from '../.github/scripts/upstream-watch.mjs'

const dockerfile = 'ARG SSH_MANAGER_VERSION=1.0.0\nARG SUPERGATEWAY_VERSION=1.0.0'

test('one issue tracks successive releases and closes when both pins match', () => {
  const writes = []
  const pages = [[{ user: { login: 'someone' }, body: '<!-- upstream-watch -->' }], []]
  const api = (method, path, data) => {
    if (method === 'GET') return pages
    writes.push([method, path, data])
  }
  watch(dockerfile, () => '1.0.0', api)
  assert.equal(writes.length, 0)
  const update = name => name === 'supergateway' ? '1.0.1' : '1.0.0'
  watch(dockerfile, update, api)
  assert.equal(writes[0][0], 'POST')
  assert.match(writes[0][2].body, /supergateway pinned at 1.0.0, latest 1.0.1/)
  pages[1].push({ user: { login: 'github-actions[bot]' }, number: 7, body: writes[0][2].body })
  watch(dockerfile, update, api)
  assert.equal(writes.length, 1)
  watch(dockerfile, () => '1.0.2', api)
  assert.deepEqual(writes[1].slice(0, 2), ['PATCH', '/7'])
  assert.match(writes[1][2].body, /mcp-ssh-manager pinned at 1.0.0, latest 1.0.2/)
  watch(dockerfile, () => '1.0.0', api)
  assert.deepEqual(writes[2], ['PATCH', '/7', { state: 'closed' }])
})

test('bad inputs and service errors fail the check', () => {
  assert.throws(() => watch('', () => '1.0.0'), /invalid version/)
  assert.throws(() => watch(dockerfile, () => ''), /invalid version/)
  const unavailable = () => { throw new Error('unavailable') }
  assert.throws(() => watch(dockerfile, unavailable), /unavailable/)
  assert.throws(() => watch(dockerfile, () => '1.0.0', unavailable), /unavailable/)
})
