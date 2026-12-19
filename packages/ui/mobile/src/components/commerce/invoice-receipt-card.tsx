import { Text, View } from 'react-native';
import { Button } from 'heroui-native/button';
import type { SharedInvoiceData } from '@org/app-core';
import { formatCurrency } from '@org/utils';

export interface InvoiceReceiptCardProps {
  data: SharedInvoiceData;
  onDownload?: () => void;
  onShare?: () => void;
}

/** GST-aware invoice/receipt card shared by Food, Grocery, Rides, Laundry and Parcel. */
export function InvoiceReceiptCard({ data, onDownload, onShare }: InvoiceReceiptCardProps) {
  return (
    <View className="gap-3 rounded-3xl border border-border bg-surface p-4 shadow-none">
      <View className="gap-0.5">
        <Text className="text-xs font-bold tracking-wider text-muted uppercase">Tax Invoice</Text>
        <Text className="text-base font-bold text-foreground">{data.sellerName}</Text>
        <Text className="text-xs text-muted">
          Invoice #{data.invoiceNumber} • Ref {data.orderNumber}
        </Text>
        <Text className="text-xs text-muted">{new Date(data.issuedAt).toLocaleString()}</Text>
        {data.gstin ? <Text className="text-xs text-muted">GSTIN: {data.gstin}</Text> : null}
        {data.buyerGstin ? (
          <Text className="text-xs text-muted">Buyer GSTIN: {data.buyerGstin}</Text>
        ) : null}
        {data.fssaiLicenseNumber ? (
          <Text className="text-xs text-muted">FSSAI Lic. No: {data.fssaiLicenseNumber}</Text>
        ) : null}
      </View>
      <View className="h-px bg-border" />
      {data.rows.map((row) => {
        const negative = row.tone === 'discount' || row.amount < 0;
        return (
          <View key={row.key} className="flex-row items-center justify-between gap-2">
            <Text
              className={`flex-1 text-sm ${row.tone === 'total' ? 'font-bold text-foreground' : 'text-muted'}`}
            >
              {row.label}
              {row.hint ? ` (${row.hint})` : ''}
            </Text>
            <Text
              className={`text-sm font-medium ${negative ? 'text-success' : 'text-foreground'}`}
            >
              {negative ? '-' : ''}
              {formatCurrency(Math.abs(row.amount), data.currency)}
            </Text>
          </View>
        );
      })}
      <View className="h-px bg-border" />
      <View className="flex-row items-center justify-between">
        <Text className="text-base font-extrabold text-foreground">Total</Text>
        <Text className="text-lg font-extrabold text-accent">
          {formatCurrency(data.totalAmount, data.currency)}
        </Text>
      </View>
      {onDownload || onShare ? (
        <View className="flex-row gap-2">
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
        </View>
      ) : null}
    </View>
  );
}
