// Pinned and recently opened things, for the sidebar. Kept in this browser:
// a convenience, so losing them (private window, cleared storage) is fine.

import { useEffect, useState } from 'react';

export interface Shortcut {
  /** Route without the leading '#', e.g. "/assistants/triage". */
  href: string;
  name: string;
  kind: string;
}

const PINS = 'oruai.pins';
const RECENT = 'oruai.recent';
const EVENT = 'oruai:shortcuts';
const MAX_RECENT = 5;

function read(key: string): Shortcut[] {
  try {
    const v = JSON.parse(localStorage.getItem(key) ?? '[]');
    return Array.isArray(v) ? v.filter((s) => s && typeof s.href === 'string' && typeof s.name === 'string') : [];
  } catch {
    return [];
  }
}

function write(key: string, list: Shortcut[]) {
  try {
    localStorage.setItem(key, JSON.stringify(list));
  } catch {
    /* storage unavailable: lasts for this page only */
  }
  window.dispatchEvent(new CustomEvent(EVENT));
}

function useList(key: string): Shortcut[] {
  const [list, setList] = useState(() => read(key));
  useEffect(() => {
    const on = () => setList(read(key));
    window.addEventListener(EVENT, on);
    window.addEventListener('storage', on);
    return () => {
      window.removeEventListener(EVENT, on);
      window.removeEventListener('storage', on);
    };
  }, [key]);
  return list;
}

export const usePins = () => useList(PINS);
export const useRecent = () => useList(RECENT);

export function togglePin(s: Shortcut) {
  const pins = read(PINS);
  write(PINS, pins.some((p) => p.href === s.href) ? pins.filter((p) => p.href !== s.href) : [...pins, s]);
}

export function usePinned(href: string): boolean {
  return usePins().some((p) => p.href === href);
}

/** The things worth a shortcut: one assistant, workflow, app and so on. */
const KIND: Record<string, string> = {
  assistants: 'Assistant',
  automations: 'Workflow',
  apps: 'App',
  knowledge: 'Knowledge',
  data: 'Database',
  personas: 'Persona',
  prompts: 'Prompt',
  evals: 'Tests',
  dashboards: 'Dashboard',
};

/** Note a visit to `parts` (the route) if it is one thing's page. */
export function noteVisit(parts: string[]) {
  const [section, raw] = parts;
  const kind = KIND[section];
  if (!kind || !raw || raw === 'new') return;
  let name = raw;
  try {
    name = decodeURIComponent(raw);
  } catch {
    /* keep it as it is */
  }
  const href = `/${section}/${raw}`;
  const recent = read(RECENT);
  if (recent[0]?.href === href) return;
  write(RECENT, [{ href, name, kind }, ...recent.filter((r) => r.href !== href)].slice(0, MAX_RECENT));
}
