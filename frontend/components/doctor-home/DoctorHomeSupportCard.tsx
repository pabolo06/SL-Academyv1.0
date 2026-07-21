import type { Doubt } from '@/types';
import { PendingDoubtCard } from './PendingDoubtCard';
import { ShiftSwapLink } from './ShiftSwapLink';

interface DoctorHomeSupportCardProps {
  doubts?: Doubt[];
  isLoading: boolean;
  error?: unknown;
  retry: () => void;
}

function getLatestPendingDoubt(doubts?: Doubt[]): Doubt | undefined {
  return doubts
    ?.filter((doubt) => doubt.status === 'pending')
    .reduce<Doubt | undefined>((latest, doubt) => {
      if (!latest) return doubt;

      const latestTime = Date.parse(latest.created_at);
      const doubtTime = Date.parse(doubt.created_at);
      return doubtTime > latestTime ? doubt : latest;
    }, undefined);
}

export function DoctorHomeSupportCard({ doubts, isLoading, error, retry }: DoctorHomeSupportCardProps) {
  const latestPendingDoubt = getLatestPendingDoubt(doubts);

  return (
    <section className="grid grid-cols-1 gap-6 lg:grid-cols-2" aria-label="Suporte e troca de plantão">
      <PendingDoubtCard
        doubt={latestPendingDoubt}
        hasLoadedData={doubts !== undefined}
        isLoading={isLoading}
        error={error}
        retry={retry}
      />
      <ShiftSwapLink />
    </section>
  );
}
