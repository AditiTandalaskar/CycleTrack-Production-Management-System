import { useState, type FormEvent } from 'react';
import { ArrowLeft, Eye, EyeOff, KeyRound, Lock, Moon, Sun } from 'lucide-react';
import { apiRequest, setAuthToken } from '../api/client.ts';
import type { AuthUser } from '../types.ts';
import { PrecisionShaftIllustration } from './PrecisionShaftIllustration.tsx';
import { APP_FULL_NAME } from '../branding';

interface LoginViewProps {
  darkMode: boolean;
  onToggleDarkMode: () => void;
  onLoginSuccess: (user: AuthUser) => void;
}

export function LoginView({ darkMode, onToggleDarkMode, onLoginSuccess }: LoginViewProps) {
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');
  const [forgotMode, setForgotMode] = useState(false);
  const [forgotUsername, setForgotUsername] = useState('');
  const [forgotMessage, setForgotMessage] = useState('');
  const [forgotError, setForgotError] = useState('');

  async function handleForgotSubmit(e: FormEvent) {
    e.preventDefault();
    setForgotError('');
    setForgotMessage('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ message: string }>('/api/auth/forgot-password', {
        method: 'POST',
        body: JSON.stringify({ username: forgotUsername.trim() }),
      });
      setForgotMessage(res.message);
    } catch (err) {
      setForgotError(err instanceof Error ? err.message : 'Unable to send the request.');
    } finally {
      setSubmitting(false);
    }
  }

  function showForgot(open: boolean) {
    setForgotMode(open);
    setForgotUsername(open ? username.trim() : '');
    setForgotMessage('');
    setForgotError('');
    setError('');
  }

  async function handleSubmit(e: FormEvent) {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    try {
      const res = await apiRequest<{ token: string; user: AuthUser }>('/api/auth/login', {
        method: 'POST',
        body: JSON.stringify({ username: username.trim(), password }),
      });
      setAuthToken(res.token);
      onLoginSuccess(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Unable to sign in.');
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-h-screen bg-[#F4F8FC] dark:bg-[#071222] text-[#0B1F3A] dark:text-[#F1F6FC] flex flex-col">
      {/* Compact Header */}
      <header className="w-full border-b border-[#DCE7F3] dark:border-[#1A3152] bg-white dark:bg-[#0D1E36]">
        <div className="max-w-6xl mx-auto px-6 py-4 flex items-center justify-between gap-4">
          <h1 className="text-lg sm:text-xl font-bold tracking-tight text-[#0B1F3A] dark:text-white whitespace-nowrap">
            {APP_FULL_NAME}
          </h1>
          <button
            type="button"
            onClick={onToggleDarkMode}
            className="inline-flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-lg border border-[#DCE7F3] dark:border-[#1E3A5F] bg-[#F4F8FC] dark:bg-[#13294B] text-[#0B1F3A] dark:text-[#E2E8F0] hover:bg-[#E7F0FA] dark:hover:bg-[#1A365D] transition-colors whitespace-nowrap shrink-0"
            aria-label="Toggle light or dark theme"
          >
            {darkMode ? <Sun className="w-4 h-4 text-[#38BDF8]" /> : <Moon className="w-4 h-4 text-[#0284C7]" />}
            <span>{darkMode ? 'Light Theme' : 'Dark Theme'}</span>
          </button>
        </div>
      </header>

      {/* Main Split Sign-In Workspace */}
      <main className="flex-1 flex items-center justify-center p-6">
        <div className="w-full max-w-6xl grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
          {/* Left Context & Technical Illustration */}
          <section className="lg:col-span-7 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-8 flex flex-col justify-between">
            <div>
              <p className="text-sm font-medium text-[#0284C7] dark:text-[#38BDF8]">
                Internal Production Management System
              </p>
              <h2 className="mt-2 text-2xl sm:text-3xl font-bold tracking-tight text-[#0B1F3A] dark:text-white [text-wrap:balance]">
                Daily CNC and VMC shift production logging and review
              </h2>
              <p className="mt-3 text-base text-[#3E5673] dark:text-[#B4C8E0] max-w-xl leading-relaxed">
                Every shift, every spindle, every part — tracked digitally from shop floor to plant review.
              </p>
            </div>

            <div className="my-6 py-4 px-3 rounded-lg bg-[#F4F8FC] dark:bg-[#09182D] border border-[#DCE7F3] dark:border-[#1A3152] flex items-center justify-center text-[#0B1F3A] dark:text-[#93C5FD]">
              <PrecisionShaftIllustration />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4 pt-4 border-t border-[#DCE7F3] dark:border-[#1A3152] text-sm">
              <div>
                <div className="text-[#556F8C] dark:text-[#8FB0D3]">Facility</div>
                <div className="font-mono font-semibold text-[#0B1F3A] dark:text-white mt-0.5">
                  Plant 1 · Machine Shop
                </div>
              </div>
              <div>
                <div className="text-[#556F8C] dark:text-[#8FB0D3]">Plant 1 Fleet</div>
                <div className="font-mono font-semibold text-[#0B1F3A] dark:text-white mt-0.5">
                  8 CNC · 2 VMC
                </div>
              </div>
              <div>
                <div className="text-[#556F8C] dark:text-[#8FB0D3]">Shift Standard</div>
                <div className="font-mono font-semibold text-[#0B1F3A] dark:text-white mt-0.5">
                  12 hr window / 8 hr target
                </div>
              </div>
            </div>
          </section>

          {/* Right Sign-In Card */}
          <section className="lg:col-span-5 bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-8 flex flex-col justify-center">
            <div>
            {forgotMode ? (
              <>
              <div className="flex items-center gap-2 text-[#0B1F3A] dark:text-white">
                <KeyRound className="w-5 h-5 text-[#0284C7] dark:text-[#38BDF8]" />
                <h2 className="text-xl font-bold">Forgot your password?</h2>
              </div>
              <p className="mt-1.5 text-sm text-[#556F8C] dark:text-[#9FB8D6]">
                Enter your username and send a request. Operators: your supervisor will give you a new starting password.
                Supervisors and other staff: the Plant Owner will. You will choose your own password after signing in with it.
              </p>

              {forgotMessage ? (
                <div
                  role="status"
                  className="mt-6 p-4 rounded-lg border border-emerald-300 dark:border-emerald-800 bg-emerald-50 dark:bg-emerald-950/40 text-sm text-emerald-800 dark:text-emerald-200"
                >
                  {forgotMessage}
                </div>
              ) : (
                <form onSubmit={handleForgotSubmit} className="mt-6 space-y-4">
                  <div>
                    <label htmlFor="forgot-username" className="block text-sm font-medium mb-1.5">
                      Username
                    </label>
                    <input
                      id="forgot-username"
                      type="text"
                      required
                      autoComplete="username"
                      value={forgotUsername}
                      onChange={(e) => setForgotUsername(e.target.value)}
                      placeholder="Enter your assigned username"
                      className="w-full px-3.5 py-2.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-[#0B1F3A] dark:text-white placeholder:text-[#7D95B0] dark:placeholder:text-[#6685A8]"
                    />
                  </div>
                  {forgotError && (
                    <div
                      role="alert"
                      className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 text-sm text-red-800 dark:text-red-200"
                    >
                      {forgotError}
                    </div>
                  )}
                  <button
                    type="submit"
                    disabled={submitting}
                    className="w-full py-2.5 px-4 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] dark:bg-[#0EA5E9] dark:hover:bg-[#0284C7] text-white font-semibold transition-colors disabled:opacity-60"
                  >
                    {submitting ? 'Sending...' : 'Send Reset Request'}
                  </button>
                </form>
              )}

              <div className="mt-4 text-center">
                <button
                  type="button"
                  onClick={() => showForgot(false)}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                >
                  <ArrowLeft className="w-4 h-4" />
                  Back to sign in
                </button>
              </div>

              </>
            ) : (
              <>
              <div className="flex items-center gap-2 text-[#0B1F3A] dark:text-white">
                <Lock className="w-5 h-5 text-[#0284C7] dark:text-[#38BDF8]" />
                <h2 className="text-xl font-bold">Sign in to your account</h2>
              </div>
              <p className="mt-1.5 text-sm text-[#556F8C] dark:text-[#9FB8D6]">
                Sign in with your assigned individual employee credentials. Operator identity is attached automatically to submitted shift records.
              </p>

              <form onSubmit={handleSubmit} className="mt-6 space-y-4">
                <div>
                  <label htmlFor="login-username" className="block text-sm font-medium mb-1.5">
                    Username
                  </label>
                  <input
                    id="login-username"
                    type="text"
                    required
                    autoComplete="username"
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder="Enter your assigned username"
                    className="w-full px-3.5 py-2.5 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-[#0B1F3A] dark:text-white placeholder:text-[#7D95B0] dark:placeholder:text-[#6685A8]"
                  />
                </div>

                <div>
                  <label htmlFor="login-password" className="block text-sm font-medium mb-1.5">
                    Password
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      type={showPassword ? 'text' : 'password'}
                      required
                      autoComplete="current-password"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="Enter your password"
                      className="w-full px-3.5 py-2.5 pr-11 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-[#0B1F3A] dark:text-white placeholder:text-[#7D95B0] dark:placeholder:text-[#6685A8]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((prev) => !prev)}
                      className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#556F8C] dark:text-[#9FB8D6] hover:text-[#0B1F3A] dark:hover:text-white"
                      aria-label={showPassword ? 'Hide password' : 'Show password'}
                    >
                      {showPassword ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
                    </button>
                  </div>
                </div>

                {error && (
                  <div
                    role="alert"
                    className="p-3 rounded-lg border border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/50 text-sm text-red-800 dark:text-red-200"
                  >
                    {error}
                  </div>
                )}

                <button
                  type="submit"
                  disabled={submitting}
                  className="w-full py-2.5 px-4 rounded-lg bg-[#0284C7] hover:bg-[#0369A1] dark:bg-[#0EA5E9] dark:hover:bg-[#0284C7] text-white font-semibold transition-colors disabled:opacity-60"
                >
                  {submitting ? 'Signing in...' : 'Sign In'}
                </button>
                <div className="text-center">
                  <button
                    type="button"
                    onClick={() => showForgot(true)}
                    className="text-sm font-medium text-[#0284C7] dark:text-[#38BDF8] hover:underline"
                  >
                    Forgot password?
                  </button>
                </div>
              </form>

              </>
            )}
              <p className="mt-6 pt-5 border-t border-[#DCE7F3] dark:border-[#1A3152] text-xs text-[#556F8C] dark:text-[#9FB8D6] leading-relaxed">
                Accounts are created by the Plant Owner. New employees: ask your Supervisor or the Plant Owner for your username and starting password.
              </p>
            </div>
          </section>
        </div>
      </main>
    </div>
  );
}
