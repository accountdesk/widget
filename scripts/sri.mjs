// Einbau-Code mit fester Version und Prüfsumme (Subresource Integrity) in der README.
//
//   node scripts/sri.mjs            zeigt den Einbau-Code zum aktuellen Build (dist/)
//   node scripts/sri.mjs --write    trägt ihn in die README ein (läuft bei `npm version`)
//   node scripts/sri.mjs --check    prüft, dass die README dazu passt (läuft im Release)
import { createHash } from 'node:crypto'
import { readFileSync, writeFileSync } from 'node:fs'

const { version } = JSON.parse(readFileSync('package.json', 'utf8'))
const file = readFileSync('dist/accountdesk-widget.js')
const integrity = 'sha384-' + createHash('sha384').update(file).digest('base64')

const START = '<!-- sri:start -->'
const END = '<!-- sri:ende -->'
const block = `${START}
\`\`\`html
<script
  src="https://cdn.jsdelivr.net/npm/@accountdesk/widget@${version}/dist/accountdesk-widget.js"
  integrity="${integrity}"
  crossorigin="anonymous"
  defer
></script>
\`\`\`
${END}`

const mode = process.argv[2]
if (!mode) {
  console.log(block)
  process.exit(0)
}

const readme = readFileSync('README.md', 'utf8')
const from = readme.indexOf(START)
const to = readme.indexOf(END)
if (from < 0 || to < from) {
  console.error(`README.md: Markierungen ${START} … ${END} fehlen`)
  process.exit(1)
}

if (mode === '--write') {
  writeFileSync('README.md', readme.slice(0, from) + block + readme.slice(to + END.length))
  console.log(`README.md: Einbau-Code für ${version} eingetragen (${integrity})`)
} else if (mode === '--check') {
  if (readme.slice(from, to + END.length) !== block) {
    console.error(
      `README.md passt nicht zu Version ${version} und diesem Build. Erwartet:\n${block}`,
    )
    process.exit(1)
  }
  console.log(`README.md: Einbau-Code für ${version} stimmt`)
} else {
  console.error(`Unbekannte Option ${mode}`)
  process.exit(1)
}
