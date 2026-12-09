---
title: Guía de Migración a Herramientas de Documentación
description: Cómo publicar la carpeta /docs en Docusaurus, VitePress, Astro Starlight o MkDocs Material sin reestructurar archivos.
sidebar_position: 3
tags: [referencia, docs-as-code, docusaurus, vitepress, mkdocs, starlight]
---

# Guía de Migración a Herramientas de Documentación

La carpeta `docs/` fue diseñada bajo el estándar **Docs-as-Code** para que puedas transformarla en un portal web buscable en cuestión de minutos, sin reescribir contenido ni cambiar nombres de carpetas.

---

## Convenciones Aplicadas en `/docs`

1. **Frontmatter YAML estándar** en todos los archivos:
   ```yaml
   ---
   title: Título de la página
   description: Resumen para SEO y tarjetas
   sidebar_position: 1
   tags: [etiqueta1, etiqueta2]
   ---
   ```
2. **Carpetas numeradas** (`01-arquitectura`, `02-infraestructura`, `03-seguridad`, `04-modulos`, `05-referencia`) que garantizan ordenamiento automático del menú lateral.
3. **Enlaces relativos puros** (`./...` y `../...`) válidos tanto en GitHub/GitLab como en cualquier generador estático.
4. **Diagramas en Mermaid estándar** (soportados nativamente o con plugin oficial en todas las herramientas).

---

## Opciones Recomendadas para Publicar `/docs`

### Opción 1: VitePress *(más rápida y ligera, ideal en monorepo pnpm)*
```bash
pnpm add -D vitepress vitepress-plugin-mermaid mermaid
```
- Apunta `srcDir: 'docs'` en `.vitepress/config.ts`.
- Soporta búsqueda local integrada (`search: { provider: 'local' }`) ideal para intranet sin internet.

### Opción 2: Docusaurus *(más completa, soporta versionado y `sidebar_position` nativo)*
```bash
npx create-docusaurus@latest docs-site classic --typescript
```
- Configura `docs: { path: '../docs', routeBasePath: '/' }` y activa `@docusaurus/theme-mermaid`.
- Lee directamente `sidebar_position`, `title`, `description` y `tags` de cada archivo.

### Opción 3: Astro Starlight *(moderna, excelente rendimiento y diseño limpio)*
- Copia o enlaza `docs/` dentro de `src/content/docs/`.
- Usa `title` y `description` del frontmatter automáticamente y genera búsqueda offline con Pagefind.

### Opción 4: MkDocs Material *(Python, muy usada en documentación corporativa)*
- Configura `docs_dir: docs` en `mkdocs.yml` con el tema `material` y la extensión `pymdownx.superfences` para Mermaid.
