// electron-builder beforePack: refuse to package a stale out/. The renderer
// shows __APP_VERSION__ baked in at build time; packaging after a version
// bump without rebuilding shipped v2.33.5 whose UI said v2.33.4 (and
// carried the old renderer code).
// Then keep the builder's home folder out of the package: node-pty is compiled
// here, and its debug symbols carry the full source path.
const { readFileSync, readdirSync, existsSync } = require('fs')
const { execFileSync } = require('child_process')
const { homedir } = require('os')
const { join } = require('path')

const filesIn = dir => readdirSync(dir, { recursive: true, withFileTypes: true })
  .filter(e => e.isFile()).map(e => join(e.parentPath, e.name))

module.exports = async function checkBuildVersion() {
  const root = join(__dirname, '..')
  const { version } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'))
  const dir = join(root, 'out', 'renderer', 'assets')
  const stamped = readdirSync(dir).filter(f => f.endsWith('.js'))
    .some(f => readFileSync(join(dir, f), 'utf8').includes(JSON.stringify(version)))
  if (!stamped) throw new Error(`out/ was built for another version than ${version}: run "npx electron-vite build" first`)

  const pty = ['pty.node', 'spawn-helper'].map(n => join(root, 'node_modules', 'node-pty', 'build', 'Release', n)).filter(existsSync)
  for (const f of pty) execFileSync('strip', ['-S', f])
  const packed = [...pty, ...['hive-speech', 'hive-calendar'].map(n => join(root, 'scripts', n)),
    ...['out', 'resources/butler'].flatMap(d => filesIn(join(root, d)))]
  const leaks = packed.filter(f => readFileSync(f).includes(homedir()))
  if (leaks.length) throw new Error(`these files would ship your home folder path:\n${leaks.join('\n')}`)
}
