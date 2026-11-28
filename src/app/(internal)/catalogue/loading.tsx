export default function CatalogueLoading() {
  return (
    <div className="flex flex-col gap-4" aria-busy="true" aria-label="Loading products">
      <div className="h-10 w-72 animate-pulse rounded-lg bg-line/60" />
      <div className="flex gap-2">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="h-8 w-24 animate-pulse rounded-full bg-line/60" />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="aspect-[3/4] animate-pulse rounded-lg bg-line/60" />
        ))}
      </div>
    </div>
  );
}
