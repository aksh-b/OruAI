import { PinIcon, PinOffIcon } from 'lucide-react';
import { togglePin, usePinned } from '../shortcuts';
import { useMemo, useState } from 'react';
import { LayoutGridIcon } from 'lucide-react';
import { EmptyState, ErrorNote, Page, PageHeader } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import { api } from '../api';
import { IconAgent, IconBook, IconData, IconFlow, IconPlus, IconSpark, IconStack, IconTool } from '../icons';
import { modelLabel } from '../labels';
import { useDevMode } from '../prefs';
import { navigate } from '../router';
import { ago, useLoad } from '../util';

type Kind = 'Assistant' | 'Workflow' | 'App' | 'Persona' | 'Prompt' | 'Skill' | 'Knowledge' | 'Database' | 'Tests';

interface Entry {
  kind: Kind;
  name: string;
  description?: string | null;
  meta: string[];
  href: string;
  updated?: string;
}

/** Each kind's plural, icon and tint (tints differ in lightness too). */
const KINDS: Record<Kind, { plural: string; icon: typeof IconAgent; tint: string }> = {
  Assistant: { plural: 'Assistants', icon: IconSpark, tint: 'bg-ember-tint text-primary' },
  Workflow: { plural: 'Workflows', icon: IconFlow, tint: 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300' },
  App: { plural: 'Apps', icon: IconStack, tint: 'bg-lime-50 text-lime-800 dark:bg-lime-950 dark:text-lime-300' },
  Persona: { plural: 'Personas', icon: IconAgent, tint: 'bg-purple-50 text-purple-700 dark:bg-purple-950 dark:text-purple-300' },
  Prompt: { plural: 'Prompts', icon: IconBook, tint: 'bg-secondary text-secondary-foreground' },
  Skill: { plural: 'Skills', icon: IconTool, tint: 'bg-secondary text-secondary-foreground' },
  Knowledge: { plural: 'Knowledge', icon: IconBook, tint: 'bg-teal-50 text-teal-800 dark:bg-teal-950 dark:text-teal-300' },
  Database: { plural: 'Databases', icon: IconData, tint: 'bg-secondary text-secondary-foreground' },
  Tests: { plural: 'Tests', icon: IconTool, tint: 'bg-secondary text-secondary-foreground' },
};

const enc = encodeURIComponent;

/** Build → Library: everything assistants are made of, in one place. */
export function Library() {
  const [dev] = useDevMode();
  const [kind, setKind] = useState<Kind | 'all'>('all');
  const [q, setQ] = useState('');
  const all = useLoad(async () => {
    // One list failing (a feature that is off) leaves the others.
    const [agents, workflows, apps, personas, prompts, skills, collections, connections, evals] = await Promise.allSettled([
      api.agents(),
      api.workflows(),
      api.apps(),
      api.personas(),
      api.prompts(),
      api.skills(),
      api.collections(),
      api.connections(),
      api.evalSets(),
    ]);
    const ok = <T,>(r: PromiseSettledResult<T[]>): T[] => (r.status === 'fulfilled' ? r.value : []);
    const out: Entry[] = [];
    for (const a of ok(agents)) {
      const live = a.summary.labels.live;
      const draft = live !== undefined && a.summary.latest_version > live;
      out.push({
        kind: 'Assistant',
        name: a.summary.name,
        description: a.spec?.description as string | undefined,
        meta: [
          a.spec?.model ? (dev ? a.spec.model : modelLabel(a.spec.model)) : '',
          `${(a.spec?.tools ?? []).length} tools`,
          draft ? 'draft waiting' : '',
        ].filter(Boolean),
        href: `/assistants/${enc(a.summary.name)}`,
        updated: a.summary.updated_at,
      });
    }
    for (const w of ok(workflows))
      out.push({
        kind: 'Workflow',
        name: w.name,
        description: w.description,
        meta: [`v${w.latest_version}`],
        href: `/automations/${enc(w.name)}`,
      });
    for (const a of ok(apps))
      out.push({
        kind: 'App',
        name: a.name,
        description: a.spec.description ?? a.spec.title,
        meta: [
          a.spec.public ? 'public' : 'private',
          a.spec.agent ? `uses ${a.spec.agent}` : a.spec.workflow ? `runs ${a.spec.workflow}` : '',
        ].filter(Boolean),
        href: `/apps/${enc(a.name)}`,
        updated: a.updated_at,
      });
    for (const p of ok(personas))
      out.push({
        kind: 'Persona',
        name: p.summary.name,
        description: p.summary.description,
        meta: [p.used_by.length ? `used by ${p.used_by.length}` : 'not used yet'],
        href: `/personas/${enc(p.summary.name)}`,
        updated: p.summary.updated_at,
      });
    for (const p of ok(prompts))
      out.push({
        kind: 'Prompt',
        name: p.summary.name,
        description: p.spec?.description ?? p.spec?.title,
        meta: [p.used_by.length ? `used by ${p.used_by.length}` : 'not used yet'],
        href: `/prompts/${enc(p.summary.name)}`,
      });
    for (const s of ok(skills))
      out.push({ kind: 'Skill', name: s.name, description: s.description, meta: [`${s.files.length} files`], href: '/skills' });
    for (const c of ok(collections))
      out.push({
        kind: 'Knowledge',
        name: c.name,
        description: c.description,
        meta: [`${c.documents.toLocaleString()} documents`],
        href: `/knowledge/${enc(c.name)}`,
        updated: c.updated_at,
      });
    for (const c of ok(connections))
      out.push({ kind: 'Database', name: c.name, meta: [c.kind], href: `/data/${enc(c.name)}`, updated: c.updated_at });
    for (const e of ok(evals))
      out.push({
        kind: 'Tests',
        name: e.name,
        description: e.description,
        meta: [`${e.cases} cases`],
        href: `/evals/${enc(e.name)}`,
        updated: e.updated_at,
      });
    return out;
  }, [dev]);

  const counts = useMemo(() => {
    const c = new Map<Kind, number>();
    for (const e of all.data ?? []) c.set(e.kind, (c.get(e.kind) ?? 0) + 1);
    return c;
  }, [all.data]);

  const shown = (all.data ?? []).filter(
    (e) =>
      (kind === 'all' || e.kind === kind) &&
      (!q.trim() || `${e.name} ${e.description ?? ''} ${e.meta.join(' ')}`.toLowerCase().includes(q.trim().toLowerCase())),
  );

  return (
    <Page wide>
      <PageHeader
        title="Build"
        subtitle="Everything your assistants are made of, in one place."
        actions={
          <>
            <Input
              aria-label="Filter the library"
              placeholder="Filter by name, tool or model"
              value={q}
              onChange={(e) => setQ(e.target.value)}
              className="w-64 max-w-full"
            />
            <Button onClick={() => navigate('/assistants?new=1')}>
              <IconPlus data-icon="inline-start" />
              New assistant
            </Button>
          </>
        }
      />
      <ErrorNote error={all.error} />
      <div role="group" aria-label="Kind" className="flex flex-wrap gap-1.5">
        <Chip on={kind === 'all'} onClick={() => setKind('all')} label="All" count={all.data?.length} />
        {(Object.keys(KINDS) as Kind[])
          .filter((k) => counts.get(k))
          .map((k) => (
            <Chip key={k} on={kind === k} onClick={() => setKind(k)} label={KINDS[k].plural} count={counts.get(k)} />
          ))}
      </div>
      {!all.data && !all.error && (
        <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3.5">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-40 rounded-xl" />
          ))}
        </div>
      )}
      {all.data && shown.length === 0 && (
        <EmptyState title={q || kind !== 'all' ? 'Nothing matches' : 'Nothing built yet'} icon={<LayoutGridIcon />}>
          {q || kind !== 'all' ? 'Try another filter.' : 'Start with an assistant: pick a template, describe it, or start blank.'}
        </EmptyState>
      )}
      <div className="grid grid-cols-[repeat(auto-fill,minmax(280px,1fr))] gap-3.5">
        {shown.map((e) => (
          <EntryCard key={`${e.kind}/${e.name}`} e={e} />
        ))}
      </div>
    </Page>
  );
}

function Chip({ on, onClick, label, count }: { on: boolean; onClick: () => void; label: string; count?: number }) {
  return (
    <button
      type="button"
      aria-pressed={on}
      onClick={onClick}
      className={cn(
        'inline-flex h-8 items-center gap-1.5 rounded-full border px-3 text-sm transition-colors',
        on ? 'border-foreground bg-foreground text-background' : 'bg-card hover:bg-accent',
      )}
    >
      {label}
      {count !== undefined && <span className="font-mono text-xs opacity-70">{count}</span>}
    </button>
  );
}

function EntryCard({ e }: { e: Entry }) {
  const k = KINDS[e.kind];
  const Icon = k.icon;
  const pinned = usePinned(e.href);
  return (
    <div className="group/card relative">
      <a
        href={`#${e.href}`}
        onClick={(ev) => {
          ev.preventDefault();
          navigate(e.href);
        }}
        className="flex min-h-40 flex-col gap-2.5 rounded-xl border bg-card p-4 text-card-foreground transition-colors hover:border-input focus-visible:ring-3 focus-visible:ring-ring/50 focus-visible:outline-none"
      >
        <div className="flex items-center gap-2.5">
          <span className={cn('flex size-8 shrink-0 items-center justify-center rounded-lg', k.tint)}>
            <Icon />
          </span>
          <div className="flex min-w-0 flex-col leading-tight">
            <span className="truncate font-semibold">{e.name}</span>
            <span className="text-xs text-muted-foreground">{e.kind}</span>
          </div>
        </div>
        <p className="line-clamp-2 flex-1 text-sm text-muted-foreground">{e.description || 'No description yet.'}</p>
        <div className="flex flex-wrap gap-x-3 gap-y-1 border-t pt-2.5 text-xs text-muted-foreground">
          {e.meta.map((m) => (
            <span key={m} className={m === 'draft waiting' ? 'font-medium text-warning-foreground' : undefined}>
              {m}
            </span>
          ))}
          {e.updated && <span className="ml-auto">{ago(e.updated)}</span>}
        </div>
      </a>
      <Button
        variant="ghost"
        size="icon-sm"
        className={cn('absolute top-3 right-3', !pinned && 'opacity-0 group-focus-within/card:opacity-100 group-hover/card:opacity-100')}
        aria-label={pinned ? `Unpin ${e.name}` : `Pin ${e.name} to the sidebar`}
        aria-pressed={pinned}
        title={pinned ? 'Unpin' : 'Pin to the sidebar'}
        onClick={() => togglePin({ href: e.href, name: e.name, kind: e.kind })}
      >
        {pinned ? <PinOffIcon /> : <PinIcon />}
      </Button>
    </div>
  );
}
