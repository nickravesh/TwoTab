// The demo library shown in the README visuals: one believable person's tabs.
// Every URL is only ever opened against a local stub (see browser.mjs), so
// nothing here is fetched except each domain's favicon, once, into a cache.

const DAY = 864e5;

/** [title, url] pairs, grouped by what the person was doing. */
export const TABS = {
  kyoto: [
    ['Philosopher’s Path walking guide', 'https://www.japan-guide.com/e/e3906.html'],
    ['Ryokan in Higashiyama with a garden view', 'https://www.booking.com/searchresults.html?ss=Higashiyama'],
    ['JR Pass: is it worth it for Kyoto and Osaka?', 'https://www.japan-guide.com/railpass/'],
    ['Fushimi Inari at dawn, without the crowds', 'https://www.japan-guide.com/e/e3915.html'],
    ['Nishiki Market: what to eat', 'https://www.timeout.com/kyoto/shopping/nishiki-market'],
    ['Arashiyama Bamboo Grove', 'https://en.wikipedia.org/wiki/Arashiyama'],
    ['Kyoto cherry blossom forecast', 'https://www.japan-guide.com/sakura/'],
  ],
  type: [
    ['Butterick’s Practical Typography', 'https://practicaltypography.com/'],
    ['Inter typeface family', 'https://rsms.me/inter/'],
    ['Fluid type scale calculator', 'https://utopia.fyi/type/calculator/'],
    ['font-optical-sizing - CSS', 'https://developer.mozilla.org/en-US/docs/Web/CSS/font-optical-sizing'],
    ['Browse fonts - Google Fonts', 'https://fonts.google.com/'],
    ['Typography - Material Design 3', 'https://m3.material.io/styles/typography/overview'],
  ],
  rust: [
    ['The Rust Programming Language', 'https://doc.rust-lang.org/book/'],
    ['Asynchronous Programming in Rust', 'https://rust-lang.github.io/async-book/'],
    ['Tutorial | Tokio', 'https://tokio.rs/tokio/tutorial'],
    ['Pin and suffering', 'https://fasterthanli.me/articles/pin-and-suffering'],
    ['tokio-rs/tokio: A runtime for writing reliable asynchronous applications', 'https://github.com/tokio-rs/tokio'],
    ['serde - Rust', 'https://docs.rs/serde/latest/serde/'],
    ['tokio::sync::Mutex - Rust', 'https://docs.rs/tokio/latest/tokio/sync/struct.Mutex.html'],
    ['How do I share a Mutex between threads?', 'https://stackoverflow.com/questions/60996488'],
  ],
  review: [
    ['Dashboard v3 – Figma', 'https://www.figma.com/design/k3J9/Dashboard-v3'],
    ['Design cycle 12 · Linear', 'https://linear.app/acme/cycle/12'],
    ['Review notes – Notion', 'https://www.notion.so/acme/Review-notes-4b2f'],
    ['Motion - Material Design 3', 'https://m3.material.io/styles/motion/overview'],
    ['Layout | Apple Developer Documentation', 'https://developer.apple.com/design/human-interface-guidelines/layout'],
    ['Laws of UX', 'https://lawsofux.com/'],
    ['Dribbble - Dashboard explorations', 'https://dribbble.com/search/dashboard'],
  ],
  sourdough: [
    ['Beginner’s Sourdough Bread', 'https://www.theperfectloaf.com/beginners-sourdough-bread/'],
    ['Sourdough Starter recipe', 'https://www.kingarthurbaking.com/recipes/sourdough-starter-recipe'],
    ['Baker’s percentage, explained', 'https://www.seriouseats.com/bakers-percentage'],
    ['r/Sourdough', 'https://www.reddit.com/r/Sourdough/'],
  ],
  studio: [
    ['Audio interfaces | Sweetwater', 'https://www.sweetwater.com/c1002--Audio_Interfaces'],
    ['DIY acoustic panels that actually work', 'https://www.reddit.com/r/audioengineering/'],
    ['Learning Music (Beta) | Ableton', 'https://learningmusic.ableton.com/'],
    ['Home studio tour - YouTube', 'https://www.youtube.com/watch?v=2Vv-BfVoq4g'],
    ['Synth patches for focus · Spotify', 'https://open.spotify.com/playlist/37i9dQZF1DX0SM0LYsmbMT'],
  ],
  reading: [
    ['How to Do Great Work', 'https://paulgraham.com/greatwork.html'],
    ['Local-first software', 'https://www.inkandswitch.com/local-first/'],
    ['Inventing on Principle', 'https://worrydream.com/'],
    ['A brief history of digital gardens', 'https://maggieappleton.com/garden-history'],
    ['An app can be a home-cooked meal', 'https://www.robinsloan.com/notes/home-cooked-app/'],
    ['The Bauhaus - Wikipedia', 'https://en.wikipedia.org/wiki/Bauhaus'],
  ],
  apartment: [
    ['2 bed near the park | Zillow', 'https://www.zillow.com/homedetails/2-bed-near-park/'],
    ['Saved listings | StreetEasy', 'https://streeteasy.com/saved'],
    ['Moving checklist – Notion', 'https://www.notion.so/acme/Moving-checklist-91c0'],
    ['Renters insurance, honestly compared', 'https://www.reddit.com/r/personalfinance/'],
  ],
  // An unsorted window: what Save Window catches on a busy afternoon.
  window: [
    ['Hacker News', 'https://news.ycombinator.com/'],
    ['Show HN: A tiny embedded database', 'https://news.ycombinator.com/item?id=41234567'],
    ['The Verge', 'https://www.theverge.com/'],
    ['View Transition API - Web APIs', 'https://developer.mozilla.org/en-US/docs/Web/API/View_Transition_API'],
    ['clip-path | CSS-Tricks', 'https://css-tricks.com/almanac/properties/c/clip-path/'],
    ['Smooth transitions with the View Transition API', 'https://developer.chrome.com/docs/web-platform/view-transitions'],
    ['React Compiler – React', 'https://react.dev/learn/react-compiler'],
    ['Tailwind CSS v4', 'https://tailwindcss.com/blog/tailwindcss-v4'],
    ['vercel/next.js', 'https://github.com/vercel/next.js'],
    ['Stripe Press', 'https://press.stripe.com/'],
    ['Are.na / Interfaces', 'https://www.are.na/'],
    ['The Arc of a Scythe | Goodreads', 'https://www.goodreads.com/series/192821'],
    ['Ryokan etiquette for first-timers', 'https://www.japan-guide.com/e/e2028.html'],
    ['Kyoto weather in April', 'https://www.timeout.com/kyoto/things-to-do/kyoto-in-april'],
    ['Tokio select! macro', 'https://docs.rs/tokio/latest/tokio/macro.select.html'],
    ['Rust by Example', 'https://doc.rust-lang.org/rust-by-example/'],
    ['Open-crumb sourdough troubleshooting', 'https://www.theperfectloaf.com/guides/'],
    ['Variable fonts guide', 'https://web.dev/articles/variable-fonts'],
    ['Wikipedia - Wabi-sabi', 'https://en.wikipedia.org/wiki/Wabi-sabi'],
    ['Gift ideas for bakers | Etsy', 'https://www.etsy.com/market/gifts_for_bakers'],
    ['Lo-fi beats to tidy tabs to - YouTube', 'https://www.youtube.com/watch?v=jfKfPfyJRdk'],
    ['Linear changelog', 'https://linear.app/changelog'],
    ['Figma Config talks', 'https://www.figma.com/config/'],
    ['Notion templates for travel', 'https://www.notion.so/templates/category/travel'],
    ['Inter Display', 'https://rsms.me/inter/#display'],
    ['Pick a ryokan with an onsen', 'https://www.booking.com/ryokans/kyoto'],
    ['Spring Kyoto playlist · Spotify', 'https://open.spotify.com/playlist/kyoto-spring'],
    ['Linear method', 'https://linear.app/method'],
    ['Tokio vs async-std in 2026', 'https://www.reddit.com/r/rust/'],
    ['Dribbble - Onboarding flows', 'https://dribbble.com/search/onboarding'],
    ['How to Do Great Work, part two', 'https://paulgraham.com/'],
    ['Stack Overflow - CSS clip-path circle animation', 'https://stackoverflow.com/questions/31932427'],
  ],
  // Two unsorted windows for the Intelligent Grouping scene: five topics,
  // interleaved the way a real afternoon of browsing leaves them.
  unsortedA: [
    ['Kyoto in spring: a first-timer’s itinerary', 'https://www.japan-guide.com/e/e2158_kyoto.html'],
    ['Async fn in traits, explained', 'https://rust-lang.github.io/async-book/07_workarounds/05_async_in_traits.html'],
    ['Overnight cold-retard sourdough schedule', 'https://www.theperfectloaf.com/guides/sourdough-schedule/'],
    ['Line length - Butterick’s Practical Typography', 'https://practicaltypography.com/line-length.html'],
    ['Best budget audio interfaces for home recording', 'https://www.sweetwater.com/insync/best-audio-interfaces/'],
    ['Osaka day trip from Kyoto by train', 'https://www.japan-guide.com/e/e4000.html'],
    ['tokio::spawn - Rust', 'https://docs.rs/tokio/latest/tokio/task/fn.spawn.html'],
    ['Whole wheat sourdough bread recipe', 'https://www.kingarthurbaking.com/recipes/whole-wheat-sourdough-bread-recipe'],
    ['Variable font axes: weight, width and optical size', 'https://web.dev/articles/variable-fonts#axes'],
    ['Gion and Higashiyama walking tour', 'https://www.timeout.com/kyoto/things-to-do/gion-walking-tour'],
    ['Rust error handling with Result and the ? operator', 'https://doc.rust-lang.org/book/ch09-02-recoverable-errors-with-result.html'],
    ['Sourdough starter not rising? Common fixes', 'https://www.reddit.com/r/Sourdough/comments/starter_help/'],
    ['Condenser vs dynamic microphones for vocals', 'https://www.sweetwater.com/insync/condenser-vs-dynamic-microphones/'],
    ['Font pairing for interface typography', 'https://fonts.google.com/knowledge/choosing_type'],
    ['Nara deer park day trip', 'https://www.japan-guide.com/e/e4100.html'],
    ['Shared state between async tasks in Tokio', 'https://tokio.rs/tokio/tutorial/shared-state'],
  ],
  unsortedB: [
    ['Kinkaku-ji, the Golden Pavilion', 'https://en.wikipedia.org/wiki/Kinkaku-ji'],
    ['Baking sourdough in a Dutch oven', 'https://www.seriouseats.com/sourdough-dutch-oven'],
    ['Rust ownership and borrowing', 'https://doc.rust-lang.org/book/ch04-00-understanding-ownership.html'],
    ['Designing with fluid typography and type scales', 'https://utopia.fyi/blog/designing-with-fluid-type-scales/'],
    ['Acoustic treatment for small home studios', 'https://www.reddit.com/r/audioengineering/comments/room_treatment/'],
    ['Traditional ryokan stays in Kyoto', 'https://www.booking.com/ryokans/kyoto/traditional'],
    ['Why is my async Rust future not Send?', 'https://stackoverflow.com/questions/68448854'],
    ['Sourdough discard pancakes', 'https://www.kingarthurbaking.com/recipes/sourdough-discard-pancakes-recipe'],
    ['Inter typeface family: OpenType features', 'https://rsms.me/inter/#features'],
    ['Mixing vocals at home: a beginner’s guide', 'https://www.youtube.com/watch?v=mixing-vocals-home'],
    ['Kiyomizu-dera temple visitor guide', 'https://www.japan-guide.com/e/e3901.html'],
    ['Pin, Unpin and why Rust needs them', 'https://fasterthanli.me/articles/pin-and-suffering#pinning'],
    ['High hydration sourdough shaping', 'https://www.theperfectloaf.com/guides/shaping/'],
    ['font-variant-numeric - CSS', 'https://developer.mozilla.org/en-US/docs/Web/CSS/font-variant-numeric'],
    ['Gain staging for home recording', 'https://learningmusic.ableton.com/advanced-topics/gain-staging.html'],
    ['tokio-rs/axum: web framework built with Tokio', 'https://github.com/tokio-rs/axum'],
  ],
};

const g = (offset, name, color, ageMs, tabs) => ({
  id: 1_700_000_000_000 + offset,
  date: new Date(Date.now() - ageMs).toISOString(),
  ...(name ? { name } : {}),
  ...(color ? { color } : {}),
  tabs: tabs.map(([title, url]) => ({ title, url })),
});

/** The library as it sits before the hero's Save Window. */
export function library() {
  return [
    g(1, 'Kyoto in April', 'pink', 1 * DAY, TABS.kyoto),
    g(2, 'Q1 design review', 'blue', 2 * DAY, TABS.review),
    g(3, 'Type & layout', 'purple', 3 * DAY, TABS.type),
    g(4, 'Learning Rust', 'orange', 5 * DAY, TABS.rust),
    g(5, 'Sourdough, finally', 'yellow', 9 * DAY, TABS.sourdough),
    g(6, 'Home studio', 'green', 14 * DAY, TABS.studio),
    g(7, 'To read this weekend', 'cyan', 23 * DAY, TABS.reading),
    g(8, 'Apartment hunt', 'red', 41 * DAY, TABS.apartment),
  ];
}

/** The library for the Intelligent Grouping scene: two unsorted windows among named collections. */
export function unsortedLibrary() {
  return [
    g(30, 'Window Group', undefined, 40 * 60e3, TABS.unsortedA),
    g(31, 'Window Group', undefined, 3 * 3600e3, TABS.unsortedB),
    ...library(),
  ];
}

/** The collection Save Window creates in the hero. */
export function savedWindow() {
  return g(0, 'Window Group', undefined, 20_000, TABS.window);
}

export const archived = () => [
  g(20, 'Wedding planning', 'pink', 160 * DAY, [
    ['Venue shortlist', 'https://www.notion.so/acme/venues'],
    ['Seating chart template', 'https://www.figma.com/community/file/seating'],
  ]),
  g(21, 'Old job search', 'grey', 220 * DAY, [
    ['Job tracker – Notion', 'https://www.notion.so/acme/Job-tracker-77aa'],
    ['Portfolio case study', 'https://dribbble.com/shots'],
  ]),
];

/** Every domain the visuals show, for the favicon cache. */
export function domains() {
  const all = Object.values(TABS).flat().map(([, url]) => new URL(url).hostname);
  for (const g of archived()) for (const t of g.tabs) all.push(new URL(t.url).hostname);
  return [...new Set(all)].sort();
}
