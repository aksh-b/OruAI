// The assistant page, shaped by example: a test chat beside what each reply
// used (Workbench), fixing a reply by saying what it should have done
// (FixReply), and publishing a draft after seeing what it fixes, breaks and
// costs (Review). A draft is a saved version newer than the one labelled
// `live`, which is the one customers get.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { PinIcon, PinOffIcon } from 'lucide-react';
import { toast } from 'sonner';
import YAML from 'yaml';
import { ErrorNote, Markdown } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Spinner } from '@/components/ui/spinner';
import { Switch } from '@/components/ui/switch';
import { Textarea } from '@/components/ui/textarea';
import { cn } from '@/lib/utils';
import {
  api,
  streamRun,
  type AgentSpec,
  type AgentVersion,
  type EvalCompare,
  type EventEnvelope,
  type Run,
  rolloutOf,
  type StartRun,
  type ToolOutput,
} from '../api';
import { IconCheck, IconSend, IconSpark, IconThumbDown, IconThumbUp, IconX } from '../icons';
import { modelLabel, toolLabel, toolSentence } from '../labels';
import { setDevMode, useDevMode } from '../prefs';
import { navigate } from '../router';
import { togglePin, usePinned } from '../shortcuts';
import { blocksText, compactJson, money, tokens, useLoad } from '../util';
import { plainText } from './Inbox';

const enc = encodeURIComponent;

// ---------------------------------------------------------------------------
// The assistant, its live version and its draft

interface AgentInfo {
  name: string;
  description?: string;
  latest: number;
  live: number;
  /** The draft's version: newer than live, not published yet. */
  draft: number | null;
  liveSpec: AgentSpec;
  /** What edits build on: the draft when there is one, else live. */
  workingSpec: AgentSpec;
  versions: AgentVersion[];
  /** A version given to a share of new conversations before everyone. */
  rollout: { share: number; version: number } | null;
}

function useAgentInfo(name: string) {
  return useLoad(async (): Promise<AgentInfo> => {
    const [list, versions] = await Promise.all([api.agents(), api.agentVersions(name)]);
    const entry = list.find((a) => a.summary.name === name);
    if (!entry) throw new Error(`There is no assistant called ${name}.`);
    const latest = entry.summary.latest_version;
    const live = entry.summary.labels.live ?? latest;
    const byVersion = new Map(versions.map((v) => [v.version, v.spec]));
    const liveSpec = byVersion.get(live) ?? entry.spec ?? { name };
    const draft = latest > live ? latest : null;
    return {
      name,
      description: (entry.spec?.description as string | undefined) ?? undefined,
      latest,
      live,
      draft,
      liveSpec,
      workingSpec: (draft !== null && byVersion.get(draft)) || liveSpec,
      versions,
      rollout: rolloutOf(entry.summary.labels),
    };
  }, [name]);
}

function AssistantHeader({ info, here, actions, reload }: { info: AgentInfo; here: string; actions?: ReactNode; reload?: () => void }) {
  const [dev] = useDevMode();
  const links: [string, string][] = [
    ['Workbench', `/assistants/${enc(info.name)}`],
    ['Settings and versions', `/assistants/${enc(info.name)}/edit`],
    ['Tests', '/evals'],
    ['Conversations', `/search?agent=${enc(info.name)}`],
  ];
  return (
    <header className="flex flex-col gap-2.5 border-b bg-card px-6 pt-4 md:px-7">
      <div className="flex flex-wrap items-center gap-3">
        <span className="flex size-9 items-center justify-center rounded-lg bg-ember-tint font-semibold text-primary">
          {info.name.charAt(0).toUpperCase()}
        </span>
        <div className="flex min-w-0 flex-col leading-tight">
          <div className="flex flex-wrap items-center gap-2">
            <h1 className="text-lg font-semibold">{info.name}</h1>
            <span className="text-xs text-muted-foreground">live v{info.live}</span>
            {info.draft !== null && (
              <Badge variant="outline" className="border-amber-300 text-warning-foreground dark:border-amber-800">
                draft v{info.draft}
              </Badge>
            )}
          </div>
          {info.description && <span className="truncate text-xs text-muted-foreground">{info.description}</span>}
        </div>
        <div className="flex-1" />
        <Label className="font-normal text-muted-foreground">
          <Switch checked={dev} onCheckedChange={setDevMode} />
          Developer details
        </Label>
        <PinButton href={`/assistants/${enc(info.name)}`} name={info.name} kind="Assistant" />
        {actions}
      </div>
      <nav aria-label={info.name} className="-mb-px flex gap-1 overflow-x-auto">
        {links.map(([label, to]) => (
          <a
            key={label}
            href={`#${to}`}
            aria-current={label === here ? 'page' : undefined}
            className={cn(
              'border-b-2 border-transparent px-3 py-2 text-sm whitespace-nowrap text-muted-foreground hover:text-foreground',
              label === here && 'border-primary font-medium text-foreground',
            )}
          >
            {label}
          </a>
        ))}
      </nav>
      {info.rollout && <RolloutBar info={info} rollout={info.rollout} reload={reload} />}
    </header>
  );
}

/** While a draft is on a share of conversations: how each side is doing, and what next. */
function RolloutBar({ info, rollout, reload }: { info: AgentInfo; rollout: { share: number; version: number }; reload?: () => void }) {
  const { share, version } = rollout;
  const runs = useLoad(() => api.runs({ agent: info.name, limit: 200 }), [info.name, version, share]);
  const [busy, setBusy] = useState(false);
  const side = (v: number) => {
    const rs = (runs.data ?? []).filter((r) => r.agent_version === v && isRealRun(r));
    return {
      n: new Set(rs.map((r) => r.session_id)).size,
      failed: new Set(rs.filter((r) => r.status === 'failed').map((r) => r.session_id)).size,
    };
  };
  const next = side(version);
  const now = side(info.live);
  const act = async (what: () => Promise<unknown>, done: string) => {
    setBusy(true);
    try {
      await what();
      toast.success(done);
      reload?.();
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setBusy(false);
    }
  };
  const tally = (s: { n: number; failed: number }) =>
    s.n === 0 ? 'no conversations yet' : `${s.n} conversation${s.n === 1 ? '' : 's'}, ${s.failed ? `${s.failed} failed` : 'none failed'}`;
  return (
    <div className="-mx-6 flex flex-wrap items-center gap-x-4 gap-y-2 border-t bg-ember-tint/60 px-6 py-2.5 text-sm md:-mx-7 md:px-7">
      <span className="font-medium">
        v{version} is on {share}% of new conversations
      </span>
      <span className="text-xs text-muted-foreground">
        v{version}: {tally(next)} · v{info.live}: {tally(now)}
      </span>
      <div className="flex-1" />
      {share < 50 && (
        <Button
          size="sm"
          variant="outline"
          disabled={busy}
          onClick={() => act(() => api.startRollout(info.name, version, 50), `v${version} is on 50%`)}
        >
          Raise to 50%
        </Button>
      )}
      <Button
        size="sm"
        disabled={busy}
        onClick={() => act(() => api.publishAgent(info.name, version), `Published v${version} to everyone`)}
      >
        Publish to everyone
      </Button>
      <Button
        size="sm"
        variant="ghost"
        disabled={busy}
        onClick={() => act(() => api.stopRollout(info.name), `Stopped: everyone is on v${info.live}`)}
      >
        Stop
      </Button>
    </div>
  );
}

/** Pin or unpin this page in the sidebar. */
export function PinButton({ href, name, kind }: { href: string; name: string; kind: string }) {
  const pinned = usePinned(href);
  return (
    <Button variant="ghost" size="sm" aria-pressed={pinned} onClick={() => togglePin({ href, name, kind })}>
      {pinned ? <PinOffIcon data-icon="inline-start" /> : <PinIcon data-icon="inline-start" />}
      {pinned ? 'Unpin' : 'Pin'}
    </Button>
  );
}

function ReviewButton({ info }: { info: AgentInfo }) {
  if (info.draft === null) return null;
  return <Button onClick={() => navigate(`/assistants/${enc(info.name)}/review`)}>Review draft v{info.draft}</Button>;
}

// ---------------------------------------------------------------------------
// Running an assistant and collecting what it did

interface ToolUse {
  n: number;
  id: string;
  name: string;
  input: unknown;
  output?: ToolOutput;
  ms?: number;
  waiting?: boolean;
}

interface Turn {
  input: string;
  text: string;
  tools: ToolUse[];
  runId?: string;
  status: 'running' | 'done' | 'failed';
  error?: string;
  cost?: number;
  tokensIn?: number;
  tokensOut?: number;
  ms?: number;
  rated?: 1 | -1;
}

/** Fold one run event into a turn. */
function fold(t: Turn, e: EventEnvelope, started: number): Turn {
  switch (e.type) {
    case 'run_started':
      return { ...t, runId: e.run_id };
    case 'text_delta':
      return { ...t, text: t.text + e.text };
    case 'tool_call':
      return { ...t, tools: [...t.tools, { n: t.tools.length + 1, id: e.id, name: e.name, input: e.input }] };
    case 'approval_required':
      return { ...t, tools: t.tools.map((x) => (x.id === e.id ? { ...x, waiting: true } : x)) };
    case 'approval_resolved':
      return { ...t, tools: t.tools.map((x) => (x.id === e.id ? { ...x, waiting: false } : x)) };
    case 'tool_result':
      return { ...t, tools: t.tools.map((x) => (x.id === e.id ? { ...x, output: e.output, ms: e.duration_ms } : x)) };
    case 'assistant_message':
      // A step that ends in tool calls starts the next reply fresh.
      return t;
    case 'run_finished': {
      const text = t.text || plainText(e.output);
      return {
        ...t,
        text,
        status: e.status === 'completed' ? 'done' : 'failed',
        error: e.error,
        cost: e.cost,
        tokensIn: e.usage.input_tokens + e.usage.cache_read_tokens + e.usage.cache_write_tokens,
        tokensOut: e.usage.output_tokens,
        ms: Date.now() - started,
      };
    }
    default:
      return t;
  }
}

/** Run to the end and return what happened (for a fix's re-run and the helper). */
async function runToEnd(body: StartRun): Promise<Turn> {
  const started = Date.now();
  let turn: Turn = { input: typeof body.input === 'string' ? body.input : '', text: '', tools: [], status: 'running' };
  await streamRun({ ...body, test: true }, (e) => {
    turn = fold(turn, e, started);
  });
  if (turn.status === 'running') turn = { ...turn, status: 'done' };
  return turn;
}

const outputText = (o?: ToolOutput) => (o ? blocksText(o.content) : '');

/**
 * A conversation people had with a stored version: not a test chat (those
 * run an unsaved spec, so no version), a replay or a test run.
 */
export function isRealRun(r: Run): boolean {
  const m = r.metadata as Record<string, unknown>;
  return r.agent_version !== null && !m.fork && !m.eval_run && m.source !== 'test' && !!plainText(r.input).trim();
}

// ---------------------------------------------------------------------------
// Workbench

export function Workbench({ name }: { name: string }) {
  const info = useAgentInfo(name);
  if (info.error) return <ErrorNote error={info.error} />;
  if (!info.data)
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  return <WorkbenchLoaded key={infoKey(info.data)} info={info.data} reload={info.reload} />;
}

/** Remount a page when what it shows changes underneath it. */
const infoKey = (i: AgentInfo) => `${i.latest}/${i.live}/${i.rollout ? `${i.rollout.version}@${i.rollout.share}` : ''}`;

function WorkbenchLoaded({ info, reload }: { info: AgentInfo; reload: () => void }) {
  const [dev] = useDevMode();
  const spec = info.workingSpec;
  const [turns, setTurns] = useState<Turn[]>([]);
  const [selected, setSelected] = useState(-1);
  const [input, setInput] = useState('');
  const [session, setSession] = useState<string>();
  const abort = useRef<AbortController | null>(null);
  const busy = turns.at(-1)?.status === 'running';
  const shown = turns[selected] ?? turns.at(-1);

  async function send(text = input) {
    if (!text.trim() || busy) return;
    setInput('');
    const i = turns.length;
    const started = Date.now();
    setTurns((ts) => [...ts, { input: text, text: '', tools: [], status: 'running' }]);
    setSelected(i);
    abort.current = new AbortController();
    try {
      await streamRun(
        { agent: spec, input: text, session_id: session, test: true },
        (e) => {
          if (e.type === 'run_started') setSession(e.session_id);
          setTurns((ts) => ts.map((t, j) => (j === i ? fold(t, e, started) : t)));
        },
        abort.current.signal,
      );
    } catch (e) {
      if ((e as Error).name !== 'AbortError')
        setTurns((ts) => ts.map((t, j) => (j === i ? { ...t, status: 'failed', error: (e as Error).message } : t)));
    }
    setTurns((ts) => ts.map((t, j) => (j === i && t.status === 'running' ? { ...t, status: 'done' } : t)));
  }

  async function usePast() {
    try {
      const runs = await api.runs({ agent: info.name, status: 'completed', limit: 20 });
      const texts = runs.filter(isRealRun).map((r) => plainText(r.input));
      if (!texts.length) toast.info('No past conversations yet.');
      else setInput(texts[Math.floor(Math.random() * texts.length)]);
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function rate(i: number, r: 1 | -1) {
    const t = turns[i];
    if (!t.runId) return;
    if (r === -1) {
      navigate(`/assistants/${enc(info.name)}/fix/${t.runId}`);
      return;
    }
    try {
      await api.rate(t.runId, 1);
      setTurns((ts) => ts.map((x, j) => (j === i ? { ...x, rated: 1 } : x)));
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  async function decide(runId: string, callId: string, ok: boolean) {
    try {
      await api.decide(runId, callId, ok, ok ? undefined : 'declined in the test chat');
    } catch (e) {
      toast.error((e as Error).message);
    }
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AssistantHeader info={info} here="Workbench" actions={<ReviewButton info={info} />} reload={reload} />
      <div className="flex min-h-0 flex-1 flex-wrap">
        <section aria-label="Test chat" className="flex min-w-0 flex-[1_1_480px] flex-col border-r bg-card">
          <div className="flex items-center gap-2 border-b px-6 py-2.5 text-xs text-muted-foreground">
            <span className="size-1.5 rounded-full bg-muted-foreground/60" />
            Test chat on {info.draft !== null ? `draft v${info.draft}` : `v${info.live}`}. Its tools run for real; ones set to ask first
            still ask.
          </div>
          <div className="flex flex-1 flex-col gap-6 overflow-y-auto p-6">
            {turns.length === 0 && (
              <div className="m-auto flex max-w-sm flex-col items-center gap-3 text-center text-sm text-muted-foreground">
                <IconSpark className="size-6 text-primary" />
                Try {info.name} with a message, or replay something it was asked before. Each reply shows what it used, on the right.
              </div>
            )}
            {turns.map((t, i) => (
              <div key={i} className="flex flex-col gap-2.5">
                <div className="max-w-[90%] self-end rounded-2xl rounded-br-sm bg-secondary px-4 py-2.5 whitespace-pre-wrap">{t.input}</div>
                <button
                  type="button"
                  onClick={() => setSelected(i)}
                  aria-pressed={shown === t}
                  className={cn(
                    'flex flex-col gap-2 rounded-xl p-2 text-left transition-colors',
                    shown === t && turns.length > 1 && 'bg-ember-tint/60',
                  )}
                >
                  {t.tools.length > 0 && (
                    <span className="flex flex-wrap gap-1.5">
                      {t.tools.map((u) => (
                        <span
                          key={u.id}
                          className={cn(
                            'inline-flex items-center gap-1.5 rounded-full border bg-card px-2.5 py-0.5 text-xs',
                            !u.output && 'border-ember/40 bg-ember-tint',
                          )}
                        >
                          <Marker n={u.n} />
                          <span className={dev ? 'font-mono' : undefined}>{dev ? u.name : toolLabel(u.name)}</span>
                          {!u.output && <span className="size-1.5 animate-ember rounded-full bg-ember" />}
                          {u.output?.is_error && <span className="text-destructive">failed</span>}
                        </span>
                      ))}
                    </span>
                  )}
                  {t.text ? (
                    <div className="leading-relaxed">
                      <Markdown text={t.text} />
                    </div>
                  ) : (
                    t.status === 'running' && (
                      <span className="flex items-center gap-2 text-sm text-primary">
                        <span className="size-2 animate-ember rounded-full bg-ember" />
                        Working…
                      </span>
                    )
                  )}
                  {t.error && <span className="text-sm text-destructive">{t.error}</span>}
                </button>
                {t.tools
                  .filter((u) => u.waiting && t.runId)
                  .map((u) => (
                    <div
                      key={u.id}
                      className="flex flex-wrap items-center gap-2 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-sm dark:border-amber-800 dark:bg-amber-950"
                    >
                      <span className="flex-1">
                        Wants to use {toolLabel(u.name)}: {toolSentence(u.name, u.input)}. Allow it?
                      </span>
                      <Button size="sm" onClick={() => decide(t.runId!, u.id, true)}>
                        Allow
                      </Button>
                      <Button size="sm" variant="outline" onClick={() => decide(t.runId!, u.id, false)}>
                        Don't
                      </Button>
                    </div>
                  ))}
                {t.status !== 'running' && t.runId && (
                  <div className="flex items-center gap-1">
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label="Good reply"
                      aria-pressed={t.rated === 1}
                      onClick={() => rate(i, 1)}
                      className={t.rated === 1 ? 'border-success text-success' : undefined}
                    >
                      <IconThumbUp />
                    </Button>
                    <Button
                      variant="outline"
                      size="icon-sm"
                      aria-label="Bad reply: say what it should have done"
                      onClick={() => rate(i, -1)}
                    >
                      <IconThumbDown />
                    </Button>
                    <Button variant="ghost" size="sm" onClick={() => send(t.input)} disabled={busy}>
                      Try again
                    </Button>
                    <span className="ml-auto text-xs text-muted-foreground">
                      {dev
                        ? `${t.runId} · ${tokens(t.tokensIn ?? 0)} in · ${tokens(t.tokensOut ?? 0)} out · ${money(t.cost ?? 0)} · ${((t.ms ?? 0) / 1000).toFixed(1)}s`
                        : `${costWords(t.cost ?? 0)} · ${Math.max(1, Math.round((t.ms ?? 0) / 1000))} s`}
                    </span>
                  </div>
                )}
              </div>
            ))}
          </div>
          <form
            className="px-6 pb-5"
            onSubmit={(e) => {
              e.preventDefault();
              void send();
            }}
          >
            <div className="flex items-end gap-2 rounded-xl border border-input bg-card p-2.5 pl-3.5 shadow-xs focus-within:ring-3 focus-within:ring-ring/30">
              <Label htmlFor="wb-msg" className="sr-only">
                Test message
              </Label>
              <Textarea
                id="wb-msg"
                rows={1}
                value={input}
                onChange={(e) => setInput(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    void send();
                  }
                }}
                placeholder="Write a test message, or paste a real one"
                className="max-h-40 min-h-9 flex-1 resize-none border-0 bg-transparent p-1.5 shadow-none focus-visible:ring-0 dark:bg-transparent"
              />
              <Button type="button" variant="outline" size="sm" onClick={usePast}>
                Use a past one
              </Button>
              {busy ? (
                <Button type="button" size="icon-sm" variant="secondary" aria-label="Stop" onClick={() => abort.current?.abort()}>
                  <IconX />
                </Button>
              ) : (
                <Button type="submit" size="icon-sm" aria-label="Send" disabled={!input.trim()}>
                  <IconSend />
                </Button>
              )}
            </div>
          </form>
        </section>
        <UsedPanel spec={spec} turn={shown} />
      </div>
    </div>
  );
}

const costWords = (usd: number) => (usd < 0.005 ? 'under 1¢' : usd < 0.015 ? 'about 1¢' : `about ${Math.round(usd * 100)}¢`);

function Marker({ n }: { n: number }) {
  return (
    <span className="inline-flex size-4 shrink-0 items-center justify-center rounded-full bg-primary text-[10px] font-semibold text-primary-foreground">
      {n}
    </span>
  );
}

/** The assistant's make-up, with what the shown reply used marked. */
function UsedPanel({ spec, turn }: { spec: AgentSpec; turn?: Turn }) {
  const [dev] = useDevMode();
  const rules = (spec.system ?? '')
    .split('\n')
    .map((l) => l.replace(/^\s*(?:[-*•]|\d+[.)])\s*/, '').trim())
    .filter(Boolean);
  const used = turn?.tools ?? [];
  const usedNames = new Set(used.map((u) => u.name));
  const unused = (spec.tools ?? []).filter((t) => !usedNames.has(t));
  const edit = `/assistants/${enc(spec.name)}/edit`;
  const policy = (t: string) => spec.tool_policy?.[t];

  return (
    <section aria-label="What it used" className="flex min-w-0 flex-[1_1_400px] flex-col gap-3 overflow-y-auto p-5">
      <div className="flex items-baseline gap-2">
        <h2 className="flex-1 font-semibold">{turn ? 'What it used for this reply' : 'What it is made of'}</h2>
        <a href={`#${edit}`} className="text-xs text-primary hover:underline">
          Edit
        </a>
      </div>

      <Part title="Tools" note={turn ? (used.length ? `${used.length} used` : 'none used') : `${(spec.tools ?? []).length}`}>
        {used.map((u) => (
          <div key={u.id} className="flex flex-col gap-1">
            <div className="flex items-start gap-2 rounded-md bg-ember-tint px-2 py-1.5 text-sm">
              <Marker n={u.n} />
              <span className={cn('flex-1', dev && 'font-mono')}>{dev ? u.name : toolLabel(u.name)}</span>
              <span className="text-xs whitespace-nowrap text-muted-foreground">
                {u.waiting
                  ? 'waiting for you'
                  : u.output
                    ? u.output.is_error
                      ? 'failed'
                      : u.ms !== undefined
                        ? `${(u.ms / 1000).toFixed(1)}s`
                        : 'done'
                    : 'running'}
              </span>
            </div>
            {dev && (
              <pre className="ml-7 rounded-md bg-foreground px-2.5 py-1.5 font-mono text-[11px] leading-snug break-all whitespace-pre-wrap text-background">
                {compactJson(u.input, 300)}
                {u.output ? `\n→ ${outputText(u.output).slice(0, 300)}` : ''}
              </pre>
            )}
            {!dev && u.output && !u.output.is_error && outputText(u.output) && (
              <p className="ml-7 line-clamp-2 text-xs text-muted-foreground">{outputText(u.output)}</p>
            )}
          </div>
        ))}
        {unused.map((t) => (
          <div key={t} className="flex items-center gap-2 py-1 pl-8 text-sm text-muted-foreground">
            <span className={cn('flex-1', dev && 'font-mono')}>{dev ? t : toolLabel(t)}</span>
            {policy(t) === 'approve' && <span className="text-xs text-warning-foreground">asks first</span>}
            {policy(t) === 'deny' && <span className="text-xs">blocked</span>}
          </div>
        ))}
        {!(spec.tools ?? []).length && !used.length && <span className="text-sm text-muted-foreground">No tools: it can only talk.</span>}
      </Part>

      <Part title="Instructions" note={dev ? `${(spec.system ?? '').length} characters` : `${rules.length} lines`}>
        {rules.length === 0 && <span className="text-sm text-muted-foreground">No instructions yet.</span>}
        {(dev ? rules : rules.slice(0, 12)).map((r, i) => (
          <p key={i} className="py-0.5 text-sm text-muted-foreground">
            {r}
          </p>
        ))}
        {!dev && rules.length > 12 && <span className="text-xs text-muted-foreground">and {rules.length - 12} more</span>}
      </Part>

      <Part title="Voice and model" note="">
        <div className="flex flex-col gap-0.5 text-sm">
          <span>
            Voice: <span className="text-muted-foreground">{spec.persona && spec.persona !== 'none' ? spec.persona : 'its own'}</span>
          </span>
          <span>
            Model:{' '}
            <span className={cn('text-muted-foreground', dev && 'font-mono')}>
              {spec.model ? (dev ? spec.model : modelLabel(spec.model)) : 'the default model'}
            </span>
          </span>
          {dev && spec.limits && <span className="font-mono text-xs text-muted-foreground">limits {compactJson(spec.limits)}</span>}
        </div>
      </Part>
    </section>
  );
}

function Part({ title, note, children }: { title: string; note: string; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-1 rounded-xl border bg-card px-3.5 py-3">
      <div className="mb-1 flex items-center gap-2">
        <span className="flex-1 text-xs font-semibold tracking-wider text-muted-foreground uppercase">{title}</span>
        <span className="text-xs text-muted-foreground">{note}</span>
      </div>
      {children}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Fixing a reply by example

const FIXER = `You improve an AI assistant's instructions from one reply that went wrong.
You get its current instructions, the message it was sent, the reply it gave, and what a person says it should have done.
Change as little as you can: edit one rule or add one, so it does the right thing in cases like this without changing anything else it does. Keep the instructions' language, tone and template variables (like {{ date }}) as they are.
Then write a test that passes only when a reply to this message does the right thing.
Answer with JSON only, no prose and no code fence:
{"summary": "one short sentence saying what changes", "instructions": "the complete new instructions", "test": {"name": "a short name for the test", "passes_if": "what a passing reply does, written as a rubric for a judge"}}`;

interface Proposal {
  summary: string;
  instructions: string;
  test: { name: string; passes_if: string };
}

function parseProposal(text: string): Proposal {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) throw new Error('The suggestion came back without a fix. Try again, or edit the instructions yourself.');
  const p = JSON.parse(text.slice(start, end + 1)) as Partial<Proposal>;
  if (!p.instructions || !p.test?.passes_if) throw new Error('The suggestion was incomplete. Try again.');
  return {
    summary: p.summary ?? 'Changes the instructions',
    instructions: p.instructions,
    test: { name: p.test.name ?? 'Fixed reply', passes_if: p.test.passes_if },
  };
}

const QUICK = ['It got the facts wrong', 'It should have asked first', 'It should have handed this to a person', 'The tone was wrong'];

export function FixReply({ name, runId }: { name: string; runId: string }) {
  const info = useAgentInfo(name);
  const run = useLoad(() => api.run(runId), [runId]);
  if (info.error || run.error) return <ErrorNote error={info.error ?? run.error} />;
  if (!info.data || !run.data)
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  return <FixLoaded key={`${info.data.latest}/${run.data.id}`} info={info.data} run={run.data} />;
}

function FixLoaded({ info, run }: { info: AgentInfo; run: Run }) {
  const [dev] = useDevMode();
  const spec = info.workingSpec;
  const question = plainText(run.input);
  const reply = plainText(run.output);
  const [should, setShould] = useState('');
  const [thinking, setThinking] = useState(false);
  const [proposal, setProposal] = useState<Proposal>();
  const [instructions, setInstructions] = useState('');
  const [editing, setEditing] = useState(false);
  const [retry, setRetry] = useState<Turn | 'running'>();
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string>();

  async function suggest() {
    setThinking(true);
    setError(undefined);
    setRetry(undefined);
    try {
      const input = [
        `CURRENT INSTRUCTIONS:\n${spec.system ?? '(none)'}`,
        `MESSAGE IT WAS SENT:\n${question}`,
        `REPLY IT GAVE:\n${reply || '(no reply)'}`,
        `WHAT IT SHOULD HAVE DONE:\n${should}`,
      ].join('\n\n');
      const t = await runToEnd({ agent: { name: 'oruai-fix-suggester', system: FIXER, tools: [], model: spec.model }, input });
      if (t.status === 'failed') throw new Error(t.error ?? 'The suggestion failed.');
      const p = parseProposal(t.text);
      setProposal(p);
      setInstructions(p.instructions);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setThinking(false);
    }
  }

  async function tryIt() {
    setRetry('running');
    try {
      setRetry(await runToEnd({ agent: { ...spec, system: instructions }, input: question }));
    } catch (e) {
      setRetry(undefined);
      toast.error((e as Error).message);
    }
  }

  async function addToDraft() {
    if (!proposal) return;
    setSaving(true);
    try {
      const saved = await api.saveAgentDraft({ ...spec, system: instructions }, proposal.summary);
      await addTest(info.name, { name: proposal.test.name, input: question, passes_if: proposal.test.passes_if });
      // The reply was disliked; record it if no one had.
      const fb = await api.runFeedback(run.id).catch(() => []);
      if (!fb.length) await api.rate(run.id, -1, should).catch(() => {});
      toast.success(`Added to draft v${saved.version}, with a test`);
      navigate(`/assistants/${enc(info.name)}/review`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setSaving(false);
    }
  }

  const diff = useMemo(() => (proposal ? lineDiff(spec.system ?? '', instructions) : []), [proposal, spec.system, instructions]);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AssistantHeader info={info} here="" />
      <div className="flex flex-wrap items-center gap-3 border-b bg-card px-6 py-2.5 text-sm md:px-7">
        <span className="font-medium">Fixing a reply</span>
        <span className="text-xs text-muted-foreground">Changes go into a draft. People keep getting v{info.live} until you publish.</span>
      </div>
      <div className="flex min-h-0 flex-1 flex-wrap">
        <section aria-label="The reply" className="flex min-w-0 flex-[1_1_440px] flex-col gap-4 border-r bg-card p-6">
          <div className="flex max-w-[92%] flex-col gap-1 rounded-xl border bg-background px-3.5 py-3">
            <span className="text-xs text-muted-foreground">
              {dev ? `${run.id} · ${run.agent} v${run.agent_version ?? '?'}` : 'The message'}
            </span>
            <span className="whitespace-pre-wrap">{question}</span>
          </div>
          <div className="flex flex-col gap-2 rounded-xl border border-red-200 bg-red-50/40 px-3.5 py-3 dark:border-red-900 dark:bg-red-950/20">
            <span className="flex items-center gap-2 text-xs font-medium text-destructive">
              <IconThumbDown className="size-3.5" />
              The reply that was wrong
            </span>
            <div className="leading-relaxed text-muted-foreground">
              <Markdown text={reply || '(no reply)'} />
            </div>
          </div>
          <div className="flex flex-col gap-2">
            <Label htmlFor="should" className="text-base font-semibold">
              What should it have done?
            </Label>
            <Textarea
              id="should"
              rows={4}
              value={should}
              onChange={(e) => setShould(e.target.value)}
              placeholder="Say it the way you would tell a colleague."
            />
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-xs text-muted-foreground">Or start from:</span>
              {QUICK.map((q) => (
                <Button
                  key={q}
                  type="button"
                  variant="outline"
                  size="xs"
                  className="rounded-full"
                  onClick={() => setShould((s) => (s ? `${s} ${q}.` : `${q}.`))}
                >
                  {q}
                </Button>
              ))}
            </div>
            <div>
              <Button onClick={suggest} disabled={!should.trim() || thinking}>
                {thinking ? <Spinner data-icon="inline-start" /> : <IconSpark data-icon="inline-start" />}
                {proposal ? 'Suggest another fix' : 'Suggest a fix'}
              </Button>
            </div>
            <ErrorNote error={error} />
          </div>
        </section>

        <section aria-label="Proposed fix" className="flex min-w-0 flex-[1_1_460px] flex-col gap-3.5 p-6">
          {!proposal && !thinking && (
            <div className="m-auto max-w-sm text-center text-sm text-muted-foreground">
              Say what it should have done. OruAI suggests the smallest change to its instructions, a test to keep it fixed, and runs the
              message again with the change.
            </div>
          )}
          {thinking && (
            <div className="m-auto flex items-center gap-2 text-sm text-primary">
              <span className="size-2 animate-ember rounded-full bg-ember" />
              Working out a fix…
            </div>
          )}
          {proposal && (
            <>
              <div className="flex items-center gap-2.5">
                <span className="flex size-7 items-center justify-center rounded-lg bg-ember-tint text-primary">
                  <IconSpark />
                </span>
                <h2 className="font-semibold">{proposal.summary}</h2>
              </div>
              <Step
                n={1}
                title="Change the instructions"
                right={
                  <Button variant="link" size="xs" onClick={() => setEditing((v) => !v)}>
                    {editing ? 'Show the change' : 'Edit'}
                  </Button>
                }
              >
                {editing ? (
                  <Textarea
                    value={instructions}
                    onChange={(e) => setInstructions(e.target.value)}
                    rows={10}
                    className="font-mono text-xs"
                  />
                ) : (
                  <DiffLines lines={diff} context={dev ? 3 : 1} />
                )}
              </Step>
              <Step n={2} title="Keep it fixed with a test">
                <p className="text-sm text-muted-foreground">
                  “{proposal.test.name}”: this message, passing only if {lowerFirst(proposal.test.passes_if)}
                </p>
              </Step>
              <Step
                n={3}
                title="The same message, with the change"
                right={
                  retry && retry !== 'running' ? <Badge variant="secondary">{retry.status === 'done' ? 'Ran' : 'Failed'}</Badge> : undefined
                }
              >
                {!retry && (
                  <Button variant="outline" size="sm" className="w-fit" onClick={tryIt}>
                    Try it
                  </Button>
                )}
                {retry === 'running' && (
                  <span className="flex items-center gap-2 text-sm text-primary">
                    <span className="size-2 animate-ember rounded-full bg-ember" />
                    Running…
                  </span>
                )}
                {retry && retry !== 'running' && (
                  <div className="flex flex-col gap-2">
                    <div className="rounded-lg bg-background px-3 py-2.5 text-sm leading-relaxed">
                      <Markdown text={retry.text || retry.error || '(no reply)'} />
                    </div>
                    {retry.tools.length > 0 && (
                      <div className="flex flex-wrap gap-1.5">
                        {retry.tools.map((u) => (
                          <Badge key={u.id} variant="secondary">
                            {dev ? u.name : toolLabel(u.name)}
                          </Badge>
                        ))}
                      </div>
                    )}
                    <Button variant="link" size="xs" className="w-fit px-0" onClick={tryIt}>
                      Run it again
                    </Button>
                  </div>
                )}
              </Step>
              <div className="mt-1 flex flex-wrap items-center gap-2.5">
                <Button onClick={addToDraft} disabled={saving}>
                  {saving ? <Spinner data-icon="inline-start" /> : <IconCheck data-icon="inline-start" />}
                  Add to draft
                </Button>
                <span className="text-xs text-muted-foreground">
                  Before publishing, the draft is checked against its tests and recent real conversations.
                </span>
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}

const lowerFirst = (s: string) => s.charAt(0).toLowerCase() + s.slice(1);

function Step({ n, title, right, children }: { n: number; title: string; right?: ReactNode; children: ReactNode }) {
  return (
    <div className="flex flex-col gap-2.5 rounded-xl border bg-card p-3.5">
      <div className="flex items-center gap-2">
        <span className="flex size-5 items-center justify-center rounded-full bg-foreground text-[11px] font-semibold text-background">
          {n}
        </span>
        <span className="flex-1 text-sm font-semibold">{title}</span>
        {right}
      </div>
      {children}
    </div>
  );
}

/** Add a case to the assistant's own test set (`<name>-tests`), creating it. */
async function addTest(agent: string, c: { name: string; input: string; passes_if: string }) {
  const setName = `${agent}-tests`;
  let set: Record<string, unknown> = { name: setName, agent, description: `Tests for ${agent}, from replies that were fixed.`, cases: [] };
  try {
    set = (await api.evalSet(setName)).set as unknown as Record<string, unknown>;
  } catch {
    /* a new set */
  }
  const cases = (set.cases as { id: string }[]) ?? [];
  const base =
    c.name
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '') || 'case';
  let id = base;
  for (let i = 2; cases.some((x) => x.id === id); i++) id = `${base}-${i}`;
  cases.push({ id, input: c.input, scorers: [{ judge: `Pass only if the reply does this: ${c.passes_if}` }] } as never);
  await api.saveEvalSet(YAML.stringify({ ...set, cases }), `Added ${id}`);
}

// ---------------------------------------------------------------------------
// A small line diff (instructions are short)

type DiffLine = { op: ' ' | '-' | '+'; text: string };

function lineDiff(a: string, b: string): DiffLine[] {
  const x = a.split('\n');
  const y = b.split('\n');
  const n = x.length;
  const m = y.length;
  const lcs: number[][] = Array.from({ length: n + 1 }, () => new Array<number>(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--)
    for (let j = m - 1; j >= 0; j--) lcs[i][j] = x[i] === y[j] ? lcs[i + 1][j + 1] + 1 : Math.max(lcs[i + 1][j], lcs[i][j + 1]);
  const out: DiffLine[] = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (x[i] === y[j]) (out.push({ op: ' ', text: x[i++] }), j++);
    else if (lcs[i + 1][j] >= lcs[i][j + 1]) out.push({ op: '-', text: x[i++] });
    else out.push({ op: '+', text: y[j++] });
  }
  while (i < n) out.push({ op: '-', text: x[i++] });
  while (j < m) out.push({ op: '+', text: y[j++] });
  return out;
}

/** Changed lines with `context` unchanged lines around them. */
function DiffLines({ lines, context }: { lines: DiffLine[]; context: number }) {
  const keep = lines.map((l, i) => l.op !== ' ' || lines.slice(Math.max(0, i - context), i + context + 1).some((x) => x.op !== ' '));
  if (!lines.some((l) => l.op !== ' ')) return <span className="text-sm text-muted-foreground">No change to the instructions.</span>;
  return (
    <div className="overflow-hidden rounded-lg border text-sm">
      {lines.map((l, i) =>
        keep[i] ? (
          <div
            key={i}
            className={cn(
              'flex gap-2 px-2.5 py-1',
              l.op === '-' && 'bg-red-50 text-red-900 dark:bg-red-950/40 dark:text-red-200',
              l.op === '+' && 'bg-green-50 text-green-900 dark:bg-green-950/40 dark:text-green-200',
              l.op === ' ' && 'text-muted-foreground',
            )}
          >
            <span aria-hidden="true" className="w-3 shrink-0 font-mono">
              {l.op === ' ' ? '' : l.op === '-' ? '−' : '+'}
            </span>
            <span className="sr-only">{l.op === '-' ? 'removed: ' : l.op === '+' ? 'added: ' : ''}</span>
            <span className="min-w-0 break-words whitespace-pre-wrap">{l.text || ' '}</span>
          </div>
        ) : keep[i - 1] ? (
          <div key={i} className="px-2.5 text-xs text-muted-foreground">
            …
          </div>
        ) : null,
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Review and publish

export function Review({ name }: { name: string }) {
  const info = useAgentInfo(name);
  if (info.error) return <ErrorNote error={info.error} />;
  if (!info.data)
    return (
      <div className="flex flex-1 items-center justify-center">
        <Spinner />
      </div>
    );
  return <ReviewLoaded key={infoKey(info.data)} info={info.data} reload={info.reload} />;
}

interface Replayed {
  original: Run;
  forkId?: string;
  fork?: Run;
  error?: string;
  vote?: 'better' | 'same' | 'worse';
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Wait for a run started in the background to finish. */
async function finished(id: string): Promise<Run> {
  for (let i = 0; i < 120; i++) {
    const r = await api.run(id);
    if (!['queued', 'running', 'awaiting_approval'].includes(r.status)) return r;
    await sleep(1500);
  }
  throw new Error('still running after 3 minutes');
}

function ReviewLoaded({ info, reload }: { info: AgentInfo; reload: () => void }) {
  const [dev] = useDevMode();
  const draft = info.draft;
  const draftSpec = info.workingSpec;
  const diff = useMemo(() => lineDiff(info.liveSpec.system ?? '', draftSpec.system ?? ''), [info.liveSpec.system, draftSpec.system]);
  const otherChanges = useMemo(() => {
    const keys = new Set([...Object.keys(info.liveSpec), ...Object.keys(draftSpec)]);
    keys.delete('system');
    return [...keys].filter((k) => JSON.stringify(info.liveSpec[k]) !== JSON.stringify(draftSpec[k]));
  }, [info.liveSpec, draftSpec]);
  const notes = info.versions.filter((v) => v.version > info.live && v.note).map((v) => v.note as string);

  // Tests: the assistant's own set, run on live and on the draft.
  const setName = `${info.name}-tests`;
  const testSet = useLoad(() => api.evalSet(setName).catch(() => null), [setName]);
  const [tests, setTests] = useState<{ state: 'running' } | { state: 'done'; cmp: EvalCompare } | { state: 'error'; error: string }>();

  const runTests = useCallback(async () => {
    if (draft === null) return;
    setTests({ state: 'running' });
    try {
      const [a, b] = await Promise.all([
        api.startEval(setName, { agent: `${info.name}@v${info.live}` }),
        api.startEval(setName, { agent: `${info.name}@v${draft}` }),
      ]);
      const ids = [a.eval_run_ids[0], b.eval_run_ids[0]];
      for (let i = 0; i < 200; i++) {
        const runs = await api.evalRuns(setName);
        const states = ids.map((id) => runs.find((r) => r.id === id)?.status);
        if (states.some((s) => s === 'failed')) throw new Error('A test run failed to finish.');
        if (states.every((s) => s && !['queued', 'running'].includes(s))) break;
        await sleep(2000);
      }
      setTests({ state: 'done', cmp: await api.compareEvals(ids[0], ids[1]) });
    } catch (e) {
      setTests({ state: 'error', error: (e as Error).message });
    }
  }, [draft, info.live, info.name, setName]);

  // Real conversations: replay the final reply of recent ones on the draft,
  // with tools off, so nothing is sent or changed while checking.
  const [replays, setReplays] = useState<Replayed[]>();
  const runReplays = useCallback(async () => {
    if (draft === null) return;
    try {
      const recent = (await api.runs({ agent: info.name, status: 'completed', limit: 30 })).filter(isRealRun).slice(0, 5);
      setReplays(recent.map((original) => ({ original })));
      await Promise.all(
        recent.map(async (original, i) => {
          const set = (patch: Partial<Replayed>) => setReplays((rs) => rs?.map((r, j) => (j === i ? { ...r, ...patch } : r)));
          try {
            const steps = await api.steps(original.id);
            const last = steps.filter((s) => s.kind === 'model').length || 1;
            const { run_id } = await api.replay(original.id, last, { agent_version: draft, tools: [] });
            set({ forkId: run_id });
            set({ fork: await finished(run_id) });
          } catch (e) {
            set({ error: (e as Error).message });
          }
        }),
      );
    } catch (e) {
      toast.error((e as Error).message);
    }
  }, [draft, info.name]);

  // Start both checks when the page opens.
  const started = useRef(false);
  useEffect(() => {
    if (started.current || draft === null || testSet.data === undefined) return;
    started.current = true;
    if (testSet.data) void runTests();
    void runReplays();
  }, [draft, testSet.data, runTests, runReplays]);

  const [note, setNote] = useState(() => notes.join('; '));
  const [publishing, setPublishing] = useState(false);
  async function publish() {
    if (draft === null) return;
    setPublishing(true);
    try {
      await api.publishAgent(info.name, draft);
      toast.success(`Published v${draft}${note ? `: ${note}` : ''}`);
      reload();
      navigate(`/assistants/${enc(info.name)}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPublishing(false);
    }
  }

  async function tryOnFew() {
    if (draft === null) return;
    setPublishing(true);
    try {
      await api.startRollout(info.name, draft, 10);
      toast.success(`v${draft} is on 10% of new conversations`);
      reload();
      navigate(`/assistants/${enc(info.name)}`);
    } catch (e) {
      toast.error((e as Error).message);
    } finally {
      setPublishing(false);
    }
  }

  if (draft === null)
    return (
      <div className="flex min-h-0 flex-1 flex-col">
        <AssistantHeader info={info} here="" />
        <div className="m-auto max-w-sm p-8 text-center text-sm text-muted-foreground">
          Nothing to review: v{info.live} is live and there is no draft. Fix a reply on the workbench to start one.
        </div>
      </div>
    );

  const changed = replays?.filter((r) => r.fork && plainText(r.fork.output).trim() !== plainText(r.original.output).trim()) ?? [];
  const replayDone = replays?.every((r) => r.fork || r.error);
  const cmp = tests?.state === 'done' ? tests.cmp : undefined;
  const replayCost = (() => {
    const done = replays?.filter((r) => r.fork) ?? [];
    if (!done.length) return undefined;
    const before = done.reduce((s, r) => s + r.original.cost, 0);
    const after = done.reduce((s, r) => s + (r.fork?.cost ?? 0), 0);
    return { before: before / done.length, after: after / done.length };
  })();
  const ready = !cmp || cmp.regressions.length === 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <AssistantHeader
        info={info}
        here=""
        reload={reload}
        actions={
          <Badge
            variant="outline"
            className={ready ? 'border-green-300 text-success dark:border-green-800' : 'border-red-300 text-destructive'}
          >
            {tests?.state === 'running' || (replays && !replayDone) ? 'Checking…' : ready ? 'Ready to publish' : 'Breaks a test'}
          </Badge>
        }
      />
      <div className="grid items-start gap-4.5 p-6 md:p-7 lg:grid-cols-2">
        <div className="flex flex-col gap-4">
          <Card title={`Draft v${draft} against live v${info.live}`}>
            {notes.length > 0 && (
              <ul className="flex flex-col gap-1 text-sm">
                {notes.map((n, i) => (
                  <li key={i}>{n}</li>
                ))}
              </ul>
            )}
            <span className="text-xs font-semibold tracking-wider text-muted-foreground uppercase">Instructions</span>
            <DiffLines lines={diff} context={dev ? 3 : 1} />
            {otherChanges.length > 0 && (
              <p className="text-sm text-muted-foreground">
                Also changed: {otherChanges.join(', ')}.{' '}
                <a className="text-primary hover:underline" href={`#/assistants/${enc(info.name)}/edit`}>
                  See every change
                </a>
              </p>
            )}
          </Card>

          <Card title={replays ? `${changed.length} of ${replays.length} recent replies would change` : 'Recent real conversations'}>
            <p className="text-xs text-muted-foreground">
              The last reply of each is written again by the draft, from the same conversation. Tools don't run, so nothing is sent or
              changed.
            </p>
            {!replays && <Spinner />}
            {replays?.map((r, i) => {
              const before = plainText(r.original.output);
              const after = r.fork ? plainText(r.fork.output) : '';
              const same = r.fork && after.trim() === before.trim();
              return (
                <div key={r.original.id} className="flex flex-col gap-2 border-t pt-2.5">
                  <span className="line-clamp-2 text-sm font-medium">“{plainText(r.original.input)}”</span>
                  {r.error && <span className="text-sm text-destructive">{r.error}</span>}
                  {!r.fork && !r.error && (
                    <span className="flex items-center gap-2 text-sm text-primary">
                      <span className="size-2 animate-ember rounded-full bg-ember" />
                      Writing it again…
                    </span>
                  )}
                  {same && <span className="text-sm text-muted-foreground">Same reply.</span>}
                  {r.fork && !same && (
                    <>
                      <div className="grid gap-2 sm:grid-cols-2">
                        <div className="rounded-lg bg-secondary px-2.5 py-2 text-xs">
                          <div className="mb-0.5 text-[11px] font-semibold text-muted-foreground">v{info.live} (live)</div>
                          <div className="line-clamp-6 whitespace-pre-wrap">{before}</div>
                        </div>
                        <div className="rounded-lg bg-ember-tint px-2.5 py-2 text-xs">
                          <div className="mb-0.5 text-[11px] font-semibold text-primary">v{draft} (draft)</div>
                          <div className="line-clamp-6 whitespace-pre-wrap">{after}</div>
                        </div>
                      </div>
                      <div role="group" aria-label="Which is better?" className="flex gap-1.5">
                        {(['better', 'same', 'worse'] as const).map((v) => (
                          <Button
                            key={v}
                            size="xs"
                            variant="outline"
                            aria-pressed={r.vote === v}
                            className={cn(
                              r.vote === v && v === 'better' && 'border-success text-success',
                              r.vote === v && v === 'worse' && 'border-destructive text-destructive',
                              r.vote === v && v === 'same' && 'border-foreground',
                            )}
                            onClick={() => setReplays((rs) => rs?.map((x, j) => (j === i ? { ...x, vote: v } : x)))}
                          >
                            {v === 'better' ? 'Draft is better' : v === 'same' ? 'Same' : 'Draft is worse'}
                          </Button>
                        ))}
                        {dev && r.forkId && (
                          <a
                            className="ml-auto self-center font-mono text-xs text-primary hover:underline"
                            href={`#/activity/${r.original.id}/compare/${r.forkId}`}
                          >
                            compare
                          </a>
                        )}
                      </div>
                    </>
                  )}
                </div>
              );
            })}
            {replays?.length === 0 && <span className="text-sm text-muted-foreground">No real conversations yet to check against.</span>}
          </Card>
        </div>

        <div className="flex flex-col gap-4">
          <Card title="What this change does">
            <Verdict
              tone={
                !testSet.data || tests?.state === 'error'
                  ? 'idle'
                  : !cmp
                    ? 'busy'
                    : cmp.regressions.length
                      ? 'bad'
                      : cmp.fixes.length
                        ? 'ok'
                        : 'idle'
              }
              head={
                !testSet.data
                  ? 'No tests yet'
                  : tests?.state === 'error'
                    ? 'Tests could not run'
                    : !cmp
                      ? 'Running the tests on both versions…'
                      : `Fixes ${count(cmp.fixes.length, 'test')}, breaks ${count(cmp.regressions.length, 'test')}`
              }
              sub={
                !testSet.data
                  ? 'Fixing a reply adds one. Until then only real conversations are checked.'
                  : tests?.state === 'error'
                    ? tests.error
                    : cmp
                      ? `${cmp.candidate.passed} of ${cmp.candidate.total} pass now (${cmp.baseline.passed} on v${info.live})${cmp.regressions.length ? `. Broken: ${cmp.regressions.join(', ')}` : ''}`
                      : `${setName}`
              }
              num={cmp ? `${cmp.baseline.passed} → ${cmp.candidate.passed}` : undefined}
              action={
                tests?.state === 'error' || cmp ? (
                  <Button variant="link" size="xs" onClick={runTests}>
                    Run again
                  </Button>
                ) : undefined
              }
            />
            <Verdict
              tone={!replays || !replayDone ? 'busy' : 'idle'}
              head={
                replays
                  ? `${replays.length} recent conversation${replays.length === 1 ? '' : 's'} replayed`
                  : 'Replaying recent conversations…'
              }
              sub={
                replays && replayDone
                  ? `${replays.length - changed.length} unchanged, ${changed.length} changed`
                  : 'Final replies only, tools off'
              }
              num={replays && replayDone ? `${replays.length - changed.length} · ${changed.length}` : undefined}
            />
            {(cmp || replayCost) && (
              <Verdict
                tone="idle"
                head={costHead(
                  cmp ? cmp.cost_delta / Math.max(1, cmp.baseline.total) : replayCost!.after - replayCost!.before,
                  cmp ? cmp.baseline.cost / Math.max(1, cmp.baseline.total) : replayCost!.before,
                )}
                sub={cmp ? 'Per test, from the test runs' : 'Per reply, from the replays'}
                num={
                  cmp
                    ? `${money(cmp.baseline.cost / Math.max(1, cmp.baseline.total))} → ${money(cmp.candidate.cost / Math.max(1, cmp.candidate.total))}`
                    : `${money(replayCost!.before)} → ${money(replayCost!.after)}`
                }
              />
            )}
            {cmp && (
              <Verdict
                tone="idle"
                head={
                  Math.abs(cmp.latency_delta_ms) < 300 ? 'Same speed' : cmp.latency_delta_ms > 0 ? 'A little slower' : 'A little faster'
                }
                sub="Typical reply time in the tests"
                num={`${(cmp.baseline.mean_latency_ms / 1000).toFixed(1)}s → ${(cmp.candidate.mean_latency_ms / 1000).toFixed(1)}s`}
              />
            )}
          </Card>

          <Card title="Publish">
            <Label htmlFor="pub-note">
              What changed <span className="font-normal text-muted-foreground">(for the history)</span>
            </Label>
            <Input id="pub-note" value={note} onChange={(e) => setNote(e.target.value)} />
            <div className="flex flex-wrap gap-2.5 pt-1">
              <Button onClick={publish} disabled={publishing}>
                {publishing ? <Spinner data-icon="inline-start" /> : <IconCheck data-icon="inline-start" />}
                Publish v{draft}
              </Button>
              <Button variant="secondary" onClick={tryOnFew} disabled={publishing}>
                Try on 10% first
              </Button>
              <Button variant="outline" onClick={() => navigate(`/assistants/${enc(info.name)}`)}>
                Keep as draft
              </Button>
            </div>
            <p className="text-xs text-muted-foreground">
              Publish gives everyone v{draft} at once. Trying on 10% first gives it to one in ten new conversations, so you can compare
              before everyone gets it; each conversation stays on the version it started with. v{info.live} stays one click away in Settings
              and versions.
            </p>
          </Card>
        </div>
      </div>
    </div>
  );
}

const count = (n: number, what: string) => (n === 0 ? 'none' : `${n} ${what}${n === 1 ? '' : 's'}`);

function costHead(delta: number, base: number) {
  if (!base || Math.abs(delta / base) < 0.02) return 'Costs the same';
  const pct = Math.round((delta / base) * 100);
  return pct > 0 ? `Costs ${pct}% more` : `Costs ${-pct}% less`;
}

function Card({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-3 rounded-xl border bg-card p-4">
      <h2 className="font-semibold">{title}</h2>
      {children}
    </section>
  );
}

function Verdict({
  tone,
  head,
  sub,
  num,
  action,
}: {
  tone: 'ok' | 'bad' | 'busy' | 'idle';
  head: string;
  sub: string;
  num?: string;
  action?: ReactNode;
}) {
  return (
    <div className="flex items-center gap-3.5 border-t py-2.5 first-of-type:border-t-0">
      <span
        className={cn(
          'flex size-7.5 shrink-0 items-center justify-center rounded-full',
          tone === 'ok' && 'bg-green-100 text-success dark:bg-green-950',
          tone === 'bad' && 'bg-red-100 text-destructive dark:bg-red-950',
          tone === 'busy' && 'bg-ember-tint text-primary',
          tone === 'idle' && 'bg-secondary text-muted-foreground',
        )}
      >
        {tone === 'ok' ? (
          <IconCheck />
        ) : tone === 'bad' ? (
          <IconX />
        ) : tone === 'busy' ? (
          <span className="size-2 animate-ember rounded-full bg-ember" />
        ) : (
          <span className="size-1.5 rounded-full bg-current" />
        )}
      </span>
      <div className="flex min-w-0 flex-1 flex-col leading-tight">
        <span className="text-sm font-medium">{head}</span>
        <span className="text-xs text-muted-foreground">{sub}</span>
      </div>
      {num && <span className="font-mono text-sm whitespace-nowrap text-muted-foreground">{num}</span>}
      {action}
    </div>
  );
}
