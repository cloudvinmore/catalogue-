export default function Loading() {
  return (
    <div role="status" className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-paper text-ink">
      <span translate="no" className="font-wordmark pl-[0.2em] text-lg">
        INDFURN
      </span>
      <p className="text-sm text-muted">Preparing showroom slideshow…</p>
    </div>
  );
}
