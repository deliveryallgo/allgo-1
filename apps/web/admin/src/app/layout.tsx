import type { ReactNode } from 'react';
import { WebRootLayout } from '@org/ui-web/next';

export const metadata = {
  title: 'MERVHAT Admin Console',
  description: 'Centralized platform administration for MERVHAT Marketplace & Mobility',
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return <WebRootLayout brand="admin">{children}</WebRootLayout>;
}
