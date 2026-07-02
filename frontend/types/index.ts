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
export type RiskLevel = 'high' | 'medium' | 'low';

export interface OccupationalAlert {
  id: string;
  doctor_id: string;
  hospital_id: string;
  risk_level: RiskLevel;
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
  created_at: string;
  deleted_at?: string;
}

export interface CreateUserRequest {
  email: string;
  full_name: string;
  role: 'manager' | 'doctor';
}
