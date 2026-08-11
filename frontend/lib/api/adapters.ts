import type {
  CampaignOverrideAction,
  CampaignStatus,
  ApiRiskLevel,
  ResendInviteResponse,
  ResendInviteStatusResponse,
  ResendInviteStatusViewModel,
  ResendInviteViewModel,
  ManagerCockpitAction,
  ManagerCockpitItem,
  ManagerCockpitResponse,
  ManagerCockpitRiskCounters,
  ManagerCockpitRiskFactor,
  EducationalInterventionDomain,
  LessonCompletion,
  MandatoryCampaign,
  MandatoryCampaignAssignmentSummary,
  MandatoryCampaignDoctorOverride,
  MandatoryCampaignListItem,
  MandatoryCampaignListResponse,
  MandatoryCampaignResponse,
  MandatoryCampaignSectorScope,
  MandatoryCampaignTeamScope,
  MandatoryNextLessonResponse,
  MyTeamSummary,
  MyTeamSummaryItem,
  NextShiftResponse,
  RiskEvidence,
  RiskLevel,
} from '@/types';

export function adaptResendInviteResponse(raw: ResendInviteResponse): ResendInviteViewModel {
  return {
    userId: raw.user_id,
    email: raw.email,
    status: raw.status,
    inviteLink: raw.invite_link,
  };
}

export function adaptResendInviteStatusResponse(
  raw: ResendInviteStatusResponse,
): ResendInviteStatusViewModel {
  return {
    userId: raw.user_id,
    status: raw.status,
    inviteLink: raw.invite_link,
  };
}

interface RawCockpitEvidence {
  source: string;
  label: string;
  value?: string | null;
  reference_id?: string | null;
  occurred_at?: string | null;
}

interface RawCockpitRiskFactor {
  type: ManagerCockpitRiskFactor['type'];
  label: string;
  score: number;
  evidences: RawCockpitEvidence[];
}

interface RawCockpitCounters {
  doctors_count: number;
  pending_doubts_count: number;
  critical_doubts_count: number;
  delayed_tracks_count: number;
  low_test_score_count: number;
  inactive_doctors_count: number;
  open_interventions_count: number;
  overdue_interventions_count: number;
  schedule_exposures_count: number;
}

interface RawCockpitAction {
  type: string;
  label: string;
  href: string;
  enabled?: boolean;
  evidence_ids?: string[];
  disabled_reason?: string | null;
}

interface RawCockpitItem {
  team: { id: string; name: string };
  risk_level: ApiRiskLevel;
  risk_factors: RawCockpitRiskFactor[];
  counters: RawCockpitCounters;
  actions: RawCockpitAction[];
  partial_data: boolean;
  partial_data_reason?: string | null;
}

interface RawCockpitFilters {
  risk_level?: ApiRiskLevel | null;
  team_id?: string | null;
  track_id?: string | null;
  doubt_status?: 'pending' | 'answered' | null;
  has_schedule_exposure?: boolean | null;
}

interface RawCockpitResponse {
  filters: RawCockpitFilters;
  available_filters: { teams: { id: string; name: string }[] };
  items: RawCockpitItem[];
  generated_at: string;
  next_cursor?: string | null;
}

interface RawCampaignAssignmentSummary {
  current_count: number;
  completed_count: number;
  pending_count: number;
  exited_count: number;
}

interface RawCampaignListItem {
  id: string;
  track_id: string;
  track_title?: string;
  status: CampaignStatus;
  original_due_date?: string | null;
  current_due_date?: string | null;
  activated_at?: string | null;
  activated_by?: string | null;
  archived_at?: string | null;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
}

interface RawCampaignTeamScope {
  team_id: string;
  team_name: string;
}

interface RawCampaignSectorScope {
  sector_id: string;
  sector_name: string;
}

interface RawCampaignDoctorOverride {
  doctor_id: string;
  action: CampaignOverrideAction;
}

interface RawCampaignDetail extends RawCampaignListItem {
  team_scopes?: RawCampaignTeamScope[];
  sector_scopes?: RawCampaignSectorScope[];
  doctor_overrides?: RawCampaignDoctorOverride[];
  assignment_summary: RawCampaignAssignmentSummary;
}

interface RawCampaignResponse extends RawCampaignListItem {
  hospital_id: string;
}

interface RawCampaignListResponse {
  items: RawCampaignListItem[];
  next_cursor?: string | null;
}

interface RawNextLesson {
  lesson: {
    id: string;
    track_id: string;
    title: string;
    description?: string | null;
    video_url: string;
    duration_seconds: number;
    position: number;
  } | null;
  track?: {
    id: string;
    title: string;
  };
  campaign_id?: string;
  applicable_due_date?: string;
  activated_at?: string;
  is_overdue?: boolean;
  completion_method: 'post_test' | 'lesson_marker';
  start_url?: string;
}

interface RawLessonCompletion {
  id: string;
  hospital_id: string;
  doctor_id: string;
  lesson_id: string;
  completion_method: 'post_test' | 'lesson_marker';
  test_attempt_id?: string | null;
  completed_at: string;
  created_at: string;
}

interface RawNextShift {
  slot: {
    id: string;
    slot_date: string;
    shift: string;
    team?: { id?: string | null; name?: string | null } | null;
    sector?: { id?: string | null; name?: string | null } | null;
  } | null;
}

interface RawMyTeamSummaryItem {
  id: string;
  name: string;
  sector_id?: string | null;
  sector_name?: string | null;
  my_role: MyTeamSummaryItem['myRole'];
  is_primary: boolean;
}

interface RawMyTeamSummary {
  teams?: RawMyTeamSummaryItem[];
}

interface RawEducationalIntervention {
  id: string;
  hospital_id: string;
  team_id: string;
  team_name?: string | null;
  doctor_id?: string | null;
  doctor_name?: string | null;
  track_id?: string | null;
  doubt_id?: string | null;
  origin_type?: string | null;
  origin_factor?: string | null;
  risk_factor_type?: EducationalInterventionDomain['riskFactorType'];
  title: string;
  description?: string | null;
  status: EducationalInterventionDomain['status'];
  responsible_id?: string | null;
  due_date?: string | null;
  result_note?: string | null;
  is_overdue: boolean;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

function mapRiskLevel(raw: ApiRiskLevel): RiskLevel {
  const labels: Record<ApiRiskLevel, RiskLevel> = {
    high: 'Alto',
    medium: 'Medio',
    low: 'Baixo',
  };
  return labels[raw];
}

function adaptCockpitEvidence(raw: RawCockpitEvidence): RiskEvidence {
  return {
    source: raw.source,
    label: raw.label,
    value: raw.value ?? null,
    referenceId: raw.reference_id ?? null,
    occurredAt: raw.occurred_at ?? null,
  };
}

function adaptCockpitRiskFactor(raw: RawCockpitRiskFactor): ManagerCockpitRiskFactor {
  return {
    type: raw.type,
    label: raw.label,
    score: raw.score,
    evidences: raw.evidences.map(adaptCockpitEvidence),
  };
}

function adaptCockpitCounters(raw: RawCockpitCounters): ManagerCockpitRiskCounters {
  return {
    doctorsCount: raw.doctors_count,
    pendingDoubtsCount: raw.pending_doubts_count,
    criticalDoubtsCount: raw.critical_doubts_count,
    delayedTracksCount: raw.delayed_tracks_count,
    lowTestScoreCount: raw.low_test_score_count,
    inactiveDoctorsCount: raw.inactive_doctors_count,
    openInterventionsCount: raw.open_interventions_count,
    overdueInterventionsCount: raw.overdue_interventions_count,
    scheduleExposuresCount: raw.schedule_exposures_count,
  };
}

function adaptCockpitAction(raw: RawCockpitAction): ManagerCockpitAction {
  return {
    type: raw.type,
    label: raw.label,
    href: raw.href,
    enabled: raw.enabled,
    evidenceIds: raw.evidence_ids,
    disabledReason: raw.disabled_reason ?? null,
  };
}

function adaptCockpitItem(raw: RawCockpitItem): ManagerCockpitItem {
  return {
    team: raw.team,
    riskLevel: mapRiskLevel(raw.risk_level),
    riskFactors: raw.risk_factors.map(adaptCockpitRiskFactor),
    counters: adaptCockpitCounters(raw.counters),
    actions: raw.actions.map(adaptCockpitAction),
    partialData: raw.partial_data,
    partialDataReason: raw.partial_data_reason ?? null,
  };
}

export function adaptCockpitResponse(raw: RawCockpitResponse): ManagerCockpitResponse {
  return {
    filters: {
      riskLevel: raw.filters.risk_level ? mapRiskLevel(raw.filters.risk_level) : null,
      teamId: raw.filters.team_id ?? null,
      trackId: raw.filters.track_id ?? null,
      doubtStatus: raw.filters.doubt_status ?? null,
      hasScheduleExposure: raw.filters.has_schedule_exposure ?? null,
    },
    availableFilters: { teams: raw.available_filters.teams },
    items: raw.items.map(adaptCockpitItem),
    generatedAt: raw.generated_at,
    nextCursor: raw.next_cursor ?? null,
  };
}

function mapAssignmentSummary(raw: RawCampaignAssignmentSummary): MandatoryCampaignAssignmentSummary {
  return {
    currentCount: raw.current_count,
    completedCount: raw.completed_count,
    pendingCount: raw.pending_count,
    exitedCount: raw.exited_count,
  };
}

function mapCampaignListItem(raw: RawCampaignListItem): MandatoryCampaignListItem {
  return {
    id: raw.id,
    trackId: raw.track_id,
    trackTitle: raw.track_title ?? '',
    status: raw.status,
    originalDueDate: raw.original_due_date ?? null,
    currentDueDate: raw.current_due_date ?? null,
    activatedAt: raw.activated_at ?? null,
    activatedBy: raw.activated_by ?? null,
    archivedAt: raw.archived_at ?? null,
    createdBy: raw.created_by ?? null,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}

function mapTeamScope(raw: RawCampaignTeamScope): MandatoryCampaignTeamScope {
  return { teamId: raw.team_id, teamName: raw.team_name };
}

function mapSectorScope(raw: RawCampaignSectorScope): MandatoryCampaignSectorScope {
  return { sectorId: raw.sector_id, sectorName: raw.sector_name };
}

function mapDoctorOverride(raw: RawCampaignDoctorOverride): MandatoryCampaignDoctorOverride {
  return { doctorId: raw.doctor_id, action: raw.action };
}

export function adaptMandatoryCampaign(raw: RawCampaignDetail): MandatoryCampaign {
  return {
    ...mapCampaignListItem(raw),
    teamScopes: (raw.team_scopes ?? []).map(mapTeamScope),
    sectorScopes: (raw.sector_scopes ?? []).map(mapSectorScope),
    doctorOverrides: (raw.doctor_overrides ?? []).map(mapDoctorOverride),
    assignmentSummary: mapAssignmentSummary(raw.assignment_summary),
  };
}

export function adaptMandatoryCampaignList(raw: RawCampaignListResponse): MandatoryCampaignListResponse {
  return {
    items: raw.items.map(mapCampaignListItem),
    nextCursor: raw.next_cursor ?? null,
  };
}

export function adaptMandatoryCampaignResponse(
  raw: RawCampaignResponse
): MandatoryCampaignResponse {
  return {
    ...mapCampaignListItem(raw),
    hospitalId: raw.hospital_id,
  };
}

export function adaptMandatoryNextLesson(raw: RawNextLesson): MandatoryNextLessonResponse {
  if (raw.lesson === null) return { lesson: null };

  return {
    lesson: {
      id: raw.lesson.id,
      trackId: raw.lesson.track_id,
      title: raw.lesson.title,
      description: raw.lesson.description ?? null,
      videoUrl: raw.lesson.video_url,
      durationSeconds: raw.lesson.duration_seconds,
      position: raw.lesson.position,
    },
    track: {
      id: raw.track?.id ?? raw.lesson.track_id,
      title: raw.track?.title ?? '',
    },
    campaignId: raw.campaign_id ?? '',
    applicableDueDate: raw.applicable_due_date ?? '',
    activatedAt: raw.activated_at ?? '',
    isOverdue: raw.is_overdue ?? false,
    completionMethod: raw.completion_method,
    startUrl: raw.start_url ?? `/lessons/${raw.lesson.id}`,
  };
}

export function adaptLessonCompletion(raw: RawLessonCompletion): LessonCompletion {
  return {
    id: raw.id,
    hospitalId: raw.hospital_id,
    doctorId: raw.doctor_id,
    lessonId: raw.lesson_id,
    completionMethod: raw.completion_method,
    testAttemptId: raw.test_attempt_id ?? null,
    completedAt: raw.completed_at,
    createdAt: raw.created_at,
  };
}

export function adaptNextShift(raw: RawNextShift): NextShiftResponse {
  return {
    slot: raw.slot
      ? {
          id: raw.slot.id,
          slotDate: raw.slot.slot_date,
          shift: raw.slot.shift,
          team: {
            id: raw.slot.team?.id ?? null,
            name: raw.slot.team?.name ?? null,
          },
          sector: {
            id: raw.slot.sector?.id ?? null,
            name: raw.slot.sector?.name ?? null,
          },
        }
      : null,
  };
}

export function adaptMyTeamSummary(raw: RawMyTeamSummary): MyTeamSummary {
  return {
    teams: (raw.teams ?? []).map((team) => ({
      id: team.id,
      name: team.name,
      sectorId: team.sector_id ?? null,
      sectorName: team.sector_name ?? null,
      myRole: team.my_role,
      isPrimary: team.is_primary,
    })),
  };
}

export function adaptEducationalIntervention(
  raw: RawEducationalIntervention
): EducationalInterventionDomain {
  return {
    id: raw.id,
    hospitalId: raw.hospital_id,
    teamId: raw.team_id,
    teamName: raw.team_name ?? null,
    doctorId: raw.doctor_id ?? null,
    doctorName: raw.doctor_name ?? null,
    trackId: raw.track_id ?? null,
    doubtId: raw.doubt_id ?? null,
    originType: raw.origin_type ?? null,
    originFactor: raw.origin_factor ?? null,
    riskFactorType: raw.risk_factor_type ?? null,
    title: raw.title,
    description: raw.description ?? null,
    status: raw.status,
    responsibleId: raw.responsible_id ?? null,
    dueDate: raw.due_date ?? null,
    resultNote: raw.result_note ?? null,
    isOverdue: raw.is_overdue,
    createdBy: raw.created_by ?? null,
    updatedBy: raw.updated_by ?? null,
    createdAt: raw.created_at,
    updatedAt: raw.updated_at,
  };
}
