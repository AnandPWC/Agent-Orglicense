import { useCallback, useEffect, useRef, useState } from 'react';

/** Options accepted by the client's `launchChat` method. */
interface LaunchChatOptions {
  /** Only honoured when the previous conversation has already ended. */
  shouldStartNewConversation?: boolean;
}

interface EmbeddedMessagingUtilApi {
  launchChat(options?: LaunchChatOptions): Promise<unknown>;
  sendTextMessage(text: string): Promise<unknown>;
}

/**
 * Salesforce Messaging for In-App and Web (MIAW) bootstrap client.
 *
 * Only the members this app uses are declared. The bootstrap owns the DOM it
 * renders into, so nothing here returns React-managed nodes.
 */
interface EmbeddedMessagingBootstrap {
  settings: {
    language?: string;
    /** 'inline' renders into targetElement instead of a floating launcher. */
    displayMode?: 'inline';
    targetElement?: HTMLElement;
    /** Suppresses the client's own title bar so this app can supply one. */
    headerEnabled?: boolean;
    /** Holds the conversation closed until `launchChat` runs. */
    disableInlineAutoLaunch?: boolean;
    devMode?: boolean;
  };
  utilAPI?: EmbeddedMessagingUtilApi;
  userVerificationAPI?: {
    clearSession(shouldClearInMemory?: boolean): Promise<unknown>;
  };
  init(
    orgId: string,
    deploymentName: string,
    siteUrl: string,
    snippetConfig: { scrt2URL: string }
  ): void;
}

declare global {
  interface Window {
    embeddedservice_bootstrap?: EmbeddedMessagingBootstrap;
  }
}

export interface EmbeddedMessagingConfig {
  readonly orgId: string;
  readonly deploymentName: string;
  readonly siteUrl: string;
  readonly scrt2Url: string;
}

const env = import.meta.env;

/** Null until every deployment value is supplied, which keeps the widget hidden. */
export const embeddedMessagingConfig: EmbeddedMessagingConfig | null =
  env.VITE_MIAW_ORG_ID &&
  env.VITE_MIAW_DEPLOYMENT_NAME &&
  env.VITE_MIAW_SITE_URL &&
  env.VITE_MIAW_SCRT2_URL
    ? {
        orgId: env.VITE_MIAW_ORG_ID,
        deploymentName: env.VITE_MIAW_DEPLOYMENT_NAME,
        siteUrl: env.VITE_MIAW_SITE_URL,
        scrt2Url: env.VITE_MIAW_SCRT2_URL,
      }
    : null;

/**
 * The client never reports a failed handshake, so a stalled load is only
 * distinguishable from a slow one by waiting.
 */
const READY_TIMEOUT_MS = 20_000;

/** Bootstrap state is page-global: it can only be loaded and initialized once. */
let startPromise: Promise<void> | null = null;

function loadScript(siteUrl: string): Promise<void> {
  return new Promise((resolve, reject) => {
    const script = document.createElement('script');
    script.src = `${siteUrl}/assets/js/bootstrap.min.js`;
    script.async = true;
    script.addEventListener('load', () => resolve(), { once: true });
    script.addEventListener(
      'error',
      () => reject(new Error(`Could not load ${script.src}`)),
      { once: true }
    );
    document.body.appendChild(script);
  });
}

function whenReady(): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = window.setTimeout(
      () => reject(new Error('Messaging client did not report ready.')),
      READY_TIMEOUT_MS
    );
    window.addEventListener(
      'onEmbeddedMessagingReady',
      () => {
        window.clearTimeout(timer);
        resolve();
      },
      { once: true }
    );
  });
}

/** How long to wait for the conversation before sending a prompt anyway. */
const CONVERSATION_OPEN_TIMEOUT_MS = 10_000;

/** The transcript needs a beat after opening before it accepts a message. */
const CONVERSATION_SETTLE_MS = 600;

/**
 * Resolves once the conversation can accept a programmatic message.
 *
 * `launchChat` resolves as soon as the window is up, which is too early to
 * send: the session is still being established, and a message sent then is
 * dropped without an error. Timing out still resolves, because attempting the
 * send and failing is no worse than never attempting it.
 */
function whenConversationOpened(): Promise<void> {
  return new Promise(resolve => {
    const settle = () => window.setTimeout(resolve, CONVERSATION_SETTLE_MS);
    const timer = window.setTimeout(settle, CONVERSATION_OPEN_TIMEOUT_MS);

    window.addEventListener(
      'onEmbeddedMessagingConversationOpened',
      () => {
        window.clearTimeout(timer);
        settle();
      },
      { once: true }
    );
  });
}

function start(
  config: EmbeddedMessagingConfig,
  target: HTMLElement
): Promise<void> {
  startPromise ??= loadScript(config.siteUrl).then(() => {
    const bootstrap = window.embeddedservice_bootstrap;
    if (!bootstrap) {
      throw new Error('Messaging bootstrap script did not define its global.');
    }

    const ready = whenReady();
    bootstrap.settings.language = 'en_US';
    bootstrap.settings.displayMode = 'inline';
    bootstrap.settings.targetElement = target;
    // This app draws the title bar and the welcome view, so the client renders
    // neither: it supplies only the transcript and the composer.
    bootstrap.settings.headerEnabled = false;
    bootstrap.settings.disableInlineAutoLaunch = true;
    bootstrap.settings.devMode = import.meta.env.DEV;
    bootstrap.init(config.orgId, config.deploymentName, config.siteUrl, {
      scrt2URL: config.scrt2Url,
    });
    return ready;
  });

  return startPromise;
}

export type ClientStatus = 'loading' | 'ready' | 'error';

/**
 * `idle` shows the welcome view; the client renders an empty container until
 * `launchChat` runs, so the two never overlap.
 */
export type ConversationStatus = 'idle' | 'starting' | 'active';

export interface EmbeddedMessaging {
  readonly status: ClientStatus;
  readonly conversation: ConversationStatus;
  /** Opens the conversation, sending `utterance` as the first message if given. */
  readonly open: (utterance?: string) => void;
  /** Abandons the current conversation and returns to the welcome view. */
  readonly reset: () => void;
}

/**
 * Renders the messaging client inline inside `targetRef` and exposes the
 * controls this app's own chrome needs.
 *
 * The bootstrap captures its target element on the single `init` call it
 * allows, so the host container must live in a component that outlives route
 * changes and must never be re-parented — moving it would reload the iframes
 * and drop the conversation.
 */
export function useEmbeddedMessaging(
  targetRef: React.RefObject<HTMLElement | null>
): EmbeddedMessaging {
  const [status, setStatus] = useState<ClientStatus>('loading');
  const [conversation, setConversation] = useState<ConversationStatus>('idle');
  const hasStarted = useRef(false);

  useEffect(() => {
    const target = targetRef.current;
    if (!embeddedMessagingConfig || !target || hasStarted.current) return;
    hasStarted.current = true;

    let isSubscribed = true;
    start(embeddedMessagingConfig, target)
      .then(() => {
        if (isSubscribed) setStatus('ready');
      })
      .catch((error: unknown) => {
        if (isSubscribed) setStatus('error');
        console.error('Embedded messaging failed to start.', error);
      });

    return () => {
      isSubscribed = false;
    };
  }, [targetRef]);

  const open = useCallback((utterance?: string) => {
    const api = window.embeddedservice_bootstrap?.utilAPI;
    if (!api) return;

    setConversation('starting');

    void (async () => {
      try {
        await api.launchChat();
      } catch (error) {
        console.error('Could not open the messaging conversation.', error);
        setConversation('idle');
        return;
      }

      setConversation('active');

      if (utterance === undefined) return;
      try {
        await whenConversationOpened();
        await api.sendTextMessage(utterance);
      } catch (error) {
        // The composer is open either way, so the visitor can still type it.
        console.error('Could not send the suggested prompt.', error);
      }
    })();
  }, []);

  const reset = useCallback(() => {
    setConversation('idle');

    void (async () => {
      try {
        await window.embeddedservice_bootstrap?.userVerificationAPI?.clearSession(
          true
        );
      } catch (error) {
        // Worst case the next launch resumes the old thread rather than
        // starting a fresh one, which is recoverable without a reload.
        console.error('Could not clear the previous conversation.', error);
      }
    })();
  }, []);

  return { status, conversation, open, reset };
}
