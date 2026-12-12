import { AccountSettings } from '../components/settings/AccountSettings';

/**
 * Settings for staff: their own name, sign-in and help. The property,
 * messages, team and billing tabs stay with administrators.
 */
export default function StaffSettings() {
  return (
    <div className="mx-auto max-w-4xl space-y-8">
      <div>
        <h1 className="text-2xl font-bold text-ink">Settings</h1>
        <p className="mt-1 text-sm text-ink-muted">Your name, your sign-in, and how to reach us.</p>
      </div>
      <AccountSettings />
    </div>
  );
}
