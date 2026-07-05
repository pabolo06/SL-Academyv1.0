import { cockpitApi } from './cockpit';
import { interventionsApi } from './interventions';
import { teamsApi } from './teams';
import { trackApi } from './tracks';

export const managerApi = {
  getCockpit: cockpitApi.getCockpit,
  getTeamDossier: cockpitApi.getTeamDossier,
  getDoctorDossier: cockpitApi.getDoctorDossier,
  getTrackIndicators: trackApi.getTrackIndicators,
  listInterventions: interventionsApi.list,
  createIntervention: interventionsApi.create,
  updateIntervention: interventionsApi.update,
  listTeams: teamsApi.list,
  createTeam: teamsApi.create,
  updateTeam: teamsApi.update,
  assignDoctorToTeam: teamsApi.assignDoctor,
  removeDoctorFromTeam: teamsApi.removeDoctor,
};
