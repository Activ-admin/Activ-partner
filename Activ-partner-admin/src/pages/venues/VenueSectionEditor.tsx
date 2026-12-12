import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { categoriesApi } from '../../api/categories.api';
import { venuesApi } from '../../api/venues.api';
import { Modal } from '../../components/ui/Modal';
import { FilePicker } from '../../components/ui/FilePicker';
import { SelectMenu } from '../../components/ui/SelectMenu';
import { useToast } from '../../hooks/useToast';
import type { Category, Question, Venue, VenueAnswer } from '../../types';
import { resolveAssetUrl } from '../../utils/documents';
import { AmenityCheckboxes, CategoryActivityFields, categoryQuestionsKey, categorySetup, emptyActivity, type CategoryActivity } from './CategoryActivityFields';
import { QuestionField } from './QuestionField';

export const sectionTitles = {
  information: 'Venue information',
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

  ['commission', 'Commission (%)', 'number'],
];
const serviceFields: Field[] = [
  ['name', 'Service name'], ['description', 'Description', 'textarea'],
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

const lines = (value: string) => value.split('\n').map(line => line.trim()).filter(Boolean);
const photoNameTokens = (value: string) => {
  const normalized = value.trim().toLowerCase();
  if (!normalized) return [];
  const extensionless = normalized.replace(/\.[^./]+$/, '');
  return [...new Set([normalized, extensionless])];
};
const fieldValue = (values: object, key: string) => String((values as Record<string, unknown>)[key] ?? '');
const errorMessage = (error: unknown) => {
  const message = (error as { response?: { data?: { message?: string | string[] } } })?.response?.data?.message;
  return Array.isArray(message) ? message.join(', ') : message || (error instanceof Error ? error.message : 'Unable to save changes.');
};

function EditFields({ fields, values }: { fields: Field[]; values: object }) {
  return <div className="grid gap-3 sm:grid-cols-2">{fields.map(([key, label, kind]) => {
    const val = fieldValue(values, key);
    return (
      <label key={`${key}:${val}`} className={kind === 'textarea' ? 'sm:col-span-2' : ''}>
        <span className="label">{label}</span>
        {kind === 'textarea'
          ? <textarea name={key} className="input w-full" rows={3} defaultValue={val} />
          : <input name={key} className="input w-full" defaultValue={val}
              type={kind || 'text'} step={kind === 'number' ? 'any' : undefined} required={key === 'name'} />}
      </label>
    );
  })}</div>;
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

function answerSection(answer: VenueAnswer) {
  const question = answer.question as (VenueAnswer['question'] & { category?: { name?: string } }) | undefined;
  return question?.category?.name || 'General Questions';
}

function answerLabel(answer: VenueAnswer) {
  const question = answer.question as (VenueAnswer['question'] & { question?: string }) | undefined;
  return question?.questionText || question?.question || 'Answer';
}

export function VenueSectionEditor({ venue, section, onClose }: {
  venue: Venue; section: VenueEditSection; onClose: () => void;
}) {
  const queryClient = useQueryClient();
  const toast = useToast();
  const services = (venue.services ?? []).filter(item => item.status !== 'archived');
  const categories = venue.categories?.length ? venue.categories : venue.category ? [venue.category] : [];
  const [selectedService, setSelectedService] = useState(
    ((section === 'services' || section === 'photos' || section === 'amenities') ? services[0]?.id : '') || '',
  );
  const [selectedAmenities, setSelectedAmenities] = useState<string[]>(() => {
    const initialId = (section === 'services' || section === 'amenities') ? services[0]?.id : '';
    return services.find(item => item.id === initialId)?.amenities ?? [];
  });
  const [initialCategoryIds] = useState(() => [...new Set(services.length
    ? services.map(service => service.categoryId).filter((id): id is string => !!id)
    : categories.map(category => category.id))]);
  const [categoryIds, setCategoryIds] = useState(initialCategoryIds);
  const [activityDetails, setActivityDetails] = useState<Record<string, CategoryActivity>>({});
  const dedupedAnswers = Array.from(
    (venue.answers ?? []).reduce((map, item) => {
      const qId = (item as VenueAnswer & { questionId?: string }).question?.id ?? (item as VenueAnswer & { questionId?: string }).questionId;
      const key = `${answerSection(item)}::${qId ?? answerLabel(item)}`;
      map.set(key, item);
      return map;
    }, new Map<string, VenueAnswer>()).values(),
  );
  const [answerSectionFilter, setAnswerSectionFilter] = useState(() =>
    dedupedAnswers[0] ? answerSection(dedupedAnswers[0]) : 'General Questions',
  );
  const [answerId, setAnswerId] = useState(dedupedAnswers[0]?.id || '');
  const [booleanAnswer, setBooleanAnswer] = useState<string>();
  const [editedAnswer, setEditedAnswer] = useState<unknown>();
  const [selectedFiles, setSelectedFiles] = useState<File[]>([]);
  const [documentChanges, setDocumentChanges] = useState<Record<string, File | null | undefined>>({});
  const [photoValidationError, setPhotoValidationError] = useState<string | null>(null);
  const [removePhotoId, setRemovePhotoId] = useState('');
  const service = services.find(item => item.id === selectedService);
  const answer = dedupedAnswers.find(item => item.id === answerId);
  const question = answer?.question;
  const typedQuestion = question?.questionType && question.questionType.toLowerCase() !== 'file' ? question : undefined;
  const partner = venue.partner ?? {};
  const activeCategories = useQuery({
    queryKey: ['categories', 'active'],
    queryFn: async () => (await categoriesApi.getAllActive()).data.data as Category[],
    enabled: section === 'categories',
  });
  const categoryOptions = activeCategories.data
    ? [...activeCategories.data, ...categories.filter(category =>
        initialCategoryIds.includes(category.id) && !activeCategories.data.some(active => active.id === category.id),
      ).filter((category, index, all) => all.findIndex(item => item.id === category.id) === index)]
    : [];
  const newCategories = categoryOptions.filter(category =>
    categoryIds.includes(category.id) && !initialCategoryIds.includes(category.id),
  );
  const mutation = useMutation({
    mutationFn: ({ save }: { save: () => Promise<unknown>; closeAfterSave?: boolean }) => save(),
    onSuccess: async (_, { closeAfterSave }) => {
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ['venue', venue.id] }),
        queryClient.invalidateQueries({ queryKey: ['venues'] }),
        queryClient.invalidateQueries({ queryKey: ['partners'] }),
      ]);
      toast.success('Changes saved');
      setRemovePhotoId('');
      if (closeAfterSave) onClose();
    },
  });
  const photos = (venue.images ?? []).filter(photo => (photo.venueServiceId || '') === selectedService);
  const uploadedNames = new Set(photos.flatMap(photo => {
    const name = (photo.imageUrl || '').split('?')[0].split('/').pop() || '';
    try { return photoNameTokens(decodeURIComponent(name)); }
    catch { return photoNameTokens(name); }
  }));
  const photoCover = service?.coverImageUrl ?? service?.imageUrl;
  const selectService = (id: string) => {
    setSelectedService(id);
    setSelectedAmenities(services.find(item => item.id === id)?.amenities ?? []);
    setSelectedFiles([]);
    setPhotoValidationError(null);
    setRemovePhotoId('');
    mutation.reset();
  };
  const close = () => { if (!mutation.isPending) onClose(); };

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
        const amenitiesChanged = JSON.stringify(selectedAmenities) !== JSON.stringify(service.amenities ?? []);
        if (amenitiesChanged && !selectedAmenities.length) throw new Error('Select at least one amenity.');
        if (Object.keys(changes).length || amenitiesChanged) {
          await venuesApi.updateService(service.id, { ...changes, ...(amenitiesChanged ? { amenities: selectedAmenities } : {}) });
        }
        return;
      }
      case 'amenities': {
        if (!service) return;
        if (!selectedAmenities.length) throw new Error('Select at least one amenity.');
        if (JSON.stringify(selectedAmenities) !== JSON.stringify(service.amenities ?? [])) {
          await venuesApi.updateService(service.id, { amenities: selectedAmenities });
        }
        return;
      }
      case 'categories': {
        const setup = categorySetup(initialCategoryIds, categoryIds, newCategories.map(category => ({
          category, activity: activityDetails[category.id] ?? emptyActivity,
          questions: queryClient.getQueryData<Question[]>(categoryQuestionsKey(category.id)),
        })));
        await venuesApi.updateCategories(venue.id, setup);
        return;
      }
      case 'answers': {
        if (!answer) return;
        if (typedQuestion) {
          if (editedAnswer === undefined) return;
          if (typedQuestion.isRequired &&
              ((typeof editedAnswer === 'string' && !editedAnswer.trim()) ||
                (Array.isArray(editedAnswer) && !editedAnswer.length))) {
            throw new Error(`Answer “${answerLabel(answer)}”.`);
          }
          await venuesApi.updateAnswer(venue.id, answer.id, editedAnswer);
          return;
        }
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
        const changes = readChanges(form, legalFields, partner);
        const aadhaarCard = documentChanges.aadhaarCard;
        if (aadhaarCard !== null && (aadhaarCard || changes.aadhaarNumber !== undefined)) {
          const aadhaarNumber = String(changes.aadhaarNumber ?? fieldValue(partner, 'aadhaarNumber')).trim();
          const hasAadhaarCard = Boolean(aadhaarCard || fieldValue(partner, 'aadhaarCardUrl'));
          if (hasAadhaarCard && !aadhaarNumber) throw new Error('Enter the Aadhaar number for the Aadhaar card.');
          if (aadhaarNumber && !hasAadhaarCard) throw new Error('Upload an Aadhaar card for the Aadhaar number.');
        }
        const panCard = documentChanges.panCard;
        if (panCard !== null && (panCard || changes.panNumber !== undefined)) {
          const panNumber = String(changes.panNumber ?? fieldValue(partner, 'panNumber')).trim();
          const hasPanCard = Boolean(panCard || fieldValue(partner, 'panCardUrl'));
          if (hasPanCard && !panNumber) throw new Error('Enter the PAN number for the PAN card.');
          if (panNumber && !hasPanCard) throw new Error('Upload a PAN card for the PAN number.');
        }
        const gstinDoc = documentChanges.gstinDoc;
        if (gstinDoc !== null && (gstinDoc || changes.gstNumber !== undefined)) {
          const gstNumber = String(changes.gstNumber ?? fieldValue(partner, 'gstNumber')).trim();
          const hasGstinDoc = Boolean(gstinDoc || fieldValue(partner, 'gstinDocUrl'));
          if (hasGstinDoc && !gstNumber) throw new Error('Enter the GST number for the GST certificate.');
          if (gstNumber && !hasGstinDoc) throw new Error('Upload a GST certificate for the GST number.');
        }
        for (const [key, value] of Object.entries(changes)) payload.append(key, String(value));
        for (const [fileKey, , , clearKey] of documents) {
          const change = documentChanges[fileKey];
          if (change) payload.append(fileKey, change);
          else if (change === null) payload.append(clearKey, 'true');
        }
        if ([...payload.keys()].length) await venuesApi.updateLegal(venue.id, payload);
        return;
      }
    }
  }

  async function uploadPhotos() {
    if (selectedFiles.length > 12 || selectedFiles.some(file => file.size > 5 * 1024 * 1024)) {
      throw new Error('Upload up to 12 photos at a time, up to 5 MB each.');
    }
    const seenNames = new Set<string>();
    for (const file of selectedFiles) {
      const names = photoNameTokens(file.name);
      if (names.some(name => seenNames.has(name) || uploadedNames.has(name))) {
        throw new Error('Upload different image.');
      }
      names.forEach(name => seenNames.add(name));
    }
    await venuesApi.uploadPhotos(venue.id, service?.id, selectedFiles);
    setSelectedFiles([]);
  }

  function onSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (section === 'photos' || mutation.isPending) return;
    const form = new FormData(event.currentTarget);
    mutation.mutate({ save: () => save(form), closeAfterSave: !selectedFiles.length });
  }
  const unavailable = ((section === 'services' || section === 'amenities') && !service) || (section === 'answers' && !answer)
    || (section === 'categories' && (!categoryIds.length || !activeCategories.isSuccess));
  const removedCategory = initialCategoryIds.some(id => !categoryIds.includes(id));
  const serviceLabel = section === 'photos' ? 'Photo gallery' : section === 'amenities' ? 'Amenities for' : 'Service';

  return <Modal open onClose={close} title={`Edit ${sectionTitles[section]}`} size="xl">
    <form onSubmit={onSubmit} className="space-y-4">
      <fieldset disabled={mutation.isPending} className="space-y-4">
        {section === 'information' && <EditFields fields={informationFields} values={venue} />}
        {(section === 'services' || section === 'photos' || section === 'amenities') && (
          <div>
            <span className="label">{serviceLabel}</span>
            <SelectMenu ariaLabel={serviceLabel} value={selectedService} onChange={selectService}
              placeholder="Select a service" disabled={mutation.isPending || !services.length}
              options={services.map(item => ({ value: item.id, label: item.name }))} />
          </div>
        )}
        {section === 'services' && (service
          ? <div key={service.id} className="space-y-3">
              <EditFields fields={serviceFields} values={service} />
              <AmenityCheckboxes
                legend={`${service.name} amenities`}
                hint="Select at least one amenity."
                selected={selectedAmenities}
                preserved={service.amenities ?? []}
                onChange={setSelectedAmenities}
              />
            </div>
          : <p className="text-sm text-gray-600">Select a category first to create a service.</p>)}
        {section === 'amenities' && (service
          ? <AmenityCheckboxes
              key={service.id}
              legend={`${service.name} amenities`}
              hint="Select at least one amenity."
              selected={selectedAmenities}
              preserved={service.amenities ?? []}
              onChange={setSelectedAmenities}
            />
          : <p className="text-sm text-gray-600">Select a category first to edit amenities.</p>)}
        {section === 'categories' && <>
          {activeCategories.isPending && <p role="status">Loading categories…</p>}
          {activeCategories.isError && <button type="button" className="btn-secondary" onClick={() => void activeCategories.refetch()}>Try loading categories again</button>}
          <div className="grid max-h-64 gap-2 overflow-y-auto overscroll-contain p-1 sm:grid-cols-2">
            {categoryOptions.map(category => (
              <label key={category.id} className="flex items-center gap-2">
                <input type="checkbox" checked={categoryIds.includes(category.id)} onChange={event => {
                  const selected = event.target.checked;
                  setCategoryIds(ids => selected ? [...ids, category.id] : ids.filter(id => id !== category.id));
                  if (!selected) setActivityDetails(details => {
                    const next = { ...details };
                    delete next[category.id];
                    return next;
                  });
                  mutation.reset();
                }} />
                {category.name}
              </label>
            ))}
          </div>
          {newCategories.map(category => <CategoryActivityFields key={category.id} category={category}
            activity={activityDetails[category.id] ?? emptyActivity}
            update={patch => setActivityDetails(details => ({
              ...details, [category.id]: { ...(details[category.id] ?? emptyActivity), ...patch },
            }))} />)}
          {removedCategory && <label className="flex items-center gap-2 text-sm">
            <input type="checkbox" className="shrink-0" required /> I confirm that services in removed categories will be archived.
          </label>}
        </>}
        {section === 'answers' && (answer ? <>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <span className="label">Section</span>
              <SelectMenu
                ariaLabel="Section"
                value={answerSectionFilter}
                placeholder="Select a section"
                disabled={mutation.isPending}
                options={Array.from(new Set(dedupedAnswers.map(answerSection))).map(sec => ({ value: sec, label: sec }))}
                onChange={sec => {
                  setAnswerSectionFilter(sec);
                  const firstInSec = dedupedAnswers.find(item => answerSection(item) === sec);
                  if (firstInSec) {
                    setAnswerId(firstInSec.id);
                    setBooleanAnswer(undefined);
                    setEditedAnswer(undefined);
                  }
                }}
              />
            </div>
            <div>
              <span className="label">Question</span>
              <SelectMenu
                ariaLabel="Question"
                value={answerId}
                placeholder="Select a question"
                disabled={mutation.isPending}
                options={dedupedAnswers
                  .filter(item => answerSection(item) === answerSectionFilter)
                  .map(item => ({ value: item.id, label: answerLabel(item) }))}
                onChange={id => {
                  if (id === answerId) return;
                  setAnswerId(id);
                  setBooleanAnswer(undefined);
                  setEditedAnswer(undefined);
                }}
              />
            </div>
          </div>
          {typedQuestion
            ? <QuestionField key={answer.id} q={{ ...typedQuestion, questionText: answerLabel(answer) }}
                value={editedAnswer ?? answer.answer} onChange={setEditedAnswer} />
            : typeof answer.answer === 'boolean'
            ? <div>
                <span className="label">Answer</span>
                <SelectMenu ariaLabel="Answer" value={booleanAnswer ?? String(answer.answer)} placeholder="Select an answer"
                  options={[{ value: 'true', label: 'Yes' }, { value: 'false', label: 'No' }]}
                  onChange={setBooleanAnswer} disabled={mutation.isPending} />
                <input type="hidden" name="answer" value={booleanAnswer ?? String(answer.answer)} />
              </div>
            : <label key={`${answer.id}:${JSON.stringify(answer.answer)}`}><span className="label">Answer</span>
                <textarea className="input w-full" name="answer" rows={4}
                  aria-describedby={Array.isArray(answer.answer) && answer.answer.every(item => typeof item === 'string') ? 'answer-format' : undefined}
                  defaultValue={typeof answer.answer === 'string' ? answer.answer
                    : Array.isArray(answer.answer) && answer.answer.every(item => typeof item === 'string')
                      ? answer.answer.join('\n') : JSON.stringify(answer.answer, null, 2)} />
                {Array.isArray(answer.answer) && answer.answer.every(item => typeof item === 'string') && (
                  <small id="answer-format">Enter one answer per line.</small>
                )}
              </label>}
        </> : <p className="text-sm text-gray-600">There are no saved responses for this venue.</p>)}
        {section === 'legal' && <>
          <EditFields fields={legalFields} values={partner} />
          {documents.map(([fileKey, label, urlKey]) => {
            const change = documentChanges[fileKey];
            const hasSavedDocument = Boolean(fieldValue(partner, urlKey));
            const hasPanNumber = fileKey === 'panCard' && Boolean(fieldValue(partner, 'panNumber'));
            return (
              <div key={fileKey} className="space-y-2 rounded-lg border p-3">
                <label><span className="label">{label}</span>
                  <FilePicker aria-label={label} accept="image/*,application/pdf" onChange={event => {
                    const file = event.currentTarget.files?.[0];
                    if (file?.size) setDocumentChanges(previous => ({ ...previous, [fileKey]: file }));
                    event.currentTarget.value = '';
                  }} />
                </label>
                {(change || (change === undefined && (hasSavedDocument || hasPanNumber))) && (
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 break-all">{change?.name ?? (hasSavedDocument ? `Current ${label}` : 'Current PAN number')}</span>
                    <button type="button" aria-label={`Remove ${label}`} className="text-red-700"
                      onClick={() => setDocumentChanges(previous => ({ ...previous, [fileKey]: change ? undefined : null }))}>Remove</button>
                  </div>
                )}
                {change === null && (
                  <div className="flex items-center justify-between gap-2 text-sm">
                    <span>Will be removed when saved</span>
                    <button type="button" aria-label={`Undo removal of ${label}`}
                      onClick={() => setDocumentChanges(previous => ({ ...previous, [fileKey]: undefined }))}>Undo</button>
                  </div>
                )}
              </div>
            );
          })}
        </>}
        {section === 'photos' && !service && (
          <p className="text-sm text-gray-600">Select a category first to manage photos.</p>
        )}
        {(section === 'photos' || section === 'services') && service && <section className="space-y-3">
          {section === 'services' && <h4 className="text-sm font-semibold">Service photos</h4>}
          <div className="grid gap-3 sm:grid-cols-2">
            {photos.map((photo, index) => {
              const cover = service ? photoCover === photo.imageUrl : photo.isPrimary;
              return <div key={photo.id} className="space-y-2 rounded-lg border p-2">
                <img className="aspect-video w-full rounded object-cover" src={resolveAssetUrl(photo.imageUrl)} alt={photo.caption || `Photo ${index + 1}`} />
                <div className="flex flex-wrap items-center gap-2">
                  {cover ? <span className="text-sm font-medium">Cover photo</span>
                    : <button type="button" className="btn-secondary" onClick={() => mutation.mutate({ save: () => venuesApi.setPrimaryPhoto(photo.id) })}>Set as cover</button>}
                  {removePhotoId === photo.id ? <>
                    <button type="button" className="btn-secondary text-red-700" onClick={() => mutation.mutate({ save: () => venuesApi.removePhoto(photo.id) })}>Confirm removal</button>
                    <button type="button" className="btn-secondary" onClick={() => setRemovePhotoId('')}>Keep photo</button>
                  </> : <button type="button" className="btn-secondary text-red-700" onClick={() => setRemovePhotoId(photo.id)}>Remove photo</button>}
                </div>
              </div>;
            })}
          </div>
          <label><span className="label">Add photos</span>
            <FilePicker aria-label="Add photos" multiple accept="image/*" onChange={event => {
              const added = Array.from(event.currentTarget.files ?? []);
              let hasDuplicate = false;
              const existingNames = new Set([
                ...selectedFiles.flatMap(file => photoNameTokens(file.name)),
                ...uploadedNames,
              ]);
              const uniqueAdded: File[] = [];
              for (const file of added) {
                const names = photoNameTokens(file.name);
                if (names.some(name => existingNames.has(name))) {
                  hasDuplicate = true;
                } else {
                  names.forEach(name => existingNames.add(name));
                  uniqueAdded.push(file);
                }
              }
              if (uniqueAdded.length) setSelectedFiles(files => [...files, ...uniqueAdded]);
              setPhotoValidationError(hasDuplicate ? 'Upload different image.' : null);
              event.currentTarget.value = '';
            }} />
          </label>
          <p className="text-xs text-gray-500">Select up to 12 photos per upload, 5 MB each.</p>
          {photoValidationError && (
            <p role="alert" className="text-xs font-medium text-red-600">{photoValidationError}</p>
          )}
          {selectedFiles.length > 0 && <ul className="space-y-1">
            {selectedFiles.map((file, index) => (
              <li key={`${file.name}-${index}`} className="flex items-center justify-between gap-2 text-sm">
                <span className="min-w-0 break-all">{file.name}</span>
                <button type="button" aria-label={`Remove selected photo ${file.name}`} className="text-red-700"
                  onClick={() => setSelectedFiles(files => files.filter((_, position) => position !== index))}>Remove</button>
              </li>
            ))}
          </ul>}
          <button type="button" className="btn-secondary" disabled={!selectedFiles.length || mutation.isPending}
            onClick={() => mutation.mutate({ save: uploadPhotos })}>
            Upload photos{selectedFiles.length > 0 && ` (${selectedFiles.length})`}
          </button>
        </section>}
      </fieldset>
      {mutation.isError && <p role="alert" className="text-sm text-red-700">{errorMessage(mutation.error)}</p>}
      <div className="flex justify-end gap-2">
        <button type="button" className="btn-secondary" disabled={mutation.isPending} onClick={close}>{section === 'photos' ? 'Done' : 'Cancel'}</button>
        {section !== 'photos' && <button type="submit" className="btn-primary" disabled={mutation.isPending || unavailable}>
          {mutation.isPending ? 'Saving…' : 'Save changes'}
        </button>}
      </div>
    </form>
  </Modal>;
}
