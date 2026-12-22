import { Pool } from 'pg';

let pool: Pool | null = null;
function db(): Pool {
  if (!pool) {
    const url = (process.env.DATABASE_URL || '').trim();
    if (!url) throw new Error('DATABASE_URL is required for device authorization.');
    const supabase = /supabase\.(co|com)(?:[:/?]|$)/i.test(url);
    pool = new Pool({ connectionString: url, max: 3, ssl: supabase ? { rejectUnauthorized: false } : undefined });
  }
  return pool;
}

export interface AuthorizedDevice {
  id: number;
  administrator_id: number;
  username: string;
  full_name: string;
  device_name: string;
  user_agent: string;
  first_seen_at: string;
  last_seen_at: string;
  status: 'pending' | 'approved' | 'revoked';
  approved_at: string | null;
  revoked_at: string | null;
}

export async function registerOrCheckDevice(input: {
  administratorId: number; tokenHash: string; deviceName: string; userAgent: string; ip: string;
}): Promise<'approved' | 'pending' | 'revoked'> {
  const p = db();
  const found = await p.query(
    'SELECT id, status FROM public.authorized_devices WHERE administrator_id=$1 AND device_token_hash=$2 LIMIT 1',
    [input.administratorId, input.tokenHash],
  );
  if (found.rowCount) {
    await p.query(
      'UPDATE public.authorized_devices SET last_seen_at=NOW(), last_ip=NULLIF($3,\'\')::inet, user_agent=$4 WHERE id=$1 AND administrator_id=$2',
      [found.rows[0].id, input.administratorId, input.ip, input.userAgent],
    );
    return found.rows[0].status;
  }
  const approvedCount = await p.query("SELECT COUNT(*)::int AS count FROM public.authorized_devices WHERE status='approved'");
  const bootstrap = Number(approvedCount.rows[0].count) === 0;
  const initialStatus = bootstrap ? 'approved' : 'pending';
  const inserted = await p.query(
    `INSERT INTO public.authorized_devices
      (administrator_id, device_token_hash, device_name, user_agent, last_ip, status, approved_at)
     VALUES ($1,$2,$3,$4,NULLIF($5,'')::inet,$6,CASE WHEN $6='approved' THEN NOW() ELSE NULL END)
     ON CONFLICT (administrator_id, device_token_hash) DO UPDATE SET
       last_seen_at=NOW(),
       last_ip=EXCLUDED.last_ip,
       device_name=EXCLUDED.device_name,
       user_agent=EXCLUDED.user_agent
     RETURNING status`,
    [input.administratorId, input.tokenHash, input.deviceName.slice(0,120), input.userAgent.slice(0,500), input.ip, initialStatus],
  );
  return inserted.rows[0].status as 'approved' | 'pending' | 'revoked';
}

export async function listAuthorizedDevices(): Promise<AuthorizedDevice[]> {
  const r = await db().query(
    `SELECT d.id,d.administrator_id,a.username,a.full_name,d.device_name,d.user_agent,
      d.first_seen_at,d.last_seen_at,d.status,d.approved_at,d.revoked_at
     FROM public.authorized_devices d JOIN public.administrators a ON a.id=d.administrator_id
     ORDER BY CASE d.status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 ELSE 2 END, d.last_seen_at DESC`,
  );
  return r.rows;
}

export async function setDeviceStatus(id: number, status: 'approved'|'revoked', approverId: number): Promise<boolean> {
  const r = await db().query(
    `UPDATE public.authorized_devices SET status=$2,
      approved_at=CASE WHEN $2='approved' THEN NOW() ELSE approved_at END,
      approved_by=CASE WHEN $2='approved' THEN $3 ELSE approved_by END,
      revoked_at=CASE WHEN $2='revoked' THEN NOW() ELSE NULL END
     WHERE id=$1 AND status <> 'revoked' RETURNING id`,
    [id,status,approverId],
  );
  return (r.rowCount ?? 0) > 0;
}
