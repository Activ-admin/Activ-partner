import { useQuery } from '@tanstack/react-query';
import { questionsApi } from '../../api/questions.api';
import { venuesApi } from '../../api/venues.api';
import { FilePicker } from '../../components/ui/FilePicker';
import type { Category, Question } from '../../types';
import { Label, QuestionField } from './QuestionField';

const photoTypes = ['image/jpeg', 'image/png'];
const documentTypes = [...photoTypes, 'application/pdf'];
const maxFileSize = 5 * 1024 * 1024;

type ActivityAnswer = string | number | string[] | File;
export type CategoryActivity = {
  photos: File[];
  answers: Record<string, ActivityAnswer | undefined>;
  amenities: string[];
};

export const emptyActivity: CategoryActivity = { photos: [], answers: {}, amenities: [] };

export const categoryQuestionsKey = (id: string) => ['venue-category-questions', id];

export function categorySetup(
  previousCategoryIds: string[],
  categoryIds: string[],
  activities: Array<{ category: Category; activity: CategoryActivity; questions?: Question[] }>,
) {
  const form = new FormData();
  let fileCount = 0;
  const addFile = (file: File) => {
    form.append('files', file);
    return fileCount++;
  };
  const setups = activities.map(({ category, activity, questions }) => {
    const fail = (message: string): never => { throw new Error(`${category.name}: ${message}`); };
    if (!questions) throw new Error(`${category.name}: Wait for the category questions to load.`);
    if (activity.photos.length < 4 || activity.photos.length > 12 ||
        activity.photos.some(file => !photoTypes.includes(file.type) || file.size > maxFileSize || !file.size)) {
      fail('Choose 4–12 JPG or PNG photos, up to 5 MB each.');
    }
    if (!activity.amenities.length) fail('Select at least one amenity.');
    const answers = [];
    const fileAnswers = [];
    for (const question of questions) {
      const value = activity.answers[question.id];
      const answer = typeof value === 'string' ? value.trim() : value;
      if (answer === undefined || answer === '' || (Array.isArray(answer) && !answer.length)) {
        if (question.isRequired) fail(`Answer “${question.questionText}”.`);
        continue;
      }
      if (answer instanceof File) {
        if (!documentTypes.includes(answer.type) || answer.size > maxFileSize || !answer.size) {
          fail(`Choose a PDF, JPG or PNG up to 5 MB for “${question.questionText}”.`);
        }
        fileAnswers.push({ questionId: question.id, fileIndex: addFile(answer) });
        continue;
      }
      if (typeof answer === 'string' &&
          (answer.length < (question.minLength ?? 0) || answer.length > (question.maxLength ?? Infinity))) {
        fail(`Check the answer length for “${question.questionText}”.`);
      }
      if (typeof answer === 'number' && (answer < 0 || !Number.isFinite(answer))) {
        fail(`Enter a valid number for “${question.questionText}”.`);
      }
      answers.push({ questionId: question.id, answer });
    }
    return { categoryId: category.id, photos: activity.photos.map(addFile), answers, fileAnswers, amenities: activity.amenities };
  });
  if (fileCount > 48) throw new Error('Save up to 48 files at a time. Select fewer new categories for this save.');
  form.append('setup', JSON.stringify({ previousCategoryIds, categoryIds, activities: setups }));
  return form;
}

export function AmenityCheckboxes({
  legend,
  hint,
  selected,
  preserved = [],
  onChange,
}: {
  legend: string;
  hint?: string;
  selected: string[];
  preserved?: string[];
  onChange: (next: string[]) => void;
}) {
  const amenities = useQuery({
    queryKey: ['active-amenities'],
    queryFn: async () => {
      const { data } = await venuesApi.getActiveAmenities();
      if (!Array.isArray(data?.data)) throw new Error('Invalid amenities');
      return data.data as { title: string }[];
    },
  });
  const catalogTitles = (amenities.data ?? []).map(item => item.title);
  const options = [...new Set([...catalogTitles, ...preserved])];

  return (
    <fieldset className="space-y-2">
      <legend className="font-medium">{legend}</legend>
      {hint && <p className="text-sm text-gray-600">{hint}</p>}
      {amenities.isPending && <p role="status">Loading amenities…</p>}
      {amenities.isError && <button type="button" className="btn-secondary" onClick={() => void amenities.refetch()}>Retry loading amenities</button>}
      <div className="grid gap-2 sm:grid-cols-2">
        {options.map(title => (
          <label key={title} className="flex items-center gap-2">
            <input type="checkbox" className="shrink-0" checked={selected.includes(title)} onChange={event => onChange(
              event.target.checked ? [...selected, title] : selected.filter(item => item !== title),
            )} />
            {title}
          </label>
        ))}
      </div>
    </fieldset>
  );
}

export function CategoryActivityFields({ category, activity, update }: {
  category: Category;
  activity: CategoryActivity;
  update: (patch: Partial<CategoryActivity>) => void;
}) {
  const questions = useQuery({
    queryKey: categoryQuestionsKey(category.id),
    queryFn: async ({ signal }) => {
      const { data } = await questionsApi.getByCategory(category.id, signal);
      if (!Array.isArray(data?.data)) throw new Error('Invalid category questions');
      return data.data as Question[];
    },
  });
  const setAnswer = (id: string, value: ActivityAnswer | undefined) =>
    update({ answers: { ...activity.answers, [id]: value } });

  return (
    <fieldset className="space-y-4 rounded-xl border border-gray-200 p-4">
      <legend className="px-2 font-semibold">{category.name} details</legend>
      <label className="block">
        <span className="label">Activity photos</span>
        <span className="mb-2 block text-sm text-gray-600">Choose 4–12 JPG or PNG photos, up to 5 MB each.</span>
        <FilePicker aria-label="Activity photos" multiple accept={photoTypes.join(',')}
          onChange={event => {
            update({ photos: [...activity.photos, ...Array.from(event.target.files ?? [])] });
            event.currentTarget.value = '';
          }} />
      </label>
      {!!activity.photos.length && <ul className="space-y-2 text-sm">
        {activity.photos.map((file, index) => {
          const otherPhotos = activity.photos.filter((_, position) => position !== index);
          return <li key={`${file.name}-${index}`} className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <span className="min-w-0 break-all">{file.name}</span>
            {index === 0 ? <span className="text-gray-600">Cover photo</span>
              : <button className="text-primary-700" type="button" aria-label={`Set ${file.name} as cover`}
                  onClick={() => update({ photos: [file, ...otherPhotos] })}>Set as cover</button>}
            <button className="text-red-700" type="button" aria-label={`Remove ${file.name}`}
              onClick={() => update({ photos: otherPhotos })}>Remove</button>
          </li>;
        })}
      </ul>}
      <fieldset className="space-y-2">
        <legend className="font-medium">Activity questions</legend>
        {questions.isPending && <p role="status">Loading questions…</p>}
        {questions.isError && <button type="button" className="btn-secondary" onClick={() => void questions.refetch()}>Retry loading questions</button>}
        {questions.data?.map(question => {
          const type = question.questionType.toUpperCase();
          const id = `${category.id}-${question.id}`;
          if (type === 'FILE') {
            return <div key={id}>
              <Label htmlFor={id} required={question.isRequired}>{question.questionText}</Label>
              <FilePicker id={id} accept={documentTypes.join(',')}
                onChange={event => setAnswer(question.id, event.target.files?.[0])} />
              {question.helperText && <p className="mt-1 text-xs text-gray-600">{question.helperText}</p>}
            </div>;
          }
          return <QuestionField key={id} id={id}
            q={{ ...question, questionType: type, options: question.options?.map(String) }}
            value={activity.answers[question.id]} onChange={value => setAnswer(question.id, value)} />;
        })}
      </fieldset>
      <AmenityCheckboxes
        legend="Amenities"
        hint="Select at least one amenity."
        selected={activity.amenities}
        onChange={amenities => update({ amenities })}
      />
    </fieldset>
  );
}
