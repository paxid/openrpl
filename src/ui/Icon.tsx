import type { ReactNode } from 'react';

const PATHS = {
  pan: <path d="M8 1.5v13M1.5 8h13M8 1.5 6 3.5M8 1.5l2 2M8 14.5l-2-2M8 14.5l2-2M1.5 8l2-2M1.5 8l2 2M14.5 8l-2-2M14.5 8l-2 2" />,
  probe: <><circle cx="8" cy="8" r="4" /><path d="M8 1v4M8 11v4M1 8h4M11 8h4" /></>,
  line: <><path d="M4 12 12 4" strokeDasharray="2.5 2.5" /><circle cx="3" cy="13" r="1.6" className="solid" /><circle cx="13" cy="3" r="1.6" className="solid" /></>,
  area: <><rect x="1.5" y="2.5" width="13" height="11" rx="1" /><path d="M1.5 7h2l3-1M1.500 9h2l3 1" /></>,
  shape: <><path d="M1.500 5.500h3l3 3.500c2-.5 4-2.500 7-5.500" /><circle cx="4.500" cy="5.500" r="1.600" className="solid" /><circle cx="7.500" cy="9" r="1.600" className="solid" /><circle cx="14" cy="3.500" r="1.600" className="solid" /></>,
  nozzle: <path d="M1.500 4h3.500l2 2.500c2-.5 4.500-2 7.500-4M1.500 12h3.500l2-2.500c2 .5 4.500 2 7.500 4" />,
  plume: <><path d="M1 6c1.500-.4 2.500-1 3.500-2M1 10c1.500.4 2.500 1 3.500 2" /><path d="M4.500 4C7 2.500 9 5.500 11.500 4.500S14 4 15 4M4.500 12c2.500 1.500 4.500-1.500 7-.5s2.500.5 3.500.5" strokeDasharray="2 2" /></>,
  minus: <path d="M3 8h10" />,
  plus: <path d="M3 8h10M8 3v10" />,
  play: <path className="solid" d="M4 2.500v11l9.500-5.500z" />,
  pause: <path className="solid" d="M3.500 2.500h3v11h-3zM9.500 2.500h3v11h-3z" />,
  prev: <><path className="solid" d="M12 3v10L5 8z" /><path d="M4 3v10" /></>,
  next: <><path className="solid" d="M4 3v10l7-5z" /><path d="M12 3v10" /></>,
  loop: <path d="M12.500 5.500H5a3 3 0 0 0-3 3M3.500 10.500H11a3 3 0 0 0 3-3M10.500 3l2.500 2.500L10.500 8M5.500 8 3 10.500 5.500 13" />,
  chevron: <path d="m6 3.500 4.500 4.500L6 12.500" />,
  down: <path d="M3.500 6 8 10.500 12.500 6" />,
  present: <><rect x="1.500" y="2.500" width="13" height="8.500" rx="1" /><path d="M8 11v2.500M5 13.500h6" /></>,
  fullscreen: <path d="M2 6V2h4M10 2h4v4M14 10v4h-4M6 14H2v-4" />,
  close: <path d="m3.500 3.500 9 9M12.500 3.500l-9 9" />,
  sun: <><circle cx="8" cy="8" r="3" /><path d="M8 1v1.500M8 13.500V15M1 8h1.500M13.500 8H15M3 3l1 1M12 12l1 1M13 3l-1 1M4 12l-1 1" /></>,
  drop: <path d="M8 1.5c2.600 3.200 4.500 5.400 4.500 8.200a4.500 4.500 0 0 1-9 0C3.500 6.900 5.400 4.700 8 1.500z" />,
  moon: <path d="M13.500 9.500A6 6 0 0 1 6.500 2.500a6 6 0 1 0 7 7z" />,
} satisfies Record<string, ReactNode>;

export type IconName = keyof typeof PATHS;

export function Icon({ name }: { name: IconName }) {
  return <svg className="icon" viewBox="0 0 16 16" aria-hidden="true">{PATHS[name]}</svg>;
}
