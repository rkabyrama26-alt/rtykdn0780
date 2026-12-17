import { useEffect, useState } from 'react';
import { onAuthStateChanged } from 'firebase/auth';
import { auth, logOutFirebase } from './lib/firebase.ts';
import type {
  AppProject,
  AppTemplate,
  LanguageCode,
  PlatformAd,
  ProjectStack,
  SubscriptionPlan,
  UserProfile,
} from './types/app-builder.ts';
import { apiRequest, setMemoryAuthToken } from './utils/api.ts';
import { Navbar } from './components/Navbar.tsx';
import { LandingPage } from './components/LandingPage.tsx';
import { AuthModal } from './components/AuthModal.tsx';
import { UserDashboard } from './components/UserDashboard.tsx';
import { IdeWorkspace } from './components/IdeWorkspace.tsx';
import { AdminDashboard } from './components/AdminDashboard.tsx';

type ViewScreen = 'landing' | 'dashboard' | 'editor' | 'admin';

export default function App() {
  const [view, setView] = useState<ViewScreen>('landing');
  const [themeMode, setThemeMode] = useState<'dark' | 'light'>(() => {
    const saved = localStorage.getItem('appbuilder_theme');
    return saved === 'light' ? 'light' : 'dark';
  });
  const [lang, setLang] = useState<LanguageCode>(() => {
    const saved = localStorage.getItem('appbuilder_lang');
    return saved === 'en' ? 'en' : 'ar';
  });

  const [user, setUser] = useState<UserProfile | null>(null);
  const [plans, setPlans] = useState<SubscriptionPlan[]>([]);
  const [templates, setTemplates] = useState<AppTemplate[]>([]);
  const [ads, setAds] = useState<PlatformAd[]>([]);
  const [activeProject, setActiveProject] = useState<AppProject | null>(null);
  const [pendingTemplate, setPendingTemplate] = useState<AppTemplate | null>(null);
  const [pendingStack, setPendingStack] = useState<ProjectStack | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authInitialMode, setAuthInitialMode] = useState<'login' | 'register' | 'admin'>('login');

  useEffect(() => {
    const root = document.documentElement;
    if (themeMode === 'dark') {
      root.classList.add('dark');
    } else {
      root.classList.remove('dark');
    }
    localStorage.setItem('appbuilder_theme', themeMode);
  }, [themeMode]);

  useEffect(() => {
    const root = document.documentElement;
    root.lang = lang;
    root.dir = lang === 'ar' ? 'rtl' : 'ltr';
    localStorage.setItem('appbuilder_lang', lang);
  }, [lang]);

  useEffect(() => {
    apiRequest<{
      plans: SubscriptionPlan[];
      templates: AppTemplate[];
      ads: PlatformAd[];
    }>('/api/public/bootstrap')
      .then((res) => {
        setPlans(res.plans);
        setTemplates(res.templates);
        setAds(res.ads);
      })
      .catch((err) => {
        console.error('Bootstrap error:', err);
      });
  }, []);

  useEffect(() => {
    const unsub = onAuthStateChanged(auth, async (fbUser) => {
      if (fbUser && !user) {
        try {
          const res = await apiRequest<{ user: UserProfile }>('/api/auth/me', { requireAuth: true });
          setUser(res.user);
        } catch {
          // ignore
        }
      }
    });
    return () => unsub();
  }, [user]);

  const handleOpenTemplate = async (tpl: AppTemplate) => {
    if (!user) {
      setPendingTemplate(tpl);
      setAuthInitialMode('register');
      setAuthModalOpen(true);
      return;
    }
    try {
      const res = await apiRequest<{ project: AppProject }>('/api/projects', {
        method: 'POST',
        requireAuth: true,
        body: JSON.stringify({
          name: lang === 'ar' ? tpl.titleAr : tpl.titleEn,
          stack: tpl.stack,
          packageName: `com.appbuilder.${tpl.stack}${Date.now().toString().slice(-3)}`,
          templateId: tpl.id,
        }),
      });
      setActiveProject(res.project);
      setView('editor');
    } catch {
      setView('dashboard');
    }
  };

  const handleSelectStack = (stack: ProjectStack) => {
    setPendingStack(stack);
    if (!user) {
      setAuthInitialMode('register');
      setAuthModalOpen(true);
      return;
    }
    setView('dashboard');
  };

  const handleAuthenticated = async (loggedUser: UserProfile, openAdmin = false) => {
    setUser(loggedUser);
    if (openAdmin && loggedUser.role === 'admin') {
      setView('admin');
      return;
    }
    if (pendingTemplate) {
      const tpl = pendingTemplate;
      setPendingTemplate(null);
      await handleOpenTemplate(tpl);
      return;
    }
    setView('dashboard');
  };

  const handleLogout = async () => {
    setMemoryAuthToken(null);
    await logOutFirebase().catch(() => {});
    setUser(null);
    setActiveProject(null);
    setView('landing');
  };

  const userPlan = plans.find((p) => p.id === user?.planId) || plans[0];

  return (
    <>
      {view === 'landing' && (
        <>
          <Navbar
            lang={lang}
            themeMode={themeMode}
            user={user}
            onToggleTheme={() => setThemeMode((m) => (m === 'dark' ? 'light' : 'dark'))}
            onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
            onNavigateLanding={() => setView('landing')}
            onOpenCreateApp={() => {
              if (user) {
                setView('dashboard');
              } else {
                setAuthInitialMode('register');
                setAuthModalOpen(true);
              }
            }}
            onOpenDashboard={() => setView('dashboard')}
            onOpenAuth={() => {
              setAuthInitialMode('login');
              setAuthModalOpen(true);
            }}
          />
          <LandingPage
            lang={lang}
            user={user}
            templates={templates}
            plans={plans}
            ads={ads}
            onStartNewApp={() => setView('dashboard')}
            onSelectStack={handleSelectStack}
            onSelectTemplate={(tpl) => void handleOpenTemplate(tpl)}
            onOpenAuth={(mode = 'login') => {
              setAuthInitialMode(mode);
              setAuthModalOpen(true);
            }}
          />
        </>
      )}

      {view === 'dashboard' && user && (
        <UserDashboard
          user={user}
          plans={plans}
          templates={templates}
          themeMode={themeMode}
          lang={lang}
          initialStack={pendingStack}
          onClearInitialStack={() => setPendingStack(null)}
          onToggleTheme={() => setThemeMode((m) => (m === 'dark' ? 'light' : 'dark'))}
          onToggleLang={() => setLang((l) => (l === 'ar' ? 'en' : 'ar'))}
          onOpenEditor={(proj) => {
            setActiveProject(proj);
            setView('editor');
          }}
          onOpenAdmin={() => setView('admin')}
          onOpenLanding={() => setView('landing')}
          onUserUpdated={(updated) => setUser(updated)}
          onLogout={() => void handleLogout()}
        />
      )}

      {view === 'editor' && user && activeProject && (
        <IdeWorkspace
          project={activeProject}
          allowAabExport={Boolean(userPlan?.allowAabExport)}
          lang={lang}
          themeMode={themeMode}
          onBackToDashboard={() => setView('dashboard')}
          onProjectSaved={(updated) => setActiveProject(updated)}
        />
      )}

      {view === 'admin' && user?.role === 'admin' && (
        <AdminDashboard onBackToUserDashboard={() => setView('dashboard')} />
      )}

      <AuthModal
        isOpen={authModalOpen}
        initialMode={authInitialMode}
        onClose={() => setAuthModalOpen(false)}
        onAuthenticated={(u, openAdmin) => void handleAuthenticated(u, openAdmin)}
      />
    </>
  );
}
