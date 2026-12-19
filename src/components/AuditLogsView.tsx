import React, { useEffect, useState } from 'react';
import { apiFetch, formatDateTime } from '../lib/api.ts';
import type { AuditLog } from '../types/pos.ts';

export default function AuditLogsView() {
  const [logs, setLogs] = useState<AuditLog[]>([]);
  const [error, setError] = useState('');

  async function loadLogs() {
    try {
      const res = await apiFetch<{ logs: AuditLog[] }>('/api/audit-logs');
      setLogs(res.logs);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to load audit logs.');
    }
  }

  useEffect(() => {
    loadLogs();
  }, []);

  return (
    <div className="space-y-5">
      <div>
        <h2 className="text-2xl font-bold tracking-tight text-slate-900">Audit Trail</h2>
        <p className="text-sm text-slate-500 mt-0.5">
          Immutable operational and financial history across all POS, cashier, and waiter actions
        </p>
      </div>

      {error && (
        <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-sm text-red-700">
          {error}
        </div>
      )}

      <div className="bg-white border border-slate-200 rounded-lg overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-slate-50 text-xs text-slate-500 border-b border-slate-200">
              <tr>
                <th className="text-left py-3 px-4 font-medium">Timestamp</th>
                <th className="text-left py-3 px-4 font-medium">Actor</th>
                <th className="text-left py-3 px-4 font-medium">Action</th>
                <th className="text-left py-3 px-4 font-medium">Entity</th>
                <th className="text-left py-3 px-4 font-medium">Details</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {logs.length === 0 ? (
                <tr>
                  <td colSpan={5} className="py-8 text-center text-slate-500">
                    No audit entries recorded yet.
                  </td>
                </tr>
              ) : (
                logs.map((l) => (
                  <tr key={l.id} className="hover:bg-slate-50">
                    <td className="py-2.5 px-4 text-xs font-mono text-slate-500 whitespace-nowrap">
                      {formatDateTime(l.created_at)}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-medium text-slate-900">
                      {l.actor_name}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-mono text-slate-700">{l.action}</td>
                    <td className="py-2.5 px-4 text-xs text-slate-600">
                      {l.entity_type} {l.entity_id ? `#${l.entity_id}` : ''}
                    </td>
                    <td className="py-2.5 px-4 text-xs font-mono text-slate-500 max-w-md truncate">
                      {JSON.stringify(l.details)}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
