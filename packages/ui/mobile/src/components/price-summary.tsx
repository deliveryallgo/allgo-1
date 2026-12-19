import { Text, View } from 'react-native';
import type { PriceSummaryProps, SharedFareRow } from '@org/app-core';
import { formatCurrency } from '@org/utils';

/**
 * Itemized price breakdown for mobile carts and order summaries.
 * Styled in AllGo elevated rounded-3xl card layout with highlighted total row.
 */
export interface MobilePriceSummaryProps extends PriceSummaryProps {
  /** Generic itemized rows (tips, surge, packaging, handling, GST, discounts...). */
  rows?: SharedFareRow[];
}

export function PriceSummary({ summary, lines, currency, rows }: MobilePriceSummaryProps) {
  return (
    <View className="gap-2.5 rounded-3xl border border-border bg-surface p-4 shadow-none">
      <Text className="text-xs font-bold tracking-wider text-muted uppercase">Bill Summary</Text>
      {lines?.length ? (
        lines.map((line, index) => (
          <View key={`${line.label}-${index}`} className="flex-row items-center justify-between">
            <Text className="text-sm text-muted">{line.label}</Text>
            <Text
              className={`text-sm font-medium ${line.amount < 0 ? 'text-success' : 'text-foreground'}`}
            >
              {line.amount < 0
                ? `-${formatCurrency(Math.abs(line.amount), currency)}`
                : formatCurrency(line.amount, currency)}
            </Text>
          </View>
        ))
      ) : (
        <>
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-muted">Subtotal</Text>
            <Text className="text-sm font-medium text-foreground">
              {formatCurrency(summary.subtotal, currency)}
            </Text>
          </View>
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-muted">Delivery Fee</Text>
            <Text className="text-sm font-medium text-foreground">
              {formatCurrency(summary.deliveryFee, currency)}
            </Text>
          </View>
          <View className="flex-row items-center justify-between">
            <Text className="text-sm text-muted">Taxes & Charges</Text>
            <Text className="text-sm font-medium text-foreground">
              {formatCurrency(summary.taxAmount, currency)}
            </Text>
          </View>
          {summary.discountAmount > 0 ? (
            <View className="flex-row items-center justify-between">
              <Text className="text-sm font-medium text-success">Savings & Discount</Text>
              <Text className="text-sm font-bold text-success">
                -{formatCurrency(summary.discountAmount, currency)}
              </Text>
            </View>
          ) : null}
        </>
      )}
      {rows?.map((row) => (
        <View key={row.key} className="flex-row items-center justify-between gap-2">
          <Text
            className={`flex-1 text-sm ${
              row.tone === 'discount'
                ? 'text-success'
                : row.tone === 'total'
                  ? 'font-bold text-foreground'
                  : 'text-muted'
            }`}
          >
            {row.label}
            {row.hint ? ` (${row.hint})` : ''}
          </Text>
          <Text
            className={`text-sm font-medium ${
              row.tone === 'discount' || row.amount < 0 ? 'text-success' : 'text-foreground'
            }`}
          >
            {row.tone === 'discount' || row.amount < 0 ? '-' : ''}
            {formatCurrency(Math.abs(row.amount), currency)}
          </Text>
        </View>
      ))}
      <View className="my-1 h-px bg-border" />
      <View className="flex-row items-center justify-between">
        <Text className="text-base font-extrabold text-foreground">To Pay</Text>
        <Text className="text-lg font-extrabold text-accent">
          {formatCurrency(summary.totalAmount, currency)}
        </Text>
      </View>
    </View>
  );
}
