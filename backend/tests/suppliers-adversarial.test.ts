import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import app from '../src/app.js';
import { prisma } from '../src/config/prisma.js';
import { closeRedis } from '../src/config/redis.js';
import {
  getAdminAuthToken,
  getAuthTokenForRoles,
  getOrCreateTestDepartment,
} from './setup.js';

const ALIASES = [
  '/api/suppliers',
  '/api/purchasing/suppliers',
  '/api/purchasing/providers',
] as const;

describe('Adversarial: /api/suppliers y rutas alias (Unicidad, Paridad, Integridad, Validación y RBAC)', () => {
  let adminToken: string;
  let comprasToken: string;
  let adminisToken: string;
  let coordToken: string;
  let almacenToken: string;
  let bioanalistaToken: string;

  let testUserId: number;
  let testCurrencyId: number;
  let testDepartmentId: number;
  let testProductId: bigint;
  let testUnitId: number;

  const createdSupplierIds: number[] = [];
  const createdOrderIds: bigint[] = [];
  const createdDirectPaymentIds: bigint[] = [];
  const createdPaymentOrderIds: bigint[] = [];
  const createdRequisitionIds: bigint[] = [];

  // Semilla única por ejecución para evitar colisiones en PostgreSQL
  const seed = String(Date.now()).slice(-6);
  let rifCounter = 10;
  const nextRif = (prefix: 'J' | 'V' | 'E' | 'G' | 'P' | 'C' = 'J') => {
    rifCounter += 1;
    const body = `${seed}${String(rifCounter).padStart(2, '0')}`; // 8 dígitos
    if (prefix === 'P') return `P-AB${body}`;
    if (prefix === 'V' || prefix === 'E') return `${prefix}-${body}`;
    return `${prefix}-${body}-9`;
  };
  const nextName = (label: string) => `ADV-SUP-${seed}-${label}-${rifCounter}`;

  beforeAll(async () => {
    adminToken = getAdminAuthToken();
    comprasToken = getAuthTokenForRoles(['COMPRAS']);
    adminisToken = getAuthTokenForRoles(['ADMINISTRACION']);
    coordToken = getAuthTokenForRoles(['COORDINADOR']);
    almacenToken = getAuthTokenForRoles(['ALMACENISTA']);
    bioanalistaToken = getAuthTokenForRoles(['BIOANALISTA']);

    const [user, currency, dept, product] = await Promise.all([
      prisma.user.findFirst({ where: { isActive: true }, orderBy: { id: 'asc' } }),
      prisma.currency.findFirst({ orderBy: { id: 'asc' } }),
      getOrCreateTestDepartment(),
      prisma.product.findFirst({
        where: { isActive: true },
        orderBy: { id: 'asc' },
        select: { id: true, baseUnitId: true },
      }),
    ]);

    if (!user || !currency || !dept || !product) {
      throw new Error(
        'Se requiere al menos un usuario, moneda, departamento y producto activo en BD para suppliers-adversarial.test.ts'
      );
    }

    testUserId = user.id;
    testCurrencyId = currency.id;
    testDepartmentId = dept.id;
    testProductId = product.id;
    testUnitId = product.baseUnitId;
  });

  afterAll(async () => {
    try {
      if (createdPaymentOrderIds.length > 0) {
        await prisma.paymentOrder.deleteMany({
          where: { id: { in: createdPaymentOrderIds } },
        });
      }
      if (createdDirectPaymentIds.length > 0) {
        await prisma.directPayment.deleteMany({
          where: { id: { in: createdDirectPaymentIds } },
        });
      }
      if (createdOrderIds.length > 0) {
        await prisma.orderItem.deleteMany({
          where: { orderId: { in: createdOrderIds } },
        });
        await prisma.order.deleteMany({
          where: { id: { in: createdOrderIds } },
        });
      }
      if (createdRequisitionIds.length > 0) {
        await prisma.purchaseRequisitionItem.deleteMany({
          where: { requisitionId: { in: createdRequisitionIds } },
        });
        await prisma.purchaseRequisition.deleteMany({
          where: { id: { in: createdRequisitionIds } },
        });
      }
      if (createdSupplierIds.length > 0) {
        await prisma.supplier.deleteMany({
          where: { id: { in: createdSupplierIds } },
        });
      }
    } finally {
      await closeRedis().catch(() => {});
    }
  });

  // =========================================================================
  // 1. UNICIDAD, NORMALIZACIÓN FISCAL Y CONCURRENCIA
  // =========================================================================
  describe('1. Unicidad, normalización fiscal y concurrencia', () => {
    it('debe normalizar RIF/ID y rechazar duplicados variando mayúsculas, espacios, puntos o guiones (409)', async () => {
      const baseDigits = `${seed}01`; // 8 dígitos
      const createRes = await request(app)
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          rifOrId: `  j-${baseDigits}-7  `,
          name: `Distribuidora Fiscal ${seed} C.A.`,
          supplierType: 'VENTAS',
        });

      expect(createRes.status).toBe(201);
      expect(createRes.body.data.rifOrId).toBe(`J-${baseDigits}-7`);
      createdSupplierIds.push(createRes.body.data.id);

      const variants = [
        `J${baseDigits}7`,
        `j ${baseDigits.slice(0, 2)}.${baseDigits.slice(2, 5)}.${baseDigits.slice(5)}-7`,
        `J-${baseDigits}7`,
      ];

      for (const variant of variants) {
        const dupRes = await request(app)
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            rifOrId: variant,
            name: `Otra Empresa Distinta ${seed}-${variant.length}`,
          });

        expect(dupRes.status).toBe(409);
        expect(dupRes.body.status).toBe('CONFLICT');
        expect(dupRes.body.existingSupplier?.id).toBe(createRes.body.data.id);
      }
    });

    it('debe rechazar razón social duplicada variando mayúsculas y espacios múltiples en POST y PUT (409)', async () => {
      const rif1 = nextRif('J');
      const rif2 = nextRif('J');
      const rif3 = nextRif('J');

      const first = await request(app)
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          rifOrId: rif1,
          name: `  Laboratorios   Unicos ${seed}  C.A. `,
        });

      expect(first.status).toBe(201);
      createdSupplierIds.push(first.body.data.id);
      // Debe guardar con espacios colapsados y trimmed
      expect(first.body.data.name).toBe(`Laboratorios Unicos ${seed} C.A.`);

      // Duplicado en POST variando mayúsculas y espacios
      const dupPost = await request(app)
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          rifOrId: rif2,
          name: `laboratorios unicos ${seed} c.a.`,
        });

      if (dupPost.status === 201 && dupPost.body?.data?.id) {
        createdSupplierIds.push(dupPost.body.data.id);
      }
      expect(dupPost.status).toBe(409);
      expect(dupPost.body.status).toBe('CONFLICT');

      // Crear otro proveedor válido y luego intentar cambiar su nombre al del primero en PUT
      const second = await request(app)
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          rifOrId: rif3,
          name: `Empresa Diferente ${seed} S.A.`,
        });
      expect(second.status).toBe(201);
      createdSupplierIds.push(second.body.data.id);

      const dupPut = await request(app)
        .put(`/api/suppliers/${second.body.data.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          name: `  LABORATORIOS   UNICOS ${seed} C.A.  `,
        });

      expect(dupPut.status).toBe(409);
      expect(dupPut.body.status).toBe('CONFLICT');
    });

    it('dos POST simultáneos con el mismo RIF (distinto formato) deben responder 201 y 409 (nunca 500 P2002)', async () => {
      const digits = `${seed}02`;
      const [r1, r2] = await Promise.all([
        request(app)
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            rifOrId: `j-${digits}-5`,
            name: `Concurrencia RIF A ${seed}`,
          }),
        request(app)
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            rifOrId: ` J${digits}5 `,
            name: `Concurrencia RIF B ${seed}`,
          }),
      ]);

      for (const r of [r1, r2]) {
        if (r.status === 201 && r.body?.data?.id) {
          createdSupplierIds.push(r.body.data.id);
        }
      }

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
      const conflictRes = r1.status === 409 ? r1 : r2;
      expect(conflictRes.body.status).toBe('CONFLICT');
    });

    it('dos POST simultáneos con la misma razón social (distinto RIF) deben responder 201 y 409 (nunca 500)', async () => {
      const rifA = nextRif('J');
      const rifB = nextRif('J');
      const [r1, r2] = await Promise.all([
        request(app)
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            rifOrId: rifA,
            name: `Concurrencia Nombre ${seed} C.A.`,
          }),
        request(app)
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            rifOrId: rifB,
            name: `  concurrencia   nombre ${seed} c.a. `,
          }),
      ]);

      for (const r of [r1, r2]) {
        if (r.status === 201 && r.body?.data?.id) {
          createdSupplierIds.push(r.body.data.id);
        }
      }

      const statuses = [r1.status, r2.status].sort((a, b) => a - b);
      expect(statuses).toEqual([201, 409]);
    });
  });

  // =========================================================================
  // 2. PARIDAD TOTAL ENTRE RUTAS ALIAS
  // =========================================================================
  describe('2. Paridad total entre /api/suppliers, /api/purchasing/suppliers y /api/purchasing/providers', () => {
    it('los 3 alias deben rechazar con 400 VALIDATION_ERROR payloads inválidos, campos extra, IDs malformados y queries inválidas', async () => {
      for (const base of ALIASES) {
        const extraFieldRes = await request(app)
          .post(base)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            rifOrId: nextRif('J'),
            name: nextName('extra'),
            campoNoPermitido: 'hack',
          });
        if (extraFieldRes.status === 201 && extraFieldRes.body?.data?.id) {
          createdSupplierIds.push(extraFieldRes.body.data.id);
        }
        expect(extraFieldRes.status, `POST extra field en ${base}`).toBe(400);
        expect(extraFieldRes.body.status, `status POST extra en ${base}`).toBe(
          'VALIDATION_ERROR'
        );

        const badIdRes = await request(app)
          .get(`${base}/abc`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(badIdRes.status, `GET bad id en ${base}`).toBe(400);
        expect(badIdRes.body.status, `status GET bad id en ${base}`).toBe(
          'VALIDATION_ERROR'
        );

        const badQueryRes = await request(app)
          .get(`${base}?type=INVALIDO`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(badQueryRes.status, `GET bad query en ${base}`).toBe(400);
        expect(badQueryRes.body.status, `status GET bad query en ${base}`).toBe(
          'VALIDATION_ERROR'
        );

        const badStatementIdRes = await request(app)
          .get(`${base}/abc/statement`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(badStatementIdRes.status, `GET statement bad id en ${base}`).toBe(
          400
        );
        expect(badStatementIdRes.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('los 3 alias deben aplicar exactamente el mismo RBAC (401 sin token, 403 roles no permitidos)', async () => {
      for (const base of ALIASES) {
        // Sin token -> 401
        const noAuth = await request(app).get(base);
        expect(noAuth.status, `GET sin token en ${base}`).toBe(401);

        // BIOANALISTA -> 403 en GET /
        const bioGet = await request(app)
          .get(base)
          .set('Authorization', `Bearer ${bioanalistaToken}`);
        expect(bioGet.status, `BIOANALISTA GET en ${base}`).toBe(403);

        // ALMACENISTA -> 403 en POST /
        const almPost = await request(app)
          .post(base)
          .set('Authorization', `Bearer ${almacenToken}`)
          .send({ rifOrId: nextRif('J'), name: nextName('alm') });
        if (almPost.status === 201 && almPost.body?.data?.id) {
          createdSupplierIds.push(almPost.body.data.id);
        }
        expect(almPost.status, `ALMACENISTA POST en ${base}`).toBe(403);

        // COMPRAS -> 403 en DELETE /:id
        const compDel = await request(app)
          .delete(`${base}/99999999`)
          .set('Authorization', `Bearer ${comprasToken}`);
        expect(compDel.status, `COMPRAS DELETE en ${base}`).toBe(403);

        // ADMINISTRACION -> 403 en /debts (exclusivo ADMIN y COMPRAS)
        const admDebts = await request(app)
          .get(`${base}/debts`)
          .set('Authorization', `Bearer ${adminisToken}`);
        expect(admDebts.status, `ADMINISTRACION GET /debts en ${base}`).toBe(403);
      }
    });
  });

  // =========================================================================
  // 3. INTEGRIDAD REFERENCIAL Y PROVEEDORES INACTIVOS
  // =========================================================================
  describe('3. Integridad referencial y proveedores inactivos', () => {
    let supWithOrderId: number;
    let supWithDirectPaymentId: number;
    let supWithPaymentOrderId: number;
    let inactiveSupplierId: number;
    let inactiveSupplierRif: string;
    let inactiveSupplierName: string;

    beforeAll(async () => {
      // Proveedor con Order
      const sOrder = await prisma.supplier.create({
        data: {
          rifOrId: nextRif('J'),
          name: nextName('WITH-ORDER'),
          supplierType: 'VENTAS',
          isActive: true,
        },
      });
      supWithOrderId = sOrder.id;
      createdSupplierIds.push(sOrder.id);

      const order = await prisma.order.create({
        data: {
          orderNumber: `OC-ADV-SUP-${seed}-1`,
          supplierId: sOrder.id,
          currencyId: testCurrencyId,
          exchangeRate: 1,
          subtotal: 50,
          taxTotal: 8,
          total: 58,
          createdById: testUserId,
        },
      });
      createdOrderIds.push(order.id);

      // Proveedor con DirectPayment
      const sDP = await prisma.supplier.create({
        data: {
          rifOrId: nextRif('J'),
          name: nextName('WITH-DP'),
          supplierType: 'SERVICIOS',
          isActive: true,
        },
      });
      supWithDirectPaymentId = sDP.id;
      createdSupplierIds.push(sDP.id);

      const dp = await prisma.directPayment.create({
        data: {
          serviceOrderNumber: `OS-ADV-SUP-${seed}-1`,
          concept: 'Servicio de prueba referencial',
          beneficiary: `${sDP.name} (${sDP.rifOrId})`,
          supplierId: sDP.id,
          departmentId: testDepartmentId,
          amountPaid: 100,
          transactionCurrency: 'USD',
          exchangeRate: 1,
          equivalentAmountUsd: 100,
          registeredById: testUserId,
        },
      });
      createdDirectPaymentIds.push(dp.id);

      // Proveedor con PaymentOrder
      const sPO = await prisma.supplier.create({
        data: {
          rifOrId: nextRif('J'),
          name: nextName('WITH-PO'),
          supplierType: 'AMBOS',
          isActive: true,
        },
      });
      supWithPaymentOrderId = sPO.id;
      createdSupplierIds.push(sPO.id);

      const po = await prisma.paymentOrder.create({
        data: {
          paymentOrderNumber: `OP-ADV-SUP-${seed}-1`,
          sourceType: 'SERVICE_ORDER',
          supplierId: sPO.id,
          beneficiaryName: sPO.name,
          concept: 'Orden de pago referencial',
          debtCurrency: 'USD',
          totalDebtAmount: 200,
          remainingBalance: 200,
          createdById: testUserId,
        },
      });
      createdPaymentOrderIds.push(po.id);

      // Proveedor inactivo
      inactiveSupplierRif = nextRif('J');
      inactiveSupplierName = `Proveedor Inactivo Test ${seed}`;
      const sInactive = await prisma.supplier.create({
        data: {
          rifOrId: inactiveSupplierRif,
          name: inactiveSupplierName,
          supplierType: 'AMBOS',
          isActive: false,
        },
      });
      inactiveSupplierId = sInactive.id;
      createdSupplierIds.push(sInactive.id);
    });

    it('debe bloquear DELETE con 409 cuando el proveedor tiene Order, DirectPayment o PaymentOrder asociados (nunca 500 P2003)', async () => {
      for (const id of [
        supWithOrderId,
        supWithDirectPaymentId,
        supWithPaymentOrderId,
      ]) {
        const res = await request(app)
          .delete(`/api/suppliers/${id}`)
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status, `DELETE supplier #${id}`).toBe(409);
        expect(res.body.status).toBe('CONFLICT');

        const stillThere = await prisma.supplier.findUnique({ where: { id } });
        expect(stillThere).not.toBeNull();
      }
    });

    it('debe bloquear asociación de proveedor inactivo en nueva Orden de Compra (POST /api/orders)', async () => {
      const res = await request(app)
        .post('/api/orders')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          supplierId: inactiveSupplierId,
          currencyId: testCurrencyId,
          items: [
            {
              productId: testProductId.toString(),
              unitId: testUnitId,
              quantityOrdered: 2,
              unitPrice: 10,
            },
          ],
        });

      expect([400, 409]).toContain(res.status);
    });

    it('debe bloquear asociación de proveedor inactivo al convertir una Preorden (POST /api/purchase-requisitions/:id/convert)', async () => {
      const reqRecord = await prisma.purchaseRequisition.create({
        data: {
          requisitionNumber: `PRE-ADV-SUP-${seed}-1`,
          departmentId: testDepartmentId,
          justification: 'Prueba conversión con proveedor inactivo',
          status: 'EN_COTIZACION',
          createdById: testUserId,
          items: {
            create: [
              {
                productId: testProductId,
                unitId: testUnitId,
                quantityRequested: 3,
              },
            ],
          },
        },
        include: { items: true },
      });
      createdRequisitionIds.push(reqRecord.id);

      const res = await request(app)
        .post(`/api/purchase-requisitions/${reqRecord.id.toString()}/convert-to-order`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          supplierId: inactiveSupplierId,
          currencyId: testCurrencyId,
          items: [
            {
              itemId: reqRecord.items[0]!.id.toString(),
              productId: testProductId.toString(),
              unitId: testUnitId,
              quantityOrdered: 3,
              unitPrice: 15,
            },
          ],
        });

      expect([400, 409]).toContain(res.status);
    });

    it('debe bloquear asociación de proveedor inactivo en Pago Directo (por supplierId, por beneficiary y por newSupplier.promoteIfExists)', async () => {
      // 1. Por supplierId
      const byIdRes = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Servicio con proveedor inactivo por ID',
          supplierId: inactiveSupplierId,
          departmentId: testDepartmentId,
          amountPaid: 50,
          transactionCurrency: 'USD',
        });
      if (byIdRes.status === 201 && byIdRes.body?.data?.id) {
        createdDirectPaymentIds.push(BigInt(byIdRes.body.data.id));
      }
      expect([400, 409]).toContain(byIdRes.status);

      // 2. Por beneficiary exacto
      const byBeneficiaryRes = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Servicio con proveedor inactivo por nombre',
          beneficiary: inactiveSupplierName,
          departmentId: testDepartmentId,
          amountPaid: 50,
          transactionCurrency: 'USD',
        });
      if (byBeneficiaryRes.status === 201 && byBeneficiaryRes.body?.data?.id) {
        createdDirectPaymentIds.push(BigInt(byBeneficiaryRes.body.data.id));
      }
      expect([400, 409]).toContain(byBeneficiaryRes.status);

      // 3. Por newSupplier con promoteIfExists: true apuntando al RIF del proveedor INACTIVO
      const byPromoteRes = await request(app)
        .post('/api/financial/direct-payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          concept: 'Intento bypass proveedor inactivo con promoteIfExists',
          departmentId: testDepartmentId,
          amountPaid: 50,
          transactionCurrency: 'USD',
          newSupplier: {
            rifOrId: inactiveSupplierRif,
            name: inactiveSupplierName,
            promoteIfExists: true,
          },
        });
      if (byPromoteRes.status === 201 && byPromoteRes.body?.data?.id) {
        createdDirectPaymentIds.push(BigInt(byPromoteRes.body.data.id));
      }
      expect([400, 409]).toContain(byPromoteRes.status);
    });
  });

  // =========================================================================
  // 4. VALIDACIÓN DE DATOS DE CONTACTO/FISCALES Y FILTROS DE BÚSQUEDA
  // =========================================================================
  describe('4. Validación de datos de contacto/fiscales y filtros de búsqueda', () => {
    it('debe rechazar name vacío, solo espacios, tipo no-string o longitud extrema en POST y PUT (400)', async () => {
      const invalidNames: unknown[] = [
        '',
        '     ',
        12345,
        { text: 'obj' },
        'A'.repeat(201),
      ];

      for (const badName of invalidNames) {
        const res = await request(app)
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            rifOrId: nextRif('J'),
            name: badName,
          });
        if (res.status === 201 && res.body?.data?.id) {
          createdSupplierIds.push(res.body.data.id);
        }
        expect(res.status, `POST name=${JSON.stringify(badName)}`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      // Crear uno válido y probar PUT con name solo espacios
      const valid = await request(app)
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          rifOrId: nextRif('J'),
          name: nextName('PUT-NAME-GUARD'),
        });
      expect(valid.status).toBe(201);
      createdSupplierIds.push(valid.body.data.id);

      const badPut = await request(app)
        .put(`/api/suppliers/${valid.body.data.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: '   ' });
      expect(badPut.status).toBe(400);
      expect(badPut.body.status).toBe('VALIDATION_ERROR');
    });

    it('debe rechazar correos electrónicos inválidos y teléfonos inválidos (400 VALIDATION_ERROR)', async () => {
      const invalidEmails = [
        'no-es-correo',
        'usuario@dominio',
        'usuario@dominio.',
        'con espacios@test.com',
        `${'a'.repeat(250)}@test.com`,
      ];

      for (const email of invalidEmails) {
        const res = await request(app)
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            rifOrId: nextRif('J'),
            name: nextName('BAD-EMAIL'),
            email,
          });
        if (res.status === 201 && res.body?.data?.id) {
          createdSupplierIds.push(res.body.data.id);
        }
        expect(res.status, `POST email=${email}`).toBe(400);
        expect(res.body.status).toBe('VALIDATION_ERROR');
      }

      const invalidPhones = ['0499-1234567', '0414-123', '+123', '0414-ABCDEFG'];
      for (const phone of invalidPhones) {
        const res = await request(app)
          .post('/api/suppliers')
          .set('Authorization', `Bearer ${adminToken}`)
          .send({
            rifOrId: nextRif('J'),
            name: nextName('BAD-PHONE'),
            phone,
          });
        if (res.status === 201 && res.body?.data?.id) {
          createdSupplierIds.push(res.body.data.id);
        }
        expect(res.status, `POST phone=${phone}`).toBe(400);
      }
    });

    it('debe rechazar supplierType inválido, isActive no-booleano y longitudes extremas en contactName/address', async () => {
      const badTypeRes = await request(app)
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          rifOrId: nextRif('J'),
          name: nextName('BAD-TYPE'),
          supplierType: 'INVALIDO',
        });
      if (badTypeRes.status === 201 && badTypeRes.body?.data?.id) {
        createdSupplierIds.push(badTypeRes.body.data.id);
      }
      expect(badTypeRes.status).toBe(400);
      expect(badTypeRes.body.status).toBe('VALIDATION_ERROR');

      const valid = await request(app)
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          rifOrId: nextRif('J'),
          name: nextName('BOOL-GUARD'),
        });
      expect(valid.status).toBe(201);
      createdSupplierIds.push(valid.body.data.id);

      // isActive: "false" NO debe coercionar a true
      const badBoolRes = await request(app)
        .put(`/api/suppliers/${valid.body.data.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ isActive: 'false' });
      expect(badBoolRes.status).toBe(400);
      expect(badBoolRes.body.status).toBe('VALIDATION_ERROR');

      // Longitudes extremas
      const longFieldsRes = await request(app)
        .put(`/api/suppliers/${valid.body.data.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          contactName: 'C'.repeat(151),
          address: 'D'.repeat(501),
        });
      expect(longFieldsRes.status).toBe(400);
      expect(longFieldsRes.body.status).toBe('VALIDATION_ERROR');
    });

    it('debe manejar caracteres especiales en ?search= de forma segura y rechazar ?search= extremo o queries inválidas', async () => {
      const specialSearches = [
        "'; DROP TABLE suppliers;--",
        '%_\\',
        'proveedor "especial" 🧪',
      ];

      for (const q of specialSearches) {
        const res = await request(app)
          .get('/api/suppliers')
          .query({ search: q, _t: '123456' })
          .set('Authorization', `Bearer ${adminToken}`);

        expect(res.status, `GET search=${q}`).toBe(200);
        expect(res.body.status).toBe('SUCCESS');
        expect(Array.isArray(res.body.data)).toBe(true);
      }

      // search > 200 chars -> 400
      const tooLong = await request(app)
        .get('/api/suppliers')
        .query({ search: 'X'.repeat(201) })
        .set('Authorization', `Bearer ${adminToken}`);
      expect(tooLong.status).toBe(400);
      expect(tooLong.body.status).toBe('VALIDATION_ERROR');

      // includeInactive inválido -> 400
      const badInactive = await request(app)
        .get('/api/suppliers?includeInactive=talvez')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(badInactive.status).toBe(400);
      expect(badInactive.body.status).toBe('VALIDATION_ERROR');

      // query param desconocido -> 400
      const unknownParam = await request(app)
        .get('/api/suppliers?hack=1')
        .set('Authorization', `Bearer ${adminToken}`);
      expect(unknownParam.status).toBe(400);
      expect(unknownParam.body.status).toBe('VALIDATION_ERROR');
    });
  });

  // =========================================================================
  // 5. VALIDACIÓN ESTRICTA, IDs MALFORMADOS/INEXISTENTES Y RBAC COMPLETO
  // =========================================================================
  describe('5. Validación estricta, IDs malformados/inexistentes y RBAC', () => {
    it('debe rechazar IDs malformados con 400 VALIDATION_ERROR en todos los endpoints con :id', async () => {
      const badIds = ['abc', '0', '-5', '1.5', '999999999999999'];

      for (const badId of badIds) {
        const getRes = await request(app)
          .get(`/api/suppliers/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(getRes.status, `GET /${badId}`).toBe(400);
        expect(getRes.body.status).toBe('VALIDATION_ERROR');

        const putRes = await request(app)
          .put(`/api/suppliers/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ name: 'Test' });
        expect(putRes.status, `PUT /${badId}`).toBe(400);
        expect(putRes.body.status).toBe('VALIDATION_ERROR');

        const delRes = await request(app)
          .delete(`/api/suppliers/${badId}`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(delRes.status, `DELETE /${badId}`).toBe(400);
        expect(delRes.body.status).toBe('VALIDATION_ERROR');

        const stmtRes = await request(app)
          .get(`/api/suppliers/${badId}/statement`)
          .set('Authorization', `Bearer ${adminToken}`);
        expect(stmtRes.status, `GET /${badId}/statement`).toBe(400);
        expect(stmtRes.body.status).toBe('VALIDATION_ERROR');

        const payRes = await request(app)
          .post(`/api/suppliers/${badId}/payments`)
          .set('Authorization', `Bearer ${adminToken}`)
          .send({ amountPaid: 10, transactionCurrency: 'USD' });
        expect(payRes.status, `POST /${badId}/payments`).toBe(400);
        expect(payRes.body.status).toBe('VALIDATION_ERROR');
      }
    });

    it('debe responder 404 NOT_FOUND para IDs inexistentes (incluyendo statement y payments, sin filtrar P2025 ni 400)', async () => {
      const missingId = 99999999;

      const getRes = await request(app)
        .get(`/api/suppliers/${missingId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(getRes.status).toBe(404);
      expect(getRes.body.status).toBe('NOT_FOUND');

      const putRes = await request(app)
        .put(`/api/suppliers/${missingId}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: 'Inexistente' });
      expect(putRes.status).toBe(404);
      expect(putRes.body.status).toBe('NOT_FOUND');

      const delRes = await request(app)
        .delete(`/api/suppliers/${missingId}`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(delRes.status).toBe(404);
      expect(delRes.body.status).toBe('NOT_FOUND');

      const stmtRes = await request(app)
        .get(`/api/suppliers/${missingId}/statement`)
        .set('Authorization', `Bearer ${adminToken}`);
      expect(stmtRes.status).toBe(404);
      expect(stmtRes.body.status).toBe('NOT_FOUND');

      const payRes = await request(app)
        .post(`/api/suppliers/${missingId}/payments`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ amountPaid: 10, transactionCurrency: 'USD' });
      expect(payRes.status).toBe(404);
      expect(payRes.body.status).toBe('NOT_FOUND');
    });

    it('debe rechazar body vacío en PUT y campos extra (.strict()) en POST, PUT y POST /payments', async () => {
      const valid = await request(app)
        .post('/api/suppliers')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          rifOrId: nextRif('J'),
          name: nextName('STRICT-TEST'),
        });
      expect(valid.status).toBe(201);
      createdSupplierIds.push(valid.body.data.id);

      // PUT vacío {}
      const emptyPut = await request(app)
        .put(`/api/suppliers/${valid.body.data.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({});
      expect(emptyPut.status).toBe(400);
      expect(emptyPut.body.status).toBe('VALIDATION_ERROR');

      // PUT con campo extra
      const extraPut = await request(app)
        .put(`/api/suppliers/${valid.body.data.id}`)
        .set('Authorization', `Bearer ${adminToken}`)
        .send({ name: nextName('STRICT-OK'), isAdmin: true });
      expect(extraPut.status).toBe(400);
      expect(extraPut.body.status).toBe('VALIDATION_ERROR');

      // POST /payments con campo extra
      const extraPay = await request(app)
        .post('/api/suppliers/payments')
        .set('Authorization', `Bearer ${adminToken}`)
        .send({
          supplierId: valid.body.data.id,
          amountPaid: 10,
          transactionCurrency: 'USD',
          extraHackerField: 123,
        });
      expect(extraPay.status).toBe(400);
      expect(extraPay.body.status).toBe('VALIDATION_ERROR');
    });

    it('debe aplicar matriz RBAC completa (401 sin token, 403 roles no autorizados)', async () => {
      // Sin token en todos los métodos
      const noTokenResults = await Promise.all([
        request(app).get('/api/suppliers'),
        request(app).get('/api/suppliers/1'),
        request(app).post('/api/suppliers').send({}),
        request(app).put('/api/suppliers/1').send({}),
        request(app).delete('/api/suppliers/1'),
        request(app).get('/api/suppliers/debts'),
        request(app).get('/api/suppliers/1/statement'),
        request(app).post('/api/suppliers/payments').send({}),
        request(app).post('/api/suppliers/1/payments').send({}),
      ]);
      for (const r of noTokenResults) {
        expect(r.status).toBe(401);
      }

      // ALMACENISTA puede leer GET / pero NO puede mutar ni ver finanzas
      const almList = await request(app)
        .get('/api/suppliers')
        .set('Authorization', `Bearer ${almacenToken}`);
      expect(almList.status).toBe(200);

      const almPut = await request(app)
        .put('/api/suppliers/1')
        .set('Authorization', `Bearer ${almacenToken}`)
        .send({ name: 'Intento Almacenista' });
      expect(almPut.status).toBe(403);

      const almDebts = await request(app)
        .get('/api/suppliers/debts')
        .set('Authorization', `Bearer ${almacenToken}`);
      expect(almDebts.status).toBe(403);

      // COORDINADOR y ADMINISTRACION no pueden DELETE ni ver /debts ni /payments
      for (const tok of [coordToken, adminisToken]) {
        const delRes = await request(app)
          .delete('/api/suppliers/99999999')
          .set('Authorization', `Bearer ${tok}`);
        expect(delRes.status).toBe(403);

        const stmtRes = await request(app)
          .get('/api/suppliers/99999999/statement')
          .set('Authorization', `Bearer ${tok}`);
        expect(stmtRes.status).toBe(403);

        const payRes = await request(app)
          .post('/api/suppliers/payments')
          .set('Authorization', `Bearer ${tok}`)
          .send({ supplierId: 99999999, amountPaid: 10 });
        expect(payRes.status).toBe(403);
      }
    });
  });
});
