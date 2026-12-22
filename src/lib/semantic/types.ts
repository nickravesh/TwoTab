// =============================================================================
// TwoTab Intelligent Tab Grouping — Semantic Subsystem Types
// =============================================================================

import type { LibraryUndo, Tab, TabGroup, TabGroupColor } from '../storage';

// Re-export core storage primitives for unified semantic imports
export type { Tab, TabGroup, TabGroupColor };

// -----------------------------------------------------------------------------
// Milestone 1: Metadata Normalization & Similarity
// -----------------------------------------------------------------------------

/**
 * Deterministically normalized metadata representation of a single tab.
 */
export interface NormalizedTabMetadata {
  /** Original, unmodified tab reference (strictly preserved for non-destructive storage) */
  rawTab: Tab;
  /** Normalized canonical URL with tracking parameters stripped */
  cleanUrl: string;
  /** Sanitized, boilerplate-free title with fallback resolution */
  cleanTitle: string;
  /** Canonical domain or clean host (e.g. "github.com", "docs.python.org", "chrome://settings") */
  domain: string;
  /** Informative cleaned path tokens and preserved query values */
  pathSegments: string[];
  /** Structured textual prompt for MiniLM embedding generation */
  semanticPrompt: string;
  /** Deterministic 64-bit cyrb53 hex hash string for ephemeral embedding cache lookup */
  hash: string;
  /** Semantic Information Quality score between 0.0 (generic/boilerplate) and 1.0 (highly informative) */
  informativeness?: number;
  /** True if the tab is classified as low-information / platform-dominated */
  isLowInformation?: boolean;
}

/**
 * Configuration options for tab metadata normalization.
 */
export interface NormalizeTabOptions {
  /** If true, unwrap dormant tab URLs recursively. Defaults to true. */
  unwrapDormant?: boolean;
  /** If true, strip tracking and marketing query parameters. Defaults to true. */
  stripTracking?: boolean;
  /** Custom fallback title if title and path are completely empty. */
  fallbackTitle?: string;
  /** Maximum number of path segments to retain in prompt. Defaults to 6. */
  maxPathSegments?: number;
  /** Maximum recursion depth for nested dormant tabs. Defaults to 5. */
  maxDormantDepth?: number;
}

/**
 * Clean domain extraction results.
 */
export interface CleanDomainInfo {
  /** The root domain (e.g. "python.org", "github.com", "bbc.co.uk") */
  rootDomain: string;
  /** The clean hostname without www (e.g. "docs.python.org", "api.github.com") */
  cleanHost: string;
}

/**
 * Result of unwrapping a dormant tab wrapper.
 */
export interface UnwrappedTab {
  url: string;
  title: string;
  cleanUrl: string;
  cleanTitle: string;
}

/**
 * Result of URL sanitization.
 */
export interface SanitizedUrlResult {
  cleanUrl: string;
  queryParams: URLSearchParams;
}

// -----------------------------------------------------------------------------
// Milestone 2: Clustering & Naming Contracts
// -----------------------------------------------------------------------------

export interface ClusterPurityMetrics {
  meanPairwiseSimilarity: number;
  minPairwiseSimilarity: number;
  maxSemanticDistance: number;
  centroidSimilarity: number;
  domainDiversity: number;
}

export interface ClusterGroup {
  id: string;
  name: string;
  color: TabGroupColor;
  tabs: Tab[];
  coherenceScore: number;
  metrics?: ClusterPurityMetrics;
}

/**
 * A tab that fits no topic well enough to be placed automatically, but is
 * close to one: the preview lists it under "Needs a look" with this topic
 * offered. Tabs are identified by URL and title (copies share a suggestion).
 */
export interface TopicSuggestion {
  url: string;
  title: string;
  clusterId: string;
  /** Similarity to the topic's centre, between centred embeddings. */
  score: number;
}

export interface ClusteringResult {
  clusters: ClusterGroup[];
  /** Tabs in no topic. They stay in the collections they are in. */
  ungroupedTabs: Tab[];
  /** Topics offered for some of the ungrouped tabs. */
  suggestions?: TopicSuggestion[];
}

export interface ClusteringOptions {
  similarityThreshold?: number; // Default DEFAULT_SIMILARITY_THRESHOLD (0.20, centred)
  minimumGroupSize?: number;    // Default 3 different tabs
  enableInformationTiering?: boolean; // Default true: low-information tabs are never placed
  deduplicateTabs?: boolean;          // Default true
}

export interface GroupNameOptions {
  clusterCentroid?: Float32Array;
  tabEmbeddings?: Float32Array[];
}

// -----------------------------------------------------------------------------
// Milestone 3: Embedding Provider & Web Worker Contracts
// -----------------------------------------------------------------------------

export type EmbeddingProviderState =
  | 'unavailable'
  | 'downloading'
  | 'loading'
  | 'ready'
  | 'error';

export interface ModelDownloadProgress {
  status: string;
  file?: string;
  loaded?: number;
  total?: number;
  progress?: number;
}

export interface IEmbeddingProvider {
  getState(): EmbeddingProviderState;
  isModelCached(): Promise<boolean>;
  initialize(onProgress?: (progress: ModelDownloadProgress) => void): Promise<void>;
  generateEmbeddings(
    texts: string[],
    onProgress?: (progress: ModelDownloadProgress) => void
  ): Promise<Float32Array[]>;
  terminate(): Promise<void>;
  clearCache(): void;
  getCacheSize(): number;
}

// -----------------------------------------------------------------------------
// Milestone 4: Reorganizer & Storage Safety Contracts
// -----------------------------------------------------------------------------

export interface ReorganizationPlan {
  /** The collections that were scanned, as they were at scan time. */
  originalGroups: TabGroup[];
  /** The groups to create. Tabs not in any of them stay in their collections. */
  proposedGroups: TabGroup[];
}

export interface ReorganizationResult {
  success: boolean;
  /** Reverses exactly this change; pass to undoLibraryChange(). Set on success. */
  undo?: LibraryUndo;
  updatedGroups: TabGroup[];
  /** True when the library changed since the scan and nothing was written. */
  conflict?: boolean;
  error?: string;
}
