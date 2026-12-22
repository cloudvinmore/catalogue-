import NextLink from 'next/link';

/*
 * next/link, except that pages which cost database reads are fetched only when tapped. Next prefetches every link on screen, and
 * a prefetch of a page under /admin runs the admin layout (the Pending counts) and the middleware's permission read: the owner's
 * Home, with a dozen such links, sent that whole set of queries a dozen times at once. Use this for every link in the staff app.
 */
const FETCH_ON_TAP = ['/admin', '/complaints', '/customers', '/demand', '/orders', '/pending', '/team'];

const isFetchOnTap = (path: string) => FETCH_ON_TAP.some((p) => path === p || path.startsWith(`${p}/`) || path.startsWith(`${p}?`));

export default function Link({ href, prefetch, ...props }: React.ComponentProps<typeof NextLink>) {
  const path = typeof href === 'string' ? href : (href.pathname ?? '');
  return <NextLink href={href} prefetch={prefetch ?? (isFetchOnTap(path) ? false : undefined)} {...props} />;
}
