'use client';

import { useState } from 'react';
import { APP_IDS } from '@org/constants';
import { useLiveEvents } from '@org/ui-web';
import { CustomerShell } from '../../../components/customer-shell';
import { API_BASE } from '../../../lib/auth';
import { ParcelPorterPanel } from '../dashboard/parcel-porter-panel';

export default function ParcelClient() {
  const [refreshKey, setRefreshKey] = useState(0);

  useLiveEvents({
    baseUrl: API_BASE,
    appId: APP_IDS.CUSTOMER,
    onEvent: (event) => {
      if (event.entityType === 'parcel') {
        setRefreshKey((n) => n + 1);
      }
    },
  });

  return (
    <CustomerShell activeNav="parcel">
      <ParcelPorterPanel key={refreshKey} />
    </CustomerShell>
  );
}
