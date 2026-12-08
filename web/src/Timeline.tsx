// What a run did, step by step, as bars on one time axis: used beside the
// chat while a reply is being written, and on a run's page afterwards.

import { useState, type ReactNode } from 'react';
import { BrainIcon, ChevronRightIcon, HandIcon, LayersIcon, WorkflowIcon, WrenchIcon } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { EventEnvelope, Step } from './api';
import { modelLabel, toolLabel, toolSentence } from './labels';
import { money } from './util';

export interface TimelineRow {
  key: string | number;
  kind: string;
  /** Plain words: "Thinking", "Used Calculator". */
  label: string;
  /** A second, quieter line: what the tool was asked, which model. */
  note?: string;
  /** Epoch ms. A row with no end is still going. */
  start: number;
  end: number | null;
  status?: 'running' | 'waiting' | 'error' | 'done';
  cost?: number | null;
  detail?: ReactNode;
}

const ICON: Record<string, typeof BrainIcon> = {
  model: BrainIcon,
  tool: WrenchIcon,
  approval: HandIcon,
  node: WorkflowIcon,
  compaction: LayersIcon,
};

const BAR: Record<string, string> = {
  model: 'bg-primary/70',
  tool: 'bg-chart-2',
  approval: 'bg-amber-500/70',
  node: 'bg-chart-3',
  compaction: 'bg-muted-foreground/40',
};

export function span(ms: number): string {
  if (ms < 1000) return `${Math.max(0, Math.round(ms))} ms`;
  if (ms < 60_000) return `${(ms / 1000).toFixed(1)} s`;
  return `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s`;
}

/** Rows on a shared axis from `start` to the last end (or now). */
export function Timeline({ rows, compact, now = Date.now() }: { rows: TimelineRow[]; compact?: boolean; now?: number }) {
  const [open, setOpen] = useState<Set<string | number>>(new Set());
  if (!rows.length) return null;
  const t0 = Math.min(...rows.map((r) => r.start));
  const t1 = Math.max(t0 + 1, ...rows.map((r) => r.end ?? now));
  const total = t1 - t0;
  const pct = (t: number) => ((t - t0) / total) * 100;
  const toggle = (k: string | number) =>
    setOpen((s) => {
      const n = new Set(s);
      if (n.has(k)) n.delete(k);
      else n.add(k);
      return n;
    });

  return (
    <div className="flex flex-col text-sm" role="list">
      <div
        className={cn(
          'grid items-end gap-3 pb-1 text-[11px] text-muted-foreground',
          compact ? 'grid-cols-[minmax(0,1fr)_4rem]' : 'grid-cols-[minmax(0,1fr)_4rem] sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_4.5rem]',
        )}
      >
        <span>Step</span>
        {!compact && (
          <span className="hidden justify-between tabular-nums sm:flex">
            <span>0</span>
            <span>{span(total / 2)}</span>
            <span>{span(total)}</span>
          </span>
        )}
        <span className="text-right">Took</span>
      </div>
      {rows.map((r) => {
        const Icon = ICON[r.kind] ?? BrainIcon;
        const end = r.end ?? now;
        const left = pct(r.start);
        const width = Math.max(0.8, pct(end) - left);
        const live = r.end === null;
        const expandable = r.detail !== undefined;
        const isOpen = open.has(r.key);
        const bar = (
          <div className="relative h-2 rounded-full bg-muted" aria-hidden="true">
            <div
              className={cn(
                'absolute inset-y-0 rounded-full',
                r.status === 'error' ? 'bg-destructive' : (BAR[r.kind] ?? 'bg-primary/70'),
                live && 'animate-ember',
              )}
              style={{ left: `${left}%`, width: `${width}%` }}
            />
          </div>
        );
        return (
          <div key={r.key} role="listitem" className="border-t first:border-t-0">
            <button
              type="button"
              disabled={!expandable}
              onClick={() => toggle(r.key)}
              aria-expanded={expandable ? isOpen : undefined}
              className={cn(
                'grid w-full items-center gap-x-3 gap-y-1 py-2 text-left',
                compact
                  ? 'grid-cols-[minmax(0,1fr)_4rem]'
                  : 'grid-cols-[minmax(0,1fr)_4rem] sm:grid-cols-[minmax(0,14rem)_minmax(0,1fr)_4.5rem]',
                expandable && 'cursor-pointer hover:bg-muted/40',
              )}
            >
              <span className="flex min-w-0 items-center gap-2">
                <ChevronRightIcon
                  className={cn(
                    'size-3.5 shrink-0 text-muted-foreground transition-transform',
                    isOpen && 'rotate-90',
                    !expandable && 'invisible',
                  )}
                />
                <Icon className={cn('size-4 shrink-0', r.status === 'error' ? 'text-destructive' : 'text-muted-foreground')} />
                <span className="flex min-w-0 flex-col">
                  <span className="truncate">
                    {r.label}
                    {r.status === 'waiting' && <span className="ml-1.5 text-xs text-amber-600 dark:text-amber-400">waiting</span>}
                  </span>
                  {r.note && <span className="truncate text-xs text-muted-foreground">{r.note}</span>}
                </span>
              </span>
              {!compact && <div className="hidden sm:block">{bar}</div>}
              <span className="flex flex-col items-end text-xs tabular-nums text-muted-foreground">
                <span className={cn(live && 'text-foreground')}>{live ? `${span(end - r.start)}…` : span(end - r.start)}</span>
                {!!r.cost && <span>{money(r.cost)}</span>}
              </span>
              <div className={cn('col-span-2 pl-[3.25rem]', !compact && 'sm:hidden')}>{bar}</div>
            </button>
            {expandable && isOpen && <div className="flex flex-col gap-3 pb-3 pl-[3.25rem]">{r.detail}</div>}
          </div>
        );
      })}
    </div>
  );
}

const at = (t: string) => new Date(t).getTime();

/** Timeline rows from a run's events, as they stream in. */
export function rowsFromEvents(
  events: EventEnvelope[],
  dev: boolean,
  detail?: (kind: 'tool', asked: string | undefined, got: string) => ReactNode,
): TimelineRow[] {
  const rows: TimelineRow[] = [];
  const byKey = new Map<string, TimelineRow>();
  let model = '';
  const close = (k: string, t: number, patch: Partial<TimelineRow> = {}) => {
    const r = byKey.get(k);
    if (r && r.end === null)
      Object.assign(r, { end: t, status: r.status === 'running' || r.status === 'waiting' ? 'done' : r.status }, patch);
  };
  for (const e of events) {
    const t = at(e.ts);
    switch (e.type) {
      case 'run_started':
        model = e.model;
        break;
      case 'model_routed':
        model = e.model;
        break;
      case 'step_started': {
        const r: TimelineRow = {
          key: `m${e.step}`,
          kind: 'model',
          label: 'Thinking',
          note: dev ? `step ${e.step} · ${model}` : model ? modelLabel(model) : undefined,
          start: t,
          end: null,
          status: 'running',
        };
        byKey.set(r.key as string, r);
        rows.push(r);
        break;
      }
      case 'step_replayed':
        byKey.set(`m${e.step}`, { key: `m${e.step}`, kind: 'model', label: 'Thinking (reused)', start: t, end: t, status: 'done' });
        rows.push(byKey.get(`m${e.step}`)!);
        break;
      case 'usage':
        close(`m${e.step}`, t, { cost: e.cost });
        break;
      case 'tool_call': {
        for (const r of rows) if (r.kind === 'model' && r.end === null) Object.assign(r, { end: t, status: 'done' });
        const r: TimelineRow = {
          key: `t${e.id}`,
          kind: 'tool',
          label: dev ? e.name : `Used ${toolLabel(e.name)}`,
          note: toolSentence(e.name, e.input),
          start: t,
          end: null,
          status: 'running',
        };
        byKey.set(r.key as string, r);
        rows.push(r);
        break;
      }
      case 'approval_required': {
        const tool = byKey.get(`t${e.id}`);
        if (tool) tool.status = 'waiting';
        const r: TimelineRow = {
          key: `a${e.id}`,
          kind: 'approval',
          label: 'Waiting for your OK',
          note: toolLabel(e.name),
          start: t,
          end: null,
          status: 'waiting',
        };
        byKey.set(r.key as string, r);
        rows.push(r);
        break;
      }
      case 'approval_resolved': {
        close(`a${e.id}`, t, { label: e.approved ? 'You allowed it' : 'You said no', status: e.approved ? 'done' : 'error' });
        const tool = byKey.get(`t${e.id}`);
        if (tool?.status === 'waiting') tool.status = 'running';
        if (!e.approved) close(`t${e.id}`, t, { status: 'error', note: 'Not done' });
        break;
      }
      case 'tool_result': {
        const r = byKey.get(`t${e.id}`);
        const text = e.output.content.map((c) => (c.type === 'text' ? c.text : `[${c.type}]`)).join('\n');
        close(`t${e.id}`, t, { status: e.output.is_error ? 'error' : 'done' });
        if (r && detail) r.detail = detail('tool', r.note, text);
        break;
      }
      case 'compacted': {
        rows.push({ key: `c${e.seq}`, kind: 'compaction', label: 'Summarized earlier messages', start: t, end: t, status: 'done' });
        break;
      }
      case 'node_started': {
        const r: TimelineRow = { key: `n${e.node}`, kind: 'node', label: e.node, note: e.kind, start: t, end: null, status: 'running' };
        byKey.set(r.key as string, r);
        rows.push(r);
        break;
      }
      case 'node_finished':
        close(`n${e.node}`, t, { status: e.status === 'failed' ? 'error' : 'done', note: e.status === 'skipped' ? 'skipped' : undefined });
        break;
      case 'run_finished':
        for (const r of rows)
          if (r.end === null)
            Object.assign(r, { end: t, status: e.status === 'completed' ? 'done' : r.status === 'waiting' ? 'done' : 'error' });
        break;
    }
  }
  // The last thinking step of a finished run is the one that wrote the answer.
  const lastModel = [...rows].reverse().find((r) => r.kind === 'model');
  if (
    lastModel &&
    lastModel.end !== null &&
    lastModel.label === 'Thinking' &&
    events.some((e) => e.type === 'run_finished' && e.status === 'completed')
  )
    lastModel.label = 'Writing the answer';
  return rows;
}

/** Timeline rows from a run's stored steps. */
export function rowsFromSteps(steps: Step[], dev: boolean, detail: (s: Step) => ReactNode): TimelineRow[] {
  let thought = 0;
  const rows = steps.map((s): TimelineRow => {
    const input = (s.input ?? {}) as { step?: number; replayed_from?: string; model?: string; input?: unknown };
    let label = s.name ?? s.kind;
    let note: string | undefined;
    if (s.kind === 'model') {
      label = input.replayed_from ? 'Thinking (reused)' : 'Thinking';
      thought += 1;
      note = dev ? `step ${input.step ?? thought}${s.name ? ` · ${s.name}` : ''}` : s.name ? modelLabel(s.name) : undefined;
    } else if (s.kind === 'tool' && s.name) {
      label = dev ? s.name : `Used ${toolLabel(s.name)}`;
      note = toolSentence(s.name, (s.input as { input?: unknown } | null)?.input ?? s.input);
    } else if (s.kind === 'approval') {
      const approved = (s.output as { approved?: boolean } | null)?.approved;
      label = s.status === 'started' ? 'Waiting for your OK' : approved === false ? 'You said no' : 'You allowed it';
      note = s.name ? toolLabel(s.name) : undefined;
    } else if (s.kind === 'compaction') {
      label = 'Summarized earlier messages';
    }
    return {
      key: s.seq,
      kind: s.kind,
      label,
      note,
      start: at(s.started_at),
      end: s.finished_at ? at(s.finished_at) : null,
      status: s.status === 'started' ? (s.kind === 'approval' ? 'waiting' : 'running') : s.status === 'failed' ? 'error' : 'done',
      cost: s.cost,
      detail: detail(s),
    };
  });
  const lastModel = [...rows].reverse().find((r) => r.kind === 'model');
  if (lastModel && lastModel.end !== null && lastModel.label === 'Thinking' && rows[rows.length - 1] === lastModel)
    lastModel.label = 'Writing the answer';
  return rows;
}
