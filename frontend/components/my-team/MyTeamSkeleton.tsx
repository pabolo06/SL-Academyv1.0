export function MyTeamSkeleton() {
  return (
    <div className="rounded-[2rem] border border-[#eceef0] bg-white p-5 shadow-[0_24px_60px_-40px_rgba(4,19,41,0.35)] dark:border-white/10 dark:bg-[#0d1c32] sm:p-6">
      <div className="animate-pulse space-y-6">
        <div className="flex flex-col gap-4 md:flex-row md:items-start md:justify-between">
          <div className="space-y-3">
            <div className="h-6 w-24 rounded-full bg-[#eef2f6] dark:bg-white/10" />
            <div className="h-8 w-64 max-w-full rounded-xl bg-[#eef2f6] dark:bg-white/10" />
            <div className="h-4 w-48 max-w-full rounded-full bg-[#eef2f6] dark:bg-white/10" />
          </div>
          <div className="h-8 w-36 rounded-full bg-[#eef2f6] dark:bg-white/10" />
        </div>
        <div className="grid grid-cols-1 gap-5 xl:grid-cols-2">
          {[0, 1].map((group) => (
            <div key={group} className="space-y-3">
              <div className="h-4 w-28 rounded-full bg-[#eef2f6] dark:bg-white/10" />
              {[0, 1].map((item) => (
                <div key={item} className="h-20 rounded-xl bg-[#eef2f6] dark:bg-white/10" />
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
