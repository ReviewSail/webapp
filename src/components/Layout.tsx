import { useEffect, useState } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import * as DropdownMenu from '@radix-ui/react-dropdown-menu';
import * as Dialog from '@radix-ui/react-dialog';
import { Sidebar } from './Sidebar';
import { SailMark } from './brand/SailMark';
import { useReviewSail } from '../context/ReviewSailContext';
import { useAuth } from '../context/AuthContext';
import { LogOut, Menu, Check, ChevronDown, Plus, X, Settings as SettingsIcon } from 'lucide-react';
import { supabase } from '../integrations/supabase/client';
import { isAdmin } from '../lib/roles';
import { cn } from '../lib/utils';
import { clearSetupReady, deferSetup, isFirstSetup, propertyLabel, saveSetupSoFar, setupDeferred, useSetupReady } from '../lib/setupFocus';
import { PropertyClock } from './PropertyClock';
import { PlanBar } from './PlanBar';
import { AccountClosingBanner, StaffClosingNotice } from './AccountClosing';
import { useAccountDeletion } from '../lib/accountDeletion';

/** What a page knows about the frame it is in: `wholeScreen` has no padding, for setup's own columns. */
export type PageFrame = { wholeScreen: boolean };

export function Layout() {
  const { locations, activeLocationId, setActiveLocationId } = useReviewSail();
  const { user, role } = useAuth();
  const navigate = useNavigate();
  const location = useLocation();
  const [navOpen, setNavOpen] = useState(false);
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState('');
  const signOut = async () => {
    if (signingOut) return;
    setSigningOut(true);
    setSignOutError('');
    try {
      // EGRESS-COST: low — explicit sign-out; cache removal follows SIGNED_OUT.
      // This device only: Settings → Account has "Sign out on all devices".
      const { error } = await supabase.auth.signOut({ scope: 'local' });
      if (error) throw error;
    } catch {
      setSignOutError('Could not sign out. Please try again; this browser may still be signed in.');
    } finally { setSigningOut(false); }
  };
  useEffect(() => { setNavOpen(false); }, [location.pathname, location.search]);
  const initials = user?.email ? user.email.substring(0, 2).toUpperCase() : 'AD';
  const activeLocation = locations.find(item => item.id === activeLocationId);
  // A new host's first setup gets the whole screen: nothing else in the app has
  // anything to show yet. "Save and finish later" brings the normal app back.
  const [laterFor, setLaterFor] = useState<string | null>(null);
  const focusedSetup = isAdmin(role) && location.pathname === '/dashboard' && !!activeLocation
    && !activeLocation.onboardingComplete && isFirstSetup(locations)
    && laterFor !== activeLocation.id && !setupDeferred(activeLocation.id);
  // The screen after setup keeps the same frame until the host moves on.
  const setupReady = useSetupReady(activeLocationId) && isAdmin(role) && location.pathname === '/dashboard' && !!activeLocation?.onboardingComplete;
  const [leaving, setLeaving] = useState(false);
  const [saveError, setSaveError] = useState(false);
  const finishLater = async () => {
    if (!activeLocation || leaving) return;
    setLeaving(true);
    setSaveError(false);
    try {
      await saveSetupSoFar();
      deferSetup(activeLocation.id);
      setLaterFor(activeLocation.id);
    } catch { setSaveError(true); } finally { setLeaving(false); }
  };
  const itemClass = 'flex cursor-pointer items-center gap-2 rounded-lg px-2.5 py-2.5 text-sm text-ink outline-none transition-colors data-[highlighted]:bg-canvas';
  const accountMenu = (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild><button className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-brand-50 pointer-coarse:h-11 pointer-coarse:w-11 text-xs font-semibold text-brand-700 transition-colors hover:bg-brand-100" aria-label="Account menu">{initials}</button></DropdownMenu.Trigger>
      <DropdownMenu.Portal><DropdownMenu.Content align="end" sideOffset={6} className="z-50 min-w-[14rem] max-w-[90vw] rounded-xl border border-line bg-card p-1 shadow-pop">
        {user?.email && <div className="border-b border-line px-2.5 py-2"><p className="truncate text-sm font-medium text-ink">{user.email}</p><p className="text-xs text-ink-muted">{isAdmin(role) ? 'Administrator' : 'Staff'}</p></div>}
        {/* Everyone: staff's Settings is their own account only. */}
        <DropdownMenu.Item onSelect={() => navigate('/settings?tab=account')} className={itemClass}><SettingsIcon className="h-4 w-4 text-ink-muted" />Account settings</DropdownMenu.Item>
        <DropdownMenu.Item disabled={signingOut} onSelect={() => { void signOut(); }} className={itemClass}><LogOut className="h-4 w-4 text-ink-muted" />{signingOut ? 'Signing out…' : 'Sign out'}</DropdownMenu.Item>
      </DropdownMenu.Content></DropdownMenu.Portal>
    </DropdownMenu.Root>
  );
  // The property's name and clock open one menu: the properties to switch
  // between when there are several, then (for admins) this property's settings
  // and adding another. Staff with a single property get plain text.
  const admin = isAdmin(role);
  // While the account is scheduled for deletion, admins see a banner on every
  // page and staff see only a notice (their data access is already gone).
  const closing = useAccountDeletion().data;
  const page = closing && !admin
    ? <StaffClosingNotice deletion={closing} onSignOut={() => { void signOut(); }} signingOut={signingOut} />
    : <>{closing && <AccountClosingBanner deletion={closing} />}<Outlet context={{ wholeScreen: focusedSetup } satisfies PageFrame} /></>;
  const switching = locations.length > 1;
  const hasPropertyMenu = switching || (admin && !!activeLocation);
  const propertyHeading = (
    <>
      <span className="flex min-w-0 items-center gap-1.5">
        <span className="truncate text-sm font-semibold">{activeLocation ? propertyLabel(activeLocation.name) : switching ? 'Select property' : 'ReviewSail'}</span>
        {hasPropertyMenu && <ChevronDown className="h-3.5 w-3.5 shrink-0 text-ink-muted" aria-hidden="true" />}
      </span>
      {activeLocation && <PropertyClock timezone={activeLocation.timezone} />}
    </>
  );
  const propertyMenu = hasPropertyMenu ? (
    <DropdownMenu.Root>
      <DropdownMenu.Trigger asChild><button type="button" className="-mx-2 flex min-w-0 max-w-[65vw] flex-col rounded-lg px-2 py-1 text-left transition-colors hover:bg-canvas sm:max-w-sm">{propertyHeading}</button></DropdownMenu.Trigger>
      <DropdownMenu.Portal><DropdownMenu.Content align="start" sideOffset={6} className="z-50 min-w-[14rem] max-w-[90vw] rounded-xl border border-line bg-card p-1 shadow-pop">
        {switching && locations.map(item => <DropdownMenu.Item key={item.id} onSelect={() => setActiveLocationId(item.id)} className={itemClass}><Check className={cn('h-4 w-4 shrink-0 text-brand-700', item.id === activeLocationId ? 'opacity-100' : 'opacity-0')} /><span className="truncate">{propertyLabel(item.name)}</span></DropdownMenu.Item>)}
        {switching && admin && <DropdownMenu.Separator className="my-1 h-px bg-line" />}
        {admin && <>
          <DropdownMenu.Item onSelect={() => navigate('/settings?tab=locations')} className={itemClass}><SettingsIcon className="h-4 w-4 shrink-0 text-ink-muted" />Property settings</DropdownMenu.Item>
          <DropdownMenu.Item onSelect={() => navigate('/settings?tab=locations&add=property')} className={itemClass}><Plus className="h-4 w-4 shrink-0 text-ink-muted" />Add a property</DropdownMenu.Item>
        </>}
      </DropdownMenu.Content></DropdownMenu.Portal>
    </DropdownMenu.Root>
  ) : <div className="flex min-w-0 flex-col">{propertyHeading}</div>;
  const signOutAlert = signOutError && <p role="alert" className="px-4 py-2 text-sm text-critical">{signOutError}</p>;
  const quietButton = 'rounded-lg px-3 py-2 text-[15px] font-semibold text-brand-700 transition-colors hover:bg-canvas disabled:opacity-50 pointer-coarse:min-h-11';
  if (focusedSetup || setupReady) return (
    <div className="flex h-[100dvh] flex-col overflow-hidden bg-canvas text-ink">
      <a href="#main-content" className="sr-only z-[60] rounded-lg bg-card p-3 text-ink focus:not-sr-only focus:absolute focus:left-4 focus:top-4">Skip to content</a>
      <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-line bg-card px-4 md:px-8">
        <p className="flex items-center gap-2.5 text-lg font-bold tracking-[-0.02em] text-brand-900 dark:text-ink"><SailMark className="h-7 w-7 shrink-0 text-card" /><span>ReviewSail</span></p>
        <div className="flex items-center gap-2">
          {focusedSetup
            ? <button type="button" onClick={() => { void finishLater(); }} disabled={leaving} aria-label="Save and finish later" className={quietButton}>
              {leaving ? 'Saving…' : <><span className="sm:hidden">Later</span><span className="max-sm:hidden">Save and finish later</span></>}
            </button>
            : <button type="button" onClick={clearSetupReady} aria-label="Go to your overview" className={quietButton}>
              <span className="sm:hidden">Overview</span><span className="max-sm:hidden">Go to your overview</span>
            </button>}
          {accountMenu}
        </div>
      </header>
      {signOutAlert}
      {saveError && <p role="alert" className="border-b border-line bg-critical-soft px-4 py-2.5 text-sm text-critical md:px-8">We couldn’t save your answers, so setup is still open. Try again.</p>}
      <main id="main-content" tabIndex={-1} className={cn('flex flex-1 flex-col overflow-y-auto', setupReady && 'p-4 md:p-8')}>{page}</main>
    </div>
  );
  return (
    <div className="flex h-[100dvh] overflow-hidden bg-canvas text-ink">
      <a href="#main-content" className="sr-only z-[60] rounded-lg bg-card p-3 text-ink focus:not-sr-only focus:absolute focus:left-4 focus:top-4">Skip to content</a>
      <aside className="hidden shrink-0 md:flex"><Sidebar /></aside>
      <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
        <header className="flex h-16 shrink-0 items-center justify-between gap-3 border-b border-line bg-card px-4 md:px-8">
          <div className="flex min-w-0 items-center gap-2">
            <Dialog.Root open={navOpen} onOpenChange={setNavOpen}>
              <Dialog.Trigger asChild><button className="-ml-2 rounded-lg p-2.5 text-ink-muted md:hidden" aria-label="Open navigation"><Menu className="h-5 w-5" /></button></Dialog.Trigger>
              <Dialog.Portal>
                <Dialog.Overlay className="fixed inset-0 z-40 bg-brand-950/60" />
                <Dialog.Content className="fixed inset-y-0 left-0 z-50 w-56" aria-describedby={undefined}>
                  <Dialog.Title className="sr-only">Navigation</Dialog.Title>
                  <Sidebar onNavigate={() => setNavOpen(false)} />
                  <Dialog.Close asChild><button aria-label="Close navigation" className="absolute right-[-48px] top-3 rounded-lg bg-card p-2.5 text-ink"><X className="h-5 w-5" /></button></Dialog.Close>
                </Dialog.Content>
              </Dialog.Portal>
            </Dialog.Root>
            {propertyMenu}
          </div>
          {accountMenu}
        </header>
        {signOutAlert}
        {!closing && <PlanBar />}
        <main id="main-content" tabIndex={-1} className="flex-1 overflow-y-auto p-4 md:p-8"><div className="mx-auto max-w-6xl">{page}</div></main>
      </div>
    </div>
  );
}
