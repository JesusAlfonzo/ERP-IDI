"use client";

import React from "react";
import { View, Text, StyleSheet } from "@react-pdf/renderer";
import { PDF_COLORS, PDF_FONTS } from "./theme";
import { processPdfCellContent } from "./utils";

const styles = StyleSheet.create({
  tableContainer: {
    marginBottom: 10,
    borderWidth: 0.7,
    borderColor: PDF_COLORS.borderFaint,
    borderStyle: "solid",
    borderRadius: 3,
    // Nota: NO usar overflow: "hidden" aquí; en @react-pdf/renderer recorta filas
    // cuando la tabla se pagina en múltiples hojas.
  },
  tableHeader: {
    flexDirection: "row",
    backgroundColor: PDF_COLORS.navyDark,
    paddingVertical: 5,
    paddingHorizontal: 3,
    alignItems: "flex-start",
  },
  tableHeaderCell: {
    color: PDF_COLORS.bgWhite,
    fontFamily: PDF_FONTS.bold,
    fontSize: 7,
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  tableRow: {
    flexDirection: "row",
    borderTopWidth: 0.5,
    borderTopColor: PDF_COLORS.borderFaint,
    borderTopStyle: "solid",
    paddingVertical: 4.5,
    paddingHorizontal: 3,
    alignItems: "flex-start",
  },
  tableRowAlt: {
    backgroundColor: PDF_COLORS.bgSubtle,
  },
  cellContainer: {
    paddingRight: 4.5,
    paddingLeft: 2.5,
    overflow: "hidden",
    flexShrink: 0,
    flexGrow: 0,
  },
  tableCell: {
    fontSize: 7.5,
    fontFamily: PDF_FONTS.regular,
    color: PDF_COLORS.textSecondary,
    lineHeight: 1.32,
  },
  tableCellBold: {
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.textPrimary,
  },
});

export interface PdfTableProps {
  children: React.ReactNode;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  style?: any;
}

export function PdfTable({ children, style }: PdfTableProps) {
  return <View style={[styles.tableContainer, style]}>{children}</View>;
}

export interface PdfTableHeaderProps {
  children: React.ReactNode;
  /** Nota: no usar `fixed` dentro de `<PdfTable>` (View anidado), ya que @react-pdf/renderer v4 falla con `unsupported number`. */
  fixed?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  style?: any;
}

export function PdfTableHeader({
  children,
  fixed = false,
  style,
}: PdfTableHeaderProps) {
  return (
    <View style={[styles.tableHeader, style]} wrap={false} {...(fixed ? { fixed: true } : {})}>
      {children}
    </View>
  );
}

export interface PdfTableHeaderCellProps {
  children: React.ReactNode;
  width: string;
  align?: "left" | "center" | "right";
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  style?: any;
}

export function PdfTableHeaderCell({
  children,
  width,
  align = "left",
  style,
}: PdfTableHeaderCellProps) {
  const content = processPdfCellContent(children);

  return (
    <View style={[styles.cellContainer, { width }, style]}>
      <Text style={[styles.tableHeaderCell, { textAlign: align }]}>
        {content as React.ReactNode}
      </Text>
    </View>
  );
}

export interface PdfTableRowProps {
  children: React.ReactNode;
  isAlt?: boolean;
  wrap?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  style?: any;
}

export function PdfTableRow({
  children,
  isAlt = false,
  wrap = false,
  style,
}: PdfTableRowProps) {
  return (
    <View
      style={[styles.tableRow, isAlt ? styles.tableRowAlt : {}, style]}
      wrap={wrap}
    >
      {children}
    </View>
  );
}

export interface PdfTableCellProps {
  children: React.ReactNode;
  width: string;
  align?: "left" | "center" | "right";
  bold?: boolean;
  color?: string;
  fontSize?: number;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  style?: any;
}

export function PdfTableCell({
  children,
  width,
  align = "left",
  bold = false,
  color,
  fontSize,
  style,
}: PdfTableCellProps) {
  const content = processPdfCellContent(children);

  return (
    <View style={[styles.cellContainer, { width }, style]}>
      <Text
        style={[
          styles.tableCell,
          bold ? styles.tableCellBold : {},
          { textAlign: align },
          color ? { color } : {},
          fontSize ? { fontSize } : {},
        ]}
      >
        {content as React.ReactNode}
      </Text>
    </View>
  );
}
