'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { Button, Chip, TextArea, TextField, Label } from '@heroui/react';
import { AdminDataTable, AppButton, appToast, type AdminDataTableColumn } from '@org/ui-web';
import { adminApi } from '../../../lib/auth';

type EditorKind = 'services' | 'banners' | 'pricing-rules' | 'coupons' | 'faqs' | 'content-pages' | 'app-config' | 'support-tickets';
type Row = Record<string, unknown> & { id?: string; key?: string; serviceType?: string; slug?: string; code?: string };

const CONFIG: Record<EditorKind, { label: string; path: string }> = {
  services: { label: 'Service categories', path: '/admin/services' },
  banners: { label: 'Platform banners', path: '/admin/banners' },
  'pricing-rules': { label: 'Pricing rules', path: '/admin/pricing-rules' },
  coupons: { label: 'Platform coupons', path: '/admin/coupons' },
  faqs: { label: 'FAQs', path: '/admin/faqs' },
  'content-pages': { label: 'Content pages', path: '/admin/content-pages' },
  'app-config': { label: 'Public app configuration', path: '/admin/app-config' },
  'support-tickets': { label: 'Customer support queue', path: '/admin/support/tickets' },
};

export function PlatformDataEditor() {
  const [kind, setKind] = useState<EditorKind>('services');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [raw, setRaw] = useState('{\n  \n}');
  const [selected, setSelected] = useState<Row | null>(null);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const config = CONFIG[kind];
      const result = await adminApi.get<Row[] | Record<string, unknown>>(config.path);
      setRows(Array.isArray(result) ? result : Object.entries(result).map(([key, value]) => ({ key, value })));
    } catch (err) {
      setRows(null);
      setError(err instanceof Error ? err.message : 'Unable to load platform data');
    } finally { setLoading(false); }
  }, [kind]);

  useEffect(() => { void load(); }, [load]);

  const columns = useMemo<AdminDataTableColumn<Row>[]>(() => [
    { id: 'key', header: 'Record', cell: (row) => <span className="font-mono text-xs">{String(row['name'] ?? row['title'] ?? row['serviceType'] ?? row['slug'] ?? row['code'] ?? row['key'] ?? row['id'] ?? '—')}</span> },
    { id: 'status', header: 'Status', cell: (row) => <Chip size="sm" variant="soft"><Chip.Label>{String(row['status'] ?? (row['isActive'] === true ? 'active' : row['isActive'] === false ? 'inactive' : 'configured'))}</Chip.Label></Chip> },
    { id: 'edit', header: '', align: 'end', cell: (row) => <Button size="sm" variant="outline" onPress={() => { setSelected(row); setRaw(JSON.stringify(kind === 'app-config' ? { key: row['key'], value: row['value'] } : row, null, 2)); }}>Edit JSON</Button> },
  ], [kind]);

  async function save() {
    setSaving(true); setError(null);
    try {
      const parsed = JSON.parse(raw) as Row;
      const config = CONFIG[kind];
      const id = selected?.['id'];
      if (kind === 'pricing-rules') {
        const serviceType = String(parsed['serviceType'] ?? selected?.['serviceType'] ?? '');
        const { serviceType: _serviceType, ...value } = parsed;
        await adminApi.request(`/admin/pricing-rules/${encodeURIComponent(serviceType)}`, { method: 'PUT', body: JSON.stringify(value) });
      } else if (kind === 'app-config') {
        const key = String(parsed['key'] ?? selected?.['key'] ?? '');
        await adminApi.request(`/admin/app-config/${encodeURIComponent(key)}`, { method: 'PUT', body: JSON.stringify({ value: parsed['value'] }) });
      } else if (kind === 'support-tickets' && id) {
        if (typeof parsed['message'] === 'string' && parsed['message'].trim()) {
          await adminApi.request(`/admin/support/tickets/${encodeURIComponent(String(id))}/messages`, {
            method: 'POST', body: JSON.stringify({ body: parsed['message'] }),
          });
        }
        if (typeof parsed['status'] === 'string' && parsed['status'] !== selected?.['status']) {
          await adminApi.request(`/admin/support/tickets/${encodeURIComponent(String(id))}`, {
            method: 'PATCH', body: JSON.stringify({ status: parsed['status'] }),
          });
        }
      } else if (id) {
        await adminApi.request(`${config.path}/${encodeURIComponent(String(id))}`, { method: 'PATCH', body: JSON.stringify(parsed) });
      } else {
        await adminApi.request(config.path, { method: 'POST', body: JSON.stringify(parsed) });
      }
      appToast.success('Saved', `${config.label} updated.`);
      setSelected(null); setRaw('{\n  \n}');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Enter a valid JSON record accepted by the API');
    } finally { setSaving(false); }
  }

  async function deactivate(row: Row) {
    const id = String(row['id'] ?? '');
    if (!id) return;
    try {
      const path = kind === 'services' ? 'services' : kind === 'banners' ? 'banners' : kind === 'coupons' ? 'coupons' : null;
      if (!path) return;
      await adminApi.request(`/admin/${path}/${encodeURIComponent(id)}`, { method: 'DELETE' });
      appToast.success('Updated', 'The record is no longer active.');
      await load();
    } catch (err) { appToast.danger('Update failed', err instanceof Error ? err.message : 'Unable to deactivate record'); }
  }

  return (
    <section className="flex flex-col gap-4 rounded-3xl border border-border bg-surface p-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div><h2 className="text-lg font-bold text-foreground">Platform data</h2><p className="text-sm text-muted">Manage server-driven mobile content and pricing. Changes take effect without an app rebuild.</p></div>
        <select className="rounded-xl border border-border bg-field px-3 py-2 text-sm text-foreground" value={kind} onChange={(event) => { setKind(event.target.value as EditorKind); setSelected(null); setRaw('{\n  \n}'); }}>
          {Object.entries(CONFIG).map(([value, config]) => <option key={value} value={value}>{config.label}</option>)}
        </select>
      </div>
      <AdminDataTable
        title={CONFIG[kind].label}
        description="Database records currently used by the apps."
        items={rows}
        getRowKey={(row) => String(row['id'] ?? row['key'] ?? row['serviceType'] ?? row['slug'] ?? row['code'])}
        columns={columns}
        pageSize={8}
        emptyIcon="settings"
        emptyTitle={error ? 'Unable to load records' : 'No records configured'}
        emptyDescription={error ?? 'Create the first record below.'}
        toolbarActions={<Button size="sm" variant="primary" onPress={() => { setSelected(null); setRaw('{\n  \n}'); }}>New record</Button>}
      />
      <div className="grid gap-3">
        <div className="flex items-center justify-between"><Label className="text-sm font-semibold text-foreground">{selected ? 'Edit record JSON' : 'New record JSON'}</Label>{selected ? <Button size="sm" variant="ghost" onPress={() => setSelected(null)}>Cancel edit</Button> : null}</div>
        <TextField value={raw} onChange={setRaw} aria-label="Platform record JSON"><TextArea rows={14} className="font-mono text-xs" /></TextField>
        {error ? <p role="alert" className="text-sm text-danger">{error}</p> : null}
        <div className="flex gap-2"><AppButton isLoading={saving} onPress={() => void save()}>Save record</AppButton><Button variant="outline" isDisabled={loading} onPress={() => void load()}>{loading ? 'Refreshing...' : 'Refresh'}</Button></div>
      </div>
      {rows?.length && ['services', 'banners', 'coupons'].includes(kind) ? (
        <div className="flex flex-wrap gap-2"><span className="self-center text-xs text-muted">Deactivate:</span>{rows.map((row) => <Button key={String(row['id'])} size="sm" variant="outline" onPress={() => void deactivate(row)}>{String(row['name'] ?? row['title'] ?? row['code'] ?? row['id'])}</Button>)}</div>
      ) : null}
    </section>
  );
}
