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
  is_active: boolean;
  created_at: string;
  updated_at: string;
  deleted_at?: string;
}

export interface Lesson {
  id: string;
  track_id: string;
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

// Schedule and Shift Types
export type ShiftType = 'morning' | 'afternoon' | 'night';
export type ScheduleStatus = 'draft' | 'published';

export interface CustomShift {
  id: ShiftType;
  label: string;
  startTime: string;
  endTime: string;
  color: 'amber' | 'blue' | 'violet' | 'emerald' | 'rose' | 'cyan';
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
  doctorEmail: string;
  slotDate: string; // YYYY-MM-DD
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
  slotDate: string; // YYYY-MM-DD
  shift: ShiftType;
  notes?: string;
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
  doctor_email?: string | null;
  slot_date: string;
  shift: ShiftType;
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
  slot_date: string;
  shift: ShiftType;
  notes?: string;
}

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

// Occupational Health Types
export type OccupationalRiskLevel = 'high' | 'medium' | 'low';

export interface OccupationalAlert {
  id: string;
  doctor_id: string;
  hospital_id: string;
  risk_level: OccupationalRiskLevel;
  triggers: string[];
  is_acknowledged: boolean;
  created_at: string;
  profiles?: { full_name: string };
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

export interface ShiftSwapRequest {
  id: string;
  hospitalId: string;
  requesterId: string;
  targetId: string;
  slotId: string;
  reason?: string;
  status: SwapStatus;
  reviewedBy?: string;
  reviewedAt?: string;
  autoApprovedReason?: Record<string, unknown> | null;
  createdAt: string;
  requesterName?: string | null;
  targetName?: string | null;
  slotDate?: string | null;
  slotShift?: ShiftType | null;
}

export interface ShiftSwapRequestApi {
  id: string;
  hospital_id: string;
  requester_id: string;
  target_id: string;
  slot_id: string;
  reason?: string | null;
  status: SwapStatus;
  reviewed_by?: string | null;
  reviewed_at?: string | null;
  auto_approved_reason?: Record<string, unknown> | null;
  created_at: string;
  requester_name?: string | null;
  target_name?: string | null;
  slot_date?: string | null;
  slot_shift?: ShiftType | null;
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
export interface User {
  id: string;
  email?: string;
  full_name: string;
  role: 'doctor' | 'manager' | 'admin';
  is_focal_point: boolean;
  hospital_id?: string;
  primary_team?: PrimaryTeamRef | null;
  created_at: string;
  deleted_at?: string;
}

export interface CreateUserRequest {
  email: string;
  full_name: string;
  role: 'manager' | 'doctor';
}

// ── Managerial Types ─────────────────────────────────────────────────────────

export type RiskLevel = 'Alto' | 'Medio' | 'Baixo';
export type ManagerRiskLevel = RiskLevel;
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

export interface HospitalTeam {
  id: string;
  hospital_id: string;
  name: string;
  description?: string | null;
  is_active: boolean;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface HospitalTeamListItem extends HospitalTeam {
  active_doctors_count: number;
}

export interface HospitalTeamCreate {
  name: string;
  description?: string | null;
}

export interface HospitalTeamUpdate {
  name?: string;
  description?: string | null;
  is_active?: boolean;
}

export interface DoctorTeamAssignment {
  id: string;
  hospital_id: string;
  doctor_id: string;
  team_id: string;
  is_primary: boolean;
  assigned_by?: string | null;
  created_at: string;
  ended_at?: string | null;
}

export interface PrimaryTeamRef {
  id: string;
  name: string;
}

export interface RiskEvidence {
  source: string;
  label: string;
  value?: string | null;
  reference_id?: string | null;
  occurred_at?: string | null;
}

export interface CockpitRiskFactor {
  type: RiskFactorType;
  label: string;
  score: number;
  evidences: RiskEvidence[];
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
}

export interface CockpitItem {
  team: ManagerRef;
  risk_level: ManagerRiskLevel;
  risk_factors: CockpitRiskFactor[];
  counters: CockpitRiskCounters;
  actions: CockpitAction[];
  partial_data: string[];
}

export interface CockpitFilters {
  risk_level?: ManagerRiskLevel | null;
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
}

export type ManagerCockpitResponse = CockpitResponse;

export interface DoctorRiskSummary {
  doctor: ManagerRef;
  risk_level: RiskLevel;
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
  risk_level: RiskLevel;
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
  risk_level: RiskLevel;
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

export interface EducationalIntervention {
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
  title: string;
  description?: string | null;
  status: InterventionStatus;
  responsible_id?: string | null;
  due_date?: string | null;
  result_note?: string | null;
  is_overdue: boolean;
  created_by?: string | null;
  updated_by?: string | null;
  created_at: string;
  updated_at: string;
}

export interface InterventionCreate {
  team_id: string;
  doctor_id?: string;
  track_id?: string;
  doubt_id?: string;
  origin_type?: string;
  origin_factor?: string;
  title: string;
  description?: string;
  responsible_id?: string;
  due_date?: string;
}

export interface InterventionUpdate {
  title?: string;
  description?: string;
  status?: InterventionStatus;
  responsible_id?: string;
  due_date?: string;
  result_note?: string;
}

export interface InterventionFilters {
  team_id?: string | null;
  doctor_id?: string | null;
  track_id?: string | null;
  doubt_id?: string | null;
  status?: InterventionStatus | null;
  is_overdue?: boolean | null;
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

export type ManagerAITaskStatusValue = 'queued' | 'running' | 'completed' | 'failed';

export interface ManagerAITaskStatus<T = unknown> {
  task_id: string;
  status: ManagerAITaskStatusValue;
  result?: T | null;
  error?: string | null;
}
