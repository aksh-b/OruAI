import { useEffect, useMemo, useState, type ComponentType, type SVGProps } from 'react';
import { PinOffIcon, PlugZapIcon, UnplugIcon } from 'lucide-react';
import { CommandMenu, type CommandEntry } from '@/components/command-menu';
import { TabBar } from '@/components/fields';
import { Avatar, AvatarFallback } from '@/components/ui/avatar';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Item, ItemActions, ItemContent, ItemDescription, ItemMedia, ItemTitle } from '@/components/ui/item';
import { Kbd } from '@/components/ui/kbd';
import {
  Sidebar,
  SidebarContent,
  SidebarFooter,
  SidebarGroup,
  SidebarGroupContent,
  SidebarGroupLabel,
  SidebarMenuAction,
  SidebarHeader,
  SidebarInset,
  SidebarMenu,
  SidebarMenuBadge,
  SidebarMenuButton,
  SidebarMenuItem,
  SidebarProvider,
  SidebarTrigger,
} from '@/components/ui/sidebar';
import { Toaster } from '@/components/ui/sonner';
import { Spinner } from '@/components/ui/spinner';
import { api, getApiKey, getOrg, setApiKey, setOrg, type Me, type OrgSettings } from './api';
import { SelectField } from '@/components/fields';
import { KeyDialog } from './KeyDialog';
import { modelLabel } from './labels';
import { applyTheme, isDark, setDevMode, useDevMode, useTheme, type Theme } from './prefs';
import { navigate, useRoute, type Route } from './router';
import { noteVisit, togglePin, usePins, useRecent, type Shortcut } from './shortcuts';
import { Apps } from './pages/Apps';
import { Marketplace } from './pages/Marketplace';
import { Prompts } from './pages/Prompts';
import { PublicApp } from './pages/PublicApp';
import {
  IconActivity,
  IconAgent,
  IconApp,
  IconBook,
  IconBuild,
  IconData,
  IconFlow,
  IconGear,
  IconHome,
  IconInbox,
  IconMoon,
  IconSearch,
  IconStack,
  IconSun,
} from './icons';
import { MediaStudio } from './pages/MediaStudio';
import { Triggers } from './pages/Triggers';
import { Connect } from './pages/Connect';
import { Playground } from './pages/Playground';
import { Runs } from './pages/Runs';
import { RunDetail } from './pages/RunDetail';
import { Compare } from './pages/Compare';
import { Agents } from './pages/Agents';
import { Tools } from './pages/Tools';
import { UsagePage } from './pages/Usage';
import { Keys } from './pages/Keys';
import { Approvals } from './pages/Approvals';
import { Inbox, useInboxCount } from './pages/Inbox';
import { Library } from './pages/Library';
import { FixReply, Review, Workbench } from './pages/Workbench';
import { Knowledge } from './pages/Knowledge';
import { Memory } from './pages/Memory';
import { Personas } from './pages/Personas';
import { Evals } from './pages/Evals';
import { Audit } from './pages/Audit';
import { t } from './i18n';
import { NotificationsPage } from './pages/Notifications';
import { People } from './pages/People';
import { SuggestionsPage } from './pages/Suggestions';
import { DataPage } from './pages/Data';
import { DashboardsPage } from './pages/Dashboards';
import { RecordingsPage } from './pages/Recordings';
import { AgentAnalytics, ConversationSearch } from './pages/Insights';
import { Skills } from './pages/Skills';
import { Workflows } from './pages/Workflows';
import { Welcome, welcomeDone } from './pages/Welcome';
import { ModelsSettings, Preferences } from './pages/Settings';

type Icon = ComponentType<SVGProps<SVGSVGElement>>;

/**
 * Five places, by what you are doing: talking (Home), making (Build),
 * watching (Runs), deciding (Inbox) and configuring (Settings). Each owns
 * some route ids, so every old link still opens.
 */
const NAV: { id: string; label: string; icon: Icon; routes: string[]; tabs?: { id: string; label: string }[] }[] = [
  { id: 'chat', label: t('Home'), icon: IconHome, routes: ['chat', 'playground'] },
  {
    id: 'build',
    label: t('Build'),
    icon: IconBuild,
    routes: [
      'build',
      'assistants',
      'agents',
      'personas',
      'prompts',
      'memory',
      'skills',
      'evals',
      'automations',
      'workflows',
      'apps',
      'schedules',
      'triggers',
      'knowledge',
      'recordings',
      'data',
      'dashboards',
      'marketplace',
    ],
    tabs: [
      { id: 'build', label: t('Library') },
      { id: 'assistants', label: t('Assistants') },
      { id: 'automations', label: t('Workflows') },
      { id: 'apps', label: t('Apps') },
      { id: 'knowledge', label: t('Knowledge') },
      { id: 'data', label: t('Data') },
      { id: 'marketplace', label: t('Marketplace') },
    ],
  },
  {
    id: 'activity',
    label: t('Runs'),
    icon: IconActivity,
    routes: ['activity', 'runs', 'search', 'analytics', 'usage'],
    tabs: [
      { id: 'activity', label: t('History') },
      { id: 'search', label: t('Search chats') },
      { id: 'analytics', label: t('By assistant') },
      { id: 'usage', label: t('Spending') },
    ],
  },
  {
    id: 'inbox',
    label: t('Inbox'),
    icon: IconInbox,
    routes: ['inbox', 'approvals', 'suggestions'],
    tabs: [
      { id: 'inbox', label: t('Needs you') },
      { id: 'approvals', label: t('Approvals') },
      { id: 'suggestions', label: t('Suggestions') },
    ],
  },
  {
    id: 'settings',
    label: t('Settings'),
    icon: IconGear,
    routes: ['settings', 'models', 'tools', 'media', 'people', 'notifications', 'keys', 'audit', 'connect', 'preferences'],
    tabs: [
      { id: 'settings', label: t('AI models') },
      { id: 'tools', label: t('Tools & connections') },
      { id: 'media', label: t('Voice & images') },
      { id: 'people', label: t('People & teams') },
      { id: 'notifications', label: t('Notifications') },
      { id: 'keys', label: t('Access keys') },
      { id: 'audit', label: t('Audit & data') },
      { id: 'connect', label: t('Use from other apps') },
      { id: 'preferences', label: t('Preferences') },
    ],
  },
];

/** Route ids that are one tab's alias for another. */
const TAB_ALIAS: Record<string, string> = {
  agents: 'assistants',
  workflows: 'automations',
  triggers: 'schedules',
  runs: 'activity',
  models: 'settings',
  playground: 'chat',
};

/**
 * The parts of a Build tab: shown as a second row under it, and the tab
 * stays lit on them (a persona is part of building assistants).
 */
const PARTS: Record<string, { id: string; label: string }[]> = {
  assistants: [
    { id: 'assistants', label: t('Assistants') },
    { id: 'personas', label: t('Personas') },
    { id: 'prompts', label: t('Prompts') },
    { id: 'skills', label: t('Skills') },
    { id: 'memory', label: t('Memory') },
    { id: 'evals', label: t('Tests') },
  ],
  automations: [
    { id: 'automations', label: t('Workflows') },
    { id: 'schedules', label: t('Schedules & webhooks') },
  ],
  knowledge: [
    { id: 'knowledge', label: t('Documents') },
    { id: 'recordings', label: t('Recordings') },
  ],
  data: [
    { id: 'data', label: t('Databases') },
    { id: 'dashboards', label: t('Dashboards') },
  ],
};
const PART_OF: Record<string, string> = Object.fromEntries(Object.entries(PARTS).flatMap(([tab, parts]) => parts.map((p) => [p.id, tab])));

type Boot = 'loading' | 'ready';

export function App() {
  const route = useRoute();
  // A shared app is its own page, outside the dashboard and its sign-in.
  if (route.parts[0] === 'app' && route.parts[1]) return <PublicApp name={decodeURIComponent(route.parts[1])} query={route.query} />;
  return <Dashboard route={route} />;
}

function Dashboard({ route }: { route: Route }) {
  const raw = route.parts[0] ?? 'chat';
  const [boot, setBoot] = useState<Boot>('loading');
  const [health, setHealth] = useState<{ ok: boolean; version?: string; model?: string | null; auth?: string }>({ ok: true });
  const [palette, setPalette] = useState(false);
  const [agents, setAgents] = useState<string[]>([]);
  const [dev] = useDevMode();
  const [me, setMe] = useState<Me>();
  const [theme, setTheme] = useTheme();
  const pending = useInboxCount(boot === 'ready');
  const pins = usePins();
  const recent = useRecent().filter((r) => !pins.some((p) => p.href === r.href));
  const routeKey = route.parts.slice(0, 2).join('/');
  useEffect(() => noteVisit(route.parts), [routeKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    applyTheme();
  }, []);

  // A new page starts at the top (the window scrolls, not a panel).
  const path = route.parts.join('/');
  useEffect(() => {
    window.scrollTo(0, 0);
  }, [path]);

  // Sign this browser in when the server allows it, then send a brand-new
  // install to the welcome screen. Pages load only after this, so they never
  // trip the key dialog on the way.
  useEffect(() => {
    (async () => {
      try {
        let status = await api.setupStatus();
        if (status.needs_key && status.can_claim) {
          const claimed = await api.claim();
          setApiKey(claimed.secret);
          status = await api.setupStatus();
        }
        if (status.needs_key) {
          window.dispatchEvent(new CustomEvent('oruai:unauthorized'));
        } else if (!status.has_chat_model && !welcomeDone() && (raw === 'chat' || raw === 'playground')) {
          navigate('/welcome');
        }
      } catch {
        /* server offline: the footer says so */
      }
      setBoot('ready');
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Who this is, and how their organization brands the dashboard.
  useEffect(() => {
    if (boot !== 'ready') return;
    api
      .me()
      .then((m) => {
        setMe(m);
        const accent = (m.org.settings as OrgSettings | null)?.branding?.accent;
        if (accent && CSS.supports('color', accent)) document.documentElement.style.setProperty('--primary', accent);
        document.title = brandName(m);
      })
      .catch(() => {});
  }, [boot]);

  useEffect(() => {
    const check = () =>
      api
        .health()
        .then((h) => setHealth({ ok: true, version: h.version, model: h.default_model, auth: h.auth }))
        .catch(() => setHealth({ ok: false }));
    check();
    const t = setInterval(check, 15_000);
    return () => clearInterval(t);
  }, [route]);

  useEffect(() => {
    if (palette)
      api
        .agents()
        .then((a) => setAgents(a.map((x) => x.summary.name)))
        .catch(() => {});
  }, [palette]);

  const section = NAV.find((n) => n.routes.includes(raw))?.id ?? (raw === 'welcome' ? 'welcome' : 'chat');
  const tab = TAB_ALIAS[raw] ?? raw;
  const nav = NAV.find((n) => n.id === section);
  // The Build tab a part belongs to (personas → Assistants).
  const lit = PART_OF[tab] ?? tab;
  const parts = section === 'build' && !route.parts[1] ? PARTS[lit] : undefined;

  const commands = useMemo<CommandEntry[]>(() => {
    const go = (to: string) => () => navigate(to);
    const pages: CommandEntry[] = NAV.flatMap((n) =>
      (n.tabs ?? [{ id: n.id, label: n.label }]).map((t) => ({
        id: `go-${t.id}`,
        group: 'Go to',
        label: n.tabs && t.label !== n.label ? `${n.label} › ${t.label}` : n.label,
        onSelect: go(`/${t.id}`),
      })),
    );
    for (const [tab, list] of Object.entries(PARTS))
      for (const p of list)
        if (p.id !== tab) pages.push({ id: `go-${p.id}`, group: 'Go to', label: `${t('Build')} › ${p.label}`, onSelect: go(`/${p.id}`) });
    const themes: { id: Theme; label: string }[] = [
      { id: 'system', label: 'Theme: match the system' },
      { id: 'light', label: 'Theme: light' },
      { id: 'dark', label: 'Theme: dark' },
    ];
    return [
      { id: 'new-chat', group: 'Do', label: 'New chat', onSelect: go('/chat'), keywords: ['message', 'talk'] },
      { id: 'new-assistant', group: 'Do', label: 'New assistant', onSelect: go('/assistants?new=1'), keywords: ['agent', 'create'] },
      { id: 'new-persona', group: 'Do', label: 'New persona', onSelect: go('/personas?new=1'), keywords: ['voice', 'tone', 'character'] },
      {
        id: 'new-prompt',
        group: 'Do',
        label: 'New prompt',
        onSelect: go('/prompts?new=1'),
        keywords: ['instructions', 'template', 'system'],
      },
      { id: 'new-app', group: 'Do', label: 'New app', onSelect: go('/apps?new=1'), keywords: ['publish', 'form', 'share', 'endpoint'] },
      {
        id: 'add-knowledge',
        group: 'Do',
        label: 'Add documents to Knowledge',
        onSelect: go('/knowledge'),
        keywords: ['upload', 'files', 'rag'],
      },
      {
        id: 'add-model',
        group: 'Do',
        label: 'Connect an AI model',
        onSelect: go('/welcome'),
        keywords: ['key', 'ollama', 'provider', 'setup'],
      },
      ...pages,
      ...agents.map((a) => ({ id: `agent-${a}`, group: 'Chat with', label: a, onSelect: go(`/chat?agent=${encodeURIComponent(a)}`) })),
      {
        id: 'dev',
        group: 'Preferences',
        label: dev ? 'Hide developer details' : 'Show developer details',
        keywords: ['ids', 'json', 'yaml', 'advanced', 'debug'],
        onSelect: () => setDevMode(!dev),
      },
      ...themes.map((t) => ({ id: `theme-${t.id}`, group: 'Preferences', label: t.label, onSelect: () => setTheme(t.id) })),
    ];
  }, [agents, dev, setTheme]);

  let page;
  if (boot === 'loading') {
    page = (
      <div className="flex flex-1 items-center justify-center" aria-busy="true">
        <Spinner />
      </div>
    );
  } else {
    switch (tab) {
      case 'welcome':
        page = <Welcome />;
        break;
      case 'activity':
        page =
          route.parts[2] === 'compare' && route.parts[3] ? (
            <Compare a={route.parts[1]} b={route.parts[3]} />
          ) : route.parts[1] ? (
            <RunDetail id={route.parts[1]} />
          ) : (
            <Runs />
          );
        break;
      case 'build':
        page = <Library />;
        break;
      case 'inbox':
        page = <Inbox />;
        break;
      case 'assistants': {
        const name = route.parts[1] ? decodeURIComponent(route.parts[1]) : undefined;
        const sub = route.parts[2];
        if (!name || name === 'new' || sub === 'edit') page = <Agents selected={name} creating={route.query.get('new') === '1'} />;
        else if (sub === 'fix' && route.parts[3]) page = <FixReply name={name} runId={route.parts[3]} />;
        else if (sub === 'review') page = <Review name={name} />;
        else page = <Workbench name={name} />;
        break;
      }
      case 'automations':
        page = <Workflows selected={route.parts[1] ? decodeURIComponent(route.parts[1]) : undefined} />;
        break;
      case 'prompts':
        page = (
          <Prompts selected={route.parts[1] ? decodeURIComponent(route.parts[1]) : undefined} creating={route.query.get('new') === '1'} />
        );
        break;
      case 'marketplace':
        page = <Marketplace />;
        break;
      case 'apps':
        page = (
          <Apps selected={route.parts[1] ? decodeURIComponent(route.parts[1]) : undefined} creating={route.query.get('new') === '1'} />
        );
        break;
      case 'dashboards':
        page = <DashboardsPage selected={route.parts[1] ? decodeURIComponent(route.parts[1]) : undefined} />;
        break;
      case 'data':
        page = <DataPage selected={route.parts[1] ? decodeURIComponent(route.parts[1]) : undefined} />;
        break;
      case 'knowledge':
        page = <Knowledge selected={route.parts[1] ? decodeURIComponent(route.parts[1]) : undefined} />;
        break;
      case 'personas':
        page = (
          <Personas selected={route.parts[1] ? decodeURIComponent(route.parts[1]) : undefined} creating={route.query.get('new') === '1'} />
        );
        break;
      case 'memory':
        page = <Memory />;
        break;
      case 'skills':
        page = <Skills />;
        break;
      case 'evals':
        page = <Evals parts={route.parts.slice(1)} />;
        break;
      case 'media':
        page = <MediaStudio />;
        break;
      case 'recordings':
        page = <RecordingsPage selected={route.parts[1] ? decodeURIComponent(route.parts[1]) : undefined} />;
        break;
      case 'schedules':
        page = <Triggers selected={route.parts[1]} />;
        break;
      case 'connect':
        page = <Connect />;
        break;
      case 'settings':
        page = <ModelsSettings />;
        break;
      case 'preferences':
        page = <Preferences />;
        break;
      case 'tools':
        page = <Tools />;
        break;
      case 'usage':
        page = <UsagePage />;
        break;
      case 'people':
        page = <People />;
        break;
      case 'notifications':
        page = <NotificationsPage />;
        break;
      case 'search':
        page = <ConversationSearch />;
        break;
      case 'analytics':
        page = <AgentAnalytics />;
        break;
      case 'keys':
        page = <Keys />;
        break;
      case 'audit':
        page = <Audit />;
        break;
      case 'approvals':
        page = <Approvals />;
        break;
      case 'suggestions':
        page = <SuggestionsPage />;
        break;
      default:
        page = <Playground route={route} />;
    }
  }

  // Sub-pages (a run, an agent) keep their section's tabs but no tab is lit.
  const tabs = nav?.tabs && boot === 'ready' && (
    <TabBar
      variant="underline"
      aria-label={nav.label}
      items={nav.tabs.map((t) => ({
        id: t.id,
        label: t.label,
        badge: t.id === 'inbox' && pending > 0 ? <Badge>{pending}</Badge> : undefined,
      }))}
      value={lit}
      onValueChange={(id) => navigate(`/${id}`)}
    />
  );
  const partTabs = parts && boot === 'ready' && (
    <TabBar
      aria-label={nav?.tabs?.find((x) => x.id === lit)?.label}
      items={parts.map((p) => ({ id: p.id, label: p.label }))}
      value={tab}
      onValueChange={(id) => navigate(`/${id}`)}
      className="pt-3"
    />
  );

  const signedIn = !!getApiKey() || !!me?.user;
  const brand = brandName(me);
  const logo = (me?.org.settings as OrgSettings | null)?.branding?.logo_url;
  // A signed-in user in several organizations picks one; a key has its own.
  const orgChoices = !getApiKey() && me && me.memberships.length > 1 ? me.memberships : null;

  return (
    <SidebarProvider>
      <Sidebar>
        <SidebarHeader>
          <SidebarMenu>
            <SidebarMenuItem>
              <SidebarMenuButton size="lg" asChild>
                <a href="#/chat">
                  <Avatar className="rounded-lg">
                    {logo || brand === 'OruAI' ? (
                      <img src={logo || '/logo.svg'} alt="" className="size-full rounded-lg object-contain" />
                    ) : (
                      <AvatarFallback className="rounded-lg bg-primary font-semibold text-primary-foreground">
                        {brand.charAt(0).toLowerCase()}
                      </AvatarFallback>
                    )}
                  </Avatar>
                  <span className="truncate text-base font-semibold">{brand}</span>
                </a>
              </SidebarMenuButton>
            </SidebarMenuItem>
            {orgChoices && (
              <SidebarMenuItem>
                <SelectField
                  aria-label="Organization"
                  options={orgChoices.map((m) => ({ value: m.org_slug, label: m.org_name }))}
                  value={getOrg() ?? me?.org.slug ?? ''}
                  onValueChange={(v) => {
                    setOrg(String(v));
                    location.assign('#/chat');
                    location.reload();
                  }}
                />
              </SidebarMenuItem>
            )}
            <SidebarMenuItem>
              <SidebarMenuButton variant="outline" onClick={() => setPalette(true)}>
                <IconSearch />
                <span>Search or run…</span>
                <Kbd className="ml-auto">Ctrl K</Kbd>
              </SidebarMenuButton>
            </SidebarMenuItem>
          </SidebarMenu>
        </SidebarHeader>
        <SidebarContent>
          <SidebarGroup>
            <SidebarGroupContent>
              <SidebarMenu aria-label="Main">
                {NAV.map(({ id, label, icon: Icon }) => (
                  <SidebarMenuItem key={id}>
                    <SidebarMenuButton asChild isActive={section === id} tooltip={label}>
                      <a
                        href={`#/${id}`}
                        aria-current={section === id ? 'page' : undefined}
                        onClick={(e) => {
                          e.preventDefault();
                          navigate(`/${id}`);
                        }}
                      >
                        <Icon />
                        <span>{label}</span>
                      </a>
                    </SidebarMenuButton>
                    {id === 'inbox' && pending > 0 && <SidebarMenuBadge title={`${pending} waiting for you`}>{pending}</SidebarMenuBadge>}
                  </SidebarMenuItem>
                ))}
                {dev && (
                  <SidebarMenuItem>
                    <SidebarMenuButton asChild>
                      <a href="/docs" target="_blank" rel="noreferrer">
                        <IconBook />
                        <span>API docs</span>
                      </a>
                    </SidebarMenuButton>
                  </SidebarMenuItem>
                )}
              </SidebarMenu>
            </SidebarGroupContent>
          </SidebarGroup>
          <ShortcutGroup label="Pinned" items={pins} here={routeKey} pinned />
          <ShortcutGroup label="Recent" items={recent} here={routeKey} />
        </SidebarContent>
        <SidebarFooter>
          <Item size="xs">
            <ItemMedia variant="icon">{health.ok ? <PlugZapIcon /> : <UnplugIcon className="text-destructive" />}</ItemMedia>
            <ItemContent className="min-w-0">
              <ItemTitle>{health.ok ? 'Connected' : 'Server offline'}</ItemTitle>
              {health.model && (
                <ItemDescription className="truncate">
                  <a href="#/settings" title={dev ? health.model : 'Change in Settings'}>
                    {dev ? health.model : modelLabel(health.model)}
                  </a>
                </ItemDescription>
              )}
              {me?.user && <ItemDescription className="truncate">{me.user.email}</ItemDescription>}
              {dev && (
                <ItemDescription>
                  {health.version && `v${health.version} · `}
                  {health.auth === 'open' ? 'open (no keys yet)' : signedIn ? 'signed in with a key' : 'key required'}
                </ItemDescription>
              )}
            </ItemContent>
            <ItemActions>
              {((dev && getApiKey()) || me?.user) && (
                <Button
                  variant="link"
                  size="xs"
                  onClick={async () => {
                    setApiKey(null);
                    setOrg(null);
                    if (me?.user) await api.logout().catch(() => {});
                    location.reload();
                  }}
                >
                  Sign out
                </Button>
              )}
              <Button
                variant="ghost"
                size="icon-sm"
                aria-label={`Theme: ${theme}. Switch theme`}
                title="Switch light / dark"
                onClick={() => setTheme(isDark(theme) ? 'light' : 'dark')}
              >
                {isDark(theme) ? <IconSun /> : <IconMoon />}
              </Button>
            </ItemActions>
          </Item>
        </SidebarFooter>
      </Sidebar>
      <SidebarInset className="min-w-0">
        <header className="flex h-12 items-center gap-2 border-b px-3 md:hidden">
          <SidebarTrigger />
          <span className="font-semibold">{brand}</span>
        </header>
        {tabs && (
          <div className="sticky top-0 z-10 border-b bg-background px-6 pt-2 md:px-8">
            {tabs}
            {partTabs && <div className="pb-3">{partTabs}</div>}
          </div>
        )}
        {page}
      </SidebarInset>
      <CommandMenu open={palette} onOpenChange={setPalette} items={commands} placeholder="Search pages, assistants and actions…" />
      <Toaster position="bottom-right" theme={theme} />
      <KeyDialog />
    </SidebarProvider>
  );
}

/** The product name the organization shows, else OruAI. */
function brandName(me?: Me) {
  return (me?.org.settings as OrgSettings | null)?.branding?.product_name?.trim() || 'OruAI';
}

const SHORTCUT_ICON: Record<string, Icon> = {
  Assistant: IconAgent,
  Workflow: IconFlow,
  App: IconApp,
  Knowledge: IconStack,
  Database: IconData,
};

/** Pinned or recently opened things, under the five places. */
function ShortcutGroup({ label, items, here, pinned }: { label: string; items: Shortcut[]; here: string; pinned?: boolean }) {
  if (!items.length) return null;
  return (
    <SidebarGroup className="group-data-[collapsible=icon]:hidden">
      <SidebarGroupLabel>{label}</SidebarGroupLabel>
      <SidebarGroupContent>
        <SidebarMenu aria-label={label}>
          {items.map((s) => {
            const Icon = SHORTCUT_ICON[s.kind] ?? IconBuild;
            const active = s.href.slice(1) === here;
            return (
              <SidebarMenuItem key={s.href}>
                <SidebarMenuButton asChild size="sm" isActive={active} tooltip={`${s.kind}: ${s.name}`}>
                  <a
                    href={`#${s.href}`}
                    aria-current={active ? 'page' : undefined}
                    onClick={(e) => {
                      e.preventDefault();
                      navigate(s.href);
                    }}
                  >
                    <Icon />
                    <span>{s.name}</span>
                  </a>
                </SidebarMenuButton>
                {pinned && (
                  <SidebarMenuAction showOnHover aria-label={`Unpin ${s.name}`} title="Unpin" onClick={() => togglePin(s)}>
                    <PinOffIcon />
                  </SidebarMenuAction>
                )}
              </SidebarMenuItem>
            );
          })}
        </SidebarMenu>
      </SidebarGroupContent>
    </SidebarGroup>
  );
}
