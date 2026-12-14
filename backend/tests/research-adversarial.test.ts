import crypto from 'node:crypto';
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import {
  ResearchProjectType,
  ResearchProjectStatus,
  ResearchMemberRole,
  ResearchInvestorType,
  ResearchTransferDirection,
  ResearchTrialStatus,
  ResearchFindingType,
  StockOwnership,
  LabUnitStatus,
  LocationType,
} from '@prisma/client';

const JWT_SECRET = process.env.JWT_SECRET || 'jwt_default_secret_key';

function makeToken(user: { id: number; username: string; email: string; department: string }, roles: string[]): string {
  return jwt.sign(
    {
      id: user.id,
      username: user.username,
      email: user.email,
      department: user.department,
      roles,
      jti: crypto.randomUUID(),
    },
    JWT_SECRET,
    { expiresIn: '1h' }
  );
}

describe('ADVERSARIAL: Blindaje del módulo /api/research', () => {
  const RUN_PREFIX = 'ADV-RES';

  let adminUser: { id: number; username: string; email: string; department: string };
  let investigatorMemberUser: { id: number; username: string; email: string; department: string };
  let outsiderInvestigatorUser: { id: number; username: string; email: string; department: string };
  let restrictedMemberUser: { id: number; username: string; email: string; department: string };
  let nonResearchUser: { id: number; username: string; email: string; department: string };

  let adminToken: string;
  let investigatorMemberToken: string;
  let outsiderInvestigatorToken: string;
  let restrictedMemberToken: string;
  let nonResearchToken: string;

  let activeProjectId: number;
  let secondProjectId: number;
  let completedProjectId: number;
  let cancelledProjectId: number;

  let activeInvestorId: number;
  let inactiveInvestorId: number;

  let testLocationId: number;
  let testFridgeId: number;
  let testProductId: bigint;

  let activeProjectUnitId: bigint;
  let expiredProjectUnitId: bigint;
  let otherProjectUnitId: bigint;
  let clinicalUnitId: bigint;
  let quarantinedClinicalUnitId: bigint;
  let expiredClinicalUnitId: bigint;

  let completedTrialId: number;
  let secondProjectTrialId: number;
  let publishedFindingId: number;
  let secondProjectMemberId: number;

  async function cleanupTestData() {
    const projectFilter = { code: { startsWith: RUN_PREFIX } };
    const unitFilter = { unitCode: { startsWith: RUN_PREFIX } };
    const batchFilter = { lotNumber: { startsWith: RUN_PREFIX } };

    await prisma.researchFinding.deleteMany({
      where: { project: projectFilter },
    });
    await prisma.labConsumptionAuditLog.deleteMany({
      where: {
        OR: [
          { researchTrial: { project: projectFilter } },
          { labReagentUnit: unitFilter },
        ],
      },
    });
    await prisma.researchTrialConsumption.deleteMany({
      where: { trial: { project: projectFilter } },
    });
    await prisma.researchTrial.deleteMany({
      where: { project: projectFilter },
    });
    await prisma.researchStockTransfer.deleteMany({
      where: {
        OR: [{ project: projectFilter }, { sourceUnit: unitFilter }],
      },
    });
    await prisma.researchDonationItem.deleteMany({
      where: { donation: { project: projectFilter } },
    });
    await prisma.researchDonation.deleteMany({
      where: { project: projectFilter },
    });
    await prisma.researchInvestment.deleteMany({
      where: { project: projectFilter },
    });
    await prisma.researchProjectMember.deleteMany({
      where: { project: projectFilter },
    });
    await prisma.labStockMovement.deleteMany({
      where: {
        OR: [
          { labReagentUnit: unitFilter },
          { labReagentUnit: { batch: batchFilter } },
        ],
      },
    });
    await prisma.labReagentUnit.deleteMany({
      where: {
        OR: [unitFilter, { batch: batchFilter }],
      },
    });
    await prisma.stockBatch.deleteMany({
      where: batchFilter,
    });
    await prisma.researchProject.deleteMany({
      where: projectFilter,
    });
    await prisma.researchInvestor.deleteMany({
      where: { name: { startsWith: RUN_PREFIX } },
    });
    await prisma.product.deleteMany({
      where: { sku: { startsWith: RUN_PREFIX } },
    });
  }

  beforeAll(async () => {
    await cleanupTestData();

    // Asegurar moneda USD en catálogo para pruebas de validación de moneda
    await prisma.currency.upsert({
      where: { code: 'USD' },
      update: {},
      create: { code: 'USD', name: 'Dólar Estadounidense', symbol: '$', isDefault: true },
    });

    // Usuarios de prueba
    adminUser = await prisma.user.upsert({
      where: { username: 'adv_res_admin' },
      update: { isActive: true },
      create: {
        username: 'adv_res_admin',
        email: 'adv_res_admin@idi.ucv.ve',
        passwordHash: 'dummy_hash',
        fullName: 'Admin Adversarial Research',
        department: 'Investigación',
        isActive: true,
      },
    });

    investigatorMemberUser = await prisma.user.upsert({
      where: { username: 'adv_res_member' },
      update: { isActive: true },
      create: {
        username: 'adv_res_member',
        email: 'adv_res_member@idi.ucv.ve',
        passwordHash: 'dummy_hash',
        fullName: 'Investigador Miembro',
        department: 'Investigación',
        isActive: true,
      },
    });

    outsiderInvestigatorUser = await prisma.user.upsert({
      where: { username: 'adv_res_outsider' },
      update: { isActive: true },
      create: {
        username: 'adv_res_outsider',
        email: 'adv_res_outsider@idi.ucv.ve',
        passwordHash: 'dummy_hash',
        fullName: 'Investigador Externo No Miembro',
        department: 'Investigación',
        isActive: true,
      },
    });

    restrictedMemberUser = await prisma.user.upsert({
      where: { username: 'adv_res_restricted' },
      update: { isActive: true },
      create: {
        username: 'adv_res_restricted',
        email: 'adv_res_restricted@idi.ucv.ve',
        passwordHash: 'dummy_hash',
        fullName: 'Miembro Sin Permiso Ensayos',
        department: 'Investigación',
        isActive: true,
      },
    });

    nonResearchUser = await prisma.user.upsert({
      where: { username: 'adv_res_compras' },
      update: { isActive: true },
      create: {
        username: 'adv_res_compras',
        email: 'adv_res_compras@idi.ucv.ve',
        passwordHash: 'dummy_hash',
        fullName: 'Usuario Compras Ajeno',
        department: 'Compras',
        isActive: true,
      },
    });

    adminToken = makeToken(adminUser, ['ADMINISTRADOR', 'INVESTIGACION']);
    investigatorMemberToken = makeToken(investigatorMemberUser, ['INVESTIGACION']);
    outsiderInvestigatorToken = makeToken(outsiderInvestigatorUser, ['INVESTIGACION']);
    restrictedMemberToken = makeToken(restrictedMemberUser, ['INVESTIGACION']);
    nonResearchToken = makeToken(nonResearchUser, ['COMPRAS']);

    // Catálogos de inventario
    const category = await prisma.category.upsert({
      where: { name: 'Reactivos Adv Research' },
      update: {},
      create: { name: 'Reactivos Adv Research', description: 'Pruebas adversariales research' },
    });

    const unit = await prisma.unit.upsert({
      where: { abbreviation: 'KIT-ADVR' },
      update: {},
      create: { name: 'Kit Adv Research', abbreviation: 'KIT-ADVR' },
    });

    const location = await prisma.location.upsert({
      where: { id: 896 },
      update: {},
      create: { id: 896, name: 'Cava Adv Research', type: LocationType.LABORATORIO },
    });
    testLocationId = location.id;

    const fridge = await prisma.fridge.upsert({
      where: { code: 'FRIDGE-ADV-RES-01' },
      update: {},
      create: {
        locationId: location.id,
        code: 'FRIDGE-ADV-RES-01',
        name: 'Nevera Adv Research',
        targetTempCelsius: 4.0,
      },
    });
    testFridgeId = fridge.id;

    const product = await prisma.product.create({
      data: {
        categoryId: category.id,
        baseUnitId: unit.id,
        name: 'Kit ELISA Adversarial Research',
        sku: `${RUN_PREFIX}-SKU-001`,
        isReagent: true,
        isLabReagent: true,
        theoreticalYield: 50,
      },
    });
    testProductId = product.id;

    // Proyectos base
    const activeProject = await prisma.researchProject.create({
      data: {
        code: `${RUN_PREFIX}-PRJ-ACTIVE`,
        title: 'Proyecto Activo Adversarial',
        type: ResearchProjectType.INSTITUTIONAL,
        status: ResearchProjectStatus.ACTIVE,
        startDate: new Date('2026-01-01'),
        endDate: new Date('2027-12-31'),
      },
    });
    activeProjectId = activeProject.id;

    await prisma.researchProjectMember.createMany({
      data: [
        {
          projectId: activeProjectId,
          userId: adminUser.id,
          role: ResearchMemberRole.PRINCIPAL_INVESTIGATOR,
          canRequestMaterials: true,
          canRecordTrials: true,
          isActive: true,
        },
        {
          projectId: activeProjectId,
          userId: investigatorMemberUser.id,
          role: ResearchMemberRole.CO_INVESTIGATOR,
          canRequestMaterials: true,
          canRecordTrials: true,
          isActive: true,
        },
        {
          projectId: activeProjectId,
          userId: restrictedMemberUser.id,
          role: ResearchMemberRole.LAB_ASSISTANT,
          canRequestMaterials: false,
          canRecordTrials: false,
          isActive: true,
        },
      ],
    });

    const secondProject = await prisma.researchProject.create({
      data: {
        code: `${RUN_PREFIX}-PRJ-SECOND`,
        title: 'Proyecto Secundario Adversarial',
        type: ResearchProjectType.THESIS,
        status: ResearchProjectStatus.ACTIVE,
        startDate: new Date('2026-01-01'),
        endDate: new Date('2027-12-31'),
      },
    });
    secondProjectId = secondProject.id;

    const secondMember = await prisma.researchProjectMember.create({
      data: {
        projectId: secondProjectId,
        userId: outsiderInvestigatorUser.id,
        role: ResearchMemberRole.PRINCIPAL_INVESTIGATOR,
        canRequestMaterials: true,
        canRecordTrials: true,
        isActive: true,
      },
    });
    secondProjectMemberId = secondMember.id;

    const completedProject = await prisma.researchProject.create({
      data: {
        code: `${RUN_PREFIX}-PRJ-COMPLETED`,
        title: 'Proyecto Finalizado Adversarial',
        type: ResearchProjectType.INSTITUTIONAL,
        status: ResearchProjectStatus.COMPLETED,
        startDate: new Date('2025-01-01'),
        endDate: new Date('2025-12-31'),
      },
    });
    completedProjectId = completedProject.id;

    const cancelledProject = await prisma.researchProject.create({
      data: {
        code: `${RUN_PREFIX}-PRJ-CANCELLED`,
        title: 'Proyecto Cancelado Adversarial',
        type: ResearchProjectType.TEACHING,
        status: ResearchProjectStatus.CANCELLED,
        startDate: new Date('2025-01-01'),
        endDate: new Date('2025-06-30'),
      },
    });
    cancelledProjectId = cancelledProject.id;

    // Inversionistas base
    const activeInvestor = await prisma.researchInvestor.create({
      data: {
        name: `${RUN_PREFIX} Inversionista Activo`,
        taxIdOrCode: `${RUN_PREFIX}-TAX-ACT`,
        investorType: ResearchInvestorType.PUBLIC_GRANT,
        isActive: true,
      },
    });
    activeInvestorId = activeInvestor.id;

    const inactiveInvestor = await prisma.researchInvestor.create({
      data: {
        name: `${RUN_PREFIX} Inversionista Inactivo`,
        taxIdOrCode: `${RUN_PREFIX}-TAX-INACT`,
        investorType: ResearchInvestorType.PRIVATE_COMPANY,
        isActive: false,
      },
    });
    inactiveInvestorId = inactiveInvestor.id;

    // Lotes y unidades para traslados y ensayos
    const futureDate = new Date('2028-12-31');
    const pastDate = new Date('2020-01-01');

    const batchActive = await prisma.stockBatch.create({
      data: {
        productId: testProductId,
        locationId: testLocationId,
        lotNumber: `${RUN_PREFIX}-LOT-ACT`,
        currentQuantity: 10,
        costPrice: 10,
        expirationDate: futureDate,
        ownershipType: StockOwnership.RESEARCH_PROJECT,
        researchProjectId: activeProjectId,
      },
    });

    const activeUnit = await prisma.labReagentUnit.create({
      data: {
        productId: testProductId,
        batchId: batchActive.id,
        fridgeId: testFridgeId,
        unitCode: `${RUN_PREFIX}-UNIT-ACTIVE`,
        initialVolume: 50,
        currentVolume: 50,
        initialTheoreticalUses: 50,
        remainingUses: 50,
        unitCostPerUse: 1.0,
        referenceCostPerUse: 1.0,
        status: LabUnitStatus.SELLADO,
        ownershipType: StockOwnership.RESEARCH_PROJECT,
        researchProjectId: activeProjectId,
        expirationDate: futureDate,
      },
    });
    activeProjectUnitId = activeUnit.id;

    const expiredUnit = await prisma.labReagentUnit.create({
      data: {
        productId: testProductId,
        batchId: batchActive.id,
        fridgeId: testFridgeId,
        unitCode: `${RUN_PREFIX}-UNIT-EXPIRED`,
        initialVolume: 50,
        currentVolume: 50,
        initialTheoreticalUses: 50,
        remainingUses: 50,
        unitCostPerUse: 1.0,
        referenceCostPerUse: 1.0,
        status: LabUnitStatus.SELLADO,
        ownershipType: StockOwnership.RESEARCH_PROJECT,
        researchProjectId: activeProjectId,
        expirationDate: pastDate,
      },
    });
    expiredProjectUnitId = expiredUnit.id;

    const otherProjectUnit = await prisma.labReagentUnit.create({
      data: {
        productId: testProductId,
        batchId: batchActive.id,
        fridgeId: testFridgeId,
        unitCode: `${RUN_PREFIX}-UNIT-OTHER-PRJ`,
        initialVolume: 50,
        currentVolume: 50,
        initialTheoreticalUses: 50,
        remainingUses: 50,
        unitCostPerUse: 1.0,
        referenceCostPerUse: 1.0,
        status: LabUnitStatus.SELLADO,
        ownershipType: StockOwnership.RESEARCH_PROJECT,
        researchProjectId: secondProjectId,
        expirationDate: futureDate,
      },
    });
    otherProjectUnitId = otherProjectUnit.id;

    const batchClinical = await prisma.stockBatch.create({
      data: {
        productId: testProductId,
        locationId: testLocationId,
        lotNumber: `${RUN_PREFIX}-LOT-CLINIC`,
        currentQuantity: 10,
        costPrice: 10,
        expirationDate: futureDate,
        ownershipType: StockOwnership.CLINICAL_ROUTINE,
      },
    });

    const clinicalUnit = await prisma.labReagentUnit.create({
      data: {
        productId: testProductId,
        batchId: batchClinical.id,
        fridgeId: testFridgeId,
        unitCode: `${RUN_PREFIX}-UNIT-CLINIC`,
        initialVolume: 50,
        currentVolume: 50,
        initialTheoreticalUses: 50,
        remainingUses: 50,
        unitCostPerUse: 1.0,
        status: LabUnitStatus.SELLADO,
        ownershipType: StockOwnership.CLINICAL_ROUTINE,
        expirationDate: futureDate,
      },
    });
    clinicalUnitId = clinicalUnit.id;

    const quarantinedUnit = await prisma.labReagentUnit.create({
      data: {
        productId: testProductId,
        batchId: batchClinical.id,
        fridgeId: testFridgeId,
        unitCode: `${RUN_PREFIX}-UNIT-QUARANTINE`,
        initialVolume: 50,
        currentVolume: 50,
        initialTheoreticalUses: 50,
        remainingUses: 50,
        unitCostPerUse: 1.0,
        status: LabUnitStatus.INTERNAL_QUARANTINE,
        ownershipType: StockOwnership.CLINICAL_ROUTINE,
        expirationDate: futureDate,
      },
    });
    quarantinedClinicalUnitId = quarantinedUnit.id;

    const expiredClinicalUnit = await prisma.labReagentUnit.create({
      data: {
        productId: testProductId,
        batchId: batchClinical.id,
        fridgeId: testFridgeId,
        unitCode: `${RUN_PREFIX}-UNIT-CLINIC-EXP`,
        initialVolume: 50,
        currentVolume: 50,
        initialTheoreticalUses: 50,
        remainingUses: 50,
        unitCostPerUse: 1.0,
        status: LabUnitStatus.SELLADO,
        ownershipType: StockOwnership.CLINICAL_ROUTINE,
        expirationDate: pastDate,
      },
    });
    expiredClinicalUnitId = expiredClinicalUnit.id;

    // Ensayos y hallazgos base
    const completedTrial = await prisma.researchTrial.create({
      data: {
        code: `${RUN_PREFIX}-TRL-COMPLETED`,
        projectId: activeProjectId,
        executedById: adminUser.id,
        trialDate: new Date('2026-02-01'),
        title: 'Ensayo Ya Completado',
        status: ResearchTrialStatus.COMPLETED,
        completedAt: new Date('2026-02-02'),
      },
    });
    completedTrialId = completedTrial.id;

    const secondProjectTrial = await prisma.researchTrial.create({
      data: {
        code: `${RUN_PREFIX}-TRL-SECOND`,
        projectId: secondProjectId,
        executedById: outsiderInvestigatorUser.id,
        trialDate: new Date('2026-02-01'),
        title: 'Ensayo del Proyecto Secundario',
        status: ResearchTrialStatus.OPEN,
      },
    });
    secondProjectTrialId = secondProjectTrial.id;

    const publishedFinding = await prisma.researchFinding.create({
      data: {
        projectId: activeProjectId,
        trialId: completedTrialId,
        recordedById: adminUser.id,
        title: 'Hallazgo Publicado Inmutable',
        findingType: ResearchFindingType.PUBLICATION,
        summary: 'Resumen oficial publicado',
        isPublished: true,
      },
    });
    publishedFindingId = publishedFinding.id;
  });

  afterAll(async () => {
    await cleanupTestData();
  });

  // =========================================================================
  // 1. CICLO DE VIDA Y ESTADOS DE PROYECTOS
  // =========================================================================
  describe('1. Ciclo de vida y estados de proyectos', () => {
    it('Debe rechazar POST /projects con fechas invertidas (startDate > endDate) -> 400', async () => {
      const res = await request(app)
        .post('/api/research/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code: `${RUN_PREFIX}-INV-DATES`,
          title: 'Proyecto Fechas Invertidas',
          type: ResearchProjectType.INSTITUTIONAL,
          startDate: '2027-12-31',
          endDate: '2026-01-01',
        });

      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });

    it('Debe rechazar PUT /projects/:id si endDate queda anterior al startDate existente -> 400', async () => {
      const res = await request(app)
        .put(`/api/research/projects/${activeProjectId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          endDate: '2025-01-01',
        });

      expect(res.status).toBe(400);
    });

    it('Debe rechazar POST /projects con startDate inválida -> 400 VALIDATION_ERROR', async () => {
      const res = await request(app)
        .post('/api/research/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code: `${RUN_PREFIX}-BAD-DATE`,
          title: 'Proyecto Fecha Mala',
          type: ResearchProjectType.INSTITUTIONAL,
          startDate: 'not-a-date',
        });

      expect(res.status).toBe(400);
      expect(res.body.status).toBe('VALIDATION_ERROR');
    });

    it('Debe manejar código duplicado concurrente (Promise.all) con exactamente un 201 y un 409 CONFLICT (nunca 500)', async () => {
      const dupCode = `${RUN_PREFIX}-DUP-RACE`;
      const [r1, r2] = await Promise.all([
        request(app)
          .post('/api/research/projects')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            code: dupCode,
            title: 'Carrera 1',
            type: ResearchProjectType.INSTITUTIONAL,
          }),
        request(app)
          .post('/api/research/projects')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            code: dupCode,
            title: 'Carrera 2',
            type: ResearchProjectType.INSTITUTIONAL,
          }),
      ]);

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
      const conflictRes = r1.status === 409 ? r1 : r2;
      expect(conflictRes.body.status).toBe('CONFLICT');
    });

    it('Debe bloquear inversiones, donaciones, traslados, ensayos, hallazgos y miembros sobre proyecto COMPLETED', async () => {
      const invRes = await request(app)
        .post('/api/research/investments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: completedProjectId,
          investorId: activeInvestorId,
          amount: 100,
          currency: 'USD',
        });
      expect([400, 409]).toContain(invRes.status);

      const donRes = await request(app)
        .post('/api/research/donations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: completedProjectId,
          investorId: activeInvestorId,
          locationId: testLocationId,
          fridgeId: testFridgeId,
          items: [
            {
              productId: testProductId.toString(),
              quantity: 1,
              lotNumber: `${RUN_PREFIX}-LOT-CLOSED-PRJ`,
              expirationDate: '2028-12-31',
              estimatedUnitValue: 10,
            },
          ],
        });
      expect([400, 409]).toContain(donRes.status);

      const trfRes = await request(app)
        .post('/api/research/transfers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceUnitId: clinicalUnitId.toString(),
          projectId: completedProjectId,
          transferredUses: 1,
          direction: ResearchTransferDirection.CLINICAL_TO_RESEARCH,
          reason: 'Intento sobre proyecto cerrado',
        });
      expect([400, 409]).toContain(trfRes.status);

      const trialRes = await request(app)
        .post('/api/research/trials')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: completedProjectId,
          title: 'Ensayo en proyecto cerrado',
        });
      expect([400, 409]).toContain(trialRes.status);

      const findingRes = await request(app)
        .post('/api/research/findings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: completedProjectId,
          title: 'Hallazgo en proyecto cerrado',
          findingType: ResearchFindingType.MILESTONE,
          summary: 'No debería permitirse',
        });
      expect([400, 409]).toContain(findingRes.status);

      const memberRes = await request(app)
        .post(`/api/research/projects/${completedProjectId}/members`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          userId: investigatorMemberUser.id,
          role: ResearchMemberRole.LAB_ASSISTANT,
        });
      expect([400, 409]).toContain(memberRes.status);
    });

    it('Debe bloquear operaciones y mutaciones sobre proyecto CANCELLED', async () => {
      const updateRes = await request(app)
        .put(`/api/research/projects/${cancelledProjectId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          status: ResearchProjectStatus.ACTIVE,
        });
      expect([400, 409]).toContain(updateRes.status);

      const trialRes = await request(app)
        .post('/api/research/trials')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: cancelledProjectId,
          title: 'Ensayo en proyecto cancelado',
        });
      expect([400, 409]).toContain(trialRes.status);
    });

    it('Debe impedir IDOR al actualizar o eliminar un miembro que pertenece a otro proyecto -> 404', async () => {
      const putRes = await request(app)
        .put(`/api/research/projects/${activeProjectId}/members/${secondProjectMemberId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ canRecordTrials: false });

      expect(putRes.status).toBe(404);

      const delRes = await request(app)
        .delete(`/api/research/projects/${activeProjectId}/members/${secondProjectMemberId}`)
        .set('Authorization', `Bearer ${adminToken}`);

      expect(delRes.status).toBe(404);

      // Confirmar que el miembro del segundo proyecto sigue intacto
      const stillExists = await prisma.researchProjectMember.findUnique({
        where: { id: secondProjectMemberId },
      });
      expect(stillExists).not.toBeNull();
      expect(stillExists?.canRecordTrials).toBe(true);
    });
  });

  // =========================================================================
  // 2. INVERSIONISTAS, DONACIONES Y AISLAMIENTO PRESUPUESTARIO
  // =========================================================================
  describe('2. Inversionistas, inversiones monetarias y donaciones en especie', () => {
    it('Debe rechazar inversión con monto 0, negativo o decimal extremo -> 400 VALIDATION_ERROR', async () => {
      for (const badAmount of [0, -50, 1e20]) {
        const res = await request(app)
          .post('/api/research/investments')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            projectId: activeProjectId,
            investorId: activeInvestorId,
            amount: badAmount,
            currency: 'USD',
          });
        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('Debe rechazar inversión con moneda inexistente en catálogo currencies -> 400', async () => {
      const res = await request(app)
        .post('/api/research/investments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: activeProjectId,
          investorId: activeInvestorId,
          amount: 250,
          currency: 'FAKE_COIN',
        });

      expect(res.status).toBe(400);
    });

    it('Debe rechazar inversión o donación de un inversionista inactivo (isActive=false) -> 400/409', async () => {
      const invRes = await request(app)
        .post('/api/research/investments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: activeProjectId,
          investorId: inactiveInvestorId,
          amount: 100,
          currency: 'USD',
        });
      expect([400, 409]).toContain(invRes.status);

      const donRes = await request(app)
        .post('/api/research/donations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: activeProjectId,
          investorId: inactiveInvestorId,
          locationId: testLocationId,
          fridgeId: testFridgeId,
          items: [
            {
              productId: testProductId.toString(),
              quantity: 1,
              lotNumber: `${RUN_PREFIX}-LOT-INACT-INV`,
              expirationDate: '2028-12-31',
              estimatedUnitValue: 10,
            },
          ],
        });
      expect([400, 409]).toContain(donRes.status);
    });

    it('Debe rechazar donación con quantity <= 0, decimal o estimatedUnitValue negativo -> 400 VALIDATION_ERROR', async () => {
      const badItems = [
        { quantity: 0, estimatedUnitValue: 10 },
        { quantity: -3, estimatedUnitValue: 10 },
        { quantity: 1.5, estimatedUnitValue: 10 },
        { quantity: 1, estimatedUnitValue: -25 },
      ];

      for (const bad of badItems) {
        const res = await request(app)
          .post('/api/research/donations')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            projectId: activeProjectId,
            investorId: activeInvestorId,
            locationId: testLocationId,
            fridgeId: testFridgeId,
            items: [
              {
                productId: testProductId.toString(),
                quantity: bad.quantity,
                lotNumber: `${RUN_PREFIX}-LOT-BAD-${Math.random().toString(36).slice(2, 6)}`,
                expirationDate: '2028-12-31',
                estimatedUnitValue: bad.estimatedUnitValue,
              },
            ],
          });

        expect(res.status).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('Debe rechazar donación con producto ya vencido (expirationDate en el pasado) -> 400', async () => {
      const res = await request(app)
        .post('/api/research/donations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: activeProjectId,
          investorId: activeInvestorId,
          locationId: testLocationId,
          fridgeId: testFridgeId,
          items: [
            {
              productId: testProductId.toString(),
              quantity: 1,
              lotNumber: `${RUN_PREFIX}-LOT-EXPIRED-DON`,
              expirationDate: '2020-01-01',
              estimatedUnitValue: 10,
            },
          ],
        });

      expect(res.status).toBe(400);
    });

    it('Debe hacer rollback completo si falla el segundo ítem de una donación (sin dejar lotes huérfanos)', async () => {
      const orphanLot = `${RUN_PREFIX}-LOT-ROLLBACK-01`;
      const res = await request(app)
        .post('/api/research/donations')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: activeProjectId,
          investorId: activeInvestorId,
          locationId: testLocationId,
          fridgeId: testFridgeId,
          items: [
            {
              productId: testProductId.toString(),
              quantity: 1,
              lotNumber: orphanLot,
              expirationDate: '2028-12-31',
              estimatedUnitValue: 10,
            },
            {
              productId: '99999999',
              quantity: 1,
              lotNumber: `${RUN_PREFIX}-LOT-ROLLBACK-02`,
              expirationDate: '2028-12-31',
              estimatedUnitValue: 10,
            },
          ],
        });

      expect([400, 404]).toContain(res.status);
      const leakedBatch = await prisma.stockBatch.findFirst({
        where: { lotNumber: orphanLot },
      });
      expect(leakedBatch).toBeNull();
    });
  });

  // =========================================================================
  // 3. TRASLADOS, ENSAYOS Y CONCURRENCIA
  // =========================================================================
  describe('3. Traslados, ensayos y concurrencia', () => {
    it('Debe rechazar traslado que supere remainingUses, o de unidad vencida/en cuarentena, o del mismo proyecto', async () => {
      // Supera saldo
      const overRes = await request(app)
        .post('/api/research/transfers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceUnitId: clinicalUnitId.toString(),
          projectId: activeProjectId,
          transferredUses: 9999,
          direction: ResearchTransferDirection.CLINICAL_TO_RESEARCH,
          reason: 'Excede saldo',
        });
      expect(overRes.status).toBe(400);

      // Unidad en cuarentena
      const quarRes = await request(app)
        .post('/api/research/transfers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceUnitId: quarantinedClinicalUnitId.toString(),
          projectId: activeProjectId,
          transferredUses: 5,
          direction: ResearchTransferDirection.CLINICAL_TO_RESEARCH,
          reason: 'Unidad en cuarentena',
        });
      expect(quarRes.status).toBe(400);

      // Unidad vencida
      const expRes = await request(app)
        .post('/api/research/transfers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceUnitId: expiredClinicalUnitId.toString(),
          projectId: activeProjectId,
          transferredUses: 5,
          direction: ResearchTransferDirection.CLINICAL_TO_RESEARCH,
          reason: 'Unidad vencida',
        });
      expect(expRes.status).toBe(400);

      // Unidad que ya pertenece al proyecto intentando CLINICAL_TO_RESEARCH
      const sameRes = await request(app)
        .post('/api/research/transfers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceUnitId: activeProjectUnitId.toString(),
          projectId: activeProjectId,
          transferredUses: 5,
          direction: ResearchTransferDirection.CLINICAL_TO_RESEARCH,
          reason: 'Proyecto a sí mismo',
        });
      expect(sameRes.status).toBe(400);
    });

    it('Debe permitir dos traspasos parciales sucesivos de la misma unidad al mismo proyecto sin colisión P2002 en unitCode', async () => {
      const batchMulti = await prisma.stockBatch.create({
        data: {
          productId: testProductId,
          locationId: testLocationId,
          lotNumber: `${RUN_PREFIX}-LOT-MULTI-TRF`,
          currentQuantity: 1,
          costPrice: 10,
          expirationDate: new Date('2028-12-31'),
          ownershipType: StockOwnership.CLINICAL_ROUTINE,
        },
      });
      const unitMulti = await prisma.labReagentUnit.create({
        data: {
          productId: testProductId,
          batchId: batchMulti.id,
          fridgeId: testFridgeId,
          unitCode: `${RUN_PREFIX}-UNIT-MULTI-TRF`,
          initialVolume: 30,
          currentVolume: 30,
          initialTheoreticalUses: 30,
          remainingUses: 30,
          unitCostPerUse: 1,
          status: LabUnitStatus.SELLADO,
          ownershipType: StockOwnership.CLINICAL_ROUTINE,
          expirationDate: new Date('2028-12-31'),
        },
      });

      const t1 = await request(app)
        .post('/api/research/transfers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceUnitId: unitMulti.id.toString(),
          projectId: activeProjectId,
          transferredUses: 5,
          direction: ResearchTransferDirection.CLINICAL_TO_RESEARCH,
          reason: 'Traspaso parcial 1',
        });
      expect(t1.status).toBe(201);

      const t2 = await request(app)
        .post('/api/research/transfers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          sourceUnitId: unitMulti.id.toString(),
          projectId: activeProjectId,
          transferredUses: 5,
          direction: ResearchTransferDirection.CLINICAL_TO_RESEARCH,
          reason: 'Traspaso parcial 2',
        });
      expect(t2.status).toBe(201);
    });

    it('Concurrencia (Promise.all): 2 traslados simultáneos de 15 usos sobre unidad con 20 usos -> 1 éxito y 1 rechazo, sin saldo negativo', async () => {
      const batchRace = await prisma.stockBatch.create({
        data: {
          productId: testProductId,
          locationId: testLocationId,
          lotNumber: `${RUN_PREFIX}-LOT-RACE-TRF`,
          currentQuantity: 1,
          costPrice: 10,
          expirationDate: new Date('2028-12-31'),
          ownershipType: StockOwnership.CLINICAL_ROUTINE,
        },
      });
      const unitRace = await prisma.labReagentUnit.create({
        data: {
          productId: testProductId,
          batchId: batchRace.id,
          fridgeId: testFridgeId,
          unitCode: `${RUN_PREFIX}-UNIT-RACE-TRF`,
          initialVolume: 20,
          currentVolume: 20,
          initialTheoreticalUses: 20,
          remainingUses: 20,
          unitCostPerUse: 1,
          status: LabUnitStatus.SELLADO,
          ownershipType: StockOwnership.CLINICAL_ROUTINE,
          expirationDate: new Date('2028-12-31'),
        },
      });

      const [r1, r2] = await Promise.all([
        request(app)
          .post('/api/research/transfers')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            sourceUnitId: unitRace.id.toString(),
            projectId: activeProjectId,
            transferredUses: 15,
            direction: ResearchTransferDirection.CLINICAL_TO_RESEARCH,
            reason: 'Carrera 1',
          }),
        request(app)
          .post('/api/research/transfers')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            sourceUnitId: unitRace.id.toString(),
            projectId: activeProjectId,
            transferredUses: 15,
            direction: ResearchTransferDirection.CLINICAL_TO_RESEARCH,
            reason: 'Carrera 2',
          }),
      ]);

      const okCount = [r1, r2].filter((r) => r.status === 201).length;
      const failCount = [r1, r2].filter((r) => r.status === 400 || r.status === 409).length;
      expect(okCount).toBe(1);
      expect(failCount).toBe(1);

      const unitAfter = await prisma.labReagentUnit.findUnique({ where: { id: unitRace.id } });
      expect(unitAfter?.remainingUses).toBe(5);
    });

    it('Debe rechazar ejecución de ensayo con unidad vencida, unidad de otro proyecto o usos negativos', async () => {
      const trial = await prisma.researchTrial.create({
        data: {
          code: `${RUN_PREFIX}-TRL-CHECKS`,
          projectId: activeProjectId,
          executedById: adminUser.id,
          trialDate: new Date(),
          title: 'Ensayo Validaciones',
          status: ResearchTrialStatus.OPEN,
        },
      });

      // Unidad vencida
      const expRes = await request(app)
        .post(`/api/research/trials/${trial.id}/execute`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          totalSamplesTested: 2,
          consumptions: [{ labReagentUnitId: expiredProjectUnitId.toString(), sampleUses: 2 }],
        });
      expect(expRes.status).toBe(400);

      // Unidad de otro proyecto
      const otherRes = await request(app)
        .post(`/api/research/trials/${trial.id}/execute`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          totalSamplesTested: 2,
          consumptions: [{ labReagentUnitId: otherProjectUnitId.toString(), sampleUses: 2 }],
        });
      expect(otherRes.status).toBe(400);

      // Usos negativos (no debe silenciarlos con Math.max)
      const negRes = await request(app)
        .post(`/api/research/trials/${trial.id}/execute`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          totalSamplesTested: -5,
          consumptions: [{ labReagentUnitId: activeProjectUnitId.toString(), sampleUses: -2 }],
        });
      expect(negRes.status).toBe(400);
      expect(negRes.body.status).toBe('VALIDATION_ERROR');
    });

    it('Concurrencia (Promise.all): 2 ejecuciones simultáneas del MISMO ensayo OPEN -> exactamente 1 éxito y 1 rechazo', async () => {
      const batchTrialRace = await prisma.stockBatch.create({
        data: {
          productId: testProductId,
          locationId: testLocationId,
          lotNumber: `${RUN_PREFIX}-LOT-TRL-RACE`,
          currentQuantity: 1,
          costPrice: 10,
          expirationDate: new Date('2028-12-31'),
          ownershipType: StockOwnership.RESEARCH_PROJECT,
          researchProjectId: activeProjectId,
        },
      });
      const unitTrialRace = await prisma.labReagentUnit.create({
        data: {
          productId: testProductId,
          batchId: batchTrialRace.id,
          fridgeId: testFridgeId,
          unitCode: `${RUN_PREFIX}-UNIT-TRL-RACE`,
          initialVolume: 40,
          currentVolume: 40,
          initialTheoreticalUses: 40,
          remainingUses: 40,
          unitCostPerUse: 2,
          referenceCostPerUse: 2,
          status: LabUnitStatus.SELLADO,
          ownershipType: StockOwnership.RESEARCH_PROJECT,
          researchProjectId: activeProjectId,
          expirationDate: new Date('2028-12-31'),
        },
      });
      const raceTrial = await prisma.researchTrial.create({
        data: {
          code: `${RUN_PREFIX}-TRL-DOUBLE-EXEC`,
          projectId: activeProjectId,
          executedById: adminUser.id,
          trialDate: new Date(),
          title: 'Ensayo Carrera Doble Ejecución',
          status: ResearchTrialStatus.OPEN,
        },
      });

      const payload = {
        totalSamplesTested: 5,
        consumptions: [{ labReagentUnitId: unitTrialRace.id.toString(), sampleUses: 10 }],
      };

      const [r1, r2] = await Promise.all([
        request(app)
          .post(`/api/research/trials/${raceTrial.id}/execute`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload),
        request(app)
          .post(`/api/research/trials/${raceTrial.id}/execute`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send(payload),
      ]);

      const okCount = [r1, r2].filter((r) => r.status === 200).length;
      const failCount = [r1, r2].filter((r) => r.status === 400 || r.status === 409).length;
      expect(okCount).toBe(1);
      expect(failCount).toBe(1);

      // Debe haberse descontado solo UNA vez (40 - 10 = 30)
      const unitAfter = await prisma.labReagentUnit.findUnique({ where: { id: unitTrialRace.id } });
      expect(unitAfter?.remainingUses).toBe(30);
    });

    it('Concurrencia (Promise.all): 2 ensayos distintos consumiendo en paralelo del mismo kit (12 usos c/u de 20) -> sin lost update', async () => {
      const batchKitRace = await prisma.stockBatch.create({
        data: {
          productId: testProductId,
          locationId: testLocationId,
          lotNumber: `${RUN_PREFIX}-LOT-KIT-RACE`,
          currentQuantity: 1,
          costPrice: 10,
          expirationDate: new Date('2028-12-31'),
          ownershipType: StockOwnership.RESEARCH_PROJECT,
          researchProjectId: activeProjectId,
        },
      });
      const unitKitRace = await prisma.labReagentUnit.create({
        data: {
          productId: testProductId,
          batchId: batchKitRace.id,
          fridgeId: testFridgeId,
          unitCode: `${RUN_PREFIX}-UNIT-KIT-RACE`,
          initialVolume: 20,
          currentVolume: 20,
          initialTheoreticalUses: 20,
          remainingUses: 20,
          unitCostPerUse: 1,
          referenceCostPerUse: 1,
          status: LabUnitStatus.SELLADO,
          ownershipType: StockOwnership.RESEARCH_PROJECT,
          researchProjectId: activeProjectId,
          expirationDate: new Date('2028-12-31'),
        },
      });

      const [tA, tB] = await Promise.all([
        prisma.researchTrial.create({
          data: {
            code: `${RUN_PREFIX}-TRL-KIT-A`,
            projectId: activeProjectId,
            executedById: adminUser.id,
            trialDate: new Date(),
            title: 'Ensayo A mismo kit',
            status: ResearchTrialStatus.OPEN,
          },
        }),
        prisma.researchTrial.create({
          data: {
            code: `${RUN_PREFIX}-TRL-KIT-B`,
            projectId: activeProjectId,
            executedById: adminUser.id,
            trialDate: new Date(),
            title: 'Ensayo B mismo kit',
            status: ResearchTrialStatus.OPEN,
          },
        }),
      ]);

      const [rA, rB] = await Promise.all([
        request(app)
          .post(`/api/research/trials/${tA.id}/execute`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            totalSamplesTested: 12,
            consumptions: [{ labReagentUnitId: unitKitRace.id.toString(), sampleUses: 12 }],
          }),
        request(app)
          .post(`/api/research/trials/${tB.id}/execute`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            totalSamplesTested: 12,
            consumptions: [{ labReagentUnitId: unitKitRace.id.toString(), sampleUses: 12 }],
          }),
      ]);

      // Si el bloqueo es estricto por saldo, exactamente 1 triunfa y 1 falla (remaining = 8)
      const okCount = [rA, rB].filter((r) => r.status === 200).length;
      const failCount = [rA, rB].filter((r) => r.status === 400 || r.status === 409).length;
      expect(okCount).toBe(1);
      expect(failCount).toBe(1);

      const unitAfter = await prisma.labReagentUnit.findUnique({ where: { id: unitKitRace.id } });
      expect(unitAfter?.remainingUses).toBe(8);
    });
  });

  // =========================================================================
  // 4. HALLAZGOS E INTEGRIDAD REFERENCIAL
  // =========================================================================
  describe('4. Hallazgos e integridad referencial', () => {
    it('Debe rechazar POST /findings con projectId o trialId inexistente -> 404 NOT_FOUND', async () => {
      const noPrj = await request(app)
        .post('/api/research/findings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: 999999,
          title: 'Hallazgo sin proyecto',
          findingType: ResearchFindingType.MILESTONE,
          summary: 'Resumen',
        });
      expect(noPrj.status).toBe(404);

      const noTrial = await request(app)
        .post('/api/research/findings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: activeProjectId,
          trialId: 999999,
          title: 'Hallazgo sin ensayo',
          findingType: ResearchFindingType.EXPERIMENTAL_RESULT,
          summary: 'Resumen',
        });
      expect(noTrial.status).toBe(404);
    });

    it('Debe rechazar POST /findings cuando trialId pertenece a OTRO proyecto -> 400', async () => {
      const res = await request(app)
        .post('/api/research/findings')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          projectId: activeProjectId,
          trialId: secondProjectTrialId,
          title: 'Hallazgo cruzado entre proyectos',
          findingType: ResearchFindingType.EXPERIMENTAL_RESULT,
          summary: 'Intento de vincular ensayo del proyecto B al proyecto A',
        });

      expect(res.status).toBe(400);
    });

    it('Debe impedir modificar un hallazgo ya publicado (isPublished=true) -> 400/409', async () => {
      const res = await request(app)
        .put(`/api/research/findings/${publishedFindingId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          title: 'Intento de alterar hallazgo publicado',
        });

      expect([400, 409]).toContain(res.status);
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA (.strict()), IDs Y RBAC
  // =========================================================================
  describe('5. Validación estricta (.strict()), IDs y RBAC', () => {
    it('Debe rechazar IDs malformados en params y query -> 400 VALIDATION_ERROR', async () => {
      const badGets = [
        '/api/research/projects/abc',
        '/api/research/projects/-1',
        '/api/research/investors/xyz',
        '/api/research/trials/0',
        '/api/research/findings/abc',
        '/api/research/investments?projectId=abc',
        '/api/research/donations?investorId=-5',
        '/api/research/transfers?projectId=nan',
        '/api/research/trials?status=ESTADO_FALSO',
      ];

      for (const path of badGets) {
        const res = await request(app)
          .get(path)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(res.status, `GET ${path}`).toBe(400);
        expect(res.body.status, `GET ${path}`).toBe('VALIDATION_ERROR');
      }
    });

    it('Debe devolver 404 NOT_FOUND (nunca 400 ni 500) para IDs inexistentes', async () => {
      const notFoundGets = [
        '/api/research/projects/999999',
        '/api/research/investors/999999',
        '/api/research/trials/999999',
        '/api/research/findings/999999',
      ];

      for (const path of notFoundGets) {
        const res = await request(app)
          .get(path)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(res.status, `GET ${path}`).toBe(404);
        expect(res.body.status, `GET ${path}`).toBe('NOT_FOUND');
      }

      const putPrj = await request(app)
        .put('/api/research/projects/999999')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ title: 'No existe' });
      expect(putPrj.status).toBe(404);

      const execTrial = await request(app)
        .post('/api/research/trials/999999/execute')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          totalSamplesTested: 1,
          consumptions: [{ labReagentUnitId: activeProjectUnitId.toString(), sampleUses: 1 }],
        });
      expect(execTrial.status).toBe(404);
    });

    it('Debe rechazar campos extra no permitidos (.strict() en Zod) -> 400 VALIDATION_ERROR', async () => {
      const prjRes = await request(app)
        .post('/api/research/projects')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          code: `${RUN_PREFIX}-STRICT-PRJ`,
          title: 'Proyecto con campo extra',
          type: ResearchProjectType.INSTITUTIONAL,
          remainingFunds: 999999,
        });
      expect(prjRes.status).toBe(400);
      expect(prjRes.body.status).toBe('VALIDATION_ERROR');

      const invRes = await request(app)
        .post('/api/research/investors')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: `${RUN_PREFIX} Strict Investor`,
          investorType: ResearchInvestorType.INDIVIDUAL,
          isAdmin: true,
        });
      expect(invRes.status).toBe(400);
      expect(invRes.body.status).toBe('VALIDATION_ERROR');

      const queryRes = await request(app)
        .get('/api/research/projects?unknownFilter=1')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(queryRes.status).toBe(400);
      expect(queryRes.body.status).toBe('VALIDATION_ERROR');
    });

    it('RBAC: usuario sin rol de investigación debe recibir 403 FORBIDDEN en GET y en escrituras', async () => {
      const getRes = await request(app)
        .get('/api/research/projects')
        .set('Authorization', `Bearer ${nonResearchToken}`);
      expect(getRes.status).toBe(403);

      const getInvRes = await request(app)
        .get('/api/research/investments')
        .set('Authorization', `Bearer ${nonResearchToken}`);
      expect(getInvRes.status).toBe(403);

      const postRes = await request(app)
        .post('/api/research/projects')
        .set('Authorization', `Bearer ${nonResearchToken}`)
        .send({
          code: `${RUN_PREFIX}-FORBIDDEN`,
          title: 'No autorizado',
          type: ResearchProjectType.INSTITUTIONAL,
        });
      expect(postRes.status).toBe(403);
    });

    it('RBAC de proyecto: usuario INVESTIGACION no asignado al proyecto debe recibir 403 al operar en él', async () => {
      const trialRes = await request(app)
        .post('/api/research/trials')
        .set('Authorization', `Bearer ${outsiderInvestigatorToken}`)
        .send({
          projectId: activeProjectId,
          title: 'Ensayo de investigador externo no miembro',
        });
      expect(trialRes.status).toBe(403);

      const findingRes = await request(app)
        .post('/api/research/findings')
        .set('Authorization', `Bearer ${outsiderInvestigatorToken}`)
        .send({
          projectId: activeProjectId,
          title: 'Hallazgo de investigador externo no miembro',
          findingType: ResearchFindingType.MILESTONE,
          summary: 'No pertenece al proyecto',
        });
      expect(findingRes.status).toBe(403);
    });

    it('RBAC de proyecto: miembro con canRecordTrials=false debe recibir 403 al crear ensayo', async () => {
      const trialRes = await request(app)
        .post('/api/research/trials')
        .set('Authorization', `Bearer ${restrictedMemberToken}`)
        .send({
          projectId: activeProjectId,
          title: 'Ensayo de miembro restringido',
        });
      expect(trialRes.status).toBe(403);
    });
  });
});
