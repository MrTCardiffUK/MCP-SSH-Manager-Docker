import { execFileSync } from 'node:child_process'
import { appendFileSync, readFileSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

const packages = [
  ['mcp-ssh-manager', 'SSH_MANAGER_VERSION'],
  ['supergateway', 'SUPERGATEWAY_VERSION'],
]
const marker = '<!-- upstream-watch -->'

function latest(name) {
  return execFileSync('npm', ['view', name, 'version', '--registry=https://registry.npmjs.org'], {
    encoding: 'utf8', env: { PATH: process.env.PATH, HOME: process.env.HOME },
  }).trim()
}

function issues(method, suffix = '', data) {
  const endpoint = 'repos/' + process.env.GITHUB_REPOSITORY + '/issues' + suffix
  const args = data ? ['--input', '-'] : ['--paginate', '--slurp']
  const output = execFileSync('gh', ['api', '--method', method, endpoint, ...args], {
    encoding: 'utf8', input: JSON.stringify(data),
  })
  return JSON.parse(output)
}

export function watch(dockerfile, lookup = latest, api = issues) {
  const rows = packages.map(([name, variable]) => {
    const pinned = dockerfile.match(new RegExp('^ARG ' + variable + '=(.+)$', 'm'))?.[1]
    const current = lookup(name)
    for (const version of [pinned, current]) {
      if (!/^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/.test(version)) {
        throw new Error('Missing or invalid version for ' + name)
      }
    }
    return { name, pinned, current }
  })
  const summary = rows.map(r => '- ' + r.name + ' pinned at ' + r.pinned + ', latest ' + r.current).join('\n')
  const issue = api('GET', '?state=open&per_page=100').flat().find(i =>
    !i.pull_request && i.user.login === 'github-actions[bot]' && i.body?.startsWith(marker))
  if (rows.some(r => r.pinned !== r.current)) {
    const body = [marker, summary,
      'Review the release notes, update the Dockerfile and matching test fixtures, then run Docker build validation.',
    ].join('\n\n')
    if (!issue) api('POST', '', { title: 'Review upstream package updates', body })
    else if (issue.body !== body) api('PATCH', '/' + issue.number, { body })
  } else if (issue) {
    api('PATCH', '/' + issue.number, { state: 'closed' })
  }
  return summary
}

if (import.meta.url === pathToFileURL(process.argv[1]).href) {
  const summary = watch(readFileSync('Dockerfile', 'utf8'))
  console.log(summary)
  appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary + '\n')
}
