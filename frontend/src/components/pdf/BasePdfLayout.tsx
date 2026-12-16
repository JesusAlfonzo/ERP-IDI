"use client";

import React from "react";
import {
  Document,
  Page,
  Text,
  View,
  StyleSheet,
} from "@react-pdf/renderer";
import { PDF_COLORS, PDF_FONTS, PDF_INSTITUTION } from "./theme";
import { PdfIacLogo } from "./PdfIacLogo";
import "./utils";

const styles = StyleSheet.create({
  pagePortrait: {
    fontFamily: PDF_FONTS.regular,
    fontSize: 8.2,
    color: PDF_COLORS.textPrimary,
    backgroundColor: PDF_COLORS.bgWhite,
    paddingTop: 28,
    paddingBottom: 56,
    paddingHorizontal: 28,
  },
  pageLandscape: {
    fontFamily: PDF_FONTS.regular,
    fontSize: 8.2,
    color: PDF_COLORS.textPrimary,
    backgroundColor: PDF_COLORS.bgWhite,
    paddingTop: 28,
    paddingBottom: 56,
    paddingHorizontal: 28,
  },

  // Encabezado Institucional
  headerContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-start",
    borderBottomWidth: 1.4,
    borderBottomColor: PDF_COLORS.navyDark,
    borderBottomStyle: "solid",
    paddingBottom: 9,
    marginBottom: 12,
  },
  institutionCol: {
    flexDirection: "row",
    alignItems: "center",
    width: "58%",
  },
  logoWrapper: {
    marginRight: 10,
    flexShrink: 0,
  },
  institutionInfo: {
    flexDirection: "column",
    flexShrink: 1,
  },
  institutionName: {
    fontSize: 9.5,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyDark,
    textTransform: "uppercase",
    letterSpacing: 0.2,
  },
  institutionSub: {
    fontSize: 7.4,
    fontFamily: PDF_FONTS.regular,
    color: PDF_COLORS.textSecondary,
    marginTop: 1.5,
  },
  institutionRif: {
    fontSize: 7,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.textMuted,
    marginTop: 1.5,
  },
  docMetaCol: {
    width: "40%",
    alignItems: "flex-end",
  },
  docTitle: {
    fontSize: 11,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyDark,
    textTransform: "uppercase",
    textAlign: "right",
    letterSpacing: 0.2,
  },
  docSubtitlePill: {
    backgroundColor: PDF_COLORS.navyLight,
    borderWidth: 0.5,
    borderColor: PDF_COLORS.navyBorder,
    borderStyle: "solid",
    borderRadius: 3,
    paddingHorizontal: 6,
    paddingVertical: 1.8,
    marginTop: 3,
    marginBottom: 3.5,
  },
  docSubtitleText: {
    fontSize: 6.4,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyMedium,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  metaRow: {
    flexDirection: "row",
    justifyContent: "flex-end",
    alignItems: "center",
    marginTop: 1.5,
  },
  metaLabel: {
    fontSize: 7.2,
    color: PDF_COLORS.textMuted,
    marginRight: 4,
  },
  metaValue: {
    fontSize: 7.4,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.textPrimary,
  },

  // Separador de Sección
  sectionDivider: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "flex-end",
    borderBottomWidth: 0.8,
    borderBottomColor: PDF_COLORS.borderFaint,
    borderBottomStyle: "solid",
    paddingBottom: 3,
    marginTop: 10,
    marginBottom: 7,
  },
  sectionDividerTitle: {
    fontSize: 7.6,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyDark,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  sectionDividerSub: {
    fontSize: 6.8,
    color: PDF_COLORS.textMuted,
  },

  // Barra de Metadatos Rápida
  infoBar: {
    flexDirection: "row",
    justifyContent: "space-between",
    backgroundColor: PDF_COLORS.bgSubtle,
    borderWidth: 0.6,
    borderColor: PDF_COLORS.borderFaint,
    borderStyle: "solid",
    borderRadius: 3,
    paddingVertical: 5,
    paddingHorizontal: 10,
    marginBottom: 10,
  },
  infoBarItem: {
    flexDirection: "row",
    alignItems: "center",
  },
  infoBarLabel: {
    fontSize: 7,
    color: PDF_COLORS.textMuted,
    marginRight: 3.5,
  },
  infoBarValue: {
    fontSize: 7.2,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.textPrimary,
  },

  // Tarjetas de Bloque Informativo (2 Columnas o Múltiples)
  gridContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  card: {
    borderWidth: 0.6,
    borderColor: PDF_COLORS.borderFaint,
    borderStyle: "solid",
    borderRadius: 4,
    backgroundColor: PDF_COLORS.bgSubtle,
    padding: 8,
  },
  cardHeader: {
    borderBottomWidth: 0.5,
    borderBottomColor: PDF_COLORS.borderFaint,
    borderBottomStyle: "solid",
    paddingBottom: 3,
    marginBottom: 4.5,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  cardTitle: {
    fontSize: 7.2,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyDark,
    textTransform: "uppercase",
    letterSpacing: 0.4,
  },
  cardBadge: {
    fontSize: 6.4,
    color: PDF_COLORS.textMuted,
  },
  cardLine: {
    fontSize: 7.4,
    color: PDF_COLORS.textSecondary,
    marginBottom: 2,
    lineHeight: 1.32,
  },
  cardLabel: {
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.textMuted,
  },

  // Firmas Institucionales
  signaturesContainer: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 8,
    marginTop: 8,
  },
  signatureCard: {
    borderWidth: 0.6,
    borderColor: PDF_COLORS.borderFaint,
    borderStyle: "solid",
    borderRadius: 4,
    padding: 7,
    alignItems: "center",
    backgroundColor: PDF_COLORS.bgWhite,
  },
  stampBox: {
    width: "100%",
    height: 36,
    borderWidth: 0.5,
    borderColor: PDF_COLORS.borderFaint,
    borderStyle: "dashed",
    borderRadius: 2,
    marginBottom: 5,
    justifyContent: "center",
    alignItems: "center",
  },
  stampBoxText: {
    fontSize: 5.6,
    color: PDF_COLORS.textFaint,
    fontFamily: PDF_FONTS.regular,
    textTransform: "uppercase",
    letterSpacing: 0.5,
  },
  sigLine: {
    width: "82%",
    borderBottomWidth: 0.6,
    borderBottomColor: PDF_COLORS.textSecondary,
    borderBottomStyle: "solid",
    marginBottom: 3,
  },
  sigRole: {
    fontSize: 6.8,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyDark,
    textAlign: "center",
    textTransform: "uppercase",
  },
  sigDepartment: {
    fontSize: 6,
    color: PDF_COLORS.textMuted,
    textAlign: "center",
    marginTop: 1,
  },
  sigName: {
    fontSize: 6.4,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.textSecondary,
    textAlign: "center",
    marginTop: 1,
  },

  // Caja de Notas / Cláusula Legal
  noticeBox: {
    borderWidth: 0.6,
    borderColor: PDF_COLORS.borderFaint,
    borderStyle: "solid",
    borderRadius: 4,
    backgroundColor: PDF_COLORS.bgSubtle,
    padding: 7,
    marginBottom: 8,
  },
  noticeTitle: {
    fontSize: 6.8,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyDark,
    textTransform: "uppercase",
    marginBottom: 2,
  },
  noticeText: {
    fontSize: 7,
    color: PDF_COLORS.textSecondary,
    lineHeight: 1.35,
  },

  // Pie de Página Fijo Institucional (2 líneas + paginación)
  footerContainer: {
    position: "absolute",
    bottom: 14,
    left: 28,
    right: 28,
    borderTopWidth: 0.6,
    borderTopColor: PDF_COLORS.borderFaint,
    borderTopStyle: "solid",
    paddingTop: 5,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  footerInfoCol: {
    flexDirection: "column",
    width: "82%",
  },
  footerLinePrimary: {
    fontSize: 6.1,
    color: PDF_COLORS.textSecondary,
  },
  footerLineSecondary: {
    fontSize: 5.9,
    color: PDF_COLORS.textMuted,
    marginTop: 1.5,
  },
  footerPagination: {
    width: "16%",
    fontSize: 6.6,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyDark,
    textAlign: "right",
  },
});

/* =====================================================================
 * Componentes Exportables
 * ===================================================================== */

export interface BasePdfDocumentProps {
  title: string;
  author?: string;
  subject?: string;
  keywords?: string;
  children: React.ReactNode;
}

export function BasePdfDocument({
  title,
  author = PDF_INSTITUTION.fullName,
  subject = "Documento Oficial ERP-IDI",
  keywords = "ERP-IDI, IAC, Inmunología, Laboratorio, Almacén, Control Institucional",
  children,
}: BasePdfDocumentProps) {
  return (
    <Document
      title={title}
      author={author}
      subject={subject}
      keywords={keywords}
    >
      {children}
    </Document>
  );
}

export interface PdfPageProps {
  orientation?: "portrait" | "landscape";
  legalNotice?: string;
  children: React.ReactNode;
}

export function PdfPage({
  orientation = "portrait",
  legalNotice,
  children,
}: PdfPageProps) {
  return (
    <Page
      size="LETTER"
      orientation={orientation}
      style={
        orientation === "landscape" ? styles.pageLandscape : styles.pagePortrait
      }
    >
      {children}

      {/* Pie de página institucional fijo en todas las páginas */}
      <View style={styles.footerContainer} fixed>
        <View style={styles.footerInfoCol}>
          <Text style={styles.footerLinePrimary}>
            {legalNotice ||
              `Inmunología Asociación Civil (IAC) · RIF ${PDF_INSTITUTION.rif} · ${PDF_INSTITUTION.addressShort}`}
          </Text>
          <Text style={styles.footerLineSecondary}>
            Tel: {PDF_INSTITUTION.phone} · {PDF_INSTITUTION.contactEmail}
          </Text>
        </View>
        <Text
          style={styles.footerPagination}
          render={({ pageNumber, totalPages }) =>
            `Página ${pageNumber} de ${totalPages}`
          }
        />
      </View>
    </Page>
  );
}

export interface PdfHeaderProps {
  title: string;
  subtitle?: string;
  documentNumber: string;
  date?: string;
  status?: string;
  badge?: string;
  logoUrl?: string | null;
}

export function PdfHeader({
  title,
  subtitle = "PROFORMA / DOCUMENTO OFICIAL",
  documentNumber,
  date,
  status,
  badge,
  logoUrl,
}: PdfHeaderProps) {
  const formattedDate =
    date ||
    new Date().toLocaleDateString("es-VE", {
      day: "2-digit",
      month: "2-digit",
      year: "numeric",
    });

  return (
    <View style={styles.headerContainer}>
      <View style={styles.institutionCol}>
        <View style={styles.logoWrapper}>
          <PdfIacLogo size={42} logoUrl={logoUrl} />
        </View>
        <View style={styles.institutionInfo}>
          <Text style={styles.institutionName}>{PDF_INSTITUTION.name}</Text>
          <Text style={styles.institutionSub}>{PDF_INSTITUTION.fullName}</Text>
          <Text style={styles.institutionRif}>
            RIF: {PDF_INSTITUTION.rif} · {PDF_INSTITUTION.subName}
          </Text>
        </View>
      </View>

      <View style={styles.docMetaCol}>
        <Text style={styles.docTitle}>{title}</Text>
        <View style={styles.docSubtitlePill}>
          <Text style={styles.docSubtitleText}>{badge || subtitle}</Text>
        </View>
        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>N° Documento:</Text>
          <Text style={styles.metaValue}>{documentNumber}</Text>
        </View>
        <View style={styles.metaRow}>
          <Text style={styles.metaLabel}>Fecha de Emisión:</Text>
          <Text style={styles.metaValue}>{formattedDate}</Text>
        </View>
        {status && (
          <View style={styles.metaRow}>
            <Text style={styles.metaLabel}>Estado:</Text>
            <Text style={styles.metaValue}>{status}</Text>
          </View>
        )}
      </View>
    </View>
  );
}

export interface PdfSectionDividerProps {
  title: string;
  subtitle?: string;
  breakBefore?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  style?: any;
}

export function PdfSectionDivider({
  title,
  subtitle,
  breakBefore = false,
  style,
}: PdfSectionDividerProps) {
  return (
    <View
      style={[styles.sectionDivider, style]}
      break={breakBefore}
      minPresenceAhead={40}
      wrap={false}
    >
      <Text style={styles.sectionDividerTitle}>{title}</Text>
      {subtitle && <Text style={styles.sectionDividerSub}>{subtitle}</Text>}
    </View>
  );
}

export interface InfoBarItem {
  label: string;
  value: string | number;
}

export function PdfInfoBar({ items }: { items: InfoBarItem[] }) {
  return (
    <View style={styles.infoBar} wrap={false}>
      {items.map((item, idx) => (
        <View key={idx} style={styles.infoBarItem}>
          <Text style={styles.infoBarLabel}>{item.label}:</Text>
          <Text style={styles.infoBarValue}>{item.value}</Text>
        </View>
      ))}
    </View>
  );
}

export interface PdfCardField {
  label: string;
  value: string | number;
}

export interface PdfInfoCardProps {
  title: string;
  badge?: string;
  fields: PdfCardField[];
  width?: string;
}

export function PdfInfoCard({
  title,
  badge,
  fields,
  width = "49%",
}: PdfInfoCardProps) {
  return (
    <View style={[styles.card, { width }]} wrap={false}>
      <View style={styles.cardHeader}>
        <Text style={styles.cardTitle}>{title}</Text>
        {badge && <Text style={styles.cardBadge}>{badge}</Text>}
      </View>
      {fields.map((f, i) => (
        <Text key={i} style={styles.cardLine}>
          <Text style={styles.cardLabel}>{f.label}: </Text>
          {f.value || "---"}
        </Text>
      ))}
    </View>
  );
}

export function PdfCardGrid({
  children,
  style,
}: {
  children: React.ReactNode;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  style?: any;
}) {
  return (
    <View style={[styles.gridContainer, style]} wrap={false}>
      {children}
    </View>
  );
}

export interface SignatureItem {
  role: string;
  name?: string;
  department: string;
  stampText?: string;
}

export function PdfSignatures({
  signatures,
}: {
  signatures: SignatureItem[];
}) {
  const cardWidth =
    signatures.length === 2
      ? "48%"
      : signatures.length === 3
        ? "32%"
        : `${Math.floor(98 / signatures.length)}%`;

  return (
    <View style={styles.signaturesContainer} wrap={false}>
      {signatures.map((sig, idx) => (
        <View key={idx} style={[styles.signatureCard, { width: cardWidth }]}>
          <View style={styles.stampBox}>
            <Text style={styles.stampBoxText}>
              {sig.stampText || "Sello Húmedo"}
            </Text>
          </View>
          <View style={styles.sigLine} />
          <Text style={styles.sigRole}>{sig.role}</Text>
          {sig.name && <Text style={styles.sigName}>{sig.name}</Text>}
          <Text style={styles.sigDepartment}>{sig.department}</Text>
        </View>
      ))}
    </View>
  );
}

export function PdfNotice({
  title,
  text,
  variant = "default",
}: {
  title?: string;
  text: string;
  variant?: "default" | "warning" | "success" | "danger";
}) {
  let borderColor = PDF_COLORS.borderFaint;
  let bgColor = PDF_COLORS.bgSubtle;
  let titleColor = PDF_COLORS.navyDark;

  if (variant === "warning") {
    borderColor = PDF_COLORS.amber;
    bgColor = PDF_COLORS.amberBg;
    titleColor = PDF_COLORS.amber;
  } else if (variant === "danger") {
    borderColor = PDF_COLORS.rose;
    bgColor = PDF_COLORS.roseBg;
    titleColor = PDF_COLORS.rose;
  } else if (variant === "success") {
    borderColor = PDF_COLORS.emerald;
    bgColor = PDF_COLORS.emeraldBg;
    titleColor = PDF_COLORS.emerald;
  }

  return (
    <View
      style={[
        styles.noticeBox,
        { borderColor, backgroundColor: bgColor },
      ]}
      wrap={false}
    >
      {title && (
        <Text style={[styles.noticeTitle, { color: titleColor }]}>
          {title}
        </Text>
      )}
      <Text style={styles.noticeText}>{text}</Text>
    </View>
  );
}
