import { Router } from 'express';
import {
  getCatalogs,
  createCategory,
  createBrand,
  getProducts,
  getProductById,
  createProduct,
  updateProduct,
  updateProductStatus,
  deleteProduct,
} from '../controllers/product.controller.js';
import { authenticateJWT } from '../middlewares/auth.middleware.js';
import { requireRoles } from '../middlewares/role.middleware.js';
import {
  validateParams,
  validateQuery,
  validateRequest,
} from '../middlewares/validate.middleware.js';
import {
  CreateBrandSchema,
  CreateCategorySchema,
  CreateProductSchema,
  ListProductsQuerySchema,
  ProductIdParamSchema,
  UpdateProductSchema,
  UpdateProductStatusSchema,
} from '../schemas/product.schema.js';

const router: Router = Router();

router.use(authenticateJWT);

router.get('/catalogs', getCatalogs);
router.get('/', validateQuery(ListProductsQuerySchema), getProducts);
router.get('/:id', validateParams(ProductIdParamSchema), getProductById);

// Creación y Modificación
router.post(
  '/categories',
  requireRoles(['ADMINISTRADOR', 'COMPRAS']),
  validateRequest(CreateCategorySchema),
  createCategory
);
router.post(
  '/brands',
  requireRoles(['ADMINISTRADOR', 'COMPRAS']),
  validateRequest(CreateBrandSchema),
  createBrand
);
router.post(
  '/',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'LABORATORIO']),
  validateRequest(CreateProductSchema),
  createProduct
);
router.put(
  '/:id',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ALMACENISTA']),
  validateParams(ProductIdParamSchema),
  validateRequest(UpdateProductSchema),
  updateProduct
);
router.patch(
  '/:id/status',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ALMACENISTA']),
  validateParams(ProductIdParamSchema),
  validateRequest(UpdateProductStatusSchema),
  updateProductStatus
);
router.patch(
  '/:id',
  requireRoles(['ADMINISTRADOR', 'COMPRAS', 'ALMACENISTA']),
  validateParams(ProductIdParamSchema),
  validateRequest(UpdateProductSchema),
  updateProduct
);
router.delete(
  '/:id',
  requireRoles(['ADMINISTRADOR']),
  validateParams(ProductIdParamSchema),
  deleteProduct
);

export default router;
