import type { Request, Response, NextFunction } from 'express';
import { BankAccountService } from '../services/bank-account.service.js';
import { serializeBigInt } from '../utils/serializer.js';

export const getBankAccounts = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const activeOnly = req.query.activeOnly === 'true';
    const currency =
      typeof req.query.currency === 'string' && req.query.currency.trim()
        ? req.query.currency.trim()
        : undefined;

    const accounts = await BankAccountService.listAccounts({
      activeOnly,
      currency,
    });
    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(accounts),
    });
  } catch (error) {
    next(error);
  }
};

export const getBankAccountById = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = Number(req.params.id);
    const account = await BankAccountService.getAccountById(id);
    if (!account) {
      res.status(404).json({
        status: 'NOT_FOUND',
        message: 'Cuenta bancaria no encontrada',
      });
      return;
    }

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(account),
    });
  } catch (error) {
    next(error);
  }
};

export const createBankAccount = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const {
      bankName,
      accountNumber,
      type,
      currency,
      holderName,
      holderId,
      isActive,
    } = req.body;

    const account = await BankAccountService.createAccount({
      bankName,
      accountNumber: accountNumber ?? null,
      type,
      currency,
      holderName,
      holderId,
      isActive,
    });

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Cuenta bancaria institucional creada exitosamente',
      data: serializeBigInt(account),
    });
  } catch (error) {
    next(error);
  }
};

export const updateBankAccount = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = Number(req.params.id);
    const account = await BankAccountService.updateAccount(id, req.body);

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Cuenta bancaria institucional actualizada exitosamente',
      data: serializeBigInt(account),
    });
  } catch (error) {
    next(error);
  }
};

export const deleteBankAccount = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const userRoles = req.user?.roles ?? [];
    if (!userRoles.includes('ADMINISTRADOR')) {
      res.status(403).json({
        status: 'FORBIDDEN',
        message:
          'Acceso denegado: Solo el Administrador puede eliminar cuentas bancarias.',
      });
      return;
    }

    const id = Number(req.params.id);
    await BankAccountService.deleteAccount(id);

    res.status(200).json({
      status: 'SUCCESS',
      message: 'Cuenta bancaria eliminada exitosamente',
    });
  } catch (error) {
    next(error);
  }
};

export const listBankAccountMovements = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = Number(req.params.id);
    const startDate =
      typeof req.query.startDate === 'string' && req.query.startDate.trim()
        ? req.query.startDate.trim()
        : undefined;
    const endDate =
      typeof req.query.endDate === 'string' && req.query.endDate.trim()
        ? req.query.endDate.trim()
        : undefined;
    const type =
      typeof req.query.type === 'string' && req.query.type.trim()
        ? (req.query.type.trim().toUpperCase() as
            | 'INGRESO'
            | 'EGRESO'
            | 'REVERSO')
        : undefined;
    const limit =
      typeof req.query.limit === 'string' && req.query.limit.trim()
        ? Number(req.query.limit)
        : 50;

    const result = await BankAccountService.listMovements(id, {
      startDate,
      endDate,
      type,
      limit,
    });

    res.status(200).json({
      status: 'SUCCESS',
      data: serializeBigInt(result),
    });
  } catch (error) {
    next(error);
  }
};

export const createBankAccountMovement = async (
  req: Request,
  res: Response,
  next: NextFunction
): Promise<void> => {
  try {
    const id = Number(req.params.id);
    const userId = req.user?.id;
    if (!userId) {
      res.status(401).json({
        status: 'UNAUTHORIZED',
        message: 'Usuario no autenticado',
      });
      return;
    }

    const { type, amount, movementDate, referenceNumber, description } =
      req.body;

    const result = await BankAccountService.createMovement(id, {
      type,
      amount,
      movementDate,
      referenceNumber: referenceNumber ?? null,
      description,
      createdById: userId,
    });

    res.status(201).json({
      status: 'SUCCESS',
      message: 'Movimiento bancario registrado exitosamente',
      data: serializeBigInt(result),
    });
  } catch (error) {
    next(error);
  }
};

export const rejectImmutableMovementMutation = async (
  _req: Request,
  res: Response
): Promise<void> => {
  res.status(405).json({
    status: 'METHOD_NOT_ALLOWED',
    message:
      'Los movimientos bancarios son inmutables y no pueden modificarse ni eliminarse. Registre un movimiento de ajuste o reverso.',
  });
};
