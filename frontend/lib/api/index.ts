/**
 * SL Academy Platform - API index
 * Re-exports all API modules so existing imports from '@/lib/api' keep working.
 */

export {
  fetchApi,
  getAuthHeaders,
  getCsrfToken,
  clearClientSessionState,
  clearCsrfToken,
  getApiErrorCode,
  createIdempotencyKey,
  API_URL,
  ApiError,
} from './client';
export { scheduleApi } from './schedule';
export { shiftsApi, calendarFeedApi } from './shifts';
export type { CalendarSubscriptionStatus } from './shifts';
export { doubtApi } from './doubt';
export { userApi } from './hospital';
export { uploadApi } from './upload';
export { aiApi, cdssApi, rosteringApi } from './ai';
export {
  trackApi,
  trackAttachmentApi,
  trackModuleApi,
  lessonApi,
  questionApi,
  testAttemptApi,
} from './tracks';
export { indicatorApi, occupationalApi, watcherApi, feedbackApi } from './indicators';
export { shiftSwapApi } from './shift_swap';
export {
  onCallApi,
  formatPhone,
  whatsappLink,
  isImportTimeoutError,
  ON_CALL_IMPORT_CLIENT_TIMEOUT_MS,
} from './on_call';
export { cockpitApi } from './cockpit';
export { managerApi } from './manager';
export { teamsApi } from './teams';
export { interventionsApi } from './interventions';
export { mandatoryCampaignsApi } from './mandatory_campaigns';
export { paResultsApi } from './pa-results';
