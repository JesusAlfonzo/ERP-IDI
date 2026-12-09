# ==========================================
# Dockerfile Backend - ERP-IDI (SGCI)
# ==========================================
FROM node:22-alpine

# Dependencias requeridas para Prisma, binarios nativos y zona horaria (BullMQ cron)
RUN apk add --no-cache openssl libc6-compat tzdata

# Instalar pnpm globalmente acorde a la versión del proyecto
RUN npm install -g pnpm@11.25.0

WORKDIR /app

# 1. Copiar manifiestos primero para aprovechar caché de capas de Docker
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY backend/package.json ./backend/package.json

# 2. Instalar dependencias del backend usando el workspace
RUN pnpm install --filter backend... --frozen-lockfile

# 3. Copiar código fuente del backend y esquema Prisma
COPY backend ./backend

WORKDIR /app/backend

# 4. Generar cliente de Prisma para la arquitectura del contenedor
RUN pnpm exec prisma generate

# 5. Compilar TypeScript a JavaScript (dist/)
RUN pnpm run build

# Variables de entorno por defecto
ENV NODE_ENV=production
ENV PORT=3001
ENV TZ=America/Caracas

EXPOSE 3001

# Aplicar migraciones versionadas de forma segura y arrancar el servidor
CMD ["sh", "-c", "pnpm exec prisma migrate deploy && pnpm start"]
