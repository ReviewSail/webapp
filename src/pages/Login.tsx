import { Auth } from '@supabase/auth-ui-react';
import { ThemeSupa } from '@supabase/auth-ui-shared';
import { supabase } from '../integrations/supabase/client';
import { useAuth } from '../context/AuthContext';
import { useTheme } from '../context/ThemeContext';
import { SailMark } from '../components/brand/SailMark';
import { useState } from 'react';
import { Link, Navigate, useLocation } from 'react-router-dom';
import { inboxLoginPath, inboxSignInDestination } from '../lib/inboxSignIn';

/**
 * Sign-in is the first thing anyone sees, and it was the one screen still
 * rendering Supabase's stock green — a different product's brand on the front
 * door. ThemeSupa takes variable overrides, so it can be given ReviewSail's
 * own palette instead of being left at defaults.
 */
const authAppearance = (dark: boolean) => ({
  theme: ThemeSupa,
  variables: {
    default: {
      colors: {
        brand: dark ? '#1E90E8' : '#0071C2',
        brandAccent: dark ? '#3AA5F5' : '#005AA0',
        brandButtonText: '#FFFFFF',
        inputBackground: dark ? '#141F2E' : '#FFFFFF',
        inputBorder: dark ? '#28374B' : '#E2E8F0',
        inputBorderHover: dark ? '#3A4D67' : '#A5CBEF',
        inputBorderFocus: dark ? '#1E90E8' : '#0071C2',
        inputText: dark ? '#E8EEF7' : '#0B1B33',
        inputLabelText: dark ? '#9BADC7' : '#5A6B85',
        inputPlaceholder: dark ? '#6B7C96' : '#8A99AD',
        messageText: dark ? '#9BADC7' : '#5A6B85',
        messageTextDanger: dark ? '#F08A80' : '#B42318',
        anchorTextColor: dark ? '#9BADC7' : '#5A6B85',
        anchorTextHoverColor: dark ? '#E8EEF7' : '#0B1B33',
      },
      radii: { borderRadiusButton: '0.5rem', inputBorderRadius: '0.5rem' },
      fonts: {
        bodyFontFamily: 'inherit',
        buttonFontFamily: 'inherit',
        inputFontFamily: 'inherit',
        labelFontFamily: 'inherit',
      },
    },
  },
});

export default function Login() {
  const { session, loading, role } = useAuth();
  const { search } = useLocation();
  const { resolved } = useTheme();
  const dark = resolved === 'dark';
  const [view, setView] = useState<'sign_in' | 'sign_up'>('sign_in');

  if (loading) {
    return (
      <div className="flex min-h-screen items-center justify-center bg-canvas">
        <div className="flex items-center gap-2.5 text-ink-muted">
          <SailMark variant="container" className="h-7 w-7 shrink-0 animate-pulse" />
          <span className="text-sm font-medium">Loading ReviewSail…</span>
        </div>
      </div>
    );
  }

  if (session) {
    return <Navigate to={role==='staff' && inboxSignInDestination(search)==='/dashboard' ? '/inbox' : inboxSignInDestination(search)} replace />;
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-canvas py-12 px-4 sm:px-6 lg:px-8">
      <div className="w-full max-w-md space-y-6 bg-card p-8 rounded-xl border border-line">
        <div className="text-center">
          <span className="inline-flex items-center gap-2.5 text-xl font-semibold tracking-[-0.02em] text-ink">
            <SailMark variant="container" className="h-8 w-8 shrink-0" />
            <span>ReviewSail</span>
          </span>
          <p className="mt-2 text-sm text-ink-muted">
            {view === 'sign_in' ? 'Sign in to manage your review invites' : 'Create your ReviewSail account'}
          </p>
        </div>
        <Auth
          supabaseClient={supabase}
          providers={[]}
          redirectTo={window.location.origin + (inboxSignInDestination(search).startsWith('/inbox') ? inboxLoginPath('/inbox', search) : '/login')}
          view={view}
          showLinks={false}
          // key forces a remount when the theme flips; ThemeSupa reads its
          // variables once on mount and would otherwise keep the old palette.
          key={resolved + view}
          appearance={authAppearance(dark)}
          theme={dark ? 'dark' : 'light'}
        />
        {view === 'sign_up' && (
          <p role="note" className="rounded-lg border border-line bg-card px-3 py-2.5 text-left text-sm leading-5 text-ink-muted">
            Already have an account? Choose “Already have an account? Sign in” below, or use “Forgot your password?” to recover access. New accounts need to confirm their email before signing in.
          </p>
        )}
        <div className="space-y-3 text-center text-sm">
          <Link to="/reset-password" className="block text-brand-600 underline pointer-coarse:py-3">Forgot your password?</Link>
          <button type="button" className="text-brand-600 underline pointer-coarse:min-h-11" onClick={() => setView(view === 'sign_in' ? 'sign_up' : 'sign_in')}>
            {view === 'sign_in' ? 'Create an account' : 'Already have an account? Sign in'}
          </button>
        </div>
      </div>
    </div>
  );
}
