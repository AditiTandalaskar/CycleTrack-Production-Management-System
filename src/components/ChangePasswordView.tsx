import React, { useState } from 'react';
import { Eye, EyeOff, KeyRound, LogOut, Moon, Sun, X } from 'lucide-react';
import { apiRequest, setAuthToken } from '../api/client.ts';
import type { AuthUser } from '../types.ts';
import { APP_FULL_NAME } from '../branding';

const MIN_LENGTH = 8;

interface ChangePasswordViewProps {
  user: AuthUser;
  /** "required": full page shown at first sign-in. "voluntary": pop-up from the header. */
  mode: 'required' | 'voluntary';
  darkMode: boolean;
  onToggleDarkMode?: () => void;
  onDone: (user: AuthUser) => void;
  onCancel?: () => void;
  onSignOut?: () => void;
}

const inputClass =
  'w-full px-3.5 py-2.5 pr-11 rounded-lg border border-[#C6D8EC] dark:border-[#24436D] bg-white dark:bg-[#09182D] text-[#0B1F3A] dark:text-white placeholder:text-[#7D95B0] dark:placeholder:text-[#6685A8]';

function PasswordField({
  id,
  label,
  value,
  onChange,
  autoComplete,
  show,
  onToggleShow,
  placeholder,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (v: string) => void;
  autoComplete: string;
  show: boolean;
  onToggleShow: () => void;
  placeholder: string;
}) {
  return (
    <div>
      <label htmlFor={id} className="block text-sm font-medium mb-1.5">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={show ? 'text' : 'password'}
          required
          autoComplete={autoComplete}
          value={value}
          onChange={(e) => onChange(e.target.value)}
          placeholder={placeholder}
          className={inputClass}
        />
        <button
          type="button"
          onClick={onToggleShow}
          className="absolute right-2.5 top-1/2 -translate-y-1/2 p-1.5 text-[#556F8C] dark:text-[#9FB8D6] hover:text-[#0B1F3A] dark:hover:text-white"
          aria-label={show ? 'Hide passwords' : 'Show passwords'}
        >
          {show ? <EyeOff className="w-4 h-4" /> : <Eye className="w-4 h-4" />}
        </button>
      </div>
    </div>
  );
}

function Rule({ ok, text }: { ok: boolean; text: string }) {
  return (
    <li className={ok ? 'text-emerald-700 dark:text-emerald-400' : 'text-[#556F8C] dark:text-[#9FB8D6]'}>
      <span aria-hidden="true">{ok ? '✓' : '•'}</span> {text}
    </li>
  );
}

export function ChangePasswordView({
  user,
  mode,
  darkMode,
  onToggleDarkMode,
  onDone,
  onCancel,
  onSignOut,
}: ChangePasswordViewProps) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [confirm, setConfirm] = useState('');
  const [show, setShow] = useState(false);
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  const longEnough = next.length >= MIN_LENGTH;
  const lettersAndNumbers = /[A-Za-z]/.test(next) && /[0-9]/.test(next);
  const matches = next.length > 0 && next === confirm;

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError('');
    if (!longEnough || !lettersAndNumbers) {
      setError(`Your new password needs at least ${MIN_LENGTH} characters, with both letters and numbers.`);
      return;
    }
    if (!matches) {
      setError('The new password and the confirmation do not match.');
      return;
    }
    setSubmitting(true);
    try {
      const res = await apiRequest<{ user: AuthUser; token: string }>('/api/auth/change-password', {
        method: 'POST',
        body: JSON.stringify({ current_password: current, new_password: next, confirm_password: confirm }),
      });
      setAuthToken(res.token);
      onDone(res.user);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Could not change the password.');
    } finally {
      setSubmitting(false);
    }
  }

  const card = (
    <section className="w-full max-w-md bg-white dark:bg-[#0D1E36] border border-[#DCE7F3] dark:border-[#1A3152] rounded-xl p-8 text-[#0B1F3A] dark:text-[#F1F6FC]">
      <div className="flex items-start justify-between gap-3">
        <div className="flex items-center gap-2">
          <KeyRound className="w-5 h-5 text-[#0284C7] dark:text-[#38BDF8]" />
          <h2 className="text-xl font-bold">{mode === 'required' ? 'Set your own password' : 'Change password'}</h2>
        </div>
        {mode === 'voluntary' && onCancel && (
          <button
            type="button"
            onClick={onCancel}
            className="p-1 rounded-md text-[#556F8C] dark:text-[#9FB8D6] hover:bg-[#F4F8FC] dark:hover:bg-[#13294B]"
            aria-label="Close"
          >
            <X className="w-4 h-4" />
          </button>
        )}
      </div>
      <p className="mt-1.5 text-sm text-[#556F8C] dark:text-[#9FB8D6]">
        {mode === 'required'
          ? `Welcome, ${user.full_name}. You signed in with the starting password given by the Plant Owner. Choose your own password to continue — only you should know it.`
          : 'Enter your current password, then choose a new one.'}
      </p>

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        <PasswordField
          id="cp-current"
          label={mode === 'required' ? 'Starting password' : 'Current password'}
          value={current}
          onChange={setCurrent}
          autoComplete="current-password"
          show={show}
          onToggleShow={() => setShow((s) => !s)}
          placeholder={mode === 'required' ? 'The password you just signed in with' : 'Your current password'}
        />
        <PasswordField
          id="cp-new"
          label="New password"
          value={next}
          onChange={setNext}
          autoComplete="new-password"
          show={show}
          onToggleShow={() => setShow((s) => !s)}
          placeholder="Choose a new password"
        />
        <PasswordField
          id="cp-confirm"
          label="Confirm new password"
          value={confirm}
          onChange={setConfirm}
          autoComplete="new-password"
          show={show}
          onToggleShow={() => setShow((s) => !s)}
          placeholder="Type the new password again"
        />

        <ul className="text-xs space-y-1">
          <Rule ok={longEnough} text={`At least ${MIN_LENGTH} characters`} />
          <Rule ok={lettersAndNumbers} text="Contains letters and numbers" />
          <Rule ok={matches} text="Both new password fields match" />
        </ul>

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
          {submitting ? 'Saving...' : mode === 'required' ? 'Save and Continue' : 'Save New Password'}
        </button>
      </form>
    </section>
  );

  if (mode === 'voluntary') {
    return (
      <div
        className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-[#0B1F3A]/50 backdrop-blur-sm"
        role="dialog"
        aria-modal="true"
        aria-label="Change password"
      >
        {card}
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#F4F8FC] dark:bg-[#071222] text-[#0B1F3A] dark:text-[#F1F6FC] flex flex-col">
      <header className="h-16 shrink-0 bg-white dark:bg-[#0D1E36] border-b border-[#DCE7F3] dark:border-[#1A3152] px-6 flex items-center justify-between gap-4">
        <h1 className="text-lg sm:text-xl font-bold tracking-tight text-[#0B1F3A] dark:text-white whitespace-nowrap">
          {APP_FULL_NAME}
        </h1>
        <div className="flex items-center gap-3">
          {onToggleDarkMode && (
            <button
              type="button"
              onClick={onToggleDarkMode}
              className="inline-flex items-center gap-2 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#DCE7F3] dark:border-[#1E3A5F] bg-[#F4F8FC] dark:bg-[#13294B] hover:bg-[#E7F0FA] dark:hover:bg-[#1A365D]"
              aria-label="Toggle light or dark theme"
            >
              {darkMode ? <Sun className="w-3.5 h-3.5 text-[#38BDF8]" /> : <Moon className="w-3.5 h-3.5 text-[#0284C7]" />}
              <span className="hidden sm:inline">{darkMode ? 'Light' : 'Dark'}</span>
            </button>
          )}
          {onSignOut && (
            <button
              type="button"
              onClick={onSignOut}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium rounded-lg border border-[#DCE7F3] dark:border-[#1E3A5F] hover:bg-[#F4F8FC] dark:hover:bg-[#13294B]"
            >
              <LogOut className="w-3.5 h-3.5" />
              <span>Sign Out</span>
            </button>
          )}
        </div>
      </header>
      <main className="flex-1 flex items-center justify-center p-6">{card}</main>
    </div>
  );
}
