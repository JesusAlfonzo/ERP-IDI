import { z } from 'zod';

const PG_INT4_MAX = 2_147_483_647;

const passwordPolicySchema = z
  .string({ message: 'La contraseña debe ser una cadena de texto' })
  .min(8, 'La contraseña debe tener al menos 8 caracteres')
  .max(72, 'La contraseña no puede exceder 72 caracteres')
  .refine((val) => val.trim().length >= 8, {
    message:
      'La contraseña debe contener al menos 8 caracteres útiles (no solo espacios)',
  });

const positiveIntIdSchema = z
  .number({ message: 'El ID debe ser un número entero positivo' })
  .int('El ID debe ser un número entero')
  .positive('El ID debe ser mayor que cero')
  .max(PG_INT4_MAX, 'El ID excede el rango permitido');

export const userIdParamSchema = z
  .object({
    id: z
      .string({ message: 'El ID de usuario es obligatorio' })
      .regex(/^\d+$/, 'El ID de usuario debe ser un entero positivo')
      .transform((val) => Number(val))
      .refine(
        (val) => Number.isSafeInteger(val) && val > 0 && val <= PG_INT4_MAX,
        {
          message: 'El ID de usuario debe ser un entero positivo válido',
        }
      ),
  })
  .strict();

export const createUserSchema = z
  .object({
    username: z
      .string({ message: 'El nombre de usuario debe ser una cadena de texto' })
      .trim()
      .min(2, 'El nombre de usuario debe tener al menos 2 caracteres')
      .max(100, 'El nombre de usuario excede la longitud máxima permitida')
      .transform((val) => val.toLowerCase()),
    email: z
      .string({ message: 'El correo electrónico debe ser una cadena de texto' })
      .trim()
      .email('El correo electrónico no tiene un formato válido')
      .max(255, 'El correo electrónico excede la longitud máxima permitida')
      .transform((val) => val.toLowerCase()),
    password: passwordPolicySchema,
    fullName: z
      .string({ message: 'El nombre completo debe ser una cadena de texto' })
      .trim()
      .min(1, 'El nombre completo es obligatorio')
      .max(200, 'El nombre completo excede la longitud máxima permitida'),
    department: z
      .string({ message: 'El departamento debe ser una cadena de texto' })
      .trim()
      .min(1, 'El departamento es obligatorio')
      .max(150, 'El departamento excede la longitud máxima permitida'),
    roleIds: z.array(positiveIntIdSchema).max(50).optional(),
    roles: z.array(z.string().trim().min(1).max(100)).max(50).optional(),
  })
  .strict()
  .refine(
    (data) =>
      (Array.isArray(data.roleIds) && data.roleIds.length > 0) ||
      (Array.isArray(data.roles) && data.roles.length > 0),
    {
      message: 'Debe asignar al menos un rol al usuario',
      path: ['roleIds'],
    }
  );

export const updateUserSchema = z
  .object({
    email: z
      .string({ message: 'El correo electrónico debe ser una cadena de texto' })
      .trim()
      .email('El correo electrónico no tiene un formato válido')
      .max(255, 'El correo electrónico excede la longitud máxima permitida')
      .transform((val) => val.toLowerCase())
      .optional(),
    fullName: z
      .string({ message: 'El nombre completo debe ser una cadena de texto' })
      .trim()
      .min(1, 'El nombre completo no puede estar vacío')
      .max(200, 'El nombre completo excede la longitud máxima permitida')
      .optional(),
    department: z
      .string({ message: 'El departamento debe ser una cadena de texto' })
      .trim()
      .min(1, 'El departamento no puede estar vacío')
      .max(150, 'El departamento excede la longitud máxima permitida')
      .optional(),
    isActive: z
      .boolean({ message: 'isActive debe ser un valor booleano' })
      .optional(),
    password: passwordPolicySchema.optional(),
    roleIds: z
      .array(positiveIntIdSchema)
      .min(1, 'El usuario debe conservar al menos un rol')
      .max(50)
      .optional(),
    roles: z
      .array(z.string().trim().min(1).max(100))
      .min(1, 'El usuario debe conservar al menos un rol')
      .max(50)
      .optional(),
  })
  .strict();

export const resetPasswordSchema = z
  .object({
    newPassword: passwordPolicySchema,
  })
  .strict();

export const syncUserRolesSchema = z
  .object({
    roleIds: z
      .array(positiveIntIdSchema, {
        message: 'Debe suministrar un arreglo de IDs de roles',
      })
      .min(1, 'El usuario debe conservar al menos un rol')
      .max(50),
  })
  .strict();
