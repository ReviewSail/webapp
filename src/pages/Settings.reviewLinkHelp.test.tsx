import { fireEvent, render, screen, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { beforeEach, expect, it, vi } from 'vitest';
import SettingsPage from './Settings';
import { assessGoogleReviewUrl } from '../lib/googleReviewUrl';

const fixture = vi.hoisted(() => ({ state: {} as any }));
vi.mock('../integrations/supabase/client', () => ({ supabase: { functions: { invoke: vi.fn() } } }));
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin', session: { user: { email: 'admin@example.invalid' } } }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => fixture.state }));
vi.mock('../components/ui/Toast', () => ({ useToast: () => ({ toast: { success: vi.fn(), error: vi.fn() } }) }));
vi.mock('../components/settings/AppearanceSettings', () => ({ AppearanceSettings: () => null }));

beforeEach(() => {
  fixture.state = {
    locations: [{ id: 'a', name: 'Test property', timezone: 'UTC', googlePlaceUrl: '' }],
    activeLocationId: 'a', orders: [], customers: [], reviewRequests: [], feedbacks: [], digestSetting: null,
    updateLocationSettings: vi.fn(),
  };
  render(<MemoryRouter initialEntries={['/settings']}><SettingsPage /></MemoryRouter>);
});

const infoButton = () => screen.getByRole('button', { name: 'How to get this link' });

it('names the review link field, so the help sits next to a labelled box', () => {
  expect(screen.getByLabelText('Google Review Link')).toHaveAttribute('placeholder', 'https://g.page/r/.../review');
});

it('keeps the steps closed until the (i) button is pressed', () => {
  expect(infoButton()).toHaveAttribute('aria-expanded', 'false');
  expect(screen.queryByRole('region', { name: 'How to get this link' })).not.toBeInTheDocument();

  fireEvent.click(infoButton());

  expect(infoButton()).toHaveAttribute('aria-expanded', 'true');
  const help = screen.getByRole('region', { name: 'How to get this link' });
  expect(within(help).getByText('I manage the property on Google')).toBeInTheDocument();
  expect(within(help).getByText('I don’t manage it on Google')).toBeInTheDocument();
});

it('opens the steps under the box, which they call “the box above”', () => {
  fireEvent.click(infoButton());
  const field = screen.getByLabelText('Google Review Link');
  const help = screen.getByRole('region', { name: 'How to get this link' });

  expect(field.compareDocumentPosition(help) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});

it('gives the owner route with Google’s own button names', () => {
  fireEvent.click(infoButton());
  const help = screen.getByRole('region', { name: 'How to get this link' });

  const profile = within(help).getByRole('link', { name: /Google Business Profile/ });
  expect(profile).toHaveAttribute('href', 'https://business.google.com/reviews');
  expect(profile).toHaveAttribute('target', '_blank');
  expect(profile).toHaveAttribute('rel', 'noopener noreferrer');
  expect(help).toHaveTextContent('Choose “Read reviews”, then “Get more reviews”.');
  expect(help).toHaveTextContent('Choose “Copy” and paste the link in the box above.');
});

it('gives a route that needs no access to the Google profile', () => {
  fireEvent.click(infoButton());
  const help = screen.getByRole('region', { name: 'How to get this link' });

  expect(within(help).getByRole('link', { name: /Place ID Finder/ })).toHaveAttribute(
    'href', 'https://developers.google.com/maps/documentation/javascript/examples/places-placeid-finder');
  expect(help).toHaveTextContent('Copy the code after “Place ID” (it starts with ChIJ) and paste it in the box above.');
});

it('says how to tell the link is right', () => {
  fireEvent.click(infoButton());
  expect(screen.getByRole('region', { name: 'How to get this link' }))
    .toHaveTextContent('Then choose “Preview what guests see”. The right link opens Google’s review box with stars.');
});

it('closes again and puts the focus back on the (i) button', () => {
  fireEvent.click(infoButton());
  fireEvent.click(screen.getByRole('button', { name: 'Close' }));

  expect(screen.queryByRole('region', { name: 'How to get this link' })).not.toBeInTheDocument();
  expect(infoButton()).toHaveFocus();
});

it('points a profile link at the steps instead of a button Google no longer shows', () => {
  const { message } = assessGoogleReviewUrl('https://maps.app.goo.gl/abc');
  expect(message).not.toContain('Ask for reviews');
  expect(message).toContain('“How to get this link”');
});
