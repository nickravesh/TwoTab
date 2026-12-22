// =============================================================================
// Which website an address belongs to, and what to call it
// =============================================================================

import type { TabGroupColor } from './storage';

// =============================================================================
// Multi-Part TLD Dictionary & Custom Display Names
// =============================================================================

/**
 * Common multi-part public suffixes / TLDs where the root domain consists of
 * the last 3 dot-separated parts rather than 2.
 */
export const MULTI_PART_TLDS = new Set([
  'co.uk',
  'gov.uk',
  'org.uk',
  'ac.uk',
  'me.uk',
  'net.uk',
  'com.au',
  'net.au',
  'org.au',
  'edu.au',
  'gov.au',
  'co.jp',
  'ne.jp',
  'or.jp',
  'go.jp',
  'ac.jp',
  'co.nz',
  'net.nz',
  'org.nz',
  'govt.nz',
  'com.br',
  'net.br',
  'org.br',
  'co.in',
  'net.in',
  'org.in',
  'gen.in',
  'firm.in',
  'ind.in',
  'com.sg',
  'edu.sg',
  'gov.sg',
  'net.sg',
  'org.sg',
  'co.za',
  'org.za',
  'web.za',
  'com.mx',
  'org.mx',
  'edu.mx',
  'gob.mx',
  'com.tr',
  'org.tr',
  'edu.tr',
  'gov.tr',
  'com.tw',
  'org.tw',
  'edu.tw',
  'gov.tw',
  // Labels too short or too specific for the general rule below
  'ed.jp', 'gr.jp', 'lg.jp', 'ad.jp',
  'or.kr', 'go.kr', 'ne.kr', 're.kr', 'pe.kr',
  'or.id', 'go.id', 'web.id', 'my.id', 'sch.id',
  'or.th', 'go.th', 'in.th',
  'or.at', 'gv.at',
  'or.ke', 'go.ke', 'ne.ke',
  'or.tz', 'go.tz',
  'sch.ir', 'id.ir',
  'gen.tr', 'web.tr', 'bel.tr', 'k12.tr',
  'k12.il', 'muni.il',
  'gouv.fr',
  'nhs.uk', 'police.uk', 'sch.uk',
  'id.au', 'asn.au',
  'nic.in', 'res.in',
  'school.nz', 'geek.nz',
]);

/** Second-level labels that countries give out names under: "ac.ir", "com.cn", "co.kr". */
const GENERIC_SECOND_LEVEL = new Set(['ac', 'co', 'com', 'edu', 'gob', 'gov', 'mil', 'net', 'org']);

/**
 * True when names are registered UNDER these two labels, so "ut.ac.ir" and
 * "sharif.ac.ir" are different sites. Beyond the list above, any country code
 * with a generic second level counts.
 */
export function isMultiPartSuffix(lastTwoLabels: string): boolean {
  if (MULTI_PART_TLDS.has(lastTwoLabels)) return true;
  const [second, country] = lastTwoLabels.split('.');
  return country?.length === 2 && GENERIC_SECOND_LEVEL.has(second);
}

/**
 * Hosting platforms where every subdomain is an independent site owned by a
 * different person (a subset of the Public Suffix List's private section).
 * For these, "alice.github.io" is its own root domain rather than "github.io".
 */
export const HOSTING_PLATFORM_SUFFIXES = new Set([
  'github.io',
  'gitlab.io',
  'pages.dev',
  'vercel.app',
  'netlify.app',
  'web.app',
  'firebaseapp.com',
  'herokuapp.com',
  'onrender.com',
  'fly.dev',
  'glitch.me',
  'replit.app',
  'repl.co',
  'appspot.com',
  'azurewebsites.net',
  'blogspot.com',
  'wordpress.com',
  'substack.com',
  'tumblr.com',
  'medium.com',
  'neocities.org',
  'readthedocs.io',
  'notion.site',
  'webflow.io',
  'wixsite.com',
  'carrd.co',
  'bitbucket.io',
]);

/**
 * Root domain of a hostname (no scheme, no port). Handles multi-part TLDs and
 * hosting-platform suffixes; IP addresses and single labels are returned as-is.
 */
export function getRootDomain(hostname: string): string {
  const host = hostname.toLowerCase().replace(/\.$/, '');
  const parts = host.split('.');
  if (parts.length <= 2) return host;

  const lastTwo = parts.slice(-2).join('.');
  if (HOSTING_PLATFORM_SUFFIXES.has(lastTwo)) return parts.slice(-3).join('.');
  if (isMultiPartSuffix(lastTwo)) return parts.slice(-3).join('.');
  return lastTwo;
}

/**
 * Recognized prominent platforms with custom branding names and default color hues.
 */
export const BRANDED_DOMAINS: Record<string, { name: string; color: TabGroupColor }> = {
  'github.com': { name: 'GitHub', color: 'purple' },
  'gitlab.com': { name: 'GitLab', color: 'orange' },
  'youtube.com': { name: 'YouTube', color: 'red' },
  'google.com': { name: 'Google', color: 'blue' },
  'reddit.com': { name: 'Reddit', color: 'orange' },
  'stackoverflow.com': { name: 'Stack Overflow', color: 'orange' },
  'wikipedia.org': { name: 'Wikipedia', color: 'grey' },
  'amazon.com': { name: 'Amazon', color: 'yellow' },
  'twitter.com': { name: 'X / Twitter', color: 'cyan' },
  'x.com': { name: 'X / Twitter', color: 'cyan' },
  'medium.com': { name: 'Medium', color: 'green' },
  'linkedin.com': { name: 'LinkedIn', color: 'blue' },
  'notion.so': { name: 'Notion', color: 'grey' },
  'figma.com': { name: 'Figma', color: 'purple' },
  'slack.com': { name: 'Slack', color: 'purple' },
  'discord.com': { name: 'Discord', color: 'purple' },
  'nytimes.com': { name: 'The New York Times', color: 'grey' },
  'bbc.com': { name: 'BBC', color: 'red' },
  'bbc.co.uk': { name: 'BBC', color: 'red' },
  'instagram.com': { name: 'Instagram', color: 'pink' },
  'pinterest.com': { name: 'Pinterest', color: 'red' },
};

// =============================================================================
// Domain & Host Normalization Utilities
// =============================================================================

/**
 * Extracts normalized root domain, full hostname, and human-friendly display name.
 * Correctly accounts for multi-part TLDs (e.g. .co.uk, .com.au) and strips www./m.
 */
export function extractDomainInfo(url: string): {
  rootDomain: string;
  hostname: string;
  displayName: string;
  suggestedColor: TabGroupColor;
} | null {
  if (!url || typeof url !== 'string') return null;

  let raw = url.trim();
  if (!raw) return null;

  // If no scheme/protocol is present (e.g. "github.com/repo"), prepend https://
  if (!/^[a-zA-Z][a-zA-Z0-9+.-]*:/.test(raw)) {
    raw = 'https://' + raw;
  }

  try {
    const parsed = new URL(raw);

    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return null;
    }

    let hostname = parsed.hostname.toLowerCase().trim();
    if (!hostname) return null;

    // Handle localhost and IP addresses
    if (
      hostname === 'localhost' ||
      /^(\d{1,3}\.){3}\d{1,3}$/.test(hostname) ||
      hostname.includes(':')
    ) {
      return {
        rootDomain: hostname,
        hostname,
        displayName: hostname === 'localhost' ? 'Localhost' : `Network Host (${hostname})`,
        suggestedColor: 'grey',
      };
    }

    // Strip common mobile and web prefixes
    let cleanHost = hostname;
    if (cleanHost.startsWith('www.')) cleanHost = cleanHost.slice(4);
    else if (cleanHost.startsWith('m.')) cleanHost = cleanHost.slice(2);
    else if (cleanHost.startsWith('mobile.')) cleanHost = cleanHost.slice(7);

    const parts = cleanHost.split('.');
    if (parts.length <= 1) {
      return {
        rootDomain: cleanHost,
        hostname: cleanHost,
        displayName: cleanHost.charAt(0).toUpperCase() + cleanHost.slice(1),
        suggestedColor: 'blue',
      };
    }

    // Multi-part TLDs ("example.co.uk") and hosting platforms ("alice.github.io")
    const rootDomain = getRootDomain(cleanHost);

    // Look up branded display name
    let displayName = '';
    let suggestedColor: TabGroupColor = 'blue';

    if (BRANDED_DOMAINS[rootDomain]) {
      displayName = BRANDED_DOMAINS[rootDomain].name;
      suggestedColor = BRANDED_DOMAINS[rootDomain].color;
    } else {
      // Capitalize first part of root domain (e.g. "anthropic.com" -> "Anthropic")
      const mainName = rootDomain.split('.')[0];
      displayName = mainName.charAt(0).toUpperCase() + mainName.slice(1);
    }

    return {
      rootDomain,
      hostname: cleanHost,
      displayName,
      suggestedColor,
    };
  } catch {
    return null;
  }
}
