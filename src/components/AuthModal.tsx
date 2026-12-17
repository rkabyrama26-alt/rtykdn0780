import { useEffect, useState } from 'react';
import { X, Mail, Lock, User, ShieldCheck, KeyRound, ArrowRight } from 'lucide-react';
import { signInWithGoogle } from '../lib/firebase.ts';
import { apiRequest, setMemoryAuthToken } from '../utils/api.ts';
import type { UserProfile } from '../types/app-builder.ts';

type AuthMode = 'login' | 'register' | 'forgot' | 'reset' | 'admin';

interface AuthModalProps {
  isOpen: boolean;
  initialMode?: AuthMode;
  onClose: () => void;
  onAuthenticated: (user: UserProfile, openAdmin?: boolean) => void;
}

export function AuthModal({
  isOpen,
  initialMode = 'login',
  onClose,
  onAuthenticated,
}: AuthModalProps) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [email, setEmail] = useState('');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [resetCode, setResetCode] = useState('');
  const [adminPasscode, setAdminPasscode] = useState('');
  const [adminStatus, setAdminStatus] = useState<{
    claimed: boolean;
    hasEnvPasscode: boolean;
    bootstrapEmail: string;
  } | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    setMode(initialMode);
    setError(null);
    setNotice(null);
  }, [initialMode, isOpen]);

  useEffect(() => {
    if (isOpen && mode === 'admin') {
      apiRequest<{ claimed: boolean; hasEnvPasscode: boolean; bootstrapEmail: string }>(
        '/api/auth/admin/status',
      )
        .then((res) => {
          setAdminStatus(res);
          if (!email) setEmail(res.bootstrapEmail);
        })
        .catch(() => {
          // Ignore status fetch error
        });
    }
  }, [isOpen, mode, email]);

  if (!isOpen) return null;

  const handleEmailLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ email, password }),
      });
      setMemoryAuthToken(res.token);
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول.');
    } finally {
      setLoading(false);
    }
  };

  const handleRegister = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/register', {
        method: 'POST',
        body: JSON.stringify({ email, username, password }),
      });
      setMemoryAuthToken(res.token);
      onAuthenticated(res.user);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إنشاء الحساب.');
    } finally {
      setLoading(false);
    }
  };

  const handleForgot = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ email }),
      });
      setNotice(res.message);
      setMode('reset');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إرسال طلب الاستعادة.');
    } finally {
      setLoading(false);
    }
  };

  const handleReset = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setNotice(null);
    setLoading(true);
    try {
      await apiRequest('/api/auth/reset-password', {
        method: 'POST',
        body: JSON.stringify({ email, code: resetCode, newPassword: password }),
      });
      setNotice('تم تحديث كلمة المرور بنجاح. يمكنك تسجيل الدخول الآن.');
      setMode('login');
      setPassword('');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر إعادة تعيين كلمة المرور.');
    } finally {
      setLoading(false);
    }
  };

  const handleGoogleSignIn = async () => {
    setError(null);
    setLoading(true);
    try {
      await signInWithGoogle();
      setMemoryAuthToken(null);
      const res = await apiRequest<{ user: UserProfile }>('/api/auth/google', {
        method: 'POST',
        requireAuth: true,
      });
      onAuthenticated(res.user, res.user.role === 'admin' && mode === 'admin');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر تسجيل الدخول عبر Google.');
    } finally {
      setLoading(false);
    }
  };

  const handleAdminClaimOrLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      if (adminStatus?.claimed && !adminStatus.hasEnvPasscode) {
        const res = await apiRequest<{ token: string; user: UserProfile }>('/api/auth/login', {
          method: 'POST',
          body: JSON.stringify({ email, password }),
        });
        if (res.user.role !== 'admin') {
          throw new Error('هذا الحساب لا يملك صلاحيات المدير.');
        }
        setMemoryAuthToken(res.token);
        onAuthenticated(res.user, true);
        onClose();
      } else {
        const claimRes = await apiRequest<{ token: string }>('/api/auth/admin/claim', {
          method: 'POST',
          body: JSON.stringify({ email, password, passcode: adminPasscode }),
        });
        setMemoryAuthToken(claimRes.token);
        const me = await apiRequest<{ user: UserProfile }>('/api/auth/me', { requireAuth: true });
        onAuthenticated(me.user, true);
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الدخول إلى لوحة المدير.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 backdrop-blur-sm p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="auth-modal-title"
    >
      <div className="w-full max-w-md rounded-2xl bg-white dark:bg-[#111520] border border-slate-200 dark:border-slate-800 p-6 shadow-2xl">
        <div className="flex items-center justify-between mb-5">
          <h2 id="auth-modal-title" className="text-xl font-bold text-slate-900 dark:text-white">
            {mode === 'login' && 'تسجيل الدخول إلى App Builder'}
            {mode === 'register' && 'إنشاء حساب مطور جديد'}
            {mode === 'forgot' && 'استعادة كلمة المرور'}
            {mode === 'reset' && 'تعيين كلمة مرور جديدة'}
            {mode === 'admin' && 'بوابة إدارة المنصة'}
          </h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="إغلاق نافذة الحساب"
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 dark:hover:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Mode Switcher */}
        <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-900 rounded-lg mb-5">
          <button
            type="button"
            onClick={() => { setMode('login'); setError(null); }}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              mode === 'login'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            دخول
          </button>
          <button
            type="button"
            onClick={() => { setMode('register'); setError(null); }}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              mode === 'register'
                ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            حساب جديد
          </button>
          <button
            type="button"
            onClick={() => { setMode('admin'); setError(null); }}
            className={`flex-1 py-1.5 text-xs font-semibold rounded-md transition-colors ${
              mode === 'admin'
                ? 'bg-white dark:bg-slate-800 text-emerald-600 dark:text-emerald-400 shadow-sm'
                : 'text-slate-600 dark:text-slate-400'
            }`}
          >
            الإدارة
          </button>
        </div>

        {error && (
          <div className="mb-4 p-3 rounded-lg bg-red-500/10 border border-red-500/30 text-red-600 dark:text-red-400 text-sm">
            {error}
          </div>
        )}
        {notice && (
          <div className="mb-4 p-3 rounded-lg bg-emerald-500/10 border border-emerald-500/30 text-emerald-700 dark:text-emerald-400 text-sm">
            {notice}
          </div>
        )}

        {(mode === 'login' || mode === 'register') && (
          <>
            <form onSubmit={mode === 'login' ? handleEmailLogin : handleRegister} className="space-y-4">
              {mode === 'register' && (
                <div>
                  <label htmlFor="auth-username" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                    اسم المستخدم
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute top-3 right-3" />
                    <input
                      id="auth-username"
                      type="text"
                      required
                      value={username}
                      onChange={(e) => setUsername(e.target.value)}
                      placeholder="مثال: أحمد العتيبي"
                      className="w-full pr-9 pl-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                    />
                  </div>
                </div>
              )}

              <div>
                <label htmlFor="auth-email" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  البريد الإلكتروني
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute top-3 right-3" />
                  <input
                    id="auth-email"
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@example.com"
                    className="w-full pr-9 pl-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="auth-password" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  كلمة المرور
                </label>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute top-3 right-3" />
                  <input
                    id="auth-password"
                    type="password"
                    required
                    minLength={8}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="8 أحرف على الأقل"
                    className="w-full pr-9 pl-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-amber-500"
                  />
                </div>
              </div>

              {mode === 'login' && (
                <div className="flex justify-end">
                  <button
                    type="button"
                    onClick={() => setMode('forgot')}
                    className="text-xs text-amber-600 dark:text-amber-400 hover:underline"
                  >
                    نسيت كلمة المرور؟
                  </button>
                </div>
              )}

              <button
                type="submit"
                disabled={loading}
                className="w-full py-2.5 px-4 rounded-lg bg-amber-600 hover:bg-amber-500 disabled:opacity-60 text-white text-sm font-semibold transition-colors"
              >
                {loading
                  ? 'جاري المعالجة...'
                  : mode === 'login'
                    ? 'تسجيل الدخول'
                    : 'إنشاء الحساب'}
              </button>
            </form>

            <div className="my-4 flex items-center gap-3 text-xs text-slate-400">
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
              <span>أو</span>
              <div className="flex-1 h-px bg-slate-200 dark:bg-slate-800" />
            </div>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-slate-800 dark:text-slate-100 text-sm font-medium transition-colors"
            >
              المتابعة باستخدام حساب Google
            </button>
          </>
        )}

        {mode === 'forgot' && (
          <form onSubmit={handleForgot} className="space-y-4">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              أدخل بريدك الإلكتروني لإصدار طلب استعادة كلمة المرور، ثم أدخل رمز التحقق لتعيين كلمة مرور جديدة.
            </p>
            <div>
              <label htmlFor="forgot-email" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                البريد الإلكتروني
              </label>
              <input
                id="forgot-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-sm font-semibold"
            >
              {loading ? 'جاري الإرسال...' : 'طلب رمز الاستعادة'}
            </button>
            <button
              type="button"
              onClick={() => setMode('login')}
              className="w-full py-2 text-xs text-slate-500 hover:text-slate-800 dark:hover:text-slate-200 flex items-center justify-center gap-1"
            >
              <ArrowRight className="w-3.5 h-3.5" />
              العودة لتسجيل الدخول
            </button>
          </form>
        )}

        {mode === 'reset' && (
          <form onSubmit={handleReset} className="space-y-4">
            <div>
              <label htmlFor="reset-code" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                رمز التحقق
              </label>
              <input
                id="reset-code"
                type="text"
                required
                value={resetCode}
                onChange={(e) => setResetCode(e.target.value)}
                placeholder="أدخل الرمز المرسل إليك"
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white font-mono"
              />
            </div>
            <div>
              <label htmlFor="reset-pwd" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                كلمة المرور الجديدة
              </label>
              <input
                id="reset-pwd"
                type="password"
                required
                minLength={8}
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
              />
            </div>
            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-sm font-semibold"
            >
              {loading ? 'جاري التحديث...' : 'حفظ كلمة المرور الجديدة'}
            </button>
          </form>
        )}

        {mode === 'admin' && (
          <form onSubmit={handleAdminClaimOrLogin} className="space-y-4">
            <div className="p-3 rounded-lg bg-amber-500/10 border border-amber-500/20 text-xs text-slate-700 dark:text-slate-300 flex items-start gap-2.5">
              <ShieldCheck className="w-4 h-4 text-amber-500 shrink-0 mt-0.5" />
              <span>
                {adminStatus?.hasEnvPasscode
                  ? 'أدخل البريد الإلكتروني ورمز المدير السري (ADMIN_PASSCODE) للوصول إلى لوحة الإدارة.'
                  : adminStatus?.claimed
                    ? 'سجّل الدخول ببريد المدير وكلمة المرور المعتمدة أو عبر حساب Google للمدير.'
                    : 'الإعداد الأولي للمدير: قم بإنشاء كلمة مرور آمنة لتفعيل حساب المدير الوحيد وإغلاق الإعداد التلقائي.'}
              </span>
            </div>

            <div>
              <label htmlFor="admin-email" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                بريد المدير
              </label>
              <input
                id="admin-email"
                type="email"
                required
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
              />
            </div>

            {adminStatus?.hasEnvPasscode ? (
              <div>
                <label htmlFor="admin-passcode" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  رمز المدير السري
                </label>
                <div className="relative">
                  <KeyRound className="w-4 h-4 text-slate-400 absolute top-3 right-3" />
                  <input
                    id="admin-passcode"
                    type="password"
                    required
                    value={adminPasscode}
                    onChange={(e) => setAdminPasscode(e.target.value)}
                    className="w-full pr-9 pl-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
                  />
                </div>
              </div>
            ) : (
              <div>
                <label htmlFor="admin-password" className="block text-xs font-medium text-slate-600 dark:text-slate-300 mb-1.5">
                  {adminStatus?.claimed ? 'كلمة مرور المدير' : 'اختر كلمة مرور المدير (8 أحرف على الأقل)'}
                </label>
                <input
                  id="admin-password"
                  type="password"
                  required
                  minLength={8}
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  className="w-full px-3 py-2.5 text-sm rounded-lg border border-slate-300 dark:border-slate-700 bg-slate-50 dark:bg-slate-900 text-slate-900 dark:text-white"
                />
              </div>
            )}

            <button
              type="submit"
              disabled={loading}
              className="w-full py-2.5 px-4 rounded-lg bg-amber-600 hover:bg-amber-500 text-white text-sm font-semibold"
            >
              {loading
                ? 'جاري التحقق...'
                : !adminStatus?.claimed && !adminStatus?.hasEnvPasscode
                  ? 'تفعيل حساب المدير والدخول'
                  : 'الدخول إلى لوحة الإدارة'}
            </button>

            <button
              type="button"
              onClick={handleGoogleSignIn}
              className="w-full py-2 px-4 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-medium text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800"
            >
              دخول المدير عبر Google
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
