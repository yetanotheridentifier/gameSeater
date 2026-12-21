import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import DevPage from './DevPage.tsx'
import { solveInWorker } from '../tables/solveClient.ts'
import './dev.css'

// The dev page's own entry (dev.html), built only when VITE_DEV_PAGE is 'true': see vite.config.ts.
const root = document.getElementById('root')
if (!root) throw new Error('dev.html has no #root element')

createRoot(root).render(
  <StrictMode>
    <DevPage solve={solveInWorker} />
  </StrictMode>,
)
