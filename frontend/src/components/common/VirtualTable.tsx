"use client";

import { useRef, type ReactNode } from "react";
import { useVirtualizer } from "@tanstack/react-virtual";
import { cn } from "@/lib/utils";

export interface VirtualTableColumn<T> {
  key: string;
  header: ReactNode;
  className?: string;
  headerClassName?: string;
  render: (item: T, index: number) => ReactNode;
}

export interface VirtualTableProps<T> {
  data: T[];
  columns: VirtualTableColumn<T>[];
  estimateRowHeight?: number;
  maxHeight?: number | string;
  overscan?: number;
  emptyMessage?: string;
  rowClassName?: string | ((item: T, index: number) => string);
  onRowClick?: (item: T, index: number) => void;
  getRowKey?: (item: T, index: number) => string | number;
  className?: string;
}

/**
 * Tabla virtualizada basada en @tanstack/react-virtual.
 * Renderiza únicamente las filas visibles en pantalla para mantener fluidez
 * con miles de registros (Kardex, Lotes, Movimientos, Auditorías).
 */
export function VirtualTable<T>({
  data,
  columns,
  estimateRowHeight = 52,
  maxHeight = 560,
  overscan = 8,
  emptyMessage = "No hay registros para mostrar.",
  rowClassName,
  onRowClick,
  getRowKey,
  className,
}: VirtualTableProps<T>) {
  const parentRef = useRef<HTMLDivElement | null>(null);

  const rowVirtualizer = useVirtualizer({
    count: data.length,
    getScrollElement: () => parentRef.current,
    estimateSize: () => estimateRowHeight,
    overscan,
  });

  const virtualItems = rowVirtualizer.getVirtualItems();
  const totalSize = rowVirtualizer.getTotalSize();

  const paddingTop = virtualItems.length > 0 ? virtualItems[0]!.start : 0;
  const paddingBottom =
    virtualItems.length > 0
      ? totalSize - virtualItems[virtualItems.length - 1]!.end
      : 0;

  return (
    <div
      ref={parentRef}
      style={{ maxHeight }}
      className={cn(
        "relative w-full overflow-auto rounded-lg border border-border bg-card",
        className,
      )}
    >
      <table className="w-full caption-bottom text-sm">
        <thead className="sticky top-0 z-10 bg-muted/95 backdrop-blur-sm border-b border-border">
          <tr>
            {columns.map((col) => (
              <th
                key={col.key}
                className={cn(
                  "h-11 px-3 text-left align-middle font-medium text-muted-foreground",
                  col.headerClassName,
                )}
              >
                {col.header}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {data.length === 0 ? (
            <tr>
              <td
                colSpan={columns.length}
                className="h-24 text-center text-muted-foreground"
              >
                {emptyMessage}
              </td>
            </tr>
          ) : (
            <>
              {paddingTop > 0 && (
                <tr>
                  <td style={{ height: `${paddingTop}px` }} colSpan={columns.length} />
                </tr>
              )}
              {virtualItems.map((virtualRow) => {
                const item = data[virtualRow.index]!;
                const key = getRowKey
                  ? getRowKey(item, virtualRow.index)
                  : virtualRow.index;
                const extraRowClass =
                  typeof rowClassName === "function"
                    ? rowClassName(item, virtualRow.index)
                    : rowClassName;

                return (
                  <tr
                    key={key}
                    data-index={virtualRow.index}
                    ref={rowVirtualizer.measureElement}
                    onClick={
                      onRowClick
                        ? () => onRowClick(item, virtualRow.index)
                        : undefined
                    }
                    className={cn(
                      "border-b border-border/60 transition-colors hover:bg-muted/40",
                      onRowClick && "cursor-pointer",
                      extraRowClass,
                    )}
                  >
                    {columns.map((col) => (
                      <td
                        key={col.key}
                        className={cn("p-3 align-middle", col.className)}
                      >
                        {col.render(item, virtualRow.index)}
                      </td>
                    ))}
                  </tr>
                );
              })}
              {paddingBottom > 0 && (
                <tr>
                  <td
                    style={{ height: `${paddingBottom}px` }}
                    colSpan={columns.length}
                  />
                </tr>
              )}
            </>
          )}
        </tbody>
      </table>
    </div>
  );
}
