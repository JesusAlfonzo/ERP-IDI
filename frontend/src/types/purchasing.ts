export type PurchaseOrderStatus =
  | "BORRADOR"
  | "ENVIADA"
  | "PENDIENTE"
  | "APROBADA"
  | "PARCIAL"
  | "COMPLETADA"
  | "CANCELADA"
  | "EN_PROCESO"
  | "RECIBIDO"
  | "CANCELADO";

export type PaymentStatus = "PENDIENTE" | "PARCIAL" | "PAGADO_PARCIAL" | "PAGADO";
export type ReceptionStatus = "PENDIENTE" | "PARCIAL" | "COMPLETO";

export interface Currency {
  id: number;
  code: string;
  name: string;
  symbol: string;
  isDefault?: boolean;
}

export interface SupplierPayment {
  id: number | string;
  amountUsd?: number | string;
  amount?: number | string;
  amountPaid?: number | string;
  amortizedAmountUsd?: number | string;
  paymentMethod?:
    | "TRANSFERENCIA_USD"
    | "TRANSFERENCIA_BS"
    | "EFECTIVO_USD"
    | "EFECTIVO_BS"
    | "PAGO_MOVIL"
    | string;
  method?: string;
  sourceAccountId?: number | null;
  sourceAccount?: {
    id: number;
    bankName: string;
    accountNumber?: string | null;
    type?: string;
    currency?: string;
  } | null;
  destinationAccount?: string | null;
  bankName?: string | null;
  referenceNumber?: string | null;
  reference?: string | null;
  transactionCurrency?: string;
  exchangeRate?: number | string;
  paymentDate?: string;
  receiptImageUrl?: string | null;
  notes?: string | null;
  reviewedBy?: string | null;
  authorizedBy?: string | null;
  approvedBy?: string | null;
  createdAt?: string;
}

export type ServiceOrderStatus =
  | "BORRADOR"
  | "EN_APROBACION"
  | "APROBADA"
  | "RECHAZADA"
  | "ORDEN_PAGO"
  | "PAGADA"
  | "CANCELADA";

export interface DirectPaymentUserRef {
  id: number;
  fullName: string;
  email: string;
  department?: string | null;
}

export interface DirectPayment {
  id: string | number;
  serviceOrderNumber?: string | null;
  paymentOrderNumber?: string | null;
  status: ServiceOrderStatus;
  concept: string;
  beneficiary: string;
  supplierId?: number | null;
  supplier?: {
    id: number;
    name: string;
    rifOrId?: string;
    contactName?: string | null;
    phone?: string | null;
    email?: string | null;
  } | null;
  departmentId?: number | null;
  department?: {
    id: number;
    code: string;
    name: string;
  } | null;
  estimatedDate?: string | null;
  supportUrl?: string | null;
  method: string;
  sourceAccountId?: number | null;
  sourceAccount?: {
    id: number;
    bankName: string;
    accountNumber?: string | null;
    type: string;
    currency: string;
    holderName?: string | null;
    holderId?: string | null;
  } | null;
  destinationAccount?: string | null;
  referenceNumber?: string | null;
  paymentDate: string;
  amountPaid: number | string;
  transactionCurrency: string;
  exchangeRate: number | string;
  equivalentAmountUsd: number | string;
  notes?: string | null;
  receiptImageUrl?: string | null;
  reviewedBy?: string | null;
  authorizedBy?: string | null;
  approvedBy?: string | null;
  approvedByUserId?: number | null;
  approvedByUser?: DirectPaymentUserRef | null;
  approvedAt?: string | null;
  approvalNotes?: string | null;
  rejectedByUserId?: number | null;
  rejectedByUser?: DirectPaymentUserRef | null;
  rejectedAt?: string | null;
  rejectionReason?: string | null;
  paymentOrderIssuedAt?: string | null;
  paymentOrderIssuedById?: number | null;
  paymentOrderIssuedBy?: DirectPaymentUserRef | null;
  paymentOrderNotes?: string | null;
  registeredById?: number;
  registeredBy?: DirectPaymentUserRef;
  paymentOrders?: Array<{
    id: string | number;
    paymentOrderNumber: string;
    status: string;
    debtCurrency: string;
    totalDebtAmount: number | string;
    paidAmount: number | string;
    remainingBalance: number | string;
    createdAt?: string;
  }>;
  createdAt?: string;
  updatedAt?: string;
}

export type SupplierType = "VENTAS" | "SERVICIOS" | "AMBOS";

export interface Supplier {
  id: number;
  rifOrId?: string;
  rif?: string;
  name: string;
  supplierType?: SupplierType;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  isActive?: boolean;
  createdAt?: string;
  updatedAt?: string;
}

export interface SupplierOrderSummary {
  id: string | number;
  orderNumber: string;
  status: string;
  paymentStatus: string;
  receptionStatus: string;
  total: number | string;
  totalAmountUsd?: number | string;
  totalAmountBs?: number | string;
  currency?: string;
  createdAt: string;
}

export interface SupplierServiceOrderSummary {
  id: string | number;
  serviceOrderNumber?: string | null;
  paymentOrderNumber?: string | null;
  concept: string;
  status: string;
  amountPaid: number | string;
  transactionCurrency: string;
  equivalentAmountUsd?: number | string;
  createdAt: string;
}

export interface SupplierDetail extends Supplier {
  orders?: SupplierOrderSummary[];
  directPayments?: SupplierServiceOrderSummary[];
  _count?: {
    orders: number;
    directPayments?: number;
  };
}

export interface CreateSupplierPayload {
  rifOrId: string;
  name: string;
  supplierType?: SupplierType;
  contactName?: string;
  phone?: string;
  email?: string;
  address?: string;
}

export interface UpdateSupplierPayload {
  rifOrId?: string;
  name?: string;
  supplierType?: SupplierType;
  contactName?: string | null;
  phone?: string | null;
  email?: string | null;
  address?: string | null;
  isActive?: boolean;
}

export type Provider = Supplier;
export type ProviderDetail = SupplierDetail;
export type CreateProviderPayload = CreateSupplierPayload;
export type UpdateProviderPayload = UpdateSupplierPayload;

export interface RegisterPaymentPayload {
  supplierId: number;
  amountUsd?: number;
  amountPaid?: number;
  amount?: number;
  method?: "TRANSFERENCIA" | "PAGO_MOVIL" | "EFECTIVO" | "ZELLE" | string;
  paymentMethod?: string;
  sourceAccountId?: number | null;
  transactionCurrency?: "USD" | "EUR" | "VED" | string;
  exchangeRate?: number | null;
  bankName?: string | null;
  referenceNumber: string;
  paymentDate?: string;
  notes?: string;
  reviewedBy?: string | null;
  authorizedBy?: string | null;
  approvedBy?: string | null;
}

export interface SupplierDebt {
  id: number;
  name: string;
  rifOrId: string;
  balanceBs?: number;
  balanceUsd: number;
  balanceEur?: number;
  totalPurchasedBs?: number;
  totalPaidBs?: number;
  totalPurchasedUsd: number;
  totalPaidUsd: number;
  totalPurchasedEur?: number;
  totalPaidEur?: number;
  totalPaidThisMonthUsd: number;
  status: "SOLVENTE" | "CON_DEUDA";
}

export interface SupplierStatement {
  supplier: { id: number; name: string; rifOrId: string };
  orders: Array<
    PurchaseOrder & {
      orderCurrency?: string;
      totalAgreed?: number;
      paidAgreed?: number;
      balanceAgreed?: number;
      totalUsd: number;
      paidUsd: number;
      balanceUsd: number;
      payments?: Array<{
        id: number;
        paymentDate: string;
        paymentMethod: string;
        amount: number;
        amountPaid?: number;
        transactionCurrency?: string;
        exchangeRate?: number;
        amortizedAmountUsd?: number;
        referenceNumber?: string | null;
      }>;
    }
  >;
  balanceBs?: number;
  balanceUsd?: number;
  balanceEur?: number;
  totalPurchasedBs?: number;
  totalPaidBs?: number;
  totalPurchasedUsd: number;
  totalPaidUsd: number;
  totalPurchasedEur?: number;
  totalPaidEur?: number;
}

export interface PurchaseOrderItem {
  id: number;
  orderId?: number;
  productId: number;
  unitId?: number;
  quantityOrdered: number;
  quantityReceived?: number;
  quantityRejected?: number;
  multiplier?: number;
  baseQuantity?: number;
  unitPrice: number;
  taxRate?: number;
  totalLine?: number;
  product?: {
    id: number;
    name: string;
    sku?: string | null;
    isReagent?: boolean;
    isLabReagent?: boolean;
    requiresExpiration?: boolean;
    unitOfMeasure?: string;
    baseUnit?: {
      id?: number;
      name?: string;
      abbreviation: string;
    };
  };
  unit?: {
    id: number;
    name: string;
    abbreviation: string;
  };
  isExempt?: boolean;
}

export type PurchaseRequisitionStatus =
  | "BORRADOR"
  | "EN_COTIZACION"
  | "ADJUDICADA"
  | "CANCELADA";

export interface PurchaseRequisitionItem {
  id: number;
  requisitionId: number;
  productId: number;
  unitId: number;
  quantityRequested: number;
  estimatedPrice?: number | null;
  product?: {
    id: number;
    name: string;
    sku?: string | null;
    isTaxExempt?: boolean;
    conversionFactor?: number;
    baseUnitId?: number;
    purchaseUnitId?: number | null;
    baseUnit?: { id?: number; name?: string; abbreviation: string };
    purchaseUnit?: { id?: number; name?: string; abbreviation: string } | null;
  };
  unit?: {
    id: number;
    name: string;
    abbreviation: string;
  };
}

export interface PurchaseRequisition {
  id: number;
  requisitionNumber: string;
  departmentId?: number;
  department?: {
    id: number;
    code: string;
    name: string;
  };
  departmentSection?: string;
  justification: string;
  status: PurchaseRequisitionStatus;
  notes?: string | null;
  createdById: number;
  createdAt: string;
  updatedAt: string;
  createdBy?: {
    id: number;
    fullName: string;
    email: string;
    department?: string | null;
    userRoles?: Array<{
      role?: {
        name: string;
      };
    }>;
  };
  items: PurchaseRequisitionItem[];
  orders?: Array<{
    id: number;
    orderNumber: string;
    status: string;
    totalAmountUsd?: number;
    createdAt: string;
  }>;
}

export interface CreatePurchaseRequisitionItemPayload {
  productId: number;
  unitId: number;
  quantityRequested: number;
  estimatedPrice?: number | null;
}

export interface CreatePurchaseRequisitionPayload {
  departmentId?: number;
  departmentSection?: string;
  justification: string;
  notes?: string | null;
  items: CreatePurchaseRequisitionItemPayload[];
}

export interface ConvertRequisitionToOrderPayload {
  supplierId: number;
  currencyId?: number;
  currency?: string;
  exchangeRate?: number;
  notes?: string | null;
  items: Array<{
    itemId?: number;
    productId: number;
    unitId: number;
    quantityOrdered: number;
    unitPrice: number;
    isExempt: boolean;
  }>;
}

export interface PurchaseOrder {
  id: number;
  orderNumber?: string;
  status: PurchaseOrderStatus;
  paymentStatus?: PaymentStatus;
  receptionStatus?: ReceptionStatus;
  supplierId?: number | null;
  currencyId?: number;
  currency?: string | Currency;
  currencyRel?: Currency;
  exchangeRate?: number;
  supplier?: Supplier | null;
  subtotal?: number;
  taxTotal?: number;
  total?: number;
  taxableAmount?: number;
  exemptAmount?: number;
  taxAmount?: number;
  totalAmount?: number;
  totalAmountUsd?: number;
  taxableAmountUsd?: number;
  exemptAmountUsd?: number;
  taxAmountUsd?: number;
  totalAmountBs?: number;
  requisitionId?: number | null;
  requisition?: {
    id: number;
    requisitionNumber: string;
    departmentSection?: string;
  } | null;
  notes?: string | null;
  expectedDeliveryDate?: string | null;
  createdAt: string;
  items: PurchaseOrderItem[];
  payments?: SupplierPayment[];
  invoices?: Array<{
    id: number;
    invoiceNumber: string;
    controlNumber?: string | null;
    total: number;
    createdAt: string;
  }>;
  paymentOrders?: Array<{
    id: string | number;
    paymentOrderNumber: string;
    status: string;
    debtCurrency: string;
    totalDebtAmount: number | string;
    paidAmount: number | string;
    remainingBalance: number | string;
    createdAt?: string;
  }>;
}

export interface CreateOrderItemPayload {
  productId: number;
  unitId: number;
  quantityOrdered: number;
  unitPrice: number;
  isExempt?: boolean;
}

export interface CreatePurchaseOrderPayload {
  supplierId?: number | null;
  currencyId?: number;
  currency?: string;
  exchangeRate?: number;
  requisitionId?: number | null;
  notes?: string | null;
  expectedDeliveryDate?: string;
  items: CreateOrderItemPayload[];
}

export interface ReceiveOrderItemPayload {
  orderItemId: number;
  quantityReceived: number;
  lotNumber: string;
  expirationDate?: string | null;
  locationId?: number;
  requiresQuarantine?: boolean;
}

export interface ReceiveOrderPayload {
  orderId: number;
  notes?: string | null;
  items: ReceiveOrderItemPayload[];
}
