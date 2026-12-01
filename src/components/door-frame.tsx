/**
 * The sign-in doors' mat: a hairline frame inset from the viewport edge, like the mount around a print. The same inset hairline
 * frames the Home hero, so the first and second screens share one gesture. Purely decorative.
 */
export function DoorFrame() {
  return (
    <div aria-hidden className="pointer-events-none fixed inset-3 rounded-[28px] border border-line md:inset-5 md:rounded-[36px]">
      <div className="absolute inset-1.5 rounded-[23px] border border-line/50 md:rounded-[31px]" />
    </div>
  );
}
