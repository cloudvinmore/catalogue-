export default function ProductLoading() {
  return (
    <div className="mx-auto grid max-w-5xl gap-7 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:gap-10" aria-busy="true" aria-label="Loading product">
      <div className="aspect-[4/5] animate-pulse rounded-[28px] bg-tint sm:aspect-square" />
      <div className="flex flex-col gap-4 md:pt-1">
        <div className="h-4 w-32 animate-pulse rounded-full bg-tint" />
        <div className="h-10 w-3/4 animate-pulse rounded-xl bg-tint" />
        <div className="h-8 w-1/3 animate-pulse rounded-lg bg-tint" />
        <div className="mt-2 flex gap-3">
          {Array.from({ length: 4 }, (_, i) => (
            <div key={i} className="size-12 animate-pulse rounded-2xl bg-tint" />
          ))}
        </div>
      </div>
    </div>
  );
}
