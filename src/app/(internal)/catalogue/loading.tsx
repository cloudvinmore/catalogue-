export default function CatalogueLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading products">
      <div className="h-11 w-56 animate-pulse rounded-xl bg-line/60" />
      <div className="flex gap-2">
        {Array.from({ length: 5 }, (_, i) => (
          <div key={i} className="h-9 w-24 animate-pulse rounded-full bg-line/60" />
        ))}
      </div>
      <div className="grid grid-cols-2 gap-x-3 gap-y-8 sm:grid-cols-3 md:gap-x-6 lg:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex flex-col gap-3">
            <div className="aspect-square animate-pulse rounded-2xl bg-line/60" />
            <div className="h-5 w-3/4 animate-pulse rounded-md bg-line/60" />
            <div className="h-3.5 w-1/2 animate-pulse rounded-md bg-line/50" />
          </div>
        ))}
      </div>
    </div>
  );
}
