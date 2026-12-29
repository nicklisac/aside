export type SelectorKey =
  | 'scrollContainer'
  | 'turnContainer'
  | 'userQuery'
  | 'userQueryText'
  | 'modelResponse'
  | 'modelResponseContent'
  | 'composer'
  | 'sendButton'
  | 'stopButton'
  | 'errorBanner'
  | 'editPromptButton';

export type SelectorOverrides = Partial<Record<SelectorKey, string[]>>;

export interface TextQuoteSelector {
  /** Index among visible (non-hidden) model-response turns. */
  sourceTurnIndex: number;
  exact: string;
  /** Up to 32 chars immediately preceding the selection. */
  prefix: string;
  /** Up to 32 chars immediately following the selection. */
  suffix: string;
}

export interface InlineMessage {
  id: string;
  role: 'user' | 'model';
  /** Clean text (used for user prompts or plain-text fallback). */
  text?: string;
  /** Sanitized HTML (used for mirrored Gemini responses). */
  html?: string;
  streaming?: boolean;
  stopped?: boolean;
  error?: string;
  createdAt: number;
}

export interface InlineThreadRecord {
  id: string;
  anchor: TextQuoteSelector;
  quoteExcerpt?: string;
  createdAt: number;
  /** Persisted Q&A so thread history survives refresh without DOM turns. */
  messages?: InlineMessage[];
}

export interface InlineThread {
  id: string;
  anchor: TextQuoteSelector | null;
  quoteExcerpt: string;
  createdAt: number;
  messages: InlineMessage[];
  unanchored: boolean;
}

export type FontSizePreference = 'small' | 'medium' | 'large' | 'xlarge';
export type ThemePreference = 'auto' | 'light' | 'dark';
export type CardWidthPreference = 'compact' | 'wide';

export interface DisplaySettings {
  fontSize: FontSizePreference;
  theme: ThemePreference;
  cardWidth: CardWidthPreference;
  /** User-dragged card size; overrides cardWidth when set. */
  customSize: { width: number; height: number } | null;
}

export interface ExtensionSettings extends DisplaySettings {
  enabled: boolean;
  revealHiddenTurns: boolean;
  asideInstruction: string;
  selectorOverrides: SelectorOverrides;
}

export interface ChatStorageEntry {
  updatedAt: number;
  threads: Record<string, InlineThreadRecord>;
  /** Tombstones: thread IDs the user deleted, so hydration won't resurrect them from DOM turns. */
  deleted?: string[];
}

export interface StorageSchema {
  settings: ExtensionSettings;
  chats: Record<string, ChatStorageEntry>;
}

export interface HealthStatus {
  ok: boolean;
  checkedAt: number;
  url: string;
  missing: SelectorKey[];
  details: Partial<Record<SelectorKey, boolean>>;
}

export interface SendQuestionParams {
  threadId: string;
  quoteExcerpt?: string;
  question: string;
  isFollowUp: boolean;
  asideInstruction?: string;
  onStreamHtml: (sanitizedHtml: string) => void;
  onComplete: (finalHtml: string) => void;
  onError: (err: Error) => void;
}

export interface InlineTransport {
  isBusy(): boolean;
  sendQuestion(params: SendQuestionParams): Promise<void>;
  abortActive(): void;
}

export type PopupMessage =
  | { type: 'ASIDE_GET_STATUS' }
  | { type: 'ASIDE_SETTINGS_UPDATED' };

export interface StatusResponse {
  health: HealthStatus;
  chatId: string | null;
  threadCount: number;
  unanchoredCount: number;
  busy: boolean;
}
