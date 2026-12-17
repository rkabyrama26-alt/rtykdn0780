import { Code2, Sun, Moon, Globe } from 'lucide-react';
import { UI_COPY } from '../i18n/translations.ts';
import type { LanguageCode, UserProfile } from '../types/app-builder.ts';

interface NavbarProps {
  lang: LanguageCode;
  themeMode: 'dark' | 'light';
  user: UserProfile | null;
  onToggleTheme: () => void;
  onToggleLang: () => void;
  onNavigateLanding: () => void;
  onOpenCreateApp: () => void;
  onOpenDashboard: () => void;
  onOpenAuth: () => void;
}

export function Navbar({
  lang,
  themeMode,
  user,
  onToggleTheme,
  onToggleLang,
  onNavigateLanding,
  onOpenCreateApp,
  onOpenDashboard,
  onOpenAuth,
}: NavbarProps) {
  const t = UI_COPY[lang];

  return (
    <header className="sticky top-0 z-40 border-b border-slate-200 dark:border-slate-800/80 bg-white/90 dark:bg-[#0D1117]/90 backdrop-blur-md">
      <div className="max-w-7xl mx-auto px-3 sm:px-6 h-16 flex items-center justify-between gap-2 sm:gap-4">
        <button type="button" onClick={onNavigateLanding} className="flex items-center gap-2 text-slate-900 dark:text-white font-bold tracking-tight shrink-0">
          <span className="w-8 h-8 sm:w-9 sm:h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shadow-sm">
            <Code2 className="w-4 h-4 sm:w-5 sm:h-5" />
          </span>
          <span className="text-sm sm:text-lg font-extrabold">{t.brand}</span>
        </button>

        <nav className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300">
          <a href="#stacks" className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors">{t.navStacks}</a>
          <a href="#ide" className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors">{t.navIde}</a>
          <a href="#signing" className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors">{t.navSigning}</a>
          <a href="#pricing" className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors">{t.navPricing}</a>
          <a href="#support" className="hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors">{t.navSupport}</a>
        </nav>

        <div className="flex items-center gap-1 sm:gap-2 shrink-0">
          <button type="button" onClick={onToggleTheme} aria-label={themeMode === 'dark' ? t.lightMode : t.darkMode} className="p-1.5 sm:p-2 rounded-lg text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
            {themeMode === 'dark' ? <Sun className="w-4 h-4" /> : <Moon className="w-4 h-4" />}
          </button>
          <button type="button" onClick={onToggleLang} aria-label={t.switchLang} className="inline-flex items-center gap-1 px-1.5 sm:px-2 py-1.5 rounded-lg text-[11px] sm:text-xs font-medium text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors">
            <Globe className="w-3.5 h-3.5" />
            <span className="hidden xs:inline sm:inline">{t.switchLang}</span>
          </button>
          {!user && (
            <button type="button" onClick={onOpenAuth} className="hidden sm:inline-flex px-3 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors">
              {t.login}
            </button>
          )}
          <button type="button" onClick={user ? onOpenDashboard : onOpenCreateApp} className="px-3 sm:px-4 py-1.5 sm:py-2 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs sm:text-sm font-semibold shadow-sm transition-colors whitespace-nowrap">
            {user ? t.openIde : t.ctaCreateProject}
          </button>
        </div>
      </div>
    </header>
  );
}
