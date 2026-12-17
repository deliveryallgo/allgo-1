'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Card, Chip, Link } from '@heroui/react';
import { APP_IDS } from '@org/constants';
import {
  AdminIcon,
  AdminStatCard,
  AdminWorkspaceTile,
  renderNextLink,
  useLiveEvents,
  type AdminNavIconName,
} from '@org/ui-web';
import type {
  AdminLaundryBookingRow,
  AdminOrderRow,
  AdminSafetyEventRow,
  DashboardMetrics,
} from '../../lib/admin-types';
import { API_BASE, adminApi } from '../../lib/auth';
import {
  getOrderAgeMinutes,
  getOverdueLaundryLeg,
  isActiveSafetyEvent,
  isUnassignedOrderOver5Min,
} from '../../lib/exceptions';

interface KpiCardItem {
  label: string;
  valueKey: keyof DashboardMetrics;
  icon: AdminNavIconName;
  href: string;
  hint: string;
}

const KPI_ITEMS: KpiCardItem[] = [
  {
    label: 'Total Users',
    valueKey: 'totalUsers',
    icon: 'users',
    href: '/users',
    hint: 'Registered platform accounts',
  },
  {
    label: 'Customers',
    valueKey: 'totalCustomers',
    icon: 'customers',
    href: '/users',
    hint: 'Active shopper and rider profiles',
  },
  {
    label: 'Merchants & Chefs',
    valueKey: 'totalMerchants',
    icon: 'merchants',
    href: '/merchants',
    hint: 'Commerce stores and home kitchens',
  },
  {
    label: 'Brands',
    valueKey: 'totalBrands',
    icon: 'verified',
    href: '/merchants',
    hint: 'Verified merchant brands',
  },
  {
    label: 'Stores & Kitchens',
    valueKey: 'totalStores',
    icon: 'merchants',
    href: '/merchants',
    hint: 'Discoverable storefronts',
  },
  {
    label: 'Mobility Partners',
    valueKey: 'totalMobilityPartners',
    icon: 'partners',
    href: '/partners',
    hint: 'Drivers and delivery partners',
  },
  {
    label: 'Total Orders',
    valueKey: 'totalOrders',
    icon: 'orders',
    href: '/orders',
    hint: 'Food, grocery, and retail orders',
  },
  {
    label: 'Total Rides',
    valueKey: 'totalRides',
    icon: 'partners',
    href: '/orders',
    hint: 'Completed and active trips',
  },
];

const QUICK_ROUTES: Array<{
  href: string;
  title: string;
  description: string;
  icon: AdminNavIconName;
}> = [
  {
    href: '/users',
    title: 'Users & Staff Invites',
    description: 'Search platform accounts, suspend users, or invite administrators.',
    icon: 'users',
  },
  {
    href: '/merchants',
    title: 'Merchant Verification',
    description: 'Approve or suspend stores, restaurants, and home kitchens.',
    icon: 'merchants',
  },
  {
    href: '/partners',
    title: 'Mobility Fleet Queue',
    description: 'Review driver KYC documents, capabilities, and vehicles.',
    icon: 'partners',
  },
  {
    href: '/orders',
    title: 'Orders & Rides Feed',
    description: 'Inspect recent orders and ride dispatch activity.',
    icon: 'orders',
  },
  {
    href: '/laundry',
    title: 'Laundry Operations',
    description: 'Monitor hub intake, garment tags, and overdue pickup/return legs.',
    icon: 'clock',
  },
  {
    href: '/safety',
    title: 'Safety & SOS Triage',
    description: 'Respond immediately to active ride SOS and route deviation alerts.',
    icon: 'alert',
  },
];

export function AdminAnalyticsClient({
  initialMetrics,
  initialOrders = null,
  initialSafetyEvents = null,
  initialLaundryBookings = null,
}: {
  initialMetrics: DashboardMetrics | null;
  initialOrders?: AdminOrderRow[] | null;
  initialSafetyEvents?: AdminSafetyEventRow[] | null;
  initialLaundryBookings?: AdminLaundryBookingRow[] | null;
}) {
  const [metrics, setMetrics] = useState<DashboardMetrics | null>(initialMetrics);
  const [orders, setOrders] = useState<AdminOrderRow[]>(initialOrders ?? []);
  const [safetyEvents, setSafetyEvents] = useState<AdminSafetyEventRow[]>(initialSafetyEvents ?? []);
  const [laundryBookings, setLaundryBookings] = useState<AdminLaundryBookingRow[]>(
    initialLaundryBookings ?? [],
  );

  const refreshAll = useCallback(async () => {
    const [m, o, s, l] = await Promise.all([
      adminApi.get<DashboardMetrics>('/admin/dashboard').catch(() => null),
      adminApi.get<AdminOrderRow[]>('/admin/orders').catch(() => null),
      adminApi.get<AdminSafetyEventRow[]>('/admin/safety-events?limit=100').catch(() => null),
      adminApi.get<AdminLaundryBookingRow[]>('/laundry/admin/bookings').catch(() => null),
    ]);
    if (m) setMetrics(m);
    if (o) setOrders(o);
    if (s) setSafetyEvents(s);
    if (l) setLaundryBookings(l);
  }, []);

  useEffect(() => {
    setMetrics(initialMetrics);
    if (initialOrders !== null) setOrders(initialOrders);
    if (initialSafetyEvents !== null) setSafetyEvents(initialSafetyEvents);
    if (initialLaundryBookings !== null) setLaundryBookings(initialLaundryBookings);

    if (
      initialMetrics !== null &&
      initialOrders !== null &&
      initialSafetyEvents !== null &&
      initialLaundryBookings !== null
    ) {
      return;
    }

    void refreshAll();
  }, [
    initialMetrics,
    initialOrders,
    initialSafetyEvents,
    initialLaundryBookings,
    refreshAll,
  ]);

  useLiveEvents({
    baseUrl: API_BASE,
    appId: APP_IDS.ADMIN,
    onEvent: () => {
      void refreshAll();
    },
  });

  const unassignedOrders = useMemo(
    () => orders.filter((order) => isUnassignedOrderOver5Min(order)),
    [orders],
  );

  const activeSafetyEvents = useMemo(
    () => safetyEvents.filter((event) => isActiveSafetyEvent(event)),
    [safetyEvents],
  );

  const overdueLaundry = useMemo(
    () =>
      laundryBookings
        .map((booking) => ({ booking, leg: getOverdueLaundryLeg(booking) }))
        .filter(
          (entry): entry is { booking: AdminLaundryBookingRow; leg: 'pickup' | 'delivery' } =>
            entry.leg !== null,
        ),
    [laundryBookings],
  );

  const totalExceptions =
    unassignedOrders.length + activeSafetyEvents.length + overdueLaundry.length;

  return (
    <div className="flex flex-col gap-6">
      <section aria-label="Live dispatch exceptions queue" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <h2 className="text-base font-semibold text-foreground">
              Live Dispatch Exceptions Queue
            </h2>
            <Chip
              size="sm"
              variant="soft"
              color={totalExceptions > 0 ? 'danger' : 'success'}
            >
              <Chip.Label className="tabular-nums">
                {totalExceptions} {totalExceptions === 1 ? 'exception' : 'exceptions'}
              </Chip.Label>
            </Chip>
          </div>
          <Button size="sm" variant="outline" onPress={() => void refreshAll()}>
            <AdminIcon name="refresh" />
            <span>Sync Queue</span>
          </Button>
        </div>

        <div className="grid gap-4 md:grid-cols-3">
          <Card className="rounded-2xl border border-border bg-surface p-4 shadow-none">
            <Card.Header className="flex flex-row items-center justify-between gap-2 p-0 pb-2">
              <Card.Title className="text-xs font-medium text-muted">
                Unassigned Orders (&gt;5 min)
              </Card.Title>
              <Chip
                size="sm"
                variant="soft"
                color={unassignedOrders.length > 0 ? 'warning' : 'success'}
              >
                <Chip.Label className="tabular-nums">{unassignedOrders.length}</Chip.Label>
              </Chip>
            </Card.Header>
            <Card.Content className="space-y-2 p-0">
              {unassignedOrders.length === 0 ? (
                <p className="text-xs text-muted">All active orders are assigned on time.</p>
              ) : (
                <div className="space-y-1.5">
                  {unassignedOrders.slice(0, 3).map((ord) => {
                    const ageMin = getOrderAgeMinutes(ord.createdAt);
                    return (
                      <div
                        key={ord.id}
                        className="flex items-center justify-between gap-2 rounded-xl bg-surface-secondary/60 px-2.5 py-1.5 text-xs"
                      >
                        <span className="truncate font-medium text-foreground">
                          #{ord.orderNumber} · {ord.storeNameSnapshot}
                        </span>
                        <span className="shrink-0 font-mono text-[11px] text-warning">
                          {ageMin !== null ? `${ageMin}m` : ord.status}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
              <div className="pt-1">
                <Link
                  href="/orders?filter=unassigned"
                  render={renderNextLink('/orders?filter=unassigned')}
                  className="text-xs font-semibold text-accent hover:underline"
                >
                  Filter Unassigned Orders →
                </Link>
              </div>
            </Card.Content>
          </Card>

          <Card className="rounded-2xl border border-border bg-surface p-4 shadow-none">
            <Card.Header className="flex flex-row items-center justify-between gap-2 p-0 pb-2">
              <Card.Title className="text-xs font-medium text-muted">
                Active Ride Safety Events
              </Card.Title>
              <Chip
                size="sm"
                variant="soft"
                color={activeSafetyEvents.length > 0 ? 'danger' : 'success'}
              >
                <Chip.Label className="tabular-nums">{activeSafetyEvents.length}</Chip.Label>
              </Chip>
            </Card.Header>
            <Card.Content className="space-y-2 p-0">
              {activeSafetyEvents.length === 0 ? (
                <p className="text-xs text-muted">No open SOS or safety alerts right now.</p>
              ) : (
                <div className="space-y-1.5">
                  {activeSafetyEvents.slice(0, 3).map((evt) => (
                    <div
                      key={evt.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-danger/10 px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate font-semibold uppercase text-danger">
                        {evt.eventType.replace(/_/g, ' ')} · Trip {evt.rideTripId.slice(0, 8)}
                      </span>
                      <span className="shrink-0 capitalize text-muted">{evt.status}</span>
                    </div>
                  ))}
                </div>
              )}
              <div className="pt-1">
                <Link
                  href="/safety?status=open"
                  render={renderNextLink('/safety?status=open')}
                  className="text-xs font-semibold text-accent hover:underline"
                >
                  Triage Open Safety Events →
                </Link>
              </div>
            </Card.Content>
          </Card>

          <Card className="rounded-2xl border border-border bg-surface p-4 shadow-none">
            <Card.Header className="flex flex-row items-center justify-between gap-2 p-0 pb-2">
              <Card.Title className="text-xs font-medium text-muted">
                Overdue Laundry Legs
              </Card.Title>
              <Chip
                size="sm"
                variant="soft"
                color={overdueLaundry.length > 0 ? 'warning' : 'success'}
              >
                <Chip.Label className="tabular-nums">{overdueLaundry.length}</Chip.Label>
              </Chip>
            </Card.Header>
            <Card.Content className="space-y-2 p-0">
              {overdueLaundry.length === 0 ? (
                <p className="text-xs text-muted">All laundry pickup and return legs are on track.</p>
              ) : (
                <div className="space-y-1.5">
                  {overdueLaundry.slice(0, 3).map(({ booking, leg }) => (
                    <div
                      key={booking.id}
                      className="flex items-center justify-between gap-2 rounded-xl bg-warning/10 px-2.5 py-1.5 text-xs"
                    >
                      <span className="truncate font-mono font-medium text-foreground">
                        #{booking.id.slice(0, 8)} · {booking.status.replace(/_/g, ' ')}
                      </span>
                      <span className="shrink-0 font-semibold uppercase text-warning">
                        {leg}
                      </span>
                    </div>
                  ))}
                </div>
              )}
              <div className="pt-1">
                <Link
                  href="/laundry?filter=overdue"
                  render={renderNextLink('/laundry?filter=overdue')}
                  className="text-xs font-semibold text-accent hover:underline"
                >
                  Inspect Overdue Laundry Legs →
                </Link>
              </div>
            </Card.Content>
          </Card>
        </div>
      </section>

      <section
        aria-label="Platform key metrics"
        className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4"
      >
        {KPI_ITEMS.map((item) => (
          <AdminStatCard
            key={item.valueKey}
            label={item.label}
            value={metrics ? metrics[item.valueKey] : null}
            hint={item.hint}
            icon={item.icon}
            href={item.href}
          />
        ))}
      </section>

      <section aria-label="Operations modules" className="flex flex-col gap-3">
        <div className="flex items-center justify-between gap-2">
          <div>
            <h2 className="text-base font-semibold text-foreground">Operations Workspace</h2>
            <p className="text-xs text-muted">
              Jump directly to dedicated management modules from the sidebar or below.
            </p>
          </div>
        </div>

        <div className="grid auto-rows-fr gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {QUICK_ROUTES.map((route) => (
            <AdminWorkspaceTile
              key={route.href}
              href={route.href}
              title={route.title}
              description={route.description}
              icon={route.icon}
            />
          ))}
        </div>
      </section>
    </div>
  );
}
