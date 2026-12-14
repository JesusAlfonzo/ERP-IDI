import { Router } from 'express';
import {
  getProjects,
  getProjectById,
  createProject,
  updateProject,
  addProjectMember,
  updateProjectMember,
  removeProjectMember,
  getInvestors,
  getInvestorById,
  createInvestor,
  getInvestments,
  recordInvestment,
  getDonations,
  recordDonation,
  getStockTransfers,
  transferStock,
  getTrials,
  getTrialById,
  createTrial,
  recordTrialExecution,
  getFindings,
  getFindingById,
  createFinding,
  updateFinding,
} from '../controllers/research.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  ResearchIntIdParamSchema,
  ResearchProjectMemberParamSchema,
  ListProjectsQuerySchema,
  CreateProjectSchema,
  UpdateProjectSchema,
  AddProjectMemberSchema,
  UpdateProjectMemberSchema,
  ListInvestorsQuerySchema,
  CreateInvestorSchema,
  ListInvestmentsQuerySchema,
  RecordInvestmentSchema,
  ListDonationsQuerySchema,
  RecordDonationSchema,
  ListTransfersQuerySchema,
  TransferStockSchema,
  ListTrialsQuerySchema,
  CreateTrialSchema,
  RecordTrialExecutionSchema,
  ListFindingsQuerySchema,
  CreateFindingSchema,
  UpdateFindingSchema,
} from '../schemas/research.schema.js';

const router: Router = Router();

const RESEARCH_ROLES = [
  'ADMINISTRADOR',
  'INVESTIGACION',
  'DOCENCIA',
  'LABORATORIO',
  'COORDINADOR_LABORATORIO',
  'BIOANALISTA',
];

router.use(authenticateJWT);
router.use(requireRoles(RESEARCH_ROLES));

// 1. Proyectos de Investigación y Docencia
router.get('/projects', validateQuery(ListProjectsQuerySchema), getProjects);
router.get('/projects/:id', validateParams(ResearchIntIdParamSchema), getProjectById);
router.post('/projects', validateRequest(CreateProjectSchema), createProject);
router.put(
  '/projects/:id',
  validateParams(ResearchIntIdParamSchema),
  validateRequest(UpdateProjectSchema),
  updateProject
);

// 2. Miembros de Proyectos
router.post(
  '/projects/:id/members',
  validateParams(ResearchIntIdParamSchema),
  validateRequest(AddProjectMemberSchema),
  addProjectMember
);
router.put(
  '/projects/:id/members/:memberId',
  validateParams(ResearchProjectMemberParamSchema),
  validateRequest(UpdateProjectMemberSchema),
  updateProjectMember
);
router.delete(
  '/projects/:id/members/:memberId',
  validateParams(ResearchProjectMemberParamSchema),
  removeProjectMember
);

// 3. Inversores y Aportes Financieros
router.get('/investors', validateQuery(ListInvestorsQuerySchema), getInvestors);
router.get('/investors/:id', validateParams(ResearchIntIdParamSchema), getInvestorById);
router.post('/investors', validateRequest(CreateInvestorSchema), createInvestor);
router.get('/investments', validateQuery(ListInvestmentsQuerySchema), getInvestments);
router.post('/investments', validateRequest(RecordInvestmentSchema), recordInvestment);

// 4. Donaciones en Especie
router.get('/donations', validateQuery(ListDonationsQuerySchema), getDonations);
router.post('/donations', validateRequest(RecordDonationSchema), recordDonation);

// 5. Cesiones y Traspasos de Stock
router.get('/transfers', validateQuery(ListTransfersQuerySchema), getStockTransfers);
router.post('/transfers', validateRequest(TransferStockSchema), transferStock);

// 6. Ensayos Experimentales
router.get('/trials', validateQuery(ListTrialsQuerySchema), getTrials);
router.get('/trials/:id', validateParams(ResearchIntIdParamSchema), getTrialById);
router.post('/trials', validateRequest(CreateTrialSchema), createTrial);
router.post(
  '/trials/:id/execute',
  validateParams(ResearchIntIdParamSchema),
  validateRequest(RecordTrialExecutionSchema),
  recordTrialExecution
);

// 7. Resultados Obtenidos e Hitos
router.get('/findings', validateQuery(ListFindingsQuerySchema), getFindings);
router.get('/findings/:id', validateParams(ResearchIntIdParamSchema), getFindingById);
router.post('/findings', validateRequest(CreateFindingSchema), createFinding);
router.put(
  '/findings/:id',
  validateParams(ResearchIntIdParamSchema),
  validateRequest(UpdateFindingSchema),
  updateFinding
);

export default router;
