import { useEffect, useState } from 'react';
import {
  Code2,
  Copy,
  Download,
  FolderGit2,
  Globe,
  KeyRound,
  LogOut,
  Moon,
  Package,
  Plus,
  Shield,
  Sun,
  Trash2,
  Upload,
  User as UserIcon,
} from 'lucide-react';
import type {
  AppBuild,
  AppProject,
  AppTemplate,
  LanguageCode,
  ProjectStack,
  SubscriptionPlan,
  UserProfile,
} from '../types/app-builder.ts';
import { apiRequest, downloadBuildArtifact } from '../utils/api.ts';

interface UserDashboardProps {
  user: UserProfile;
  plans: SubscriptionPlan[];
  templates: AppTemplate[];
  themeMode: 'dark' | 'light';
  lang: LanguageCode;
  initialStack?: ProjectStack | null;
  onClearInitialStack?: () => void;
  onToggleTheme: () => void;
  onToggleLang: () => void;
  onOpenEditor: (project: AppProject) => void;
  onOpenAdmin: () => void;
  onOpenLanding: () => void;
  onUserUpdated: (updated: UserProfile) => void;
  onLogout: () => void;
}

const STACK_OPTIONS: Array<{ id: ProjectStack; label: string; descAr: string; descEn: string }> = [
  { id: 'kotlin', label: 'Kotlin', descAr: 'Android Native + Gradle 8.7', descEn: 'Android Native + Gradle 8.7' },
  { id: 'java', label: 'Java 17', descAr: 'Android SDK 34 + AppCompat', descEn: 'Android SDK 34 + AppCompat' },
  { id: 'flutter', label: 'Dart (Flutter)', descAr: 'lib/main.dart + pubspec.yaml', descEn: 'lib/main.dart + pubspec.yaml' },
  { id: 'web', label: 'HTML / CSS / JS', descAr: 'WebView + Native JS Bridge', descEn: 'WebView + Native JS Bridge' },
];

export function UserDashboard({
  user,
  plans,
  templates,
  themeMode,
  lang,
  initialStack,
  onClearInitialStack,
  onToggleTheme,
  onToggleLang,
  onOpenEditor,
  onOpenAdmin,
  onOpenLanding,
  onUserUpdated,
  onLogout,
}: UserDashboardProps) {
  const isAr = lang === 'ar';

  const [tab, setTab] = useState<'projects' | 'builds' | 'profile' | 'plans'>('projects');
  const [projectsList, setProjectsList] = useState<AppProject[]>([]);
  const [buildsList, setBuildsList] = useState<AppBuild[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Create project form
  const [showCreate, setShowCreate] = useState(Boolean(initialStack));
  const [newName, setNewName] = useState('');
  const [newStack, setNewStack] = useState<ProjectStack>(initialStack || 'kotlin');
  const [newPkg, setNewPkg] = useState(`com.appbuilder.app${Math.floor(100 + Math.random() * 899)}`);
  const [selectedTplId, setSelectedTplId] = useState<string>('');
  const [creating, setCreating] = useState(false);

  // Import ZIP modal state
  const [showImport, setShowImport] = useState(false);
  const [importName, setImportName] = useState('');
  const [importPkg, setImportPkg] = useState(`com.appbuilder.imp${Math.floor(100 + Math.random() * 899)}`);
  const [importZipBase64, setImportZipBase64] = useState('');
  const [importFileName, setImportFileName] = useState('');

  // Profile
  const [username, setUsername] = useState(user.username);
  const [currentPassword, setCurrentPassword] = useState('');
  const [newPassword, setNewPassword] = useState('');
  const [profileNotice, setProfileNotice] = useState<string | null>(null);

  const loadWorkspaceData = async () => {
    setLoading(true);
    setError(null);
    try {
      const [pRes, bRes] = await Promise.all([
        apiRequest<{ projects: AppProject[] }>('/api/projects', { requireAuth: true }),
        apiRequest<{ builds: AppBuild[] }>('/api/builds', { requireAuth: true }),
      ]);
      setProjectsList(pRes.projects);
      setBuildsList(bRes.builds);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Error loading workspace');
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadWorkspaceData();
  }, []);

  useEffect(() => {
    if (initialStack) {
      setNewStack(initialStack);
      setShowCreate(true);
      onClearInitialStack?.();
    }
  }, [initialStack]);

  const handleCreateProject = async (e: React.FormEvent) => {
    e.preventDefault();
    setCreating(true);
    setError(null);
    try {
      const res = await apiRequest<{ project: AppProject }>('/api/projects', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          name: newName.trim() || `My ${newStack.toUpperCase()} App`,
          stack: newStack,
          packageName: newPkg.trim().toLowerCase(),
          ...(selectedTplId ? { templateId: Number(selectedTplId) } : {}),
        }),
      });
      setProjectsList((prev) => [res.project, ...prev]);
      setShowCreate(false);
      setNewName('');
      onOpenEditor(res.project);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to create project');
    } finally {
      setCreating(false);
    }
  };

  const handleZipFilePick = (file: File | undefined) => {
    if (!file) return;
    setImportFileName(file.name);
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') setImportZipBase64(reader.result);
    };
    reader.readAsDataURL(file);
  };

  const handleImportZip = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!importZipBase64) return;
    setCreating(true);
    setError(null);
    try {
      const res = await apiRequest<{ project: AppProject }>('/api/projects/import-zip', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          name: importName.trim() || 'Imported App',
          packageName: importPkg.trim().toLowerCase(),
          zipBase64: importZipBase64,
        }),
      });
      setProjectsList((prev) => [res.project, ...prev]);
      setShowImport(false);
      onOpenEditor(res.project);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'ZIP import failed');
    } finally {
      setCreating(false);
    }
  };

  const handleDuplicate = async (projId: number) => {
    try {
      const res = await apiRequest<{ project: AppProject }>(`/api/projects/${projId}/duplicate`, {
        method: 'POST',
        requireAuth: true,
      });
      setProjectsList((prev) => [res.project, ...prev]);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Duplicate failed');
    }
  };

  const handleDelete = async (projId: number) => {
    try {
      await apiRequest(`/api/projects/${projId}`, { method: 'DELETE', requireAuth: true });
      setProjectsList((prev) => prev.filter((p) => p.id !== projId));
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Delete failed');
    }
  };

  const handleUpdateProfile = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice(null);
    try {
      const res = await apiRequest<{ user: UserProfile }>('/api/auth/profile', {
        method: 'PATCH',
        requireAuth: true,
        body: JSON.stringify({ username }),
      });
      onUserUpdated(res.user);
      setProfileNotice(isAr ? 'تم تحديث الاسم بنجاح.' : 'Profile updated.');
    } catch (err) {
      setProfileNotice(err instanceof Error ? err.message : 'Update failed');
    }
  };

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setProfileNotice(null);
    try {
      await apiRequest('/api/auth/change-password', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({ currentPassword, newPassword }),
      });
      setCurrentPassword('');
      setNewPassword('');
      setProfileNotice(isAr ? 'تم تحديث كلمة المرور بنجاح.' : 'Password changed.');
    } catch (err) {
      setProfileNotice(err instanceof Error ? err.message : 'Password change failed');
    }
  };

  const handleUpgradePlan = async (planId: number) => {
    try {
      const res = await apiRequest<{ ok: boolean; plan: SubscriptionPlan }>('/api/subscriptions/upgrade', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({ planId }),
      });
      onUserUpdated({ ...user, planId: res.plan.id, planNameAr: res.plan.nameAr, planSlug: res.plan.slug });
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Plan switch failed');
    }
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0D1117] text-slate-900 dark:text-slate-100">
      {/* Workspace Header */}
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <button type="button" onClick={onOpenLanding} className="flex items-center gap-2 font-extrabold text-slate-900 dark:text-white">
              <span className="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center">
                <Code2 className="w-4 h-4" />
              </span>
              <span>App Builder</span>
            </button>
          </div>

          <div className="flex items-center gap-2">
            <button type="button" onClick={onToggleTheme} className="p-2 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800">
              {themeMode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
            </button>
            <button type="button" onClick={onToggleLang} className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800">
              <Globe className="w-3.5 h-3.5" />
              <span>{isAr ? 'EN' : 'AR'}</span>
            </button>
            {user.role === 'admin' && (
              <button type="button" onClick={onOpenAdmin} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-semibold">
                <Shield className="w-3.5 h-3.5 text-emerald-400" />
                <span>{isAr ? 'الإدارة' : 'Admin'}</span>
              </button>
            )}
            <div className="hidden sm:flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-100 dark:bg-slate-900 text-xs">
              <UserIcon className="w-3.5 h-3.5 text-emerald-500" />
              <span className="font-semibold">{user.username}</span>
            </div>
            <button type="button" onClick={onLogout} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg text-xs text-red-600 dark:text-red-400 hover:bg-red-500/10">
              <LogOut className="w-3.5 h-3.5" />
              <span className="hidden sm:inline">{isAr ? 'خروج' : 'Logout'}</span>
            </button>
          </div>
        </div>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-8 space-y-6">
        {/* Sub-nav Tabs + Actions */}
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex flex-wrap gap-1.5 p-1 rounded-xl bg-white dark:bg-[#131922] border border-slate-200 dark:border-slate-800">
            {[
              { id: 'projects' as const, label: isAr ? `مشاريعي (${projectsList.length})` : `Projects (${projectsList.length})` },
              { id: 'builds' as const, label: isAr ? `البناء والتنزيلات (${buildsList.length})` : `Builds (${buildsList.length})` },
              { id: 'profile' as const, label: isAr ? 'الحساب وكلمة المرور' : 'Profile' },
              { id: 'plans' as const, label: isAr ? 'الباقة' : 'Plan' },
            ].map((item) => (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`px-3.5 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                  tab === item.id ? 'bg-emerald-600 text-white' : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                }`}
              >
                {item.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => { setShowImport((v) => !v); setShowCreate(false); }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131922] text-xs font-semibold"
            >
              <Upload className="w-4 h-4 text-emerald-500" />
              <span>{isAr ? 'استيراد ZIP' : 'Import ZIP'}</span>
            </button>
            <button
              type="button"
              onClick={() => { setShowCreate((v) => !v); setShowImport(false); }}
              data-testid="dashboard-new-project-btn"
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm"
            >
              <Plus className="w-4 h-4" />
              <span>{isAr ? 'مشروع جديد' : 'New Project'}</span>
            </button>
          </div>
        </div>

        {error && <div className="p-3.5 rounded-xl bg-red-500/10 border border-red-500/30 text-xs text-red-600 dark:text-red-400">{error}</div>}

        {/* Create Project Drawer */}
        {showCreate && (
          <form onSubmit={(e) => void handleCreateProject(e)} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] p-6 space-y-4">
            <h2 className="text-base font-bold">{isAr ? 'إنشاء مشروع برمجي جديد' : 'Create New IDE Project'}</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{isAr ? 'اسم التطبيق' : 'App Name'}</label>
                <input
                  type="text"
                  required
                  value={newName}
                  onChange={(e) => setNewName(e.target.value)}
                  placeholder={isAr ? 'مثال: متجري الذكي' : 'My Android App'}
                  data-testid="new-project-name"
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">Package Name</label>
                <input
                  dir="ltr"
                  type="text"
                  required
                  value={newPkg}
                  onChange={(e) => setNewPkg(e.target.value)}
                  data-testid="new-project-pkg"
                  className="w-full px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1">{isAr ? 'هيكل قالب (اختياري)' : 'Starter Template (Optional)'}</label>
                <select
                  value={selectedTplId}
                  onChange={(e) => {
                    setSelectedTplId(e.target.value);
                    const found = templates.find((t) => String(t.id) === e.target.value);
                    if (found) setNewStack(found.stack);
                  }}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                >
                  <option value="">{isAr ? 'مشروع فارغ بالهيكل الافتراضي' : 'Default Blank Starter'}</option>
                  {templates.map((tpl) => (
                    <option key={tpl.id} value={tpl.id}>
                      {tpl.stack.toUpperCase()} — {isAr ? tpl.titleAr : tpl.titleEn}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">{isAr ? 'اختر بيئة البرمجة' : 'Choose Programming Stack'}</label>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                {STACK_OPTIONS.map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => { setNewStack(opt.id); setSelectedTplId(''); }}
                    data-testid={`stack-option-${opt.id}`}
                    className={`p-3.5 rounded-xl border text-right transition-colors ${
                      newStack === opt.id
                        ? 'border-emerald-500 bg-emerald-500/10'
                        : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/50 hover:border-slate-400'
                    }`}
                  >
                    <p className="font-bold text-sm">{opt.label}</p>
                    <p dir="ltr" className="text-[11px] font-mono text-slate-500 mt-0.5">{isAr ? opt.descAr : opt.descEn}</p>
                  </button>
                ))}
              </div>
            </div>

            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowCreate(false)} className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button type="submit" disabled={creating} data-testid="submit-create-project" className="px-5 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold">
                {creating ? (isAr ? 'جاري الإنشاء...' : 'Creating...') : isAr ? 'إنشاء وفتح في IDE' : 'Create & Open IDE'}
              </button>
            </div>
          </form>
        )}

        {/* Import ZIP Drawer */}
        {showImport && (
          <form onSubmit={(e) => void handleImportZip(e)} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] p-6 space-y-4">
            <h2 className="text-base font-bold">{isAr ? 'استيراد كود مشروع من ملف ZIP' : 'Import Project Source from ZIP'}</h2>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <input
                type="text"
                required
                value={importName}
                onChange={(e) => setImportName(e.target.value)}
                placeholder={isAr ? 'اسم المشروع' : 'Project Name'}
                className="px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <input
                dir="ltr"
                type="text"
                required
                value={importPkg}
                onChange={(e) => setImportPkg(e.target.value)}
                className="px-3 py-2 text-sm font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
              />
              <label className="px-3 py-2 rounded-lg border border-dashed border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-xs flex items-center justify-center cursor-pointer">
                <span>{importFileName || (isAr ? 'اختر أرشيف .zip' : 'Select .zip file')}</span>
                <input type="file" accept=".zip" className="hidden" onChange={(e) => handleZipFilePick(e.target.files?.[0])} />
              </label>
            </div>
            <div className="flex justify-end gap-2">
              <button type="button" onClick={() => setShowImport(false)} className="px-4 py-2 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold">
                {isAr ? 'إلغاء' : 'Cancel'}
              </button>
              <button type="submit" disabled={creating || !importZipBase64} className="px-5 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold">
                {isAr ? 'استيراد وفتح في IDE' : 'Import & Open'}
              </button>
            </div>
          </form>
        )}

        {/* Projects List */}
        {tab === 'projects' && (
          loading ? (
            <p className="text-sm text-slate-500">{isAr ? 'جاري تحميل المشاريع...' : 'Loading projects...'}</p>
          ) : projectsList.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-300 dark:border-slate-700 p-10 text-center space-y-3">
              <FolderGit2 className="w-10 h-10 text-slate-400 mx-auto" />
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {isAr ? 'لا توجد مشاريع برمجية بعد. أنشئ مشروعك الأول واكتب الكود الآن.' : 'No projects yet. Create your first project to start coding.'}
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-5">
              {projectsList.map((proj) => (
                <div key={proj.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] p-5 flex flex-col justify-between space-y-4">
                  <div className="space-y-2">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[11px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                        {proj.stack}
                      </span>
                      <span className="text-[11px] font-mono text-slate-500">
                        v{proj.versionName} ({proj.versionCode})
                      </span>
                    </div>
                    <h3 className="text-base font-bold text-slate-900 dark:text-white truncate">{proj.name}</h3>
                    <p dir="ltr" className="text-xs font-mono text-slate-500 truncate">{proj.packageName}</p>
                    <div className="flex items-center gap-2 text-[11px] text-slate-500">
                      <span>{proj.files.length} {isAr ? 'ملف' : 'files'}</span>
                      {proj.signingSummary?.hasCustomKeystore && (
                        <span className="inline-flex items-center gap-1 text-emerald-600 dark:text-emerald-400">
                          <KeyRound className="w-3 h-3" /> Keystore
                        </span>
                      )}
                    </div>
                  </div>
                  <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => onOpenEditor(proj)}
                      className="flex-1 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors"
                    >
                      {isAr ? 'فتح في IDE' : 'Open IDE'}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDuplicate(proj.id)}
                      title={isAr ? 'نسخ' : 'Duplicate'}
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800"
                    >
                      <Copy className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleDelete(proj.id)}
                      title={isAr ? 'حذف' : 'Delete'}
                      className="p-2 rounded-lg border border-slate-200 dark:border-slate-700 text-red-500 hover:bg-red-500/10"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )
        )}

        {/* Builds List */}
        {tab === 'builds' && (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] overflow-hidden">
            {buildsList.length === 0 ? (
              <div className="p-10 text-center text-sm text-slate-500">
                <Package className="w-9 h-9 mx-auto mb-2 text-slate-400" />
                {isAr ? 'لا توجد عمليات بناء حتى الآن.' : 'No build history yet.'}
              </div>
            ) : (
              <div className="divide-y divide-slate-200 dark:divide-slate-800">
                {buildsList.map((b) => (
                  <div key={b.id} className="p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                    <div className="space-y-1">
                      <div className="flex items-center gap-2">
                        <span className="font-bold text-sm">{b.appName}</span>
                        <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-slate-100 dark:bg-slate-800">
                          {b.stack.toUpperCase()} • {b.format.toUpperCase()} ({b.buildMode})
                        </span>
                      </div>
                      <p dir="ltr" className="text-xs font-mono text-slate-500">
                        {b.packageName} • v{b.versionName} ({b.versionCode}) • {b.status}
                        {b.fileSizeBytes ? ` • ${(b.fileSizeBytes / 1024).toFixed(1)} KB` : ''}
                      </p>
                    </div>
                    {b.status === 'completed' && b.fileName && (
                      <button
                        type="button"
                        onClick={() => void downloadBuildArtifact(b.id, b.fileName || `${b.packageName}.${b.format}`)}
                        className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0"
                      >
                        <Download className="w-4 h-4" />
                        <span>{isAr ? 'تنزيل' : 'Download'}</span>
                      </button>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* Profile */}
        {tab === 'profile' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
            <form onSubmit={(e) => void handleUpdateProfile(e)} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] p-6 space-y-4">
              <h3 className="font-bold text-base">{isAr ? 'الملف الشخصي' : 'Developer Profile'}</h3>
              <div>
                <label className="block text-xs text-slate-500 mb-1">{isAr ? 'البريد الإلكتروني' : 'Email'}</label>
                <input type="text" disabled value={user.email} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-slate-900 opacity-70" />
              </div>
              <div>
                <label className="block text-xs text-slate-500 mb-1">{isAr ? 'اسم المطور' : 'Username'}</label>
                <input type="text" required value={username} onChange={(e) => setUsername(e.target.value)} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900" />
              </div>
              <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold">
                {isAr ? 'حفظ الاسم' : 'Save Profile'}
              </button>
            </form>

            <form onSubmit={(e) => void handleChangePassword(e)} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] p-6 space-y-4">
              <h3 className="font-bold text-base">{isAr ? 'تغيير كلمة المرور' : 'Change Password'}</h3>
              <input type="password" value={currentPassword} onChange={(e) => setCurrentPassword(e.target.value)} placeholder={isAr ? 'كلمة المرور الحالية' : 'Current Password'} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900" />
              <input type="password" required minLength={8} value={newPassword} onChange={(e) => setNewPassword(e.target.value)} placeholder={isAr ? 'كلمة المرور الجديدة (8+ أحرف)' : 'New Password (8+ chars)'} className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900" />
              <button type="submit" className="px-4 py-2 rounded-lg bg-slate-900 dark:bg-slate-800 text-white text-xs font-bold">
                {isAr ? 'تحديث كلمة المرور' : 'Update Password'}
              </button>
              {profileNotice && <p className="text-xs text-emerald-600 dark:text-emerald-400">{profileNotice}</p>}
            </form>
          </div>
        )}

        {/* Plans */}
        {tab === 'plans' && (
          <div className="grid grid-cols-1 md:grid-cols-3 gap-5">
            {plans.map((p) => {
              const current = p.id === user.planId;
              return (
                <div key={p.id} className={`rounded-2xl border p-6 space-y-3 ${current ? 'border-emerald-500 bg-emerald-500/5' : 'border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922]'}`}>
                  <h3 className="font-bold text-base">{isAr ? p.nameAr : p.nameEn}</h3>
                  <p className="text-2xl font-extrabold font-mono">${p.priceMonthly}<span className="text-xs font-normal text-slate-500">/mo</span></p>
                  <p className="text-xs text-slate-500">{p.descriptionAr}</p>
                  <button
                    type="button"
                    disabled={current}
                    onClick={() => void handleUpgradePlan(p.id)}
                    className="w-full py-2 rounded-lg bg-emerald-600 disabled:bg-slate-300 dark:disabled:bg-slate-800 text-white text-xs font-bold"
                  >
                    {current ? (isAr ? 'الباقة الحالية' : 'Current Plan') : isAr ? 'اختيار الباقة' : 'Switch Plan'}
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
