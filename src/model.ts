export type Device = { serial: string; status: string; model: string };
type FinishDropRates = Partial<Record<'base' | 'shine' | 'shinePlus', number>>;
export type PackDropRates = Record<string, {
  cards: Record<string, Record<string, number>>;
  standard: FinishDropRates;
  withShinePlus: FinishDropRates;
}>;
export type Catalog = { count: number; officialCount: number; updatedAt: string | null; dropRates?: PackDropRates };
export type Card = {
  id: string; name: string; rarity: string; pack: string; quantity: number; entries: number;
  source: 'official' | 'import' | 'ocr';
};
export type Item = {
  index: number; id?: string; rarity?: string; quantity: number | null; reason?: string;
  detail?: string | null; list?: string; analyzed?: boolean; excluded?: boolean;
  x?: number; y?: number; reviewed?: boolean; printingId?: string | null;
};
export type Scan = {
  id: string; createdAt: string; mode: 'device' | 'import' | 'manual'; pages: number;
  manualQuantities?: Record<string, number>;
  captureComplete: boolean; stitched?: string; mosaicLayoutVersion?: number; captureFrames?: { file: string; offset: number }[]; warning?: string; items: Item[]; cards: Card[];
};
export type CollectionState = { scan: Scan | null; resetAt: string; version?: string; cloudBase?: string };
export type Progress = { label: string; detail: string };
export type Evidence = { url: string; x: number | null; y: number | null };
export type Color = 'Red' | 'Blue' | 'Yellow' | 'Green' | 'Black' | 'Purple' | 'White';
export type CodexStatus = { status: 'unknown' | 'disconnected' | 'waiting' | 'connected' | 'error'; message: string };
export type CodexModel = { id: string; name: string; efforts: string[]; defaultEffort: string; isDefault: boolean };
export type CodexChoice = { model: string; effort: string };
export type CodexAdviceStage = 'preparing' | 'connecting' | 'comparing' | 'saving';
export type CodexAdviceProgress = { requestId: string; stage: CodexAdviceStage };
export type Advice = { deckId: string; note: string };
export type CardEffectSection = { label: string; text: string };
export type Art = { url: string; credit: string; alternate?: Art; gameEffects?: CardEffectSection[] };
export type ProductSource = {
  id: string; name: string; kind: 'booster' | 'starter' | 'entry'; url: string; image: string | null;
  segment?: number; gems?: number; copies?: number; compositionUrl?: string; remainingCopies?: number;
};
export type DeckCard = {
  id: string; name: string; image: Art | null; colors: Color[]; type: string; level: number | null; traits?: string[];
  rarity: string | null; unitCP: number | null; sources: ProductSource[];
};
export type DeckLine = {
  card: DeckCard; need: number; owned: number; missing: number; egg: boolean; core: boolean;
  substitutes: { card: DeckCard; count: number; efficiency?: number; basis: string[] }[];
};
export type MetaStanding = { id: string; score: number | null; tier: number | null; groups: number; masters: number; observations: { source: string; value: number }[] };
export type DeckPlan = {
  id: string; name: string; colors: Color[]; tier: number | null; style: string; url: string; guide: string | null; masterUrl?: string;
  combined?: boolean; consensusScore?: number; linesTier?: number | null;
  masterSample?: { url: string; overlap: number } | null;
  game8Tier?: number | null; tierUrl?: string; recipeCheck?: 'match' | 'different' | null;
  hero?: DeckCard; lines: DeckLine[]; mainMissing: number; eggs: number; missingEggs: number; coreMissing: number;
  replaceable: number; cost: { cp: number; unknown: number }; adaptedCost: { cp: number; unknown: number };
  sources: (ProductSource & { missingCards: number; missingCopies: number; remainingCopies: number })[];
};
export type DeckView = {
  scanId: string | null; incomplete: boolean; publicTierAt?: string; publishedAt: string | null; fetchedAt: string;
  standings?: MetaStanding[]; checkedSources?: string[]; savedReportDates?: Record<string, string>; recipeFetchedAt?: string;
  decks: DeckPlan[]; sources: { meta: string; cards: string; crafting: string; official: string };
  codexAnalysis?: { key: string; recommendations: Advice[] };
};

export type TierStandingsSnapshot = Pick<DeckView, 'standings' | 'checkedSources' | 'savedReportDates' | 'fetchedAt' | 'publicTierAt'> & {
  version: number;
};

export type Scanner = {
  platform: string;
  setTitleBarTheme?(dark: boolean): Promise<void>;
  decks(color: Color | ''): Promise<DeckView>;
  usePublicTier?(payload: string): Promise<boolean>;
  openDeckSource(url: string): Promise<void>;
  codexStatus(): Promise<CodexStatus>;
  codexReviewScan?(scanId: string, choice: CodexChoice): Promise<{ scan: Scan; error?: string }>;
  codexModels?(): Promise<CodexModel[]>;
  codexLogin(): Promise<CodexStatus>;
  codexCancelLogin(): Promise<CodexStatus>;
  codexLogout(): Promise<CodexStatus>;
  onCodexChange(callback: (status: CodexStatus) => void): () => void;
  codexAdvice(color: Color | '', choice: CodexChoice, key: string, preference?: string, requestId?: string): Promise<Advice[]>;
  onCodexAdviceProgress?(callback: (progress: CodexAdviceProgress) => void): () => void;
  codexStop(): Promise<void>;
  initial(): Promise<{ catalog: Catalog; result: Scan | null }>;
  cloudAvailable?(): Promise<boolean>;
  cloudLogin?(): Promise<string | { idToken?: string; accessToken?: string }>;
  cloudCancelLogin?(): Promise<void>;
  cloudUseCollection?(key: string): Promise<CollectionState>;
  cloudReadCollection?(key: string): Promise<CollectionState>;
  cloudChangeCollection?(key: string, expected: CollectionState, update: Partial<CollectionState>): Promise<CollectionState | null>;
  openBackupWebsite?(): Promise<void>;
  resetScan(id: string | null): Promise<void>;
  devices(): Promise<Device[]>;
  webUsb?: {
    supported: boolean;
    request(): Promise<Device | null>;
    reconnect(serial: string): Promise<void>;
    disconnect(): Promise<void>;
    onChange(callback: () => void): () => void;
    hasDraft(): Promise<boolean>;
    hasCapture(id: string): Promise<boolean>;
  };
  savedCardArt?(ids: string[]): Promise<Record<string, Art>>;
  savedCardEffects?(): Promise<Record<string, CardEffectSection[]>>;
  launch(serial: string): Promise<void>;
  refreshCatalog(): Promise<Catalog>;
  importCatalog(): Promise<Catalog | null>;
  scan(serial: string, confirmDetails?: boolean): Promise<Scan>;
  importImages(): Promise<Scan | null>;
  retry(): Promise<Scan | null>;
  confirmSavedList(serial: string): Promise<Scan | null>;
  cancel(): Promise<void>;
  evidence(index: number): Promise<Evidence | null>;
  identifyPrintings?(scanId: string, cardId: string): Promise<Record<number, string>>;
  review(index: number, patch: { id: string; quantity: number; excluded: boolean; printingId?: string | null }, scanId?: string): Promise<Scan>;
  setCardQuantity(scanId: string | null, cardId: string, quantity: number): Promise<Scan>;
  openCaptures(): Promise<void>;
  openStitched(): Promise<void>;
  export(format: 'csv' | 'json', fallbackToDevice?: boolean): Promise<boolean>;
  importCollection?(text: string, previous: Scan | null): Promise<Scan>;
  onProgress(callback: (progress: Progress) => void): () => void;
};

declare global {
  interface Window { scanner: Scanner }
}
