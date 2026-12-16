import type { Request, Response, NextFunction } from 'express';
import { OrderService } from '../services/order.service.js';
import { serializeBigInt } from '../utils/serializer.js';

const isPurchasingOrAdmin = (roles: string[] = []): boolean => {
  return roles.includes('ADMINISTRADOR') || roles.includes('COMPRAS');
};

const isWarehouseOrAdmin = (roles: string[] = []): boolean => {
  return roles.includes('ADMINISTRADOR') || roles.includes('ALMACENISTA');
};

const canReadOrders = (roles: string[] = []): boolean => {
  return (
    isPurchasingOrAdmin(roles) ||
    isWarehouseOrAdmin(roles) ||
    roles.includes('ADMINISTRACION')
  );
};

export const getOrders = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userRoles = req.user?.roles ?? [];
    if (!canReadOrders(userRoles)) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message: 'No posee privilegios para consultar las órdenes de compra.',
      });
      return;
    }

    const { status, search } = req.query;

    const orders = await OrderService.listOrders({
      status:
        typeof status === 'string' && status.trim() !== ''
          ? status.trim()
          : undefined,
      search:
        typeof search === 'string' && search.trim() !== ''
          ? search.trim()
          : undefined,
    });

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(orders),
    });
  } catch (error) {
    next(error);
  }
};

export const getOrderById = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userRoles = req.user?.roles ?? [];
    if (!canReadOrders(userRoles)) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message:
          'No posee privilegios para consultar el detalle de esta orden de compra.',
      });
      return;
    }

    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!id) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message: 'ID de orden no proporcionado',
      });
      return;
    }

    const order = await OrderService.getOrderById(BigInt(id));
    if (!order) {
      res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Orden de compra no encontrada',
      });
      return;
    }

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(order),
    });
  } catch (error) {
    next(error);
  }
};

export const createOrder = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res
        .status(401)
        .json({ status: 'UNAUTHORIZED', message: 'Usuario no autenticado' });
      return;
    }

    // Defensa en profundidad: solo Compras y Administrador
    const userRoles = req.user.roles ?? [];
    if (!isPurchasingOrAdmin(userRoles)) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message:
          'Acceso denegado: Solo el departamento de Compras o Administración puede generar órdenes.',
      });
      return;
    }

    const {
      supplierId,
      currencyId,
      currency,
      exchangeRate,
      requisitionId,
      notes,
      items,
    } = req.body;

    if (!supplierId || isNaN(Number(supplierId))) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message: 'Debe seleccionar un proveedor registrado para la orden de compra',
      });
      return;
    }

    if ((!currencyId && !currency) || !Array.isArray(items) || items.length === 0) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message: 'Moneda e ítems son campos obligatorios',
      });
      return;
    }

    const formattedItems = items.map((item: any) => ({
      productId: BigInt(item.productId),
      unitId: Number(item.unitId),
      quantityOrdered: Number(item.quantityOrdered),
      unitPrice: Number(item.unitPrice),
      isExempt: Boolean(item.isExempt),
    }));

    const order = await OrderService.createOrder({
      supplierId: Number(supplierId),
      currencyId: currencyId ? Number(currencyId) : undefined,
      currency: currency ? String(currency) : undefined,
      exchangeRate: exchangeRate ? Number(exchangeRate) : undefined,
      requisitionId: requisitionId ? BigInt(requisitionId) : null,
      notes: notes ? String(notes) : null,
      createdById: req.user.id,
      items: formattedItems,
    });

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Orden de compra creada exitosamente',
      data: serializeBigInt(order),
    });
  } catch (error) {
    next(error);
  }
};

export const receiveOrder = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res
        .status(401)
        .json({ status: 'UNAUTHORIZED', message: 'Usuario no autenticado' });
      return;
    }

    // Defensa en profundidad: solo Almacén o Administrador pueden asentar inventario físico
    const userRoles = req.user.roles ?? [];
    if (!isWarehouseOrAdmin(userRoles)) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message:
          'Acceso denegado: Solo el personal de Almacén o Administración puede recibir mercancía física y generar lotes.',
      });
      return;
    }

    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;

    if (!id) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message: 'ID de orden no proporcionado',
      });
      return;
    }

    const { items, notes } = req.body;

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message:
          'Debe proporcionar la lista de ítems a recibir con sus respectivos lotes',
      });
      return;
    }

    const formattedItems = items.map((item: any) => {
      if (
        !item.orderItemId ||
        !item.quantityReceived ||
        !item.lotNumber
      ) {
        throw new Error(
          'Cada ítem requiere orderItemId, quantityReceived y lotNumber'
        );
      }
      const parsedExp =
        item.expirationDate !== undefined &&
        item.expirationDate !== null &&
        String(item.expirationDate).trim() !== ''
          ? new Date(item.expirationDate)
          : null;
      return {
        orderItemId: BigInt(item.orderItemId),
        quantityReceived: Number(item.quantityReceived),
        lotNumber: String(item.lotNumber),
        expirationDate: parsedExp,
        locationId: item.locationId ? Number(item.locationId) : 1,
        requiresQuarantine:
          item.requiresQuarantine !== undefined
            ? Boolean(item.requiresQuarantine)
            : undefined,
      };
    });

    const updatedOrder = await OrderService.receiveOrder({
      orderId: BigInt(id),
      receivedById: req.user.id,
      notes: notes ? String(notes) : null,
      items: formattedItems,
    });

    res.status(200).json({
      status: 'SUCCESS',
      message:
        'Recepción de mercancía asentada en inventario satisfactoriamente',
      data: serializeBigInt(updatedOrder),
    });
  } catch (error) {
    next(error);
  }
};

export const updateOrder = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({ status: 'UNAUTHORIZED', message: 'Usuario no autenticado' });
      return;
    }

    const userRoles = req.user.roles ?? [];
    if (!isPurchasingOrAdmin(userRoles)) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message: 'Acceso denegado: Solo Compras o Administración puede modificar órdenes.',
      });
      return;
    }

    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!id) {
      res.status(400).json({ status: 'BAD_REQUEST', message: 'ID de orden no proporcionado' });
      return;
    }

    const {
      supplierId,
      currencyId,
      currency,
      exchangeRate,
      requisitionId,
      notes,
      items,
    } = req.body;

    if (!supplierId || isNaN(Number(supplierId))) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message: 'Debe seleccionar un proveedor registrado para la orden de compra',
      });
      return;
    }

    if (!Array.isArray(items) || items.length === 0) {
      res.status(400).json({
        status: 'BAD_REQUEST',
        message: 'La orden debe incluir al menos un renglón/ítem',
      });
      return;
    }

    const formattedItems = items.map((item: any) => ({
      productId: BigInt(item.productId),
      unitId: Number(item.unitId),
      quantityOrdered: Number(item.quantityOrdered),
      unitPrice: Number(item.unitPrice),
      isExempt: Boolean(item.isExempt),
    }));

    const updated = await OrderService.updateOrder(
      BigInt(id),
      {
        supplierId: Number(supplierId),
        currencyId: currencyId ? Number(currencyId) : undefined,
        currency: currency ? String(currency) : undefined,
        exchangeRate: exchangeRate ? Number(exchangeRate) : undefined,
        requisitionId: requisitionId ? BigInt(requisitionId) : null,
        notes: notes ? String(notes) : null,
        items: formattedItems,
      }
    );

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Orden de compra actualizada exitosamente',
      data: serializeBigInt(updated),
    });
  } catch (error) {
    next(error);
  }
};

export const sendOrder = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    if (!req.user?.id) {
      res.status(401).json({ status: 'UNAUTHORIZED', message: 'Usuario no autenticado' });
      return;
    }

    const userRoles = req.user.roles ?? [];
    if (!isPurchasingOrAdmin(userRoles)) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message: 'Acceso denegado: Solo Compras o Administración puede enviar órdenes.',
      });
      return;
    }

    const rawId = req.params.id;
    const id = Array.isArray(rawId) ? rawId[0] : rawId;
    if (!id) {
      res.status(400).json({ status: 'BAD_REQUEST', message: 'ID de orden no proporcionado' });
      return;
    }

    const updated = await OrderService.sendOrder(BigInt(id));

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Orden de compra enviada al proveedor exitosamente',
      data: serializeBigInt(updated),
    });
  } catch (error) {
    next(error);
  }
};
