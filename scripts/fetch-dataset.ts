import { stat, writeFile } from 'node:fs/promises'
import { defaultDatasetPath } from '../src/catalog/dataset.ts'

const datasetUrl = 'https://d2ufls9ug2ki79.cloudfront.net/uploaded/1797832421911-twiggy_genie_v1.zip'
const destination = process.env.DATASET_ZIP || defaultDatasetPath
const present = await stat(destination).catch((error: NodeJS.ErrnoException) => {
  if (error.code === 'ENOENT') return null
  throw error
})

if (present) {
  if (!present.isFile()) throw new Error(`Dataset path "${destination}" is not a file.`)
  console.log(`Using the existing dataset at "${destination}".`)
} else {
  const response = await fetch(datasetUrl, { signal: AbortSignal.timeout(30_000) })
  if (!response.ok) throw new Error(`Dataset download failed with HTTP ${response.status}.`)
  const archive = new Uint8Array(await response.arrayBuffer())
  await writeFile(destination, archive, { flag: 'wx' })
  console.log(`Downloaded the organizer's dataset to "${destination}".`)
}
