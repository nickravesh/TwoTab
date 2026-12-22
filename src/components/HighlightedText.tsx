import { Fragment } from 'react';
import { findMatches } from '@/lib/textSearch';

/** Text with every word of the search query marked. */
export function HighlightedText({ text, query }: { text: string; query?: string }) {
  const matches = query ? findMatches(text, query) : [];
  let from = 0;
  return (
    <>
      {matches.map(([start, end]) => {
        const before = text.slice(from, start);
        from = end;
        return (
          <Fragment key={start}>
            {before}
            <mark className="bg-primary/25 text-foreground rounded-[2px]">{text.slice(start, end)}</mark>
          </Fragment>
        );
      })}
      {text.slice(from)}
    </>
  );
}
