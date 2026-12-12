import { beforeEach, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import QRCode from 'qrcode';
import PropertyQrCard from './PropertyQrCard';
vi.mock('qrcode', () => ({ default: { toDataURL: vi.fn().mockResolvedValue('data:image/png;base64,test') } }));
const copy = vi.fn().mockResolvedValue(undefined);
beforeEach(() => {
  vi.clearAllMocks();
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copy } });
});
it('uses the persisted address for the QR, clipboard and guest preview after a rename', async () => {
  render(<PropertyQrCard locationId="4e3dbda1-1dff-4980-984b-6a7918fae18b" locationName="Renamed House" publicHelpSlug="gransang-loft-house" />);
  const url = `${window.location.origin}/help/gransang-loft-house`;
  await screen.findByRole('img', { name: 'QR code linking to guest help for Renamed House' });
  expect(QRCode.toDataURL).toHaveBeenCalledWith(url, expect.any(Object));
  expect(screen.getByRole('link', { name: 'Preview as guest' })).toHaveAttribute('href', url + '?preview=1');
  fireEvent.click(screen.getByRole('button', { name: 'Copy guest link' }));
  await waitFor(() => expect(copy).toHaveBeenCalledWith(url));
});
it('retains a working encoded link for a property without a saved address', async () => {
  render(<PropertyQrCard locationId="4e3dbda1-1dff-4980-984b-6a7918fae18b" locationName="Existing House" />);
  expect(screen.getByRole('link', { name: 'Preview as guest' }).getAttribute('href')).toContain('/help/property/Tj29oR3_SYCYS2p5GPrhiw');
});
it('says to print the code, and not to share the link in Airbnb messages', () => {
  render(<PropertyQrCard locationId="4e3dbda1-1dff-4980-984b-6a7918fae18b" locationName="House" />);
  expect(screen.getByText('Print this code for your property, so guests can report a problem as soon as they arrive. Don’t share this link in Airbnb messages.')).toBeVisible();
});

it('doesn’t mention Airbnb to a host who doesn’t take Airbnb guests', () => {
  render(<PropertyQrCard locationId="4e3dbda1-1dff-4980-984b-6a7918fae18b" locationName="House" takesAirbnb={false} />);
  expect(screen.getByText('Print this code for your property, so guests can report a problem as soon as they arrive.')).toBeVisible();
  expect(screen.queryByText(/Airbnb/)).not.toBeInTheDocument();
});

it('styles its three actions alike', async () => {
  render(<PropertyQrCard locationId="4e3dbda1-1dff-4980-984b-6a7918fae18b" locationName="House" />);
  const [copy, save, print] = ['Copy guest link', 'Save QR', 'Print QR code'].map(name => screen.getByRole('button', { name }));
  expect(save.className).toBe(copy.className);
  expect(print.className).toBe(copy.className);
});
