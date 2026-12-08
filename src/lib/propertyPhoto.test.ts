import { beforeEach, describe, expect, it, vi } from 'vitest';

const fake = vi.hoisted(() => ({
  upload: vi.fn(),
  remove: vi.fn(),
  update: vi.fn(),
  saved: vi.fn(),
}));

vi.mock('../integrations/supabase/client', () => ({
  supabase: {
    storage: {
      from: (bucket: string) => ({
        upload: (...args: unknown[]) => fake.upload(bucket, ...args),
        remove: (paths: string[]) => fake.remove(bucket, paths),
        getPublicUrl: (path: string) => ({ data: { publicUrl: `https://files.example/${bucket}/${path}` } }),
      }),
    },
    from: (table: string) => ({
      update: (values: unknown) => {
        fake.update(table, values);
        return { eq: () => ({ select: () => ({ single: () => fake.saved() }) }) };
      },
    }),
  },
}));

import {
  deletePropertyPhoto,
  photoCrop,
  preparePropertyPhoto,
  propertyPhotoUrl,
  savePropertyPhoto,
} from './propertyPhoto';

const LOCATION = '11111111-2222-3333-4444-555555555555';

beforeEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  fake.upload.mockReset().mockResolvedValue({ error: null });
  fake.remove.mockReset().mockResolvedValue({ error: null });
  fake.update.mockReset();
  fake.saved.mockReset().mockResolvedValue({ error: null });
});

describe('photoCrop', () => {
  it('keeps the middle of a tall phone photo, without enlarging it', () => {
    expect(photoCrop(512, 768)).toEqual({ sx: 0, sy: 214, sw: 512, sh: 341, width: 512, height: 341 });
  });

  it('trims the sides of a very wide photo and shrinks it to 1600 across', () => {
    expect(photoCrop(4000, 2000)).toEqual({ sx: 500, sy: 0, sw: 3000, sh: 2000, width: 1600, height: 1067 });
  });
});

describe('preparePropertyPhoto', () => {
  it('refuses a file that is not a photo', async () => {
    const pdf = new File(['x'], 'menu.pdf', { type: 'application/pdf' });
    await expect(preparePropertyPhoto(pdf)).rejects.toThrow('Choose a JPG, PNG or WebP photo.');
  });

  it('explains when the photo cannot be opened', async () => {
    vi.stubGlobal('createImageBitmap', vi.fn().mockRejectedValue(new Error('decode')));
    const broken = new File(['x'], 'house.jpg', { type: 'image/jpeg' });
    await expect(preparePropertyPhoto(broken)).rejects.toThrow('We couldn’t open that photo. Try a different one.');
  });

  it('crops the photo and saves it as a JPEG', async () => {
    const bitmap = { width: 512, height: 768, close: vi.fn() };
    vi.stubGlobal('createImageBitmap', vi.fn().mockResolvedValue(bitmap));
    const drawImage = vi.fn();
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue({ drawImage } as never);
    const jpeg = new Blob(['small'], { type: 'image/jpeg' });
    const toBlob = vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(done => done(jpeg));

    const result = await preparePropertyPhoto(new File(['x'], 'house.png', { type: 'image/png' }));

    expect(result).toBe(jpeg);
    expect(drawImage).toHaveBeenCalledWith(bitmap, 0, 214, 512, 341, 0, 0, 512, 341);
    expect(toBlob).toHaveBeenCalledWith(expect.any(Function), 'image/jpeg', 0.82);
    expect(bitmap.close).toHaveBeenCalled();
  });
});

describe('savePropertyPhoto', () => {
  const jpeg = new Blob(['x'], { type: 'image/jpeg' });

  it('stores the photo in the property’s own folder and replaces the old one', async () => {
    await savePropertyPhoto(LOCATION, `${LOCATION}/old.jpg`, jpeg);

    const [bucket, path, body, options] = fake.upload.mock.calls[0];
    expect(bucket).toBe('property-photos');
    // The same shape the database insists on.
    expect(path).toMatch(new RegExp(`^${LOCATION}/[a-z0-9-]+\\.jpg$`));
    expect(body).toBe(jpeg);
    expect(options).toMatchObject({ contentType: 'image/jpeg' });
    expect(fake.update).toHaveBeenCalledWith('locations', { photo_path: path });
    expect(fake.remove).toHaveBeenCalledWith('property-photos', [`${LOCATION}/old.jpg`]);
  });

  it('keeps the old photo and discards the new file when the property cannot be updated', async () => {
    fake.saved.mockResolvedValue({ error: new Error('not allowed') });

    await expect(savePropertyPhoto(LOCATION, `${LOCATION}/old.jpg`, jpeg)).rejects.toThrow('not allowed');

    const path = fake.upload.mock.calls[0][1];
    expect(fake.remove.mock.calls).toEqual([['property-photos', [path]]]);
  });

  it('does not touch the property when the upload fails', async () => {
    fake.upload.mockResolvedValue({ error: new Error('too large') });
    await expect(savePropertyPhoto(LOCATION, undefined, jpeg)).rejects.toThrow('too large');
    expect(fake.update).not.toHaveBeenCalled();
  });
});

describe('deletePropertyPhoto', () => {
  it('forgets the photo before removing the file', async () => {
    await deletePropertyPhoto(LOCATION, `${LOCATION}/old.jpg`);
    expect(fake.update).toHaveBeenCalledWith('locations', { photo_path: null });
    expect(fake.remove).toHaveBeenCalledWith('property-photos', [`${LOCATION}/old.jpg`]);
    expect(fake.update.mock.invocationCallOrder[0]).toBeLessThan(fake.remove.mock.invocationCallOrder[0]);
  });
});

describe('propertyPhotoUrl', () => {
  it('gives the public address of a stored photo, and nothing when there is none', () => {
    expect(propertyPhotoUrl(`${LOCATION}/a.jpg`)).toBe(`https://files.example/property-photos/${LOCATION}/a.jpg`);
    expect(propertyPhotoUrl(null)).toBeUndefined();
    expect(propertyPhotoUrl(undefined)).toBeUndefined();
  });
});
