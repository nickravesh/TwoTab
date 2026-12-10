// Shared by the topic-name generator script and the runtime, so both embed
// and check topic names the same way. No imports: the script runs in Node.

/** Topic names are embedded like a tab with that title. */
export function topicLabelPrompt(label: string): string {
  return `Title: ${label}.`;
}

/** Identifies a list of topic names, so stale generated vectors are caught. */
export function labelListFingerprint(labels: readonly string[]): string {
  let hash = 0x811c9dc5;
  const text = labels.join('\n');
  for (let i = 0; i < text.length; i++) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return `${labels.length}-${(hash >>> 0).toString(16).padStart(8, '0')}`;
}
