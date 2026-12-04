import { CardShell } from './card-shell';

export default function CardNotFound() {
  return (
    <CardShell>
      <div className="flex flex-col gap-3 rounded-3xl border border-line bg-surface px-6 py-12 text-center">
        <h1 className="font-display text-2xl font-bold tracking-[-0.02em] text-ink">Card not recognised</h1>
        <p className="text-sm text-pretty text-muted">This code does not match an INDFURN employee credential.</p>
      </div>
    </CardShell>
  );
}
