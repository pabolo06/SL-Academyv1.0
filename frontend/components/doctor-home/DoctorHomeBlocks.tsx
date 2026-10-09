'use client';

import { useDoctorHome } from '@/lib/hooks/useDoctorHome';
import { DoctorHomeSupportCard } from './DoctorHomeSupportCard';
import { MyTeamsCard } from './MyTeamsCard';
import { NextMandatoryLessonCard } from './NextMandatoryLessonCard';
import { NextShiftCard } from './NextShiftCard';
import { RecertificationCard } from './RecertificationCard';

export function DoctorHomeBlocks() {
  const {
    nextLessonBlock,
    nextShiftBlock,
    teamSummaryBlock,
    pendingDoubtsBlock,
    recertifications,
  } = useDoctorHome();

  return (
    <section className="space-y-6" aria-label="Resumo operacional médico">
      <NextMandatoryLessonCard
        data={nextLessonBlock.data}
        isLoading={nextLessonBlock.isLoading}
        error={nextLessonBlock.error}
        retry={() => void nextLessonBlock.mutate()}
      />

      <RecertificationCard tasks={recertifications} />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <NextShiftCard
          data={nextShiftBlock.data}
          isLoading={nextShiftBlock.isLoading}
          error={nextShiftBlock.error}
          retry={() => void nextShiftBlock.mutate()}
        />
        <MyTeamsCard
          data={teamSummaryBlock.data}
          isLoading={teamSummaryBlock.isLoading}
          error={teamSummaryBlock.error}
          retry={() => void teamSummaryBlock.mutate()}
        />
      </div>

      <DoctorHomeSupportCard
        doubts={pendingDoubtsBlock.data}
        isLoading={pendingDoubtsBlock.isLoading}
        error={pendingDoubtsBlock.error}
        retry={() => void pendingDoubtsBlock.mutate()}
      />
    </section>
  );
}
