import React, { useCallback, useEffect, useState } from 'react';
import { Check, Clock3, Laptop, RefreshCw, ShieldX } from 'lucide-react';
import { apiFetch } from '../lib/api.ts';

type Device = {
  id: number; username: string; full_name: string; device_name: string; user_agent: string;
  first_seen_at: string; last_seen_at: string; status: 'pending'|'approved'|'revoked';
  approved_at: string|null; revoked_at: string|null;
};

function date(value: string) { return new Date(value).toLocaleString(); }

export default function DevicesView() {
  const [devices,setDevices] = useState<Device[]>([]);
  const [loading,setLoading] = useState(true);
  const [busy,setBusy] = useState<number|null>(null);
  const [error,setError] = useState('');
  const [notice,setNotice] = useState('');

  const load = useCallback(async () => {
    setLoading(true); setError('');
    try { const result = await apiFetch<{devices:Device[]}>('/api/admin/devices'); setDevices(result.devices); }
    catch(e) { setError(e instanceof Error ? e.message : 'Could not load devices.'); }
    finally { setLoading(false); }
  },[]);
  useEffect(() => { void load(); },[load]);

  async function decide(id:number, decision:'approve'|'deny') {
    setBusy(id); setError(''); setNotice('');
    try {
      await apiFetch(`/api/admin/devices/${id}/${decision}`,{method:'POST'});
      setNotice(decision === 'approve' ? 'Device access approved.' : 'Device access denied and revoked.');
      await load();
    } catch(e) { setError(e instanceof Error ? e.message : 'Could not update device access.'); }
    finally { setBusy(null); }
  }

  const pending = devices.filter(d=>d.status==='pending');
  const approved = devices.filter(d=>d.status==='approved');
  const revoked = devices.filter(d=>d.status==='revoked');
  return <div className="space-y-6">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <div><h2 className="text-2xl font-bold text-slate-900">Device Access</h2>
      <p className="text-sm text-slate-500 mt-1">Review devices requesting access. New devices cannot sign in until approved.</p></div>
      <button onClick={()=>void load()} className="inline-flex items-center gap-2 px-3 py-2 border rounded-lg text-sm"><RefreshCw className="w-4 h-4"/>Refresh</button>
    </div>
    {error && <div className="p-3 rounded-lg bg-red-50 text-red-700 text-sm">{error}</div>}
    {notice && <div className="p-3 rounded-lg bg-emerald-50 text-emerald-700 text-sm">{notice}</div>}
    <div className="grid grid-cols-3 gap-3">
      {[['Pending',pending.length],['Approved',approved.length],['Denied',revoked.length]].map(([label,count])=><div key={label} className="bg-white border rounded-xl p-4"><div className="text-xs text-slate-500">{label}</div><div className="text-2xl font-bold mt-1">{count}</div></div>)}
    </div>
    {loading ? <div className="p-8 text-center text-slate-500">Loading registered devices…</div> : devices.length===0 ? <div className="bg-white border rounded-xl p-8 text-center text-slate-500">No devices have requested access yet.</div> :
      <div className="space-y-6">
        {([['Pending requests',pending],['Approved devices',approved],['Denied devices',revoked]] as const).map(([title,list])=><section key={title} className="bg-white border rounded-xl overflow-hidden">
          <div className="px-5 py-4 border-b font-semibold text-slate-900">{title} <span className="text-slate-400 font-normal">({list.length})</span></div>
          {list.length===0 ? <p className="px-5 py-5 text-sm text-slate-400">Nothing here.</p> : <div className="divide-y">
            {list.map(d=><div key={d.id} className="p-5 flex flex-col lg:flex-row lg:items-center gap-4 justify-between">
              <div className="flex gap-3 min-w-0"><div className="w-10 h-10 rounded-lg bg-slate-100 flex items-center justify-center shrink-0"><Laptop className="w-5 h-5 text-slate-600"/></div>
                <div className="min-w-0"><div className="font-semibold text-slate-900">{d.device_name}</div>
                <div className="text-xs text-slate-500 mt-0.5">Account: {d.full_name} ({d.username})</div>
                <div className="text-xs text-slate-500 mt-1 break-all">{d.user_agent}</div>
                <div className="text-xs text-slate-400 mt-1">First seen: {date(d.first_seen_at)} · Last seen: {date(d.last_seen_at)}</div></div></div>
              {d.status==='pending' ? <div className="flex gap-2 shrink-0"><button disabled={busy===d.id} onClick={()=>void decide(d.id,'approve')} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-emerald-700 text-white text-xs font-semibold disabled:opacity-50"><Check className="w-4 h-4"/>Grant access</button><button disabled={busy===d.id} onClick={()=>void decide(d.id,'deny')} className="inline-flex items-center gap-1 px-3 py-2 rounded-lg bg-red-600 text-white text-xs font-semibold disabled:opacity-50"><ShieldX className="w-4 h-4"/>Deny</button></div> :
              <div className="text-xs font-semibold text-slate-500 inline-flex items-center gap-1">{d.status==='approved'?<Check className="w-4 h-4 text-emerald-600"/>:<Clock3 className="w-4 h-4 text-red-500"/>}{d.status==='approved'?'Approved':'Revoked'}</div>}
            </div>)}
          </div>}
        </section>)}
      </div>}
  </div>;
}
