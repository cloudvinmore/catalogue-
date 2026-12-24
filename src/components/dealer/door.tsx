import { DoorCard as BaseCard, SignInDoor } from '@/components/sign-in-door';

export const DoorCard = ({ children, className }: { children: React.ReactNode; className?: string }) => (
  <BaseCard soft className={className}>
    {children}
  </BaseCard>
);

/** The partner's door and the screens behind it (invitation, activation): the house's one door under the partner's name. */
export function DealerDoor({
  children,
  footer,
  title = 'Partner portal',
  titleAs = 'p',
  wide = false,
  bare = false,
}: {
  children: React.ReactNode;
  footer?: React.ReactNode;
  /** The line under the wordmark. */
  title?: string;
  /** 'h1' when the card holds no heading of its own. */
  titleAs?: 'h1' | 'p';
  /** Room for the agreement on the activation screen. */
  wide?: boolean;
  /** The screen draws its own card. */
  bare?: boolean;
}) {
  return (
    <SignInDoor title={title} titleAs={titleAs} wide={wide} below={footer}>
      {bare ? children : <DoorCard>{children}</DoorCard>}
    </SignInDoor>
  );
}
