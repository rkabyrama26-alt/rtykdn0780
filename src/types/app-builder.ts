export type LanguageCode = 'ar' | 'en';

export type ProjectStack = 'java' | 'kotlin' | 'flutter' | 'web';

export type BuildFormat = 'apk' | 'aab' | 'source';
export type BuildMode = 'debug' | 'release';

export interface ProjectFile {
  path: string;
  content: string;
}

export interface ProjectSigningConfig {
  hasCustomKeystore: boolean;
  keystoreFileName?: string;
  keystoreAlias?: string;
  storePasswordEnc?: string;
  keyPasswordEnc?: string;
  dnCommonName?: string;
  sha256Fingerprint?: string;
  updatedAt?: string;
}

export interface IdeProjectMetadata {
  minSdk: number;
  targetSdk: number;
  compileSdk: number;
  permissions: string[];
  dependencies: string[];
  entryFile: string;
}

export interface BuildDiagnostic {
  file: string;
  line: number;
  column?: number;
  severity: 'error' | 'warning';
  message: string;
  messageAr: string;
}

export interface AppProject {
  id: number;
  userId: number;
  templateId?: number | null;
  name: string;
  stack: ProjectStack;
  packageName: string;
  versionName: string;
  versionCode: number;
  status: 'draft' | 'ready' | 'building' | 'published';
  files: ProjectFile[];
  signingSummary?: {
    hasCustomKeystore: boolean;
    keystoreFileName?: string;
    keystoreAlias?: string;
    dnCommonName?: string;
    sha256Fingerprint?: string;
  };
  appConfig: IdeProjectMetadata;
  lastSavedAt: string;
  createdAt: string;
  updatedAt: string;
}

export interface AppBuild {
  id: number;
  projectId: number;
  userId: number;
  stack: ProjectStack;
  format: BuildFormat;
  buildMode: BuildMode;
  signedWithCustomKey: boolean;
  appName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  status: 'queued' | 'compiling' | 'packaging' | 'completed' | 'failed';
  progress: number;
  fileName?: string | null;
  fileSizeBytes?: number | null;
  sha256?: string | null;
  buildLogs?: string | null;
  diagnostics?: BuildDiagnostic[];
  errorMessage?: string | null;
  createdAt: string;
  completedAt?: string | null;
}

export interface SubscriptionPlan {
  id: number;
  slug: string;
  nameAr: string;
  nameEn: string;
  descriptionAr: string;
  priceMonthly: number;
  maxProjects: number;
  maxAiGenerations: number;
  maxBuildsPerMonth: number;
  allowAabExport: boolean;
  allowCustomCode: boolean;
  isActive: boolean;
  sortOrder: number;
}

export interface UserProfile {
  id: number;
  uid?: string | null;
  email: string;
  username: string;
  avatarUrl?: string | null;
  role: 'user' | 'admin';
  status: 'active' | 'suspended';
  planId: number;
  planSlug?: string;
  planNameAr?: string;
  aiCreditsUsed: number;
  buildsThisMonth: number;
  createdAt: string;
}

export interface AppTemplate {
  id: number;
  slug: string;
  stack: ProjectStack;
  titleAr: string;
  titleEn: string;
  category: string;
  descriptionAr: string;
  previewImage: string;
  accentColor: string;
  files: ProjectFile[];
  appConfig: IdeProjectMetadata;
  isActive: boolean;
  usageCount: number;
}

export interface PlatformAd {
  id: number;
  title: string;
  placement: 'landing_banner' | 'dashboard_sidebar';
  targetUrl: string;
  badgeText: string;
  isActive: boolean;
  clicks: number;
}

export interface SupportTicket {
  id: number;
  userId?: number | null;
  name: string;
  email: string;
  subject: string;
  message: string;
  category: string;
  status: 'open' | 'in_progress' | 'resolved' | 'closed';
  adminReply?: string | null;
  createdAt: string;
  updatedAt: string;
}
