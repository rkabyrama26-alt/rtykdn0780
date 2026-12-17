import { useEffect, useState } from 'react';
import {
  ArrowRight,
  Layers,
  MessageSquare,
  Package,
  Plus,
  Server,
  Shield,
  Trash2,
  Users,
} from 'lucide-react';
import type {
  AppTemplate,
  PlatformAd,
  ProjectStack,
  SubscriptionPlan,
  SupportTicket,
} from '../types/app-builder.ts';
import { apiRequest } from '../utils/api.ts';

interface AdminDashboardProps {
  onBackToUserDashboard: () => void;
}

interface AdminOverview {
  stats: {
    usersCount: number;
    projectsCount: number;
    buildsCount: number;
    templatesCount: number;
    openTicketsCount: number;
  };
  serverTelemetry: {
    platform: string;
    arch: string;
    nodeVersion: string;
    cpuCount: number;
    memoryTotalMb: number;
    memoryUsedMb: number;
    memoryUsagePct: number;
  };
}

export function AdminDashboard({ onBackToUserDashboard }: AdminDashboardProps) {
  const [tab, setTab] = useState<'overview' | 'users' | 'projects' | 'builds' | 'templates' | 'plans' | 'tickets'>('overview');
  const [overview, setOverview] = useState<AdminOverview | null>(null);
  const [usersList, setUsersList] = useState<Array<{ id: number; email: string; username: string; role: string; status: string; planNameAr: string }>>([]);
  const [projectsList, setProjectsList] = useState<Array<{ id: number; name: string; stack: string; packageName: string; versionName: string; status: string; ownerEmail: string }>>([]);
  const [buildsList, setBuildsList] = useState<Array<{ id: number; appName: string; stack: string; format: string; buildMode: string; status: string; ownerEmail: string }>>([]);
  const [templatesList, setTemplatesList] = useState<AppTemplate[]>([]);
  const [plansList, setPlansList] = useState<SubscriptionPlan[]>([]);
  const [adsList, setAdsList] = useState<PlatformAd[]>([]);
  const [ticketsList, setTicketsList] = useState<SupportTicket[]>([]);

  const [tplStack, setTplStack] = useState<ProjectStack>('kotlin');
  const [tplTitleAr, setTplTitleAr] = useState('');
  const [tplDescAr, setTplDescAr] = useState('');

  const loadAll = async () => {
    const [ov, us, pr, bu, tp, pl, ad, tk] = await Promise.all([
      apiRequest<AdminOverview>('/api/admin/overview', { requireAuth: true }),
      apiRequest<{ users: typeof usersList }>('/api/admin/users', { requireAuth: true }),
      apiRequest<{ projects: typeof projectsList }>('/api/admin/projects', { requireAuth: true }),
      apiRequest<{ builds: typeof buildsList }>('/api/admin/builds', { requireAuth: true }),
      apiRequest<{ templates: AppTemplate[] }>('/api/admin/templates', { requireAuth: true }),
      apiRequest<{ plans: SubscriptionPlan[] }>('/api/admin/plans', { requireAuth: true }),
      apiRequest<{ ads: PlatformAd[] }>('/api/admin/ads', { requireAuth: true }),
      apiRequest<{ tickets: SupportTicket[] }>('/api/admin/tickets', { requireAuth: true }),
    ]);
    setOverview(ov);
    setUsersList(us.users);
    setProjectsList(pr.projects);
    setBuildsList(bu.builds);
    setTemplatesList(tp.templates);
    setPlansList(pl.plans);
    setAdsList(ad.ads);
    setTicketsList(tk.tickets);
  };

  useEffect(() => {
    void loadAll();
  }, []);

  const handleToggleUserStatus = async (u: { id: number; status: string }) => {
    const next = u.status === 'active' ? 'suspended' : 'active';
    await apiRequest(`/api/admin/users/${u.id}`, {
      method: 'PATCH',
      requireAuth: true,
      body: JSON.stringify({ status: next }),
    });
    await loadAll();
  };

  const handleCreateTemplate = async (e: React.FormEvent) => {
    e.preventDefault();
    await apiRequest('/api/admin/templates', {
      method: 'POST',
      requireAuth: true,
      body: JSON.stringify({
        stack: tplStack,
        titleAr: tplTitleAr,
        descriptionAr: tplDescAr,
      }),
    });
    setTplTitleAr('');
    setTplDescAr('');
    await loadAll();
  };

  const handleDeleteTemplate = async (id: number) => {
    await apiRequest(`/api/admin/templates/${id}`, { method: 'DELETE', requireAuth: true });
    await loadAll();
  };

  const handleUpdateTicket = async (id: number, status: string) => {
    await apiRequest(`/api/admin/tickets/${id}`, {
      method: 'PATCH',
      requireAuth: true,
      body: JSON.stringify({ status }),
    });
    await loadAll();
  };

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-[#0D1117] text-slate-900 dark:text-slate-100">
      <header className="border-b border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] px-4 sm:px-6 h-16 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <Shield className="w-5 h-5 text-emerald-500" />
          <h1 className="font-bold text-base">لوحة إدارة App Builder</h1>
        </div>
        <button type="button" onClick={onBackToUserDashboard} className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold">
          <ArrowRight className="w-4 h-4" />
          <span>العودة إلى المشاريع</span>
        </button>
      </header>

      <div className="max-w-7xl mx-auto px-4 sm:px-6 py-6 space-y-6">
        <div className="flex flex-wrap gap-2">
          {[
            { id: 'overview' as const, label: 'نظرة عامة', icon: Server },
            { id: 'users' as const, label: 'المستخدمون', icon: Users },
            { id: 'projects' as const, label: 'المشاريع', icon: Layers },
            { id: 'builds' as const, label: 'سجل البناء', icon: Package },
            { id: 'templates' as const, label: 'القوالب', icon: Plus },
            { id: 'plans' as const, label: 'الباقات والإعلانات', icon: Shield },
            { id: 'tickets' as const, label: 'تذاكر الدعم', icon: MessageSquare },
          ].map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setTab(item.id)}
                className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-semibold ${
                  tab === item.id ? 'bg-emerald-600 text-white' : 'bg-white dark:bg-[#131922] border border-slate-200 dark:border-slate-800'
                }`}
              >
                <Icon className="w-3.5 h-3.5" />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>

        {tab === 'overview' && overview && (
          <div className="grid grid-cols-2 md:grid-cols-5 gap-4">
            {[
              { label: 'المستخدمون', val: overview.stats.usersCount },
              { label: 'المشاريع', val: overview.stats.projectsCount },
              { label: 'عمليات البناء', val: overview.stats.buildsCount },
              { label: 'القوالب', val: overview.stats.templatesCount },
              { label: 'تذاكر مفتوحة', val: overview.stats.openTicketsCount },
            ].map((s) => (
              <div key={s.label} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] p-4">
                <p className="text-xs text-slate-500">{s.label}</p>
                <p className="text-2xl font-extrabold font-mono mt-1">{s.val}</p>
              </div>
            ))}
          </div>
        )}

        {tab === 'users' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] divide-y divide-slate-200 dark:divide-slate-800">
            {usersList.map((u) => (
              <div key={u.id} className="p-4 flex items-center justify-between gap-4 text-xs">
                <div>
                  <p className="font-bold">{u.username} ({u.role})</p>
                  <p className="text-slate-500">{u.email} • {u.planNameAr}</p>
                </div>
                <button type="button" onClick={() => void handleToggleUserStatus(u)} className="px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 font-semibold">
                  {u.status === 'active' ? 'إيقاف الحساب' : 'تفعيل الحساب'}
                </button>
              </div>
            ))}
          </div>
        )}

        {tab === 'projects' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] divide-y divide-slate-200 dark:divide-slate-800">
            {projectsList.map((p) => (
              <div key={p.id} className="p-4 flex items-center justify-between gap-4 text-xs">
                <div>
                  <p className="font-bold">{p.name} <span className="font-mono text-emerald-500">[{p.stack}]</span></p>
                  <p dir="ltr" className="text-slate-500 font-mono">{p.packageName} • v{p.versionName} • {p.ownerEmail}</p>
                </div>
                <span className="font-mono">{p.status}</span>
              </div>
            ))}
          </div>
        )}

        {tab === 'builds' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] divide-y divide-slate-200 dark:divide-slate-800">
            {buildsList.map((b) => (
              <div key={b.id} className="p-4 flex items-center justify-between gap-4 text-xs">
                <div>
                  <p className="font-bold">{b.appName} — {b.format.toUpperCase()} ({b.buildMode})</p>
                  <p className="text-slate-500 font-mono">{b.stack} • {b.ownerEmail}</p>
                </div>
                <span className="font-mono">{b.status}</span>
              </div>
            ))}
          </div>
        )}

        {tab === 'templates' && (
          <div className="space-y-4">
            <form onSubmit={(e) => void handleCreateTemplate(e)} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] p-4 grid grid-cols-1 md:grid-cols-4 gap-3">
              <select value={tplStack} onChange={(e) => setTplStack(e.target.value as ProjectStack)} className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
                <option value="kotlin">Kotlin</option>
                <option value="java">Java</option>
                <option value="flutter">Flutter (Dart)</option>
                <option value="web">Web (HTML/CSS/JS)</option>
              </select>
              <input type="text" required value={tplTitleAr} onChange={(e) => setTplTitleAr(e.target.value)} placeholder="عنوان القالب" className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900" />
              <input type="text" required value={tplDescAr} onChange={(e) => setTplDescAr(e.target.value)} placeholder="وصف مختصر" className="px-3 py-2 text-xs rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900" />
              <button type="submit" className="px-4 py-2 rounded-lg bg-emerald-600 text-white text-xs font-bold">إضافة قالب</button>
            </form>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] divide-y divide-slate-200 dark:divide-slate-800">
              {templatesList.map((tpl) => (
                <div key={tpl.id} className="p-4 flex items-center justify-between text-xs">
                  <div>
                    <p className="font-bold">{tpl.titleAr} [{tpl.stack}]</p>
                    <p className="text-slate-500">{tpl.descriptionAr}</p>
                  </div>
                  <button type="button" onClick={() => void handleDeleteTemplate(tpl.id)} className="text-red-500 p-1.5">
                    <Trash2 className="w-4 h-4" />
                  </button>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'plans' && (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] p-4 space-y-2">
              <h3 className="font-bold text-sm">الباقات ({plansList.length})</h3>
              {plansList.map((p) => (
                <div key={p.id} className="p-2.5 rounded border border-slate-200 dark:border-slate-800 text-xs flex justify-between">
                  <span>{p.nameAr} (${p.priceMonthly})</span>
                  <span className="font-mono">{p.maxProjects} proj / {p.maxBuildsPerMonth} builds</span>
                </div>
              ))}
            </div>
            <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] p-4 space-y-2">
              <h3 className="font-bold text-sm">الإعلانات ({adsList.length})</h3>
              {adsList.map((a) => (
                <div key={a.id} className="p-2.5 rounded border border-slate-200 dark:border-slate-800 text-xs flex justify-between">
                  <span>{a.title}</span>
                  <span className="font-mono">{a.clicks} clicks</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'tickets' && (
          <div className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] divide-y divide-slate-200 dark:divide-slate-800">
            {ticketsList.map((t) => (
              <div key={t.id} className="p-4 flex items-center justify-between gap-4 text-xs">
                <div>
                  <p className="font-bold">{t.subject} — {t.name} ({t.email})</p>
                  <p className="text-slate-500 mt-1">{t.message}</p>
                </div>
                <select value={t.status} onChange={(e) => void handleUpdateTicket(t.id, e.target.value)} className="px-2.5 py-1.5 rounded border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900">
                  <option value="open">مفتوحة</option>
                  <option value="in_progress">قيد المعالجة</option>
                  <option value="resolved">تم الحل</option>
                  <option value="closed">مغلقة</option>
                </select>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
