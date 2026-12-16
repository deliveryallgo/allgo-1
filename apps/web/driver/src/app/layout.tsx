import type { ReactNode } from 'react';
import { WebRootLayout } from '@org/ui-web/next';

export const metadata = {
  title: 'MERVHAT Mobility Partner',
  description: 'Delivery & passenger ride partner portal for MERVHAT Platform.',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <WebRootLayout brand="driver">{children}</WebRootLayout>;
}
