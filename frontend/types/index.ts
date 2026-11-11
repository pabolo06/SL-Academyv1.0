/**
 * SL Academy Platform - TypeScript Types
 * Shared type definitions for the frontend
 */

// User and Authentication Types
export type UserRole = 'manager' | 'doctor' | 'admin';

export interface UserProfile {
  id: string;
  email: string;
  role: UserRole;
  hospital_id: string;
  hospital_name?: string;
  is_focal_point?: boolean;
  display_name?: string;
  created_at?: string;
  updated_at?: string;
}

export interface LoginCredentials {
  email: string;
  password: string;
}

export interface AuthResponse {
  success: boolean;
  message: string;
  user?: UserProfile;
}

// Track and Lesson Types
export interface Track {
  id: string;
  hospital_id: string;
  title: string;
  description?: string;
  lesson_count?: number;
  created_at: string;
  updated_at: string;
  deleted_at?: string;
}

export interface TrackAttachment {
  id: string;
  track_id: string;
  file_name: string;
  file_size_bytes: number;
  content_type: string;
  created_at: string;
}

export interface TrackModule {
  id: string;
  track_id: string;
  title: string;
  description?: string;
  position: number;
  created_at: string;
  deleted_at?: string;
}

export interface Lesson {
  id: string;
  track_id: string;
  /** Módulo que agrupa a aula. null = aula solta, exibida em "Geral". */
  module_id?: string | null;
  title: string;
  description?: string;
  video_url: string;
  duration_seconds: number;
  position: number;
  created_at: string;
  updated_at: string;
  deleted_at?: string;
}

export interface LessonDetail extends Lesson {
  track?: Track;
  pre_test_questions_count?: number;
  post_test_questions_count?: number;
}

// On-Call (Sobreaviso) Types

export interface OnCallSpecialty {
  id: string;
  name: string;
  position: number;
  is_active: boolean;
  created_at?: string;
}

export interface OnCallContact {
  id: string;
  specialty_id: string;
  full_name: string;
  /** Sempre em E.164 (+5511999998888) — o backend normaliza na escrita. */
  phone: string;
  crm?: string | null;
  notes?: string | null;
  profile_id?: string | null;
  is_active: boolean;
  created_at?: string;
}

export interface OnCallAssignment {
  id: string;
  specialty_id: string;
  specialty_name: string;
  specialty_is_active?: boolean;
  contact_id: string;
  contact_name: string;
  contact_is_active?: boolean;
  phone: string;
  crm?: string | null;
  starts_at: string;
  ends_at: string;
  notes?: string | null;
}

export interface OnCallNowEntry {
  specialty_id: string;
  specialty_name: string;
  specialty_is_active?: boolean;
  /** Vazio = especialidade sem cobertura agora (diferente de não cadastrada). */
  on_call: OnCallAssignment[];
}

export interface OnCallNowResponse {
  as_of: string;
  timezone: string;
  specialties: OnCallNowEntry[];
}

export interface OnCallRosterResponse {
  start: string;
  end: string;
  timezone: string;
  assignments: OnCallAssignment[];
}

/**
 * Transport contract for materializing on-call assignments from configured
 * hospital shifts. It intentionally has no tenant, specialty, or time fields:
 * the backend resolves those from the authenticated session and shift IDs.
 */
export interface OnCallAssignmentsBulkInput {
  contact_id: string;
  dates: string[];
  shift_ids: string[];
}

export interface OnCallAssignmentsBulkResponse {
  created_count: number;
}

// Schedule and Shift Types

/**
 * A shift key configured by the hospital (`hospital_shifts.key`), e.g. 'morning'
 * or 'plantao-12h'. No longer a fixed union: each hospital defines its own set in
 * the schedule settings panel, so the valid values are only known at runtime.
 */
export type ShiftType = string;
export type ScheduleStatus = 'draft' | 'published';

export type ShiftColor = 'amber' | 'blue' | 'violet' | 'emerald' | 'rose' | 'cyan';

export interface HospitalShift {
  id: string;
  key: ShiftType;
  label: string;
  startTime: string; // HH:MM
  endTime: string; // HH:MM — earlier than startTime means it crosses midnight
  color: ShiftColor;
  position: number;
  isActive: boolean;
}

export interface HospitalShiftApi {
  id: string;
  key: string;
  label: string;
  start_time: string;
  end_time: string;
  color: ShiftColor;
  position: number;
  is_active: boolean;
}

export interface HospitalShiftPayload {
  label: string;
  startTime: string;
  endTime: string;
  color: ShiftColor;
  key?: string;
  position?: number;
}

export interface Doctor {
  id: string;
  fullName: string;
  email?: string;
}

export interface ScheduleSlot {
  id: string;
  scheduleId: string;
  doctorId: string;
  teamId: string | null;
  teamName?: string | null;
  sectorId?: string | null;
  sectorName?: string | null;
  shiftType: ShiftType;
  isUnclassified: boolean;
  doctorEmail: string;
  slotDate: string; // YYYY-MM-DD
  /** @deprecated Use shiftType. Kept only for legacy components during migration. */
  shift: ShiftType;
  notes?: string;
  createdAt: string;
}

export interface Schedule {
  id: string;
  hospitalId: string;
  weekStart: string; // YYYY-MM-DD (Monday)
  status: ScheduleStatus;
  createdBy?: string;
  createdAt: string;
  updatedAt: string;
  slots: ScheduleSlot[];
}

export interface ScheduleSlotCreate {
  doctorId: string;
  teamId: string;
  slotDate: string; // YYYY-MM-DD
  shiftType: ShiftType;
  notes?: string;
}

export interface ScheduleBulkResult {
  created: ScheduleSlot[];
  skipped: number;
  skippedPublishedWeeks: string[];
}

export interface ScheduleCopyRequest {
  sourceStart: string;
  sourceEnd: string;
  targetStart: string;
}

export interface ScheduleSlotUpdate extends ScheduleSlotCreate {}

export interface ScheduleSlotTeamUpdate {
  teamId: string;
}

export interface DoctorApi {
  id: string;
  full_name: string;
  email?: string;
}

export interface ScheduleSlotApi {
  id: string;
  schedule_id: string;
  doctor_id: string;
  team_id?: string | null;
  team_name?: string | null;
  sector_id?: string | null;
  sector_name?: string | null;
  is_unclassified?: boolean;
  doctor_email?: string | null;
  slot_date: string;
  shift_type: ShiftType;
  shift?: ShiftType;
  notes?: string | null;
  created_at: string;
}

export interface ScheduleApi {
  id: string;
  hospital_id: string;
  week_start: string;
  status: ScheduleStatus;
  created_by?: string | null;
  created_at: string;
  updated_at: string;
  schedule_slots?: ScheduleSlotApi[] | null;
}

export interface ScheduleSlotCreateApi {
  doctor_id: string;
  team_id: string;
  slot_date: string;
  shift_type: ShiftType;
  notes?: string;
}

export interface ScheduleBulkResultApi {
  created: ScheduleSlotApi[];
  skipped: number;
  skipped_published_weeks: string[];
}

export interface ScheduleSlotTeamUpdateApi {
  team_id: string;
}

export interface BillingExportParams {
  year: number;
  month: number;
}

export type BillingExportResult =
  | { kind: 'no_data' }
  | { kind: 'file'; blob: Blob; filename: string };

// Question and Test Types
export type QuestionType = 'pre' | 'post';

export interface Question {
  id: string;
  lesson_id: string;
  type: QuestionType;
  question_text: string;
  options: string[];
}

export interface QuestionAdmin extends Question {
  correct_option_index: number;
  created_at?: string;
}

export interface QuestionCreate {
  lesson_id: string;
  type: QuestionType;
  question_text: string;
  options: string[];
  correct_option_index: number;
}

export interface TestAttemptAnswer {
  question_id: string;
  selected_option_index: number;
}

export interface TestAttemptCreate {
  lesson_id: string;
  type: QuestionType;
  answers: TestAttemptAnswer[];
}

export interface TestAttempt {
  id: string;
  profile_id: string;
  lesson_id: string;
  type: QuestionType;
  score: number;
  answers: Record<string, number>;
  created_at: string;
}

// Doubt Types
export type DoubtStatus = 'pending' | 'answered';

export interface DoubtCreate {
  lesson_id: string;
  text: string;
  image_url?: string;
}

export interface Doubt {
  id: string;
  profile_id: string;
  lesson_id: string;
  text: string;
  image_url?: string;
  status: DoubtStatus;
  answer?: string;
  answered_by?: string;
  answered_by_name?: string;
  answered_at?: string;
  ai_summary?: string;
  created_at: string;
  updated_at: string;
}

// Indicator Types
export interface Indicator {
  id: string;
  hospital_id: string;
  name: string;
  category: string;
  value: number;
  reference_date: string;
  unit?: string;
  notes?: string;
  created_at: string;
  updated_at: string;
}

export interface IndicatorImportRow {
  name: string;
  category: string;
  value: number;
  reference_date: string;
  unit?: string;
  notes?: string;
}

export interface IndicatorImportError {
  row: number;
  error: string;
  data?: Record<string, unknown>;
}

export interface IndicatorImportResult {
  success_count: number;
  error_count: number;
  errors: IndicatorImportError[];
}

// AI Chat Types
export interface ChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface AssistantRequest {
  messages: ChatMessage[];
  context?: string;
}

export interface AssistantResponse {
  response: string;
  role: string;
  timestamp: string;
}

export type AsyncTaskStatus = 'PENDING' | 'PROCESSING' | 'SUCCESS' | 'FAILURE' | 'RETRY';

export interface AiTaskAccepted {
  task_id: string;
  status: 'PENDING';
  message?: string;
}

export interface AiTaskStatus {
  task_id: string;
  status: AsyncTaskStatus;
  result?: AssistantResponse | null;
  error?: string | null;
}

// AI Recommendation Types
export interface RecommendationRequest {
  lesson_id: string;
  pre_test_score: number;
  post_test_score: number;
}

export interface RecommendationItem {
  lesson_id: string;
  lesson_title: string;
  reason: string;
}

export interface RecommendationResponse {
  recommendations: RecommendationItem[];
}

// API Response Types
export interface ApiError {
  message: string;
  status_code: number;
  details?: unknown;
}

export interface ApiResponse<T> {
  data?: T;
  error?: ApiError;
}

// Form Types
export interface FormErrors {
  [key: string]: string;
}

// Video Progress Types
export interface VideoProgress {
  lesson_id: string;
  progress: number;
  completed: boolean;
  last_position: number;
  updated_at: string;
}

// Micro-Learning Types
/** A doctor's own pending recertification, from /api/occupational/micro-learning/mine. */
export interface MyRecertificationTask {
  id: string;
  track_id: string;
  status: 'pending' | 'passed' | 'failed';
  due_date: string;
  created_at: string;
  tracks?: { title: string } | null;
}

export interface MicroLearningTask {
  id: string;
  doctor_id: string;
  track_id: string;
  hospital_id: string;
  status: 'pending' | 'passed' | 'failed';
  due_date: string;
  created_at: string;
  profiles?: { full_name: string };
  tracks?: { title: string };
}

// Watcher / Clinical Alert Types
export type AlertSeverity = 'info' | 'warning' | 'critical';

export interface WatcherAlert {
  id: string;
  hospital_id: string;
  track_id?: string;
  source: string;
  title: string;
  url?: string;
  summary?: string;
  severity: AlertSeverity;
  is_read: boolean;
  created_at: string;
}

// Shift Swap Types
export type SwapStatus =
  | 'pending'
  | 'approved'
  | 'rejected'
  | 'cancelled'
  | 'PENDING_PEER'
  | 'PENDING_MANAGER'
  | 'APPROVED_MANUAL'
  | 'APPROVED_AUTO'
  | 'REJECTED'
  | 'CANCELLED';

export interface SwapConstraintWarning {
  code: string;
  message: string;
  severity: 'error' | 'warning';
}

export interface SwapConstraintsResult {
  isValid: boolean;
  warnings: SwapConstraintWarning[];
}

export type BatchSwapConstraintsResult = Record<string, SwapConstraintsResult>;

export interface SwapConstraintsResultApi {
  is_valid: boolean;
  warnings: SwapConstraintWarning[];
}

export type BatchSwapConstraintsResultApi = Record<string, SwapConstraintsResultApi>;

export interface SwapCandidate {
  doctorId: string;
  doctorName: string;
  role: string;
  eligible: boolean;
  isAvailable: boolean;
  blockedReason?: string | null;
}

export interface SwapCandidateApi {
  doctor_id: string;
  doctor_name: string;
  role?: string | null;
  eligible: boolean;
  is_available: boolean;
  blocked_reason?: string | null;
}

export interface SwapCandidatesResponse {
  slotId: string;
  teamId: string;
  teamName: string;
  sectorName: string;
  candidates: SwapCandidate[];
}

export interface SwapCandidatesResponseApi {
  slot_id: string;
  team_id: string;
  team_name: string;
  sector_name: string;
  candidates: SwapCandidateApi[];
}

export interface ShiftSwapRequest {
  id: string;
  hospitalId: string;
  requesterId: string;
  targetId: string;
  slotId: string;
  reason?: string;
  status: SwapStatus;
  decidedBy?: string;
  decidedAt?: string;
  autoApprovedReason?: Record<string, unknown> | null;
  createdAt: string;
  updatedAt?: string;
  requesterName?: string | null;
  targetName?: string | null;
  slotDate?: string | null;
  slotShift?: ShiftType | null;
  shiftType?: ShiftType | null;
  teamId?: string | null;
  teamName?: string | null;
  sectorId?: string | null;
  sectorName?: string | null;
  isUnclassified: boolean;
  newDoctorId?: string | null;
}

export interface ShiftSwapRequestApi {
  id: string;
  hospital_id: string;
  requester_id: string;
  target_id: string;
  slot_id: string;
  reason?: string | null;
  status: SwapStatus;
  decided_by?: string | null;
  decided_at?: string | null;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  auto_approved_reason?: Record<string, unknown> | null;
  created_at: string;
  updated_at?: string | null;
  requester_name?: string | null;
  target_name?: string | null;
  slot_date?: string | null;
  slot_shift?: ShiftType | null;
  shift_type?: ShiftType | null;
  team_id?: string | null;
  team_name?: string | null;
  sector_id?: string | null;
  sector_name?: string | null;
  is_unclassified?: boolean;
  new_doctor_id?: string | null;
}

export interface RosteringChatMessage {
  role: 'user' | 'assistant';
  content: string;
}

export interface RosteringChatResponse {
  reply: string;
  tool_calls_made: string[];
  swap_created: boolean;
}

// CDSS (Clinical Decision Support) Types
export interface CdssCitation {
  lesson_id: string;
  title: string;
  track_title: string;
  similarity: number;
}

export type CdssConfidence = 'high' | 'medium' | 'low' | 'no_context' | 'unavailable' | 'error';

export interface CdssResponse {
  answer: string;
  citations: CdssCitation[];
  confidence: CdssConfidence;
  sources_found: number;
}

export interface CdssTaskAccepted {
  task_id: string;
  status: 'PENDING';
  message: string;
}

export interface CdssTaskStatus {
  task_id: string;
  status: AsyncTaskStatus;
  result: CdssResponse | null;
  error?: string | null;
}

// User Management Types
export type ActivationStatus = 'active' | 'pending';

export interface User {
  id: string;
  email?: string;
  full_name: string;
  role: 'doctor' | 'manager' | 'admin';
  is_focal_point: boolean;
  hospital_id?: string;
  primary_team?: PrimaryTeamRef | null;
  activation_status?: ActivationStatus;
  activated_at?: string | null;
  last_sign_in_at?: string | null;
  is_active?: boolean;
  created_at: string;
  deleted_at?: string | null;
}

export interface AdminUser extends User {
  email: string;
  activation_status: ActivationStatus;
  activated_at: string | null;
  last_sign_in_at: string | null;
  is_active: boolean;
}

export interface ResendInviteResponse {
  user_id: string;
  email: string;
  status: 'resent';
  invite_link: string;
}

export interface ResendInviteViewModel {
  userId: string;
  email: string;
  status: 'resent';
  inviteLink: string;
}

export type ResendInviteStatus = 'released' | 'processing' | 'completed' | 'ambiguous';

export interface ResendInviteStatusResponse {
  user_id: string;
  status: ResendInviteStatus;
  invite_link: string | null;
}

export interface ResendInviteStatusViewModel {
  userId: string;
  status: ResendInviteStatus;
  inviteLink: string | null;
}

export interface CreateUserRequest {
  email: string;
  full_name: string;
  role: 'manager' | 'doctor';
}

// ── Managerial Types ─────────────────────────────────────────────────────────

export type RiskLevel = 'Alto' | 'Medio' | 'Baixo';
export type ManagerRiskLevel = RiskLevel;
type LegacyRiskLevel = RiskLevel;
export type Criticality = 'Critica' | 'Alta' | 'Media' | 'Baixa';
export type OperationalStatus = 'Dentro do SLA' | 'SLA estourado' | 'Recorrente';
export type ManagerAISourceType =
  | 'cockpit'
  | 'doubt'
  | 'track'
  | 'team_dossier'
  | 'doctor_dossier';

export type RiskFactorType =
  | 'doubt'
  | 'track'
  | 'test'
  | 'engagement'
  | 'inactivity'
  | 'schedule'
  | 'intervention';

export interface ManagerRef {
  id: string;
  name: string;
}

export type TeamAssignmentRole = 'member' | 'lead' | 'supervisor' | 'support';

export interface HospitalSector {
  id: string;
  name: string;
  description?: string | null;
  isActive: boolean;
}

export interface HospitalSectorCreate {
  name: string;
  description?: string | null;
}

export interface HospitalTeam {
  id: string;
  sectorId?: string | null;
  sectorName?: string | null;
  name: string;
  description?: string | null;
  isActive: boolean;
  activeDoctorsCount: number;
  members: HospitalTeamMember[];
}

export interface HospitalTeamListItem extends HospitalTeam {
}

export interface HospitalTeamMember {
  assignmentId: string;
  doctorId: string;
  doctorName: string;
  role: TeamAssignmentRole;
  isPrimary: boolean;
  startedAt: string;
}

export interface HospitalTeamCreate {
  name: string;
  sectorId?: string | null;
  newSectorName?: string | null;
  description?: string | null;
}

export interface HospitalTeamUpdate {
  name?: string;
  sectorId?: string | null;
  newSectorName?: string | null;
  description?: string | null;
  isActive?: boolean;
}

export interface DoctorTeamAssignment {
  id: string;
  hospitalId: string;
  doctorId: string;
  teamId: string;
  role: TeamAssignmentRole;
  isPrimary: boolean;
  assignedBy?: string | null;
  startedAt: string;
  endedAt?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface DoctorTeamAssignmentCreate {
  doctorId: string;
  role: TeamAssignmentRole;
  isPrimary: boolean;
}

export interface DoctorTeamAssignmentUpdate {
  role?: TeamAssignmentRole;
  isPrimary?: boolean;
}

export interface MyTeamMember {
  doctorId: string;
  doctorName: string;
  role: TeamAssignmentRole;
  isPrimary: boolean;
  todayStatus: 'on_shift' | 'off_shift';
}

export interface MyTeamSlot {
  id: string;
  doctorId: string;
  doctorName: string;
  slotDate: string;
  shift: string;
  shiftType: string;
  startTime?: string | null;
  endTime?: string | null;
}

export interface MyTeamItem {
  id: string;
  name: string;
  sectorId?: string | null;
  sectorName?: string | null;
  description?: string | null;
  myRole: TeamAssignmentRole;
  isPrimary: boolean;
  members: MyTeamMember[];
  todaySlots: MyTeamSlot[];
}

export interface MyTeamResponse {
  date: string;
  teams: MyTeamItem[];
}

// Doctor home and mandatory-learning domain contracts. API payloads are
// snake_case and are normalized by the API adapters before reaching UI code.
export type CampaignStatus = 'draft' | 'active' | 'archived';
export type CampaignOverrideAction = 'include' | 'exclude';
export type LessonCompletionMethod = 'post_test' | 'lesson_marker';

export interface MandatoryCampaignTeamScope {
  teamId: string;
  teamName: string;
}

export interface MandatoryCampaignSectorScope {
  sectorId: string;
  sectorName: string;
}

export interface MandatoryCampaignDoctorOverride {
  doctorId: string;
  action: CampaignOverrideAction;
}

export interface MandatoryCampaignAssignmentSummary {
  currentCount: number;
  completedCount: number;
  pendingCount: number;
  exitedCount: number;
}

export interface MandatoryCampaignScope {
  teams: MandatoryCampaignTeamScope[];
  sectors: MandatoryCampaignSectorScope[];
  doctorOverrides: MandatoryCampaignDoctorOverride[];
}

export interface MandatoryCampaignListItem {
  id: string;
  trackId: string;
  trackTitle: string;
  status: CampaignStatus;
  originalDueDate?: string | null;
  currentDueDate?: string | null;
  activatedAt?: string | null;
  activatedBy?: string | null;
  archivedAt?: string | null;
  createdBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface MandatoryCampaignResponse extends MandatoryCampaignListItem {
  hospitalId: string;
}

export interface MandatoryCampaign extends MandatoryCampaignListItem {
  teamScopes: MandatoryCampaignTeamScope[];
  sectorScopes: MandatoryCampaignSectorScope[];
  doctorOverrides: MandatoryCampaignDoctorOverride[];
  assignmentSummary: MandatoryCampaignAssignmentSummary;
}

export type Campaign = MandatoryCampaign;
export type CampaignListResponse = MandatoryCampaignListResponse;

export interface MandatoryCampaignListResponse {
  items: MandatoryCampaignListItem[];
  nextCursor?: string | null;
}

export interface MandatoryCampaignCreate {
  trackId: string;
}

export interface MandatoryCampaignScopeReplace {
  teamIds: string[];
  sectorIds: string[];
  doctorOverrides: MandatoryCampaignDoctorOverride[];
}

export interface MandatoryCampaignActivate {
  currentDueDate: string;
}

export interface MandatoryCampaignDueDateUpdate {
  currentDueDate: string;
}

export interface MandatoryCampaignStatusResponse {
  id: string;
  status: CampaignStatus;
  activatedAt?: string | null;
  archivedAt?: string | null;
  originalDueDate?: string | null;
  currentDueDate?: string | null;
  assignmentSummary?: MandatoryCampaignAssignmentSummary | null;
}

export interface MandatoryNextLesson {
  lesson: {
    id: string;
    trackId: string;
    title: string;
    description?: string | null;
    videoUrl: string;
    durationSeconds: number;
    position: number;
  };
  track: {
    id: string;
    title: string;
  };
  campaignId: string;
  applicableDueDate: string;
  activatedAt: string;
  isOverdue: boolean;
  completionMethod: LessonCompletionMethod;
  startUrl: string;
}

export interface MandatoryNoNextLesson {
  lesson: null;
}

export type MandatoryNextLessonResponse = MandatoryNextLesson | MandatoryNoNextLesson;

export interface LessonCompletionInput {
  completionMethod: LessonCompletionMethod;
  testAttemptId?: string;
  completedAt?: string;
}

export interface LessonCompletion {
  id: string;
  hospitalId: string;
  doctorId: string;
  lessonId: string;
  completionMethod: LessonCompletionMethod;
  testAttemptId?: string | null;
  completedAt: string;
  createdAt: string;
}

export interface NextShiftTeam {
  id?: string | null;
  name?: string | null;
}

export interface NextShiftSector {
  id?: string | null;
  name?: string | null;
}

export interface NextShiftSlot {
  id: string;
  slotDate: string;
  shift: string;
  team: NextShiftTeam;
  sector: NextShiftSector;
}

export interface NextShiftResponse {
  slot: NextShiftSlot | null;
}

export interface MyTeamSummaryItem {
  id: string;
  name: string;
  sectorId?: string | null;
  sectorName?: string | null;
  myRole: TeamAssignmentRole;
  isPrimary: boolean;
}

export interface MyTeamSummary {
  teams: MyTeamSummaryItem[];
}

export type ApiRiskLevel = 'high' | 'medium' | 'low';

export interface CockpitDomainFilters {
  riskLevel?: RiskLevel | null;
  teamId?: string | null;
  trackId?: string | null;
  doubtStatus?: DoubtStatus | null;
  hasScheduleExposure?: boolean | null;
}

export interface EducationalInterventionDomain {
  id: string;
  hospitalId: string;
  teamId: string;
  teamName?: string | null;
  doctorId?: string | null;
  doctorName?: string | null;
  trackId?: string | null;
  doubtId?: string | null;
  originType?: string | null;
  originFactor?: string | null;
  riskFactorType?: RiskFactorType | null;
  title: string;
  description?: string | null;
  status: InterventionStatus;
  responsibleId?: string | null;
  dueDate?: string | null;
  resultNote?: string | null;
  isOverdue: boolean;
  createdBy?: string | null;
  updatedBy?: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface PrimaryTeamRef {
  id: string;
  name: string;
}

export interface RiskEvidence {
  source: string;
  label: string;
  value?: string | null;
  referenceId?: string | null;
  occurredAt?: string | null;
}

export interface ManagerCockpitRiskFactor {
  type: RiskFactorType;
  label: string;
  score: number;
  evidences: RiskEvidence[];
}

export interface ManagerCockpitRiskCounters {
  doctorsCount: number;
  pendingDoubtsCount: number;
  criticalDoubtsCount: number;
  delayedTracksCount: number;
  lowTestScoreCount: number;
  inactiveDoctorsCount: number;
  openInterventionsCount: number;
  overdueInterventionsCount: number;
  scheduleExposuresCount: number;
}

export interface ManagerCockpitAction {
  type: string;
  label: string;
  href: string;
  enabled?: boolean;
  evidenceIds?: string[];
  disabledReason?: string | null;
}

export interface ManagerCockpitItem {
  team: ManagerRef;
  riskLevel: RiskLevel;
  riskFactors: ManagerCockpitRiskFactor[];
  counters: ManagerCockpitRiskCounters;
  actions: ManagerCockpitAction[];
  partialData: boolean;
  partialDataReason?: string | null;
}

export interface ManagerCockpitFilters {
  riskLevel?: RiskLevel | null;
  teamId?: string | null;
  trackId?: string | null;
  doubtStatus?: 'pending' | 'answered' | null;
  hasScheduleExposure?: boolean | null;
  cursor?: string | null;
}

export interface ManagerCockpitResponse {
  filters: ManagerCockpitFilters;
  availableFilters: { teams: ManagerRef[] };
  items: ManagerCockpitItem[];
  generatedAt: string;
  nextCursor?: string | null;
}

// Kept for legacy tests and screens that still model the transport response.
// New API clients must return ManagerCockpitResponse instead.
export interface CockpitRiskFactor {
  type: RiskFactorType;
  label: string;
  score: number;
  evidences: LegacyRiskEvidence[];
}

interface LegacyRiskEvidence {
  source: string;
  label: string;
  value?: string | null;
  reference_id?: string | null;
  occurred_at?: string | null;
}

export interface CockpitRiskCounters {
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

export interface CockpitAction {
  type: string;
  label: string;
  href: string;
  enabled?: boolean;
  evidence_ids?: string[];
  disabled_reason?: string | null;
}

export interface CockpitItem {
  team: ManagerRef;
  risk_level: LegacyRiskLevel;
  risk_factors: CockpitRiskFactor[];
  counters: CockpitRiskCounters;
  actions: CockpitAction[];
  partial_data: boolean;
  partial_data_reason?: string | null;
}

export interface CockpitFilters {
  risk_level?: ApiRiskLevel | null;
  team_id?: string | null;
  track_id?: string | null;
  doubt_status?: 'pending' | 'answered' | null;
  has_schedule_exposure?: boolean | null;
}

export interface CockpitResponse {
  filters: CockpitFilters;
  available_filters: { teams: ManagerRef[] };
  items: CockpitItem[];
  generated_at: string;
  next_cursor?: string | null;
}

export interface DoctorRiskSummary {
  doctor: ManagerRef;
  risk_level: ApiRiskLevel;
  risk_factors: CockpitRiskFactor[];
  counters: CockpitRiskCounters;
}

export interface TrackDossierSummary {
  track: ManagerRef;
  completion_rate: number;
  delayed_count: number;
  average_score?: number | null;
}

export interface DoubtDossierSummary {
  id: string;
  doctor: ManagerRef;
  track: ManagerRef;
  status: DoubtStatus;
  criticality?: Criticality | null;
  theme?: string | null;
  created_at: string;
}

export interface InterventionDossierSummary {
  id: string;
  title: string;
  status: InterventionStatus;
  team?: ManagerRef | null;
  doctor?: ManagerRef | null;
  track?: ManagerRef | null;
  due_date?: string | null;
  is_overdue: boolean;
}

export interface ScheduleSignal {
  required_track?: ManagerRef | null;
  slots_count: number;
  exposed_doctors_count: number;
  uncertified_doctors_count: number;
}

export interface TeamDossier {
  team: ManagerRef;
  risk_level: ApiRiskLevel;
  risk_factors: CockpitRiskFactor[];
  doctors: DoctorRiskSummary[];
  critical_tracks: TrackDossierSummary[];
  critical_doubts: DoubtDossierSummary[];
  interventions: InterventionDossierSummary[];
  schedule_signals: ScheduleSignal[];
  partial_data: string[];
}

export interface DoctorTrackDossierSummary {
  track: ManagerRef;
  completion_rate: number;
  pre_test_avg?: number | null;
  post_test_avg?: number | null;
  delayed_lessons_count: number;
}

export interface DoctorEngagementSummary {
  last_activity_at?: string | null;
  completed_lessons_count: number;
  pending_doubts_count: number;
  open_interventions_count: number;
}

export interface DoctorDossier {
  doctor: ManagerRef;
  primary_team?: ManagerRef | null;
  risk_level: ApiRiskLevel;
  risk_factors: CockpitRiskFactor[];
  tracks: DoctorTrackDossierSummary[];
  doubts: DoubtDossierSummary[];
  engagement: DoctorEngagementSummary;
  interventions: InterventionDossierSummary[];
  schedule_signals: ScheduleSignal[];
  partial_data: string[];
}

export interface WrongQuestionSummary {
  question_id: string;
  lesson_id: string;
  question_text: string;
  wrong_count: number;
}

export interface TrackManagementIndicator {
  track: ManagerRef;
  completion_rate: number;
  delayed_count: number;
  pre_test_avg?: number | null;
  post_test_avg?: number | null;
  top_wrong_questions: WrongQuestionSummary[];
  risk_teams: ManagerRef[];
  risk_doctors: ManagerRef[];
  partial_data: string[];
}

export interface TrackManagementIndicatorsFilters {
  track_id?: string | null;
  team_id?: string | null;
}

export interface TrackManagementIndicatorsResponse {
  filters: TrackManagementIndicatorsFilters;
  items: TrackManagementIndicator[];
  generated_at: string;
}

export interface ManagerialDoubtItem extends Doubt {
  doctor: ManagerRef;
  primary_team?: ManagerRef | null;
  lesson: ManagerRef;
  track: ManagerRef;
  criticality?: Criticality | null;
  criticality_source?: string | null;
  criticality_reviewed_by?: string | null;
  criticality_reviewed_at?: string | null;
  theme?: string | null;
  theme_reviewed_by?: string | null;
  theme_reviewed_at?: string | null;
  sla_due_at: string;
  is_sla_breached: boolean;
  is_recurring: boolean;
  operational_status: OperationalStatus;
}

export interface ManagerialDoubtGroup {
  id?: string | null;
  name: string;
  count: number;
  critical_count: number;
  sla_breached_count: number;
}

export interface ManagerialDoubtGroups {
  team: ManagerialDoubtGroup[];
  track: ManagerialDoubtGroup[];
  theme: ManagerialDoubtGroup[];
}

export interface ManagerialDoubtsResponse {
  items: ManagerialDoubtItem[];
  groups: ManagerialDoubtGroups;
  count: number;
  critical_count: number;
  sla_breached_count: number;
}

export interface ManagerialDoubtFilters {
  status?: DoubtStatus | null;
  track_id?: string | null;
  lesson_id?: string | null;
  team_id?: string | null;
  criticality?: Criticality | null;
  operational_status?: OperationalStatus | null;
  theme?: string | null;
  search?: string | null;
}

export interface DoubtCriticalityUpdate {
  criticality: Criticality;
  theme?: string | null;
}

// ── Educational Intervention Types ──────────────────────────────────────────

export type InterventionStatus = 'open' | 'in_progress' | 'completed' | 'cancelled';

export type EducationalIntervention = EducationalInterventionDomain;

export interface InterventionCreate {
  teamId: string;
  doctorId?: string;
  trackId?: string;
  doubtId?: string;
  originType?: string;
  originFactor?: string;
  riskFactorType?: RiskFactorType;
  title: string;
  description?: string;
  responsibleId?: string;
  dueDate?: string;
}

export interface InterventionUpdate {
  title?: string;
  description?: string;
  status?: InterventionStatus;
  responsibleId?: string;
  dueDate?: string;
  resultNote?: string;
}

export interface InterventionFilters {
  teamId?: string | null;
  doctorId?: string | null;
  trackId?: string | null;
  doubtId?: string | null;
  status?: InterventionStatus | null;
  isOverdue?: boolean | null;
}

export interface ManagerAIQueuedResponse {
  task_id: string;
  status: 'queued';
}

export interface ManagerAIInterventionSuggestionRequest {
  source_type: ManagerAISourceType;
  team_id?: string;
  doctor_id?: string;
  track_id?: string;
  doubt_id?: string;
  factors?: CockpitRiskFactor[];
}

export interface ManagerAIInterventionSuggestionResult {
  title: string;
  description: string;
  team_id: string;
  doctor_id?: string | null;
  due_date?: string | null;
  origin_type: 'ai_suggestion';
  factors_used: string[];
}

export interface ManagerAIPatternSummaryRequest {
  source_type?: ManagerAISourceType;
  team_id?: string;
  track_id?: string;
  theme?: string;
  period_start?: string;
  period_end?: string;
  factors?: CockpitRiskFactor[];
}

export interface ManagerAIPatternSummaryResult {
  summary: string;
  factors_used: string[];
}

export type ManagerAITaskStatusValue = 'PENDING' | 'STARTED' | 'SUCCESS' | 'FAILURE' | 'REVOKED';

export interface ManagerAITaskStatus<T = unknown> {
  task_id: string;
  status: ManagerAITaskStatusValue;
  result?: T | null;
  error?: string | null;
}

// ── PA Results Types ─────────────────────────────────────────────────────────

export type PACampaignStatus = 'draft' | 'active' | 'archived';
export type PASelectionSource = 'effective_scope' | 'explicit_inclusion' | 'history' | 't0';
export type PAVersionType = 'initial' | 'correction' | 'void' | 'reopen';
export type PAEntryStatus = 'active' | 'void';
export type PAAnalysisWindowDays = 30 | 60 | 90;
export type PAAnalysisAvailability = 'available' | 'missing' | 'void' | 'excluded';
export type PAAnalysisRateState = 'available' | 'not_applicable';
export type PAAnalysisComparisonState =
  | 'available'
  | 't0_pending'
  | 'window_incomplete'
  | 'inactive_context';
export type PAT0Status = 'fixed' | 'pending';
export type PAT0PendingReason = 'no_eligible_doctors' | 'completion_below_threshold';

export interface PACampaign {
  id: string;
  trackTitle: string;
  status: PACampaignStatus;
  isActive: boolean;
  hasHistory: boolean;
  hasT0: boolean;
}

export interface PASector {
  id: string;
  name: string;
  isActive: boolean;
  selectionSources: PASelectionSource[];
  hasHistory: boolean;
  hasT0: boolean;
}

export interface PAInsurancePlan {
  id: string;
  displayName: string;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

export interface PAInsurancePlanStatus {
  id: string;
  isActive: boolean;
  updatedAt: string;
}

export interface PACounters {
  paVisits: number;
  paOriginatedAdmissions: number;
  wardOriginatedRequests: number;
  wardDenials: number;
  icuOriginatedRequests: number;
  icuAsWardCases: number;
}

export interface PACountersNullable {
  paVisits: number | null;
  paOriginatedAdmissions: number | null;
  wardOriginatedRequests: number | null;
  wardDenials: number | null;
  icuOriginatedRequests: number | null;
  icuAsWardCases: number | null;
}

export interface PAEntry extends PACountersNullable {
  entryId: string;
  sectorId: string;
  insurancePlanId: string;
  competenceMonth: string;
  currentVersionId: string | null;
  status: PAEntryStatus;
  versionType: PAVersionType;
  reason: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
}

export interface PAChangedField {
  field: string;
  previousValue: unknown;
  newValue: unknown;
}

export interface PAVersion extends PACountersNullable {
  entryId: string;
  versionId: string;
  versionType: PAVersionType;
  status: PAEntryStatus;
  sectorId: string;
  insurancePlanId: string;
  competenceMonth: string;
  previousVersionId: string | null;
  reason: string | null;
  createdBy: string;
  createdByName: string;
  createdAt: string;
  changedFields: PAChangedField[];
}

export interface PAListResponse<T> {
  items: T[];
  nextCursor: string | null;
}

export interface PAEntryFilters {
  cursor?: string | null;
  limit?: number;
  sectorId?: string | null;
  insurancePlanId?: string | null;
  competenceFrom?: string | null;
  competenceTo?: string | null;
  includeVoid?: boolean;
}

export interface PAHistoryFilters {
  sectorId: string;
  insurancePlanId: string;
  competenceMonth?: string | null;
  versionType?: PAVersionType | null;
  status?: PAEntryStatus | null;
  entryId?: string | null;
  versionId?: string | null;
  cursor?: string | null;
  limit?: number;
}

export interface PAInsurancePlanStatusUpdate {
  isActive: boolean;
  campaignId?: string | null;
  sectorId?: string | null;
  reason: string;
}

export interface PAEntryCreate extends PACounters {
  sectorId: string;
  competenceMonth: string;
  insurancePlanId: string;
}

export interface PAEntryCorrection extends PACounters {
  expectedVersionId: string;
  reason: string;
}

export interface PAEntryVoid {
  expectedVersionId: string;
  reason: string;
}

export interface PAEntryReopen extends PACounters {
  expectedVersionId: string;
  reason: string;
}

export interface PAAnalysisRate {
  numerator: number | null;
  denominator: number | null;
  percentage: number | null;
  state: PAAnalysisRateState;
}

export interface PAAnalysisRates {
  paConversion: PAAnalysisRate;
  wardDenial: PAAnalysisRate;
  icuReclassification: PAAnalysisRate;
}

export interface PAAnalysisT0 {
  status: PAT0Status;
  pendingReason: PAT0PendingReason | null;
  effectiveAt: string | null;
  fixedAt: string | null;
  eligibleCount: number;
  completedCount: number;
  adherenceState: PAAnalysisRateState;
  adherencePercentage: number | null;
}

export interface PAAnalysisMonthly extends PACountersNullable {
  competenceMonth: string;
  availability: PAAnalysisAvailability;
  rates: PAAnalysisRates;
}

export interface PAConsolidatedPeriod extends PACounters {
  rates: PAAnalysisRates;
}

export interface PAAnalysisPeriod {
  months: string[];
  consolidated: PAConsolidatedPeriod | null;
}

export interface PAAbsoluteDifferences extends PACounters {}

export interface PAPercentagePointDifferences {
  paConversion: number | null;
  wardDenial: number | null;
  icuReclassification: number | null;
}

export interface PAAnalysisComparison {
  state: PAAnalysisComparisonState;
  before: PAAnalysisPeriod;
  after: PAAnalysisPeriod;
  absoluteDifferences: PAAbsoluteDifferences | null;
  percentagePointDifferences: PAPercentagePointDifferences | null;
  label: string;
}

export interface PAAnalysisContext {
  campaignId: string;
  sectorId: string;
  insurancePlanId: string;
  windowDays: PAAnalysisWindowDays;
  campaignActive: boolean;
  sectorActive: boolean;
  insurancePlanActive: boolean;
}

export interface PAAnalysis {
  context: PAAnalysisContext;
  t0: PAAnalysisT0;
  monthly: PAAnalysisMonthly[];
  comparison: PAAnalysisComparison;
  pendingCompetences: string[];
  voidCompetences: string[];
}

export interface PAContext {
  campaignId: string;
  sectorId: string;
  insurancePlanId: string;
  windowDays: PAAnalysisWindowDays;
}
