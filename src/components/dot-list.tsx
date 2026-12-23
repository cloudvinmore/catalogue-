import { Fragment } from 'react';

/** Facts on one line, parted by middle dots. When the line wraps, the dot stays at the end of a line and never starts the next. */
export function DotList({ parts }: { parts: string[] }) {
  return parts.map((part, i) => (
    <Fragment key={i}>
      {i ? ' ' : null}
      {part}
      {i < parts.length - 1 ? '\u00a0·' : null}
    </Fragment>
  ));
}
