/**
 * Topic grouping quality on a realistic, invented tab set.
 *
 * Runs the whole production pipeline (`clusterTabs`): low-information
 * filtering, de-duplication, centring, average linkage, minimum topic size,
 * suggestions and naming. Embeddings are synthetic but shaped like real ones
 * (see `topicEmbedding`), so the centring behaves as it does on real data.
 *
 * Measured quality on real model embeddings lives in tests/eval/.
 */

import { describe, it, expect } from 'vitest';
import { clusterTabs } from '@/lib/semantic/clustering';
import { REFERENCE_MEAN_LATIN } from '@/lib/semantic/referenceVectors';
import type { Tab } from '@/lib/storage';
import { topicEmbedding } from '../../helpers/vectors';

type Item = { tab: Tab; embedding: Float32Array };

const item = (title: string, url: string, topic: string | null): Item => ({
  tab: { title, url },
  embedding: topicEmbedding(title, topic, REFERENCE_MEAN_LATIN),
});

const titlesOf = (tabs: Tab[]) => tabs.map((t) => t.title).sort();

describe('Topic grouping: what must not be grouped', () => {
  it('unrelated videos on one site do not form a site topic', () => {
    const items = [
      item('How to repot a monstera - YouTube', 'https://www.youtube.com/watch?v=a1', 'plants'),
      item('Marathon taper week explained - YouTube', 'https://www.youtube.com/watch?v=a2', 'running'),
      item('Rust ownership in 10 minutes - YouTube', 'https://www.youtube.com/watch?v=a3', 'rust'),
      item('Sourdough starter from scratch - YouTube', 'https://www.youtube.com/watch?v=a4', 'baking'),
    ];
    const res = clusterTabs(items);
    expect(res.clusters).toHaveLength(0);
    expect(res.ungroupedTabs).toHaveLength(4);
  });

  it('unrelated products in one shop do not form a shop topic', () => {
    const items = [
      item('Stainless steel kettle 1.7 L | Example Shop', 'https://shop.example.com/p/1', 'kettle'),
      item('Kids winter jacket, waterproof | Example Shop', 'https://shop.example.com/p/2', 'jacket'),
      item('USB-C charging cable 2 m | Example Shop', 'https://shop.example.com/p/3', 'cable'),
      item('Ceramic plant pot set | Example Shop', 'https://shop.example.com/p/4', 'pots'),
    ];
    expect(clusterTabs(items).clusters).toHaveLength(0);
  });

  it('pages with no real subject are never placed, even when their embeddings match', () => {
    const lowInfo = [
      item('Quick Saves | Pinterest', 'https://www.pinterest.com/pin/103/', 'pins'),
      item('', 'https://nl.pinterest.com/pin/1052294269198576897/', 'pins'),
      item('Pin', 'https://nl.pinterest.com/pin/1052294269198576901/', 'pins'),
      item('Error 403 (Forbidden) - Google Cloud Console', 'https://console.cloud.google.com/error403', 'pins'),
      item('404 Not Found - Nginx Server', 'https://example.com/404', 'pins'),
      item('Domain Blocked by Administrator', 'https://blocked.example.com/', 'pins'),
    ];
    const res = clusterTabs(lowInfo);
    expect(res.clusters).toHaveLength(0);
    expect(res.ungroupedTabs).toEqual(lowInfo.map((i) => i.tab));
    expect(res.suggestions).toEqual([]);
  });

  it('keeps distinct technical subjects apart', () => {
    const items = [
      item('X-UI panel install on Ubuntu', 'https://github.com/example/x-ui', 'xui'),
      item('X-UI panel inbound settings', 'https://docs.example.dev/x-ui/inbounds', 'xui'),
      item('X-UI panel backup and restore', 'https://blog.example.net/x-ui-backup', 'xui'),
      item('OSI model layers explained', 'https://learn.example.org/osi', 'osi'),
      item('OSI transport layer vs network layer', 'https://notes.example.com/osi-4', 'osi'),
      item('OSI model cheat sheet', 'https://cheatsheets.example.io/osi', 'osi'),
      item('OSINT framework for beginners', 'https://osint.example.org/start', 'osint'),
      item('OSINT username search tools', 'https://tools.example.com/osint/usernames', 'osint'),
      item('OSINT image geolocation techniques', 'https://blog.example.net/osint-geo', 'osint'),
    ];
    const res = clusterTabs(items);
    expect(res.clusters).toHaveLength(3);
    expect(res.clusters.map((c) => titlesOf(c.tabs))).toEqual(
      expect.arrayContaining([
        titlesOf(items.slice(0, 3).map((i) => i.tab)),
        titlesOf(items.slice(3, 6).map((i) => i.tab)),
        titlesOf(items.slice(6, 9).map((i) => i.tab)),
      ])
    );
    expect(res.clusters.map((c) => c.name).sort()).toEqual(['OSI & Layer', 'OSINT', 'X-UI Panel']);
  });
});

describe('Topic grouping: what must be grouped', () => {
  it('gathers a topic into one group, named after it', () => {
    const items = [
      item('Battlefield 1 Official Soundtrack - Dawn of a New World OST', 'https://youtube.com/watch?v=bf1', 'battlefield'),
      item('Battlefield 1 Ambient War Music & Relaxing Rain Mix', 'https://youtube.com/watch?v=bf1b', 'battlefield'),
      item('Battlefield 2 Theme - Extended Orchestral OST | Battlefield Music', 'https://youtube.com/watch?v=bf2', 'battlefield'),
      item('Battlefield 1942 Original Game Soundtrack Orchestral Suite', 'https://youtube.com/watch?v=bf42', 'battlefield'),
    ];
    const res = clusterTabs(items);
    expect(res.clusters).toHaveLength(1);
    expect(res.clusters[0].tabs).toHaveLength(4);
    expect(res.clusters[0].name).toBe('Battlefield & Music');
    expect(res.ungroupedTabs).toHaveLength(0);
  });

  it('gathers a topic spread across different sites', () => {
    const items = [
      item('Hermes agent terminal backend architecture', 'https://chatgpt.com/c/1', 'hermes'),
      item('Hermes Agent Terminal Backend Choices - Google Gemini', 'https://gemini.google.com/app/2', 'hermes'),
      item('hermes-agent: README', 'https://github.com/example/hermes-agent', 'hermes'),
      item('Hermes agent tool calling notes', 'https://notes.example.com/hermes', 'hermes'),
    ];
    const res = clusterTabs(items);
    expect(res.clusters).toHaveLength(1);
    expect(res.clusters[0].tabs).toHaveLength(4);
    expect(res.clusters[0].name).toBe('Hermes Agent & Backend');
  });

  it('places every copy of a repeated tab in its topic', () => {
    const repeated = item('Hermes agent terminal backend architecture', 'https://chatgpt.com/c/1', 'hermes');
    const items = [
      repeated,
      { tab: { ...repeated.tab }, embedding: repeated.embedding },
      { tab: { ...repeated.tab }, embedding: repeated.embedding },
      item('Hermes Agent Terminal Backend Choices - Google Gemini', 'https://gemini.google.com/app/2', 'hermes'),
      item('Hermes agent tool calling notes', 'https://notes.example.com/hermes', 'hermes'),
    ];
    const res = clusterTabs(items);
    expect(res.clusters).toHaveLength(1);
    expect(res.clusters[0].tabs).toHaveLength(5);
    expect(res.ungroupedTabs).toHaveLength(0);
  });
});

describe('Topic grouping: a mixed library', () => {
  const TOPICS: Record<string, Array<[string, string]>> = {
    baking: [
      ['Sourdough starter feeding schedule', 'https://kitchen.example.com/starter'],
      ['Bread hydration calculator', 'https://bread.example.org/hydration'],
      ['Shaping a bread boule - video', 'https://www.youtube.com/watch?v=b1'],
      ['Best Dutch oven for bread', 'https://reviews.example.net/dutch-oven'],
    ],
    running: [
      ['Marathon training plan, 16 weeks', 'https://run.example.com/plan'],
      ['Marathon fuelling: gels and timing', 'https://sportsci.example.org/gels'],
      ['Easy pace vs tempo pace for the marathon', 'https://blog.example.net/pace'],
    ],
    kubernetes: [
      ['Kubernetes pod lifecycle', 'https://kubernetes.io/docs/pods'],
      ['Kubernetes ingress controllers compared', 'https://blog.example.dev/ingress'],
      ['Debugging CrashLoopBackOff in Kubernetes', 'https://stackoverflow.com/q/1'],
      ['Kubernetes resource limits explained', 'https://learnk8s.example.io/limits'],
      ['Helm chart basics for Kubernetes', 'https://helm.example.sh/docs'],
    ],
    piano: [
      ['Piano scales for beginners', 'https://music.example.com/scales'],
      ['Chopin nocturne op. 9 no. 2 - piano tutorial', 'https://www.youtube.com/watch?v=p1'],
      ['Digital piano buying guide', 'https://reviews.example.net/digital-piano'],
    ],
    japan: [
      ['Japan rail pass: is it worth it', 'https://travel.example.com/jr-pass'],
      ['Kyoto in three days', 'https://travel.example.org/kyoto'],
      ['Tokyo neighbourhoods to stay in', 'https://guide.example.net/tokyo'],
      ['Japan visa requirements', 'https://embassy.example.gov/japan-visa'],
    ],
  };
  const NOISE: Array<[string, string]> = [
    ['Parking permit renewal', 'https://city.example.gov/permit'],
    ['Weather this week', 'https://weather.example.com'],
    ['Invoice 2291 - Accounting', 'https://books.example.com/inv/2291'],
    ['Birthday gift ideas for a ten year old', 'https://ideas.example.com/gifts'],
    ['Dentist opening hours', 'https://dental.example.org/hours'],
    ['Used bicycles for sale', 'https://market.example.com/bikes'],
  ];

  const topicItems = Object.entries(TOPICS).flatMap(([topic, tabs]) =>
    tabs.map(([title, url]) => ({ ...item(title, url, topic), topic }))
  );
  const noiseItems = NOISE.map(([title, url]) => ({ ...item(title, url, null), topic: null }));
  // Interleave so input order carries no hint.
  const all = [...topicItems, ...noiseItems].sort((a, b) => a.tab.url.localeCompare(b.tab.url));

  it('recovers every topic exactly and leaves the unrelated tabs alone', () => {
    const res = clusterTabs(all);
    expect(res.clusters).toHaveLength(Object.keys(TOPICS).length);

    const topicOf = new Map(all.map((i) => [i.tab, i.topic]));
    for (const cluster of res.clusters) {
      const topics = new Set(cluster.tabs.map((t) => topicOf.get(t)));
      expect(topics.size, cluster.name).toBe(1);
      const [topic] = topics;
      expect(topic, cluster.name).not.toBeNull();
      expect(cluster.tabs).toHaveLength(TOPICS[topic!].length);
    }
    expect(titlesOf(res.ungroupedTabs)).toEqual(titlesOf(noiseItems.map((i) => i.tab)));
  });

  it('names each topic after what its tabs share', () => {
    const names = clusterTabs(all).clusters.map((c) => c.name).sort();
    expect(names).toEqual(['Bread', 'Japan', 'Kubernetes', 'Marathon', 'Piano']);
  });

  it('gives the same answer for the same tabs in a different order', () => {
    const a = clusterTabs(all).clusters.map((c) => titlesOf(c.tabs)).sort();
    const b = clusterTabs([...all].reverse()).clusters.map((c) => titlesOf(c.tabs)).sort();
    expect(b).toEqual(a);
  });
});
