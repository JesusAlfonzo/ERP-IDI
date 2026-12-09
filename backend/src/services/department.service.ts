import { prisma } from '../config/prisma.js';
import { CacheService } from './cache.service.js';

const DEPT_TTL_SECONDS = 300;

export interface CreateDepartmentDTO {
  code: string;
  name: string;
  description?: string | null;
  isActive?: boolean;
}

export interface UpdateDepartmentDTO {
  code?: string;
  name?: string;
  description?: string | null;
  isActive?: boolean;
}

export class DepartmentService {
  static async listDepartments(filter?: { activeOnly?: boolean; search?: string }) {
    const fetcher = () =>
      prisma.department.findMany({
        where: {
          ...(filter?.activeOnly ? { isActive: true } : {}),
          ...(filter?.search
            ? {
                OR: [
                  { name: { contains: filter.search.trim(), mode: 'insensitive' } },
                  { code: { contains: filter.search.trim(), mode: 'insensitive' } },
                ],
              }
            : {}),
        },
        orderBy: { name: 'asc' },
        include: {
          _count: {
            select: {
              requests: true,
              purchaseRequisitions: true,
            },
          },
        },
      });

    if (filter?.search) {
      return fetcher();
    }

    const cacheKey = filter?.activeOnly
      ? 'catalog:departments:active'
      : 'catalog:departments:all';
    return CacheService.getOrSet(cacheKey, DEPT_TTL_SECONDS, fetcher);
  }

  static async getDepartmentById(id: number) {
    const department = await prisma.department.findUnique({
      where: { id },
      include: {
        _count: {
          select: {
            requests: true,
            purchaseRequisitions: true,
          },
        },
      },
    });

    if (!department) {
      const error: any = new Error('Departamento no encontrado');
      error.status = 404;
      throw error;
    }

    return department;
  }

  static async createDepartment(data: CreateDepartmentDTO) {
    const code = data.code.trim().toUpperCase();
    const name = data.name.trim();

    const created = await prisma.department.create({
      data: {
        code,
        name,
        description: data.description?.trim() || null,
        isActive: data.isActive !== undefined ? data.isActive : true,
      },
      include: {
        _count: {
          select: {
            requests: true,
            purchaseRequisitions: true,
          },
        },
      },
    });
    await CacheService.del(
      'catalog:departments:active',
      'catalog:departments:all'
    );
    return created;
  }

  static async updateDepartment(id: number, data: UpdateDepartmentDTO) {
    await this.getDepartmentById(id);

    const updated = await prisma.department.update({
      where: { id },
      data: {
        ...(data.code !== undefined ? { code: data.code.trim().toUpperCase() } : {}),
        ...(data.name !== undefined ? { name: data.name.trim() } : {}),
        ...(data.description !== undefined
          ? { description: data.description?.trim() || null }
          : {}),
        ...(data.isActive !== undefined ? { isActive: data.isActive } : {}),
      },
      include: {
        _count: {
          select: {
            requests: true,
            purchaseRequisitions: true,
          },
        },
      },
    });
    await CacheService.del(
      'catalog:departments:active',
      'catalog:departments:all'
    );
    return updated;
  }

  static async deleteDepartment(id: number) {
    const department = await this.getDepartmentById(id);

    const totalRelations =
      department._count.requests + department._count.purchaseRequisitions;

    if (totalRelations > 0) {
      const error: any = new Error(
        `No se puede eliminar el departamento: tiene ${totalRelations} registro(s) vinculado(s) (solicitudes/preórdenes). Puede desactivarlo en su lugar.`
      );
      error.status = 400;
      throw error;
    }

    const deleted = await prisma.department.delete({
      where: { id },
    });
    await CacheService.del(
      'catalog:departments:active',
      'catalog:departments:all'
    );
    return deleted;
  }
}
