"use client";

import React, { useEffect, useState } from "react";
import { Svg, Rect, Circle, Path, G, Image } from "@react-pdf/renderer";
import { PDF_COLORS, PDF_LOGO_PATH } from "./theme";

/**
 * Logo Institucional de Inmunología Asociación Civil (IAC).
 *
 * REEMPLAZO AUTOMÁTICO DE LOGO:
 * Para sustituir este emblema vectorial por el logotipo oficial en imagen,
 * basta con colocar el archivo en:
 *   `frontend/public/iac-logo.png`
 *
 * El helper `checkIacLogoAvailability()` / `useIacLogoSrc()` detecta una única
 * vez por sesión si `/iac-logo.png` existe y devuelve un `Content-Type: image/*`.
 * - Si existe: renderiza `<Image src={logoUrl} />` automáticamente.
 * - Si no existe (404): nunca falla ni rompe el renderizado del PDF; muestra
 *   este escudo vectorial institucional en azul marino (#1e3a8a / #1e40af).
 */

let cachedLogoSrc: string | null | undefined = undefined;
let pendingLogoCheck: Promise<string | null> | null = null;

/**
 * Verifica una sola vez en el navegador si `/iac-logo.png` está disponible.
 * Cachea el resultado en memoria para toda la sesión.
 */
export function checkIacLogoAvailability(): Promise<string | null> {
  if (cachedLogoSrc !== undefined) {
    return Promise.resolve(cachedLogoSrc);
  }
  if (typeof window === "undefined") {
    return Promise.resolve(null);
  }
  if (pendingLogoCheck) {
    return pendingLogoCheck;
  }

  pendingLogoCheck = fetch(PDF_LOGO_PATH, { method: "HEAD" })
    .then((res) => {
      const contentType = res.headers.get("content-type") || "";
      if (res.ok && contentType.toLowerCase().startsWith("image/")) {
        cachedLogoSrc = `${window.location.origin}${PDF_LOGO_PATH}`;
      } else {
        cachedLogoSrc = null;
      }
      return cachedLogoSrc;
    })
    .catch(() => {
      cachedLogoSrc = null;
      return null;
    })
    .finally(() => {
      pendingLogoCheck = null;
    });

  return pendingLogoCheck;
}

/**
 * Devuelve sincrónicamente la URL verificada del logo si ya fue detectada,
 * o `null` si aún no se verifica o no existe (para usar dentro de `@react-pdf/renderer`).
 */
export function getCachedIacLogoSrc(): string | null {
  return cachedLogoSrc ?? null;
}

/**
 * Hook de React (lado DOM, ej. `UniversalPdfDownloadButton`) para precargar
 * la disponibilidad de `/iac-logo.png` antes de renderizar el PDF.
 */
export function useIacLogoSrc(): { logoUrl: string | null; ready: boolean } {
  const [state, setState] = useState<{ logoUrl: string | null; ready: boolean }>(
    () => ({
      logoUrl: cachedLogoSrc ?? null,
      ready: cachedLogoSrc !== undefined,
    })
  );

  useEffect(() => {
    if (cachedLogoSrc !== undefined) {
      return;
    }
    let active = true;
    checkIacLogoAvailability().then((url) => {
      if (active) {
        setState({ logoUrl: url, ready: true });
      }
    });
    return () => {
      active = false;
    };
  }, []);

  return state;
}

export interface PdfIacLogoProps {
  size?: number;
  logoUrl?: string | null;
}

export function PdfIacLogo({ size = 42, logoUrl }: PdfIacLogoProps) {
  const resolvedUrl =
    logoUrl !== undefined ? logoUrl : getCachedIacLogoSrc();

  if (resolvedUrl) {
    return (
      <Image
        src={resolvedUrl}
        style={{
          width: size,
          height: size,
          objectFit: "contain",
        }}
      />
    );
  }

  // Emblema vectorial institucional IAC (Inmunología Asociación Civil)
  return (
    <Svg width={size} height={size} viewBox="0 0 64 64">
      {/* Marco exterior redondeado en azul marino institucional */}
      <Rect
        x={2}
        y={2}
        width={60}
        height={60}
        rx={12}
        ry={12}
        fill={PDF_COLORS.navyDark}
      />
      {/* Borde interior sutil */}
      <Rect
        x={5.5}
        y={5.5}
        width={53}
        height={53}
        rx={9}
        ry={9}
        stroke={PDF_COLORS.navyBorder}
        strokeWidth={0.9}
        strokeOpacity={0.45}
      />

      {/* Escudo heráldico moderno */}
      <Path
        d="M32 10 L50 16.5 L50 31.5 C50 43.2 42.2 51.2 32 55 C21.8 51.2 14 43.2 14 31.5 L14 16.5 Z"
        fill={PDF_COLORS.navyMedium}
        stroke="#bfdbfe"
        strokeWidth={1.4}
      />

      {/* Motivo científico / inmunológico: cruz médica + nodos moleculares + brazos de anticuerpo */}
      <G>
        {/* Cruz institucional estilizada */}
        <Rect x={29.5} y={18.5} width={5} height={25} rx={1.8} ry={1.8} fill="#ffffff" />
        <Rect x={20.5} y={27.5} width={23} height={5} rx={1.8} ry={1.8} fill="#ffffff" />

        {/* Brazos superiores tipo anticuerpo (Inmunoglobulina Y) */}
        <Path
          d="M22.5 21.5 L27.5 26.5 M41.5 21.5 L36.5 26.5"
          stroke="#93c5fd"
          strokeWidth={2}
          strokeLinecap="round"
        />

        {/* Nodos terminales moleculares */}
        <Circle cx={21.5} cy={20.5} r={2.2} fill="#bfdbfe" />
        <Circle cx={42.5} cy={20.5} r={2.2} fill="#bfdbfe" />
        <Circle cx={32} cy={30} r={3.4} fill={PDF_COLORS.navyDark} />
        <Circle cx={32} cy={30} r={1.6} fill="#ffffff" />

        {/* Arco base de unidad institucional */}
        <Path
          d="M23.5 41.5 C26.2 45.2 28.9 47.4 32 48.8 C35.1 47.4 37.8 45.2 40.5 41.5"
          stroke="#93c5fd"
          strokeWidth={1.4}
          strokeLinecap="round"
        />
      </G>
    </Svg>
  );
}

export default PdfIacLogo;
