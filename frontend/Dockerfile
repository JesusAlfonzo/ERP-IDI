# ==========================================
# Dockerfile Frontend - ERP-IDI
# ==========================================
FROM node:22-alpine

# Compatibilidad con librerías nativas en Alpine
RUN apk add --no-cache libc6-compat

# Instalar pnpm globalmente acorde a la versión del proyecto
RUN npm install -g pnpm@11.25.0

WORKDIR /app

# 1. Copiar manifiestos primero para aprovechar caché de capas de Docker
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY frontend/package.json ./frontend/package.json

# 2. Instalar dependencias del frontend usando el workspace
RUN pnpm install --filter frontend... --frozen-lockfile

# 3. Copiar código fuente del frontend
COPY frontend ./frontend

WORKDIR /app/frontend

# Argumentos de compilación para Next.js (baking de variables públicas)
ARG NEXT_PUBLIC_API_URL=/api
ENV NEXT_PUBLIC_API_URL=$NEXT_PUBLIC_API_URL

ENV NODE_ENV=production
ENV PORT=3000
ENV HOSTNAME="0.0.0.0"

# Construcción de la aplicación Next.js
RUN pnpm run build

EXPOSE 3000

# Comando de arranque en producción
CMD ["pnpm", "start"]
