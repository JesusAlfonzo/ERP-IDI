import type { Request, Response, NextFunction } from 'express';
import { InventoryMasterService } from '../services/inventory-master.service.js';

export class InventoryMasterController {
  // --- CATEGORÍAS ---
  static async getCategories(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const categories = await InventoryMasterService.listCategories();
      res.json(categories);
    } catch (error) {
      next(error);
    }
  }

  static async getCategoryById(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const category = await InventoryMasterService.getCategoryById(id);
      res.json(category);
    } catch (error) {
      next(error);
    }
  }

  static async createCategory(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const category = await InventoryMasterService.createCategory(req.body);
      res.status(201).json(category);
    } catch (error) {
      next(error);
    }
  }

  static async updateCategory(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const category = await InventoryMasterService.updateCategory(
        id,
        req.body
      );
      res.json(category);
    } catch (error) {
      next(error);
    }
  }

  static async deleteCategory(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      await InventoryMasterService.deleteCategory(id);
      res.json({
        status: 'SUCCESS',
        message: 'Categoría eliminada exitosamente',
      });
    } catch (error) {
      next(error);
    }
  }

  // --- MARCAS ---
  static async getBrands(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const brands = await InventoryMasterService.listBrands();
      res.json(brands);
    } catch (error) {
      next(error);
    }
  }

  static async getBrandById(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const brand = await InventoryMasterService.getBrandById(id);
      res.json(brand);
    } catch (error) {
      next(error);
    }
  }

  static async createBrand(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const brand = await InventoryMasterService.createBrand(req.body);
      res.status(201).json(brand);
    } catch (error) {
      next(error);
    }
  }

  static async updateBrand(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const brand = await InventoryMasterService.updateBrand(id, req.body);
      res.json(brand);
    } catch (error) {
      next(error);
    }
  }

  static async deleteBrand(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      await InventoryMasterService.deleteBrand(id);
      res.json({ status: 'SUCCESS', message: 'Marca eliminada exitosamente' });
    } catch (error) {
      next(error);
    }
  }

  // --- UNIDADES ---
  static async getUnits(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const units = await InventoryMasterService.listUnits();
      res.json(units);
    } catch (error) {
      next(error);
    }
  }

  static async getUnitById(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const unit = await InventoryMasterService.getUnitById(id);
      res.json(unit);
    } catch (error) {
      next(error);
    }
  }

  static async createUnit(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const unit = await InventoryMasterService.createUnit(req.body);
      res.status(201).json(unit);
    } catch (error) {
      next(error);
    }
  }

  static async updateUnit(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const unit = await InventoryMasterService.updateUnit(id, req.body);
      res.json(unit);
    } catch (error) {
      next(error);
    }
  }

  static async deleteUnit(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      await InventoryMasterService.deleteUnit(id);
      res.json({
        status: 'SUCCESS',
        message: 'Unidad de medida eliminada exitosamente',
      });
    } catch (error) {
      next(error);
    }
  }

  // --- UBICACIONES ---
  static async getLocations(
    _req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const locations = await InventoryMasterService.listLocations();
      res.json(locations);
    } catch (error) {
      next(error);
    }
  }

  static async getLocationById(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const location = await InventoryMasterService.getLocationById(id);
      res.json(location);
    } catch (error) {
      next(error);
    }
  }

  static async createLocation(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const location = await InventoryMasterService.createLocation(req.body);
      res.status(201).json(location);
    } catch (error) {
      next(error);
    }
  }

  static async updateLocation(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const location = await InventoryMasterService.updateLocation(
        id,
        req.body
      );
      res.json(location);
    } catch (error) {
      next(error);
    }
  }

  static async deleteLocation(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      await InventoryMasterService.deleteLocation(id);
      res.json({
        status: 'SUCCESS',
        message: 'Ubicación física eliminada exitosamente',
      });
    } catch (error) {
      next(error);
    }
  }

  // --- MÉTODOS DE PAGO ---
  static async getPaymentMethods(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const activeOnly = req.query.activeOnly === 'true';
      const items = await InventoryMasterService.listPaymentMethods(activeOnly);
      res.json(items);
    } catch (error) {
      next(error);
    }
  }

  static async getPaymentMethodById(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const item = await InventoryMasterService.getPaymentMethodById(id);
      res.json(item);
    } catch (error) {
      next(error);
    }
  }

  static async createPaymentMethod(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const item = await InventoryMasterService.createPaymentMethod(req.body);
      res.status(201).json(item);
    } catch (error) {
      next(error);
    }
  }

  static async updatePaymentMethod(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const item = await InventoryMasterService.updatePaymentMethod(
        id,
        req.body
      );
      res.json(item);
    } catch (error) {
      next(error);
    }
  }

  static async deletePaymentMethod(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      await InventoryMasterService.deletePaymentMethod(id);
      res.json({
        status: 'SUCCESS',
        message: 'Método de pago eliminado exitosamente',
      });
    } catch (error) {
      next(error);
    }
  }

  // --- CONCEPTOS DE JUSTIFICACIÓN Y PROTOCOLOS ---
  static async getJustificationConcepts(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const activeOnly = req.query.activeOnly === 'true';
      const category =
        typeof req.query.category === 'string' ? req.query.category : undefined;
      const items = await InventoryMasterService.listJustificationConcepts(
        category,
        activeOnly
      );
      res.json(items);
    } catch (error) {
      next(error);
    }
  }

  static async getJustificationConceptById(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const item = await InventoryMasterService.getJustificationConceptById(id);
      res.json(item);
    } catch (error) {
      next(error);
    }
  }

  static async createJustificationConcept(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const item = await InventoryMasterService.createJustificationConcept(
        req.body
      );
      res.status(201).json(item);
    } catch (error) {
      next(error);
    }
  }

  static async updateJustificationConcept(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      const item = await InventoryMasterService.updateJustificationConcept(
        id,
        req.body
      );
      res.json(item);
    } catch (error) {
      next(error);
    }
  }

  static async deleteJustificationConcept(
    req: Request,
    res: Response,
    next: NextFunction
  ): Promise<void> {
    try {
      const id = Number(req.params.id);
      await InventoryMasterService.deleteJustificationConcept(id);
      res.json({
        status: 'SUCCESS',
        message: 'Concepto de justificación eliminado exitosamente',
      });
    } catch (error) {
      next(error);
    }
  }
}
