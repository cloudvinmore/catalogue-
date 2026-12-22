export default function Loading() {
  return (
    <div role="status" className="fixed inset-0 flex flex-col items-center justify-center gap-3 bg-paper text-ink">
      <div className="flex items-center gap-2.5">
        <span translate="no" className="font-wordmark text-lg">
          INDFURN
        </span>
        <span className="h-3.5 w-px bg-line-strong" aria-hidden />
        <span translate="no" className="micro text-muted">
          Studio
        </span>
      </div>
      <p className="text-sm text-muted">Preparing showroom slideshow…</p>
    </div>
  );
}
