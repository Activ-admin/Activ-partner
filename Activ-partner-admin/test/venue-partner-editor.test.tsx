// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { VenueDetail } from '../src/pages/venues/VenueDetail';
import { venuesApi } from '../src/api/venues.api';
import { partnersApi } from '../src/api/partners.api';

vi.mock('../src/hooks/useToast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../src/api/venues.api', () => ({ venuesApi: {
  getById: vi.fn(), update: vi.fn(), uploadPhotos: vi.fn(), updateAvailability: vi.fn(),
} }));
vi.mock('../src/api/partners.api', () => ({ partnersApi: { getById: vi.fn(), update: vi.fn() } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); });

function renderVenue() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/venues/venue']}>
        <Routes>
          <Route path="/venues/:id" element={<VenueDetail />} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

it('shows each missing live requirement once and opens the editor for bank details awaiting approval', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved', partnerId: 'owner-partner',
    bankAccount: { id: 'bank', status: 'under_review' },
    createdAt: '2026-11-02', updatedAt: '2026-11-02',
    liveReady: false,
    liveMissing: [
      'approved bank account', 'PAN document', 'approved bank account',
      'approved bank account', 'approved bank account',
    ],
  } } } as any);
  vi.mocked(partnersApi.getById).mockResolvedValue({ data: { data: { id: 'owner-partner' } } } as any);

  const client = renderVenue();
  expect(await screen.findByText('approved bank account, PAN document')).toBeTruthy();
  expect(screen.getByText('Bank details are saved and awaiting approval.')).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: 'Edit partner bank details' }));
  await waitFor(() => expect(partnersApi.getById).toHaveBeenCalledWith('owner-partner'));
  expect(screen.getByRole('dialog', { name: 'Edit bank details' })).toBeTruthy();
  expect(screen.queryByLabelText('First name')).toBeNull();
  client.clear();
});

it('saves only changed venue information and refreshes the detail', async () => {
  let name = 'Arena';
  vi.mocked(venuesApi.getById).mockImplementation(async () => ({ data: { data: {
    id: 'venue', name, address: 'Existing address', status: 'approved',
  } } } as any));
  vi.mocked(venuesApi.update).mockImplementation(async () => { name = 'Updated Arena'; return {} as any; });
  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Venue information' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit Venue information' }));
  expect(dialog.queryByLabelText('Add photos')).toBeNull();
  fireEvent.change(dialog.getByLabelText('Venue name'), { target: { value: 'Updated Arena' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  expect(await screen.findByRole('heading', { name: 'Updated Arena' })).toBeTruthy();
  expect(venuesApi.update).toHaveBeenCalledWith('venue', { name: 'Updated Arena' });
  client.clear();
});

it('opens the selected service gallery and uploads to the exact service', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    services: [{ id: 'service', name: 'Basketball', status: 'approved' }],
    images: [{ id: 'photo', imageUrl: '/photo.jpg', venueServiceId: 'service', caption: 'Court photo' }],
  } } } as any);
  vi.mocked(venuesApi.uploadPhotos).mockResolvedValue({} as any);
  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Photos for Basketball' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit Photos' }));
  expect(dialog.getByRole('img', { name: 'Court photo' })).toBeTruthy();
  const file = new File(['photo'], 'court.jpg', { type: 'image/jpeg' });
  fireEvent.change(dialog.getByLabelText('Add photos'), { target: { files: [file] } });
  fireEvent.click(dialog.getByRole('button', { name: 'Upload photos' }));
  await waitFor(() => expect(venuesApi.uploadPhotos).toHaveBeenCalledWith('venue', 'service', [file]));
  client.clear();
});

it('groups service photos by category and displays standalone venue photos separately', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    categories: [{ id: 'basketball', name: 'Basketball' }, { id: 'tennis', name: 'Tennis' }],
    services: [
      { id: 'court-a', name: 'Court A', categoryId: 'basketball', imageUrls: ['/basketball-a.jpg'], coverImageUrl: '/basketball-a.jpg' },
      { id: 'court-b', name: 'Court B', categoryId: 'basketball', imageUrls: ['/basketball-b.jpg'] },
      { id: 'tennis-court', name: 'Tennis court', categoryId: 'tennis', imageUrls: ['/tennis.jpg'] },
    ],
    images: [
      { id: 'a', venueServiceId: 'court-a', imageUrl: '/basketball-a.jpg', caption: 'Basketball A' },
      { id: 'front', venueServiceId: null, imageUrl: '/entrance.jpg', caption: 'Entrance' },
    ],
  } } } as any);
  const client = renderVenue();
  const basketball = within(await screen.findByRole('region', { name: 'Basketball photos' }));
  expect(basketball.getAllByRole('img')).toHaveLength(2);
  expect(basketball.getByRole('img', { name: 'Basketball A' })).toBeTruthy();
  expect(basketball.getByRole('img', { name: 'Court B photo 1' })).toBeTruthy();
  expect(basketball.getByText('Cover')).toBeTruthy();
  expect(within(screen.getByRole('region', { name: 'Tennis photos' })).getAllByRole('img')).toHaveLength(1);
  const venue = within(screen.getByRole('region', { name: 'Venue photos' }));
  expect(venue.getAllByRole('img')).toHaveLength(1);
  expect(venue.getByRole('img', { name: 'Entrance' })).toBeTruthy();
  client.clear();
});

it('preserves capacity and prices when editing a time range', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    categories: [{ id: 'basketball', name: 'Basketball' }],
    availability: { basketball: [{ day: 'Monday', slots: [
      { openTime: '09:00', closeTime: '17:00', capacity: 4, price: 800, discountedPrice: 600 },
    ] }] },
  } } } as any);
  vi.mocked(venuesApi.updateAvailability).mockResolvedValue({} as any);
  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Availability schedule' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit Availability schedule' }));
  fireEvent.change(dialog.getByLabelText('Closing time'), { target: { value: '18:00' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(venuesApi.updateAvailability).toHaveBeenCalledWith('venue', {
    basketball: { monday: [{ open: '09:00', close: '18:00', capacity: 4, price: 800, discountedPrice: 600 }] },
  }));
  client.clear();
});

it('opens the correct partner from the venue page and refreshes the displayed details after saving', async () => {
  let name = 'Original';
  vi.mocked(venuesApi.getById).mockImplementation(async () => ({ data: { data: {
    id: 'venue', name: 'Arena', partnerId: 'owner-partner', status: 'draft',
    partner: { id: 'owner-partner', firstName: name, businessName: 'Business' },
    createdAt: '2026-11-02', updatedAt: '2026-11-02',
  } } } as any));
  vi.mocked(partnersApi.getById).mockResolvedValue({ data: { data: {
    id: 'owner-partner', legalName: 'Business', firstName: name, phone: '+919876543210',
    status: 'active', kycStatus: 'PENDING', createdAt: '2026-11-02', updatedAt: '2026-11-02',
  } } } as any);
  vi.mocked(partnersApi.update).mockImplementation(async () => { name = 'Updated'; return { data: {} } as any; });
  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit partner' }));
  const firstName = await screen.findByLabelText('First name');
  expect(partnersApi.getById).toHaveBeenCalledWith('owner-partner');
  fireEvent.change(firstName, { target: { value: 'Updated' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(partnersApi.update).toHaveBeenCalledWith('owner-partner', { firstName: 'Updated' }));
  expect(await screen.findByText('Updated', { selector: 'span' })).toBeTruthy();
  expect(screen.queryByRole('dialog', { name: 'Partner details' })).toBeNull();
  client.clear();
});
