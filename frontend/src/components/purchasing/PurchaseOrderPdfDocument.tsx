"use client";

import React from "react";
import { Text, View, StyleSheet } from "@react-pdf/renderer";
import type { PurchaseOrder } from "@/types/purchasing";
import { getCurrencySymbol, normalizeCurrencyCode } from "@/utils/currency";
import {
  BasePdfDocument,
  PdfPage,
  PdfHeader,
  PdfInfoBar,
  PdfCardGrid,
  PdfInfoCard,
  PdfSectionDivider,
  PdfNotice,
  PdfSignatures,
} from "@/components/pdf/BasePdfLayout";
import {
  PdfTable,
  PdfTableHeader,
  PdfTableHeaderCell,
  PdfTableRow,
  PdfTableCell,
} from "@/components/pdf/PdfTable";
import { PDF_COLORS, PDF_FONTS, PDF_INSTITUTION } from "@/components/pdf/theme";
import { formatPdfCode } from "@/components/pdf/utils";

const styles = StyleSheet.create({
  // Subtexto de factor de conversión dentro de la celda de descripción
  descCellWrapper: {
    width: "34%",
    paddingRight: 4.5,
    paddingLeft: 2.5,
    overflow: "hidden",
    flexShrink: 0,
    flexGrow: 0,
  },
  descTitle: {
    fontSize: 7.5,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.textPrimary,
    lineHeight: 1.3,
  },
  descFactorSubtext: {
    fontSize: 6.2,
    fontFamily: PDF_FONTS.oblique,
    color: PDF_COLORS.textMuted,
    marginTop: 1,
  },

  // Totales y Liquidación Fiscal (2 Columnas)
  totalsSection: {
    flexDirection: "row",
    justifyContent: "space-between",
    marginBottom: 10,
  },
  totalsBoxLeft: {
    width: "49%",
    borderWidth: 0.7,
    borderColor: PDF_COLORS.borderFaint,
    borderStyle: "solid",
    borderRadius: 4,
    backgroundColor: PDF_COLORS.bgWhite,
    padding: 8,
  },
  totalsBoxRight: {
    width: "49%",
    borderWidth: 0.7,
    borderColor: PDF_COLORS.borderFaint,
    borderStyle: "solid",
    borderRadius: 4,
    backgroundColor: PDF_COLORS.bgSubtle,
    padding: 8,
  },
  totalsHeader: {
    borderBottomWidth: 0.6,
    borderBottomColor: PDF_COLORS.borderFaint,
    borderBottomStyle: "solid",
    paddingBottom: 3,
    marginBottom: 4.5,
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
  },
  totalsHeaderText: {
    fontSize: 7,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyDark,
    textTransform: "uppercase",
    letterSpacing: 0.3,
  },
  totalsRateBadge: {
    fontSize: 6.4,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyMedium,
  },
  totalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    marginBottom: 2.5,
  },
  totalLabel: {
    fontSize: 7.2,
    color: PDF_COLORS.textSecondary,
  },
  totalVal: {
    fontSize: 7.4,
    fontFamily: PDF_FONTS.regular,
    color: PDF_COLORS.textPrimary,
  },
  totalFinalRow: {
    flexDirection: "row",
    justifyContent: "space-between",
    alignItems: "center",
    borderTopWidth: 0.8,
    borderTopColor: PDF_COLORS.navyDark,
    borderTopStyle: "solid",
    paddingTop: 4,
    marginTop: 3,
  },
  totalFinalLabel: {
    fontSize: 7.8,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyDark,
    textTransform: "uppercase",
  },
  totalFinalValDivisa: {
    fontSize: 9.2,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.navyMedium,
  },
  totalFinalValBs: {
    fontSize: 9.2,
    fontFamily: PDF_FONTS.bold,
    color: PDF_COLORS.emerald,
  },
});

export interface PurchaseOrderPdfDocumentProps {
  order: PurchaseOrder;
  effectiveBcvRate?: number;
  symbol?: string;
  currCode?: string;
}

export const PurchaseOrderPdfDocument: React.FC<
  PurchaseOrderPdfDocumentProps
> = ({
  order,
  effectiveBcvRate: propBcvRate,
  symbol: propSymbol,
  currCode: propCurrCode,
}) => {
  const currCode = propCurrCode || normalizeCurrencyCode(order.currency);
  const symbol = propSymbol || getCurrencySymbol(order.currency);
  const rate = Number(order.exchangeRate || 0);

  const effectiveBcvRate =
    propBcvRate !== undefined ? propBcvRate : rate > 0 ? rate : 75.0;

  // Subtotales y desglose fiscal
  const items = order.items ?? [];

  const fallbackTaxable = items.reduce((acc, it) => {
    return !it.isExempt
      ? acc + Number(it.quantityOrdered) * Number(it.unitPrice)
      : acc;
  }, 0);

  const fallbackExempt = items.reduce((acc, it) => {
    return it.isExempt
      ? acc + Number(it.quantityOrdered) * Number(it.unitPrice)
      : acc;
  }, 0);

  const taxableAmount =
    order.taxableAmount != null
      ? Number(order.taxableAmount)
      : order.taxableAmountUsd != null
        ? Number(order.taxableAmountUsd)
        : fallbackTaxable;

  const exemptAmount =
    order.exemptAmount != null
      ? Number(order.exemptAmount)
      : order.exemptAmountUsd != null
        ? Number(order.exemptAmountUsd)
        : fallbackExempt;

  const taxAmount =
    order.taxAmount != null
      ? Number(order.taxAmount)
      : order.taxAmountUsd != null
        ? Number(order.taxAmountUsd)
        : Math.round(taxableAmount * 0.16 * 100) / 100;

  const totalAmount =
    order.totalAmount != null
      ? Number(order.totalAmount)
      : order.totalAmountUsd != null
        ? Number(order.totalAmountUsd)
        : Number(order.total || 0);

  const conversionFactorToBs = currCode === "VED" ? 1.0 : effectiveBcvRate;

  const totalOrderBs =
    order.totalAmountBs != null
      ? Number(order.totalAmountBs)
      : currCode === "VED"
        ? totalAmount
        : Math.round(totalAmount * conversionFactorToBs * 100) / 100;

  const formattedDate = order.createdAt
    ? new Date(order.createdAt).toLocaleDateString("es-VE", {
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      })
    : new Date().toLocaleDateString("es-VE");

  const supplier = order.supplier;
  const requisitionNumber = order.requisition?.requisitionNumber;
  const departmentSection = order.requisition?.departmentSection;
  const orderRef = order.orderNumber || `#${order.id}`;

  const formatBs = (val: number) =>
    `Bs. ${val.toLocaleString("es-VE", {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    })}`;

  return (
    <BasePdfDocument
      title={`Orden_Compra_${order.orderNumber || order.id}`}
      author={`${PDF_INSTITUTION.fullName} - ERP-IDI`}
      subject="Orden de Compra Institucional SENIAT"
      keywords="ERP-IDI, IAC, Orden de Compra, SENIAT, Inmunología"
    >
      <PdfPage orientation="portrait">
        {/* ENCABEZADO INSTITUCIONAL */}
        <PdfHeader
          title="ORDEN DE COMPRA"
          subtitle="PROFORMA FISCAL SENIAT"
          badge="PROFORMA FISCAL SENIAT"
          documentNumber={orderRef}
          date={formattedDate}
          status={order.status}
        />

        {/* BARRA DE METADATOS RÁPIDOS */}
        <PdfInfoBar
          items={[
            { label: "Preorden / Ref", value: requisitionNumber || "N/A" },
            {
              label: "Área Solicitante",
              value: departmentSection || "Unidad de Procura Central",
            },
            { label: "Moneda de Pago", value: `${currCode} (${symbol})` },
            {
              label: "Condición",
              value: order.paymentStatus || "PENDIENTE",
            },
          ]}
        />

        {/* PARTES: COMPRADOR VS PROVEEDOR */}
        <PdfCardGrid>
          <PdfInfoCard
            title="Comprador Institucional"
            badge={`RIF: ${PDF_INSTITUTION.rif}`}
            fields={[
              { label: "Razón Social", value: PDF_INSTITUTION.name },
              { label: "Sede", value: PDF_INSTITUTION.addressShort },
              {
                label: "Contacto",
                value: "compras@idi.org.ve · administracion@idi.org.ve",
              },
              { label: "Teléfono", value: PDF_INSTITUTION.phone },
            ]}
          />

          <PdfInfoCard
            title="Proveedor Adjudicado"
            badge={`RIF: ${supplier?.rifOrId || supplier?.rif || "N/A"}`}
            fields={[
              {
                label: "Razón Social",
                value: supplier?.name || "Proveedor no asignado",
              },
              {
                label: "Contacto / Resp.",
                value:
                  supplier?.contactName || supplier?.email || "No registrado",
              },
              { label: "Teléfono", value: supplier?.phone || "No registrado" },
              {
                label: "Dirección Fiscal",
                value: supplier?.address || "No especificada",
              },
            ]}
          />
        </PdfCardGrid>

        {/* TABLA DE RENGLONES (Multi-página con encabezado repetible) */}
        <PdfSectionDivider
          title="Detalle de Insumos y Renglones"
          subtitle={`${items.length} ${items.length === 1 ? "renglón" : "renglones"}`}
          style={{ marginTop: 2 }}
        />

        <PdfTable>
          <PdfTableHeader>
            <PdfTableHeaderCell width="16%">SKU</PdfTableHeaderCell>
            <PdfTableHeaderCell width="34%">
              Descripción / Insumo
            </PdfTableHeaderCell>
            <PdfTableHeaderCell width="8%" align="center">
              Unidad
            </PdfTableHeaderCell>
            <PdfTableHeaderCell width="9%" align="right">
              Cant.
            </PdfTableHeaderCell>
            <PdfTableHeaderCell width="13%" align="right">
              P. Unit. ({symbol})
            </PdfTableHeaderCell>
            <PdfTableHeaderCell width="7%" align="center">
              IVA
            </PdfTableHeaderCell>
            <PdfTableHeaderCell width="13%" align="right">
              Total ({symbol})
            </PdfTableHeaderCell>
          </PdfTableHeader>

          {items.length === 0 ? (
            <PdfTableRow isAlt={false}>
              <PdfTableCell
                width="100%"
                align="center"
                style={{ paddingVertical: 10 }}
              >
                Esta orden no contiene renglones registrados.
              </PdfTableCell>
            </PdfTableRow>
          ) : (
            items.map((item, idx) => {
              const qty = Number(item.quantityOrdered);
              const unitPrice = Number(item.unitPrice);
              const lineTotal = qty * unitPrice;
              const unitText =
                item.unit?.abbreviation ||
                item.product?.baseUnit?.abbreviation ||
                item.product?.unitOfMeasure ||
                "UND";
              const factor = Number(item.multiplier || 1);
              const baseUnit =
                item.product?.baseUnit?.abbreviation ||
                item.product?.unitOfMeasure ||
                "UND";

              return (
                <PdfTableRow
                  key={String(item.id || idx)}
                  isAlt={idx % 2 === 1}
                >
                  <PdfTableCell width="16%" fontSize={6.8} bold>
                    {formatPdfCode(item.product?.sku)}
                  </PdfTableCell>

                  <View style={styles.descCellWrapper}>
                    <Text style={styles.descTitle}>
                      {item.product?.name || "Producto sin nombre"}
                    </Text>
                    {factor > 1 && (
                      <Text style={styles.descFactorSubtext}>
                        Factor: 1 {unitText} = {factor} {baseUnit} (Total
                        equiv.: {qty * factor} {baseUnit})
                      </Text>
                    )}
                  </View>

                  <PdfTableCell width="8%" align="center">
                    {unitText}
                  </PdfTableCell>
                  <PdfTableCell width="9%" align="right" bold>
                    {qty}
                  </PdfTableCell>
                  <PdfTableCell width="13%" align="right">
                    {unitPrice.toFixed(2)}
                  </PdfTableCell>
                  <PdfTableCell width="7%" align="center">
                    {item.isExempt ? "Exento" : "16%"}
                  </PdfTableCell>
                  <PdfTableCell width="13%" align="right" bold>
                    {lineTotal.toFixed(2)}
                  </PdfTableCell>
                </PdfTableRow>
              );
            })
          )}
        </PdfTable>

        {/* BLOQUE DE CIERRE INDIVISIBLE: TOTALES + NOTAS + FIRMAS */}
        <View wrap={false}>
          <PdfSectionDivider
            title="Liquidación Fiscal y Totales"
            subtitle={
              currCode === "VED"
                ? "Moneda Local (Bs.)"
                : `Tasa BCV: ${effectiveBcvRate.toFixed(2)} Bs./${currCode === "EUR" ? "€" : "$"}`
            }
          />

          <View style={styles.totalsSection}>
            {/* Totales en Divisa / Moneda Pactada */}
            <View style={styles.totalsBoxLeft}>
              <View style={styles.totalsHeader}>
                <Text style={styles.totalsHeaderText}>
                  Totales en Moneda Pactada ({currCode})
                </Text>
              </View>

              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>
                  Base Imponible Gravable (16%):
                </Text>
                <Text style={styles.totalVal}>
                  {symbol} {taxableAmount.toFixed(2)}
                </Text>
              </View>
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Subtotal Exento de IVA:</Text>
                <Text style={styles.totalVal}>
                  {symbol} {exemptAmount.toFixed(2)}
                </Text>
              </View>
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>
                  Impuesto al Valor Agregado (16%):
                </Text>
                <Text style={styles.totalVal}>
                  {symbol} {taxAmount.toFixed(2)}
                </Text>
              </View>
              <View style={styles.totalFinalRow}>
                <Text style={styles.totalFinalLabel}>
                  Total Orden ({currCode}):
                </Text>
                <Text style={styles.totalFinalValDivisa}>
                  {symbol} {totalAmount.toFixed(2)}
                </Text>
              </View>
            </View>

            {/* Liquidación Oficial en Bolívares */}
            <View style={styles.totalsBoxRight}>
              <View style={styles.totalsHeader}>
                <Text style={styles.totalsHeaderText}>
                  Liquidación Oficial SENIAT (Bs.)
                </Text>
                <Text style={styles.totalsRateBadge}>
                  {currCode === "VED"
                    ? "Tasa Oficial: 1.00"
                    : `BCV: ${effectiveBcvRate.toFixed(2)}`}
                </Text>
              </View>

              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Base Gravable en Bs.:</Text>
                <Text style={styles.totalVal}>
                  {formatBs(taxableAmount * conversionFactorToBs)}
                </Text>
              </View>
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>Subtotal Exento en Bs.:</Text>
                <Text style={styles.totalVal}>
                  {formatBs(exemptAmount * conversionFactorToBs)}
                </Text>
              </View>
              <View style={styles.totalRow}>
                <Text style={styles.totalLabel}>IVA 16% en Bs.:</Text>
                <Text style={styles.totalVal}>
                  {formatBs(taxAmount * conversionFactorToBs)}
                </Text>
              </View>
              <View style={styles.totalFinalRow}>
                <Text style={styles.totalFinalLabel}>Total Oficial (Bs.):</Text>
                <Text style={styles.totalFinalValBs}>
                  {formatBs(totalOrderBs)}
                </Text>
              </View>
            </View>
          </View>

          {/* Observaciones / Cláusula Fiscal */}
          <PdfNotice
            title="Observaciones y Cláusula Fiscal:"
            text={
              order.notes ||
              `Esta Orden de Compra constituye un compromiso formal de adquisición y entrega sujeta a inspección física, control de calidad y liquidación de factura legal SENIAT con el RIF institucional ${PDF_INSTITUTION.rif}.`
            }
          />

          {/* 3 Firmas Institucionales */}
          <PdfSignatures
            signatures={[
              {
                role: "Elaborado por (Compras)",
                department: "Unidad de Procura y Suministros",
                stampText: "Sello Húmedo Compras",
              },
              {
                role: "Revisado por (Administración)",
                department: "Control Presupuestario y Finanzas",
                stampText: "Sello Húmedo Administración",
              },
              {
                role: "Aprobado por (Dirección)",
                department: "Dirección General IDI",
                stampText: "Sello Húmedo Dirección",
              },
            ]}
          />
        </View>
      </PdfPage>
    </BasePdfDocument>
  );
};

export default PurchaseOrderPdfDocument;
