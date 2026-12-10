// =============================================================================
// TwoTab Intelligent Tab Grouping — Topic names from distinctive keywords
// =============================================================================
// A broad topic rarely has one phrase shared by all its tabs, so it is named
// after the words that are most typical of it compared with the rest of the
// selection (class-based TF-IDF): frequent in the topic, rare elsewhere.
//
// - Words are lower-cased and lightly stemmed ("funds" and "fund" count once);
//   the most common original spelling is shown ("CSS", "macOS").
// - A two-word phrase replaces its best word when nearly as frequent
//   ("Board Game", "Language Models").
// - A second word is added ("Tokyo & Japan") only when it is as common.
// - Stop words and generic web words are ignored, and so are site names: a
//   word every tab of the topic has in its own host ("Bertina" on
//   search.bertina.ir), though not "Python" when other sites mention it too.
// Returns null when no word is shared widely enough; the caller then falls
// back to the phrase-based namer.
// =============================================================================

const STOPWORDS = new Set(
  (
    // English
    'a an the and or of for to in on at by with from as is are was were be been it its this that these those ' +
    'your you my our we how what why when where which who vs versus via about into over under than then not no ' +
    'yes can do does did will would should could just more most best top new free online official home page site ' +
    'guide guides review reviews tutorial tutorials step tips explained introduction complete beginner beginners ' +
    'ultimate simple easy part full video videos watch search result results google bing youtube reddit github ' +
    'release releases download downloads com www http https org net html amp untitled login sign app apps ' +
    // Spanish, German, French: function words and generic how-to words
    'de la el los las y en para con por un una del al le les des et du der die das und mit für zu ein eine im am wie ' +
    'cómo como qué que paso gratis mejor mejores sobre más ' +
    'richtig man was ist sind nicht auch oder aber tipps anleitung einfach ' +
    'comment pour avec dans sur une gratuit meilleur ' +
    // Persian: conjunctions and generic shop / site words
    'و در به از که این با را برای تا یا آن یک های ها می هم بر ' +
    'دانلود خرید قیمت آموزش رایگان بهترین سایت جستجو جستجوی مدل اینچی فروشگاه صفحه اصلی مناسب اصل ' +
    'اورجینال ارسال نسخه جدید محصولات'
  ).split(/\s+/)
);

const PERSIAN = /[؀-ۿ]/;
const WORD = /[A-Za-zÀ-ɏ][A-Za-z0-9À-ɏ+#'-]*|[؀-ۿ‌]+/g;

export function stem(word: string): string {
  if (PERSIAN.test(word) || word.length <= 4) return word;
  if (word.endsWith('ies') && word.length - 3 >= 4) return `${word.slice(0, -3)}y`;
  if (word.endsWith('ing') && word.length - 3 >= 4) return word.slice(0, -3);
  if (/(ch|sh|x|ss)es$/.test(word) && word.length - 2 >= 4) return word.slice(0, -2);
  if (word.endsWith('s') && !word.endsWith('ss') && word.length - 1 >= 4) return word.slice(0, -1);
  return word;
}

/**
 * Terms of one tab: stemmed key → original spelling, and whether the term is
 * part of the tab's own host name. Keys with a space are phrases.
 */
export type TabTerms = Map<string, { surface: string; inHost: boolean }>;

/** Words and adjacent word pairs of a title, without stop words. */
export function extractTabTerms(title: string, host: string): TabTerms {
  const hostLower = (host || '').toLowerCase();
  const tokens: Array<{ key: string; surface: string; inHost: boolean } | null> = [];
  for (const raw of (title || '').match(WORD) ?? []) {
    const surface = raw.replace(/^[-'‌]+|[-'‌]+$/g, '');
    const lower = surface.toLowerCase();
    if (!surface || (!PERSIAN.test(surface) && surface.length < 3) || /^\d+$/.test(surface) || STOPWORDS.has(lower)) {
      tokens.push(null);
      continue;
    }
    tokens.push({ key: stem(lower), surface, inHost: !PERSIAN.test(lower) && hostLower.includes(lower) });
  }
  const terms: TabTerms = new Map();
  tokens.forEach((t, i) => {
    if (!t) return;
    if (!terms.has(t.key)) terms.set(t.key, { surface: t.surface, inHost: t.inHost });
    const next = tokens[i + 1];
    if (next) {
      const key = `${t.key} ${next.key}`;
      if (!terms.has(key)) terms.set(key, { surface: `${t.surface} ${next.surface}`, inHost: t.inHost && next.inHost });
    }
  });
  return terms;
}

function display(spellings: Map<string, number>): string {
  let best = '';
  let count = -1;
  for (const [s, c] of spellings) {
    if (c > count || (c === count && s < best)) {
      best = s;
      count = c;
    }
  }
  // Capitalise words written in lower case; keep "CSS", "macOS", "iPhone".
  return best
    .split(' ')
    .map((w) => (w === w.toLowerCase() && !PERSIAN.test(w) ? w.charAt(0).toUpperCase() + w.slice(1) : w))
    .join(' ');
}

/** A keyword name, and the share of the topic's tabs that use its main term. */
export interface KeywordName {
  name: string;
  share: number;
}

/**
 * Names each topic (a list of indices into `tabs`) after its most distinctive
 * keywords among all of `tabs`. Null when none is shared widely enough.
 */
export function nameTopicsByKeywords(tabs: TabTerms[], topics: number[][]): Array<string | null> {
  return keywordNames(tabs, topics).map((k) => k?.name ?? null);
}

/** As nameTopicsByKeywords, with how widely each name is shared. */
export function keywordNames(tabs: TabTerms[], topics: number[][]): Array<KeywordName | null> {
  const n = tabs.length;
  const df = new Map<string, number>();
  for (const terms of tabs) for (const key of terms.keys()) df.set(key, (df.get(key) ?? 0) + 1);

  return topics.map((members) => {
    const size = members.length;
    const topicDf = new Map<string, number>();
    const outsideHost = new Set<string>(); // terms some tab uses outside its own site name
    const spellings = new Map<string, Map<string, number>>();
    for (const i of members) {
      for (const [key, { surface, inHost }] of tabs[i]) {
        topicDf.set(key, (topicDf.get(key) ?? 0) + 1);
        if (!inHost) outsideHost.add(key);
        let s = spellings.get(key);
        if (!s) spellings.set(key, (s = new Map()));
        s.set(surface, (s.get(surface) ?? 0) + 1);
      }
    }
    const score = (key: string) => ((topicDf.get(key) ?? 0) / size) * Math.log(1 + n / (df.get(key) ?? 1));
    const shared = (key: string, share: number) => {
      const c = topicDf.get(key) ?? 0;
      return c >= 2 && c >= share * size && outsideHost.has(key);
    };

    const words = [...topicDf.keys()]
      .filter((k) => !k.includes(' ') && shared(k, 0.2))
      .sort((a, b) => score(b) - score(a) || (a < b ? -1 : 1));
    if (words.length === 0) return null;
    const first = words[0];

    // A phrase containing the best word, when nearly as frequent.
    const firstCount = topicDf.get(first) ?? 0;
    const phrases = [...topicDf.keys()]
      .filter((k) => k.includes(' ') && k.split(' ').includes(first) && (topicDf.get(k) ?? 0) >= Math.max(2, 0.7 * firstCount))
      .sort((a, b) => (topicDf.get(b) ?? 0) - (topicDf.get(a) ?? 0) || score(b) - score(a) || (a < b ? -1 : 1));
    const label = phrases[0] ?? first;

    const labelWords = label.split(' ');
    const second = words
      .slice(1)
      .find((k) => !labelWords.includes(k) && shared(k, 0.3) && score(k) >= 0.6 * score(first));

    const name = display(spellings.get(label)!);
    return {
      name: second ? `${name} & ${display(spellings.get(second)!)}` : name,
      share: (topicDf.get(label) ?? 0) / size,
    };
  });
}
