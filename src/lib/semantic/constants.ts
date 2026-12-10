// =============================================================================
// TwoTab Intelligent Tab Grouping — Semantic Constants
// =============================================================================

/** The embedding model, shared by the worker and the page. */
export const MODEL_ID = 'Xenova/all-MiniLM-L6-v2';
/**
 * 8-bit quantised weights (`onnx/model_quantized.onnx`, about 23 MB) instead
 * of the 90 MB fp32 file: a quarter of the download and memory. On a real
 * 1,679-tab export the q8 vectors have cosine 0.995 to the fp32 ones and the
 * groups agree on about 90% of tab pairs (`npm run eval`; see
 * docs/semantic_grouping.md).
 */
export const MODEL_DTYPE = 'q8';
/** The weights file the page checks for before skipping consent. */
export const MODEL_WEIGHTS_FILE = 'onnx/model_quantized.onnx';
/** Weights of earlier versions (fp32), removed once the new model is in use. */
export const LEGACY_MODEL_WEIGHTS_FILE = 'onnx/model.onnx';
/** Shown wherever the download is described. */
export const MODEL_DOWNLOAD_SIZE_LABEL = '~23 MB';

/**
 * Universal marketing, telemetry, affiliate, and session query parameter blocklist.
 * 106 exact keys (plus prefix rules) covering major ad networks, tracking platforms, social media,
 * email CRM systems, affiliate tracking, and e-commerce telemetry.
 */
export const EXTENDED_TRACKING_PARAMS: ReadonlySet<string> = new Set([
  // Google Analytics & Google Ads
  'utm_source', 'utm_medium', 'utm_campaign', 'utm_term', 'utm_content',
  'utm_id', 'utm_name', 'utm_reader', 'utm_place', 'utm_pubreferrer', 'utm_swu',
  'gclid', 'gclsrc', 'gbraid', 'wbraid', 'gad_source', 'dclid',
  '_ga', '_gl',

  // Meta (Facebook, Instagram, Threads)
  'fbclid', 'igshid', 'fblid',
  'fb_action_ids', 'fb_action_types', 'fb_source', 'fb_ref',
  'action_object_map', 'action_type_map', 'action_ref_map',

  // Twitter / X
  'twclid',

  // Microsoft Advertising, Bing & LinkedIn
  'msclkid', 'cvid',
  'li_fat_id', 'lipi', 'trk', 'trkcampaign',

  // TikTok, Pinterest & Social Media
  'ttclid', '_r',
  'epik', 'pp',

  // Yandex & Yahoo
  'yclid', 'ymclid', '_openstat',

  // Email / CRM / Marketing Automation (Mailchimp, HubSpot, Marketo, Klaviyo, etc.)
  'mc_cid', 'mc_eid',
  '_hsenc', '_hsmi', 'hsctatracking',
  'mkt_tok',
  'vero_id', 'vero_conv',
  '_kx', 'kl_campaign_id', 'kl_eid',
  'cm_mmc', 'cm_ven',
  '__s',
  'pi_campaign_id', 'pi_recipient_id',
  'vgo_ee',

  // Affiliate & Ad Networks (Impact, Rakuten, CJ, ShareASale, etc.)
  'wickedid', 'zanpid',
  'irclickid', 'irgwc',
  'ranmid', 'raneaid', 'ransiteid',
  'sscid',
  'ad_id', 'adset_id', 'campaign_id', 'click_id', 'clickid', 'afftrack',
  'aff_id',

  // Generic Telemetry & Referrer Trackers
  'session_id', 'tracking_code', 'tracking_id', 'visitor_id',
  'ref', 'ref_src', 'ref_url', 'source', 'campaign', 'sharing', 'recipient',
  's_kwcid', 'ef_id',
  'sc_campaign', 'sc_channel', 'sc_content', 'sc_medium', 'sc_outcome',

  // Media / Streaming Trackers (YouTube, Spotify, etc.)
  'si', 'feature',

  // E-Commerce Search & Click Noise (Amazon, eBay, etc.)
  'qid', 'sprefix', 'crid', 'sr', 'dib', 'dib_tag', 'th', 'psc',
  '_trksid', '_trkparms', 'epid',
]);

/**
 * Common prefixes for bulk tracking parameter matching.
 */
export const TRACKING_PARAM_PREFIX_REGEX = /^(utm_|hsa_|pk_|mtm_|matomo_|piwik_|at_|aff_|_hs|_ga)/i;

/**
 * Critical functional parameters that must NEVER be stripped, even if matching a broad rule.
 */
export const FUNCTIONAL_PARAMS_SAFELIST: ReadonlySet<string> = new Set([
  'q', 'query', 'search', 'text',
  'p', 'page', 'page_number', 'offset', 'start',
  'id', 'article_id', 'post_id', 'item_id',
  'v', 't',
  'tab', 'section', 'view', 'mode',
  'hl', 'lang', 'locale',
  'tag', 'tags', 'category', 'topic',
  'sort', 'order', 'filter',
]);

/**
 * Semantic query parameters that capture meaningful search or topic intents.
 * These are preserved and synthesized into path segments when present.
 */
export const SEMANTIC_QUERY_PARAMS: ReadonlySet<string> = new Set([
  'q',
  'query',
  'search',
  'search_query',
  'keyword',
  'keywords',
  'term',
  'topic',
  'tag',
  'tags',
  'category',
  'tab',
  'view',
]);

// -----------------------------------------------------------------------------
// Numerical & Mathematical Vector Constants
// -----------------------------------------------------------------------------

/** Expected dimension of Xenova/all-MiniLM-L6-v2 embeddings */
export const EXPECTED_EMBEDDING_DIM = 384;

/** Mathematical epsilon for zero-vector detection and safe division */
export const SIMILARITY_EPSILON = 1e-12;

/** Floating-point tolerance for L2 unit norm checks */
export const NORMALIZATION_TOLERANCE = 1e-3;

/**
 * Topic threshold: the average-linkage similarity, between centred
 * embeddings, at which two groups of tabs still count as one topic.
 * Calibrated on the labelled sample library (`npm run eval`).
 */
export const DEFAULT_SIMILARITY_THRESHOLD = 0.2;

/** The Broad / Balanced / Focused choices in the preview. */
export const GRANULARITY_LEVELS = [
  { id: 'broad', label: 'Broad', description: 'Fewer, wider groups', threshold: 0.15 },
  { id: 'balanced', label: 'Balanced', description: 'The default size of group', threshold: 0.2 },
  { id: 'focused', label: 'Focused', description: 'More, narrower groups', threshold: 0.25 },
] as const;

/** A topic needs at least this many different tabs. */
export const DEFAULT_MINIMUM_GROUP_SIZE = 3;

/**
 * How many tabs' worth of weight the reference mean gets when embeddings are
 * centred. Large selections are centred on their own mean; small ones mostly
 * on the reference, so one window about a single topic still groups.
 */
export const CENTRING_PRIOR_WEIGHT = 80;

/**
 * Up to this many different tabs, clustering keeps every pair's similarity
 * (about 50 MB at this size). Above it, it keeps one summed vector per group
 * instead: the same groups, with memory that grows only with the tab count.
 */
export const PAIR_MATRIX_MAX_TABS = 5000;

/**
 * From this many tabs, the collection picker says that a run can take
 * several minutes. There is no upper limit.
 */
export const LARGE_GROUPING_SELECTION = 1000;

/** Maximum length of the synthesized semantic text prompt in characters */
export const MAX_SEMANTIC_PROMPT_LENGTH = 512;

/** Maximum number of path segments extracted from a URL */
export const MAX_PATH_SEGMENTS = 6;

/** Maximum recursion depth for nested dormant tab wrappers */
export const MAX_DORMANT_UNWRAP_DEPTH = 5;
