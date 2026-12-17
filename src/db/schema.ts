import {
  boolean,
  integer,
  jsonb,
  pgTable,
  serial,
  text,
  timestamp,
} from 'drizzle-orm/pg-core';
import type {
  BuildDiagnostic,
  IdeProjectMetadata,
  ProjectFile,
  ProjectSigningConfig,
} from '../types/app-builder.ts';

export const plans = pgTable('plans', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  nameAr: text('name_ar').notNull(),
  nameEn: text('name_en').notNull(),
  descriptionAr: text('description_ar').notNull(),
  priceMonthly: integer('price_monthly').notNull().default(0),
  maxProjects: integer('max_projects').notNull().default(10),
  maxAiGenerations: integer('max_ai_generations').notNull().default(20),
  maxBuildsPerMonth: integer('max_builds_per_month').notNull().default(50),
  allowAabExport: boolean('allow_aab_export').notNull().default(true),
  allowCustomCode: boolean('allow_custom_code').notNull().default(true),
  isActive: boolean('is_active').notNull().default(true),
  sortOrder: integer('sort_order').notNull().default(0),
});

export const users = pgTable('users', {
  id: serial('id').primaryKey(),
  uid: text('uid').unique(),
  email: text('email').notNull().unique(),
  username: text('username').notNull(),
  passwordHash: text('password_hash'),
  avatarUrl: text('avatar_url'),
  role: text('role').notNull().default('user'),
  status: text('status').notNull().default('active'),
  planId: integer('plan_id')
    .references(() => plans.id)
    .notNull(),
  aiCreditsUsed: integer('ai_credits_used').notNull().default(0),
  buildsThisMonth: integer('builds_this_month').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const templates = pgTable('templates', {
  id: serial('id').primaryKey(),
  slug: text('slug').notNull().unique(),
  stack: text('stack').notNull().default('kotlin'),
  titleAr: text('title_ar').notNull(),
  titleEn: text('title_en').notNull(),
  category: text('category').notNull(),
  descriptionAr: text('description_ar').notNull(),
  previewImage: text('preview_image').notNull(),
  accentColor: text('accent_color').notNull().default('#10B981'),
  files: jsonb('files').$type<ProjectFile[]>().notNull().default([]),
  appConfig: jsonb('app_config').$type<IdeProjectMetadata>().notNull(),
  isActive: boolean('is_active').notNull().default(true),
  usageCount: integer('usage_count').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const projects = pgTable('projects', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  templateId: integer('template_id').references(() => templates.id, {
    onDelete: 'set null',
  }),
  name: text('name').notNull(),
  stack: text('stack').notNull().default('kotlin'),
  packageName: text('package_name').notNull(),
  versionName: text('version_name').notNull().default('1.0.0'),
  versionCode: integer('version_code').notNull().default(1),
  status: text('status').notNull().default('draft'),
  files: jsonb('files').$type<ProjectFile[]>().notNull().default([]),
  signingConfig: jsonb('signing_config').$type<ProjectSigningConfig | null>(),
  appConfig: jsonb('app_config').$type<IdeProjectMetadata>().notNull(),
  lastSavedAt: timestamp('last_saved_at').defaultNow().notNull(),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const builds = pgTable('builds', {
  id: serial('id').primaryKey(),
  projectId: integer('project_id')
    .references(() => projects.id, { onDelete: 'cascade' })
    .notNull(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  stack: text('stack').notNull().default('kotlin'),
  format: text('format').notNull().default('apk'),
  buildMode: text('build_mode').notNull().default('release'),
  signedWithCustomKey: boolean('signed_with_custom_key').notNull().default(false),
  appName: text('app_name').notNull(),
  packageName: text('package_name').notNull(),
  versionName: text('version_name').notNull(),
  versionCode: integer('version_code').notNull(),
  status: text('status').notNull().default('queued'),
  progress: integer('progress').notNull().default(0),
  fileName: text('file_name'),
  fileSizeBytes: integer('file_size_bytes'),
  sha256: text('sha256'),
  buildLogs: text('build_logs'),
  diagnostics: jsonb('diagnostics').$type<BuildDiagnostic[]>().notNull().default([]),
  errorMessage: text('error_message'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  completedAt: timestamp('completed_at'),
});

export const ads = pgTable('ads', {
  id: serial('id').primaryKey(),
  title: text('title').notNull(),
  placement: text('placement').notNull().default('landing_banner'),
  targetUrl: text('target_url').notNull(),
  badgeText: text('badge_text').notNull().default('App Builder'),
  isActive: boolean('is_active').notNull().default(true),
  clicks: integer('clicks').notNull().default(0),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const supportTickets = pgTable('support_tickets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id').references(() => users.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  email: text('email').notNull(),
  subject: text('subject').notNull(),
  message: text('message').notNull(),
  category: text('category').notNull().default('general'),
  status: text('status').notNull().default('open'),
  adminReply: text('admin_reply'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
  updatedAt: timestamp('updated_at').defaultNow().notNull(),
});

export const passwordResets = pgTable('password_resets', {
  id: serial('id').primaryKey(),
  userId: integer('user_id')
    .references(() => users.id, { onDelete: 'cascade' })
    .notNull(),
  tokenHash: text('token_hash').notNull(),
  expiresAt: timestamp('expires_at').notNull(),
  usedAt: timestamp('used_at'),
  createdAt: timestamp('created_at').defaultNow().notNull(),
});

export const adminCredentials = pgTable('admin_credentials', {
  id: serial('id').primaryKey(),
  adminEmail: text('admin_email').notNull().unique(),
  passwordHash: text('password_hash').notNull(),
  claimedAt: timestamp('claimed_at').defaultNow().notNull(),
});
