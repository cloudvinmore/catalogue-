export default function CatalogueLoading() {
  return (
    <div className="flex flex-col gap-6" aria-busy="true" aria-label="Loading products">
      <div className="h-11 w-48 animate-pulse rounded-xl bg-tint" />
      <div className="h-12 w-full animate-pulse rounded-2xl bg-tint" />
      <div className="grid grid-cols-2 gap-x-4 gap-y-8 sm:grid-cols-3 xl:grid-cols-4">
        {Array.from({ length: 8 }, (_, i) => (
          <div key={i} className="flex flex-col gap-3">
            <div className="aspect-[4/5] animate-pulse rounded-[22px] bg-tint" />
            <div className="h-4 w-3/4 animate-pulse rounded-md bg-tint" />
            <div className="h-3 w-1/3 animate-pulse rounded-md bg-tint/80" />
          </div>
        ))}
      </div>
    </div>
  );
}
