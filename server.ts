import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import express from 'express';
import dotenv from 'dotenv';
import JSZip from 'jszip';
import { and, desc, eq, sql } from 'drizzle-orm';
import { db } from './src/db/index.ts';
import {
  adminCredentials,
  ads,
  builds,
  passwordResets,
  plans,
  projects,
  supportTickets,
  templates,
  users,
} from './src/db/schema.ts';
import {
  ADMIN_BOOTSTRAP_EMAIL,
  getDefaultFreePlanId,
  hashPassword,
  optionalAuth,
  requireAdmin,
  requireAuth,
  sha256Hex,
  signSessionToken,
  verifyPassword,
  type AuthRequest,
} from './server/auth.ts';
import { ensureDatabaseSeeded } from './server/seed.ts';
import { generateProjectCodeWithAI } from './server/gemini.ts';
import {
  BUILD_OUTPUT_DIR,
  detectToolchain,
  runAndroidBuildWorker,
} from './server/build-engine.ts';
import {
  encryptSecret,
  generateKeystoreFile,
  getProjectKeystorePath,
  readKeystoreFingerprint,
} from './server/keystore.ts';
import { createStarterProjectFiles } from './src/data/project-starters.ts';
import {
  checkPlanQuota,
  detectStackFromFiles,
  normalizeIdeMetadata,
  sanitizeExternalUrl,
  sanitizeProjectFilePath,
  validatePackageName,
  validateVersionName,
} from './src/utils/builder-logic.ts';
import type {
  IdeProjectMetadata,
  ProjectFile,
  ProjectSigningConfig,
  ProjectStack,
} from './src/types/app-builder.ts';

dotenv.config();

const PORT = 3000;
const UPLOADS_DIR = path.resolve(process.cwd(), 'storage', 'uploads');

const ALLOWED_STACKS = new Set<ProjectStack>(['java', 'kotlin', 'flutter', 'web']);

function normalizeStack(raw: unknown): ProjectStack {
  if (typeof raw === 'string' && ALLOWED_STACKS.has(raw as ProjectStack)) {
    return raw as ProjectStack;
  }
  return 'kotlin';
}

function sanitizeProjectFiles(rawFiles: unknown): ProjectFile[] {
  if (!Array.isArray(rawFiles)) return [];
  const seen = new Set<string>();
  const clean: ProjectFile[] = [];
  for (const item of rawFiles) {
    if (!item || typeof item !== 'object') continue;
    const rec = item as { path?: unknown; content?: unknown };
    if (typeof rec.path !== 'string' || typeof rec.content !== 'string') continue;
    const safePath = sanitizeProjectFilePath(rec.path);
    if (!safePath || seen.has(safePath)) continue;
    seen.add(safePath);
    clean.push({
      path: safePath,
      content: rec.content.slice(0, 500_000),
    });
    if (clean.length >= 120) break;
  }
  return clean;
}

function serializeUser(u: NonNullable<AuthRequest['dbUser']>) {
  return {
    id: u.id,
    uid: u.uid,
    email: u.email,
    username: u.username,
    avatarUrl: u.avatarUrl,
    role: u.role,
    status: u.status,
    planId: u.planId,
    planSlug: u.planSlug,
    planNameAr: u.planNameAr,
    aiCreditsUsed: u.aiCreditsUsed,
    buildsThisMonth: u.buildsThisMonth,
    createdAt: u.createdAt,
  };
}

function serializeProject(p: typeof projects.$inferSelect) {
  const sc = p.signingConfig as ProjectSigningConfig | null;
  const stack = normalizeStack(p.stack);
  return {
    id: p.id,
    userId: p.userId,
    templateId: p.templateId,
    name: p.name,
    stack,
    packageName: p.packageName,
    versionName: p.versionName,
    versionCode: p.versionCode,
    status: p.status,
    files: Array.isArray(p.files) ? p.files : [],
    signingSummary: sc?.hasCustomKeystore
      ? {
          hasCustomKeystore: true,
          keystoreFileName: sc.keystoreFileName,
          keystoreAlias: sc.keystoreAlias,
          dnCommonName: sc.dnCommonName,
          sha256Fingerprint: sc.sha256Fingerprint,
        }
      : { hasCustomKeystore: false },
    appConfig: normalizeIdeMetadata(p.appConfig, stack),
    lastSavedAt: p.lastSavedAt,
    createdAt: p.createdAt,
    updatedAt: p.updatedAt,
  };
}

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '12mb' }));

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'app-builder' });
  });

  app.get('/api/system/toolchain', (_req, res) => {
    res.json({ toolchain: detectToolchain() });
  });

  app.get('/api/public/bootstrap', async (_req, res) => {
    try {
      await ensureDatabaseSeeded();
      const [activePlans, activeTemplates, activeAds] = await Promise.all([
        db.select().from(plans).where(eq(plans.isActive, true)).orderBy(plans.sortOrder),
        db
          .select()
          .from(templates)
          .where(eq(templates.isActive, true))
          .orderBy(desc(templates.usageCount), templates.id),
        db.select().from(ads).where(eq(ads.isActive, true)).orderBy(desc(ads.id)),
      ]);
      res.json({
        plans: activePlans,
        templates: activeTemplates,
        ads: activeAds,
      });
    } catch (error) {
      console.error('Bootstrap fetch failed:', error);
      res.status(500).json({ error: 'تعذر تحميل بيانات المنصة.' });
    }
  });

  app.post('/api/ads/:id/click', async (req, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      await db
        .update(ads)
        .set({ clicks: sql`${ads.clicks} + 1` })
        .where(eq(ads.id, id));
      res.json({ ok: true });
    } catch (error) {
      console.error('Ad click error:', error);
      res.status(500).json({ error: 'تعذر تحديث الإحصائية.' });
    }
  });

  app.post('/api/support', optionalAuth, async (req: AuthRequest, res) => {
    const body = req.body as {
      name?: string;
      email?: string;
      subject?: string;
      message?: string;
      category?: string;
    };
    const name = (body.name || req.dbUser?.username || '').trim();
    const email = (body.email || req.dbUser?.email || '').trim().toLowerCase();
    const subject = (body.subject || '').trim();
    const message = (body.message || '').trim();
    const category = (body.category || 'general').trim();

    if (!name || !email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || !subject || message.length < 6) {
      res.status(400).json({ error: 'يرجى تعبئة الاسم والبريد الإلكتروني الصحيح وموضوع ورسالة الدعم.' });
      return;
    }

    try {
      const created = await db
        .insert(supportTickets)
        .values({
          userId: req.dbUser?.id ?? null,
          name: name.slice(0, 120),
          email: email.slice(0, 180),
          subject: subject.slice(0, 200),
          message: message.slice(0, 4000),
          category: category.slice(0, 60),
          status: 'open',
        })
        .returning();
      res.status(201).json({ ticket: created[0] });
    } catch (error) {
      console.error('Support ticket create failed:', error);
      res.status(500).json({ error: 'تعذر إرسال تذكرة الدعم.' });
    }
  });

  // Auth: Register
  app.post('/api/auth/register', async (req, res) => {
    await ensureDatabaseSeeded();
    const body = req.body as { email?: string; username?: string; password?: string };
    const email = (body.email || '').trim().toLowerCase();
    const username = (body.username || '').trim();
    const password = body.password || '';

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'صيغة البريد الإلكتروني غير صحيحة.' });
      return;
    }
    if (username.length < 2) {
      res.status(400).json({ error: 'اسم المستخدم يجب أن لا يقل عن حرفين.' });
      return;
    }
    if (password.length < 8) {
      res.status(400).json({ error: 'كلمة المرور يجب أن تكون 8 أحرف على الأقل.' });
      return;
    }

    try {
      const existing = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (existing.length > 0) {
        res.status(409).json({ error: 'هذا البريد الإلكتروني مسجل مسبقاً.' });
        return;
      }

      const freePlanId = await getDefaultFreePlanId();
      const inserted = await db
        .insert(users)
        .values({
          email,
          username: username.slice(0, 80),
          passwordHash: hashPassword(password),
          avatarUrl: '/src/assets/images/avatar_founder_default_1797503942861.jpg',
          role: 'user',
          status: 'active',
          planId: freePlanId,
        })
        .returning();

      const planRows = await db.select().from(plans).where(eq(plans.id, freePlanId)).limit(1);
      const user = inserted[0];
      const token = signSessionToken(user.id, user.email);
      res.status(201).json({
        token,
        user: {
          id: user.id,
          uid: user.uid,
          email: user.email,
          username: user.username,
          avatarUrl: user.avatarUrl,
          role: user.role,
          status: user.status,
          planId: user.planId,
          planSlug: planRows[0]?.slug || 'free',
          planNameAr: planRows[0]?.nameAr || 'باقة المطورين المجانية',
          aiCreditsUsed: user.aiCreditsUsed,
          buildsThisMonth: user.buildsThisMonth,
          createdAt: user.createdAt,
        },
      });
    } catch (error) {
      console.error('Register failed:', error);
      res.status(500).json({ error: 'تعذر إنشاء الحساب.' });
    }
  });

  // Auth: Login
  app.post('/api/auth/login', async (req, res) => {
    await ensureDatabaseSeeded();
    const body = req.body as { email?: string; password?: string };
    const email = (body.email || '').trim().toLowerCase();
    const password = body.password || '';

    if (!email || !password) {
      res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني وكلمة المرور.' });
      return;
    }

    try {
      const rows = await db
        .select({ user: users, plan: plans })
        .from(users)
        .innerJoin(plans, eq(users.planId, plans.id))
        .where(eq(users.email, email))
        .limit(1);

      if (rows.length === 0 || !rows[0].user.passwordHash) {
        res.status(401).json({ error: 'بيانات الدخول غير صحيحة.' });
        return;
      }

      const { user, plan } = rows[0];
      if (!user.passwordHash || !verifyPassword(password, user.passwordHash)) {
        res.status(401).json({ error: 'بيانات الدخول غير صحيحة.' });
        return;
      }
      if (user.status === 'suspended') {
        res.status(403).json({ error: 'تم إيقاف هذا الحساب. تواصل مع الدعم الفني.' });
        return;
      }

      const token = signSessionToken(user.id, user.email);
      res.json({
        token,
        user: {
          id: user.id,
          uid: user.uid,
          email: user.email,
          username: user.username,
          avatarUrl: user.avatarUrl,
          role: user.role,
          status: user.status,
          planId: user.planId,
          planSlug: plan.slug,
          planNameAr: plan.nameAr,
          aiCreditsUsed: user.aiCreditsUsed,
          buildsThisMonth: user.buildsThisMonth,
          createdAt: user.createdAt,
        },
      });
    } catch (error) {
      console.error('Login failed:', error);
      res.status(500).json({ error: 'حدث خطأ أثناء تسجيل الدخول.' });
    }
  });

  app.post('/api/auth/google', requireAuth, async (req: AuthRequest, res) => {
    res.json({ user: serializeUser(req.dbUser!) });
  });

  app.get('/api/auth/me', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    res.json({
      user: serializeUser(u),
      planLimits: {
        maxProjects: u.maxProjects,
        maxAiGenerations: u.maxAiGenerations,
        maxBuildsPerMonth: u.maxBuildsPerMonth,
        allowAabExport: u.allowAabExport,
        allowCustomCode: u.allowCustomCode,
      },
    });
  });

  app.patch('/api/auth/profile', requireAuth, async (req: AuthRequest, res) => {
    const body = req.body as { username?: string; avatarUrl?: string };
    const username = (body.username || '').trim();
    if (username && username.length < 2) {
      res.status(400).json({ error: 'اسم المستخدم قصير جداً.' });
      return;
    }
    const safeAvatar = body.avatarUrl ? sanitizeExternalUrl(body.avatarUrl) : undefined;
    try {
      const updated = await db
        .update(users)
        .set({
          ...(username ? { username: username.slice(0, 80) } : {}),
          ...(safeAvatar && safeAvatar !== '#' ? { avatarUrl: safeAvatar } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, req.dbUser!.id))
        .returning();

      res.json({
        user: {
          ...serializeUser(req.dbUser!),
          username: updated[0].username,
          avatarUrl: updated[0].avatarUrl,
        },
      });
    } catch (error) {
      console.error('Profile update failed:', error);
      res.status(500).json({ error: 'تعذر تحديث الملف الشخصي.' });
    }
  });

  app.post('/api/auth/change-password', requireAuth, async (req: AuthRequest, res) => {
    const body = req.body as { currentPassword?: string; newPassword?: string };
    const newPassword = body.newPassword || '';
    if (newPassword.length < 8) {
      res.status(400).json({ error: 'كلمة المرور الجديدة يجب أن تكون 8 أحرف على الأقل.' });
      return;
    }
    try {
      const rows = await db.select().from(users).where(eq(users.id, req.dbUser!.id)).limit(1);
      if (rows[0]?.passwordHash) {
        if (!body.currentPassword || !verifyPassword(body.currentPassword, rows[0].passwordHash)) {
          res.status(401).json({ error: 'كلمة المرور الحالية غير صحيحة.' });
          return;
        }
      }
      await db
        .update(users)
        .set({ passwordHash: hashPassword(newPassword), updatedAt: new Date() })
        .where(eq(users.id, req.dbUser!.id));
      res.json({ ok: true });
    } catch (error) {
      console.error('Change password failed:', error);
      res.status(500).json({ error: 'تعذر تحديث كلمة المرور.' });
    }
  });

  app.post('/api/auth/forgot-password', async (req, res) => {
    const body = req.body as { email?: string };
    const email = (body.email || '').trim().toLowerCase();
    if (!email) {
      res.status(400).json({ error: 'يرجى إدخال البريد الإلكتروني.' });
      return;
    }
    try {
      const rows = await db.select({ id: users.id }).from(users).where(eq(users.email, email)).limit(1);
      if (rows.length > 0) {
        const rawCode = crypto.randomBytes(6).toString('hex').toUpperCase();
        const expiresAt = new Date(Date.now() + 15 * 60 * 1000);
        await db.insert(passwordResets).values({
          userId: rows[0].id,
          tokenHash: sha256Hex(rawCode),
          expiresAt,
        });
      }
      res.json({
        ok: true,
        message: 'إذا كان البريد الإلكتروني مسجلاً لدينا، تم إنشاء طلب استعادة كلمة المرور بنجاح.',
      });
    } catch (error) {
      console.error('Forgot password error:', error);
      res.status(500).json({ error: 'تعذر معالجة طلب الاستعادة.' });
    }
  });

  app.post('/api/auth/reset-password', async (req, res) => {
    const body = req.body as { email?: string; code?: string; newPassword?: string };
    const email = (body.email || '').trim().toLowerCase();
    const code = (body.code || '').trim().toUpperCase();
    const newPassword = body.newPassword || '';

    if (!email || !code || newPassword.length < 8) {
      res.status(400).json({ error: 'يرجى إدخال البريد ورمز التحقق وكلمة المرور الجديدة (8 أحرف على الأقل).' });
      return;
    }
    try {
      const userRows = await db.select().from(users).where(eq(users.email, email)).limit(1);
      if (userRows.length === 0) {
        res.status(400).json({ error: 'رمز الاستعادة غير صالح أو منتهي.' });
        return;
      }
      const tokenHash = sha256Hex(code);
      const resetRows = await db
        .select()
        .from(passwordResets)
        .where(and(eq(passwordResets.userId, userRows[0].id), eq(passwordResets.tokenHash, tokenHash)))
        .orderBy(desc(passwordResets.id))
        .limit(1);

      const rec = resetRows[0];
      if (!rec || rec.usedAt || rec.expiresAt.getTime() < Date.now()) {
        res.status(400).json({ error: 'رمز الاستعادة غير صالح أو منتهي الصلاحية.' });
        return;
      }

      await db
        .update(users)
        .set({ passwordHash: hashPassword(newPassword), updatedAt: new Date() })
        .where(eq(users.id, userRows[0].id));
      await db
        .update(passwordResets)
        .set({ usedAt: new Date() })
        .where(eq(passwordResets.id, rec.id));

      res.json({ ok: true });
    } catch (error) {
      console.error('Reset password failed:', error);
      res.status(500).json({ error: 'تعذر إعادة تعيين كلمة المرور.' });
    }
  });

  app.get('/api/auth/admin/status', async (_req, res) => {
    try {
      const existing = await db.select({ id: adminCredentials.id }).from(adminCredentials).limit(1);
      res.json({
        claimed: existing.length > 0,
        hasEnvPasscode: Boolean(process.env['ADMIN_PASSCODE']),
        bootstrapEmail: ADMIN_BOOTSTRAP_EMAIL,
      });
    } catch (error) {
      console.error('Admin status error:', error);
      res.status(500).json({ error: 'تعذر التحقق من حالة المدير.' });
    }
  });

  app.post('/api/auth/admin/claim', async (req, res) => {
    await ensureDatabaseSeeded();
    const body = req.body as { email?: string; password?: string; passcode?: string };
    const email = (body.email || ADMIN_BOOTSTRAP_EMAIL).trim().toLowerCase();
    const password = body.password || '';
    const envPasscode = process.env['ADMIN_PASSCODE'];

    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
      res.status(400).json({ error: 'صيغة البريد الإلكتروني غير صحيحة.' });
      return;
    }

    try {
      const freePlanId = await getDefaultFreePlanId();

      if (envPasscode) {
        if (!body.passcode || body.passcode !== envPasscode) {
          res.status(401).json({ error: 'رمز المدير السري غير صحيح.' });
          return;
        }
        const existingUser = await db.select().from(users).where(eq(users.email, email)).limit(1);
        let adminUserId: number;
        if (existingUser.length > 0) {
          await db
            .update(users)
            .set({ role: 'admin', status: 'active', updatedAt: new Date() })
            .where(eq(users.id, existingUser[0].id));
          adminUserId = existingUser[0].id;
        } else {
          const inserted = await db
            .insert(users)
            .values({
              email,
              username: 'مدير المنصة',
              passwordHash: password.length >= 8 ? hashPassword(password) : null,
              avatarUrl: '/src/assets/images/avatar_founder_default_1797503942861.jpg',
              role: 'admin',
              status: 'active',
              planId: freePlanId,
            })
            .returning({ id: users.id });
          adminUserId = inserted[0].id;
        }
        const token = signSessionToken(adminUserId, email);
        res.json({ token, ok: true });
        return;
      }

      if (password.length < 8) {
        res.status(400).json({ error: 'يرجى اختيار كلمة مرور للمدير لا تقل عن 8 أحرف.' });
        return;
      }

      const claimed = await db.select().from(adminCredentials).limit(1);
      if (claimed.length > 0) {
        res.status(403).json({ error: 'تم إعداد حساب المدير مسبقاً. يرجى تسجيل الدخول بالبريد وكلمة المرور.' });
        return;
      }

      const pwdHash = hashPassword(password);
      await db.insert(adminCredentials).values({
        adminEmail: email,
        passwordHash: pwdHash,
      });

      const existingUser = await db.select().from(users).where(eq(users.email, email)).limit(1);
      let adminUserId: number;
      if (existingUser.length > 0) {
        await db
          .update(users)
          .set({ role: 'admin', passwordHash: pwdHash, status: 'active', updatedAt: new Date() })
          .where(eq(users.id, existingUser[0].id));
        adminUserId = existingUser[0].id;
      } else {
        const inserted = await db
          .insert(users)
          .values({
            email,
            username: 'مدير المنصة',
            passwordHash: pwdHash,
            avatarUrl: '/src/assets/images/avatar_founder_default_1797503942861.jpg',
            role: 'admin',
            status: 'active',
            planId: freePlanId,
          })
          .returning({ id: users.id });
        adminUserId = inserted[0].id;
      }

      const token = signSessionToken(adminUserId, email);
      res.status(201).json({ token, ok: true });
    } catch (error) {
      console.error('Admin claim failed:', error);
      res.status(500).json({ error: 'تعذر إعداد حساب المدير.' });
    }
  });

  // Image Uploads
  app.post('/api/uploads', requireAuth, async (req: AuthRequest, res) => {
    const body = req.body as { filename?: string; dataUrl?: string };
    const dataUrl = body.dataUrl || '';
    const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl);
    if (!match) {
      res.status(400).json({ error: 'يُسمح فقط برفع صور بصيغة PNG أو JPG أو WebP.' });
      return;
    }

    const ext = match[1] === 'jpeg' ? 'jpg' : match[1];
    const buf = Buffer.from(match[2], 'base64');
    if (buf.length > 2 * 1024 * 1024) {
      res.status(400).json({ error: 'حجم الصورة يتجاوز الحد المسموح (2 ميجابايت).' });
      return;
    }

    try {
      await fs.mkdir(UPLOADS_DIR, { recursive: true });
      const safeName = `${req.dbUser!.id}_${crypto.randomUUID()}.${ext}`;
      const targetPath = path.resolve(UPLOADS_DIR, safeName);
      if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
        res.status(400).json({ error: 'مسار الملف غير صالح.' });
        return;
      }
      await fs.writeFile(targetPath, buf);
      res.status(201).json({ url: `/uploads/${safeName}` });
    } catch (error) {
      console.error('Upload error:', error);
      res.status(500).json({ error: 'تعذر حفظ الملف المرفوع.' });
    }
  });

  app.get('/uploads/:filename', async (req, res) => {
    const filename = path.basename(req.params.filename || '');
    if (!/^[a-zA-Z0-9_-]+\.(png|jpg|webp)$/.test(filename)) {
      res.status(400).json({ error: 'اسم ملف غير صالح.' });
      return;
    }
    const targetPath = path.resolve(UPLOADS_DIR, filename);
    if (!targetPath.startsWith(UPLOADS_DIR + path.sep)) {
      res.status(403).json({ error: 'الوصول مرفوض.' });
      return;
    }
    try {
      await fs.access(targetPath);
      res.sendFile(targetPath);
    } catch {
      res.status(404).json({ error: 'الملف غير موجود.' });
    }
  });

  // Projects CRUD
  app.get('/api/projects', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await db
        .select()
        .from(projects)
        .where(eq(projects.userId, req.dbUser!.id))
        .orderBy(desc(projects.updatedAt));
      res.json({ projects: list.map(serializeProject) });
    } catch (error) {
      console.error('List projects failed:', error);
      res.status(500).json({ error: 'تعذر جلب المشاريع.' });
    }
  });

  app.post('/api/projects', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as {
      name?: string;
      stack?: ProjectStack;
      packageName?: string;
      templateId?: number;
      files?: ProjectFile[];
      appConfig?: Partial<IdeProjectMetadata>;
    };

    try {
      const countRes = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(projects)
        .where(eq(projects.userId, u.id));
      const currentCount = countRes[0]?.count ?? 0;

      const quota = checkPlanQuota({
        plan: u,
        currentProjectsCount: currentCount,
        aiCreditsUsed: u.aiCreditsUsed,
        buildsThisMonth: u.buildsThisMonth,
        action: 'create_project',
      });
      if (!quota.allowed) {
        res.status(403).json({ error: quota.reason });
        return;
      }

      let stack = normalizeStack(body.stack);
      let templateId: number | null = null;
      let templateFiles: ProjectFile[] = [];
      let templateMeta: Partial<IdeProjectMetadata> | undefined;
      let defaultName = (body.name || '').trim();

      if (body.templateId) {
        const tplRows = await db.select().from(templates).where(eq(templates.id, body.templateId)).limit(1);
        if (tplRows.length > 0) {
          templateId = tplRows[0].id;
          stack = normalizeStack(tplRows[0].stack);
          templateFiles = sanitizeProjectFiles(tplRows[0].files);
          templateMeta = tplRows[0].appConfig;
          if (!defaultName) defaultName = tplRows[0].titleAr;
          await db
            .update(templates)
            .set({ usageCount: sql`${templates.usageCount} + 1` })
            .where(eq(templates.id, tplRows[0].id));
        }
      }

      const appName = defaultName || `تطبيق ${stack.toUpperCase()}`;
      const rawPkg = (body.packageName || `com.appbuilder.app${Date.now().toString().slice(-4)}`)
        .trim()
        .toLowerCase();
      const pkgCheck = validatePackageName(rawPkg);
      if (!pkgCheck.valid) {
        res.status(400).json({ error: pkgCheck.error });
        return;
      }

      const starter = createStarterProjectFiles({
        stack,
        appName,
        packageName: rawPkg,
        versionName: '1.0.0',
        versionCode: 1,
      });

      const bodyFiles = sanitizeProjectFiles(body.files);
      const files = bodyFiles.length > 0 ? bodyFiles : templateFiles.length > 0 ? templateFiles : starter.files;
      const appConfig = normalizeIdeMetadata(body.appConfig || templateMeta || starter.metadata, stack);

      const inserted = await db
        .insert(projects)
        .values({
          userId: u.id,
          templateId,
          name: appName.slice(0, 100),
          stack,
          packageName: rawPkg,
          versionName: '1.0.0',
          versionCode: 1,
          status: 'draft',
          files,
          signingConfig: { hasCustomKeystore: false },
          appConfig,
        })
        .returning();

      res.status(201).json({ project: serializeProject(inserted[0]) });
    } catch (error) {
      console.error('Create project failed:', error);
      res.status(500).json({ error: 'تعذر إنشاء المشروع.' });
    }
  });

  app.post('/api/projects/import-zip', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as {
      name?: string;
      packageName?: string;
      stack?: ProjectStack;
      zipBase64?: string;
    };

    if (!body.zipBase64 || typeof body.zipBase64 !== 'string') {
      res.status(400).json({ error: 'يرجى رفع ملف ZIP صالح للمشروع.' });
      return;
    }

    try {
      const countRes = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(projects)
        .where(eq(projects.userId, u.id));
      const quota = checkPlanQuota({
        plan: u,
        currentProjectsCount: countRes[0]?.count ?? 0,
        aiCreditsUsed: u.aiCreditsUsed,
        buildsThisMonth: u.buildsThisMonth,
        action: 'create_project',
      });
      if (!quota.allowed) {
        res.status(403).json({ error: quota.reason });
        return;
      }

      const rawBase64 = body.zipBase64.includes(',') ? body.zipBase64.split(',')[1] : body.zipBase64;
      const buf = Buffer.from(rawBase64, 'base64');
      if (buf.length > 8 * 1024 * 1024) {
        res.status(400).json({ error: 'حجم ملف ZIP يتجاوز الحد المسموح (8 ميجابايت).' });
        return;
      }

      const zip = await JSZip.loadAsync(buf);
      const extractedFiles: ProjectFile[] = [];
      const textExtensions = new Set([
        '.java',
        '.kt',
        '.kts',
        '.dart',
        '.html',
        '.htm',
        '.css',
        '.js',
        '.mjs',
        '.ts',
        '.xml',
        '.json',
        '.yaml',
        '.yml',
        '.gradle',
        '.properties',
        '.pro',
        '.md',
        '.txt',
      ]);

      const entries = Object.values(zip.files);
      for (const entry of entries) {
        if (entry.dir) continue;
        const safePath = sanitizeProjectFilePath(entry.name);
        if (!safePath) continue;
        const ext = path.extname(safePath).toLowerCase();
        if (!textExtensions.has(ext)) continue;
        const content = await entry.async('string');
        if (content.length > 500_000) continue;
        extractedFiles.push({ path: safePath, content });
        if (extractedFiles.length >= 120) break;
      }

      if (extractedFiles.length === 0) {
        res.status(400).json({ error: 'لم يتم العثور على ملفات برمجية نصية صالحة داخل ملف ZIP.' });
        return;
      }

      const detectedStack = body.stack ? normalizeStack(body.stack) : detectStackFromFiles(extractedFiles);
      const appName = (body.name || 'مشروع مستورد').trim().slice(0, 100);
      const pkg = (body.packageName || `com.appbuilder.imp${Date.now().toString().slice(-4)}`).trim().toLowerCase();
      const pkgCheck = validatePackageName(pkg);
      if (!pkgCheck.valid) {
        res.status(400).json({ error: pkgCheck.error });
        return;
      }

      const meta = normalizeIdeMetadata({ entryFile: extractedFiles[0].path }, detectedStack);
      const inserted = await db
        .insert(projects)
        .values({
          userId: u.id,
          name: appName,
          stack: detectedStack,
          packageName: pkg,
          versionName: '1.0.0',
          versionCode: 1,
          status: 'draft',
          files: extractedFiles,
          signingConfig: { hasCustomKeystore: false },
          appConfig: meta,
        })
        .returning();

      res.status(201).json({ project: serializeProject(inserted[0]) });
    } catch (error) {
      console.error('Import ZIP failed:', error);
      res.status(500).json({ error: 'تعذر استيراد ملف ZIP. تأكد من سلامة الأرشيف.' });
    }
  });

  app.get('/api/projects/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح لك بالوصول إلى هذا المشروع.' });
        return;
      }
      res.json({ project: serializeProject(rows[0]) });
    } catch (error) {
      console.error('Get project failed:', error);
      res.status(500).json({ error: 'تعذر جلب المشروع.' });
    }
  });

  app.get('/api/projects/:id/export-zip', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتصدير هذا المشروع.' });
        return;
      }
      const proj = rows[0];
      const zip = new JSZip();
      for (const f of Array.isArray(proj.files) ? proj.files : []) {
        const safe = sanitizeProjectFilePath(f.path);
        if (safe) zip.file(safe, f.content);
      }
      const buffer = await zip.generateAsync({ type: 'nodebuffer', compression: 'DEFLATE' });
      const fileName = `${proj.packageName}-v${proj.versionName}-source.zip`;
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', `attachment; filename="${fileName}"`);
      res.send(buffer);
    } catch (error) {
      console.error('Export zip failed:', error);
      res.status(500).json({ error: 'تعذر تصدير المشروع.' });
    }
  });

  app.patch('/api/projects/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const existing = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (existing.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (existing[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتعديل هذا المشروع.' });
        return;
      }

      const body = req.body as {
        name?: string;
        stack?: ProjectStack;
        packageName?: string;
        versionName?: string;
        versionCode?: number;
        status?: 'draft' | 'ready' | 'building' | 'published';
        files?: ProjectFile[];
        appConfig?: Partial<IdeProjectMetadata>;
      };

      const nextStack = body.stack ? normalizeStack(body.stack) : normalizeStack(existing[0].stack);
      const nextName = (body.name ?? existing[0].name).trim().slice(0, 100);
      const nextPkg = (body.packageName ?? existing[0].packageName).trim().toLowerCase();
      const nextVerName = (body.versionName ?? existing[0].versionName).trim();
      const rawVerCode = Number(body.versionCode ?? existing[0].versionCode);
      const nextVerCode = Number.isInteger(rawVerCode) && rawVerCode >= 1 ? rawVerCode : 1;

      const pkgCheck = validatePackageName(nextPkg);
      if (!pkgCheck.valid) {
        res.status(400).json({ error: pkgCheck.error });
        return;
      }
      if (!validateVersionName(nextVerName)) {
        res.status(400).json({ error: 'صيغة رقم الإصدار يجب أن تكون مثل 1.0.0' });
        return;
      }

      const nextFiles =
        body.files !== undefined ? sanitizeProjectFiles(body.files) : (existing[0].files as ProjectFile[]);
      const nextMeta = normalizeIdeMetadata(body.appConfig || existing[0].appConfig, nextStack);

      const updated = await db
        .update(projects)
        .set({
          name: nextName || existing[0].name,
          stack: nextStack,
          packageName: nextPkg,
          versionName: nextVerName,
          versionCode: nextVerCode,
          status: body.status || existing[0].status,
          files: nextFiles,
          appConfig: nextMeta,
          lastSavedAt: new Date(),
          updatedAt: new Date(),
        })
        .where(eq(projects.id, id))
        .returning();

      res.json({ project: serializeProject(updated[0]) });
    } catch (error) {
      console.error('Update project failed:', error);
      res.status(500).json({ error: 'تعذر حفظ التعديلات.' });
    }
  });

  app.post('/api/projects/:id/duplicate', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const u = req.dbUser!;
    try {
      const existing = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (existing.length === 0 || existing[0].userId !== u.id) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const countRes = await db
        .select({ count: sql<number>`count(*)::int` })
        .from(projects)
        .where(eq(projects.userId, u.id));
      const quota = checkPlanQuota({
        plan: u,
        currentProjectsCount: countRes[0]?.count ?? 0,
        aiCreditsUsed: u.aiCreditsUsed,
        buildsThisMonth: u.buildsThisMonth,
        action: 'create_project',
      });
      if (!quota.allowed) {
        res.status(403).json({ error: quota.reason });
        return;
      }

      const src = existing[0];
      const copyPkg = `${src.packageName}copy${Date.now().toString().slice(-3)}`;
      const copyName = `${src.name} (نسخة)`;
      const stack = normalizeStack(src.stack);

      const inserted = await db
        .insert(projects)
        .values({
          userId: u.id,
          templateId: src.templateId,
          name: copyName,
          stack,
          packageName: copyPkg,
          versionName: '1.0.0',
          versionCode: 1,
          status: 'draft',
          files: src.files,
          signingConfig: { hasCustomKeystore: false },
          appConfig: normalizeIdeMetadata(src.appConfig, stack),
        })
        .returning();

      res.status(201).json({ project: serializeProject(inserted[0]) });
    } catch (error) {
      console.error('Duplicate failed:', error);
      res.status(500).json({ error: 'تعذر نسخ المشروع.' });
    }
  });

  app.delete('/api/projects/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    try {
      const existing = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (existing.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (existing[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بحذف هذا المشروع.' });
        return;
      }
      const sc = existing[0].signingConfig as ProjectSigningConfig | null;
      if (sc?.keystoreFileName) {
        try {
          const ksPath = getProjectKeystorePath(id, sc.keystoreFileName);
          await fs.unlink(ksPath).catch(() => {});
        } catch {
          // ignore cleanup failure
        }
      }
      await db.delete(projects).where(eq(projects.id, id));
      res.json({ ok: true });
    } catch (error) {
      console.error('Delete project failed:', error);
      res.status(500).json({ error: 'تعذر حذف المشروع.' });
    }
  });

  // Project Keystore Signing Endpoints
  app.post('/api/projects/:id/keystore/generate', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const body = req.body as {
      alias?: string;
      storePassword?: string;
      keyPassword?: string;
      commonName?: string;
      organization?: string;
      country?: string;
    };

    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف المشروع غير صالح.' });
      return;
    }
    const alias = (body.alias || 'releasekey').trim();
    const storePassword = body.storePassword || '';
    const keyPassword = body.keyPassword || storePassword;
    const commonName = (body.commonName || 'App Builder Developer').trim();

    if (alias.length < 2 || storePassword.length < 6 || keyPassword.length < 6) {
      res.status(400).json({ error: 'يجب أن يكون اسم المفتاح (Alias) حرفين على الأقل وكلمة المرور 6 أحرف على الأقل.' });
      return;
    }

    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتعديل مفاتيح التوقيع لهذا المشروع.' });
        return;
      }

      const generated = await generateKeystoreFile({
        projectId: id,
        alias,
        storePassword,
        keyPassword,
        commonName,
        organization: body.organization,
        country: body.country,
      });

      const signingConfig: ProjectSigningConfig = {
        hasCustomKeystore: true,
        keystoreFileName: generated.fileName,
        keystoreAlias: alias.replace(/[^a-zA-Z0-9_-]/g, '') || 'releasekey',
        storePasswordEnc: encryptSecret(storePassword),
        keyPasswordEnc: encryptSecret(keyPassword),
        dnCommonName: commonName,
        sha256Fingerprint: generated.sha256Fingerprint,
        updatedAt: new Date().toISOString(),
      };

      const updated = await db
        .update(projects)
        .set({ signingConfig, updatedAt: new Date() })
        .where(eq(projects.id, id))
        .returning();

      res.status(201).json({ project: serializeProject(updated[0]) });
    } catch (error) {
      console.error('Generate keystore failed:', error);
      res.status(500).json({
        error:
          error instanceof Error
            ? `تعذر إنشاء Keystore عبر keytool: ${error.message}`
            : 'تعذر إنشاء مفتاح التوقيع.',
      });
    }
  });

  app.post('/api/projects/:id/keystore/upload', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const body = req.body as {
      fileName?: string;
      base64Data?: string;
      alias?: string;
      storePassword?: string;
      keyPassword?: string;
    };

    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف المشروع غير صالح.' });
      return;
    }
    const rawFile = (body.fileName || 'custom.keystore').trim();
    const ext = path.extname(rawFile).toLowerCase();
    if (!['.jks', '.keystore', '.p12', '.pfx'].includes(ext)) {
      res.status(400).json({ error: 'صيغة المفتاح المدعومة هي .jks أو .keystore أو .p12 أو .pfx فقط.' });
      return;
    }
    const alias = (body.alias || '').trim();
    const storePassword = body.storePassword || '';
    const keyPassword = body.keyPassword || storePassword;
    if (!alias || !storePassword || !body.base64Data) {
      res.status(400).json({ error: 'يرجى إرفاق ملف المفتاح مع Alias وكلمة المرور.' });
      return;
    }

    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتعديل مفاتيح التوقيع لهذا المشروع.' });
        return;
      }

      const rawBase64 = body.base64Data.includes(',') ? body.base64Data.split(',')[1] : body.base64Data;
      const buf = Buffer.from(rawBase64, 'base64');
      if (buf.length === 0 || buf.length > 512 * 1024) {
        res.status(400).json({ error: 'حجم ملف Keystore غير صالح (الحد الأقصى 512 KB).' });
        return;
      }

      const targetPath = getProjectKeystorePath(id, rawFile);
      await fs.writeFile(targetPath, buf);

      let fingerprint: string;
      try {
        fingerprint = await readKeystoreFingerprint(targetPath, alias, storePassword);
      } catch {
        await fs.unlink(targetPath).catch(() => {});
        res.status(400).json({ error: 'تعذر قراءة المفتاح المرفوع — تحقق من Alias وكلمة المرور.' });
        return;
      }

      const signingConfig: ProjectSigningConfig = {
        hasCustomKeystore: true,
        keystoreFileName: path.basename(rawFile).replace(/[^a-zA-Z0-9._-]/g, '_'),
        keystoreAlias: alias,
        storePasswordEnc: encryptSecret(storePassword),
        keyPasswordEnc: encryptSecret(keyPassword),
        dnCommonName: alias,
        sha256Fingerprint: fingerprint,
        updatedAt: new Date().toISOString(),
      };

      const updated = await db
        .update(projects)
        .set({ signingConfig, updatedAt: new Date() })
        .where(eq(projects.id, id))
        .returning();

      res.json({ project: serializeProject(updated[0]) });
    } catch (error) {
      console.error('Upload keystore failed:', error);
      res.status(500).json({ error: 'تعذر حفظ ملف Keystore.' });
    }
  });

  app.delete('/api/projects/:id/keystore', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    try {
      const rows = await db.select().from(projects).where(eq(projects.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح.' });
        return;
      }
      const sc = rows[0].signingConfig as ProjectSigningConfig | null;
      if (sc?.keystoreFileName) {
        const ksPath = getProjectKeystorePath(id, sc.keystoreFileName);
        await fs.unlink(ksPath).catch(() => {});
      }
      const updated = await db
        .update(projects)
        .set({ signingConfig: { hasCustomKeystore: false }, updatedAt: new Date() })
        .where(eq(projects.id, id))
        .returning();
      res.json({ project: serializeProject(updated[0]) });
    } catch (error) {
      console.error('Delete keystore failed:', error);
      res.status(500).json({ error: 'تعذر إزالة المفتاح.' });
    }
  });

  // AI Code Assistant
  app.post('/api/ai/generate-code', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as {
      prompt?: string;
      stack?: ProjectStack;
      packageName?: string;
      appName?: string;
      files?: ProjectFile[];
      language?: 'ar' | 'en';
    };

    const prompt = (body.prompt || '').trim();
    if (prompt.length < 6) {
      res.status(400).json({ error: 'يرجى كتابة وصف واضح للتعديل أو الميزة البرمجية المطلوبة.' });
      return;
    }

    const quota = checkPlanQuota({
      plan: u,
      currentProjectsCount: 0,
      aiCreditsUsed: u.aiCreditsUsed,
      buildsThisMonth: u.buildsThisMonth,
      action: 'ai_generate',
    });
    if (!quota.allowed) {
      res.status(403).json({ error: quota.reason });
      return;
    }

    try {
      const result = await generateProjectCodeWithAI({
        prompt,
        stack: normalizeStack(body.stack),
        packageName: (body.packageName || 'com.appbuilder.app').trim(),
        appName: (body.appName || 'App Builder').trim(),
        existingFiles: sanitizeProjectFiles(body.files),
        language: body.language,
      });

      await db
        .update(users)
        .set({ aiCreditsUsed: sql`${users.aiCreditsUsed} + 1` })
        .where(eq(users.id, u.id));

      res.json(result);
    } catch (error) {
      console.error('AI code assistant failed:', error);
      res.status(502).json({
        error:
          error instanceof Error
            ? `تعذر توليد الكود: ${error.message}`
            : 'تعذر الاتصال بمساعد البرمجة الذكي.',
      });
    }
  });

  // Build Queue & Artifact Downloads
  app.get('/api/builds', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await db
        .select()
        .from(builds)
        .where(eq(builds.userId, req.dbUser!.id))
        .orderBy(desc(builds.createdAt))
        .limit(50);
      res.json({ builds: list });
    } catch (error) {
      console.error('List builds failed:', error);
      res.status(500).json({ error: 'تعذر جلب سجل عمليات البناء.' });
    }
  });

  app.post('/api/builds', requireAuth, async (req: AuthRequest, res) => {
    const u = req.dbUser!;
    const body = req.body as {
      projectId?: number;
      format?: 'apk' | 'aab' | 'source';
      buildMode?: 'debug' | 'release';
    };
    const projectId = Number(body.projectId);
    const format = body.format === 'aab' || body.format === 'source' ? body.format : 'apk';
    const buildMode = body.buildMode === 'debug' ? 'debug' : 'release';

    if (!Number.isInteger(projectId) || projectId <= 0) {
      res.status(400).json({ error: 'معرّف المشروع غير صالح.' });
      return;
    }

    const action = format === 'aab' ? 'build_aab' : 'build_apk';
    if (format !== 'source') {
      const quota = checkPlanQuota({
        plan: u,
        currentProjectsCount: 0,
        aiCreditsUsed: u.aiCreditsUsed,
        buildsThisMonth: u.buildsThisMonth,
        action,
      });
      if (!quota.allowed) {
        res.status(403).json({ error: quota.reason });
        return;
      }
    }

    try {
      const projRows = await db.select().from(projects).where(eq(projects.id, projectId)).limit(1);
      if (projRows.length === 0) {
        res.status(404).json({ error: 'المشروع غير موجود.' });
        return;
      }
      const proj = projRows[0];
      if (proj.userId !== u.id && u.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح ببناء هذا المشروع.' });
        return;
      }

      const pkgCheck = validatePackageName(proj.packageName);
      if (!pkgCheck.valid) {
        res.status(400).json({ error: pkgCheck.error });
        return;
      }

      const stack = normalizeStack(proj.stack);
      const files = Array.isArray(proj.files) ? (proj.files as ProjectFile[]) : [];
      const metadata = normalizeIdeMetadata(proj.appConfig, stack);
      const signingConfig = proj.signingConfig as ProjectSigningConfig | null;

      const inserted = await db
        .insert(builds)
        .values({
          projectId: proj.id,
          userId: u.id,
          stack,
          format,
          buildMode,
          signedWithCustomKey: Boolean(signingConfig?.hasCustomKeystore),
          appName: proj.name,
          packageName: proj.packageName,
          versionName: proj.versionName,
          versionCode: proj.versionCode,
          status: 'queued',
          progress: 5,
          buildLogs: `[${new Date().toISOString()}] تم إرسال المشروع إلى طابور التجميع...`,
          diagnostics: [],
        })
        .returning();

      await db
        .update(users)
        .set({ buildsThisMonth: sql`${users.buildsThisMonth} + 1` })
        .where(eq(users.id, u.id));
      await db
        .update(projects)
        .set({ status: 'building', updatedAt: new Date() })
        .where(eq(projects.id, proj.id));

      void runAndroidBuildWorker({
        buildId: inserted[0].id,
        projectId: proj.id,
        stack,
        format,
        buildMode,
        appName: proj.name,
        packageName: proj.packageName,
        versionName: proj.versionName,
        versionCode: proj.versionCode,
        files,
        metadata,
        signingConfig,
      }).catch((err) => {
        console.error('Background build worker error:', err);
      });

      res.status(202).json({ build: inserted[0] });
    } catch (error) {
      console.error('Enqueue build failed:', error);
      res.status(500).json({ error: 'تعذر بدء عملية البناء.' });
    }
  });

  app.get('/api/builds/:id', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    try {
      const rows = await db.select().from(builds).where(eq(builds.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'عملية البناء غير موجودة.' });
        return;
      }
      if (rows[0].userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بالوصول.' });
        return;
      }
      res.json({ build: rows[0] });
    } catch (error) {
      console.error('Fetch build failed:', error);
      res.status(500).json({ error: 'تعذر جلب حالة البناء.' });
    }
  });

  app.get('/api/builds/:id/download', requireAuth, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    try {
      const rows = await db.select().from(builds).where(eq(builds.id, id)).limit(1);
      if (rows.length === 0) {
        res.status(404).json({ error: 'الملف غير موجود.' });
        return;
      }
      const b = rows[0];
      if (b.userId !== req.dbUser!.id && req.dbUser!.role !== 'admin') {
        res.status(403).json({ error: 'غير مصرح بتحميل هذا الملف.' });
        return;
      }
      if (b.status !== 'completed' || !b.fileName) {
        res.status(409).json({ error: 'الملف ليس جاهزاً للتحميل بعد.' });
        return;
      }
      const safeBase = path.basename(b.fileName);
      const targetPath = path.resolve(BUILD_OUTPUT_DIR, safeBase);
      if (!targetPath.startsWith(BUILD_OUTPUT_DIR + path.sep)) {
        res.status(403).json({ error: 'مسار الملف غير آمن.' });
        return;
      }
      await fs.access(targetPath);
      res.download(targetPath, safeBase);
    } catch (error) {
      console.error('Download build error:', error);
      res.status(404).json({ error: 'ملف الحزمة غير متوفر على الخادم.' });
    }
  });

  app.post('/api/subscriptions/upgrade', requireAuth, async (req: AuthRequest, res) => {
    const body = req.body as { planId?: number };
    const planId = Number(body.planId);
    if (!Number.isInteger(planId) || planId <= 0) {
      res.status(400).json({ error: 'باقة غير صالحة.' });
      return;
    }
    try {
      const pRows = await db
        .select()
        .from(plans)
        .where(and(eq(plans.id, planId), eq(plans.isActive, true)))
        .limit(1);
      if (pRows.length === 0) {
        res.status(404).json({ error: 'الباقة غير موجودة.' });
        return;
      }
      await db
        .update(users)
        .set({ planId: pRows[0].id, updatedAt: new Date() })
        .where(eq(users.id, req.dbUser!.id));
      res.json({ ok: true, plan: pRows[0] });
    } catch (error) {
      console.error('Upgrade plan failed:', error);
      res.status(500).json({ error: 'تعذر تحديث الباقة.' });
    }
  });

  app.get('/api/support/my', requireAuth, async (req: AuthRequest, res) => {
    try {
      const list = await db
        .select()
        .from(supportTickets)
        .where(eq(supportTickets.userId, req.dbUser!.id))
        .orderBy(desc(supportTickets.createdAt));
      res.json({ tickets: list });
    } catch (error) {
      console.error('Fetch my tickets failed:', error);
      res.status(500).json({ error: 'تعذر جلب التذاكر.' });
    }
  });

  // Admin Dashboard Routes
  app.get('/api/admin/overview', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const [uCount, pCount, bCount, tCount, openTickets] = await Promise.all([
        db.select({ c: sql<number>`count(*)::int` }).from(users),
        db.select({ c: sql<number>`count(*)::int` }).from(projects),
        db.select({ c: sql<number>`count(*)::int` }).from(builds),
        db.select({ c: sql<number>`count(*)::int` }).from(templates),
        db.select({ c: sql<number>`count(*)::int` }).from(supportTickets).where(eq(supportTickets.status, 'open')),
      ]);

      const totalMem = os.totalmem();
      const freeMem = os.freemem();
      const usedMem = totalMem - freeMem;
      const cpus = os.cpus();

      res.json({
        stats: {
          usersCount: uCount[0]?.c ?? 0,
          projectsCount: pCount[0]?.c ?? 0,
          buildsCount: bCount[0]?.c ?? 0,
          templatesCount: tCount[0]?.c ?? 0,
          openTicketsCount: openTickets[0]?.c ?? 0,
        },
        serverTelemetry: {
          platform: os.platform(),
          arch: os.arch(),
          nodeVersion: process.version,
          cpuCount: cpus.length,
          cpuModel: cpus[0]?.model || 'Server CPU',
          loadAvg1m: Number(os.loadavg()[0].toFixed(2)),
          memoryTotalMb: Math.round(totalMem / 1024 / 1024),
          memoryUsedMb: Math.round(usedMem / 1024 / 1024),
          memoryUsagePct: Math.round((usedMem / totalMem) * 100),
          processRssMb: Math.round(process.memoryUsage().rss / 1024 / 1024),
          uptimeSeconds: Math.round(process.uptime()),
        },
      });
    } catch (error) {
      console.error('Admin overview failed:', error);
      res.status(500).json({ error: 'تعذر جلب إحصائيات الإدارة.' });
    }
  });

  app.get('/api/admin/users', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const list = await db
        .select({
          id: users.id,
          email: users.email,
          username: users.username,
          avatarUrl: users.avatarUrl,
          role: users.role,
          status: users.status,
          planId: users.planId,
          planNameAr: plans.nameAr,
          aiCreditsUsed: users.aiCreditsUsed,
          buildsThisMonth: users.buildsThisMonth,
          createdAt: users.createdAt,
        })
        .from(users)
        .innerJoin(plans, eq(users.planId, plans.id))
        .orderBy(desc(users.createdAt));
      res.json({ users: list });
    } catch (error) {
      console.error('Admin users failed:', error);
      res.status(500).json({ error: 'تعذر جلب المستخدمين.' });
    }
  });

  app.patch('/api/admin/users/:id', requireAuth, requireAdmin, async (req: AuthRequest, res) => {
    const id = Number(req.params.id);
    const body = req.body as { status?: 'active' | 'suspended'; role?: 'user' | 'admin'; planId?: number };
    if (!Number.isInteger(id) || id <= 0) {
      res.status(400).json({ error: 'معرّف غير صالح.' });
      return;
    }
    if (id === req.dbUser!.id && body.status === 'suspended') {
      res.status(400).json({ error: 'لا يمكنك إيقاف حسابك الشخصي أثناء الجلسة.' });
      return;
    }
    try {
      const updated = await db
        .update(users)
        .set({
          ...(body.status === 'active' || body.status === 'suspended' ? { status: body.status } : {}),
          ...(body.role === 'user' || body.role === 'admin' ? { role: body.role } : {}),
          ...(body.planId && Number.isInteger(body.planId) ? { planId: body.planId } : {}),
          updatedAt: new Date(),
        })
        .where(eq(users.id, id))
        .returning({
          id: users.id,
          email: users.email,
          username: users.username,
          role: users.role,
          status: users.status,
          planId: users.planId,
        });
      res.json({ user: updated[0] });
    } catch (error) {
      console.error('Admin user update failed:', error);
      res.status(500).json({ error: 'تعذر تحديث المستخدم.' });
    }
  });

  app.get('/api/admin/projects', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const list = await db
        .select({
          id: projects.id,
          name: projects.name,
          stack: projects.stack,
          packageName: projects.packageName,
          versionName: projects.versionName,
          status: projects.status,
          updatedAt: projects.updatedAt,
          ownerEmail: users.email,
          ownerName: users.username,
        })
        .from(projects)
        .innerJoin(users, eq(projects.userId, users.id))
        .orderBy(desc(projects.updatedAt))
        .limit(100);
      res.json({ projects: list });
    } catch (error) {
      console.error('Admin projects failed:', error);
      res.status(500).json({ error: 'تعذر جلب المشاريع.' });
    }
  });

  app.get('/api/admin/builds', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const list = await db
        .select({
          id: builds.id,
          appName: builds.appName,
          stack: builds.stack,
          packageName: builds.packageName,
          format: builds.format,
          buildMode: builds.buildMode,
          signedWithCustomKey: builds.signedWithCustomKey,
          versionName: builds.versionName,
          status: builds.status,
          progress: builds.progress,
          fileSizeBytes: builds.fileSizeBytes,
          createdAt: builds.createdAt,
          ownerEmail: users.email,
        })
        .from(builds)
        .innerJoin(users, eq(builds.userId, users.id))
        .orderBy(desc(builds.createdAt))
        .limit(100);
      res.json({ builds: list });
    } catch (error) {
      console.error('Admin builds failed:', error);
      res.status(500).json({ error: 'تعذر جلب سجل البناء.' });
    }
  });

  app.get('/api/admin/templates', requireAuth, requireAdmin, async (_req, res) => {
    try {
      const list = await db.select().from(templates).orderBy(desc(templates.id));
      res.json({ templates: list });
    } catch {
      res.status(500).json({ error: 'تعذر جلب القوالب.' });
    }
  });

  app.post('/api/admin/templates', requireAuth, requireAdmin, async (req, res) => {
    const body = req.body as {
      stack?: ProjectStack;
      titleAr?: string;
      titleEn?: string;
      category?: string;
      descriptionAr?: string;
      accentColor?: string;
      previewImage?: string;
    };
    const titleAr = (body.titleAr || '').trim();
    const stack = normalizeStack(body.stack);
    const category = (body.category || stack).trim();
    if (!titleAr || !body.descriptionAr) {
      res.status(400).json({ error: 'يرجى إدخال اسم القالب والوصف.' });
      return;
    }
    try {
      const slug = `tpl-${Date.now()}`;
      const starter = createStarterProjectFiles({
        stack,
        appName: titleAr,
        packageName: `com.appbuilder.tpl${Date.now().toString().slice(-4)}`,
      });
      const inserted = await db
        .insert(templates)
        .values({
          slug,
          stack,
          titleAr,
          titleEn: (body.titleEn || titleAr).trim(),
          category,
          descriptionAr: body.descriptionAr.trim(),
          previewImage:
            sanitizeExternalUrl(body.previewImage) !== '#'
              ? sanitizeExternalUrl(body.previewImage)
              : '/src/assets/images/hero_najm_studio_1797503944430.jpg',
          accentColor: body.accentColor || '#10B981',
          files: starter.files,
          appConfig: starter.metadata,
          isActive: true,
        })
        .returning();
      res.status(201).json({ template: inserted[0] });
    } catch (error) {
      console.error('Admin create template failed:', error);
      res.status(500).json({ error: 'تعذر إضافة القالب.' });
    }
  });

  app.delete('/api/admin/templates/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    try {
      await db.delete(templates).where(eq(templates.id, id));
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'تعذر حذف القالب.' });
    }
  });

  app.get('/api/admin/plans', requireAuth, requireAdmin, async (_req, res) => {
    const list = await db.select().from(plans).orderBy(plans.sortOrder);
    res.json({ plans: list });
  });

  app.patch('/api/admin/plans/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const body = req.body as Partial<{
      nameAr: string;
      priceMonthly: number;
      maxProjects: number;
      maxAiGenerations: number;
      maxBuildsPerMonth: number;
      allowAabExport: boolean;
      isActive: boolean;
    }>;
    try {
      const updated = await db
        .update(plans)
        .set({
          ...(body.nameAr ? { nameAr: body.nameAr.trim() } : {}),
          ...(typeof body.priceMonthly === 'number' ? { priceMonthly: body.priceMonthly } : {}),
          ...(typeof body.maxProjects === 'number' ? { maxProjects: body.maxProjects } : {}),
          ...(typeof body.maxAiGenerations === 'number' ? { maxAiGenerations: body.maxAiGenerations } : {}),
          ...(typeof body.maxBuildsPerMonth === 'number' ? { maxBuildsPerMonth: body.maxBuildsPerMonth } : {}),
          ...(typeof body.allowAabExport === 'boolean' ? { allowAabExport: body.allowAabExport } : {}),
          ...(typeof body.isActive === 'boolean' ? { isActive: body.isActive } : {}),
        })
        .where(eq(plans.id, id))
        .returning();
      res.json({ plan: updated[0] });
    } catch {
      res.status(500).json({ error: 'تعذر تحديث الباقة.' });
    }
  });

  app.get('/api/admin/ads', requireAuth, requireAdmin, async (_req, res) => {
    const list = await db.select().from(ads).orderBy(desc(ads.id));
    res.json({ ads: list });
  });

  app.post('/api/admin/ads', requireAuth, requireAdmin, async (req, res) => {
    const body = req.body as { title?: string; placement?: string; targetUrl?: string; badgeText?: string };
    if (!body.title) {
      res.status(400).json({ error: 'عنوان الإعلان مطلوب.' });
      return;
    }
    try {
      const inserted = await db
        .insert(ads)
        .values({
          title: body.title.trim(),
          placement: body.placement || 'landing_banner',
          targetUrl: body.targetUrl?.trim() || '#pricing',
          badgeText: body.badgeText?.trim() || 'App Builder',
          isActive: true,
        })
        .returning();
      res.status(201).json({ ad: inserted[0] });
    } catch {
      res.status(500).json({ error: 'تعذر إضافة الإعلان.' });
    }
  });

  app.patch('/api/admin/ads/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const body = req.body as { isActive?: boolean; title?: string };
    try {
      const updated = await db
        .update(ads)
        .set({
          ...(typeof body.isActive === 'boolean' ? { isActive: body.isActive } : {}),
          ...(body.title ? { title: body.title.trim() } : {}),
        })
        .where(eq(ads.id, id))
        .returning();
      res.json({ ad: updated[0] });
    } catch {
      res.status(500).json({ error: 'تعذر تحديث الإعلان.' });
    }
  });

  app.delete('/api/admin/ads/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    try {
      await db.delete(ads).where(eq(ads.id, id));
      res.json({ ok: true });
    } catch {
      res.status(500).json({ error: 'تعذر حذف الإعلان.' });
    }
  });

  app.get('/api/admin/tickets', requireAuth, requireAdmin, async (_req, res) => {
    const list = await db.select().from(supportTickets).orderBy(desc(supportTickets.createdAt));
    res.json({ tickets: list });
  });

  app.patch('/api/admin/tickets/:id', requireAuth, requireAdmin, async (req, res) => {
    const id = Number(req.params.id);
    const body = req.body as { status?: string; adminReply?: string };
    try {
      const updated = await db
        .update(supportTickets)
        .set({
          ...(body.status ? { status: body.status } : {}),
          ...(typeof body.adminReply === 'string' ? { adminReply: body.adminReply.trim() } : {}),
          updatedAt: new Date(),
        })
        .where(eq(supportTickets.id, id))
        .returning();
      res.json({ ticket: updated[0] });
    } catch {
      res.status(500).json({ error: 'تعذر تحديث التذكرة.' });
    }
  });

  const isProd = process.env['NODE_ENV'] === 'production';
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
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`App Builder server listening on http://0.0.0.0:${PORT}`);
  });
}

void startServer();
