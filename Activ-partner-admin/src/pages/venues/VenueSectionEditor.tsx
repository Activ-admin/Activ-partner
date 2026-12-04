import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { categoriesApi } from '../../api/categories.api';
import { venuesApi } from '../../api/venues.api';
import { Modal } from '../../components/ui/Modal';
import { useToast } from '../../hooks/useToast';
import type { Category, Venue, VenueAnswer, VenueService } from '../../types';
import { resolveAssetUrl } from '../../utils/documents';

export const sectionTitles = {
  information: 'Venue information',
  availability: 'Availability schedule',
  services: 'Services & pricing',
  amenities: 'Amenities',
  photos: 'Photos',
  answers: 'Q&A responses',
  categories: 'Categories',
  legal: 'KYC documents',
} as const;

export type VenueEditSection = keyof typeof sectionTitles;

type Field = [key: string, label: string, kind?: 'number' | 'textarea' | 'url'];
const informationFields: Field[] = [
  ['name', 'Venue name'], ['description', 'Description', 'textarea'], ['address', 'Address'],
  ['flatBuilding', 'Flat / building'], ['city', 'City'], ['state', 'State'], ['zipCode', 'ZIP code'],
  ['phone', 'Phone'], ['venuePhone', 'Venue phone'], ['locationUrl', 'Location URL', 'url'],
  ['latitude', 'Latitude', 'number'], ['longitude', 'Longitude', 'number'],
  ['openingTime', 'Opening time'], ['closingTime', 'Closing time'], ['rules', 'Rules', 'textarea'],
  ['commission', 'Commission (%)', 'number'],
];
const serviceFields: Field[] = [
  ['name', 'Service name'], ['description', 'Description', 'textarea'],
  ['pricePerHour', 'Price per hour (₹)', 'number'], ['capacity', 'Capacity', 'number'],
  ['minDuration', 'Minimum duration (min)', 'number'], ['maxDuration', 'Maximum duration (min)', 'number'],
];
const legalFields: Field[] = [
  ['aadhaarName', 'Aadhaar name'], ['aadhaarNumber', 'Aadhaar number'], ['panNumber', 'PAN number'],
  ['gstNumber', 'GST number'], ['gstName', 'GST registered name'],
];
const documents = [
  ['aadhaarCard', 'Aadhaar card', 'aadhaarCardUrl', 'clearAadhaarCard'],
  ['panCard', 'PAN card', 'panCardUrl', 'clearPanCard'],
  ['gstinDoc', 'GST certificate', 'gstinDocUrl', 'clearGstinDoc'],
] as const;
const days = ['monday', 'tuesday', 'wednesday', 'thursday', 'friday', 'saturday', 'sunday'];
type EditSlot = { open: string; close: string; capacity: string; price: string; discountedPrice: string };
const slotFields = [
  ['open', 'Opening time'], ['close', 'Closing time'], ['capacity', 'Capacity'],
  ['price', 'Price (₹)'], ['discountedPrice', 'Discounted price (₹)'],
] as const;

const lines = (value: string) => value.split('\n').map(line => line.trim()).filter(Boolean);
const fieldValue = (values: object, key: string) => String((values as Record<string, unknown>)[key] ?? '');
const errorMessage = (error: unknown) => {
  const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
  return Array.isArray(message) ? message.join(', ') : message || (error instanceof Error ? error.message : 'Unable to save changes.');
};

function EditFields({ fields, values }: { fields: Field[]; values: object }) {
  return <div className="grid gap-3 sm:grid-cols-2">{fields.map(([key, label, kind]) => (
    <label key={key} className={kind === 'textarea' ? 'sm:col-span-2' : ''}>
      <span className="label">{label}</span>
      {kind === 'textarea'
        ? <textarea name={key} className="input w-full" rows={3} defaultValue={fieldValue(values, key)} />
        : <input name={key} className="input w-full" defaultValue={fieldValue(values, key)}
            type={kind || 'text'} step={kind === 'number' ? 'any' : undefined} required={key === 'name'} />}
    </label>
  ))}</div>;
}

function readChanges(form: FormData, fields: Field[], initial: object) {
  const entries = fields.flatMap(([key, label, kind]) => {
    const value = String(form.get(key) ?? '').trim();
    if (value === fieldValue(initial, key).trim()) return [];
    if (kind === 'number' && !value) throw new Error(`Enter a value for ${label}.`);
    return [[key, kind === 'number' ? Number(value) : value]];
  });
  return Object.fromEntries(entries);
}

function answerLabel(answer: VenueAnswer) {
  const question = answer.question as (VenueAnswer['question'] & { question?: string }) | undefined;
  return question?.questionText || question?.question || 'Answer';
}

export function VenueSectionEditor({ venue, section, serviceId, onClose }: {
  venue: Venue; section: VenueEditSection; serviceId?: string; onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const services = venue.services ?? [];
  const categories = venue.categories?.length ? venue.categories : venue.category ? [venue.category] : [];
  const [selectedService, setSelectedService] = useState(serviceId || (section === 'services' ? services[0]?.id : '') || '');
  const [categoryId, setCategoryId] = useState(categories[0]?.id || Object.keys(venue.availability ?? {})[0] || '');
  const [categoryIds, setCategoryIds] = useState(() => [...new Set(services.length
    ? services.map(service => service.categoryId).filter((id): id is string => !!id)
    : categories.map(category => category.id))]);
  const [schedule, setSchedule] = useState<Record<string, EditSlot[]>>(() => readSchedule(categoryId));
  const [answerId, setAnswerId] = useState(venue.answers?.[0]?.id || '');
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [uploadVersion, setUploadVersion] = useState(0);
  const [removePhotoId, setRemovePhotoId] = useState('');
  const service = services.find(item => item.id === selectedService);
  const answer = venue.answers?.find(item => item.id === answerId);
  const partner = venue.partner ?? {};
  const activeCategories = useQuery({
    queryKey: ['categories', 'active'],
    queryFn: async () => (await categoriesApi.getAllActive()).data.data as Category[],
    enabled: section === 'categories',
  });
  const mutation = useMutation({
    mutationFn: (save: () => Promise<unknown>) => save(),
    onSuccess: async () => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['venue', venue.id] }),
        queryClient.invalidateQueries({ queryKey: ['venues'] }),
        queryClient.invalidateQueries({ queryKey: ['partners'] }),
      ]);
      toast.success('Changes saved');
      if (section === 'photos') {
        setRemovePhotoId('');
      } else onClose();
    },
  });
  const photos = (venue.images ?? []).filter(photo => (photo.venueServiceId || '') === selectedService);
  const photoCover = service?.coverImageUrl ?? service?.imageUrl;
  const selectService = (id: string) => {
    setSelectedService(id);
    setSelectedFiles([]);
    setRemovePhotoId('');
    mutation.reset();
  };
  const close = () => { if (!mutation.isPending) onClose(); };

  function readSchedule(id: string) {
    return Object.fromEntries((venue.availability?.[id] ?? []).map(({ day, slots }) => [
      day.toLowerCase(), slots.map(({ openTime, closeTime, capacity, price, discountedPrice }) => ({
        open: openTime, close: closeTime, capacity: capacity ? String(capacity) : '',
        price: price ? String(price) : '', discountedPrice: String(discountedPrice ?? ''),
      })),
    ]));
  }

  async function save(form: FormData) {
    switch (section) {
      case 'information': {
        const changes = readChanges(form, informationFields, venue);
        if (changes.locationUrl && !/^https?:\/\//i.test(String(changes.locationUrl))) throw new Error('Use an HTTP or HTTPS location URL.');
        if (Object.keys(changes).length) await venuesApi.update(venue.id, changes);
        return;
      }
      case 'services': {
        if (!service) return;
        const changes = readChanges(form, serviceFields, service);
        const amenities = lines(String(form.get('serviceAmenities')));
        const amenitiesChanged = JSON.stringify(amenities) !== JSON.stringify(service.amenities ?? []);
        if (Object.keys(changes).length || amenitiesChanged) {
          await venuesApi.updateService(service.id, { ...changes, ...(amenitiesChanged ? { amenities } : {}) });
        }
        return;
      }
      case 'amenities':
        await venuesApi.update(venue.id, { amenities: lines(String(form.get('amenities'))) });
        return;
      case 'categories':
        await venuesApi.update(venue.id, { categoryIds });
        return;
      case 'availability': {
        const schedulePayload = Object.fromEntries(Object.entries(schedule).map(([day, slots]) => [day, slots.map(slot => ({
          open: slot.open,
          close: slot.close,
          ...(slot.capacity && { capacity: Number(slot.capacity) }),
          ...(slot.price && { price: Number(slot.price) }),
          ...(slot.discountedPrice && { discountedPrice: Number(slot.discountedPrice) }),
        }))]));
        await venuesApi.updateAvailability(venue.id, { [categoryId]: schedulePayload });
        return;
      }
      case 'answers': {
        if (!answer) return;
        const value = String(form.get('answer'));
        let updated: unknown = value;
        if (Array.isArray(answer.answer) && answer.answer.every(item => typeof item === 'string')) {
          updated = lines(value);
        } else if (typeof answer.answer !== 'string') {
          try { updated = JSON.parse(value); }
          catch { throw new Error('Enter a valid answer in the format shown.'); }
          if (typeof updated !== typeof answer.answer || Array.isArray(updated) !== Array.isArray(answer.answer) || updated == null) {
            throw new Error('Keep the existing answer format.');
          }
        }
        await venuesApi.updateAnswer(venue.id, answer.id, updated);
        return;
      }
      case 'legal': {
        const payload = new FormData();
        for (const [key, value] of Object.entries(readChanges(form, legalFields, partner))) payload.append(key, String(value));
        for (const [fileKey, , , clearKey] of documents) {
          const file = form.get(fileKey);
          if (file instanceof File && file.size > 0) payload.append(fileKey, file);
          else if (form.has(clearKey)) payload.append(clearKey, 'true');
        }
        if ([...payload.keys()].length) await venuesApi.updateLegal(venue.id, payload);
        return;
      }
      case 'photos':
        if (selectedFiles.length > 12 || selectedFiles.some(file => file.size > 5 * 1024 * 1024)) {
          throw new Error('Upload up to 12 photos at a time, up to 5 MB each.');
        }
        await venuesApi.uploadPhotos(venue.id, service?.id, selectedFiles);
        setSelectedFiles([]);
        setUploadVersion(version => version + 1);
    }
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    mutation.mutate(() => save(form));
  }
  const unavailable = (section === 'services' && !service) || (section === 'answers' && !answer)
    || (section === 'availability' && !categoryId) || (section === 'categories' && (!categoryIds.length || !activeCategories.isSuccess))
    || (section === 'photos' && !selectedFiles.length);
  const removedCategory = services.some(item => item.categoryId && !categoryIds.includes(item.categoryId));

  return <Modal open onClose={close} title={`Edit ${sectionTitles[section]}`} size="xl">
    <form onSubmit={onSubmit} className="space-y-4">
      <fieldset disabled={mutation.isPending} className="space-y-4">
        {section === 'information' && <EditFields fields={informationFields} values={venue} />}
        {(section === 'services' || section === 'photos') && (
          <label><span className="label">{section === 'photos' ? 'Photo gallery' : 'Service'}</span>
            <select className="input w-full" value={selectedService} onChange={event => selectService(event.target.value)}>
              {section === 'photos' && <option value="">Venue photos</option>}
              {services.map((item: VenueService) => <option key={item.id} value={item.id}>{item.name}</option>)}
            </select>
          </label>
        )}
        {section === 'services' && (service
          ? <div key={service.id} className="space-y-3">
              <EditFields fields={serviceFields} values={service} />
              <label><span className="label">Service amenities, one per line</span>
                <textarea name="serviceAmenities" className="input w-full" rows={4} defaultValue={(service.amenities ?? []).join('\n')} />
              </label>
            </div>
          : <p className="text-sm text-gray-600">Select a category first to create a service.</p>)}
        {section === 'amenities' && <label><span className="label">Amenities, one per line</span>
          <textarea name="amenities" className="input w-full" rows={7} defaultValue={(venue.amenities ?? []).join('\n')} />
        </label>}
        {section === 'categories' && <>
          {activeCategories.isPending && <p role="status">Loading categories…</p>}
          {activeCategories.isError && <button type="button" className="btn-secondary" onClick={() => void activeCategories.refetch()}>Try loading categories again</button>}
          <div className="grid gap-2 sm:grid-cols-2">
            {(activeCategories.data ?? []).map(category => (
              <label key={category.id} className="flex items-center gap-2">
                <input type="checkbox" checked={categoryIds.includes(category.id)} onChange={event =>
                  setCategoryIds(ids => event.target.checked ? [...ids, category.id] : ids.filter(id => id !== category.id))} />
                {category.name}
              </label>
            ))}
          </div>
          {removedCategory && <label className="flex items-start gap-2 text-sm">
            <input type="checkbox" required /> I confirm that services in removed categories will be archived.
          </label>}
        </>}
        {section === 'availability' && <>
          <label><span className="label">Category</span>
            <select className="input w-full" value={categoryId} onChange={event => {
              setCategoryId(event.target.value);
              setSchedule(readSchedule(event.target.value));
            }}>
              {!categoryId && <option value="">Select a category</option>}
              {categories.map(category => <option key={category.id} value={category.id}>{category.name}</option>)}
            </select>
          </label>
          {categoryId && days.map(day => (
            <div key={day} className="space-y-2 rounded-lg border p-3">
              <h4 className="font-medium capitalize">{day}</h4>
              {(schedule[day] ?? []).map((slot, index) => (
                <div key={index} className="grid items-end gap-2 sm:grid-cols-3">
                  {slotFields.map(([key, label]) => (
                    <label key={key}><span className="label">{label}</span>
                      <input className="input w-full" type={key === 'open' || key === 'close' ? 'text' : 'number'}
                        required={key === 'open' || key === 'close'} step={key === 'capacity' ? 1 : 'any'} min={0}
                        placeholder={key === 'open' || key === 'close' ? '09:00 AM' : undefined}
                        value={slot[key]} onChange={event => setSchedule(current => ({
                          ...current, [day]: current[day].map((item, i) => i === index ? { ...item, [key]: event.target.value } : item),
                        }))} />
                    </label>
                  ))}
                  <button type="button" className="btn-secondary" onClick={() => setSchedule(current => ({
                    ...current, [day]: current[day].filter((_, i) => i !== index),
                  }))}>Remove time range</button>
                </div>
              ))}
              <button type="button" className="btn-secondary" onClick={() => setSchedule(current => ({
                ...current, [day]: [...(current[day] ?? []), { open: '', close: '', capacity: '', price: '', discountedPrice: '' }],
              }))}>Add time range</button>
            </div>
          ))}
        </>}
        {section === 'answers' && (answer ? <>
          <label><span className="label">Question</span>
            <select className="input w-full" value={answerId} onChange={event => setAnswerId(event.target.value)}>
              {venue.answers.map(item => <option key={item.id} value={item.id}>{answerLabel(item)}</option>)}
            </select>
          </label>
          <label key={answer.id}><span className="label">Answer</span>
            {typeof answer.answer === 'boolean'
              ? <select className="input w-full" name="answer" defaultValue={String(answer.answer)}>
                  <option value="true">Yes</option><option value="false">No</option>
                </select>
              : <textarea className="input w-full" name="answer" rows={4}
                  aria-describedby={Array.isArray(answer.answer) && answer.answer.every(item => typeof item === 'string') ? 'answer-format' : undefined}
                  defaultValue={typeof answer.answer === 'string' ? answer.answer
                    : Array.isArray(answer.answer) && answer.answer.every(item => typeof item === 'string')
                      ? answer.answer.join('\n') : JSON.stringify(answer.answer, null, 2)} />}
            {Array.isArray(answer.answer) && answer.answer.every(item => typeof item === 'string') && (
              <small id="answer-format">Enter one answer per line.</small>
            )}
          </label>
        </> : <p className="text-sm text-gray-600">There are no saved responses for this venue.</p>)}
        {section === 'legal' && <>
          <EditFields fields={legalFields} values={partner} />
          {documents.map(([fileKey, label, urlKey, clearKey]) => (
            <div key={fileKey} className="space-y-2 rounded-lg border p-3">
              <label><span className="label">{label}</span>
                <input className="w-full text-sm" name={fileKey} type="file" accept="image/*,application/pdf" />
              </label>
              {fieldValue(partner, urlKey) && <label className="flex items-center gap-2 text-sm">
                <input name={clearKey} type="checkbox" /> Remove current document
              </label>}
            </div>
          ))}
        </>}
        {section === 'photos' && <>
          <div className="grid gap-3 sm:grid-cols-2">
            {photos.map((photo, index) => {
              const cover = service ? photoCover === photo.imageUrl : photo.isPrimary;
              return <div key={photo.id} className="space-y-2 rounded-lg border p-2">
                <img className="aspect-video w-full rounded object-cover" src={resolveAssetUrl(photo.imageUrl)} alt={photo.caption || `Photo ${index + 1}`} />
                <div className="flex flex-wrap items-center gap-2">
                  {cover ? <span className="text-sm font-medium">Cover photo</span>
                    : <button type="button" className="btn-secondary" onClick={() => mutation.mutate(() => venuesApi.setPrimaryPhoto(photo.id))}>Set as cover</button>}
                  {removePhotoId === photo.id ? <>
                    <button type="button" className="btn-secondary text-red-700" onClick={() => mutation.mutate(() => venuesApi.removePhoto(photo.id))}>Confirm removal</button>
                    <button type="button" className="btn-secondary" onClick={() => setRemovePhotoId('')}>Keep photo</button>
                  </> : <button type="button" className="btn-secondary text-red-700" onClick={() => setRemovePhotoId(photo.id)}>Remove photo</button>}
                </div>
              </div>;
            })}
          </div>
          <label><span className="label">Add photos</span>
            <input key={`${selectedService}:${uploadVersion}`} type="file" multiple accept="image/*" className="w-full text-sm"
              onChange={event => setSelectedFiles(Array.from(event.target.files ?? []))} />
          </label>
        </>}
      </fieldset>
      {mutation.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(mutation.error)}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" disabled={mutation.isPending} onClick={close}>{section === 'photos' ? 'Done' : 'Cancel'}</button>
        <button type="submit" className="btn-primary" disabled={mutation.isPending || unavailable}>
          {mutation.isPending ? 'Saving…' : section === 'photos' ? 'Upload photos' : 'Save changes'}
        </button>
      </div>
    </form>
  </Modal>;
}
