import type React from 'react';
import { Check } from 'lucide-react';

export const Label: React.FC<{ children: React.ReactNode; required?: boolean; htmlFor?: string }> = ({ children, required, htmlFor }) => (
  <label className="label" htmlFor={htmlFor}>
    {children}{required && <span className="text-red-500 ml-0.5">*</span>}
  </label>
);

export const QuestionField: React.FC<{
  q: { questionType: string; questionText: string; options?: string[] | null; isRequired: boolean; placeholder?: string | null; helperText?: string | null };
  id?: string;
  value: any;
  onChange: (v: any) => void;
}> = ({ q, id, value, onChange }) => {
  const hint = q.helperText ? (
    <p className="text-xs text-gray-400 mt-1">{q.helperText}</p>
  ) : null;

  if (q.questionType === 'TEXTAREA') {
    return (
      <div>
        <Label required={q.isRequired} htmlFor={id}>{q.questionText}</Label>
        <textarea id={id} className="input resize-none" rows={3} placeholder={q.placeholder ?? ''}
          value={value ?? ''} onChange={e => onChange(e.target.value)} />
        {hint}
      </div>
    );
  }

  if (q.questionType === 'NUMBER' || q.questionType === 'NUMBER_STEPPER') {
    return (
      <div>
        <Label required={q.isRequired} htmlFor={id}>{q.questionText}</Label>
        <input id={id} className="input" type="number" step={q.questionType === 'NUMBER_STEPPER' ? 1 : 'any'} placeholder={q.placeholder ?? ''}
          value={value ?? ''}
          onChange={e => onChange(e.target.value === '' ? '' : Number(e.target.value))} />
        {hint}
      </div>
    );
  }

  if (q.questionType === 'DATE') {
    return (
      <div>
        <Label required={q.isRequired} htmlFor={id}>{q.questionText}</Label>
        <input id={id} className="input" type="date" value={value ?? ''} onChange={e => onChange(e.target.value)} />
        {hint}
      </div>
    );
  }

  if (q.questionType === 'SELECT' || q.questionType === 'RADIO') {
    return (
      <div>
        <Label required={q.isRequired} htmlFor={id}>{q.questionText}</Label>
        <div className="flex flex-wrap gap-2 mt-1.5">
          {(q.options ?? []).map(opt => (
            <button key={opt} type="button" aria-pressed={value === opt} onClick={() => onChange(opt)}
              className={`px-3 py-1.5 rounded-lg border text-sm transition-colors ${
                value === opt
                  ? 'border-primary-500 bg-primary-50 text-primary-700 font-medium'
                  : 'border-gray-200 text-gray-600 hover:bg-gray-50'
              }`}>
              {opt}
            </button>
          ))}
        </div>
        {hint}
      </div>
    );
  }

  if (q.questionType === 'MULTISELECT' || q.questionType === 'CHECKBOX') {
    const selected: string[] = Array.isArray(value) ? value : [];
    return (
      <div>
        <Label required={q.isRequired} htmlFor={id}>{q.questionText}</Label>
        <div className="flex flex-wrap gap-2 mt-1.5">
          {(q.options ?? []).map(opt => {
            const active = selected.includes(opt);
            return (
              <button key={opt} type="button" aria-pressed={active}
                onClick={() => onChange(active ? selected.filter(x => x !== opt) : [...selected, opt])}
                className={`px-3 py-1.5 rounded-lg border text-sm transition-colors flex items-center gap-1.5 ${
                  active
                    ? 'border-primary-500 bg-primary-50 text-primary-700 font-medium'
                    : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                }`}>
                {active && <Check size={11} />}
                {opt}
              </button>
            );
          })}
        </div>
        {hint}
      </div>
    );
  }

  // Default: TEXT
  return (
    <div>
      <Label required={q.isRequired} htmlFor={id}>{q.questionText}</Label>
      <input id={id} className="input" placeholder={q.placeholder ?? ''}
        value={value ?? ''} onChange={e => onChange(e.target.value)} />
      {hint}
    </div>
  );
};
