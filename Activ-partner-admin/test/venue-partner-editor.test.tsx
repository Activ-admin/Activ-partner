// @vitest-environment jsdom
import React from 'react';
import { afterEach, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter, Route, Routes } from 'react-router-dom';
import { VenueDetail } from '../src/pages/venues/VenueDetail';
import { venuesApi } from '../src/api/venues.api';
import { partnersApi } from '../src/api/partners.api';
import { gstVerificationApi } from '../src/api/gst-verification.api';
import { categoriesApi } from '../src/api/categories.api';
import { questionsApi } from '../src/api/questions.api';

vi.mock('../src/hooks/useToast', () => ({ useToast: () => ({ success: vi.fn(), error: vi.fn() }) }));
vi.mock('../src/api/venues.api', () => ({ venuesApi: {
  getById: vi.fn(), approveLegalDocuments: vi.fn(), delete: vi.fn(), update: vi.fn(), uploadPhotos: vi.fn(),
  removePhoto: vi.fn(), updateService: vi.fn(), updateAnswer: vi.fn(),
  updateCategories: vi.fn(), getActiveAmenities: vi.fn(), updateLegal: vi.fn(),
} }));
vi.mock('../src/api/partners.api', () => ({ partnersApi: { getById: vi.fn(), update: vi.fn() } }));
vi.mock('../src/api/gst-verification.api', () => ({ gstVerificationApi: { approve: vi.fn() } }));
vi.mock('../src/api/categories.api', () => ({ categoriesApi: { getAllActive: vi.fn() } }));
vi.mock('../src/api/questions.api', () => ({ questionsApi: { getByCategory: vi.fn() } }));
afterEach(() => { cleanup(); vi.resetAllMocks(); localStorage.clear(); });

function renderVenue() {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false, gcTime: 0 } } });
  render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={['/venues/venue']}>
        <Routes>
          <Route path="/venues/:id" element={<VenueDetail />} />
          <Route path="/venues" element={<div>Venue list</div>} />
        </Routes>
      </MemoryRouter>
    </QueryClientProvider>,
  );
  return client;
}

it('returns to the list without fetching the deleted venue again', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
  } } } as any);
  vi.mocked(venuesApi.delete).mockResolvedValue({ data: { message: 'Venue deleted successfully' } } as any);
  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Delete Venue' }));
  fireEvent.click(await screen.findByRole('button', { name: 'Delete' }));
  await screen.findByText('Venue list');
  expect(venuesApi.delete).toHaveBeenCalledWith('venue');
  expect(venuesApi.getById).toHaveBeenCalledTimes(1);
  client.clear();
});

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

it('uses one service editor to save details, upload a batch and remove a saved photo', async () => {
  let images = [{ id: 'photo', imageUrl: '/photo.jpg', venueServiceId: 'service', caption: 'Court photo' }];
  localStorage.setItem('uploaded-photo-names:venue:service', JSON.stringify(['photo.jpg']));
  vi.mocked(venuesApi.getById).mockImplementation(async () => ({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    services: [{ id: 'service', name: 'Basketball', status: 'approved' }],
    images,
  } } } as any));
  vi.mocked(venuesApi.uploadPhotos).mockResolvedValue({} as any);
  vi.mocked(venuesApi.removePhoto).mockImplementation(async () => { images = []; return {} as any; });
  vi.mocked(venuesApi.updateService).mockResolvedValue({} as any);
  vi.mocked(venuesApi.getActiveAmenities).mockResolvedValue({ data: { data: [{ title: 'Parking' }] } } as any);
  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Services & pricing' }));
  expect(screen.queryByRole('button', { name: /edit (services & pricing|photos) for/i })).toBeNull();
  const dialog = within(screen.getByRole('dialog', { name: 'Edit Services & pricing' }));
  expect(dialog.queryByLabelText('Price per hour (₹)')).toBeNull();
  expect(dialog.queryByLabelText('Capacity')).toBeNull();
  expect(dialog.queryByLabelText('Minimum booking duration (min)')).toBeNull();
  expect(dialog.queryByLabelText('Maximum booking duration (min)')).toBeNull();
  expect(dialog.getByRole('img', { name: 'Court photo' })).toBeTruthy();
  const files = ['court.jpg', 'seats.jpg', 'entrance.jpg'].map(name => new File([name], name, { type: 'image/jpeg' }));
  const picker = dialog.getByLabelText('Add photos');
  const savedPhoto = new File(['photo'], 'photo.jpg', { type: 'image/jpeg' });
  expect(dialog.getByText('Choose File')).toBeTruthy();
  expect(dialog.getByText('No file chosen')).toBeTruthy();
  fireEvent.change(picker, { target: { files: [savedPhoto] } });
  expect(dialog.getByRole('alert').textContent).toBe('Upload different image.');
  fireEvent.change(picker, { target: { files: files.slice(0, 2) } });
  fireEvent.change(picker, { target: { files: files.slice(2) } });
  fireEvent.click(dialog.getByRole('button', { name: 'Remove selected photo seats.jpg' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Upload photos (2)' }));
  await waitFor(() => expect(venuesApi.uploadPhotos).toHaveBeenCalledWith('venue', 'service', [files[0], files[2]]));

  await waitFor(() => expect(dialog.getByRole('button', { name: 'Remove photo' }).hasAttribute('disabled')).toBe(false));
  fireEvent.click(dialog.getByRole('button', { name: 'Remove photo' }));
  expect(venuesApi.removePhoto).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Confirm removal' }));
  await waitFor(() => expect(dialog.queryByRole('img', { name: 'Court photo' })).toBeNull());
  expect(venuesApi.removePhoto).toHaveBeenCalledWith('photo');
  expect(venuesApi.updateService).not.toHaveBeenCalled();

  fireEvent.change(picker, { target: { files: [savedPhoto] } });
  expect(dialog.queryByText('Upload different image.')).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Upload photos (1)' }));
  await waitFor(() => expect(venuesApi.uploadPhotos).toHaveBeenLastCalledWith('venue', 'service', [savedPhoto]));
  await waitFor(() => expect(dialog.queryByRole('button', { name: 'Remove selected photo photo.jpg' })).toBeNull());

  fireEvent.change(dialog.getByLabelText('Service name'), { target: { value: 'Basketball court' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(venuesApi.updateService).toHaveBeenCalledWith('service', { name: 'Basketball court' }));
  client.clear();
});

it('requires the PAN number and card together', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved', partner: { id: 'owner' },
  } } } as any);
  vi.mocked(venuesApi.updateLegal).mockResolvedValue({} as any);
  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit KYC documents' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit KYC documents' }));
  const save = () => fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  const number = dialog.getByLabelText('PAN number');

  fireEvent.change(number, { target: { value: 'ABCDE1234F' } });
  save();
  await dialog.findByText('Upload a PAN card for the PAN number.');
  fireEvent.change(number, { target: { value: '' } });
  const file = new File(['card'], 'pan.png', { type: 'image/png' });
  fireEvent.change(dialog.getByLabelText('PAN card'), { target: { files: [file] } });
  save();
  await dialog.findByText('Enter the PAN number for the PAN card.');
  expect(venuesApi.updateLegal).not.toHaveBeenCalled();

  fireEvent.change(number, { target: { value: 'ABCDE1234F' } });
  save();
  await waitFor(() => expect(venuesApi.updateLegal).toHaveBeenCalledTimes(1));
  const [, payload] = vi.mocked(venuesApi.updateLegal).mock.calls[0];
  expect(payload.get('panCard')).toEqual(file);
  expect(payload.get('panNumber')).toBe('ABCDE1234F');
  client.clear();
});

it('stages KYC removals and lets admins discard a selected replacement', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    partner: { aadhaarCardUrl: '/aadhaar.png', panNumber: 'ABCDE1234F' },
  } } } as any);
  vi.mocked(venuesApi.updateLegal).mockResolvedValue({} as any);
  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit KYC documents' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit KYC documents' }));

  expect(dialog.queryByRole('checkbox')).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Remove Aadhaar card' }));
  expect(dialog.getByText('Will be removed when saved')).toBeTruthy();
  expect(venuesApi.updateLegal).not.toHaveBeenCalled();
  fireEvent.click(dialog.getByRole('button', { name: 'Undo removal of Aadhaar card' }));
  expect(dialog.getByText('Current Aadhaar card')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Remove Aadhaar card' }));

  const file = new File(['replacement'], 'replacement.png', { type: 'image/png' });
  fireEvent.change(dialog.getByLabelText('PAN card'), { target: { files: [file] } });
  const removePan = dialog.getByRole('button', { name: 'Remove PAN card' });
  expect(removePan.parentElement?.textContent).toContain('replacement.png');
  fireEvent.click(removePan);
  expect(dialog.getByText('Current PAN number')).toBeTruthy();
  fireEvent.click(dialog.getByRole('button', { name: 'Remove PAN card' }));

  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(venuesApi.updateLegal).toHaveBeenCalledTimes(1));
  const [venueId, payload] = vi.mocked(venuesApi.updateLegal).mock.calls[0];
  expect(venueId).toBe('venue');
  expect([...payload.entries()]).toEqual([['clearAadhaarCard', 'true'], ['clearPanCard', 'true']]);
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

  fireEvent.click(screen.getByRole('button', { name: 'Edit Photos' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit Photos' }));
  const gallery = dialog.getByRole('button', { name: 'Photo gallery' });
  expect(dialog.getByText('Choose File')).toBeTruthy();
  expect(gallery.textContent).toContain('Court A');
  expect(dialog.getByRole('img', { name: 'Basketball A' })).toBeTruthy();
  fireEvent.click(gallery);
  expect(screen.queryByRole('option', { name: 'Venue photos' })).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: 'Tennis court' }));
  expect(dialog.queryByRole('img', { name: 'Basketball A' })).toBeNull();
  client.clear();
});

it('labels suspended and archived photos by activity and only shows configured booking durations', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    categories: [{ id: 'archery', name: 'Archery' }, { id: 'cricket', name: 'Cricket' }],
    services: [
      { id: 'archery-range', name: 'Archery Range', categoryId: 'archery', status: 'approved', isActive: false, minDuration: null },
      { id: 'cricket-turf', name: 'Cricket Turf', categoryId: 'cricket', status: 'approved', isActive: true, minDuration: 100, maxDuration: 500 },
    ],
    archivedServices: [
      { id: 'archery-old', name: 'Original Archery', categoryId: 'archery', status: 'archived', isActive: false },
    ],
    images: [
      { id: 'current', venueServiceId: 'archery-range', imageUrl: '/archery.jpg' },
      { id: 'old', venueServiceId: 'archery-old', imageUrl: '/original-archery.jpg' },
    ],
  } } } as any);
  const client = renderVenue();
  const services = within((await screen.findByRole('heading', { name: /Services & Pricing/ })).parentElement!);
  expect(services.getByText('Archery Range').parentElement?.textContent).toContain('Suspended');
  expect(services.getByText('Minimum booking duration: 100 min')).toBeTruthy();
  expect(services.getByText('Maximum booking duration: 500 min')).toBeTruthy();
  expect(services.queryByText(/Min:|duration: +min/)).toBeNull();

  const suspended = within(screen.getByRole('region', { name: 'Archery Range photos' }));
  expect(suspended.getByText('Suspended')).toBeTruthy();
  expect(suspended.getByRole('img', { name: 'Archery Range photo 1' })).toBeTruthy();
  const archived = within(screen.getByRole('region', { name: 'Original Archery photos' }));
  expect(archived.getByText('Archived')).toBeTruthy();
  expect(archived.getByRole('img', { name: 'Original Archery photo 1' })).toBeTruthy();
  expect(screen.queryByRole('region', { name: 'Other activity photos' })).toBeNull();
  client.clear();
});

it('switches questions and saves the selected Yes or No answer as a boolean', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    answers: [
      { id: 'lighting', question: { questionText: 'Lighting' }, answer: true },
      { id: 'ball', question: { questionText: 'Ball Provided' }, answer: true },
    ],
  } } } as any);
  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Q&A responses' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit Q&A responses' }));
  const answer = dialog.getByRole('button', { name: 'Answer' });
  fireEvent.click(answer);
  fireEvent.click(screen.getByRole('option', { name: 'No' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Question' }));
  fireEvent.click(screen.getByRole('option', { name: 'Ball Provided' }));
  expect(answer.textContent).toBe('Yes');
  fireEvent.click(answer);
  fireEvent.click(screen.getByRole('option', { name: 'No' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(venuesApi.updateAnswer).toHaveBeenCalledWith('venue', 'ball', false));
  client.clear();
});

it('uses the activity question type when editing stored answers', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    answers: [
      { id: 'environment', answer: 'Indoor', question: {
        question: 'Indoor/Outdoor', questionType: 'select', options: ['Indoor', 'Outdoor'],
      } },
      { id: 'courts', answer: '2', question: {
        question: 'No. of Courts', questionType: 'number_stepper',
      } },
    ],
  } } } as any);
  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Q&A responses' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit Q&A responses' }));
  const dropdown = dialog.getByRole('button', { name: 'Indoor/Outdoor' });
  expect(dropdown.textContent).toBe('Indoor');
  fireEvent.click(dropdown);
  const options = within(screen.getByRole('listbox', { name: 'Indoor/Outdoor' }));
  expect(options.getAllByRole('option').map(option => option.textContent)).toEqual(['Select an option', 'Indoor', 'Outdoor']);
  fireEvent.click(options.getByRole('option', { name: 'Outdoor' }));
  expect(dropdown.textContent).toBe('Outdoor');
  fireEvent.click(dialog.getByRole('button', { name: 'Question' }));
  fireEvent.click(screen.getByRole('option', { name: 'No. of Courts' }));
  const courts = dialog.getByRole('spinbutton', { name: 'No. of Courts' }) as HTMLInputElement;
  expect(courts.value).toBe('2');
  expect(courts.step).toBe('1');
  fireEvent.change(courts, { target: { value: '3' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(venuesApi.updateAnswer).toHaveBeenCalledWith('venue', 'courts', 3));
  client.clear();
});

it('shows the activity measurement units and saves in the configured unit', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    answers: [{ id: 'area', answer: '5000', question: {
      question: 'Total Floor Area', questionType: 'number', unit: 'sq ft', placeholder: '5000 sq ft',
    } }],
  } } } as any);
  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Q&A responses' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit Q&A responses' }));
  const field = dialog.getByRole('spinbutton', { name: 'Total Floor Area' }) as HTMLInputElement;
  const units = dialog.getByRole('button', { name: 'Total Floor Area unit' });
  expect(units.textContent).toBe('sq ft');
  expect(field.value).toBe('5000');
  fireEvent.click(units);
  fireEvent.click(screen.getByRole('option', { name: 'sq m' }));
  expect(field.valueAsNumber).toBeCloseTo(464.5152);
  fireEvent.change(field, { target: { value: '929.0304' } });
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(venuesApi.updateAnswer).toHaveBeenCalledWith('venue', 'area', 10000));
  client.clear();
});

it('requires activity setup for a newly selected category before saving', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    categories: [{ id: 'tennis', name: 'Tennis' }],
    services: [{ id: 'existing', categoryId: 'tennis', name: 'Tennis' }],
  } } } as any);
  vi.mocked(categoriesApi.getAllActive).mockResolvedValue({ data: { data: [
    { id: 'tennis', name: 'Tennis' }, { id: 'basketball', name: 'Basketball' },
  ] } } as any);
  vi.mocked(questionsApi.getByCategory).mockResolvedValue({ data: { data: [
    { id: 'description', questionText: 'Activity description', questionType: 'textarea', isRequired: true },
    { id: 'plan', questionText: 'Floor plan', questionType: 'file', isRequired: true },
  ] } } as any);
  vi.mocked(venuesApi.getActiveAmenities).mockResolvedValue({ data: { data: [{ title: 'Parking' }] } } as any);
  vi.mocked(venuesApi.updateCategories).mockResolvedValue({} as any);

  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Categories' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit Categories' }));
  expect(dialog.queryByRole('group', { name: 'Tennis details' })).toBeNull();
  fireEvent.click(await dialog.findByRole('checkbox', { name: 'Basketball' }));
  const details = within(dialog.getByRole('group', { name: 'Basketball details' }));
  const description = await details.findByLabelText(/Activity description/);
  expect(questionsApi.getByCategory).toHaveBeenCalledWith('basketball', expect.anything());
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  expect((await dialog.findByRole('alert')).textContent).toContain('Choose 4–12');
  expect(venuesApi.updateCategories).not.toHaveBeenCalled();

  const photos = ['front', 'court', 'rear', 'side'].map(name => new File([name], `${name}.jpg`, { type: 'image/jpeg' }));
  fireEvent.change(details.getByLabelText(/Activity photos/), { target: { files: photos } });
  fireEvent.click(await details.findByRole('checkbox', { name: 'Parking' }));
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(dialog.getByRole('alert').textContent).toContain('Activity description'));
  fireEvent.change(description, { target: { value: 'Indoor court' } });
  fireEvent.change(details.getByLabelText(/Floor plan/), {
    target: { files: [new File(['%PDF-'], 'plan.pdf', { type: 'application/pdf' })] },
  });
  expect(details.queryByRole('group', { name: 'Operating schedule' })).toBeNull();
  fireEvent.click(dialog.getByRole('button', { name: 'Save changes' }));

  await waitFor(() => expect(venuesApi.updateCategories).toHaveBeenCalledTimes(1));
  const [venueId, body] = vi.mocked(venuesApi.updateCategories).mock.calls[0];
  expect(venueId).toBe('venue');
  expect(JSON.parse(String(body.get('setup')))).toEqual({
    previousCategoryIds: ['tennis'], categoryIds: ['tennis', 'basketball'],
    activities: [{
      categoryId: 'basketball', photos: [1, 2, 3, 4], amenities: ['Parking'],
      answers: [{ questionId: 'description', answer: 'Indoor court' }],
      fileAnswers: [{ questionId: 'plan', fileIndex: 0 }],
    }],
  });
  expect(body.getAll('files')).toHaveLength(5);
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Edit Categories' })).toBeNull());
  client.clear();
});

it('shows the partner schedule starting and ending hours without an edit button', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    categories: [{ id: 'basketball', name: 'Basketball' }],
    availability: { basketball: [{ day: 'Monday', slots: [
      { openTime: '06:00 AM', closeTime: '08:00 AM', capacity: 4, price: 800, discountedPrice: 600 },
      { openTime: '09:00 AM', closeTime: '11:00 AM', capacity: 4, price: 800 },
      { openTime: '08:00 PM', closeTime: '11:00 PM', capacity: 4, price: 800 },
    ] }] },
  } } } as any);
  const client = renderVenue();
  expect(await screen.findByRole('heading', { name: 'Availability Schedule' })).toBeTruthy();
  const schedule = within(screen.getByRole('region', { name: 'Basketball availability' }));
  expect(schedule.getByRole('heading', { name: 'Basketball' })).toBeTruthy();
  expect(schedule.getByText('06:00 AM – 11:00 PM')).toBeTruthy();
  expect(schedule.queryByText(/08:00 AM|09:00 AM|08:00 PM/)).toBeNull();
  expect(screen.queryByRole('button', { name: 'Edit Availability schedule' })).toBeNull();
  client.clear();
});

it('groups amenities and schedules by category and orders each schedule Monday through Sunday', async () => {
  const days = ['sunday', 'Wednesday', 'mon', 'FRI', 'Saturday', 'tuesday', 'Thursday'];
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved', amenities: ['Free Parking'],
    categories: [{ id: 'basketball', name: 'Basketball' }, { id: 'tennis', name: 'Tennis' }],
    services: [
      { id: 'court-a', categoryId: 'basketball', name: 'Court A', amenities: ['Changing Room', 'Water'] },
      { id: 'court-b', categoryId: 'basketball', name: 'Court B', amenities: ['Water', 'Benches'] },
      { id: 'court-t', categoryId: 'tennis', name: 'Tennis Court', amenities: ['Floodlights'] },
    ],
    availability: {
      basketball: days.map(day => ({ day, slots: [{ openTime: '09:00', closeTime: '17:00' }] })),
      tennis: [
        { day: 'Sunday', slots: [] },
        { day: 'monday', slots: [{ openTime: '18:00', closeTime: '20:00' }] },
      ],
    },
  } } } as any);
  const client = renderVenue();
  const basketballAmenities = within(await screen.findByRole('region', { name: 'Basketball amenities' }));
  expect(screen.queryByRole('region', { name: 'Venue-wide amenities' })).toBeNull();
  expect(screen.queryByText('Free Parking')).toBeNull();
  expect(basketballAmenities.getByText('Changing Room')).toBeTruthy();
  expect(basketballAmenities.getAllByText('Water')).toHaveLength(1);
  expect(basketballAmenities.getByText('Benches')).toBeTruthy();
  expect(basketballAmenities.queryByText('Floodlights')).toBeNull();
  const tennisAmenities = within(screen.getByRole('region', { name: 'Tennis amenities' }));
  expect(tennisAmenities.getByText('Floodlights')).toBeTruthy();
  expect(tennisAmenities.queryByText('Free Parking')).toBeNull();

  vi.mocked(venuesApi.updateService).mockResolvedValue({} as any);
  vi.mocked(venuesApi.getActiveAmenities).mockResolvedValue({ data: { data: [
    { title: 'Changing Room' }, { title: 'Water' }, { title: 'Floodlights' }, { title: 'Drinking Water' },
  ] } } as any);
  fireEvent.click(screen.getByRole('button', { name: 'Edit Amenities' }));
  const amenitiesDialog = within(screen.getByRole('dialog', { name: 'Edit Amenities' }));
  const scope = amenitiesDialog.getByRole('button', { name: 'Amenities for' });
  expect(scope.textContent).toContain('Court A');
  const courtGroup = within(amenitiesDialog.getByRole('group', { name: 'Court A amenities' }));
  expect((await courtGroup.findByRole('checkbox', { name: 'Changing Room' }) as HTMLInputElement).checked).toBe(true);
  expect((courtGroup.getByRole('checkbox', { name: 'Water' }) as HTMLInputElement).checked).toBe(true);
  expect((await courtGroup.findByRole('checkbox', { name: 'Drinking Water' }) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(scope);
  expect(screen.queryByRole('option', { name: 'Venue-wide' })).toBeNull();
  fireEvent.click(screen.getByRole('option', { name: 'Tennis Court' }));
  const tennisGroup = within(amenitiesDialog.getByRole('group', { name: 'Tennis Court amenities' }));
  expect((tennisGroup.getByRole('checkbox', { name: 'Floodlights' }) as HTMLInputElement).checked).toBe(true);
  expect((tennisGroup.getByRole('checkbox', { name: 'Changing Room' }) as HTMLInputElement).checked).toBe(false);
  fireEvent.click(tennisGroup.getByRole('checkbox', { name: 'Drinking Water' }));
  fireEvent.click(amenitiesDialog.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(venuesApi.updateService).toHaveBeenCalledWith('court-t', { amenities: ['Floodlights', 'Drinking Water'] }));
  expect(venuesApi.update).not.toHaveBeenCalled();

  const weekday = /^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday)$/;
  const basketballSchedule = within(screen.getByRole('region', { name: 'Basketball availability' }));
  expect(basketballSchedule.getAllByText(weekday).map(day => day.textContent)).toEqual([
    'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  ]);
  const tennisSchedule = within(screen.getByRole('region', { name: 'Tennis availability' }));
  expect(tennisSchedule.getAllByText(weekday).map(day => day.textContent)).toEqual(['Monday', 'Sunday']);
  expect(tennisSchedule.getByText(/18:00.*20:00/)).toBeTruthy();
  expect(tennisSchedule.getByText('Closed')).toBeTruthy();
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
  fireEvent.click(await screen.findByRole('button', { name: 'Edit' }));
  const firstName = await screen.findByLabelText('First name');
  expect(partnersApi.getById).toHaveBeenCalledWith('owner-partner');
  fireEvent.change(firstName, { target: { value: 'Updated' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save changes' }));
  await waitFor(() => expect(partnersApi.update).toHaveBeenCalledWith('owner-partner', { firstName: 'Updated' }));
  expect(await screen.findByText('Updated', { selector: 'span' })).toBeTruthy();
  expect(screen.queryByRole('dialog', { name: 'Partner details' })).toBeNull();
  client.clear();
});

it('reviews Aadhaar and PAN before venue approval without requiring GST', async () => {
  let pending = true;
  const version = '2026-12-15T10:00:00.000Z';
  vi.mocked(venuesApi.getById).mockImplementation(async () => ({ data: { data: {
    id: 'venue', name: 'Arena', status: 'pending',
    partner: { aadhaarCardUrl: '/id.pdf', panCardUrl: '/pan.pdf', documentsUpdatedAt: version,
      aadhaarPendingReview: pending, panPendingReview: pending },
  } } } as any));
  vi.mocked(venuesApi.approveLegalDocuments).mockImplementation(async () => {
    pending = false;
    return { data: {} } as any;
  });
  const client = renderVenue();
  const approve = await screen.findByRole('button', { name: 'Approve' }) as HTMLButtonElement;
  expect(approve.disabled).toBe(true);
  fireEvent.click(screen.getByRole('button', { name: 'Approve pending documents' }));
  await waitFor(() => expect(approve.disabled).toBe(false));
  expect(venuesApi.approveLegalDocuments).toHaveBeenCalledWith('venue', version);
  expect(gstVerificationApi.approve).not.toHaveBeenCalled();
  client.clear();
});

it('approves pending partner GST verification directly from the venue KYC card', async () => {
  let status = 'pending';
  vi.mocked(venuesApi.getById).mockImplementation(async () => ({ data: { data: {
    id: 'venue', name: 'Arena', partnerId: 'owner-partner', status: 'approved',
    partner: {
      id: 'owner-partner',
      gstNumber: '33ABCCA3430E1ZD',
      gstinDocUrl: '/gst.jpg',
      gstVerificationId: 'gst-req-1',
      gstVerificationStatus: status,
    },
    createdAt: '2026-11-02', updatedAt: '2026-11-02',
  } } } as any));
  vi.mocked(gstVerificationApi.approve).mockImplementation(async () => {
    status = 'approved';
    return { data: {} } as any;
  });

  const client = renderVenue();
  const approveButton = await screen.findByRole('button', { name: 'Approve pending documents' });
  expect(screen.queryByRole('button', { name: 'Approve GST' })).toBeNull();
  fireEvent.click(approveButton);
  await waitFor(() => expect(gstVerificationApi.approve).toHaveBeenCalledWith('gst-req-1'));
  await waitFor(() => expect(screen.queryByRole('button', { name: 'Approve pending documents' })).toBeNull());
  expect(screen.getAllByText('approved')).toHaveLength(2);
  client.clear();
});

it('shows the latest Q&A answer in the edit modal when older duplicate rows exist', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved',
    answers: [
      {
        id: 'old-ans',
        questionId: 'q-desc',
        answer: 'Old description',
        question: { id: 'q-desc', questionText: 'Activity Description', category: { name: 'Adventure Sports' } },
      },
      {
        id: 'new-ans',
        questionId: 'q-desc',
        answer: 'Abc',
        question: { id: 'q-desc', questionText: 'Activity Description', category: { name: 'Adventure Sports' } },
      },
    ],
  } } } as any);

  const client = renderVenue();
  fireEvent.click(await screen.findByRole('button', { name: 'Edit Q&A responses' }));
  const dialog = within(screen.getByRole('dialog', { name: 'Edit Q&A responses' }));
  expect((dialog.getByLabelText('Answer') as HTMLTextAreaElement).value).toBe('Abc');
  client.clear();
});

it('keeps the suspension warning outside the venue action buttons', async () => {
  vi.mocked(venuesApi.getById).mockResolvedValue({ data: { data: {
    id: 'venue', name: 'Arena', status: 'approved', liveReady: false,
    partner: { id: 'owner', status: 'suspended' }, liveMissing: ['partner verification'],
  } } } as any);
  const client = renderVenue();
  const actions = (await screen.findByRole('button', { name: 'Delete Venue' })).parentElement!;
  expect(Array.from(actions.children, el => el.textContent?.trim())).toEqual([
    'Delete Venue', 'Live Venue', 'Request Details', 'Suspend',
  ]);
  expect(screen.getByRole('button', { name: 'Activate partner' })).toBeTruthy();
  client.clear();
});
