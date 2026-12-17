import { useState } from 'react';
import {
  ArrowLeft,
  ArrowRight,
  Check,
  ChevronDown,
  Code2,
  Cpu,
  Download,
  FileCode2,
  KeyRound,
  Layers,
  Package,
  Send,
  ShieldCheck,
  Smartphone,
  Terminal,
  Wrench,
} from 'lucide-react';
import { UI_COPY } from '../i18n/translations.ts';
import type {
  AppTemplate,
  LanguageCode,
  PlatformAd,
  ProjectStack,
  SubscriptionPlan,
  UserProfile,
} from '../types/app-builder.ts';
import { apiRequest } from '../utils/api.ts';
import { sanitizeExternalUrl } from '../utils/builder-logic.ts';

interface LandingPageProps {
  lang: LanguageCode;
  user: UserProfile | null;
  templates: AppTemplate[];
  plans: SubscriptionPlan[];
  ads: PlatformAd[];
  onStartNewApp: () => void;
  onSelectStack: (stack: ProjectStack) => void;
  onSelectTemplate: (template: AppTemplate) => void;
  onOpenAuth: (mode?: 'login' | 'register' | 'admin') => void;
}

const STACK_CARDS: Array<{
  id: ProjectStack;
  name: string;
  entryFile: string;
  badge: string;
  summaryAr: string;
  summaryEn: string;
}> = [
  {
    id: 'kotlin',
    name: 'Kotlin',
    entryFile: 'app/src/main/java/MainActivity.kt',
    badge: 'Android Native • Gradle 8.7',
    summaryAr: 'اللغة الرسمية الأحدث لتطوير Android بواجهات وكود منظم مع بناء APK و AAB موقّع بالكامل.',
    summaryEn: 'Modern official Android language with Gradle 8.7 build pipeline and signed APK/AAB output.',
  },
  {
    id: 'java',
    name: 'Java 17',
    entryFile: 'app/src/main/java/MainActivity.java',
    badge: 'Android SDK 34 • OpenJDK 17',
    summaryAr: 'بيئة Java كلاسيكية متوافقة مع مكتبات AndroidX و Material Components وتجميع حقيقي.',
    summaryEn: 'Classic Java 17 Android stack with AndroidX compatibility and full Gradle compilation.',
  },
  {
    id: 'flutter',
    name: 'Dart (Flutter)',
    entryFile: 'lib/main.dart + pubspec.yaml',
    badge: 'Flutter 3 • Material 3',
    summaryAr: 'هيكل مشروع Flutter متكامل مع محرر Dart وإدارة حزم pubspec.yaml وتجهيز ربط Android.',
    summaryEn: 'Full Flutter project structure with Dart editor, pubspec.yaml packages, and Android runner.',
  },
  {
    id: 'web',
    name: 'HTML / CSS / JS',
    entryFile: 'www/index.html + Bridge APK',
    badge: 'WebView + Native JS Bridge',
    summaryAr: 'اكتب تطبيقات ويب متجاوبة مع معاينة فورية وتحويلها إلى APK حقيقي عبر Android WebView Bridge.',
    summaryEn: 'Build responsive mobile web apps with live preview compiled into a native Android WebView APK.',
  },
];

const FAQ_ITEMS = [
  {
    qAr: 'هل ملفات APK الناتجة حقيقية وقابلة للتثبيت على هاتف Android؟',
    qEn: 'Are generated APK files real and installable on Android phones?',
    aAr: 'نعم، يقوم السيرفر بتجميع مشروعك فعلياً عبر Android SDK 34 و Gradle 8.7 وتوقيع الحزمة عبر apksigner بحيث يمكنك تنزيل ملف APK وتثبيته مباشرة على أي هاتف Android.',
    aEn: 'Yes. Your source code is compiled on the server with Android SDK 34 and Gradle 8.7, then signed with apksigner so it installs directly on Android devices.',
  },
  {
    qAr: 'كيف أحدّث تطبيقي بنسخة جديدة دون فقدان بيانات المستخدمين؟',
    qEn: 'How do I release an app update without breaking existing installs?',
    aAr: 'احتفظ بنفس Package Name ونفس مفتاح التوقيع (Keystore) الخاص بالمشروع، ثم قم بزيادة Version Code و Version Name قبل الضغط على Build App.',
    aEn: 'Keep the same Package Name and project Keystore signing key, increment Version Code & Version Name, and rebuild.',
  },
  {
    qAr: 'هل يمكنني رفع مفتاح Keystore الخاص بي أو إنشاء واحد جديد؟',
    qEn: 'Can I upload my own Keystore or generate a new one?',
    aAr: 'نعم، من داخل بيئة IDE يمكنك إنشاء مفتاح Keystore جديد بصيغة PKCS12 أو رفع ملف .jks / .p12 موجود وتُشفّر بياناته على السيرفر.',
    aEn: 'Yes. Inside the IDE you can generate a new PKCS12 keystore or upload an existing .jks/.p12 file with encrypted server-side storage.',
  },
  {
    qAr: 'ما الفرق بين تصدير APK و AAB؟',
    qEn: 'What is the difference between APK and AAB exports?',
    aAr: 'صيغة APK مخصصة للتثبيت المباشر على الهواتف أو المشاركة السريعة، بينما Android App Bundle (AAB) هي الصيغة المعتمدة للنشر على متجر Google Play.',
    aEn: 'APK is for direct installation on Android phones, while AAB is the official format required by Google Play Console.',
  },
];

export function LandingPage({
  lang,
  user,
  templates,
  plans,
  ads,
  onStartNewApp,
  onSelectStack,
  onSelectTemplate,
  onOpenAuth,
}: LandingPageProps) {
  const isAr = lang === 'ar';
  const t = UI_COPY[lang];

  const [openFaq, setOpenFaq] = useState<number | null>(0);
  const [supportName, setSupportName] = useState('');
  const [supportEmail, setSupportEmail] = useState('');
  const [supportSubject, setSupportSubject] = useState('');
  const [supportMsg, setSupportMsg] = useState('');
  const [supportBusy, setSupportBusy] = useState(false);
  const [supportStatus, setSupportStatus] = useState<string | null>(null);

  const bannerAd = ads.find((a) => a.placement === 'landing_banner' && a.isActive);

  const handleSupportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setSupportBusy(true);
    setSupportStatus(null);
    try {
      await apiRequest('/api/support', {
        method: 'POST',
        body: JSON.stringify({
          name: supportName,
          email: supportEmail,
          subject: supportSubject,
          message: supportMsg,
        }),
      });
      setSupportStatus(isAr ? 'تم إرسال رسالتك إلى فريق الدعم الفني بنجاح.' : 'Support ticket submitted successfully.');
      setSupportName('');
      setSupportEmail('');
      setSupportSubject('');
      setSupportMsg('');
    } catch (err) {
      setSupportStatus(err instanceof Error ? err.message : 'Error');
    } finally {
      setSupportBusy(false);
    }
  };

  return (
    <main className="bg-slate-50 dark:bg-[#0D1117] text-slate-900 dark:text-slate-100">
      {bannerAd && (
        <div className="bg-emerald-600/10 border-b border-emerald-500/20 px-4 py-2.5 text-center text-xs sm:text-sm">
          <a
            href={sanitizeExternalUrl(bannerAd.targetUrl)}
            onClick={() => void apiRequest(`/api/ads/${bannerAd.id}/click`, { method: 'POST' }).catch(() => {})}
            className="inline-flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-medium hover:underline"
          >
            <span className="px-2 py-0.5 rounded bg-emerald-600 text-white text-[11px] font-bold">{bannerAd.badgeText}</span>
            <span>{bannerAd.title}</span>
          </a>
        </div>
      )}

      {/* Hero Section */}
      <section className="max-w-7xl mx-auto px-4 sm:px-6 pt-12 pb-16 lg:pt-20 lg:pb-24 overflow-x-hidden">
        <div className="grid lg:grid-cols-12 gap-8 lg:gap-12 items-center">
          <div className="lg:col-span-6 min-w-0 space-y-6">
            <h1 className="text-3xl sm:text-4xl lg:text-5xl font-extrabold tracking-tight leading-[1.18] text-slate-900 dark:text-white">
              {t.heroTitle}
            </h1>
            <p className="text-base sm:text-lg text-slate-600 dark:text-slate-300 leading-relaxed max-w-2xl">
              {t.heroSubtitle}
            </p>
            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="button"
                onClick={user ? onStartNewApp : () => onOpenAuth('register')}
                data-testid="hero-create-btn"
                className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-sm shadow-sm transition-colors"
              >
                <span>{t.ctaCreateProject}</span>
                {isAr ? <ArrowLeft className="w-4 h-4" /> : <ArrowRight className="w-4 h-4" />}
              </button>
              <a
                href="#stacks"
                className="inline-flex items-center gap-2 px-5 py-3 rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-[#131922] hover:bg-slate-100 dark:hover:bg-slate-800 text-sm font-semibold transition-colors"
              >
                <Code2 className="w-4 h-4 text-emerald-500" />
                <span>{t.ctaExploreIde}</span>
              </a>
            </div>
            <div className="grid grid-cols-3 gap-3 sm:gap-4 pt-4 border-t border-slate-200 dark:border-slate-800 max-w-lg">
              <div className="min-w-0">
                <p className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white font-mono">4</p>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">{isAr ? 'تقنيات تطوير فعلية' : 'Real Code Stacks'}</p>
              </div>
              <div className="min-w-0">
                <p className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white font-mono">SDK 34</p>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">{isAr ? 'تجميع Gradle 8.7' : 'Gradle 8.7 Engine'}</p>
              </div>
              <div className="min-w-0">
                <p className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white font-mono">APK / AAB</p>
                <p className="text-[11px] sm:text-xs text-slate-500 dark:text-slate-400">{isAr ? 'توقيع Keystore حقيقي' : 'Real Keystore Sign'}</p>
              </div>
            </div>
          </div>

          {/* Authentic IDE Frame */}
          <div className="lg:col-span-6 min-w-0">
            <div dir="ltr" className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-[#0D1117] text-slate-200 shadow-2xl overflow-hidden text-left">
              <div className="px-3 sm:px-4 py-2.5 bg-[#131922] border-b border-slate-800 flex items-center justify-between gap-2 text-[11px] sm:text-xs font-mono">
                <span className="text-slate-300 font-semibold truncate">MainActivity.kt — com.appbuilder.demo</span>
                <span className="text-emerald-400 shrink-0">Gradle 8.7 • APK</span>
              </div>
              <div className="grid grid-cols-1 sm:grid-cols-12 min-h-[240px] sm:min-h-[270px]">
                <div className="hidden sm:block sm:col-span-4 border-r border-slate-800 p-3 text-[11px] font-mono text-slate-400 space-y-1.5 bg-[#0B0F15] min-w-0">
                  <div className="text-slate-200 font-semibold mb-2">app/</div>
                  <div className="pl-2 text-emerald-400 truncate">MainActivity.kt</div>
                  <div className="pl-2 truncate">activity_main.xml</div>
                  <div className="pl-2 truncate">AndroidManifest.xml</div>
                  <div className="pl-2 truncate">build.gradle</div>
                  <div className="pt-3 text-slate-500 truncate">signing: release.p12</div>
                </div>
                <pre className="sm:col-span-8 min-w-0 p-3 sm:p-4 text-[11px] sm:text-[11.5px] leading-relaxed font-mono text-slate-200 overflow-x-auto">
{`package com.appbuilder.demo

import android.os.Bundle
import androidx.appcompat.app.AppCompatActivity

class MainActivity : AppCompatActivity() {
  override fun onCreate(savedInstanceState: Bundle?) {
    super.onCreate(savedInstanceState)
    setContentView(R.layout.activity_main)
  }
}`}
                </pre>
              </div>
              <div className="px-3 sm:px-4 py-2.5 bg-[#131922] border-t border-slate-800 flex items-center justify-between gap-2 text-[10px] sm:text-[11px] font-mono">
                <span className="text-emerald-400 truncate">BUILD SUCCESSFUL • apksigner verified</span>
                <span className="text-slate-400 shrink-0">v1.0.0 (1)</span>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* Supported Stacks */}
      <section id="stacks" className="py-16 border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#131922]/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="max-w-2xl mb-10">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mb-3">
              {isAr ? 'أربع بيئات برمجة حقيقية داخل محرر واحد' : 'Four Real Development Stacks in One IDE'}
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
              {isAr
                ? 'اختر التقنية التي تناسب مشروعك وابدأ كتابة الكود الفعلي مع شجرة الملفات وإدارة الاعتماديات.'
                : 'Choose the right stack for your mobile application and write production code with full Gradle/pubspec control.'}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {STACK_CARDS.map((card) => (
              <div
                key={card.id}
                className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#131922] p-5 flex flex-col justify-between hover:border-emerald-500/50 transition-colors"
              >
                <div className="space-y-3">
                  <div className="flex items-center justify-between gap-2">
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">{card.name}</h3>
                    <FileCode2 className="w-5 h-5 text-emerald-500 shrink-0" />
                  </div>
                  <p dir="ltr" className="text-[11px] font-mono text-emerald-600 dark:text-emerald-400">
                    {card.badge}
                  </p>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed">
                    {isAr ? card.summaryAr : card.summaryEn}
                  </p>
                  <p dir="ltr" className="text-[11px] font-mono text-slate-500 dark:text-slate-400 pt-1 truncate">
                    {card.entryFile}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => onSelectStack(card.id)}
                  className="mt-5 w-full py-2 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-emerald-600 hover:text-white hover:border-emerald-600 text-xs font-bold transition-colors"
                >
                  {isAr ? `ابدأ بمشروع ${card.name}` : `Start ${card.name} Project`}
                </button>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* IDE Capabilities */}
      <section id="ide" className="py-16 max-w-7xl mx-auto px-4 sm:px-6">
        <div className="max-w-2xl mb-10">
          <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mb-3">
            {isAr ? 'بيئة تطوير احترافية مستوحاة من Android Studio' : 'Android Studio-Grade Code Workspace'}
          </h2>
          <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
            {isAr
              ? 'أدوات منظمة للمبرمج دون أي تشتيت أو قوائم عشوائية.'
              : 'Structured engineering tools without cluttered menus or visual noise.'}
          </p>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
          {[
            {
              icon: Code2,
              titleAr: 'محرر CodeMirror 6 متعدد التبويبات',
              titleEn: 'Tabbed CodeMirror 6 Editor',
              descAr: 'تلوين لغوي دقيق لـ Java و Kotlin و Dart و XML و Gradle و HTML/CSS/JS مع إكمال تلقائي وبحث عبر كل الملفات.',
              descEn: 'Syntax highlighting for Java, Kotlin, Dart, XML, Gradle, and Web files with autocompletion and project-wide search.',
            },
            {
              icon: Layers,
              titleAr: 'إدارة Gradle و SDK والأذونات',
              titleEn: 'Gradle, SDK & Manifest Control',
              descAr: 'أضف مكتبات implementation أو pubspec، وحدد minSdk و targetSdk وأذونات AndroidManifest بوضوح.',
              descEn: 'Manage Gradle or pubspec dependencies, configure minSdk/targetSdk, and toggle AndroidManifest permissions cleanly.',
            },
            {
              icon: Terminal,
              titleAr: 'تشخيص الأخطاء ومعاينة WebView',
              titleEn: 'Diagnostics & WebView Preview',
              descAr: 'انتقل مباشرة إلى سطر الخطأ من تبويب Problems أو سجلات Gradle، وشاهد معاينة حية لمشاريع الويب.',
              descEn: 'Jump directly to file:line build diagnostics and test HTML/CSS/JS projects inside a sandboxed WebView preview.',
            },
          ].map((feat) => {
            const Icon = feat.icon;
            return (
              <div key={feat.titleEn} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] p-6 space-y-3">
                <div className="w-10 h-10 rounded-xl bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 flex items-center justify-center">
                  <Icon className="w-5 h-5" />
                </div>
                <h3 className="text-base font-bold text-slate-900 dark:text-white">
                  {isAr ? feat.titleAr : feat.titleEn}
                </h3>
                <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                  {isAr ? feat.descAr : feat.descEn}
                </p>
              </div>
            );
          })}
        </div>
      </section>

      {/* Real Build, Signing & Installation Flow */}
      <section id="signing" className="py-16 border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#131922]/50">
        <div className="max-w-7xl mx-auto px-4 sm:px-6">
          <div className="max-w-2xl mb-10">
            <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mb-3">
              {isAr ? 'من كتابة الكود إلى التثبيت على الهاتف' : 'From Source Code to Phone Installation'}
            </h2>
            <p className="text-sm sm:text-base text-slate-600 dark:text-slate-400">
              {isAr
                ? 'دورة بناء متكاملة تضمن حزم APK موقّعة صالحة للتثبيت وتحديثات متوافقة مع إصداراتك السابقة.'
                : 'A complete release pipeline producing signed APKs ready for direct Android installation and seamless updates.'}
            </p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-5">
            {[
              {
                icon: Wrench,
                step: '01',
                titleAr: 'حفظ ومراجعة المشروع',
                titleEn: 'Save & Validate',
                descAr: 'تحفظ المنصة جميع ملفات الكود تلقائياً في قاعدة البيانات مع التحقق من Package Name.',
                descEn: 'Every file edit is persisted automatically with Package Name and manifest validation.',
              },
              {
                icon: Cpu,
                step: '02',
                titleAr: 'الضغط على Build App',
                titleEn: 'Compile on Server',
                descAr: 'يبدأ خادم البناء تجميع المشروع فعلياً عبر Gradle و Android SDK مع نسبة تقدم وسجلات مباشرة.',
                descEn: 'Server Gradle & Android SDK compilation runs with live progress and full logs.',
              },
              {
                icon: KeyRound,
                step: '03',
                titleAr: 'توقيع Keystore و APK / AAB',
                titleEn: 'Keystore Signing',
                descAr: 'يُوقّع التطبيق بمفتاحك الخاص أو مفتاح المشروع الثابت مع بصمة SHA-256 قابلة للتحقق.',
                descEn: 'Artifacts are signed with your custom or persistent project Keystore and SHA-256 verified.',
              },
              {
                icon: Smartphone,
                step: '04',
                titleAr: 'تثبيت وتحديثات متتالية',
                titleEn: 'Install & Update',
                descAr: 'نزّل ملف APK وثبّته على هاتفك، وعند ترقية Version Code يتحدث التطبيق بسلاسة.',
                descEn: 'Download APK to your Android phone and release future updates by bumping Version Code.',
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <div key={item.step} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#131922] p-5 space-y-3">
                  <div className="flex items-center justify-between">
                    <span className="font-mono text-xs font-bold text-emerald-600 dark:text-emerald-400">{item.step}</span>
                    <Icon className="w-5 h-5 text-slate-400" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {isAr ? item.titleAr : item.titleEn}
                  </h3>
                  <p className="text-xs sm:text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                    {isAr ? item.descAr : item.descEn}
                  </p>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Starter Templates */}
      {templates.length > 0 && (
        <section className="py-16 max-w-7xl mx-auto px-4 sm:px-6">
          <div className="flex items-center justify-between gap-4 mb-8">
            <div>
              <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white">
                {isAr ? 'مشاريع بداية جاهزة للتطوير' : 'Starter Code Templates'}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                {isAr ? 'اختر هيكلاً برمجياً وافتحه مباشرة داخل المحرر.' : 'Pick a clean code starter and open it straight in the IDE.'}
              </p>
            </div>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-5">
            {templates.map((tpl) => (
              <div key={tpl.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] overflow-hidden flex flex-col justify-between">
                <div className="p-5 space-y-2.5">
                  <div className="flex items-center justify-between">
                    <span className="text-[11px] font-mono font-bold uppercase px-2 py-0.5 rounded bg-emerald-500/15 text-emerald-600 dark:text-emerald-400">
                      {tpl.stack}
                    </span>
                    <Package className="w-4 h-4 text-slate-400" />
                  </div>
                  <h3 className="text-base font-bold text-slate-900 dark:text-white">
                    {isAr ? tpl.titleAr : tpl.titleEn}
                  </h3>
                  <p className="text-xs text-slate-600 dark:text-slate-400 leading-relaxed">
                    {tpl.descriptionAr}
                  </p>
                </div>
                <div className="px-5 pb-5">
                  <button
                    type="button"
                    onClick={() => onSelectTemplate(tpl)}
                    className="w-full py-2 rounded-lg bg-slate-900 dark:bg-slate-800 hover:bg-emerald-600 text-white text-xs font-semibold transition-colors"
                  >
                    {isAr ? 'فتح في بيئة IDE' : 'Open in IDE'}
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Plans */}
      {plans.length > 0 && (
        <section id="pricing" className="py-16 border-t border-slate-200 dark:border-slate-800/80 bg-white dark:bg-[#131922]/50">
          <div className="max-w-7xl mx-auto px-4 sm:px-6">
            <div className="text-center max-w-xl mx-auto mb-10">
              <h2 className="text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white mb-2">
                {isAr ? 'خطط المطورين' : 'Developer Plans'}
              </h2>
              <p className="text-sm text-slate-600 dark:text-slate-400">
                {isAr ? 'ابدأ مجاناً مع بناء APK و AAB حقيقي، وقم بالترقية مع نمو مشاريعك.' : 'Start building real APK and AAB packages for free.'}
              </p>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              {plans.map((p) => (
                <div key={p.id} className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-[#131922] p-6 flex flex-col justify-between space-y-5">
                  <div className="space-y-3">
                    <h3 className="text-lg font-bold text-slate-900 dark:text-white">
                      {isAr ? p.nameAr : p.nameEn}
                    </h3>
                    <div className="flex items-baseline gap-1">
                      <span className="text-3xl font-extrabold font-mono text-slate-900 dark:text-white">${p.priceMonthly}</span>
                      <span className="text-xs text-slate-500">/{isAr ? 'شهرياً' : 'mo'}</span>
                    </div>
                    <p className="text-xs text-slate-600 dark:text-slate-400">{p.descriptionAr}</p>
                    <ul className="space-y-2 pt-2 text-xs text-slate-700 dark:text-slate-300">
                      <li className="flex items-center gap-2"><Check className="w-4 h-4 text-emerald-500" /> {p.maxProjects} {isAr ? 'مشروع نشط' : 'active projects'}</li>
                      <li className="flex items-center gap-2"><Check className="w-4 h-4 text-emerald-500" /> {p.maxBuildsPerMonth} {isAr ? 'عملية بناء شهرية' : 'builds / month'}</li>
                      <li className="flex items-center gap-2"><Check className="w-4 h-4 text-emerald-500" /> {p.allowAabExport ? (isAr ? 'تصدير APK + Google Play AAB' : 'APK + Google Play AAB Export') : (isAr ? 'تصدير APK' : 'APK Export')}</li>
                      <li className="flex items-center gap-2"><Check className="w-4 h-4 text-emerald-500" /> {p.maxAiGenerations} {isAr ? 'عملية توليد كود AI' : 'AI code generations'}</li>
                    </ul>
                  </div>
                  <button
                    type="button"
                    onClick={user ? onStartNewApp : () => onOpenAuth('register')}
                    className="w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors"
                  >
                    {isAr ? 'ابدأ بهذه الباقة' : 'Get Started'}
                  </button>
                </div>
              ))}
            </div>
          </div>
        </section>
      )}

      {/* FAQ + Support */}
      <section id="support" className="py-16 max-w-7xl mx-auto px-4 sm:px-6">
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-10">
          <div className="lg:col-span-6 space-y-4">
            <h2 className="text-2xl font-extrabold text-slate-900 dark:text-white mb-4">
              {isAr ? 'الأسئلة الشائعة' : 'Frequently Asked Questions'}
            </h2>
            <div className="space-y-2.5">
              {FAQ_ITEMS.map((item, idx) => {
                const open = openFaq === idx;
                return (
                  <div key={item.qEn} className="rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] overflow-hidden">
                    <button
                      type="button"
                      onClick={() => setOpenFaq(open ? null : idx)}
                      className="w-full px-4 py-3.5 flex items-center justify-between gap-3 text-right text-sm font-bold text-slate-900 dark:text-white"
                    >
                      <span>{isAr ? item.qAr : item.qEn}</span>
                      <ChevronDown className={`w-4 h-4 text-slate-400 shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
                    </button>
                    {open && (
                      <div className="px-4 pb-4 text-xs sm:text-sm text-slate-600 dark:text-slate-300 leading-relaxed border-t border-slate-100 dark:border-slate-800/70 pt-3">
                        {isAr ? item.aAr : item.aEn}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>

          <div className="lg:col-span-6">
            <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#131922] p-6">
              <div className="flex items-center gap-2 mb-4">
                <ShieldCheck className="w-5 h-5 text-emerald-500" />
                <h2 className="text-xl font-extrabold text-slate-900 dark:text-white">
                  {isAr ? 'الدعم الفني للمطورين' : 'Developer Support'}
                </h2>
              </div>
              <form onSubmit={(e) => void handleSupportSubmit(e)} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <input
                    type="text"
                    required
                    value={supportName}
                    onChange={(e) => setSupportName(e.target.value)}
                    placeholder={isAr ? 'الاسم الكامل' : 'Full Name'}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                  />
                  <input
                    type="email"
                    required
                    value={supportEmail}
                    onChange={(e) => setSupportEmail(e.target.value)}
                    placeholder={isAr ? 'البريد الإلكتروني' : 'Email Address'}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                  />
                </div>
                <input
                  type="text"
                  required
                  value={supportSubject}
                  onChange={(e) => setSupportSubject(e.target.value)}
                  placeholder={isAr ? 'موضوع الرسالة' : 'Subject'}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900"
                />
                <textarea
                  rows={4}
                  required
                  minLength={6}
                  value={supportMsg}
                  onChange={(e) => setSupportMsg(e.target.value)}
                  placeholder={isAr ? 'اشرح المشكلة أو استفسارك التقني...' : 'Describe your technical question...'}
                  className="w-full px-3 py-2 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 resize-none"
                />
                {supportStatus && (
                  <p className="text-xs font-medium text-emerald-600 dark:text-emerald-400">{supportStatus}</p>
                )}
                <button
                  type="submit"
                  disabled={supportBusy}
                  className="inline-flex items-center justify-center gap-2 w-full py-2.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 disabled:opacity-60 text-white text-sm font-bold transition-colors"
                >
                  <Send className="w-4 h-4" />
                  <span>{supportBusy ? (isAr ? 'جاري الإرسال...' : 'Sending...') : isAr ? 'إرسال تذكرة الدعم' : 'Send Support Ticket'}</span>
                </button>
              </form>
            </div>
          </div>
        </div>
      </section>

      <footer className="border-t border-slate-200 dark:border-slate-800 py-8 text-center text-xs text-slate-500 dark:text-slate-400">
        <div className="max-w-7xl mx-auto px-4 flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2 font-bold text-slate-700 dark:text-slate-200">
            <Download className="w-4 h-4 text-emerald-500" />
            <span>App Builder IDE</span>
          </div>
          <p>© {new Date().getFullYear()} App Builder. {isAr ? 'بيئة تطوير تطبيقات Android بالكود.' : 'Android Code IDE & Build Studio.'}</p>
        </div>
      </footer>
    </main>
  );
}
