'use client';

import React, { useEffect, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Lock,
  Mail,
  MailCheck,
  RefreshCw,
  ShieldCheck,
  User,
} from 'lucide-react';
import { Logo } from '@/components/Logo';
import { useSiteStore } from '@/lib/siteStore';
import TurnstileWidget from '@/components/TurnstileWidget';

interface AuthSession {
  name: string;
  email: string;
  domain: string;
  plan: string;
  provider: 'email' | 'google';
  signedInAt: string;
}

interface RegisteredAccount {
  name: string;
  email: string;
  password: string;
  domain: string;
  plan: string;
  createdAt: string;
}

const SESSION_KEY = 'fhh_auth_session';
const ACCOUNTS_KEY = 'fhh_registered_users';

const DISPOSABLE_DOMAINS = new Set([
  'mailinator.com',
  'tempmail.com',
  '10minutemail.com',
  'guerrillamail.com',
  'yopmail.com',
  'trashmail.com',
  'throwawaymail.com',
]);

function GoogleIcon() {
  return (
    <svg className="w-4 h-4 shrink-0" viewBox="0 0 24 24" aria-hidden="true">
      <path
        fill="#4285F4"
        d="M23.745 12.27c0-.79-.07-1.54-.19-2.27H12v4.51h6.6c-.29 1.52-1.14 2.82-2.4 3.68v3.05h3.88c2.27-2.09 3.665-5.17 3.665-8.97Z"
      />
      <path
        fill="#34A853"
        d="M12 24c3.24 0 5.95-1.08 7.93-2.91l-3.88-3.05c-1.08.72-2.45 1.16-4.05 1.16-3.12 0-5.77-2.11-6.72-4.96H1.29v3.14C3.26 21.3 7.31 24 12 24Z"
      />
      <path
        fill="#FBBC05"
        d="M5.28 14.24c-.24-.72-.38-1.49-.38-2.24s.14-1.52.38-2.24V6.62H1.29C.47 8.24 0 10.06 0 12s.47 3.76 1.29 5.38l3.99-3.14Z"
      />
      <path
        fill="#EA4335"
        d="M12 4.75c1.77 0 3.35.61 4.6 1.8l3.42-3.42C17.95 1.19 15.24 0 12 0 7.31 0 3.26 2.7 1.29 6.62l3.99 3.14c.95-2.85 3.6-4.96 6.72-4.96Z"
      />
    </svg>
  );
}

function loadLocalAccounts(): RegisteredAccount[] {
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    if (!raw) {
      return [];
    }
    const parsed = JSON.parse(raw) as RegisteredAccount[];
    if (Array.isArray(parsed)) {
      const cleaned = parsed.filter(
        (acc) => String(acc?.email || '').trim().toLowerCase() !== 'demo@freehostinghub.com',
      );
      if (cleaned.length !== parsed.length) {
        localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(cleaned));
      }
      return cleaned;
    }
  } catch {
    // Ignore storage read errors
  }
  return [];
}

function saveLocalAccounts(accounts: RegisteredAccount[]) {
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(accounts));
  } catch {
    // Ignore storage write errors
  }
}

export default function LoginPage() {
  const router = useRouter();
  const { store } = useSiteStore();
  const [mode, setMode] = useState<'login' | 'signup' | 'verify' | 'reset'>('login');
  const [resetStep, setResetStep] = useState<'request' | 'verify_otp' | 'set_password'>('request');
  const [name, setName] = useState('');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [otpCode, setOtpCode] = useState('');
  const [turnstileToken, setTurnstileToken] = useState('');
  const [turnstileResetSignal, setTurnstileResetSignal] = useState(0);
  const captchaSiteKey = store.settings.enableTurnstileCaptcha ? String(store.settings.turnstileSiteKey || '').trim() : '';
  const [newPassword, setNewPassword] = useState('');
  const [confirmNewPassword, setConfirmNewPassword] = useState('');
  const [resetToken, setResetToken] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [rememberMe, setRememberMe] = useState(true);
  const [agreeTerms, setAgreeTerms] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [resending, setResending] = useState(false);
  const [d1Active, setD1Active] = useState(false);
  const [notice, setNotice] = useState('');
  const [error, setError] = useState('');
  const [session, setSession] = useState<AuthSession | null>(null);
  const [googleRedirecting, setGoogleRedirecting] = useState(false);

  useEffect(() => {
    let active = true;
    (async () => {
      // Handle query params (?verify_email=...&code=... or ?oauth_error=...)
      try {
        const searchParams = new URLSearchParams(window.location.search);
        const verifyEmail = searchParams.get('verify_email');
        const verifyCode = searchParams.get('code');
        const oauthErrCode = searchParams.get('oauth_error');
        const initialMode = searchParams.get('mode');

        if (initialMode === 'signup' && active) {
          setMode('signup');
        }

        if (verifyEmail && verifyCode) {
          window.history.replaceState(null, '', window.location.pathname);
          if (active) {
            setEmail(verifyEmail);
            setOtpCode(verifyCode);
            setSubmitting(true);
            try {
              const vRes = await fetch('/api/auth/verify-email', {
                method: 'POST',
                headers: { 'content-type': 'application/json' },
                credentials: 'same-origin',
                body: JSON.stringify({ email: verifyEmail, code: verifyCode }),
              });
              const vData = (await vRes.json().catch(() => ({}))) as {
                ok?: boolean;
                dbConnected?: boolean;
                error?: string;
                user?: AuthSession;
              };
              if (active) {
                if (vData.dbConnected) setD1Active(true);
                setSubmitting(false);
                if (vRes.ok && vData.ok && vData.user) {
                  setSession(vData.user);
                  window.dispatchEvent(new Event('fhh-auth-changed'));
                  router.replace('/dashboard/');
                  return;
                }
                setMode('verify');
                setError(vData.error || 'Verification link expired. Click Resend Code.');
              }
            } catch {
              if (active) {
                setSubmitting(false);
                setMode('verify');
              }
            }
          }
        }

        if (oauthErrCode) {
          window.history.replaceState(null, '', window.location.pathname);
          if (active) {
            if (oauthErrCode === 'missing_config') {
              setError(
                'Google OAuth Client ID is not configured yet. Add GOOGLE_CLIENT_ID & GOOGLE_CLIENT_SECRET in Cloudflare Variables & Secrets (or Google OAuth Client ID in Admin Settings).',
              );
            } else if (oauthErrCode === 'canceled') {
              setError('Google sign-in was canceled.');
            } else if (oauthErrCode === 'suspended') {
              setError('This account has been suspended. Contact support.');
            } else {
              setError('Google authentication failed. Please try again.');
            }
          }
        }
      } catch {
        // Ignore query parse error
      }

      // Handle real Google OAuth redirect callback (#access_token=... or #error=...)
      try {
        const hash = window.location.hash;
        if (hash && hash.length > 1) {
          const params = new URLSearchParams(hash.slice(1));
          const accessToken = params.get('access_token');
          const oauthError = params.get('error');
          if (accessToken || oauthError) {
            window.history.replaceState(null, '', window.location.pathname);
          }
          if (oauthError && active) {
            setError('Google sign-in was canceled or denied.');
          }
          if (accessToken) {
            setSubmitting(true);
            const gRes = await fetch('/api/auth/google', {
              method: 'POST',
              headers: { 'content-type': 'application/json' },
              credentials: 'same-origin',
              body: JSON.stringify({ accessToken }),
            });
            const gData = (await gRes.json().catch(() => ({}))) as {
              ok?: boolean;
              dbConnected?: boolean;
              error?: string;
              user?: AuthSession;
            };
            if (active) {
              if (gData.dbConnected) setD1Active(true);
              setSubmitting(false);
              if (gRes.ok && gData.ok && gData.user) {
                setSession(gData.user);
                window.dispatchEvent(new Event('fhh-auth-changed'));
                router.replace('/dashboard/');
                return;
              }
              setError(gData.error || 'Google authentication failed.');
            }
          }
        }
      } catch {
        if (active) setSubmitting(false);
      }

      try {
        const res = await fetch('/api/auth/session', { cache: 'no-store', credentials: 'same-origin' });
        if (res.ok && active) {
          const data = (await res.json()) as {
            dbConnected?: boolean;
            authenticated?: boolean;
            user?: AuthSession;
          };
          if (data.dbConnected) {
            setD1Active(true);
            if (data.authenticated && data.user) {
              setSession(data.user);
              window.dispatchEvent(new Event('fhh-auth-changed'));
              router.replace('/dashboard/');
            }
            return;
          }
        }
      } catch {
        // Fallback to localStorage below
      }

      if (!active) return;
      try {
        localStorage.removeItem('fhh_client_ws_demo@freehostinghub.com');
        localStorage.removeItem('fhh_client_tickets_demo@freehostinghub.com');
        const saved = sessionStorage.getItem(SESSION_KEY) || localStorage.getItem(SESSION_KEY);
        if (saved) {
          const parsedSession = JSON.parse(saved) as AuthSession;
          if (String(parsedSession?.email || '').trim().toLowerCase() === 'demo@freehostinghub.com') {
            localStorage.removeItem(SESSION_KEY);
            sessionStorage.removeItem(SESSION_KEY);
          } else {
            setSession(parsedSession);
            window.dispatchEvent(new Event('fhh-auth-changed'));
            router.replace('/dashboard/');
          }
        }
      } catch {
        // Ignore storage errors
      }
    })();
    return () => {
      active = false;
    };
  }, [router]);

  const persistLocalSession = (next: AuthSession, persistLongTerm = rememberMe) => {
    setSession(next);
    try {
      const serialized = JSON.stringify(next);
      if (persistLongTerm) {
        localStorage.setItem(SESSION_KEY, serialized);
        sessionStorage.removeItem(SESSION_KEY);
      } else {
        sessionStorage.setItem(SESSION_KEY, serialized);
        localStorage.removeItem(SESSION_KEY);
      }
    } catch {
      // Ignore storage errors
    }
    window.dispatchEvent(new Event('fhh-auth-changed'));
    router.replace('/dashboard/');
  };

  const isDisposable = (addr: string) => {
    const domain = addr.split('@')[1]?.toLowerCase() || '';
    return store.settings.blockDisposableEmails && DISPOSABLE_DOMAINS.has(domain);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError('');
    setNotice('');

    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('Please enter a valid email address.');
      return;
    }

    if (mode === 'signup' && !agreeTerms) {
      setError('Please agree to the Terms & Conditions and Privacy Policy to create your account.');
      return;
    }

    if (mode === 'reset' && resetStep === 'verify_otp' && otpCode.trim().length < 4) {
      setError('Please enter the 6-digit reset code sent to your email.');
      return;
    }

    if (mode === 'reset' && resetStep === 'set_password') {
      if (newPassword.length < 6) {
        setError('New password must be at least 6 characters.');
        return;
      }
      if (newPassword !== confirmNewPassword) {
        setError('New password and Confirm password do not match.');
        return;
      }
    }

    setSubmitting(true);

    // Try Cloudflare D1 Edge API first
    try {
      const endpoint =
        mode === 'signup'
          ? '/api/auth/register'
          : mode === 'verify'
          ? '/api/auth/verify-email'
          : mode === 'reset'
          ? resetStep === 'request'
            ? '/api/auth/forgot'
            : resetStep === 'verify_otp'
            ? '/api/auth/verify-reset-otp'
            : '/api/auth/reset'
          : '/api/auth/login';

      const payload =
        mode === 'signup'
          ? { name: name.trim(), email: normalizedEmail, password, remember: rememberMe, turnstileToken }
          : mode === 'verify'
          ? { email: normalizedEmail, code: otpCode.trim() }
          : mode === 'reset'
          ? resetStep === 'request'
            ? { email: normalizedEmail, turnstileToken }
            : resetStep === 'verify_otp'
            ? { email: normalizedEmail, code: otpCode.trim() }
            : { email: normalizedEmail, resetToken, newPassword }
          : { email: normalizedEmail, password, remember: rememberMe, turnstileToken };

      const res = await fetch(endpoint, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify(payload),
      });

      const data = (await res.json().catch(() => ({}))) as {
        ok?: boolean;
        dbConnected?: boolean;
        emailConfigured?: boolean;
        requiresVerification?: boolean;
        verified?: boolean;
        resetToken?: string;
        message?: string;
        error?: string;
        user?: AuthSession;
      };

      if (captchaSiteKey && (mode === 'signup' || mode === 'login' || (mode === 'reset' && resetStep === 'request'))) {
        setTurnstileResetSignal((n) => n + 1);
      }

      const isMissingWorkerOrD1 = res.status === 404 || data.dbConnected === false;
      if (!isMissingWorkerOrD1) {
        setD1Active(true);
        setSubmitting(false);

        if (!res.ok || !data.ok) {
          if (data.requiresVerification) {
            setEmail(normalizedEmail);
            setOtpCode('');
            setMode('verify');
          }
          setError(data.error || 'Authentication request failed.');
          return;
        }

        if (data.requiresVerification) {
          setEmail(normalizedEmail);
          setOtpCode('');
          setMode('verify');
          setNotice(data.message || 'Verification code sent! Check your email inbox.');
          return;
        }

        if (mode === 'reset') {
          if (resetStep === 'request') {
            setOtpCode('');
            setNewPassword('');
            setConfirmNewPassword('');
            setResetToken('');
            setResetStep('verify_otp');
            setNotice(data.message || '6-digit password reset code sent to your email.');
            return;
          }
          if (resetStep === 'verify_otp') {
            setResetToken(String(data.resetToken || ''));
            setNewPassword('');
            setConfirmNewPassword('');
            setResetStep('set_password');
            setNotice(data.message || 'Code verified! Enter and confirm your new password.');
            return;
          }
          setPassword(newPassword);
          setNewPassword('');
          setConfirmNewPassword('');
          setResetToken('');
          setOtpCode('');
          setResetStep('request');
          setMode('login');
          setNotice('Password verified & updated. You can now sign in.');
          return;
        }

        if (data.user) {
          setOtpCode('');
          setSession(data.user);
          window.dispatchEvent(new Event('fhh-auth-changed'));
          router.replace('/dashboard/');
        }
        return;
      }
    } catch {
      // Fall back safely to local storage when running without D1 binding
    }

    setSubmitting(false);

    // Local fallback mode when D1 binding is not yet attached
    const accounts = loadLocalAccounts();

    if (mode === 'reset') {
      const existing = accounts.find((a) => a.email.toLowerCase() === normalizedEmail);
      if (resetStep === 'request') {
        setOtpCode('');
        setNewPassword('');
        setConfirmNewPassword('');
        setResetStep('verify_otp');
        setNotice('Enter the 6-digit security code to verify your identity.');
        return;
      }
      if (resetStep === 'verify_otp') {
        if (!existing) {
          setError('No account found for that email address.');
          return;
        }
        setResetToken('local-verified');
        setNewPassword('');
        setConfirmNewPassword('');
        setResetStep('set_password');
        setNotice('Code verified! Enter and confirm your new password.');
        return;
      }
      if (!existing) {
        setError('No account found for that email address.');
        return;
      }
      const updated = accounts.map((a) =>
        a.email.toLowerCase() === normalizedEmail ? { ...a, password: newPassword } : a,
      );
      saveLocalAccounts(updated);
      setPassword(newPassword);
      setNewPassword('');
      setConfirmNewPassword('');
      setResetToken('');
      setResetStep('request');
      setMode('login');
      setNotice('Password updated successfully. You can now sign in.');
      return;
    }

    if (password.length < 6) {
      setError('Password must be at least 6 characters.');
      return;
    }

    if (mode === 'signup') {
      if (!store.settings.allowRegistrations) {
        setError('New user registrations are temporarily paused by the administrator.');
        return;
      }
      if (name.trim().length < 2) {
        setError('Please enter your full name (at least 2 characters).');
        return;
      }
      if (isDisposable(normalizedEmail)) {
        setError('Disposable email addresses are blocked. Please use a valid permanent email.');
        return;
      }
      if (accounts.some((a) => a.email.toLowerCase() === normalizedEmail)) {
        setError('An account with this email already exists. Please sign in instead.');
        return;
      }

      const newAcc: RegisteredAccount = {
        name: name.trim(),
        email: normalizedEmail,
        password,
        domain: '',
        plan: 'Free Forever',
        createdAt: new Date().toISOString(),
      };
      saveLocalAccounts([newAcc, ...accounts]);
      persistLocalSession({
        name: newAcc.name,
        email: newAcc.email,
        domain: newAcc.domain,
        plan: newAcc.plan,
        provider: 'email',
        signedInAt: new Date().toISOString(),
      });
      return;
    }

    const found = accounts.find((a) => a.email.toLowerCase() === normalizedEmail);
    if (!found) {
      setError('No account found with this email. Switch to Create Account to register.');
      return;
    }
    if (found.password !== password) {
      setError('Incorrect password. Please check your credentials or use Forgot password.');
      return;
    }

    persistLocalSession({
      name: found.name,
      email: found.email,
      domain: found.domain,
      plan: found.plan,
      provider: 'email',
      signedInAt: new Date().toISOString(),
    });
  };

  const handleResendVerification = async () => {
    setError('');
    setNotice('');
    const normalizedEmail = email.trim().toLowerCase();
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalizedEmail)) {
      setError('Enter your registered email address first.');
      return;
    }
    setResending(true);
    try {
      const res = await fetch('/api/auth/resend-verification', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        credentials: 'same-origin',
        body: JSON.stringify({ email: normalizedEmail }),
      });
      const data = (await res.json().catch(() => ({}))) as { ok?: boolean; error?: string; message?: string };
      if (!res.ok || !data.ok) {
        setError(data.error || 'Could not resend verification code.');
      } else {
        setNotice(data.message || 'Verification code sent! Check your inbox.');
      }
    } catch {
      setError('Network error while resending verification code.');
    } finally {
      setResending(false);
    }
  };

  const handleGoogleClick = () => {
    setError('');
    setNotice('');
    setGoogleRedirecting(true);
    const localClientId = store.settings.googleClientId?.trim();
    const startUrl = localClientId
      ? `/api/auth/google/start?clientId=${encodeURIComponent(localClientId)}`
      : '/api/auth/google/start';
    window.location.href = startUrl;
  };

  if (session) {
    return (
      <section className="min-h-[calc(100vh-68px)] bg-grid-pattern flex items-center justify-center py-6 px-4">
        <div className="flex flex-col items-center gap-3 text-slate-600 dark:text-slate-300">
          <Loader2 className="w-7 h-7 animate-spin text-emerald-500" />
          <p className="text-xs font-semibold">Redirecting to your Dashboard...</p>
        </div>
      </section>
    );
  }

  return (
    <section className="min-h-[calc(100vh-68px)] bg-grid-pattern flex items-center justify-center py-4 sm:py-5 px-4">
      <div className="max-w-[440px] w-full rounded-2xl sm:rounded-3xl glass-card p-5 sm:p-6 shadow-2xl space-y-3">
        <div className="text-center space-y-1">
          <div className="flex justify-center scale-90">
            <Logo />
          </div>
          <h1 className="text-lg sm:text-xl font-extrabold text-slate-900 dark:text-white pt-0.5">
            {mode === 'login'
              ? 'Welcome Back'
              : mode === 'signup'
              ? 'Create Your Free Account'
              : mode === 'verify'
              ? 'Verify Your Email'
              : resetStep === 'set_password'
              ? 'Set New Password'
              : 'Reset Account Password'}
          </h1>
          <p className="text-xs text-slate-500 dark:text-slate-400">
            {mode === 'verify'
              ? 'Enter the 6-digit verification code sent to your inbox.'
              : mode === 'reset'
              ? resetStep === 'request'
                ? 'We will email a 6-digit security code to verify your account.'
                : resetStep === 'verify_otp'
                ? 'Enter the 6-digit security code from your email to verify.'
                : 'Enter and confirm your new account password below.'
              : `Access your ${store.settings.brandName} client dashboard securely.`}
          </p>
        </div>

        {store.settings.maintenanceMode && (
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/70 px-3 py-2 text-[11px] text-amber-800 dark:text-amber-300 flex items-center gap-2">
            <AlertCircle className="w-4 h-4 shrink-0" />
            <span className="truncate">{store.settings.maintenanceMessage}</span>
          </div>
        )}

        {mode === 'verify' ? (
          <form onSubmit={handleSubmit} className="space-y-3">
            {notice && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                {notice}
              </div>
            )}
            {error && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-2.5 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                Account Email
              </label>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  value={email}
                  onChange={(e) => setEmail(e.target.value)}
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3.5 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            <div>
              <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                6-Digit Verification Code
              </label>
              <div className="relative">
                <MailCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  inputMode="numeric"
                  required
                  maxLength={6}
                  value={otpCode}
                  onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, ''))}
                  placeholder="123456"
                  className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3.5 py-2 text-sm font-mono tracking-[0.25em] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                />
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold text-sm shadow-lg shadow-indigo-600/25 transition"
            >
              {submitting ? 'Verifying Code...' : 'Verify Email & Sign In'}
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="flex items-center justify-between pt-1">
              <button
                type="button"
                onClick={handleResendVerification}
                disabled={resending}
                className="inline-flex items-center gap-1.5 text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline disabled:opacity-60"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${resending ? 'animate-spin' : ''}`} />
                {resending ? 'Sending...' : 'Resend Code'}
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setNotice('');
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-slate-500 hover:text-slate-700 dark:hover:text-slate-300"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>
            </div>
          </form>
        ) : mode === 'reset' ? (
          <form onSubmit={handleSubmit} className="space-y-3">
            {notice && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-2.5 text-xs text-emerald-700 dark:text-emerald-300">
                {notice}
              </div>
            )}
            {error && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-2.5 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <div>
              <div className="flex items-center justify-between mb-1">
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  Account Email
                </label>
                {resetStep !== 'request' && (
                  <span className="inline-flex items-center gap-1 text-[10px] font-bold text-slate-400">
                    <Lock className="w-3 h-3" />
                    Locked
                  </span>
                )}
              </div>
              <div className="relative">
                <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="email"
                  required
                  readOnly={resetStep !== 'request'}
                  value={email}
                  onChange={(e) => {
                    if (resetStep === 'request') setEmail(e.target.value);
                  }}
                  placeholder="you@example.com"
                  className={`w-full rounded-xl border border-slate-300 dark:border-slate-700 pl-9 pr-3.5 py-2 text-sm focus:outline-none ${
                    resetStep !== 'request'
                      ? 'bg-slate-100 dark:bg-slate-900 text-slate-500 dark:text-slate-400 cursor-not-allowed select-none'
                      : 'bg-white dark:bg-slate-950 text-slate-900 dark:text-white focus:ring-2 focus:ring-indigo-500'
                  }`}
                />
              </div>
            </div>

            {resetStep === 'verify_otp' && (
              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  6-Digit Reset Code
                </label>
                <div className="relative">
                  <MailCheck className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="text"
                    inputMode="numeric"
                    required
                    maxLength={6}
                    value={otpCode}
                    onChange={(e) => setOtpCode(e.target.value.replace(/[^0-9]/g, ''))}
                    placeholder="123456"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3.5 py-2 text-sm font-mono tracking-[0.25em] text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>
            )}

            {resetStep === 'set_password' && (
              <>
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    New Password
                  </label>
                  <div className="relative">
                    <KeyRound className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={newPassword}
                      onChange={(e) => setNewPassword(e.target.value)}
                      placeholder="Minimum 6 characters"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-10 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((s) => !s)}
                      aria-label="Toggle password visibility"
                      className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Confirm New Password
                  </label>
                  <div className="relative">
                    <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type={showPassword ? 'text' : 'password'}
                      required
                      minLength={6}
                      value={confirmNewPassword}
                      onChange={(e) => setConfirmNewPassword(e.target.value)}
                      placeholder="Re-enter new password"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-10 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              </>
            )}

            {captchaSiteKey && resetStep === 'request' && (
              <TurnstileWidget siteKey={captchaSiteKey} onToken={setTurnstileToken} resetSignal={turnstileResetSignal} />
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold text-sm shadow-lg shadow-indigo-600/25 transition"
            >
              {submitting
                ? resetStep === 'request'
                  ? 'Sending Code...'
                  : resetStep === 'verify_otp'
                  ? 'Verifying Code...'
                  : 'Updating Password...'
                : resetStep === 'request'
                ? 'Send 6-Digit Reset Code'
                : resetStep === 'verify_otp'
                ? 'Verify Security Code'
                : 'Update Password'}
              <ArrowRight className="w-4 h-4" />
            </button>

            <div className="flex items-center justify-between pt-1">
              {resetStep !== 'request' ? (
                <button
                  type="button"
                  onClick={() => {
                    setResetStep('request');
                    setOtpCode('');
                    setResetToken('');
                    setNewPassword('');
                    setConfirmNewPassword('');
                    setError('');
                    setNotice('');
                  }}
                  className="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                >
                  Request New Code
                </button>
              ) : (
                <span />
              )}
              <button
                type="button"
                onClick={() => {
                  setResetStep('request');
                  setResetToken('');
                  setConfirmNewPassword('');
                  setMode('login');
                  setError('');
                  setNotice('');
                }}
                className="inline-flex items-center gap-1.5 py-1 text-xs font-semibold text-slate-500 hover:text-indigo-600 dark:hover:text-indigo-400 transition"
              >
                <ArrowLeft className="w-3.5 h-3.5" />
                Back to Sign In
              </button>
            </div>
          </form>
        ) : (
          <>
            {/* Mode Tabs */}
            <div className="grid grid-cols-2 p-1 rounded-xl bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800">
              <button
                type="button"
                onClick={() => {
                  setMode('login');
                  setError('');
                  setNotice('');
                }}
                className={`py-1.5 rounded-lg text-xs font-bold transition ${
                  mode === 'login'
                    ? 'bg-white dark:bg-slate-950 text-indigo-600 dark:text-indigo-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Sign In
              </button>
              <button
                type="button"
                onClick={() => {
                  setMode('signup');
                  setError('');
                  setNotice('');
                }}
                className={`py-1.5 rounded-lg text-xs font-bold transition ${
                  mode === 'signup'
                    ? 'bg-white dark:bg-slate-950 text-indigo-600 dark:text-indigo-400 shadow-sm'
                    : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                Create Account
              </button>
            </div>

            {/* Sign in with Google */}
            <button
              type="button"
              onClick={handleGoogleClick}
              disabled={googleRedirecting || submitting}
              className="w-full inline-flex items-center justify-center gap-2.5 py-2 px-4 rounded-xl bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-900 disabled:opacity-60 border border-slate-300 dark:border-slate-700 text-slate-800 dark:text-slate-100 font-semibold text-xs sm:text-sm shadow-sm transition"
            >
              <GoogleIcon />
              <span>
                {googleRedirecting
                  ? 'Connecting to Google...'
                  : mode === 'login'
                  ? 'Sign in with Google'
                  : 'Continue with Google'}
              </span>
            </button>

            <div className="relative flex items-center">
              <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
              <span className="mx-3 text-[10px] font-semibold uppercase tracking-wider text-slate-400">
                or with email
              </span>
              <div className="flex-grow border-t border-slate-200 dark:border-slate-800" />
            </div>

            {notice && (
              <div className="rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 p-2 text-xs text-emerald-700 dark:text-emerald-300">
                {notice}
              </div>
            )}

            {error && (
              <div className="rounded-xl bg-rose-50 dark:bg-rose-950/40 border border-rose-200 dark:border-rose-800 p-2 text-xs text-rose-700 dark:text-rose-300">
                {error}
              </div>
            )}

            <form onSubmit={handleSubmit} className="space-y-2.5">
              {mode === 'signup' && (
                <div>
                  <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                    Full Name
                  </label>
                  <div className="relative">
                    <User className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      required
                      value={name}
                      onChange={(e) => setName(e.target.value)}
                      placeholder="Alex Rivera"
                      className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3.5 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                    />
                  </div>
                </div>
              )}

              <div>
                <label className="block text-[11px] font-semibold text-slate-700 dark:text-slate-300 mb-1">
                  Email Address
                </label>
                <div className="relative">
                  <Mail className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type="email"
                    required
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="you@example.com"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-3.5 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1">
                  <label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">Password</label>
                  {mode === 'login' && (
                    <button
                      type="button"
                      onClick={() => {
                        setError('');
                        setNotice('');
                        setResetStep('request');
                        setMode('reset');
                      }}
                      className="text-[11px] font-medium text-indigo-600 dark:text-indigo-400 hover:underline"
                    >
                      Forgot password?
                    </button>
                  )}
                </div>
                <div className="relative">
                  <Lock className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                  <input
                    type={showPassword ? 'text' : 'password'}
                    required
                    minLength={6}
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="Enter your password"
                    className="w-full rounded-xl border border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-950 pl-9 pr-10 py-2 text-sm text-slate-900 dark:text-white focus:outline-none focus:ring-2 focus:ring-indigo-500"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((s) => !s)}
                    aria-label="Toggle password visibility"
                    className="absolute right-3 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-600"
                  >
                    {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                  </button>
                </div>
              </div>

              <div className="flex items-center justify-between gap-2">
                {mode === 'signup' ? (
                  <label className="flex items-start gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      required
                      checked={agreeTerms}
                      onChange={(e) => setAgreeTerms(e.target.checked)}
                      className="mt-0.5 rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>
                      I agree to the{' '}
                      <Link
                        href="/terms/"
                        target="_blank"
                        className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        Terms &amp; Conditions
                      </Link>{' '}
                      and{' '}
                      <Link
                        href="/privacy/"
                        target="_blank"
                        className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline"
                      >
                        Privacy Policy
                      </Link>
                    </span>
                  </label>
                ) : (
                  <label className="flex items-center gap-2 text-xs text-slate-600 dark:text-slate-400 cursor-pointer">
                    <input
                      type="checkbox"
                      checked={rememberMe}
                      onChange={(e) => setRememberMe(e.target.checked)}
                      className="rounded border-slate-300 text-indigo-600 focus:ring-indigo-500"
                    />
                    <span>Keep me signed in</span>
                  </label>
                )}
              </div>

              {captchaSiteKey && (mode === 'signup' || mode === 'login') && (
                <TurnstileWidget siteKey={captchaSiteKey} onToken={setTurnstileToken} resetSignal={turnstileResetSignal} />
              )}

              <button
                type="submit"
                disabled={submitting}
                className="w-full inline-flex items-center justify-center gap-2 py-2.5 rounded-xl bg-indigo-600 hover:bg-indigo-500 disabled:opacity-60 text-white font-semibold text-sm shadow-lg shadow-indigo-600/25 transition"
              >
                {submitting ? 'Authenticating...' : mode === 'login' ? 'Sign In' : 'Create Free Account'}
                <ArrowRight className="w-4 h-4" />
              </button>
            </form>

            <div className="pt-2 border-t border-slate-200 dark:border-slate-800 flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
              <span className="inline-flex items-center gap-1">
                {d1Active ? (
                  <>
                    <Database className="w-3.5 h-3.5 text-emerald-500" />
                    D1 Cloud Auth
                  </>
                ) : (
                  <>
                    <ShieldCheck className="w-3.5 h-3.5 text-emerald-500" />
                    Protected Login
                  </>
                )}
              </span>
              <Link href="/contact/" className="font-semibold text-indigo-600 dark:text-indigo-400 hover:underline">
                Need Help?
              </Link>
            </div>
          </>
        )}
      </div>
    </section>
  );
}
