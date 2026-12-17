import { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  FileCode2,
  FilePlus2,
  FolderTree,
  KeyRound,
  Layers,
  Loader2,
  MonitorPlay,
  Package,
  PanelLeft,
  Pencil,
  Play,
  Plus,
  RefreshCw,
  Save,
  Search,
  Settings2,
  Sparkles,
  Terminal,
  Trash2,
  AlertTriangle,
  X,
} from 'lucide-react';
import type {
  AppProject,
  BuildDiagnostic,
  IdeProjectMetadata,
  LanguageCode,
  ProjectFile,
  ProjectStack,
} from '../types/app-builder.ts';
import { apiRequest, getMemoryAuthToken } from '../utils/api.ts';
import { auth } from '../lib/firebase.ts';
import {
  injectGradleDependency,
  injectPubspecDependency,
  lintProjectFileStatic,
  parseGradleDependencies,
  parsePubspecDependencies,
  removeGradleDependency,
  removePubspecDependency,
  sanitizeProjectFilePath,
  searchProjectFiles,
} from '../utils/builder-logic.ts';
import { CodeMirrorEditor } from './CodeMirrorEditor.tsx';
import { KeystoreModal } from './KeystoreModal.tsx';
import { BuildModal } from './BuildModal.tsx';

interface IdeWorkspaceProps {
  project: AppProject;
  allowAabExport: boolean;
  lang: LanguageCode;
  themeMode: 'dark' | 'light';
  onBackToDashboard: () => void;
  onProjectSaved: (updated: AppProject) => void;
}

type RailTab = 'files' | 'search' | 'deps' | 'sdk' | 'ai';
type BottomTab = 'problems' | 'console' | 'preview';

const STACK_BADGE: Record<ProjectStack, { label: string; color: string }> = {
  kotlin: { label: 'Kotlin', color: 'bg-violet-500/15 text-violet-600 dark:text-violet-300 border-violet-500/30' },
  java: { label: 'Java', color: 'bg-amber-500/15 text-amber-700 dark:text-amber-300 border-amber-500/30' },
  flutter: { label: 'Dart / Flutter', color: 'bg-sky-500/15 text-sky-700 dark:text-sky-300 border-sky-500/30' },
  web: { label: 'HTML / CSS / JS', color: 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/30' },
};

const COMMON_PERMISSIONS = [
  { id: 'android.permission.INTERNET', labelAr: 'الإنترنت والشبكة', labelEn: 'Internet Access' },
  { id: 'android.permission.ACCESS_NETWORK_STATE', labelAr: 'حالة الاتصال', labelEn: 'Network State' },
  { id: 'android.permission.CAMERA', labelAr: 'الكاميرا', labelEn: 'Camera' },
  { id: 'android.permission.ACCESS_FINE_LOCATION', labelAr: 'الموقع الجغرافي الدقيق', labelEn: 'Fine Location' },
  { id: 'android.permission.POST_NOTIFICATIONS', labelAr: 'الإشعارات', labelEn: 'Notifications' },
  { id: 'android.permission.READ_MEDIA_IMAGES', labelAr: 'قراءة الصور', labelEn: 'Read Media Images' },
];

const GRADLE_PRESETS = [
  'androidx.appcompat:appcompat:1.7.0',
  'com.google.android.material:material:1.12.0',
  'androidx.recyclerview:recyclerview:1.3.2',
  'com.squareup.okhttp3:okhttp:4.12.0',
];

const FLUTTER_PRESETS = [
  'http: ^1.2.2',
  'shared_preferences: ^2.3.2',
  'provider: ^6.1.2',
  'url_launcher: ^6.3.0',
];

export function IdeWorkspace({
  project,
  allowAabExport,
  lang,
  themeMode,
  onBackToDashboard,
  onProjectSaved,
}: IdeWorkspaceProps) {
  const isAr = lang === 'ar';

  const [projectName, setProjectName] = useState(project.name);
  const [packageName, setPackageName] = useState(project.packageName);
  const [versionName, setVersionName] = useState(project.versionName);
  const [versionCode, setVersionCode] = useState(project.versionCode);
  const [files, setFiles] = useState<ProjectFile[]>(project.files);
  const [appConfig, setAppConfig] = useState<IdeProjectMetadata>(project.appConfig);
  const [signingSummary, setSigningSummary] = useState(project.signingSummary);

  const initialEntry =
    project.files.find((f) => f.path === project.appConfig.entryFile)?.path ||
    project.files[0]?.path ||
    '';

  const [openTabs, setOpenTabs] = useState<string[]>(initialEntry ? [initialEntry] : []);
  const [activeFilePath, setActiveFilePath] = useState<string>(initialEntry);
  const [focusLine, setFocusLine] = useState<number | null>(null);

  const [railTab, setRailTab] = useState<RailTab>('files');
  const [sidebarOpen, setSidebarOpen] = useState(() => (typeof window !== 'undefined' ? window.innerWidth >= 768 : true));
  const [bottomTab, setBottomTab] = useState<BottomTab>(project.stack === 'web' ? 'preview' : 'problems');
  const [bottomOpen, setBottomOpen] = useState(true);

  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [consoleLines, setConsoleLines] = useState<string[]>([
    `[${new Date().toLocaleTimeString()}] App Builder IDE initialized (${project.stack.toUpperCase()} • ${project.packageName})`,
  ]);

  // File operations
  const [newFileName, setNewFileName] = useState('');
  const [addingFile, setAddingFile] = useState(false);
  const [renamingPath, setRenamingPath] = useState<string | null>(null);
  const [renameTarget, setRenameTarget] = useState('');

  // Search
  const [searchQuery, setSearchQuery] = useState('');

  // Dependencies input
  const [customDep, setCustomDep] = useState('');

  // AI Code Assistant
  const [aiPrompt, setAiPrompt] = useState('');
  const [aiBusy, setAiBusy] = useState(false);
  const [aiSummary, setAiSummary] = useState<string | null>(null);

  // Modals
  const [keystoreModalOpen, setKeystoreModalOpen] = useState(false);
  const [buildModalOpen, setBuildModalOpen] = useState(false);

  const [previewKey, setPreviewKey] = useState(0);
  const autoSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const appendLog = (line: string) => {
    setConsoleLines((prev) => [...prev.slice(-80), `[${new Date().toLocaleTimeString()}] ${line}`]);
  };

  useEffect(() => {
    setProjectName(project.name);
    setPackageName(project.packageName);
    setVersionName(project.versionName);
    setVersionCode(project.versionCode);
    setFiles(project.files);
    setAppConfig(project.appConfig);
    setSigningSummary(project.signingSummary);
    const entry =
      project.files.find((f) => f.path === project.appConfig.entryFile)?.path ||
      project.files[0]?.path ||
      '';
    setOpenTabs(entry ? [entry] : []);
    setActiveFilePath(entry);
    setDirty(false);
  }, [project.id]);

  const activeFile = useMemo(
    () => files.find((f) => f.path === activeFilePath) || null,
    [files, activeFilePath],
  );

  const allDiagnostics = useMemo<BuildDiagnostic[]>(() => {
    return files.flatMap((f) => lintProjectFileStatic(f));
  }, [files]);

  const activeFileDiagnostics = useMemo(
    () => allDiagnostics.filter((d) => d.file === activeFilePath),
    [allDiagnostics, activeFilePath],
  );

  const searchResults = useMemo(
    () => (searchQuery.trim().length >= 2 ? searchProjectFiles(files, searchQuery) : []),
    [files, searchQuery],
  );

  const gradleFile = useMemo(
    () => files.find((f) => f.path === 'app/build.gradle' || f.path.endsWith('/build.gradle')),
    [files],
  );

  const pubspecFile = useMemo(
    () => files.find((f) => f.path === 'pubspec.yaml'),
    [files],
  );

  const parsedDeps = useMemo(() => {
    if (project.stack === 'flutter' && pubspecFile) {
      return parsePubspecDependencies(pubspecFile.content);
    }
    if ((project.stack === 'java' || project.stack === 'kotlin') && gradleFile) {
      return parseGradleDependencies(gradleFile.content);
    }
    return appConfig.dependencies || [];
  }, [project.stack, pubspecFile, gradleFile, appConfig.dependencies]);

  const webPreviewSrcDoc = useMemo(() => {
    if (project.stack !== 'web') return '';
    const htmlFile =
      files.find((f) => f.path === 'www/index.html') ||
      files.find((f) => f.path.endsWith('.html'));
    const cssFile =
      files.find((f) => f.path === 'www/styles.css') ||
      files.find((f) => f.path.endsWith('.css'));
    const jsFile =
      files.find((f) => f.path === 'www/app.js') ||
      files.find((f) => f.path.endsWith('.js'));

    let rawHtml = htmlFile?.content || '<html><body><h3>www/index.html not found</h3></body></html>';
    const cssBlock = cssFile ? `<style>${cssFile.content}</style>` : '';
    const bridgeShim = `<script>
      window.AppBuilderNative = window.AppBuilderNative || {
        getAppInfo: function() { return JSON.stringify({ appName: ${JSON.stringify(projectName)}, packageName: ${JSON.stringify(packageName)}, versionName: ${JSON.stringify(versionName)} }); },
        showToast: function(msg) { console.log('[Android Toast]', msg); }
      };
    </script>`;
    const jsBlock = jsFile ? `<script>${jsFile.content}</script>` : '';

    if (cssFile) {
      rawHtml = rawHtml.replace(/<link[^>]*href=["'](?:\.\/)?(?:www\/)?styles\.css["'][^>]*>/gi, '');
    }
    if (jsFile) {
      rawHtml = rawHtml.replace(/<script[^>]*src=["'](?:\.\/)?(?:www\/)?app\.js["'][^>]*>\s*<\/script>/gi, '');
    }

    if (rawHtml.includes('</head>')) {
      const withHead = rawHtml.replace('</head>', `${cssBlock}${bridgeShim}</head>`);
      return withHead.includes('</body>') ? withHead.replace('</body>', `${jsBlock}</body>`) : `${withHead}${jsBlock}`;
    }
    return `<!doctype html><html><head><meta charset="utf-8">${cssBlock}${bridgeShim}</head><body>${rawHtml}${jsBlock}</body></html>`;
  }, [project.stack, files, projectName, packageName, versionName, previewKey]);

  const saveProject = async (override?: {
    versionName?: string;
    versionCode?: number;
    files?: ProjectFile[];
    appConfig?: IdeProjectMetadata;
  }) => {
    setSaving(true);
    setStatusMessage(null);
    try {
      const res = await apiRequest<{ project: AppProject }>(`/api/projects/${project.id}`, {
        method: 'PATCH',
        requireAuth: true,
        body: JSON.stringify({
          name: projectName,
          packageName,
          versionName: override?.versionName ?? versionName,
          versionCode: override?.versionCode ?? versionCode,
          files: override?.files ?? files,
          appConfig: override?.appConfig ?? appConfig,
        }),
      });
      setSigningSummary(res.project.signingSummary);
      setDirty(false);
      onProjectSaved(res.project);
      setStatusMessage(isAr ? 'تم الحفظ' : 'Saved');
      appendLog(`Saved project (${res.project.files.length} files, v${res.project.versionName})`);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Save error';
      setStatusMessage(msg);
      appendLog(`Save failed: ${msg}`);
    } finally {
      setSaving(false);
    }
  };

  // Debounced auto-save after edits
  useEffect(() => {
    if (!dirty) return;
    if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    autoSaveTimerRef.current = setTimeout(() => {
      void saveProject();
    }, 3500);
    return () => {
      if (autoSaveTimerRef.current) clearTimeout(autoSaveTimerRef.current);
    };
  }, [dirty, files, appConfig, projectName, packageName]);

  const openFile = (filePath: string, line?: number) => {
    if (!openTabs.includes(filePath)) {
      setOpenTabs((prev) => [...prev, filePath]);
    }
    setActiveFilePath(filePath);
    if (line) {
      setFocusLine(line);
      setTimeout(() => setFocusLine(null), 300);
    }
  };

  const closeTab = (filePath: string) => {
    const nextTabs = openTabs.filter((t) => t !== filePath);
    setOpenTabs(nextTabs);
    if (activeFilePath === filePath) {
      setActiveFilePath(nextTabs[nextTabs.length - 1] || '');
    }
  };

  const updateActiveFileContent = (nextContent: string) => {
    setFiles((prev) =>
      prev.map((f) => (f.path === activeFilePath ? { ...f, content: nextContent } : f)),
    );
    setDirty(true);
  };

  const handleCreateFile = (e: React.FormEvent) => {
    e.preventDefault();
    const safe = sanitizeProjectFilePath(newFileName);
    if (!safe) {
      setStatusMessage(isAr ? 'مسار الملف غير صالح.' : 'Invalid file path.');
      return;
    }
    if (files.some((f) => f.path === safe)) {
      setStatusMessage(isAr ? 'يوجد ملف بنفس المسار مسبقاً.' : 'File already exists.');
      return;
    }
    const starterContent = safe.endsWith('.kt')
      ? `package ${packageName}\n\nclass NewHelper {\n  fun hello(): String = "App Builder"\n}\n`
      : safe.endsWith('.java')
        ? `package ${packageName};\n\npublic class NewHelper {\n  public static String hello() { return "App Builder"; }\n}\n`
        : safe.endsWith('.dart')
          ? `class NewWidgetHelper {\n  String label() => 'App Builder';\n}\n`
          : '';
    const nextFiles = [...files, { path: safe, content: starterContent }];
    setFiles(nextFiles);
    setDirty(true);
    setNewFileName('');
    setAddingFile(false);
    openFile(safe);
    appendLog(`Created file: ${safe}`);
  };

  const handleRenameFile = (oldPath: string) => {
    const safe = sanitizeProjectFilePath(renameTarget);
    if (!safe || safe === oldPath) {
      setRenamingPath(null);
      return;
    }
    if (files.some((f) => f.path === safe)) {
      setStatusMessage(isAr ? 'اسم الملف مستخدم بالفعل.' : 'Target file path already exists.');
      return;
    }
    setFiles((prev) => prev.map((f) => (f.path === oldPath ? { ...f, path: safe } : f)));
    setOpenTabs((prev) => prev.map((t) => (t === oldPath ? safe : t)));
    if (activeFilePath === oldPath) setActiveFilePath(safe);
    setRenamingPath(null);
    setDirty(true);
    appendLog(`Renamed ${oldPath} -> ${safe}`);
  };

  const handleDeleteFile = (filePath: string) => {
    if (files.length <= 1) {
      setStatusMessage(isAr ? 'يجب بقاء ملف واحد على الأقل في المشروع.' : 'At least one file is required.');
      return;
    }
    const nextFiles = files.filter((f) => f.path !== filePath);
    setFiles(nextFiles);
    closeTab(filePath);
    setDirty(true);
    appendLog(`Deleted file: ${filePath}`);
  };

  const handleAddDependency = (spec: string) => {
    const trimmed = spec.trim();
    if (!trimmed) return;
    if (project.stack === 'flutter' && pubspecFile) {
      const updated = injectPubspecDependency(pubspecFile.content, trimmed);
      setFiles((prev) => prev.map((f) => (f.path === pubspecFile.path ? { ...f, content: updated } : f)));
      setDirty(true);
      appendLog(`Added pubspec dependency: ${trimmed}`);
    } else if ((project.stack === 'java' || project.stack === 'kotlin') && gradleFile) {
      const updated = injectGradleDependency(gradleFile.content, trimmed);
      setFiles((prev) => prev.map((f) => (f.path === gradleFile.path ? { ...f, content: updated } : f)));
      setDirty(true);
      appendLog(`Added Gradle dependency: ${trimmed}`);
    } else {
      if (!appConfig.dependencies.includes(trimmed)) {
        setAppConfig((prev) => ({ ...prev, dependencies: [...prev.dependencies, trimmed] }));
        setDirty(true);
      }
    }
    setCustomDep('');
  };

  const handleRemoveDependency = (spec: string) => {
    if (project.stack === 'flutter' && pubspecFile) {
      const updated = removePubspecDependency(pubspecFile.content, spec);
      setFiles((prev) => prev.map((f) => (f.path === pubspecFile.path ? { ...f, content: updated } : f)));
      setDirty(true);
    } else if ((project.stack === 'java' || project.stack === 'kotlin') && gradleFile) {
      const updated = removeGradleDependency(gradleFile.content, spec);
      setFiles((prev) => prev.map((f) => (f.path === gradleFile.path ? { ...f, content: updated } : f)));
      setDirty(true);
    } else {
      setAppConfig((prev) => ({ ...prev, dependencies: prev.dependencies.filter((d) => d !== spec) }));
      setDirty(true);
    }
  };

  const togglePermission = (perm: string) => {
    const exists = appConfig.permissions.includes(perm);
    const nextPerms = exists
      ? appConfig.permissions.filter((p) => p !== perm)
      : [...appConfig.permissions, perm];
    setAppConfig((prev) => ({ ...prev, permissions: nextPerms }));
    setDirty(true);
  };

  const handleRunAiCode = async (e: React.FormEvent) => {
    e.preventDefault();
    if (aiPrompt.trim().length < 6) return;
    setAiBusy(true);
    setAiSummary(null);
    appendLog(`AI Assistant generating code for: "${aiPrompt.slice(0, 60)}"`);
    try {
      const res = await apiRequest<{ summary: string; updatedFiles: ProjectFile[] }>('/api/ai/generate-code', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          prompt: aiPrompt,
          stack: project.stack,
          packageName,
          appName: projectName,
          files,
          language: lang,
        }),
      });
      if (res.updatedFiles.length > 0) {
        const nextMap = new Map(files.map((f) => [f.path, f]));
        for (const uf of res.updatedFiles) {
          nextMap.set(uf.path, uf);
        }
        const merged = Array.from(nextMap.values());
        setFiles(merged);
        setDirty(true);
        openFile(res.updatedFiles[0].path);
        appendLog(`AI updated ${res.updatedFiles.length} file(s).`);
      }
      setAiSummary(res.summary);
      setAiPrompt('');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'AI error';
      setAiSummary(msg);
      appendLog(`AI error: ${msg}`);
    } finally {
      setAiBusy(false);
    }
  };

  const handleExportSourceZip = async () => {
    try {
      if (dirty) await saveProject();
      let token = getMemoryAuthToken();
      if (!token && auth.currentUser) {
        token = await auth.currentUser.getIdToken();
      }
      if (!token) return;
      const res = await fetch(`/api/projects/${project.id}/export-zip`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      if (!res.ok) throw new Error('Export failed');
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${packageName}-v${versionName}-source.zip`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      URL.revokeObjectURL(url);
      appendLog(`Exported source ZIP: ${packageName}-v${versionName}-source.zip`);
    } catch (err) {
      appendLog(`ZIP export failed: ${err instanceof Error ? err.message : 'error'}`);
    }
  };

  const handleOpenBuild = async () => {
    if (dirty) {
      await saveProject();
    }
    setBuildModalOpen(true);
  };

  const badge = STACK_BADGE[project.stack];

  return (
    <div className="h-screen flex flex-col bg-slate-50 dark:bg-[#0D1117] text-slate-900 dark:text-slate-100 overflow-hidden">
      {/* Top IDE Toolbar */}
      <header className="h-13 px-3 sm:px-4 border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] flex items-center justify-between gap-2 shrink-0">
        <div className="flex items-center gap-2 min-w-0">
          <button
            type="button"
            onClick={onBackToDashboard}
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg text-xs font-medium text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors shrink-0"
          >
            {isAr ? <ArrowRight className="w-4 h-4" /> : <ArrowLeft className="w-4 h-4" />}
            <span className="hidden sm:inline">{isAr ? 'المشاريع' : 'Projects'}</span>
          </button>

          <button
            type="button"
            onClick={() => setSidebarOpen((s) => !s)}
            aria-label={isAr ? 'إظهار/إخفاء الشريط الجانبي' : 'Toggle Sidebar'}
            className="p-1.5 rounded-lg text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800"
          >
            <PanelLeft className="w-4 h-4" />
          </button>

          <div className="flex items-center gap-2 min-w-0">
            <span className="font-bold text-sm truncate max-w-[140px] sm:max-w-[220px]">{projectName}</span>
            <span className={`hidden sm:inline-flex items-center px-2 py-0.5 text-[11px] font-semibold rounded-md border ${badge.color}`}>
              {badge.label}
            </span>
            <span dir="ltr" className="hidden lg:inline text-xs font-mono text-slate-500 dark:text-slate-400">
              {packageName} • v{versionName} ({versionCode})
            </span>
          </div>
        </div>

        <div className="flex items-center gap-1.5 sm:gap-2 shrink-0">
          <span className="hidden md:inline text-xs text-slate-500 dark:text-slate-400 px-2">
            {saving
              ? isAr ? 'جاري الحفظ...' : 'Saving...'
              : dirty
                ? isAr ? 'تعديلات غير محفوظة' : 'Unsaved'
                : statusMessage || (isAr ? 'محفوظ' : 'Saved')}
          </span>

          <button
            type="button"
            onClick={() => void saveProject()}
            disabled={saving}
            data-testid="ide-save-btn"
            className="inline-flex items-center gap-1.5 px-2.5 sm:px-3 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold transition-colors"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Save className="w-3.5 h-3.5 text-emerald-500" />}
            <span className="hidden sm:inline">{isAr ? 'حفظ' : 'Save'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleExportSourceZip()}
            title={isAr ? 'تصدير كود المصدر ZIP' : 'Export Source ZIP'}
            className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden xl:inline">ZIP</span>
          </button>

          <button
            type="button"
            onClick={() => setKeystoreModalOpen(true)}
            data-testid="ide-keystore-btn"
            className="inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-medium transition-colors"
          >
            <KeyRound className={`w-3.5 h-3.5 ${signingSummary?.hasCustomKeystore ? 'text-emerald-500' : 'text-slate-400'}`} />
            <span className="hidden md:inline">{isAr ? 'التوقيع' : 'Sign'}</span>
          </button>

          <button
            type="button"
            onClick={() => void handleOpenBuild()}
            data-testid="ide-build-btn"
            className="inline-flex items-center gap-1.5 px-3 sm:px-4 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shadow-sm transition-colors"
          >
            <Play className="w-3.5 h-3.5 fill-current" />
            <span>Build App</span>
          </button>
        </div>
      </header>

      {/* Main Workbench Area */}
      <div className="flex-1 flex min-h-0 overflow-hidden">
        {/* Activity Rail */}
        <aside className="w-12 border-e border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0D1117] flex flex-col items-center py-2 gap-1.5 shrink-0">
          {[
            { id: 'files' as const, icon: FolderTree, label: isAr ? 'الملفات' : 'Files' },
            { id: 'search' as const, icon: Search, label: isAr ? 'بحث' : 'Search' },
            { id: 'deps' as const, icon: Layers, label: isAr ? 'الحزم' : 'Dependencies' },
            { id: 'sdk' as const, icon: Settings2, label: isAr ? 'SDK والصلاحيات' : 'SDK & Manifest' },
            { id: 'ai' as const, icon: Sparkles, label: isAr ? 'مساعد الكود AI' : 'AI Assistant' },
          ].map((item) => {
            const Icon = item.icon;
            const active = sidebarOpen && railTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                title={item.label}
                aria-label={item.label}
                onClick={() => {
                  if (railTab === item.id && sidebarOpen) {
                    setSidebarOpen(false);
                  } else {
                    setRailTab(item.id);
                    setSidebarOpen(true);
                  }
                }}
                className={`w-9 h-9 rounded-lg flex items-center justify-center transition-colors ${
                  active
                    ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                    : 'text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-200/70 dark:hover:bg-slate-800'
                }`}
              >
                <Icon className="w-4 h-4" />
              </button>
            );
          })}
        </aside>

        {/* Left Sidebar Tool Panel */}
        {sidebarOpen && (
          <aside className="w-64 sm:w-72 border-e border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] flex flex-col min-h-0 shrink-0">
            {railTab === 'files' && (
              <div className="flex-1 flex flex-col min-h-0">
                <div className="px-3 py-2.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
                  <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                    {isAr ? 'مستكشف الملفات' : 'Project Explorer'}
                  </span>
                  <button
                    type="button"
                    onClick={() => setAddingFile((v) => !v)}
                    title={isAr ? 'ملف جديد' : 'New File'}
                    className="p-1 rounded hover:bg-slate-100 dark:hover:bg-slate-800 text-emerald-600 dark:text-emerald-400"
                  >
                    <FilePlus2 className="w-4 h-4" />
                  </button>
                </div>

                {addingFile && (
                  <form onSubmit={handleCreateFile} className="p-2.5 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-900/60 space-y-2">
                    <input
                      dir="ltr"
                      type="text"
                      value={newFileName}
                      onChange={(e) => setNewFileName(e.target.value)}
                      placeholder={
                        project.stack === 'flutter'
                          ? 'lib/screens/home.dart'
                          : project.stack === 'web'
                            ? 'www/about.html'
                            : project.stack === 'java'
                              ? 'app/src/main/java/Helper.java'
                              : 'app/src/main/java/Helper.kt'
                      }
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950"
                      autoFocus
                    />
                    <div className="flex gap-1.5">
                      <button type="submit" className="flex-1 py-1 rounded bg-emerald-600 text-white text-xs font-semibold">
                        {isAr ? 'إنشاء' : 'Create'}
                      </button>
                      <button type="button" onClick={() => setAddingFile(false)} className="px-2.5 py-1 rounded border border-slate-300 dark:border-slate-700 text-xs">
                        {isAr ? 'إلغاء' : 'Cancel'}
                      </button>
                    </div>
                  </form>
                )}

                <div className="flex-1 overflow-y-auto py-1.5">
                  {files.map((f) => {
                    const isSelected = f.path === activeFilePath;
                    const isRenaming = renamingPath === f.path;
                    return (
                      <div
                        key={f.path}
                        className={`group px-2.5 py-1.5 flex items-center justify-between gap-1.5 text-xs cursor-pointer ${
                          isSelected
                            ? 'bg-emerald-500/12 text-emerald-700 dark:text-emerald-300 font-semibold'
                            : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800/60'
                        }`}
                        onClick={() => !isRenaming && openFile(f.path)}
                      >
                        {isRenaming ? (
                          <div className="flex-1 flex items-center gap-1" onClick={(e) => e.stopPropagation()}>
                            <input
                              dir="ltr"
                              value={renameTarget}
                              onChange={(e) => setRenameTarget(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') handleRenameFile(f.path);
                                if (e.key === 'Escape') setRenamingPath(null);
                              }}
                              className="flex-1 px-1.5 py-0.5 text-xs font-mono rounded border border-emerald-500 bg-white dark:bg-slate-950"
                              autoFocus
                            />
                            <button type="button" onClick={() => handleRenameFile(f.path)} className="p-0.5 text-emerald-500">
                              <Check className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        ) : (
                          <>
                            <div dir="ltr" className="flex items-center gap-1.5 min-w-0 flex-1 text-left">
                              <FileCode2 className="w-3.5 h-3.5 shrink-0 text-slate-400" />
                              <span className="truncate font-mono text-[11px]">{f.path}</span>
                            </div>
                            <div className="hidden group-hover:flex items-center gap-1 shrink-0" onClick={(e) => e.stopPropagation()}>
                              <button
                                type="button"
                                onClick={() => {
                                  setRenamingPath(f.path);
                                  setRenameTarget(f.path);
                                }}
                                title={isAr ? 'إعادة تسمية' : 'Rename'}
                                className="p-0.5 text-slate-400 hover:text-slate-900 dark:hover:text-white"
                              >
                                <Pencil className="w-3 h-3" />
                              </button>
                              <button
                                type="button"
                                onClick={() => handleDeleteFile(f.path)}
                                title={isAr ? 'حذف' : 'Delete'}
                                className="p-0.5 text-slate-400 hover:text-red-500"
                              >
                                <Trash2 className="w-3 h-3" />
                              </button>
                            </div>
                          </>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {railTab === 'search' && (
              <div className="flex-1 flex flex-col min-h-0 p-3 space-y-3">
                <span className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isAr ? 'بحث في ملفات المشروع' : 'Find in Project'}
                </span>
                <input
                  dir="ltr"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isAr ? 'ابحث عن دالة أو نص...' : 'Search symbol or text...'}
                  className="w-full px-3 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
                <div className="flex-1 overflow-y-auto space-y-1.5">
                  {searchResults.map((hit, idx) => (
                    <button
                      key={`${hit.path}-${hit.line}-${idx}`}
                      type="button"
                      onClick={() => openFile(hit.path, hit.line)}
                      className="w-full text-left p-2 rounded-lg border border-slate-200 dark:border-slate-800 hover:border-emerald-500/50 bg-slate-50 dark:bg-slate-900/60"
                    >
                      <p dir="ltr" className="text-[11px] font-mono font-semibold text-emerald-600 dark:text-emerald-400 truncate">
                        {hit.path}:{hit.line}
                      </p>
                      <p dir="ltr" className="text-[11px] font-mono text-slate-600 dark:text-slate-400 truncate mt-0.5">
                        {hit.snippet}
                      </p>
                    </button>
                  ))}
                  {searchQuery.trim().length >= 2 && searchResults.length === 0 && (
                    <p className="text-xs text-slate-500">{isAr ? 'لا توجد نتائج مطابقة.' : 'No matching lines found.'}</p>
                  )}
                </div>
              </div>
            )}

            {railTab === 'deps' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                <div>
                  <h3 className="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400 mb-2">
                    {project.stack === 'flutter'
                      ? 'pubspec.yaml Dependencies'
                      : project.stack === 'web'
                        ? 'Web Modules & Scripts'
                        : 'Gradle Dependencies'}
                  </h3>
                  <div className="flex gap-1.5">
                    <input
                      dir="ltr"
                      type="text"
                      value={customDep}
                      onChange={(e) => setCustomDep(e.target.value)}
                      placeholder={
                        project.stack === 'flutter' ? 'dio: ^5.7.0' : 'com.google.code.gson:gson:2.11.0'
                      }
                      className="flex-1 px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                    />
                    <button
                      type="button"
                      onClick={() => handleAddDependency(customDep)}
                      className="px-2.5 py-1.5 rounded-lg bg-emerald-600 text-white text-xs font-semibold"
                    >
                      <Plus className="w-4 h-4" />
                    </button>
                  </div>
                </div>

                {(project.stack === 'java' || project.stack === 'kotlin' || project.stack === 'flutter') && (
                  <div className="space-y-1.5">
                    <p className="text-[11px] font-semibold text-slate-500">
                      {isAr ? 'إضافة سريعة:' : 'Quick Add:'}
                    </p>
                    {(project.stack === 'flutter' ? FLUTTER_PRESETS : GRADLE_PRESETS).map((preset) => (
                      <button
                        key={preset}
                        type="button"
                        onClick={() => handleAddDependency(preset)}
                        className="w-full text-left px-2.5 py-1.5 rounded border border-slate-200 dark:border-slate-800 hover:border-emerald-500/50 text-[11px] font-mono truncate"
                      >
                        + {preset}
                      </button>
                    ))}
                  </div>
                )}

                <div className="space-y-1.5">
                  <p className="text-[11px] font-semibold text-slate-500">
                    {isAr ? 'الحزم المضافة حالياً:' : 'Installed:'}
                  </p>
                  {parsedDeps.length === 0 ? (
                    <p className="text-xs text-slate-500">{isAr ? 'لا توجد مكتبات مضافة.' : 'No dependencies yet.'}</p>
                  ) : (
                    parsedDeps.map((dep) => (
                      <div key={dep} className="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
                        <span dir="ltr" className="text-[11px] font-mono truncate">{dep}</span>
                        <button type="button" onClick={() => handleRemoveDependency(dep)} className="text-slate-400 hover:text-red-500 shrink-0">
                          <X className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    ))
                  )}
                </div>
              </div>
            )}

            {railTab === 'sdk' && (
              <div className="flex-1 overflow-y-auto p-3 space-y-4">
                <span className="block text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-slate-400">
                  {isAr ? 'إعدادات Android SDK والهوية' : 'Android SDK & App Identity'}
                </span>

                <div className="space-y-2.5">
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">{isAr ? 'اسم التطبيق' : 'App Name'}</label>
                    <input
                      type="text"
                      value={projectName}
                      onChange={(e) => { setProjectName(e.target.value); setDirty(true); }}
                      className="w-full px-2.5 py-1.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                    />
                  </div>
                  <div>
                    <label className="block text-[11px] text-slate-500 mb-1">Package Name</label>
                    <input
                      dir="ltr"
                      type="text"
                      value={packageName}
                      onChange={(e) => { setPackageName(e.target.value); setDirty(true); }}
                      className="w-full px-2.5 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                    />
                  </div>
                  <div className="grid grid-cols-2 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Version Name</label>
                      <input
                        dir="ltr"
                        type="text"
                        value={versionName}
                        onChange={(e) => { setVersionName(e.target.value); setDirty(true); }}
                        className="w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">Version Code</label>
                      <input
                        dir="ltr"
                        type="number"
                        min={1}
                        value={versionCode}
                        onChange={(e) => { setVersionCode(Math.max(1, Number(e.target.value) || 1)); setDirty(true); }}
                        className="w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                      />
                    </div>
                  </div>
                  <div className="grid grid-cols-3 gap-2">
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">minSdk</label>
                      <input
                        dir="ltr"
                        type="number"
                        min={21}
                        max={34}
                        value={appConfig.minSdk}
                        onChange={(e) => { setAppConfig((p) => ({ ...p, minSdk: Number(e.target.value) || 24 })); setDirty(true); }}
                        className="w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">targetSdk</label>
                      <input
                        dir="ltr"
                        type="number"
                        min={28}
                        max={35}
                        value={appConfig.targetSdk}
                        onChange={(e) => { setAppConfig((p) => ({ ...p, targetSdk: Number(e.target.value) || 34 })); setDirty(true); }}
                        className="w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                      />
                    </div>
                    <div>
                      <label className="block text-[11px] text-slate-500 mb-1">compileSdk</label>
                      <input
                        dir="ltr"
                        type="number"
                        min={30}
                        max={35}
                        value={appConfig.compileSdk}
                        onChange={(e) => { setAppConfig((p) => ({ ...p, compileSdk: Number(e.target.value) || 34 })); setDirty(true); }}
                        className="w-full px-2 py-1.5 text-xs font-mono rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                      />
                    </div>
                  </div>
                </div>

                <div className="space-y-2 pt-2 border-t border-slate-200 dark:border-slate-800">
                  <span className="block text-[11px] font-semibold text-slate-500">
                    {isAr ? 'أذونات AndroidManifest:' : 'AndroidManifest Permissions:'}
                  </span>
                  {COMMON_PERMISSIONS.map((perm) => {
                    const checked = appConfig.permissions.includes(perm.id);
                    return (
                      <label key={perm.id} className="flex items-center justify-between gap-2 text-xs cursor-pointer py-1">
                        <span className="truncate">{isAr ? perm.labelAr : perm.labelEn}</span>
                        <input
                          type="checkbox"
                          checked={checked}
                          onChange={() => togglePermission(perm.id)}
                          className="rounded accent-emerald-600"
                        />
                      </label>
                    );
                  })}
                </div>
              </div>
            )}

            {railTab === 'ai' && (
              <div className="flex-1 flex flex-col min-h-0 p-3 space-y-3">
                <div className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
                  <Sparkles className="w-4 h-4" />
                  <span>{isAr ? 'مساعد كتابة الكود AI' : 'AI Code Generator'}</span>
                </div>
                <p className="text-[11px] text-slate-500 dark:text-slate-400 leading-relaxed">
                  {isAr
                    ? `اطلب إضافة ميزة أو شاشة أو تعديل برمجي بلغة ${badge.label} وسيتم تطبيق الكود على ملفات مشروعك مباشرة.`
                    : `Describe a feature or screen in ${badge.label} and apply generated files directly into your workspace.`}
                </p>

                <form onSubmit={(e) => void handleRunAiCode(e)} className="space-y-2">
                  <textarea
                    rows={4}
                    value={aiPrompt}
                    onChange={(e) => setAiPrompt(e.target.value)}
                    placeholder={isAr ? 'مثال: أضف شاشة إعدادات مع حفظ الوضع الداكن وأزرار تفاعلية...' : 'Example: Add a settings screen with persistent dark mode toggle...'}
                    className="w-full p-2.5 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 resize-none"
                  />
                  <button
                    type="submit"
                    disabled={aiBusy || aiPrompt.trim().length < 6}
                    className="w-full py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-xs font-semibold flex items-center justify-center gap-1.5"
                  >
                    {aiBusy ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Sparkles className="w-3.5 h-3.5" />}
                    {isAr ? 'توليد وتطبيق الكود' : 'Generate & Apply'}
                  </button>
                </form>

                {aiSummary && (
                  <div className="p-2.5 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs text-slate-700 dark:text-slate-300 leading-relaxed overflow-y-auto">
                    {aiSummary}
                  </div>
                )}
              </div>
            )}
          </aside>
        )}

        {/* Center Code Editor + Bottom Panel */}
        <div className="flex-1 flex flex-col min-w-0 min-h-0">
          {/* Open File Tabs */}
          <div className="h-9 border-b border-slate-200 dark:border-slate-800 bg-slate-100 dark:bg-[#0D1117] flex items-center overflow-x-auto shrink-0">
            {openTabs.map((tabPath) => {
              const active = tabPath === activeFilePath;
              const shortName = tabPath.split('/').pop() || tabPath;
              return (
                <div
                  key={tabPath}
                  onClick={() => openFile(tabPath)}
                  className={`h-full px-3 flex items-center gap-2 border-e border-slate-200 dark:border-slate-800 text-xs font-mono cursor-pointer shrink-0 ${
                    active
                      ? 'bg-white dark:bg-[#131922] text-emerald-600 dark:text-emerald-400 font-semibold border-t-2 border-t-emerald-500'
                      : 'text-slate-600 dark:text-slate-400 hover:bg-slate-200/50 dark:hover:bg-slate-800/50'
                  }`}
                >
                  <span dir="ltr">{shortName}</span>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      closeTab(tabPath);
                    }}
                    className="p-0.5 rounded hover:bg-slate-300/60 dark:hover:bg-slate-700"
                  >
                    <X className="w-3 h-3" />
                  </button>
                </div>
              );
            })}
          </div>

          {/* CodeMirror Surface */}
          <div className="flex-1 min-h-0 bg-white dark:bg-[#0D1117]">
            {activeFile ? (
              <CodeMirrorEditor
                filePath={activeFile.path}
                value={activeFile.content}
                themeMode={themeMode}
                diagnostics={activeFileDiagnostics}
                focusLine={focusLine}
                onChange={updateActiveFileContent}
                onSaveShortcut={() => void saveProject()}
              />
            ) : (
              <div className="h-full flex flex-col items-center justify-center text-slate-500 text-sm p-6">
                <Package className="w-10 h-10 text-slate-400 mb-2" />
                <p>{isAr ? 'اختر ملفاً من المستكشف لبدء تحرير الكود.' : 'Select a file from the explorer to start coding.'}</p>
              </div>
            )}
          </div>

          {/* Bottom Dock */}
          <div className="border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] shrink-0">
            <div className="h-9 px-3 flex items-center justify-between border-b border-slate-200 dark:border-slate-800">
              <div className="flex items-center gap-1">
                <button
                  type="button"
                  onClick={() => {
                    setBottomTab('problems');
                    setBottomOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium ${
                    bottomOpen && bottomTab === 'problems'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  <span>{isAr ? `المشكلات (${allDiagnostics.length})` : `Problems (${allDiagnostics.length})`}</span>
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setBottomTab('console');
                    setBottomOpen(true);
                  }}
                  className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium ${
                    bottomOpen && bottomTab === 'console'
                      ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                      : 'text-slate-600 dark:text-slate-400'
                  }`}
                >
                  <Terminal className="w-3.5 h-3.5" />
                  <span>{isAr ? 'وحدة التحكم' : 'Console'}</span>
                </button>
                {project.stack === 'web' && (
                  <button
                    type="button"
                    onClick={() => {
                      setBottomTab('preview');
                      setBottomOpen(true);
                    }}
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 rounded text-xs font-medium ${
                      bottomOpen && bottomTab === 'preview'
                        ? 'bg-emerald-500/15 text-emerald-600 dark:text-emerald-400'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    <MonitorPlay className="w-3.5 h-3.5" />
                    <span>{isAr ? 'معاينة WebView' : 'WebView Preview'}</span>
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() => setBottomOpen((o) => !o)}
                className="text-xs text-slate-500 hover:text-slate-900 dark:hover:text-white px-2"
              >
                {bottomOpen ? (isAr ? 'طي' : 'Hide') : isAr ? 'فتح' : 'Expand'}
              </button>
            </div>

            {bottomOpen && (
              <div className="h-44 sm:h-52 overflow-y-auto bg-slate-50 dark:bg-[#0D1117] p-3">
                {bottomTab === 'problems' && (
                  <div className="space-y-1.5">
                    {allDiagnostics.length === 0 ? (
                      <p className="text-xs text-emerald-600 dark:text-emerald-400">
                        {isAr ? 'لا توجد أخطاء صياغية في ملفات المشروع.' : 'No syntax issues detected across project files.'}
                      </p>
                    ) : (
                      allDiagnostics.map((d, idx) => (
                        <button
                          key={`${d.file}-${d.line}-${idx}`}
                          type="button"
                          onClick={() => openFile(d.file, d.line)}
                          className="w-full text-right p-2 rounded border border-red-500/20 bg-red-500/10 hover:bg-red-500/15 text-xs text-red-600 dark:text-red-400 flex items-center justify-between gap-2"
                        >
                          <span className="truncate">{d.messageAr || d.message}</span>
                          <span dir="ltr" className="font-mono shrink-0">{d.file}:{d.line}</span>
                        </button>
                      ))
                    )}
                  </div>
                )}

                {bottomTab === 'console' && (
                  <pre dir="ltr" className="text-[11px] leading-relaxed font-mono text-slate-700 dark:text-slate-300 whitespace-pre-wrap">
                    {consoleLines.join('\n')}
                  </pre>
                )}

                {bottomTab === 'preview' && project.stack === 'web' && (
                  <div className="h-full flex flex-col gap-2">
                    <div className="flex items-center justify-between">
                      <span className="text-[11px] text-slate-500">
                        {isAr ? 'معاينة WebView المحلية (HTML/CSS/JS + AppBuilderNative Bridge)' : 'Sandboxed WebView Preview'}
                      </span>
                      <button
                        type="button"
                        onClick={() => setPreviewKey((k) => k + 1)}
                        className="inline-flex items-center gap-1 text-xs text-emerald-600 dark:text-emerald-400 hover:underline"
                      >
                        <RefreshCw className="w-3 h-3" />
                        {isAr ? 'تحديث المعاينة' : 'Reload'}
                      </button>
                    </div>
                    <iframe
                      key={previewKey}
                      title="WebView Preview"
                      sandbox="allow-scripts"
                      srcDoc={webPreviewSrcDoc}
                      className="w-full flex-1 rounded-lg border border-slate-300 dark:border-slate-700 bg-white"
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </div>
      </div>

      <KeystoreModal
        isOpen={keystoreModalOpen}
        project={{
          ...project,
          name: projectName,
          packageName,
          versionName,
          versionCode,
          files,
          appConfig,
          signingSummary,
        }}
        lang={lang}
        onClose={() => setKeystoreModalOpen(false)}
        onProjectUpdated={(updated) => {
          setSigningSummary(updated.signingSummary);
          onProjectSaved(updated);
          appendLog('Updated project Keystore configuration.');
        }}
      />

      <BuildModal
        isOpen={buildModalOpen}
        project={{
          ...project,
          name: projectName,
          packageName,
          versionName,
          versionCode,
          files,
          appConfig,
          signingSummary,
        }}
        allowAabExport={allowAabExport}
        lang={lang}
        onClose={() => setBuildModalOpen(false)}
        onSaveProjectVersion={async (nextVerName, nextVerCode) => {
          setVersionName(nextVerName);
          setVersionCode(nextVerCode);
          await saveProject({ versionName: nextVerName, versionCode: nextVerCode });
        }}
        onJumpToDiagnostic={(diag) => {
          setBuildModalOpen(false);
          openFile(diag.file, diag.line);
        }}
        onOpenKeystore={() => {
          setBuildModalOpen(false);
          setKeystoreModalOpen(true);
        }}
      />
    </div>
  );
}
