import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import { expect, it, vi } from 'vitest';
import { Sidebar } from './Sidebar';
vi.mock('../context/AuthContext', () => ({ useAuth: () => ({ role: 'admin' }) }));
vi.mock('../context/ReviewSailContext', () => ({ useReviewSail: () => ({ feedbacks: [], activeLocationId: 'a' }) }));

it('shows the version and when it was built, without a click', () => {
  render(<MemoryRouter><Sidebar /></MemoryRouter>);
  expect(screen.queryByText('About ReviewSail')).not.toBeInTheDocument();
  expect(screen.getByText(`v${__APP_VERSION__}`)).toBeVisible();
  const built = new Date(__BUILD_TIME__);
  const date = built.toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
  const time = built.toLocaleTimeString(undefined, { hour: 'numeric', minute: '2-digit' });
  expect(screen.getByText(`${date} · ${time}`)).toBeVisible();
});
