import { useCallback, useEffect, useMemo, useState } from 'react';
import { CircleCheckIcon } from 'lucide-react';
import { toast } from 'sonner';
import { EmptyState, ErrorNote, Markdown } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Checkbox } from '@/components/ui/checkbox';
import { Input } from '@/components/ui/input';
import { Kbd } from '@/components/ui/kbd';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import { api, type Feedback, type PendingApproval, type Run, type Suggestion } from '../api';
import { IconCheck, IconHand, IconSpark, IconThumbDown, IconX } from '../icons';
import { toolLabel, toolSentence } from '../labels';
import { useDevMode } from '../prefs';
import { navigate } from '../router';
import { ago, blocksText, useLoad } from '../util';

/** How many things wait on you: approvals plus open suggestions. */
export function useInboxCount(enabled: boolean): number {
  const [n, setN] = useState(0);
  useEffect(() => {
    if (!enabled) return;
    const poll = () =>
      Promise.all([api.approvals().catch(() => []), api.suggestions().catch(() => [])]).then(([a, s]) =>
        setN(a.length + s.filter((x) => x.status === 'open').length),
      );
    void poll();
    const t = setInterval(poll, 4000);
    return () => clearInterval(t);
  }, [enabled]);
  return n;
}

type Item =
  | { kind: 'approval'; id: string; p: PendingApproval }
  | { kind: 'suggestion'; id: string; s: Suggestion }
  | { kind: 'failed'; id: string; run: Run }
  | { kind: 'disliked'; id: string; f: Feedback };

const SEEN_KEY = 'oruai.inboxSeen';

/** Updates you marked as seen in this browser (a convenience, not shared). */
function useSeen(): [Set<string>, (id: string) => void] {
  const [seen, setSeen] = useState<Set<string>>(() => {
    try {
      return new Set(JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as string[]);
    } catch {
      return new Set();
    }
  });
  const mark = useCallback((id: string) => {
    setSeen((old) => {
      const next = new Set(old).add(id);
      try {
        localStorage.setItem(SEEN_KEY, JSON.stringify([...next].slice(-500)));
      } catch {
        /* fine: it shows again next time */
      }
      return next;
    });
  }, []);
  return [seen, mark];
}

/** Text of a run's input or output, whatever shape it was stored in. */
export function plainText(v: unknown): string {
  if (typeof v === 'string') return v;
  if (Array.isArray(v)) return blocksText(v as never);
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    if (typeof o.text === 'string') return o.text;
    if (Array.isArray(o.content)) return blocksText(o.content as never);
  }
  return v == null ? '' : JSON.stringify(v);
}

/** Inbox → Needs you: approvals, suggestions, failures and disliked replies. */
export function Inbox() {
  const [seen, markSeen] = useSeen();
  const data = useLoad(async () => {
    const day = Date.now() - 24 * 3600_000;
    const [approvals, suggestions, failed, disliked] = await Promise.all([
      api.approvals(),
      api.suggestions().catch(() => [] as Suggestion[]),
      api.runs({ status: 'failed', limit: 20 }).catch(() => [] as Run[]),
      api.feedback({ rating: -1, limit: 20 }).catch(() => [] as Feedback[]),
    ]);
    return {
      approvals,
      suggestions: suggestions.filter((s) => s.status === 'open'),
      failed: failed.filter((r) => {
        const m = r.metadata as Record<string, unknown>;
        return Date.parse(r.created_at) > day && !m.eval_run && m.source !== 'test';
      }),
      disliked,
    };
  }, []);
  const { reload } = data;
  useEffect(() => {
    const t = setInterval(reload, 4000);
    return () => clearInterval(t);
  }, [reload]);

  const groups = useMemo(() => {
    const d = data.data;
    if (!d) return [];
    const g: { title: string; items: Item[] }[] = [
      { title: 'Needs your OK', items: d.approvals.map((p) => ({ kind: 'approval', id: `a:${p.run_id}/${p.call_id}`, p }) as Item) },
      { title: 'Suggestions', items: d.suggestions.map((s) => ({ kind: 'suggestion', id: `s:${s.id}`, s }) as Item) },
      {
        title: 'Replies people disliked',
        items: d.disliked.filter((f) => !seen.has(`d:${f.id}`)).map((f) => ({ kind: 'disliked', id: `d:${f.id}`, f }) as Item),
      },
      {
        title: 'Failed today',
        items: d.failed.filter((r) => !seen.has(`f:${r.id}`)).map((run) => ({ kind: 'failed', id: `f:${run.id}`, run }) as Item),
      },
    ];
    return g.filter((x) => x.items.length);
  }, [data.data, seen]);

  const flat = groups.flatMap((g) => g.items);
  const [selectedId, setSelectedId] = useState<string>();
  const selected = flat.find((i) => i.id === selectedId) ?? flat[0];
  const next = useCallback(() => {
    const i = flat.findIndex((x) => x.id === selected?.id);
    const n = flat[i + 1] ?? flat[0];
    if (n) setSelectedId(n.id);
  }, [flat, selected?.id]);

  // J moves to the next item (A and D act inside an approval).
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e)) return;
      if (e.key === 'j') next();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [next]);

  const waiting = (data.data?.approvals.length ?? 0) + (data.data?.suggestions.length ?? 0);

  return (
    <div className="flex min-h-0 flex-1 flex-wrap">
      <section aria-label="Inbox items" className="flex w-full flex-col border-b bg-card md:w-96 md:border-r md:border-b-0">
        <div className="flex items-baseline gap-2.5 px-5 pt-5 pb-2">
          <h1 className="text-2xl font-semibold tracking-tight">Inbox</h1>
          <span className="text-sm text-muted-foreground">{waiting ? `${waiting} need you` : 'nothing waiting'}</span>
        </div>
        <ErrorNote error={data.error} />
        {!data.data && !data.error && (
          <div className="flex justify-center p-8">
            <Spinner />
          </div>
        )}
        {groups.map((g) => (
          <div key={g.title} className="flex flex-col">
            <div className="px-5 pt-4 pb-1.5 text-xs font-semibold tracking-wider text-muted-foreground uppercase">{g.title}</div>
            {g.items.map((it) => (
              <ItemRow key={it.id} it={it} on={it.id === selected?.id} onClick={() => setSelectedId(it.id)} />
            ))}
          </div>
        ))}
      </section>
      <main className="min-w-0 flex-[999_1_480px] p-6 md:p-8">
        {data.data && !selected && (
          <EmptyState title="All clear" icon={<CircleCheckIcon />}>
            When an assistant asks before acting, a reply gets a thumbs-down, or something fails, it shows up here.
          </EmptyState>
        )}
        {selected?.kind === 'approval' && <ApprovalDetail key={selected.id} p={selected.p} onDone={() => (reload(), next())} />}
        {selected?.kind === 'suggestion' && <SuggestionDetail key={selected.id} s={selected.s} onDone={reload} />}
        {selected?.kind === 'disliked' && <DislikedDetail key={selected.id} f={selected.f} onSeen={() => markSeen(selected.id)} />}
        {selected?.kind === 'failed' && <FailedDetail key={selected.id} run={selected.run} onSeen={() => markSeen(selected.id)} />}
      </main>
    </div>
  );
}

const typing = (e: KeyboardEvent) => {
  const t = e.target as HTMLElement | null;
  return e.metaKey || e.ctrlKey || e.altKey || !!t?.closest('input, textarea, select, [contenteditable="true"]');
};

function ItemRow({ it, on, onClick }: { it: Item; on: boolean; onClick: () => void }) {
  const [title, sub, when, tone] =
    it.kind === 'approval'
      ? [toolSentence(it.p.tool, it.p.input), toolLabel(it.p.tool), '', 'ember']
      : it.kind === 'suggestion'
        ? [it.s.title, it.s.source, ago(it.s.created_at), 'info']
        : it.kind === 'disliked'
          ? [`${it.f.agent}: reply disliked`, it.f.comment || 'No comment', ago(it.f.created_at), 'warn']
          : [`${it.run.agent} failed`, it.run.error ?? '', ago(it.run.created_at), 'bad'];
  const Icon = it.kind === 'approval' ? IconHand : it.kind === 'suggestion' ? IconSpark : it.kind === 'disliked' ? IconThumbDown : IconX;
  return (
    <button
      type="button"
      onClick={onClick}
      aria-current={on || undefined}
      className={cn(
        'flex items-start gap-3 border-l-[3px] border-transparent px-5 py-2.5 text-left transition-colors hover:bg-accent/60',
        on && 'border-l-ember bg-ember-tint hover:bg-ember-tint',
      )}
    >
      <span
        className={cn(
          'flex size-7 shrink-0 items-center justify-center rounded-lg',
          tone === 'ember' && 'bg-ember-tint text-primary',
          tone === 'info' && 'bg-blue-50 text-blue-700 dark:bg-blue-950 dark:text-blue-300',
          tone === 'warn' && 'bg-amber-50 text-warning-foreground dark:bg-amber-950',
          tone === 'bad' && 'bg-red-50 text-destructive dark:bg-red-950',
        )}
      >
        <Icon />
      </span>
      <span className="flex min-w-0 flex-1 flex-col gap-0.5">
        <span className="flex items-baseline gap-2">
          <span className="flex-1 text-sm font-medium">{title}</span>
          {when && <span className="shrink-0 text-xs text-muted-foreground">{when}</span>}
        </span>
        <span className="truncate text-xs text-muted-foreground">{sub}</span>
      </span>
    </button>
  );
}

function ApprovalDetail({ p, onDone }: { p: PendingApproval; onDone: () => void }) {
  const [dev] = useDevMode();
  const ctx = useLoad(async () => {
    const [run, steps] = await Promise.all([api.run(p.run_id), api.steps(p.run_id)]);
    return { run, steps };
  }, [p.run_id]);
  const original = JSON.stringify(p.input, null, 2);
  const [text, setText] = useState(original);
  const [note, setNote] = useState('');
  const [always, setAlways] = useState(false);
  const [busy, setBusy] = useState<'approve' | 'deny' | null>(null);
  const edited = text !== original;
  const agent = ctx.data?.run.agent;

  const approve = useCallback(async () => {
    let input: unknown;
    try {
      input = JSON.parse(text);
    } catch {
      toast.error('The details are not valid JSON.');
      return;
    }
    setBusy('approve');
    try {
      if (edited) await api.decideWith(p.run_id, p.call_id, input);
      else await api.decide(p.run_id, p.call_id, true);
      if (always && agent) {
        const spec = (await api.agents()).find((a) => a.summary.name === agent)?.spec;
        if (spec)
          await api.saveAgent({ ...spec, tool_policy: { ...spec.tool_policy, [p.tool]: 'auto' } }, `Allow ${p.tool} without asking`);
      }
      toast.success('Allowed');
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }, [text, edited, always, agent, p, onDone]);

  const deny = useCallback(async () => {
    setBusy('deny');
    try {
      await api.decide(p.run_id, p.call_id, false, note.trim() || 'declined in the dashboard');
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(null);
    }
  }, [note, p, onDone]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typing(e) || busy) return;
      if (e.key === 'a') void approve();
      if (e.key === 'd') void deny();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [approve, deny, busy]);

  const before = (ctx.data?.steps ?? []).filter(
    (s) => s.status === 'completed' && (s.kind === 'tool' || s.kind === 'model' || s.kind === 'node'),
  );

  return (
    <div className="flex max-w-3xl flex-col gap-5">
      <div className="flex flex-wrap items-center gap-2.5 text-sm text-muted-foreground">
        <Badge variant="outline" className="border-amber-300 bg-amber-50 text-warning-foreground dark:border-amber-800 dark:bg-amber-950">
          Waiting · run paused
        </Badge>
        {agent && <span>{agent}</span>}
        <a href={`#/activity/${p.run_id}`} className="text-primary underline-offset-4 hover:underline">
          {dev ? p.run_id : 'See the run'}
        </a>
      </div>
      <h2 className="text-2xl font-semibold tracking-tight">{toolSentence(p.tool, safeJson(text))}?</h2>
      <p className="text-muted-foreground">
        {agent ?? 'An assistant'} wants to use{' '}
        <span className="rounded bg-secondary px-1.5 py-0.5 font-mono text-sm text-foreground">{p.tool}</span> and its settings ask you
        first.
      </p>
      <div className="grid gap-3.5 md:grid-cols-2">
        <div className="flex flex-col gap-2 rounded-xl border bg-card p-4">
          <Label htmlFor={`in-${p.call_id}`} className="flex items-center gap-2">
            Details (you can change them)
            {edited && <Badge variant="secondary">Changed</Badge>}
          </Label>
          <Textarea
            id={`in-${p.call_id}`}
            className="max-h-72 min-h-32 font-mono text-xs"
            spellCheck={false}
            value={text}
            onChange={(e) => setText(e.target.value)}
          />
        </div>
        <div className="flex flex-col gap-2.5 rounded-xl border bg-card p-4">
          <span className="text-sm font-medium">What happened before this</span>
          {ctx.loading && !ctx.data && <Spinner />}
          {before.length === 0 && ctx.data && <span className="text-sm text-muted-foreground">This is its first step.</span>}
          {before.slice(-6).map((s) => (
            <div key={s.seq} className="flex items-center gap-2.5 text-sm">
              <span className="flex size-4.5 shrink-0 items-center justify-center rounded-full bg-green-100 text-success dark:bg-green-950">
                <IconCheck className="size-3" />
              </span>
              <span className="flex-1 truncate">{s.kind === 'model' ? 'Thought about it' : s.name ? toolLabel(s.name) : s.kind}</span>
              {s.finished_at && (
                <span className="font-mono text-xs text-muted-foreground">
                  {((Date.parse(s.finished_at) - Date.parse(s.started_at)) / 1000).toFixed(1)}s
                </span>
              )}
            </div>
          ))}
          <div className="flex items-center gap-2.5 text-sm font-medium text-primary">
            <span className="size-4.5 shrink-0 rounded-full border-2 border-ember" />
            {toolLabel(p.tool)} · waiting for you
          </div>
        </div>
      </div>
      <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
        <Label htmlFor={`note-${p.call_id}`}>
          Note for the assistant <span className="font-normal text-muted-foreground">(optional; it reads this if you say no)</span>
        </Label>
        <Input
          id={`note-${p.call_id}`}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          placeholder="e.g. Wait until the fix ships on Thursday"
        />
        {agent && (
          <Label className="font-normal text-muted-foreground">
            <Checkbox checked={always} onCheckedChange={(v) => setAlways(v === true)} />
            Next time, let {agent} use {toolLabel(p.tool)} without asking
          </Label>
        )}
        <div className="flex flex-wrap items-center gap-2.5 pt-1">
          <Button onClick={approve} disabled={!!busy}>
            {busy === 'approve' ? <Spinner data-icon="inline-start" /> : <IconCheck data-icon="inline-start" />}
            {edited ? 'Allow with my changes' : 'Allow'}
          </Button>
          <Button variant="outline" onClick={deny} disabled={!!busy}>
            {busy === 'deny' ? <Spinner data-icon="inline-start" /> : <IconX data-icon="inline-start" />}
            Don't allow
          </Button>
          <span className="ml-auto hidden text-xs text-muted-foreground md:inline">
            <Kbd>A</Kbd> allow · <Kbd>D</Kbd> don't · <Kbd>J</Kbd> next
          </span>
        </div>
      </div>
    </div>
  );
}

function safeJson(t: string): unknown {
  try {
    return JSON.parse(t);
  } catch {
    return {};
  }
}

function SuggestionDetail({ s, onDone }: { s: Suggestion; onDone: () => void }) {
  const [busy, setBusy] = useState(false);
  async function act(accept: boolean) {
    setBusy(true);
    try {
      if (accept) {
        const a = await api.acceptSuggestion(s.id);
        if (a.installed) toast.success(`Added ${a.installed}`);
        else if (a.run_id) toast.success('Started');
        if (a.link) navigate(a.link);
      } else await api.dismissSuggestion(s.id);
      onDone();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  const label =
    s.action?.kind === 'run_agent'
      ? `Ask ${s.action.agent}`
      : s.action?.kind === 'install_template'
        ? 'Add it'
        : s.action
          ? 'Open'
          : 'Done';
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <span className="text-sm text-muted-foreground">
        Suggested by {s.source} · {ago(s.created_at)}
      </span>
      <h2 className="text-2xl font-semibold tracking-tight">{s.title}</h2>
      {s.details && (
        <div className="rounded-xl border bg-card p-4">
          <Markdown text={s.details} />
        </div>
      )}
      <div className="flex gap-2.5">
        <Button onClick={() => act(true)} disabled={busy}>
          {label}
        </Button>
        <Button variant="outline" onClick={() => act(false)} disabled={busy}>
          Dismiss
        </Button>
      </div>
    </div>
  );
}

function DislikedDetail({ f, onSeen }: { f: Feedback; onSeen: () => void }) {
  const run = useLoad(() => api.run(f.run_id), [f.run_id]);
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <span className="text-sm text-muted-foreground">
        {f.agent} · {ago(f.created_at)}
      </span>
      <h2 className="text-2xl font-semibold tracking-tight">Someone disliked this reply</h2>
      {f.comment && <p className="text-muted-foreground">“{f.comment}”</p>}
      {run.data && (
        <div className="flex flex-col gap-3 rounded-xl border bg-card p-4">
          <div className="max-w-[90%] rounded-xl bg-secondary px-3.5 py-2.5">{plainText(run.data.input)}</div>
          <div className="rounded-xl border border-red-200 bg-red-50/50 px-3.5 py-2.5 whitespace-pre-wrap dark:border-red-900 dark:bg-red-950/30">
            {plainText(run.data.output) || '(no reply)'}
          </div>
        </div>
      )}
      <div className="flex gap-2.5">
        <Button onClick={() => navigate(`/assistants/${encodeURIComponent(f.agent)}/fix/${f.run_id}`)}>Fix this reply</Button>
        <Button variant="outline" onClick={onSeen}>
          Mark as seen
        </Button>
      </div>
    </div>
  );
}

function FailedDetail({ run, onSeen }: { run: Run; onSeen: () => void }) {
  return (
    <div className="flex max-w-3xl flex-col gap-4">
      <span className="text-sm text-muted-foreground">{ago(run.created_at)}</span>
      <h2 className="text-2xl font-semibold tracking-tight">{run.agent.replace(/^workflow:/, '')} failed</h2>
      {run.error && <pre className="rounded-xl border bg-card p-4 font-mono text-xs whitespace-pre-wrap">{run.error}</pre>}
      <div className="flex gap-2.5">
        <Button onClick={() => navigate(`/activity/${run.id}`)}>Open the run</Button>
        <Button variant="outline" onClick={onSeen}>
          Mark as seen
        </Button>
      </div>
    </div>
  );
}
