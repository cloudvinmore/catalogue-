import { CardShell } from './card-shell';

export default function CardNotFound() {
  return (
    <CardShell>
      <div className="glass flex flex-col gap-3 rounded-gallery border border-gold/40 px-6 py-12 text-center shadow-float">
        <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-ink">Card not recognised</h1>
        <p className="text-sm text-pretty text-ink-2">This code does not match an INDFURN employee credential.</p>
      </div>
    </CardShell>
  );
}
