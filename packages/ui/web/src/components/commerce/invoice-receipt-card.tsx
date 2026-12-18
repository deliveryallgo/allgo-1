'use client';

import { Button, Surface } from '@heroui/react';
import type { SharedInvoiceData } from '@org/app-core';
import { formatCurrency } from '@org/utils';
import { cn } from '../../utils';

export interface InvoiceReceiptCardProps {
  data: SharedInvoiceData;
  onDownload?: () => void;
  onShare?: () => void;
  className?: string;
}

/** GST-aware invoice/receipt card shared by Food, Grocery, Rides, Laundry and Parcel. */
export function InvoiceReceiptCard({
  data,
  onDownload,
  onShare,
  className,
}: InvoiceReceiptCardProps) {
  return (
    <Surface
      variant="default"
      className={cn('space-y-3 rounded-2xl border border-border p-4 text-sm', className)}
    >
      <div className="space-y-0.5">
        <p className="text-xs font-bold tracking-wider text-muted uppercase">Tax Invoice</p>
        <p className="text-base font-bold text-foreground">{data.sellerName}</p>
        <p className="text-xs text-muted">
          Invoice #{data.invoiceNumber} • Ref {data.orderNumber}
        </p>
        <p className="text-xs text-muted">{new Date(data.issuedAt).toLocaleString()}</p>
        {data.gstin ? <p className="text-xs text-muted">GSTIN: {data.gstin}</p> : null}
        {data.buyerGstin ? (
          <p className="text-xs text-muted">Buyer GSTIN: {data.buyerGstin}</p>
        ) : null}
        {data.fssaiLicenseNumber ? (
          <p className="text-xs text-muted">FSSAI Lic. No: {data.fssaiLicenseNumber}</p>
        ) : null}
      </div>
      <div className="space-y-2 border-t border-border pt-3">
        {data.rows.map((row) => {
          const negative = row.tone === 'discount' || row.amount < 0;
          return (
            <div
              key={row.key}
              className={cn(
                'flex items-center justify-between gap-2',
                negative ? 'text-success' : 'text-muted',
                row.tone === 'total' && 'font-semibold text-foreground',
              )}
            >
              <span>
                {row.label}
                {row.hint ? (
                  <span className="ml-1 text-[11px] opacity-70">({row.hint})</span>
                ) : null}
              </span>
              <span>
                {negative ? '-' : ''}
                {formatCurrency(Math.abs(row.amount), data.currency)}
              </span>
            </div>
          );
        })}
      </div>
      <div className="flex items-center justify-between border-t border-border pt-3 text-base font-semibold text-foreground">
        <span>Total</span>
        <span>{formatCurrency(data.totalAmount, data.currency)}</span>
      </div>
      {onDownload || onShare ? (
        <div className="flex flex-wrap gap-2">
          {onDownload ? (
            <Button size="sm" variant="secondary" onPress={onDownload}>
              Download
            </Button>
          ) : null}
          {onShare ? (
            <Button size="sm" variant="secondary" onPress={onShare}>
              Share
            </Button>
          ) : null}
        </div>
      ) : null}
    </Surface>
  );
}
