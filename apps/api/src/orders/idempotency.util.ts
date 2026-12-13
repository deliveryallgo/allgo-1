export function scopeIdempotencyKey(customerId: string, key: string): string {
  return `${customerId}:${key}`;
}
