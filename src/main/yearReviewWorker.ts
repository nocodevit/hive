// Worker thread for the year in review: counts once, reports progress, ends.
import { parentPort, workerData } from 'worker_threads'
import { countYear, type YearInput } from './yearReview'

countYear(workerData as YearInput, p => parentPort!.postMessage({ progress: p }))
  .then(review => parentPort!.postMessage({ review }))
  .catch(e => parentPort!.postMessage({ error: e instanceof Error ? e.message : String(e) }))
