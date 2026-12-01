export default function ProductLoading() {
  return (
    <div className="mx-auto grid max-w-5xl gap-7 md:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] md:gap-10" aria-busy="true" aria-label="Loading product">
      <div className="-mx-4 aspect-[4/5] animate-pulse bg-line/60 md:mx-0 md:rounded-3xl" />
      <div className="flex flex-col gap-4 md:pt-2">
        <div className="h-5 w-24 animate-pulse rounded-full bg-line/60" />
        <div className="h-11 w-3/4 animate-pulse rounded-xl bg-line/60" />
        <div className="h-4 w-1/3 animate-pulse rounded-md bg-line/60" />
        <div className="mt-2 h-24 animate-pulse rounded-2xl bg-line/50" />
      </div>
    </div>
  );
}
