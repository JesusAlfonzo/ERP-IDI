import { z } from 'zod';

export const loginSchema = z
  .object({
    identifier: z
      .string({ message: 'El usuario o correo debe ser una cadena de texto' })
      .trim()
      .min(1, 'Debe ingresar usuario o correo')
      .max(255, 'El usuario o correo excede la longitud máxima permitida'),
    password: z
      .string({ message: 'La contraseña debe ser una cadena de texto' })
      .min(1, 'Debe ingresar la contraseña')
      .max(72, 'La contraseña excede la longitud máxima permitida'),
  })
  .strict();

export const changePasswordSchema = z
  .object({
    currentPassword: z
      .string({ message: 'La contraseña actual debe ser una cadena de texto' })
      .min(1, 'La contraseña actual es obligatoria')
      .max(72, 'La contraseña actual excede la longitud máxima permitida'),
    newPassword: z
      .string({ message: 'La nueva contraseña debe ser una cadena de texto' })
      .min(8, 'La nueva contraseña debe tener al menos 8 caracteres')
      .max(72, 'La nueva contraseña no puede exceder 72 caracteres')
      .refine((val) => val.trim().length >= 8, {
        message:
          'La nueva contraseña debe contener al menos 8 caracteres útiles (no solo espacios)',
      }),
  })
  .strict();

export type LoginInput = z.infer<typeof loginSchema>;
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;
