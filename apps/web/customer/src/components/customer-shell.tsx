'use client';

import { useEffect, useState, type ReactNode } from 'react';
import { useRouter } from 'next/navigation';
import { ApiClientError } from '@org/api-client';
import type { AuthenticatedIdentity } from '@org/types';
import { AppButton, AppShell, AppSpinner } from '@org/ui-web';
import { customerApi, customerAuthClient } from '../lib/auth';

export const CUSTOMER_NAV_ITEMS = [
  { id: 'discover', label: 'Discover' },
  { id: 'bundle', label: 'Combo Bundle' },
  { id: 'rides', label: 'Rides' },
  { id: 'parcel', label: 'Send Parcel' },
  { id: 'laundry', label: 'Laundry' },
  { id: 'checkout', label: 'Checkout' },
  { id: 'orders', label: 'Orders' },
  { id: 'addresses', label: 'Addresses' },
  { id: 'notifications', label: 'Alerts' },
  { id: 'subscriptions', label: 'Following' },
  { id: 'devices', label: 'Devices' },
];

const ROUTE_BY_NAV: Record<string, string> = {
  discover: '/dashboard',
  bundle: '/dashboard?tab=bundle',
  rides: '/rides',
  parcel: '/parcel',
  laundry: '/laundry',
  checkout: '/checkout',
  orders: '/dashboard?tab=orders',
  addresses: '/dashboard?tab=addresses',
  notifications: '/dashboard?tab=notifications',
  subscriptions: '/dashboard?tab=subscriptions',
  devices: '/dashboard?tab=devices',
};

export function CustomerShell({
  activeNav,
  onSelectDashboardTab,
  children,
}: {
  activeNav: string;
  onSelectDashboardTab?: (tabId: string) => void;
  children: ReactNode | ((identity: AuthenticatedIdentity) => ReactNode);
}) {
  const router = useRouter();
  const [identity, setIdentity] = useState<AuthenticatedIdentity | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [supportPhone, setSupportPhone] = useState('');

  const loadIdentity = async () => {
    setError(null);
    try {
      const me = await customerApi.getMe();
      if (!me.customerProfile) {
        router.replace('/complete-profile');
        return;
      }
      setIdentity(me);
    } catch (err) {
      if (err instanceof ApiClientError && err.statusCode === 401) {
        router.replace('/login');
        return;
      }
      setError(err instanceof Error ? err.message : 'Unable to load customer session');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadIdentity();
    let active = true;
    const loadSupportConfig = async () => {
      try {
        const res = await customerApi.get<{ config?: { phone?: string } }>('/support/config');
        if (active && typeof res?.config?.phone === 'string') {
          setSupportPhone(res.config.phone);
        }
      } catch {
        // Support config is optional; ignore failures silently.
      }
    };
    void loadSupportConfig();
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-background text-muted">
        <AppSpinner label="Loading AllGo Customer..." />
      </div>
    );
  }

  if (error || !identity) {
    return (
      <div className="flex min-h-screen flex-col items-center justify-center gap-3 bg-background px-4 text-center">
        <p className="text-sm text-danger">{error ?? 'Session unavailable'}</p>
        <AppButton size="sm" variant="primary" onPress={() => void loadIdentity()}>
          Retry
        </AppButton>
      </div>
    );
  }

  return (
    <AppShell
      appName="AllGo"
      badgeText="Customer"
      userLabel={identity.customerProfile?.displayName ?? identity.name}
      navItems={CUSTOMER_NAV_ITEMS}
      activeNav={activeNav}
      onSelectNav={(id) => {
        if (onSelectDashboardTab && !['rides', 'parcel', 'laundry', 'checkout'].includes(id)) {
          onSelectDashboardTab(id);
          return;
        }
        const target = ROUTE_BY_NAV[id] ?? '/dashboard';
        router.push(target);
      }}
      onSignOut={async () => {
        await customerAuthClient.signOut();
        router.replace('/login');
      }}
    >
      {typeof children === 'function' ? children(identity) : children}
      <footer className="mt-8 border-t border-border pt-4 text-center text-xs text-muted">
        {supportPhone.trim() ? (
          <>
            AllGo Customer Support:{' '}
            <a
              href={`tel:${supportPhone.trim().replace(/\s+/g, '')}`}
              className="font-medium text-foreground underline"
            >
              {supportPhone.trim()}
            </a>
          </>
        ) : (
          'AllGo Customer Support'
        )}
      </footer>
    </AppShell>
  );
}
