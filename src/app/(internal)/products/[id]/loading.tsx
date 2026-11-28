export default function ProductLoading() {
  return (
    <div className="mx-auto grid max-w-5xl gap-5 md:grid-cols-2" aria-busy="true" aria-label="Loading product">
      <div className="aspect-square animate-pulse rounded-lg bg-line/60" />
      <div className="flex flex-col gap-3">
        <div className="h-5 w-24 animate-pulse rounded bg-line/60" />
        <div className="h-8 w-3/4 animate-pulse rounded bg-line/60" />
        <div className="h-4 w-1/3 animate-pulse rounded bg-line/60" />
        <div className="h-20 animate-pulse rounded-lg bg-line/60" />
      </div>
    </div>
  );
}
