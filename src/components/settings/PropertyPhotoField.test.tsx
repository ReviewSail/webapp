import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { PropertyPhotoField } from './PropertyPhotoField';

const fixture = vi.hoisted(() => ({ set: vi.fn(), remove: vi.fn() }));
vi.mock('../../context/ReviewSailContext', () => ({
  useReviewSail: () => ({ setPropertyPhoto: fixture.set, removePropertyPhoto: fixture.remove }),
}));

const property = { id: 'a', name: 'Harbour Inn' };
const photo = new File(['x'], 'house.jpg', { type: 'image/jpeg' });
const choose = (label: string) => fireEvent.change(screen.getByLabelText(label), { target: { files: [photo] } });

beforeEach(() => {
  fixture.set.mockReset().mockResolvedValue(undefined);
  fixture.remove.mockReset().mockResolvedValue(undefined);
});

describe('property photo', () => {
  it('uploads the chosen photo for this property', async () => {
    render(<PropertyPhotoField property={property} />);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    choose('Add a photo');
    await waitFor(() => expect(fixture.set).toHaveBeenCalledWith('a', photo));
  });

  it('shows the current photo and can replace or remove it', async () => {
    render(<PropertyPhotoField property={{ ...property, photoUrl: 'https://files.example/a.jpg' }} />);
    expect(screen.getByRole('img', { name: 'Harbour Inn' })).toHaveAttribute('src', 'https://files.example/a.jpg');
    expect(screen.getByLabelText('Change photo')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Remove photo' }));
    await waitFor(() => expect(fixture.remove).toHaveBeenCalledWith('a'));
  });

  it('says what went wrong and lets the host try again', async () => {
    fixture.set.mockRejectedValueOnce(new Error('We couldn’t open that photo. Try a different one.'));
    render(<PropertyPhotoField property={property} />);
    choose('Add a photo');
    expect(await screen.findByRole('alert')).toHaveTextContent('couldn’t open that photo');
    choose('Add a photo');
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
  });
});
