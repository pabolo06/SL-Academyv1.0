import type {
  DoctorTeamAssignment,
  DoctorTeamAssignmentCreate,
  DoctorTeamAssignmentUpdate,
  HospitalSector,
  HospitalSectorCreate,
  HospitalTeamCreate,
  HospitalTeamListItem,
  HospitalTeamMember,
  HospitalTeamUpdate,
  MyTeamItem,
  MyTeamMember,
  MyTeamResponse,
  MyTeamSummary,
  MyTeamSlot,
  TeamAssignmentRole,
} from '@/types';
import { fetchApi } from './client';
import { adaptMyTeamSummary } from './adapters';
import { buildQueryString } from './query';

export interface TeamListFilters {
  isActive?: boolean | null;
  includeInactive?: boolean | null;
  search?: string | null;
}

interface RawTeamListFilters {
  is_active?: boolean | null;
  include_inactive?: boolean | null;
  search?: string | null;
}

interface RawHospitalTeamMember {
  assignment_id: string;
  doctor_id: string;
  doctor_name: string;
  role: TeamAssignmentRole;
  is_primary: boolean;
  started_at: string;
}

interface RawHospitalSector {
  id: string;
  name: string;
  description?: string | null;
  is_active: boolean;
}

interface RawHospitalTeam {
  id: string;
  sector_id?: string | null;
  sector_name?: string | null;
  name: string;
  description?: string | null;
  is_active: boolean;
  active_doctors_count: number;
  members?: RawHospitalTeamMember[];
}

interface RawHospitalTeamsListResponse {
  teams: RawHospitalTeam[];
}

interface RawDoctorTeamAssignment {
  id: string;
  hospital_id: string;
  doctor_id: string;
  team_id: string;
  role: TeamAssignmentRole;
  is_primary: boolean;
  assigned_by?: string | null;
  started_at: string;
  ended_at?: string | null;
  created_at: string;
  updated_at: string;
}

interface RawMyTeamMember {
  doctor_id: string;
  doctor_name: string;
  role: TeamAssignmentRole;
  is_primary: boolean;
  today_status: 'on_shift' | 'off_shift';
}

interface RawMyTeamSlot {
  id?: string;
  slot_id?: string;
  doctor_id: string;
  doctor_name: string;
  slot_date: string;
  shift?: string;
  shift_type?: string;
  start_time?: string | null;
  end_time?: string | null;
}

interface RawMyTeamItem {
  team_id: string;
  team_name: string;
  sector_id?: string | null;
  sector_name?: string | null;
  description?: string | null;
  my_role: TeamAssignmentRole;
  is_primary: boolean;
  members?: RawMyTeamMember[];
  today_slots?: RawMyTeamSlot[];
}

interface RawMyTeamResponse {
  date: string;
  teams?: RawMyTeamItem[];
}

function mapTeamMember(member: RawHospitalTeamMember): HospitalTeamMember {
  return {
    assignmentId: member.assignment_id,
    doctorId: member.doctor_id,
    doctorName: member.doctor_name,
    role: member.role,
    isPrimary: member.is_primary,
    startedAt: member.started_at,
  };
}

function mapSector(sector: RawHospitalSector): HospitalSector {
  return {
    id: sector.id,
    name: sector.name,
    description: sector.description ?? null,
    isActive: sector.is_active,
  };
}

function mapTeam(team: RawHospitalTeam): HospitalTeamListItem {
  return {
    id: team.id,
    sectorId: team.sector_id ?? null,
    sectorName: team.sector_name ?? null,
    name: team.name,
    description: team.description ?? null,
    isActive: team.is_active,
    activeDoctorsCount: team.active_doctors_count,
    members: (team.members ?? []).map(mapTeamMember),
  };
}

function mapAssignment(assignment: RawDoctorTeamAssignment): DoctorTeamAssignment {
  return {
    id: assignment.id,
    hospitalId: assignment.hospital_id,
    doctorId: assignment.doctor_id,
    teamId: assignment.team_id,
    role: assignment.role,
    isPrimary: assignment.is_primary,
    assignedBy: assignment.assigned_by ?? null,
    startedAt: assignment.started_at,
    endedAt: assignment.ended_at ?? null,
    createdAt: assignment.created_at,
    updatedAt: assignment.updated_at,
  };
}

function mapMyTeamMember(member: RawMyTeamMember): MyTeamMember {
  return {
    doctorId: member.doctor_id,
    doctorName: member.doctor_name,
    role: member.role,
    isPrimary: member.is_primary,
    todayStatus: member.today_status,
  };
}

function mapMyTeamSlot(slot: RawMyTeamSlot): MyTeamSlot {
  const shiftType = slot.shift_type ?? slot.shift ?? '';

  return {
    id: slot.slot_id ?? slot.id ?? `${slot.doctor_id}-${slot.slot_date}-${shiftType}`,
    doctorId: slot.doctor_id,
    doctorName: slot.doctor_name,
    slotDate: slot.slot_date,
    shift: shiftType,
    shiftType,
    startTime: slot.start_time ?? null,
    endTime: slot.end_time ?? null,
  };
}

function mapMyTeamItem(team: RawMyTeamItem): MyTeamItem {
  return {
    id: team.team_id,
    name: team.team_name,
    sectorId: team.sector_id ?? null,
    sectorName: team.sector_name ?? null,
    description: team.description ?? null,
    myRole: team.my_role,
    isPrimary: team.is_primary,
    members: (team.members ?? []).map(mapMyTeamMember),
    todaySlots: (team.today_slots ?? []).map(mapMyTeamSlot),
  };
}

function mapCreatePayload(payload: HospitalTeamCreate) {
  return {
    name: payload.name,
    sector_id: payload.sectorId ?? null,
    new_sector_name: payload.newSectorName ?? null,
    description: payload.description ?? null,
  };
}

function mapUpdatePayload(payload: HospitalTeamUpdate) {
  const mapped: Record<string, string | boolean | null> = {};

  if ('name' in payload) mapped.name = payload.name ?? null;
  if ('sectorId' in payload) mapped.sector_id = payload.sectorId ?? null;
  if ('newSectorName' in payload) mapped.new_sector_name = payload.newSectorName ?? null;
  if ('description' in payload) mapped.description = payload.description ?? null;
  if ('isActive' in payload) mapped.is_active = payload.isActive ?? null;

  return mapped;
}

function mapAssignmentCreatePayload(payload: DoctorTeamAssignmentCreate) {
  return {
    doctor_id: payload.doctorId,
    role: payload.role,
    is_primary: payload.isPrimary,
  };
}

function mapAssignmentUpdatePayload(payload: DoctorTeamAssignmentUpdate) {
  const mapped: Partial<{ role: TeamAssignmentRole; is_primary: boolean }> = {};
  if ('role' in payload) mapped.role = payload.role;
  if ('isPrimary' in payload) mapped.is_primary = payload.isPrimary;
  return mapped;
}

function normalizeFilters(filters: TeamListFilters | RawTeamListFilters) {
  const rawFilters = filters as RawTeamListFilters;
  return {
    is_active: 'isActive' in filters ? filters.isActive : rawFilters.is_active,
    include_inactive:
      'includeInactive' in filters ? filters.includeInactive : rawFilters.include_inactive,
    search: filters.search,
  };
}

async function listTeams(filters: TeamListFilters | RawTeamListFilters = {}) {
  const response = await fetchApi<RawHospitalTeamsListResponse | RawHospitalTeam[]>(
    `/api/teams${buildQueryString(normalizeFilters(filters))}`
  );
  const teams = Array.isArray(response) ? response : response.teams;
  return teams.map(mapTeam);
}

async function listSectors() {
  const response = await fetchApi<RawHospitalSector[]>('/api/manager/sectors');
  return response.map(mapSector);
}

async function createSector(payload: HospitalSectorCreate) {
  const response = await fetchApi<RawHospitalSector>('/api/manager/sectors', {
    method: 'POST',
    body: JSON.stringify({
      name: payload.name,
      description: payload.description ?? null,
    }),
  });
  return mapSector(response);
}

async function deleteSector(sectorId: string) {
  const response = await fetchApi<RawHospitalSector>(`/api/manager/sectors/${sectorId}`, {
    method: 'DELETE',
  });
  return mapSector(response);
}

async function getTeam(teamId: string) {
  const response = await fetchApi<RawHospitalTeam>(`/api/teams/${teamId}`);
  return mapTeam(response);
}

async function getMyTeam() {
  const response = await fetchApi<RawMyTeamResponse>('/api/teams/my-team');
  return {
    date: response.date,
    teams: (response.teams ?? []).map(mapMyTeamItem),
  } satisfies MyTeamResponse;
}

async function getMyTeamSummary(): Promise<MyTeamSummary> {
  const response = await fetchApi<Parameters<typeof adaptMyTeamSummary>[0]>(
    '/api/teams/my-team/summary'
  );
  return adaptMyTeamSummary(response);
}

async function createTeam(payload: HospitalTeamCreate) {
  const response = await fetchApi<RawHospitalTeam>('/api/manager/teams', {
    method: 'POST',
    body: JSON.stringify(mapCreatePayload(payload)),
  });
  return mapTeam(response);
}

async function updateTeam(teamId: string, payload: HospitalTeamUpdate) {
  const response = await fetchApi<RawHospitalTeam>(`/api/manager/teams/${teamId}`, {
    method: 'PUT',
    body: JSON.stringify(mapUpdatePayload(payload)),
  });
  return mapTeam(response);
}

async function deleteTeam(teamId: string) {
  const response = await fetchApi<RawHospitalTeam>(`/api/manager/teams/${teamId}`, {
    method: 'DELETE',
  });
  return mapTeam(response);
}

async function assignDoctor(
  teamId: string,
  payload: DoctorTeamAssignmentCreate,
  idempotencyKey: string
) {
  const response = await fetchApi<RawDoctorTeamAssignment>(
    `/api/manager/teams/${teamId}/assignments`,
    {
      method: 'POST',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(mapAssignmentCreatePayload(payload)),
    }
  );
  return mapAssignment(response);
}

async function updateAssignment(
  teamId: string,
  assignmentId: string,
  payload: DoctorTeamAssignmentUpdate,
  idempotencyKey: string
) {
  const response = await fetchApi<RawDoctorTeamAssignment>(
    `/api/manager/teams/${teamId}/assignments/${assignmentId}`,
    {
      method: 'PATCH',
      headers: { 'Idempotency-Key': idempotencyKey },
      body: JSON.stringify(mapAssignmentUpdatePayload(payload)),
    }
  );
  return mapAssignment(response);
}

async function removeAssignment(teamId: string, assignmentId: string, idempotencyKey: string) {
  const response = await fetchApi<RawDoctorTeamAssignment>(
    `/api/manager/teams/${teamId}/assignments/${assignmentId}`,
    {
      method: 'DELETE',
      headers: { 'Idempotency-Key': idempotencyKey },
    }
  );
  return mapAssignment(response);
}

async function assignPrimaryDoctor(teamId: string, doctorId: string, idempotencyKey: string) {
  return assignDoctor(teamId, { doctorId, role: 'member', isPrimary: true }, idempotencyKey);
}

async function removePrimaryDoctor(teamId: string, doctorId: string, idempotencyKey: string) {
  const response = await fetchApi<RawDoctorTeamAssignment>(
    `/api/manager/teams/${teamId}/doctors/${doctorId}`,
    {
      method: 'DELETE',
      headers: { 'Idempotency-Key': idempotencyKey },
    }
  );
  return mapAssignment(response);
}

export const teamsApi = {
  listTeams,
  listSectors,
  createSector,
  deleteSector,
  getTeam,
  getMyTeam,
  getMyTeamSummary,
  createTeam,
  updateTeam,
  deleteTeam,
  assignDoctor,
  updateAssignment,
  removeAssignment,
  list: listTeams,
  create: createTeam,
  update: updateTeam,
  delete: deleteTeam,
  assignPrimaryDoctor,
  removePrimaryDoctor,
  removeDoctor: removePrimaryDoctor,
};
