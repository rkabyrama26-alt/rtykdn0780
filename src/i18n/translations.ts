import type { LanguageCode } from '../types/app-builder.ts';

export const UI_COPY: Record<
  LanguageCode,
  {
    brand: string;
    navStacks: string;
    navIde: string;
    navSigning: string;
    navPricing: string;
    navSupport: string;
    openIde: string;
    dashboard: string;
    heroTitle: string;
    heroSubtitle: string;
    ctaCreateProject: string;
    ctaExploreIde: string;
    login: string;
    register: string;
    lightMode: string;
    darkMode: string;
    switchLang: string;
  }
> = {
  ar: {
    brand: 'App Builder',
    navStacks: 'التقنيات',
    navIde: 'بيئة IDE',
    navSigning: 'البناء والتوقيع',
    navPricing: 'الباقات',
    navSupport: 'الدعم',
    openIde: 'فتح مساحة العمل',
    dashboard: 'المشاريع ولوحة التحكم',
    heroTitle: 'بيئة تطوير تطبيقات Android متكاملة بالكود وبناء APK حقيقي',
    heroSubtitle:
      'اكتب مشاريعك بلغات Java و Kotlin و Dart (Flutter) و HTML/CSS/JavaScript داخل محرر برمجي مستوحى من Android Studio، مع إدارة ملفات Gradle وتوقيع Keystore وتصدير APK و AAB جاهزة للتثبيت على الهاتف.',
    ctaCreateProject: 'إنشاء مشروع جديد',
    ctaExploreIde: 'استعراض التقنيات المدعومة',
    login: 'تسجيل الدخول',
    register: 'حساب مطور جديد',
    lightMode: 'الوضع الفاتح',
    darkMode: 'الوضع الداكن',
    switchLang: 'English',
  },
  en: {
    brand: 'App Builder',
    navStacks: 'Stacks',
    navIde: 'Code IDE',
    navSigning: 'Build & Sign',
    navPricing: 'Plans',
    navSupport: 'Support',
    openIde: 'Open Workspace',
    dashboard: 'Projects & Dashboard',
    heroTitle: 'Android Studio-Inspired Code IDE with Real APK & AAB Builds',
    heroSubtitle:
      'Write real Java, Kotlin, Dart (Flutter), and HTML/CSS/JavaScript Android apps inside a multi-file code editor with Gradle dependency management, Keystore signing, and installable APK/AAB builds.',
    ctaCreateProject: 'Create New Project',
    ctaExploreIde: 'Explore Supported Stacks',
    login: 'Sign In',
    register: 'Developer Sign Up',
    lightMode: 'Light Mode',
    darkMode: 'Dark Mode',
    switchLang: 'العربية',
  },
};
