export default function CampaignEditorLoading() {
  return (
    <div className="mx-auto max-w-7xl space-y-6 pb-20" aria-label="Carregando editor de campanha">
      <div className="h-32 animate-pulse border border-white/10 bg-[#0D1C32]" />
      <div className="grid gap-6 xl:grid-cols-[minmax(0,1fr)_20rem]">
        <div className="space-y-6">
          {[1, 2, 3].map((item) => (
            <div key={item} className="h-48 animate-pulse border border-white/10 bg-[#0D1C32]" />
          ))}
        </div>
        <div className="h-80 animate-pulse border border-white/10 bg-[#0D1C32]" />
      </div>
    </div>
  );
}
