'use client';

import useSWR from 'swr';
import type {
  Doubt,
  MandatoryNextLessonResponse,
  MyRecertificationTask,
  MyTeamSummary,
  NextShiftResponse,
} from '@/types';
import { doubtApi, mandatoryCampaignsApi, occupationalApi, scheduleApi, teamsApi } from '@/lib/api';
import { useAuth } from '@/lib/hooks/useAuth';

const swrConfig = {
  revalidateOnFocus: false,
  revalidateOnReconnect: true,
  dedupingInterval: 5_000,
  errorRetryCount: 2,
  refreshInterval: 60_000,
};

function useDoctorSessionKey(): string | null {
  const { user } = useAuth();
  return user?.role === 'doctor' ? `${user.hospital_id}:${user.id}` : null;
}

export function useDoctorHome() {
  const sessionKey = useDoctorSessionKey();

  const nextLessonState = useSWR<MandatoryNextLessonResponse>(
    sessionKey ? ['doctor-home', sessionKey, 'next-lesson'] : null,
    () => mandatoryCampaignsApi.getMyNextLesson(),
    swrConfig
  );
  const nextShiftState = useSWR<NextShiftResponse>(
    sessionKey ? ['doctor-home', sessionKey, 'next-shift'] : null,
    () => scheduleApi.getMyNextShift(),
    swrConfig
  );
  const teamSummaryState = useSWR<MyTeamSummary>(
    sessionKey ? ['doctor-home', sessionKey, 'team-summary'] : null,
    () => teamsApi.getMyTeamSummary(),
    swrConfig
  );
  const pendingDoubtsState = useSWR<Doubt[]>(
    sessionKey ? ['doctor-home', sessionKey, 'pending-doubts'] : null,
    async () => {
      return doubtApi.getAll('pending');
    },
    swrConfig
  );

  // Secondary block: it is never part of isLoading/isError, so a failed lookup
  // does not flag the whole home as broken.
  const recertificationState = useSWR<MyRecertificationTask[]>(
    sessionKey ? ['doctor-home', sessionKey, 'recertifications'] : null,
    async () => (await occupationalApi.getMyRecertifications()).tasks,
    swrConfig
  );

  const isLoading =
    nextLessonState.isLoading ||
    nextShiftState.isLoading ||
    teamSummaryState.isLoading ||
    pendingDoubtsState.isLoading;
  const hasError = Boolean(
    nextLessonState.error ||
      nextShiftState.error ||
      teamSummaryState.error ||
      pendingDoubtsState.error
  );

  return {
    nextLesson: nextLessonState.data,
    nextLessonLoading: nextLessonState.isLoading,
    nextLessonError: nextLessonState.error,
    refreshNextLesson: nextLessonState.mutate,
    mutateNextLesson: nextLessonState.mutate,
    nextLessonBlock: {
      data: nextLessonState.data,
      isLoading: nextLessonState.isLoading,
      error: nextLessonState.error,
      mutate: nextLessonState.mutate,
    },
    nextShift: nextShiftState.data,
    nextShiftLoading: nextShiftState.isLoading,
    nextShiftError: nextShiftState.error,
    refreshNextShift: nextShiftState.mutate,
    mutateNextShift: nextShiftState.mutate,
    nextShiftBlock: {
      data: nextShiftState.data,
      isLoading: nextShiftState.isLoading,
      error: nextShiftState.error,
      mutate: nextShiftState.mutate,
    },
    teamSummary: teamSummaryState.data,
    myTeamSummary: teamSummaryState.data,
    teamSummaryLoading: teamSummaryState.isLoading,
    teamSummaryError: teamSummaryState.error,
    refreshTeamSummary: teamSummaryState.mutate,
    mutateTeamSummary: teamSummaryState.mutate,
    teamSummaryBlock: {
      data: teamSummaryState.data,
      isLoading: teamSummaryState.isLoading,
      error: teamSummaryState.error,
      mutate: teamSummaryState.mutate,
    },
    pendingDoubts: pendingDoubtsState.data,
    pendingDoubtsLoading: pendingDoubtsState.isLoading,
    pendingDoubtsError: pendingDoubtsState.error,
    refreshPendingDoubts: pendingDoubtsState.mutate,
    mutatePendingDoubts: pendingDoubtsState.mutate,
    pendingDoubtsBlock: {
      data: pendingDoubtsState.data,
      isLoading: pendingDoubtsState.isLoading,
      error: pendingDoubtsState.error,
      mutate: pendingDoubtsState.mutate,
    },
    recertifications: recertificationState.data,
    isLoading,
    isError: hasError,
  };
}
