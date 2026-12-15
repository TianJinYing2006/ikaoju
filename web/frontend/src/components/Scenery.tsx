import { Folio } from '../features/report/Folio'

/** The paired leaves are the two pages of the reader's signature. */
export function Signature() {
  return <span className="signature">
    <svg aria-hidden="true" viewBox="0 0 40 40" width="35" height="35" fill="currentColor">
      <path d="M2 11c6 0 12 2 17 7v18C14 32 8 30 2 30zM38 11c-6 0-12 2-17 7v18c5-4 11-6 17-6z" />
      <path className="signature-leaf" d="M8 4c6 1 10 6 12 12A32 32 0 0 0 8 10zm24 0c-6 1-10 6-12 12a32 32 0 0 1 12-6z" />
    </svg>
    爱考据
  </span>
}

export function Scenery() {
  return <Folio still daylight />
}

const paths = {
  history: 'M3 5v5h5M3 10a9 9 0 1 1 1 7M12 7v5l3.5 2',
  book: 'M12 6Q7 3 2 5v14q5-2 10 1 5-3 10-1V5q-5-2-10 1v14',
  help: 'M21.5 12a9.5 9.5 0 1 1-19 0 9.5 9.5 0 0 1 19 0M9 9a3 3 0 1 1 4.5 2.6Q12 12.3 12 14M12 17v.35',
  note: 'M14 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-8M10 15l1-4 8-8 3 3-8 8-4 1Z',
  upload: 'M21 10 11 20a6 6 0 0 1-8-8L13 2a4 4 0 0 1 6 6L9 18a2.1 2.1 0 0 1-3-3l9-9',
  fast: 'M14 2 4 14h7l-1 8 10-12h-7l1-8Z',
  research: 'M12 3 2 8l10 5 10-5-10-5ZM2 12l10 5 10-5M2 16l10 5 10-5',
  arrow: 'M12 20V4m-7 7 7-7 7 7',
  sliders: 'M3 7h4m4 0h10M3 17h10m4 0h4M11 7a2 2 0 1 1-4 0 2 2 0 1 1 4 0M17 17a2 2 0 1 1-4 0 2 2 0 1 1 4 0',
  close: 'M6 6l12 12M6 18 18 6',
  focus: 'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5',
  shrink: 'M3 8h5V3m8 0v5h5M3 16h5v5m8 0v-5h5',
  back: 'M4 12h16M11 5l-7 7 7 7',
  plus: 'M12 4v16M4 12h16',
  index: 'M3 5h1m4 0h13M3 12h1m4 0h10M3 19h1m4 0h13',
  down: 'm6 9 6 6 6-6',
  more: 'M4 12h.2m7.7 0h.2m7.7 0h.2',
  day: 'M17 12a5 5 0 1 1-10 0 5 5 0 0 1 10 0M12 1v2m0 18v2M1 12h2m18 0h2M4 4l1.5 1.5m13 13L20 20M4 20l1.5-1.5m13-13L20 4',
  night: 'M21 14A9 9 0 1 1 10 3a8 8 0 0 0 11 11Z',
  export: 'M12 3v12m-5-5 5 5 5-5M3 14v5a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1v-5',
  evidence: 'M5 3h11v10M5 3a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2h6M3 18q0-2 2-2h6M7 7h5m-5 4h3M20 16a4 4 0 1 1-8 0 4 4 0 0 1 8 0m-1 3 3 3',
  seal: 'M12 2 3 6v5q0 6 9 11 9-5 9-11V6ZM8 12l3 3 5-6',
  alert: 'M12 3 2 20h20ZM12 9v5m0 3v.15',
}
export function Icon({ name, size = 18 }: { name: keyof typeof paths; size?: number }) {
  return <svg aria-hidden="true" width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" strokeLinejoin="round"><path d={paths[name]} /></svg>
}
