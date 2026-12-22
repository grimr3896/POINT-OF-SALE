import 'dotenv/config';
import express, { type NextFunction, type Request, type Response } from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { getStore, initDatabase } from './src/db/index.ts';
import {
  type AuthenticatedRequest,
  clearSessionCookie,
  extractRawSessionToken,
  getSessionSecret,
  loginRateLimiter,
  requireAdminAuth,
  requireAdminOnly,
  setSessionCookie,
} from './src/middleware/auth.ts';
import {
  closeAndReconcileCashSessionService,
  createExpenseService,
  generateReportService,
  getCashStateService,
  getDashboardSummaryService,
  openCashSessionService,
  recordCashMovementService,
  type ReportType,
} from './src/services/accountingService.ts';
import {
  adjustProductStockService,
  createProductService,
  deleteProductService,
  updateProductService,
} from './src/services/inventoryService.ts';
import {
  adjustSaleFinancialService,
  createSaleService,
  recordSaleBalancePaymentService,
  refundSaleService,
} from './src/services/posService.ts';
import { createPurchaseService, paySupplierBalanceService } from './src/services/purchasingService.ts';
import {
  collectWaiterPaymentService,
  getWaiterAccountabilityService,
  issueWaiterOrderService,
  payWaiterItemsService,
  returnWaiterOrderItemsService,
  settleAllWaiterOrdersService,
} from './src/services/waiterService.ts';
import { seedSampleDataService } from './src/services/seedService.ts';
import { listAuthorizedDevices, registerOrCheckDevice, setDeviceStatus } from './src/services/deviceAuthorization.ts';
import type { DivisionScope, UserRole } from './src/types/pos.ts';
import { toCsv, toNum } from './src/utils/money.ts';
import {
  generateOpaqueToken,
  hashPassword,
  hashToken,
  verifyPassword,
} from './src/utils/security.ts';

const SESSION_TTL_MS = 24 * 60 * 60 * 1000;

function clientIp(req: Request): string {
  return (req.headers['x-forwarded-for'] || req.socket.remoteAddress || '')
    .toString()
    .split(',')[0]
    .trim();
}

function parseScope(raw: unknown): DivisionScope {
  const s = String(raw || 'A').toUpperCase();
  if (s === 'B') return 'B';
  if (s === 'CONSOLIDATED') return 'CONSOLIDATED';
  return 'A';
}

function parseOptionalInt(raw: unknown): number | undefined {
  if (raw === undefined || raw === null || raw === '' || raw === 'all') return undefined;
  const n = Number(raw);
  return Number.isInteger(n) && n > 0 ? n : undefined;
}

function safeAdminPayload(admin: {
  id: number;
  username: string;
  full_name: string;
  email: string;
  role: UserRole;
  active?: boolean;
  created_at?: string;
  last_login_at: string | null;
}) {
  return {
    id: admin.id,
    username: admin.username,
    full_name: admin.full_name,
    email: admin.email,
    role: admin.role || 'admin',
    active: admin.active ?? true,
    created_at: admin.created_at,
    last_login_at: admin.last_login_at,
  };
}

export async function createServerApp() {
  await initDatabase();
  if (process.env.DISABLE_SAMPLE_SEED !== 'true') {
    const seedRes = await seedSampleDataService();
    if (seedRes.seeded) {
      console.log(seedRes.message);
    }
  }

  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '2mb' }));

  // Basic request logging in production/dev without leaking sensitive payloads
  app.use((req, res, next) => {
    const start = Date.now();
    res.on('finish', () => {
      if (req.path.startsWith('/api/')) {
        const ms = Date.now() - start;
        console.log(`${req.method} ${req.path} ${res.statusCode} ${ms}ms`);
      }
    });
    next();
  });

  // Health & Database connectivity check
  app.get('/api/health', async (_req, res) => {
    const db = await getStore().healthCheck();
    res.status(db.connected ? 200 : 503).json({
      status: db.connected ? 'ok' : 'degraded',
      service: 'GALAXY INN POS',
      database: db,
      timestamp: new Date().toISOString(),
    });
  });

  // --- AUTHENTICATION ---
  app.get('/api/auth/status', async (req, res) => {
    try {
      const store = getStore();
      const rawToken = extractRawSessionToken(req);
      const data = await store.read(async (tx) => {
        const adminCount = await tx.countAdministrators();
        let admin = null;
        if (rawToken) {
          const hash = hashToken(rawToken, getSessionSecret());
          const sess = await tx.getSessionByTokenHash(hash);
          if (sess) {
            const found = await tx.getAdministratorById(sess.administrator_id);
            if (found && found.active) admin = safeAdminPayload(found);
          }
        }
        const settings = await tx.getSettings();
        const divisions = await tx.listDivisions();
        return {
          needsSetup: adminCount === 0,
          authenticated: Boolean(admin),
          admin,
          settings,
          divisions,
        };
      });
      res.json(data);
    } catch (err) {
      console.error('Auth status error:', err);
      res.status(500).json({ error: 'Failed to check authentication status.' });
    }
  });

  // Initial administrator creation is intentionally performed directly in the database.
  // Public first-run account creation is disabled.

  app.post('/api/auth/login', loginRateLimiter(12), async (req, res) => {
    try {
      const username = String(
        req.body?.username || req.body?.email || req.body?.identifier || '',
      ).trim();
      const password = String(req.body?.password || '');
      const portal = req.body?.portal === 'cashier' ? 'cashier' : req.body?.portal === 'admin' ? 'admin' : null;
      const deviceToken = String(req.body?.device_token || '');
      const deviceName = String(req.body?.device_name || 'Unknown device');
      if (!/^[a-f0-9]{64,128}$/i.test(deviceToken)) {
        res.status(400).json({ error: 'This device cannot be identified. Refresh the page and try again.' });
        return;
      }

      if (!username || !password) {
        res.status(400).json({ error: 'Email/username and password are required.' });
        return;
      }

      const rawToken = generateOpaqueToken();
      const tokenHash = hashToken(rawToken, getSessionSecret());
      const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();

      const admin = await getStore().withTransaction(async (tx) => {
        // getAdministratorByUsername matches both username and email.
        const found = await tx.getAdministratorByUsername(username);
        if (!found || !found.active) {
          throw new Error('INVALID_CREDENTIALS');
        }
        if (found.role === 'admin') {
          throw new Error('ADMIN_USE_SUPABASE_AUTH');
        }
        const valid = await verifyPassword(password, found.password_hash);
        if (!valid) {
          await tx.insertAuditLog({
            administrator_id: found.id,
            actor_name: found.username,
            division_id: null,
            action: 'ADMIN_LOGIN_FAILED',
            entity_type: 'administrator',
            entity_id: found.id,
            details: { username },
            ip_address: clientIp(req),
          });
          throw new Error('INVALID_CREDENTIALS');
        }
        if (portal === 'cashier' && found.role !== 'cashier') {
          throw new Error('PORTAL_CASHIER_ONLY');
        }
        // Cashier accounts do not use the administrator device-approval workflow.
        await tx.updateAdministratorLogin(found.id);
        await tx.createSession({
          administrator_id: found.id,
          token_hash: tokenHash,
          expires_at: expiresAt,
        });
        await tx.insertAuditLog({
          administrator_id: found.id,
          actor_name: found.full_name,
          division_id: null,
          action: found.role === 'cashier' ? 'CASHIER_LOGIN' : 'ADMIN_LOGIN',
          entity_type: 'administrator',
          entity_id: found.id,
          details: { username: found.username, role: found.role },
          ip_address: clientIp(req),
        });
        return found;
      });

      setSessionCookie(req, res, rawToken, SESSION_TTL_MS);
      res.json({ admin: safeAdminPayload(admin), token: rawToken });
    } catch (err) {
      if (err instanceof Error && err.message === 'ADMIN_USE_SUPABASE_AUTH') {
        res.status(403).json({ error: 'Administrator accounts must sign in through Supabase Authentication using their email address.' });
        return;
      }
      if (err instanceof Error && err.message === 'INVALID_CREDENTIALS') {
        res.status(401).json({ error: 'Invalid email/username or password.' });
        return;
      }
      if (err instanceof Error && err.message === 'DEVICE_PENDING') {
        res.status(403).json({ error: 'This device is awaiting administrator approval. Ask an administrator to review the Devices section.' });
        return;
      }
      if (err instanceof Error && err.message === 'DEVICE_REVOKED') {
        res.status(403).json({ error: 'Access from this device has been revoked. Contact an administrator.' });
        return;
      }
      if (err instanceof Error && err.message === 'PORTAL_CASHIER_ONLY') {
        res.status(403).json({
          error: 'This page is for Cashier sign-in only. Administrators must use Admin Sign In.',
        });
        return;
      }
      console.error('POS login error:', err);
      res.status(500).json({ error: 'Sign in failed. Please contact an administrator if the problem continues.' });
    }
  });

  // Supabase Auth login for administrator accounts created in Authentication > Users.
  // Cashier accounts continue using the existing internal account flow.
  app.post('/api/auth/supabase-login', loginRateLimiter(12), async (req, res) => {
    try {
      const email = String(req.body?.email || '').trim().toLowerCase();
      const password = String(req.body?.password || '');
      const deviceToken = String(req.body?.device_token || '');
      const deviceName = String(req.body?.device_name || 'Unknown device');
      const supabaseUrl = String(process.env.SUPABASE_URL || '').replace(/\/$/, '');
      const supabaseKey = String(process.env.SUPABASE_ANON_KEY || '');
      if (!email || !email.includes('@') || !password) {
        res.status(400).json({ error: 'Enter your Supabase Auth email and password.' }); return;
      }
      if (!supabaseUrl || !supabaseKey) {
        res.status(503).json({ error: 'Supabase Authentication is not configured on the server.' }); return;
      }
      if (!/^[a-f0-9]{64,128}$/i.test(deviceToken)) {
        res.status(400).json({ error: 'This device cannot be identified. Refresh the page and try again.' }); return;
      }
      const authResponse = await fetch(`${supabaseUrl}/auth/v1/token?grant_type=password`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', apikey: supabaseKey },
        body: JSON.stringify({ email, password }),
      });
      const authPayload = await authResponse.json() as {
        access_token?: string;
        user?: { id?: string; email?: string; user_metadata?: Record<string, unknown> };
        msg?: string;
        message?: string;
      };
      if (!authResponse.ok || !authPayload.access_token || !authPayload.user?.id) {
        res.status(401).json({ error: 'Invalid email or password.' }); return;
      }

      const profile = await getStore().withTransaction(async (tx) => {
        const found = await tx.getAdministratorByUsername(email);
        if (!found || !found.active || found.role !== 'admin') throw new Error('AUTH_PROFILE_MISSING');
        const deviceStatus = await registerOrCheckDevice({
          administratorId: found.id,
          tokenHash: hashToken(deviceToken, getSessionSecret()),
          deviceName,
          userAgent: String(req.headers['user-agent'] || ''),
          ip: clientIp(req),
        });
        if (deviceStatus !== 'approved') throw new Error(deviceStatus === 'revoked' ? 'DEVICE_REVOKED' : 'DEVICE_PENDING');
        const rawToken = generateOpaqueToken();
        const expiresAt = new Date(Date.now() + SESSION_TTL_MS).toISOString();
        await tx.updateAdministratorLogin(found.id);
        await tx.createSession({
          administrator_id: found.id,
          token_hash: hashToken(rawToken, getSessionSecret()),
          expires_at: expiresAt,
        });
        await tx.insertAuditLog({
          administrator_id: found.id, actor_name: found.full_name, division_id: null,
          action: 'ADMIN_LOGIN', entity_type: 'administrator', entity_id: found.id,
          details: { email, auth_provider: 'supabase' }, ip_address: clientIp(req),
        });
        return { admin: found, rawToken };
      });
      setSessionCookie(req, res, profile.rawToken, SESSION_TTL_MS);
      res.json({ admin: safeAdminPayload(profile.admin), token: profile.rawToken });
    } catch (err) {
      if (err instanceof Error && err.message === 'DEVICE_PENDING') {
        res.status(403).json({ error: 'This device is awaiting administrator approval. Ask an administrator to review Device Access.' }); return;
      }
      if (err instanceof Error && err.message === 'DEVICE_REVOKED') {
        res.status(403).json({ error: 'Access from this device has been revoked. Contact an administrator.' }); return;
      }
      if (err instanceof Error && err.message === 'AUTH_PROFILE_MISSING') {
        res.status(403).json({ error: 'This Supabase Auth user has no administrator profile. Confirm the Auth-to-POS account sync is installed.' }); return;
      }
      console.error('Supabase Auth login error:', err);
      res.status(500).json({ error: 'Supabase sign in failed.' });
    }
  });

  app.post('/api/auth/logout', async (req, res) => {
    try {
      const rawToken = extractRawSessionToken(req);
      if (rawToken) {
        const tokenHash = hashToken(rawToken, getSessionSecret());
        await getStore().withTransaction(async (tx) => {
          await tx.deleteSessionByTokenHash(tokenHash);
        });
      }
      clearSessionCookie(req, res);
      res.json({ ok: true });
    } catch {
      clearSessionCookie(req, res);
      res.json({ ok: true });
    }
  });

  app.post('/api/auth/change-password', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const currentPassword = String(req.body?.current_password || '');
      const newPassword = String(req.body?.new_password || '');
      if (newPassword.length < 6) {
        res.status(400).json({ error: 'New password must be at least 6 characters.' });
        return;
      }
      const admin = req.admin!;
      const valid = await verifyPassword(currentPassword, admin.password_hash);
      if (!valid) {
        res.status(400).json({ error: 'Current password is incorrect.' });
        return;
      }
      const newHash = await hashPassword(newPassword);
      await getStore().withTransaction(async (tx) => {
        await tx.updateAdministratorPassword(admin.id, newHash);
        await tx.insertAuditLog({
          administrator_id: admin.id,
          actor_name: admin.full_name,
          division_id: null,
          action: 'ADMIN_PASSWORD_CHANGED',
          entity_type: 'administrator',
          entity_id: admin.id,
          details: {},
          ip_address: clientIp(req),
        });
      });
      res.json({ ok: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update password.' });
    }
  });

  // --- AUTHORIZED DEVICES ---
  app.get('/api/admin/devices', requireAdminAuth, requireAdminOnly, async (_req, res) => {
    try { res.json({ devices: await listAuthorizedDevices() }); }
    catch (err) { res.status(500).json({ error: 'Could not load authorized devices.' }); }
  });

  app.post('/api/admin/devices/:id/approve', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1) { res.status(400).json({ error: 'Invalid device.' }); return; }
      const changed = await setDeviceStatus(id, 'approved', req.admin!.id);
      if (!changed) { res.status(404).json({ error: 'Device not found or already revoked.' }); return; }
      // Approval must not be reported as failed merely because audit logging is temporarily unavailable.
      try {
        await getStore().withTransaction(tx => tx.insertAuditLog({
          administrator_id: req.admin!.id, actor_name: req.admin!.full_name, division_id: null,
          action: 'DEVICE_ACCESS_APPROVED', entity_type: 'authorized_device', entity_id: id,
          details: {}, ip_address: clientIp(req),
        }));
      } catch (auditError) {
        console.error('Device approved, but audit logging failed:', auditError);
      }
      res.json({ ok: true, status: 'approved' });
    } catch (error) {
      console.error('Could not approve device:', error);
      res.status(500).json({ error: 'Could not approve device. Please refresh and check its current status.' });
    }
  });

  app.post('/api/admin/devices/:id/deny', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const id = Number(req.params.id);
      if (!Number.isInteger(id) || id < 1) { res.status(400).json({ error: 'Invalid device.' }); return; }
      const changed = await setDeviceStatus(id, 'revoked', req.admin!.id);
      if (!changed) { res.status(404).json({ error: 'Device not found or already revoked.' }); return; }
      await getStore().withTransaction(tx => tx.insertAuditLog({
        administrator_id: req.admin!.id, actor_name: req.admin!.full_name, division_id: null,
        action: 'DEVICE_ACCESS_DENIED', entity_type: 'authorized_device', entity_id: id,
        details: {}, ip_address: clientIp(req),
      }));
      res.json({ ok: true });
    } catch { res.status(500).json({ error: 'Could not deny device.' }); }
  });

  // --- CASHIER ACCOUNTS (Admin Managed) ---
  app.get('/api/cashiers', requireAdminAuth, requireAdminOnly, async (_req, res) => {
    const users = await getStore().read((tx) => tx.listUsers());
    res.json({
      cashiers: users.filter((u) => u.role === 'cashier').map(safeAdminPayload),
    });
  });

  app.post('/api/cashiers', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const fullName = String(req.body?.full_name || '').trim();
      const email = String(req.body?.email || '').trim().toLowerCase();
      const explicitUsername = String(req.body?.username || '').trim().toLowerCase();
      const baseUsername = (explicitUsername || email.split('@')[0] || '').replace(/[^a-z0-9._-]/g, '');
      const password = String(req.body?.password || '');

      if (!fullName) {
        res.status(400).json({ error: 'Cashier full name is required.' });
        return;
      }
      if (!email || !email.includes('@')) {
        res.status(400).json({ error: 'A valid cashier email address is required.' });
        return;
      }
      if (baseUsername.length < 2) {
        res.status(400).json({ error: 'Username must be at least 2 characters.' });
        return;
      }
      if (password.length < 6) {
        res.status(400).json({ error: 'Cashier password must be at least 6 characters.' });
        return;
      }

      const passwordHash = await hashPassword(password);
      const created = await getStore().withTransaction(async (tx) => {
        const existingUsers = await tx.listUsers();
        if (existingUsers.some((u) => u.email.toLowerCase() === email)) {
          throw new Error('A staff account with this email address already exists.');
        }

        let finalUsername = baseUsername;
        if (explicitUsername) {
          if (existingUsers.some((u) => u.username.toLowerCase() === finalUsername)) {
            throw new Error(`Username "${finalUsername}" is already taken.`);
          }
        } else {
          let suffix = 2;
          while (existingUsers.some((u) => u.username.toLowerCase() === finalUsername)) {
            finalUsername = `${baseUsername}${suffix}`;
            suffix += 1;
          }
        }

        const user = await tx.createAdministrator({
          username: finalUsername,
          full_name: fullName,
          email,
          role: 'cashier',
          password_hash: passwordHash,
        });
        await tx.insertAuditLog({
          administrator_id: req.admin!.id,
          actor_name: req.admin!.full_name,
          division_id: null,
          action: 'CASHIER_CREATED',
          entity_type: 'administrator',
          entity_id: user.id,
          details: { full_name: fullName, email, username: finalUsername },
          ip_address: clientIp(req),
        });
        return user;
      });

      res.status(201).json({ cashier: safeAdminPayload(created) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create cashier account.' });
    }
  });

  app.put('/api/cashiers/:id', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const newPassword = req.body?.password ? String(req.body.password) : undefined;
      if (newPassword !== undefined && newPassword.length < 6) {
        res.status(400).json({ error: 'Password must be at least 6 characters.' });
        return;
      }
      const passwordHash = newPassword ? await hashPassword(newPassword) : undefined;
      const updated = await getStore().withTransaction(async (tx) => {
        const target = await tx.getAdministratorById(id);
        if (!target || target.role !== 'cashier') {
          throw new Error('Cashier account not found.');
        }
        const saved = await tx.updateUser(id, {
          full_name: req.body?.full_name ? String(req.body.full_name).trim() : undefined,
          email: req.body?.email ? String(req.body.email).trim().toLowerCase() : undefined,
          active: req.body?.active !== undefined ? Boolean(req.body.active) : undefined,
          password_hash: passwordHash,
        });
        await tx.insertAuditLog({
          administrator_id: req.admin!.id,
          actor_name: req.admin!.full_name,
          division_id: null,
          action: 'CASHIER_UPDATED',
          entity_type: 'administrator',
          entity_id: saved.id,
          details: { active: saved.active, password_reset: Boolean(passwordHash) },
          ip_address: clientIp(req),
        });
        return saved;
      });
      res.json({ cashier: safeAdminPayload(updated) });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update cashier.' });
    }
  });

  // --- DIVISIONS & SETTINGS ---
  app.get('/api/divisions', requireAdminAuth, async (_req, res) => {
    const divisions = await getStore().read((tx) => tx.listDivisions());
    res.json({ divisions });
  });

  app.put('/api/divisions/:id', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const name = String(req.body?.name || '').trim();
      const description = String(req.body?.description || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Division name is required.' });
        return;
      }
      const division = await getStore().withTransaction(async (tx) => {
        const updated = await tx.updateDivision(id, { name, description });
        await tx.insertAuditLog({
          administrator_id: req.admin!.id,
          actor_name: req.admin!.full_name,
          division_id: updated.id,
          action: 'DIVISION_RENAMED',
          entity_type: 'business_division',
          entity_id: updated.id,
          details: { code: updated.code, name, description },
          ip_address: clientIp(req),
        });
        return updated;
      });
      res.json({ division });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update division.' });
    }
  });

  app.get('/api/settings', requireAdminAuth, async (_req, res) => {
    const settings = await getStore().read((tx) => tx.getSettings());
    res.json({ settings });
  });

  app.put('/api/settings', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const taxRate = toNum(req.body?.default_tax_rate, 0);
      if (taxRate < 0 || taxRate > 100) {
        res.status(400).json({ error: 'Tax rate must be between 0 and 100.' });
        return;
      }
      const settings = await getStore().withTransaction(async (tx) => {
        const updated = await tx.updateSettings({
          business_name: req.body?.business_name ? String(req.body.business_name).trim() : undefined,
          business_address:
            req.body?.business_address !== undefined
              ? String(req.body.business_address).trim()
              : undefined,
          business_phone:
            req.body?.business_phone !== undefined
              ? String(req.body.business_phone).trim()
              : undefined,
          currency_code: req.body?.currency_code ? String(req.body.currency_code).trim() : undefined,
          currency_symbol: req.body?.currency_symbol
            ? String(req.body.currency_symbol).trim()
            : undefined,
          tax_enabled:
            req.body?.tax_enabled !== undefined ? Boolean(req.body.tax_enabled) : undefined,
          default_tax_rate:
            req.body?.default_tax_rate !== undefined ? taxRate : undefined,
          receipt_footer:
            req.body?.receipt_footer !== undefined
              ? String(req.body.receipt_footer).trim()
              : undefined,
        });
        await tx.insertAuditLog({
          administrator_id: req.admin!.id,
          actor_name: req.admin!.full_name,
          division_id: null,
          action: 'SETTINGS_UPDATED',
          entity_type: 'settings',
          entity_id: updated.id,
          details: { business_name: updated.business_name, tax_enabled: updated.tax_enabled },
          ip_address: clientIp(req),
        });
        return updated;
      });
      res.json({ settings });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update settings.' });
    }
  });

  // --- CATEGORIES ---
  app.get('/api/categories', requireAdminAuth, async (_req, res) => {
    const categories = await getStore().read((tx) => tx.listCategories());
    res.json({ categories });
  });

  app.post('/api/categories', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      const description = String(req.body?.description || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Category name is required.' });
        return;
      }
      const category = await getStore().withTransaction(async (tx) => {
        const created = await tx.createCategory({ name, description });
        await tx.insertAuditLog({
          administrator_id: req.admin!.id,
          actor_name: req.admin!.full_name,
          division_id: null,
          action: 'CATEGORY_CREATED',
          entity_type: 'category',
          entity_id: created.id,
          details: { name },
          ip_address: clientIp(req),
        });
        return created;
      });
      res.status(201).json({ category });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create category.' });
    }
  });

  app.put('/api/categories/:id', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const id = Number(req.params.id);
      const name = String(req.body?.name || '').trim();
      const description = String(req.body?.description || '').trim();
      const active = req.body?.active !== undefined ? Boolean(req.body.active) : true;
      if (!name) {
        res.status(400).json({ error: 'Category name is required.' });
        return;
      }
      const category = await getStore().withTransaction((tx) =>
        tx.updateCategory(id, { name, description, active }),
      );
      res.json({ category });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update category.' });
    }
  });

  // --- SUPPLIERS ---
  app.get('/api/suppliers', requireAdminAuth, requireAdminOnly, async (_req, res) => {
    const suppliers = await getStore().read((tx) => tx.listSuppliers());
    res.json({ suppliers });
  });

  app.post('/api/suppliers', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Supplier name is required.' });
        return;
      }
      const supplier = await getStore().withTransaction(async (tx) => {
        const created = await tx.createSupplier({
          name,
          contact_person: String(req.body?.contact_person || '').trim(),
          phone: String(req.body?.phone || '').trim(),
          email: String(req.body?.email || '').trim(),
          address: String(req.body?.address || '').trim(),
        });
        await tx.insertAuditLog({
          administrator_id: req.admin!.id,
          actor_name: req.admin!.full_name,
          division_id: null,
          action: 'SUPPLIER_CREATED',
          entity_type: 'supplier',
          entity_id: created.id,
          details: { name },
          ip_address: clientIp(req),
        });
        return created;
      });
      res.status(201).json({ supplier });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create supplier.' });
    }
  });

  app.put('/api/suppliers/:id', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const supplier = await getStore().withTransaction((tx) =>
        tx.updateSupplier(Number(req.params.id), {
          name: req.body?.name ? String(req.body.name).trim() : undefined,
          contact_person:
            req.body?.contact_person !== undefined
              ? String(req.body.contact_person).trim()
              : undefined,
          phone: req.body?.phone !== undefined ? String(req.body.phone).trim() : undefined,
          email: req.body?.email !== undefined ? String(req.body.email).trim() : undefined,
          address: req.body?.address !== undefined ? String(req.body.address).trim() : undefined,
          active: req.body?.active !== undefined ? Boolean(req.body.active) : undefined,
        }),
      );
      res.json({ supplier });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update supplier.' });
    }
  });

  // --- PRODUCTS & INVENTORY ---
  app.get('/api/products', requireAdminAuth, async (req, res) => {
    const includeInactive = req.query.includeInactive !== 'false';
    const products = await getStore().read((tx) => tx.listProducts(includeInactive));
    res.json({ products });
  });

  app.post('/api/products', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const product = await createProductService(req.body, req.admin!, clientIp(req));
      res.status(201).json({ product });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create product.' });
    }
  });

  app.put('/api/products/:id', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const product = await updateProductService(
        Number(req.params.id),
        req.body,
        req.admin!,
        clientIp(req),
      );
      res.json({ product });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update product.' });
    }
  });

  app.delete('/api/products/:id', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      await deleteProductService(Number(req.params.id), req.admin!, clientIp(req));
      res.json({ success: true });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to delete product.' });
    }
  });

  app.post('/api/products/:id/adjust-stock', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const product = await adjustProductStockService(
        {
          product_id: Number(req.params.id),
          adjustment_units: req.body?.adjustment_units,
          unit_mode: req.body?.unit_mode,
          division_id: req.body?.division_id,
          reason: req.body?.reason,
        },
        req.admin!,
        clientIp(req),
      );
      res.json({ product });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Stock adjustment failed.' });
    }
  });

  app.get('/api/inventory-movements', requireAdminAuth, requireAdminOnly, async (req, res) => {
    const movements = await getStore().read((tx) =>
      tx.listInventoryMovements({
        productId: parseOptionalInt(req.query.productId),
        divisionId: parseOptionalInt(req.query.divisionId),
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
      }),
    );
    res.json({ movements });
  });

  // --- PURCHASING ---
  app.get('/api/purchases', requireAdminAuth, requireAdminOnly, async (req, res) => {
    const purchases = await getStore().read((tx) =>
      tx.listPurchases({
        divisionId: parseOptionalInt(req.query.divisionId),
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
      }),
    );
    res.json({ purchases });
  });

  app.post('/api/purchases', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const purchase = await createPurchaseService(req.body, req.admin!, clientIp(req));
      res.status(201).json({ purchase });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Purchase failed.' });
    }
  });

  app.post('/api/purchases/:id/pay', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await paySupplierBalanceService(
        Number(req.params.id),
        req.body,
        req.admin!,
        clientIp(req),
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Supplier payment failed.' });
    }
  });

  app.get('/api/supplier-payments', requireAdminAuth, requireAdminOnly, async (req, res) => {
    const supplierPayments = await getStore().read((tx) =>
      tx.listSupplierPayments({ divisionId: parseOptionalInt(req.query.divisionId) }),
    );
    res.json({ supplierPayments });
  });

  // --- POS SALES & REFUNDS ---
  app.get('/api/sales', requireAdminAuth, async (req, res) => {
    const sales = await getStore().read((tx) =>
      tx.listSales({
        divisionId: parseOptionalInt(req.query.divisionId),
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
      }),
    );
    res.json({ sales });
  });

  app.get('/api/sales/:id', requireAdminAuth, async (req, res) => {
    const sale = await getStore().read((tx) => tx.getSaleById(Number(req.params.id)));
    if (!sale) {
      res.status(404).json({ error: 'Sale not found.' });
      return;
    }
    res.json({ sale });
  });

  app.post('/api/sales', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const sale = await createSaleService(req.body, req.admin!, clientIp(req));
      res.status(201).json({ sale });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Sale checkout failed.' });
    }
  });

  app.post('/api/sales/:id/pay', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const sale = await recordSaleBalancePaymentService(
        Number(req.params.id),
        req.body,
        req.admin!,
        clientIp(req),
      );
      res.json({ sale });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Balance payment failed.' });
    }
  });

  app.post('/api/sales/:id/refund', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const refund = await refundSaleService(
        Number(req.params.id),
        req.body,
        req.admin!,
        clientIp(req),
      );
      res.status(201).json({ refund });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Refund failed.' });
    }
  });

  app.post('/api/sales/:id/adjust', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const sale = await adjustSaleFinancialService(
        Number(req.params.id),
        req.body,
        req.admin!,
        clientIp(req),
      );
      res.json({ sale });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Adjustment failed.' });
    }
  });

  // --- STAFF & WAITERS ---
  app.get('/api/staff', requireAdminAuth, requireAdminOnly, async (_req, res) => {
    const staff = await getStore().read((tx) => tx.listStaff());
    res.json({ staff });
  });

  app.post('/api/staff', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const fullName = String(req.body?.full_name || '').trim();
      if (!fullName) {
        res.status(400).json({ error: 'Staff full name is required.' });
        return;
      }
      const member = await getStore().withTransaction(async (tx) => {
        const created = await tx.createStaff({
          full_name: fullName,
          role: String(req.body?.role || 'Staff').trim(),
          phone: String(req.body?.phone || '').trim(),
          email: String(req.body?.email || '').trim(),
        });
        await tx.insertAuditLog({
          administrator_id: req.admin!.id,
          actor_name: req.admin!.full_name,
          division_id: null,
          action: 'STAFF_CREATED',
          entity_type: 'staff',
          entity_id: created.id,
          details: { full_name: fullName, role: created.role },
          ip_address: clientIp(req),
        });
        return created;
      });
      res.status(201).json({ member });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create staff.' });
    }
  });

  app.put('/api/staff/:id', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const member = await getStore().withTransaction((tx) =>
        tx.updateStaff(Number(req.params.id), {
          full_name: req.body?.full_name ? String(req.body.full_name).trim() : undefined,
          role: req.body?.role ? String(req.body.role).trim() : undefined,
          phone: req.body?.phone !== undefined ? String(req.body.phone).trim() : undefined,
          email: req.body?.email !== undefined ? String(req.body.email).trim() : undefined,
          active: req.body?.active !== undefined ? Boolean(req.body.active) : undefined,
        }),
      );
      res.json({ member });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update staff.' });
    }
  });

  app.get('/api/waiters', requireAdminAuth, async (_req, res) => {
    const waiters = await getStore().read((tx) => tx.listWaiters());
    res.json({ waiters });
  });

  app.post('/api/waiters', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      const code = String(req.body?.code || '').trim().toUpperCase();
      if (!name) {
        res.status(400).json({ error: 'Waiter name is required.' });
        return;
      }
      const waiter = await getStore().withTransaction(async (tx) => {
        const list = await tx.listWaiters();
        let finalCode = code;
        if (finalCode) {
          if (list.some((w) => w.code.toUpperCase() === finalCode)) {
            throw new Error(`Waiter code "${finalCode}" is already assigned.`);
          }
        } else {
          let seq = list.length + 1;
          finalCode = `W-${String(seq).padStart(3, '0')}`;
          while (list.some((w) => w.code.toUpperCase() === finalCode)) {
            seq += 1;
            finalCode = `W-${String(seq).padStart(3, '0')}`;
          }
        }
        const created = await tx.createWaiter({
          name,
          code: finalCode,
          phone: String(req.body?.phone || '').trim(),
        });
        await tx.insertAuditLog({
          administrator_id: req.admin!.id,
          actor_name: req.admin!.full_name,
          division_id: null,
          action: 'WAITER_CREATED',
          entity_type: 'waiter',
          entity_id: created.id,
          details: { name, code: finalCode },
          ip_address: clientIp(req),
        });
        return created;
      });
      res.status(201).json({ waiter });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to create waiter.' });
    }
  });

  app.put('/api/waiters/:id', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const waiter = await getStore().withTransaction((tx) =>
        tx.updateWaiter(Number(req.params.id), {
          name: req.body?.name ? String(req.body.name).trim() : undefined,
          code: req.body?.code ? String(req.body.code).trim().toUpperCase() : undefined,
          phone: req.body?.phone !== undefined ? String(req.body.phone).trim() : undefined,
          active: req.body?.active !== undefined ? Boolean(req.body.active) : undefined,
        }),
      );
      res.json({ waiter });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to update waiter.' });
    }
  });

  app.get('/api/waiter-orders', requireAdminAuth, async (req, res) => {
    const orders = await getStore().read((tx) =>
      tx.listWaiterOrders({
        divisionId: parseOptionalInt(req.query.divisionId),
        waiterId: parseOptionalInt(req.query.waiterId),
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
      }),
    );
    res.json({ orders });
  });

  app.post('/api/waiter-orders', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const order = await issueWaiterOrderService(req.body, req.admin!, clientIp(req));
      res.status(201).json({ order });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to issue waiter order.' });
    }
  });

  app.post('/api/waiter-orders/pay-items', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await payWaiterItemsService(req.body, req.admin!, clientIp(req));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Waiter drink payment failed.' });
    }
  });

  app.post('/api/waiters/:id/settle-all', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await settleAllWaiterOrdersService(
        Number(req.params.id),
        req.body,
        req.admin!,
        clientIp(req),
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Full waiter settlement failed.' });
    }
  });

  app.post('/api/waiter-orders/:id/return', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const order = await returnWaiterOrderItemsService(
        Number(req.params.id),
        req.body,
        req.admin!,
        clientIp(req),
      );
      res.json({ order });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Waiter stock return failed.' });
    }
  });

  app.post('/api/waiter-orders/:id/collect', requireAdminAuth, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await collectWaiterPaymentService(
        Number(req.params.id),
        req.body,
        req.admin!,
        clientIp(req),
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Waiter payment collection failed.' });
    }
  });

  app.get('/api/waiter-accountability', requireAdminAuth, async (req, res) => {
    const accountability = await getWaiterAccountabilityService({
      divisionId: parseOptionalInt(req.query.divisionId),
      from: req.query.from ? String(req.query.from) : undefined,
      to: req.query.to ? String(req.query.to) : undefined,
    });
    res.json({ accountability });
  });

  // --- EXPENSES ---
  app.get('/api/expense-categories', requireAdminAuth, requireAdminOnly, async (_req, res) => {
    const categories = await getStore().read((tx) => tx.listExpenseCategories());
    res.json({ categories });
  });

  app.post('/api/expense-categories', requireAdminAuth, requireAdminOnly, async (req, res) => {
    try {
      const name = String(req.body?.name || '').trim();
      if (!name) {
        res.status(400).json({ error: 'Category name is required.' });
        return;
      }
      const category = await getStore().withTransaction((tx) =>
        tx.createExpenseCategory({
          name,
          description: String(req.body?.description || '').trim(),
        }),
      );
      res.status(201).json({ category });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add category.' });
    }
  });

  app.get('/api/expenses', requireAdminAuth, requireAdminOnly, async (req, res) => {
    const expenses = await getStore().read((tx) =>
      tx.listExpenses({
        divisionId: parseOptionalInt(req.query.divisionId),
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
      }),
    );
    res.json({ expenses });
  });

  app.post('/api/expenses', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const expense = await createExpenseService(req.body, req.admin!, clientIp(req));
      res.status(201).json({ expense });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to record expense.' });
    }
  });

  // --- CASH MANAGEMENT & RECONCILIATION ---
  app.get('/api/cash/:divisionId', requireAdminAuth, requireAdminOnly, async (req, res) => {
    try {
      const state = await getCashStateService(Number(req.params.divisionId));
      res.json(state);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to fetch cash state.' });
    }
  });

  app.post('/api/cash/:divisionId/open', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const session = await openCashSessionService(
        Number(req.params.divisionId),
        req.body?.opening_balance,
        req.body?.notes || '',
        req.admin!,
        clientIp(req),
      );
      res.status(201).json({ session });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to open cash session.' });
    }
  });

  app.post('/api/cash/:divisionId/movement', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const movement = await recordCashMovementService(
        Number(req.params.divisionId),
        req.body,
        req.admin!,
        clientIp(req),
      );
      res.status(201).json({ movement });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cash movement failed.' });
    }
  });

  app.post('/api/cash/:divisionId/close', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await closeAndReconcileCashSessionService(
        Number(req.params.divisionId),
        req.body,
        req.admin!,
        clientIp(req),
      );
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Cash reconciliation failed.' });
    }
  });

  // --- DASHBOARDS & REPORTS ---
  app.get('/api/dashboard', requireAdminAuth, requireAdminOnly, async (req, res) => {
    try {
      const scope = parseScope(req.query.scope);
      const summary = await getDashboardSummaryService(scope, {
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
      });
      res.json({ summary });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to load dashboard.' });
    }
  });

  app.get('/api/reports/:type', requireAdminAuth, requireAdminOnly, async (req, res) => {
    try {
      const scope = parseScope(req.query.scope);
      const report = await generateReportService(req.params.type as ReportType, scope, {
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
      });
      res.json({ report });
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to generate report.' });
    }
  });

  app.get('/api/reports/:type/csv', requireAdminAuth, requireAdminOnly, async (req, res) => {
    try {
      const scope = parseScope(req.query.scope);
      const report = await generateReportService(req.params.type as ReportType, scope, {
        from: req.query.from ? String(req.query.from) : undefined,
        to: req.query.to ? String(req.query.to) : undefined,
      });
      const csv = toCsv(report.columns, report.rows);
      res.setHeader('Content-Type', 'text/csv; charset=utf-8');
      res.setHeader(
        'Content-Disposition',
        `attachment; filename="galaxy_inn_${req.params.type}_${scope.toLowerCase()}.csv"`,
      );
      res.send(csv);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'CSV export failed.' });
    }
  });

  // --- AUDIT LOGS ---
  app.get('/api/audit-logs', requireAdminAuth, requireAdminOnly, async (req, res) => {
    const logs = await getStore().read((tx) =>
      tx.listAuditLogs({
        divisionId: parseOptionalInt(req.query.divisionId),
        limit: parseOptionalInt(req.query.limit) ?? 200,
      }),
    );
    res.json({ logs });
  });

  // --- SAMPLE TEST DATA SEEDER ---
  app.post('/api/admin/seed-sample', requireAdminAuth, requireAdminOnly, async (req: AuthenticatedRequest, res) => {
    try {
      const result = await seedSampleDataService(req.admin!, clientIp(req));
      res.json(result);
    } catch (err) {
      res.status(400).json({ error: err instanceof Error ? err.message : 'Seeding failed.' });
    }
  });

  // API 404 & global error guard
  app.use('/api/*', (_req, res) => {
    res.status(404).json({ error: 'API endpoint not found.' });
  });

  app.use((err: unknown, _req: Request, res: Response, _next: NextFunction) => {
    console.error('Unhandled server error:', err);
    res.status(500).json({ error: 'Internal server error.' });
  });

  // Frontend serving: Vite middleware in dev, static dist/ in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexHtml = path.join(distDir, 'index.html');
      if (fs.existsSync(indexHtml)) {
        res.sendFile(indexHtml);
      } else {
        res.status(404).send('Build artifacts not found. Run npm run build.');
      }
    });
  }

  return app;
}

const isMainModule =
  process.argv[1] &&
  (process.argv[1].endsWith('server.ts') || process.argv[1].endsWith('server.mjs'));

if (isMainModule) {
  const port =
    process.env.NODE_ENV === 'production' ? Number(process.env.PORT) || 3000 : 3000;
  createServerApp()
    .then((app) => {
      app.listen(port, '0.0.0.0', () => {
        console.log(`GALAXY INN POS server listening on http://0.0.0.0:${port}`);
      });
    })
    .catch((err) => {
      console.error('Fatal startup error:', err);
      process.exit(1);
    });
}
