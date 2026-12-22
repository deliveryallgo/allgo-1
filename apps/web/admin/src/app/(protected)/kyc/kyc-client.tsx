'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Chip, Tabs } from '@heroui/react';
import { AdminDataTable, appToast, type AdminDataTableColumn } from '@org/ui-web';
import { adminApi } from '../../../lib/auth';

export interface AdminKycDocumentRow {
  id: string;
  subjectType: 'merchant' | 'store' | 'partner' | 'vehicle';
  subjectId: string;
  docType: string;
  numberLast4: string | null;
  hasFile: boolean;
  verifyMethod: string | null;
  verifyRef: string | null;
  status: 'uploaded' | 'verified' | 'rejected' | 'expired';
  validUntil: string | null;
  verifiedBy: string | null;
  verifiedAt: string | null;
  createdAt: string;
}

function kycStatusColor(status: string): 'success' | 'warning' | 'danger' | 'default' {
  if (status === 'verified') return 'success';
  if (status === 'rejected' || status === 'expired') return 'danger';
  if (status === 'uploaded') return 'warning';
  return 'default';
}

export function AdminKycClient({
  initialDocuments,
}: {
  initialDocuments: AdminKycDocumentRow[] | null;
}) {
  const [documents, setDocuments] = useState<AdminKycDocumentRow[] | null>(initialDocuments);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);

  const loadDocuments = useCallback(async () => {
    const data = await adminApi.get<AdminKycDocumentRow[]>('/compliance/admin/kyc/documents');
    setDocuments(data);
  }, []);

  useEffect(() => {
    if (initialDocuments !== null) {
      setDocuments(initialDocuments);
      return;
    }
    void loadDocuments().catch(() => {
      setDocuments([]);
    });
  }, [initialDocuments, loadDocuments]);

  const filtered = useMemo(() => {
    if (!documents) return null;
    const term = search.trim().toLowerCase();
    return documents.filter((doc) => {
      if (filter !== 'all' && doc.status !== filter) return false;
      if (!term) return true;
      return [doc.subjectType, doc.subjectId, doc.docType, doc.numberLast4 ?? '', doc.verifyRef ?? '']
        .join(' ')
        .toLowerCase()
        .includes(term);
    });
  }, [documents, filter, search]);

  const handleReview = useCallback(
    async (docId: string, status: 'verified' | 'rejected' | 'expired') => {
      setBusyId(docId);
      try {
        await adminApi.patch(`/compliance/admin/kyc/documents/${docId}/review`, { status });
        appToast.success('KYC document updated', `Marked as ${status}.`);
        await loadDocuments();
      } catch (err) {
        appToast.danger(
          'Review failed',
          err instanceof Error ? err.message : 'Unable to review KYC document.',
        );
      } finally {
        setBusyId(null);
      }
    },
    [loadDocuments],
  );

  const columns: AdminDataTableColumn<AdminKycDocumentRow>[] = useMemo(
    () => [
      {
        id: 'subject',
        header: 'Subject',
        allowsSorting: true,
        sortValue: (d) => `${d.subjectType}:${d.subjectId}`,
        cell: (d) => (
          <div className="flex flex-col">
            <span className="text-sm font-medium capitalize text-foreground">{d.subjectType}</span>
            <span className="font-mono text-xs text-muted">{d.subjectId.slice(0, 8)}…</span>
          </div>
        ),
      },
      {
        id: 'docType',
        header: 'Document',
        allowsSorting: true,
        sortValue: (d) => d.docType,
        cell: (d) => (
          <div className="flex flex-col gap-0.5">
            <span className="text-sm font-medium uppercase text-foreground">
              {d.docType.replaceAll('_', ' ')}
            </span>
            <span className="text-xs text-muted">
              {d.docType === 'aadhaar'
                ? `Result-only (${d.verifyMethod ?? 'verified'})`
                : d.numberLast4
                  ? `•••• ${d.numberLast4}`
                  : d.hasFile
                    ? 'Private file attached'
                    : 'No number stored'}
            </span>
          </div>
        ),
      },
      {
        id: 'verifyRef',
        header: 'Reference',
        cell: (d) => (
          <span className="font-mono text-xs text-muted">{d.verifyRef ?? '—'}</span>
        ),
      },
      {
        id: 'status',
        header: 'Status',
        allowsSorting: true,
        sortValue: (d) => d.status,
        cell: (d) => (
          <Chip size="sm" variant="soft" color={kycStatusColor(d.status)}>
            {d.status}
          </Chip>
        ),
      },
      {
        id: 'validUntil',
        header: 'Valid Until',
        cell: (d) => (
          <span className="text-xs text-muted">{d.validUntil ?? 'No expiry'}</span>
        ),
      },
      {
        id: 'actions',
        header: 'Review',
        cell: (d) => (
          <div className="flex flex-wrap gap-1.5">
            {d.status !== 'verified' ? (
              <Button
                size="sm"
                variant="primary"
                isDisabled={busyId === d.id}
                onPress={() => void handleReview(d.id, 'verified')}
              >
                Verify
              </Button>
            ) : null}
            {d.status !== 'rejected' ? (
              <Button
                size="sm"
                variant="danger-soft"
                isDisabled={busyId === d.id}
                onPress={() => void handleReview(d.id, 'rejected')}
              >
                Reject
              </Button>
            ) : null}
            {d.status === 'verified' ? (
              <Button
                size="sm"
                variant="outline"
                isDisabled={busyId === d.id}
                onPress={() => void handleReview(d.id, 'expired')}
              >
                Expire
              </Button>
            ) : null}
          </div>
        ),
      },
    ],
    [busyId, handleReview],
  );

  return (
    <AdminDataTable<AdminKycDocumentRow>
      title="KYC Review Queue"
      description="Audited review of encrypted PAN/DL/RC documents and result-only Aadhaar checks."
      items={filtered}
      getRowKey={(d) => d.id}
      columns={columns}
      initialSortDescriptor={{ column: 'subject', direction: 'ascending' }}
      searchValue={search}
      onSearchChange={setSearch}
      searchPlaceholder="Search by subject ID, document type, or reference..."
      emptyIcon="shield"
      emptyTitle="No KYC documents found"
      emptyDescription="Submitted merchant, store, partner, and vehicle documents will appear here for audited review."
      filterBar={
        <Tabs
          selectedKey={filter}
          onSelectionChange={(key) => setFilter(String(key))}
          aria-label="Filter KYC documents by status"
        >
          <Tabs.ListContainer>
            <Tabs.List>
              <Tabs.Tab id="all">
                All
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="uploaded">
                Pending Review
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="verified">
                Verified
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="rejected">
                Rejected
                <Tabs.Indicator />
              </Tabs.Tab>
              <Tabs.Tab id="expired">
                Expired
                <Tabs.Indicator />
              </Tabs.Tab>
            </Tabs.List>
          </Tabs.ListContainer>
        </Tabs>
      }
    />
  );
}
