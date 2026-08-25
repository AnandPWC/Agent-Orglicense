import { useCallback, useEffect, useId, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useNavigate } from 'react-router';
import {
  AlertCircle,
  Bot,
  ChevronRight,
  Info,
  Maximize2,
  Minimize2,
  Minus,
  MoreVertical,
  RotateCcw,
} from 'lucide-react';
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert';
import { Button } from '@/components/ui/button';
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover';
import { Skeleton } from '@/components/ui/skeleton';
import { cn } from '@/lib/utils';
import {
  embeddedMessagingConfig,
  useEmbeddedMessaging,
} from '../useEmbeddedMessaging';

export type AssistantView = 'minimized' | 'docked' | 'fullscreen';

/** A suggestion on the welcome view. */
export interface AssistantPrompt {
  /** Text on the suggestion. */
  readonly label: string;
  /** Sent to the agent when the suggestion is chosen. */
  readonly utterance?: string;
  /** Opened instead of starting a conversation. Takes precedence. */
  readonly to?: string;
}

export interface AgentforceAssistantProps {
  /** Name in the title bar. */
  readonly title?: string;
  /** Highlighted word in the welcome heading. */
  readonly welcomeText?: string;
  /** Sentence under the welcome heading. */
  readonly inviteHeadline?: string;
  /** Suggestions offered before a conversation starts. */
  readonly prompts?: readonly AssistantPrompt[];
  readonly aiDisclaimer?: string;
  /** Offers the expand and collapse control in the title bar. */
  readonly enableExpandCollapse?: boolean;
  readonly initialView?: AssistantView;
  /** The size the assistant opens at from the launcher. */
  readonly modalVariant?: Exclude<AssistantView, 'minimized'>;
  /** Reopens at the size last used, for the rest of the browser session. */
  readonly persistLastActiveView?: boolean;
}

const VIEW_STORAGE_KEY = 'agentforce-assistant-view';

const DEFAULT_PROMPTS: readonly AssistantPrompt[] = [
  // The full breakdown is a four-column table, which reads far better on a page
  // than in the panel, so this one opens the page rather than the agent.
  { label: 'How many licenses do we have?', to: '/licenses' },
  {
    label: 'How many are still available?',
    utterance: 'How many Salesforce licenses are still available?',
  },
  {
    label: 'Show usage across license types',
    utterance:
      'Show me total, used, and remaining counts for every license type.',
  },
];

/**
 * One container for the page lifetime. The client's iframes reload if their
 * ancestor is re-parented, so this is created once at module scope rather than
 * in an effect, where StrictMode's double invocation would replace it.
 */
let overlayContainer: HTMLElement | null = null;

function getOverlayContainer(): HTMLElement {
  overlayContainer ??= document.body.appendChild(
    Object.assign(document.createElement('div'), {
      className: 'agentforce-assistant-root',
    })
  );
  return overlayContainer;
}

function readStoredView(): AssistantView | null {
  const stored = sessionStorage.getItem(VIEW_STORAGE_KEY);
  return stored === 'docked' || stored === 'fullscreen' ? stored : null;
}

/**
 * Agentforce assistant presented the way Salesforce presents its own: a
 * launcher that opens a titled panel, a welcome view offering suggested
 * questions, and an expand control for a full-window conversation.
 *
 * The transcript and composer belong to the Messaging for In-App and Web
 * client; everything around them is drawn here. The client is held closed with
 * `disableInlineAutoLaunch` so the welcome view can take its place until a
 * visitor picks a question.
 */
export function AgentforceAssistant({
  title = 'Agentforce',
  welcomeText = 'Agentforce',
  inviteHeadline = 'Ask about Salesforce license totals, usage, and remaining capacity for this org.',
  prompts = DEFAULT_PROMPTS,
  aiDisclaimer = 'This assistant uses generative AI. Check anything you rely on.',
  enableExpandCollapse = true,
  initialView = 'minimized',
  modalVariant = 'docked',
  persistLastActiveView = true,
}: AgentforceAssistantProps = {}) {
  const hostRef = useRef<HTMLDivElement>(null);
  const launcherRef = useRef<HTMLButtonElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const navigate = useNavigate();
  const [view, setView] = useState<AssistantView>(initialView);
  const { status, conversation, open, reset } = useEmbeddedMessaging(hostRef);

  const isOpen = view !== 'minimized';

  const show = useCallback(() => {
    const restored = persistLastActiveView ? readStoredView() : null;
    setView(restored ?? modalVariant);
  }, [modalVariant, persistLastActiveView]);

  const minimize = useCallback(() => {
    setView('minimized');
    launcherRef.current?.focus();
  }, []);

  const resize = useCallback(
    (next: Exclude<AssistantView, 'minimized'>) => {
      setView(next);
      if (persistLastActiveView) sessionStorage.setItem(VIEW_STORAGE_KEY, next);
    },
    [persistLastActiveView]
  );

  // Getting out of the way is the point of a suggestion that opens a page, so
  // navigating minimizes rather than leaving the panel over the destination.
  const choose = useCallback(
    (prompt: AssistantPrompt) => {
      if (prompt.to !== undefined) {
        minimize();
        void navigate(prompt.to);
        return;
      }
      open(prompt.utterance);
    },
    [minimize, navigate, open]
  );

  useEffect(() => {
    if (!isOpen) return;

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') minimize();
    };
    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, [isOpen, minimize]);

  // Expanding covers the page, so the page behind it leaves the tab order.
  useEffect(() => {
    const root = document.getElementById('root');
    if (!root) return;

    root.inert = view === 'fullscreen';
    return () => {
      root.inert = false;
    };
  }, [view]);

  useEffect(() => {
    if (isOpen) panelRef.current?.focus();
  }, [isOpen]);

  if (!embeddedMessagingConfig) {
    return null;
  }

  const isFullscreen = view === 'fullscreen';

  return createPortal(
    <>
      <Launcher ref={launcherRef} hidden={isOpen} label={title} onClick={show} />

      {isFullscreen && (
        <div
          className="fixed inset-0 z-40 bg-foreground/25 backdrop-blur-sm"
          onClick={minimize}
          aria-hidden="true"
        />
      )}

      {/*
        Always mounted: hiding the panel keeps the conversation alive, whereas
        unmounting it would destroy the client and its transcript.
      */}
      <div
        ref={panelRef}
        role="dialog"
        aria-modal={isFullscreen}
        aria-labelledby={titleId}
        tabIndex={-1}
        hidden={!isOpen}
        className={cn(
          'z-50 flex flex-col overflow-hidden bg-card outline-none',
          isFullscreen
            ? 'fixed inset-0 sm:inset-6 sm:rounded-3xl sm:border sm:shadow-lifted'
            : 'fixed bottom-4 right-4 h-[min(38rem,calc(100dvh-2rem))] w-[min(26rem,calc(100vw-2rem))] rounded-3xl border shadow-lifted'
        )}
      >
        <header className="flex shrink-0 items-center gap-2 border-b px-3 py-2.5">
          <span
            aria-hidden="true"
            className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-primary text-primary-foreground"
          >
            <Bot className="size-4" />
          </span>
          <h2 id={titleId} className="font-serif text-base font-bold">
            {title}
          </h2>

          <Popover>
            <PopoverTrigger asChild>
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground"
                aria-label="About this assistant"
              >
                <Info className="size-4" />
              </Button>
            </PopoverTrigger>
            <PopoverContent align="start" className="max-w-xs text-sm">
              {aiDisclaimer}
            </PopoverContent>
          </Popover>

          <div className="ml-auto flex items-center gap-0.5">
            <DropdownMenu modal={false}>
              <DropdownMenuTrigger asChild>
                <Button
                  variant="ghost"
                  size="icon"
                  className="size-7 text-muted-foreground"
                  aria-label="Assistant options"
                >
                  <MoreVertical className="size-4" />
                </Button>
              </DropdownMenuTrigger>
              <DropdownMenuContent align="end">
                <DropdownMenuItem
                  onSelect={reset}
                  disabled={conversation === 'idle'}
                >
                  <RotateCcw />
                  Start a new conversation
                </DropdownMenuItem>
              </DropdownMenuContent>
            </DropdownMenu>

            {enableExpandCollapse && (
              <Button
                variant="ghost"
                size="icon"
                className="size-7 text-muted-foreground"
                onClick={() => resize(isFullscreen ? 'docked' : 'fullscreen')}
                aria-label={isFullscreen ? 'Collapse assistant' : 'Expand assistant'}
              >
                {isFullscreen ? (
                  <Minimize2 className="size-4" />
                ) : (
                  <Maximize2 className="size-4" />
                )}
              </Button>
            )}

            <Button
              variant="ghost"
              size="icon"
              className="size-7 text-muted-foreground"
              onClick={minimize}
              aria-label="Minimize assistant"
            >
              <Minus className="size-4" />
            </Button>
          </div>
        </header>

        <div className="relative flex-1 overflow-hidden">
          {status === 'error' ? (
            <div className="p-6">
              <Alert variant="destructive" role="alert">
                <AlertCircle />
                <AlertTitle>Assistant unavailable</AlertTitle>
                <AlertDescription>
                  The messaging session could not be started. Try again later,
                  or contact your Salesforce administrator.
                </AlertDescription>
              </Alert>
            </div>
          ) : (
            <>
              {status === 'loading' && <LoadingView />}

              {status === 'ready' && conversation !== 'active' && (
                <WelcomeView
                  welcomeText={welcomeText}
                  inviteHeadline={inviteHeadline}
                  prompts={prompts}
                  aiDisclaimer={aiDisclaimer}
                  isStarting={conversation === 'starting'}
                  onChoose={choose}
                  onCompose={open}
                />
              )}

              {/* Salesforce owns this subtree, so React must not render into it. */}
              <div className="mx-auto size-full max-w-3xl">
                <div ref={hostRef} className="size-full" />
              </div>
            </>
          )}
        </div>
      </div>
    </>,
    getOverlayContainer()
  );
}

interface LauncherProps {
  readonly ref: React.Ref<HTMLButtonElement>;
  readonly hidden: boolean;
  readonly label: string;
  readonly onClick: () => void;
}

function Launcher({ ref, hidden, label, onClick }: LauncherProps) {
  return (
    <button
      ref={ref}
      type="button"
      hidden={hidden}
      onClick={onClick}
      aria-label={`Open ${label}`}
      className="fixed bottom-4 right-4 z-50 flex items-center gap-2.5 rounded-full bg-primary py-3 pl-4 pr-5 text-sm font-semibold text-primary-foreground shadow-lifted transition-transform duration-(--motion-instant) ease-spring hover:scale-105 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary"
    >
      <Bot className="size-5" aria-hidden="true" />
      Ask {label}
    </button>
  );
}

function LoadingView() {
  return (
    <div
      role="status"
      aria-label="Loading the assistant"
      className="absolute inset-0 z-10 space-y-5 bg-card p-6"
    >
      <Skeleton className="mx-auto h-9 w-64" />
      <Skeleton className="mx-auto h-4 w-80" />
      <div className="space-y-3 pt-6">
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
        <Skeleton className="h-12 w-full" />
      </div>
    </div>
  );
}

interface WelcomeViewProps {
  readonly welcomeText: string;
  readonly inviteHeadline: string;
  readonly prompts: readonly AssistantPrompt[];
  readonly aiDisclaimer: string;
  readonly isStarting: boolean;
  readonly onChoose: (prompt: AssistantPrompt) => void;
  readonly onCompose: () => void;
}

function WelcomeView({
  welcomeText,
  inviteHeadline,
  prompts,
  aiDisclaimer,
  isStarting,
  onChoose,
  onCompose,
}: WelcomeViewProps) {
  return (
    <div className="absolute inset-0 z-10 overflow-y-auto bg-linear-to-br from-card via-card to-primary/5">
      <div className="mx-auto flex min-h-full max-w-xl flex-col justify-center px-6 py-10">
        <h3 className="text-center font-serif text-3xl font-bold tracking-tight text-balance sm:text-4xl">
          How can <span className="text-primary">{welcomeText}</span> help?
        </h3>
        <p className="mx-auto mt-3 max-w-md text-center text-sm text-muted-foreground text-balance">
          {inviteHeadline}
        </p>

        <ul className="mt-8 space-y-2.5">
          {prompts.map(prompt => (
            <li key={prompt.label}>
              <button
                type="button"
                disabled={isStarting}
                onClick={() => onChoose(prompt)}
                className="group flex w-full items-center justify-between gap-3 rounded-xl border border-primary/30 bg-card px-4 py-3 text-left text-sm font-semibold text-primary transition-colors duration-(--motion-instant) hover:border-primary hover:bg-primary/5 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
              >
                {prompt.label}
                <ChevronRight
                  aria-hidden="true"
                  className="size-4 shrink-0 transition-transform duration-(--motion-instant) group-hover:translate-x-0.5"
                />
              </button>
            </li>
          ))}
        </ul>

        <button
          type="button"
          disabled={isStarting}
          onClick={() => onCompose()}
          className="mt-4 rounded-lg text-sm font-medium text-muted-foreground underline underline-offset-4 transition-colors duration-(--motion-instant) hover:text-foreground focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-primary disabled:opacity-60"
        >
          {isStarting ? 'Starting…' : 'Or type your own question'}
        </button>

        <p className="mt-10 text-center text-xs text-muted-foreground">
          {aiDisclaimer}
        </p>
      </div>
    </div>
  );
}
