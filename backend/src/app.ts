import express from 'express';
import cors from 'cors';
import helmet from 'helmet';
import compression from 'compression';
import swaggerUi from 'swagger-ui-express';
import { swaggerSpec, swaggerUiOptions } from './config/swagger.js';
import { httpLogger } from './config/logger.js';
import { errorHandler } from './middlewares/error.middleware.js';

import healthRoutes from './routes/health.routes.js';
import authRoutes from './routes/auth.routes.js';
import userRoutes from './routes/user.routes.js';
import catalogRoutes from './routes/catalog.routes.js';
import productRoutes from './routes/product.routes.js';
import currencyRoutes from './routes/currency.routes.js';
import exchangeRateRoutes from './routes/exchange-rate.routes.js';
import supplierRoutes from './routes/supplier.routes.js';
import orderRoutes from './routes/order.routes.js';
import purchaseFinanceRoutes from './routes/purchase-finance.routes.js';
import purchaseRequisitionRoutes from './routes/purchase-requisition.routes.js';
import stockAdjustmentRoutes from './routes/stock-adjustment.routes.js';
import inventoryRoutes from './routes/inventory.routes.js';
import inventoryMasterRoutes from './routes/inventory-master.routes.js';
import requestRoutes from './routes/request.routes.js';
import labRoutes from './routes/lab.routes.js';
import reportRoutes from './routes/report.routes.js';
import exportRoutes from './routes/export.routes.js';
import dashboardRoutes from './routes/dashboard.routes.js';
import bankAccountRoutes from './routes/bank-account.routes.js';
import directPaymentRoutes from './routes/direct-payment.routes.js';
import treasuryRoutes from './routes/treasury.routes.js';
import researchRoutes from './routes/research.routes.js';
import fridgeAuditRoutes from './routes/fridge-audit.routes.js';

const app: express.Application = express();

// Seguridad de cabeceras HTTP
app.use(
  helmet({
    crossOriginResourcePolicy: false,
    contentSecurityPolicy: false,
  })
);

// Compresión Gzip/Deflate de respuestas HTTP
app.use(compression());

// Logging estructurado de peticiones HTTP con X-Request-Id
app.use(httpLogger);

// Configuración de CORS
const allowedOrigins = Array.from(
  new Set([
    'http://localhost:3000',
    'http://localhost:3001',
    ...(process.env.CORS_ORIGIN
      ? process.env.CORS_ORIGIN.split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : []),
  ])
);

app.use(
  cors({
    origin: allowedOrigins,
    credentials: true,
  })
);

app.use(express.json());

// Swagger Docs (OpenAPI)
app.use(
  '/api/docs',
  swaggerUi.serve,
  swaggerUi.setup(swaggerSpec, swaggerUiOptions)
);
app.get('/api/docs.json', (_req, res) => {
  res.setHeader('Content-Type', 'application/json');
  res.send(swaggerSpec);
});

// Rutas del Dashboard
app.use('/api/dashboard', dashboardRoutes);

// Rutas de Identidad y Catálogo Base
app.use('/api/health', healthRoutes);
app.use('/api/auth', authRoutes);
app.use('/api/users', userRoutes);
app.use('/api/catalog', catalogRoutes);
app.use('/api/products', productRoutes);
app.use('/api/currencies', currencyRoutes);
app.use('/api/exchange-rates', exchangeRateRoutes);
app.use('/api/suppliers', supplierRoutes);
app.use('/api/purchasing/suppliers', supplierRoutes);
app.use('/api/purchasing/providers', supplierRoutes);

// Compras y Finanzas
app.use('/api/orders', orderRoutes);
app.use('/api/orders', purchaseFinanceRoutes);
app.use('/api/purchase-requisitions', purchaseRequisitionRoutes);
app.use('/api/financial/bank-accounts', bankAccountRoutes);
app.use('/api/financial/direct-payments', directPaymentRoutes);
app.use('/api/treasury', treasuryRoutes);

// Inventario, Ajustes y Maestros
app.use('/api/inventory', stockAdjustmentRoutes);
app.use('/api/inventory', inventoryRoutes);
app.use('/api/inventory/masters', inventoryMasterRoutes);

// Solicitudes y Laboratorio Clínico
app.use('/api/requests', requestRoutes);
app.use('/api/lab', labRoutes);

// Auditoría de Cotejo Físico de Neveras
app.use('/api/fridge-audits', fridgeAuditRoutes);

// Investigación y Docencia
app.use('/api/research', researchRoutes);

// Reportería y Exportaciones
app.use('/api/reports', reportRoutes);
app.use('/api/exports', exportRoutes);

// Manejador centralizado de errores
app.use(errorHandler);

export default app;
