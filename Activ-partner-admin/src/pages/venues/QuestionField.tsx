import type React from 'react';
import { useId, useState } from 'react';
import { Check } from 'lucide-react';
import { SelectMenu } from '../../components/ui/SelectMenu';

// Match the partner app's unit choices. Factors convert to the first unit in each group.
const unitGroups: Record<string, number>[] = [
  { 'sq ft': 1, 'sq m': 1 / 0.09290304 },
  { m: 1, ft: 0.3048 },
  { mins: 1, hours: 60 },
];

export const Label: React.FC<{ children: React.ReactNode; required?: boolean; htmlFor?: string }> = ({ children, required, htmlFor }) => (
  <label className="label" htmlFor={htmlFor}>
    {children}{required && <span className="text-red-500 ml-0.5">*</span>}
  </label>
);

export const QuestionField: React.FC<{
  q: { questionType: string; questionText: string; options?: (string | { label: string; value: string })[] | null; isRequired: boolean; placeholder?: string | null; helperText?: string | null; minLength?: number | null; maxLength?: number | null; unit?: string | null };
  id?: string;
  value: any;
  onChange: (v: any) => void;
}> = ({ q, id: fieldId, value, onChange }) => {
  const generatedId = useId();
  const id = fieldId ?? generatedId;
  const type = q.questionType.trim().toUpperCase();
  const baseUnit = q.unit === 'meters' ? 'm' : q.unit === 'min' ? 'mins' : q.unit;
  const [selectedUnit, setSelectedUnit] = useState<string>();
  const options = Array.isArray(q.options)
    ? q.options.map(option => typeof option === 'string' ? option : option?.label ?? option?.value).filter(Boolean)
    : [];
  const limits = { minLength: q.minLength ?? undefined, maxLength: q.maxLength ?? undefined };
  const hint = q.helperText ? (
    <p className="text-xs text-gray-400 mt-1">{q.helperText}</p>
  ) : null;

  if (type === 'TEXTAREA') {
    return (
      <div>
        <Label required={q.isRequired} htmlFor={id}>{q.questionText}</Label>
        <textarea id={id} className="input resize-none" rows={3} placeholder={q.placeholder ?? ''} {...limits}
          value={value ?? ''} onChange={e => onChange(e.target.value)} />
        {hint}
      </div>
    );
  }

  if (type === 'NUMBER' || type === 'NUMBER_STEPPER') {
    const units = type === 'NUMBER' && baseUnit
      ? unitGroups.find(group => Object.keys(group).includes(baseUnit))
      : undefined;
    const displayUnit = selectedUnit ?? baseUnit;
    const ratio = units && baseUnit && displayUnit ? units[baseUnit] / units[displayUnit] : 1;
    const displayValue = ratio === 1 || value == null || value === '' || !Number.isFinite(Number(value))
      ? value ?? ''
      : Number((Number(value) * ratio).toPrecision(15));
    return (
      <div>
        <Label required={q.isRequired} htmlFor={id}>{q.questionText}</Label>
        <div className="flex gap-2">
          <input id={id} className="input min-w-0 flex-1" type="number" min={0}
            step={type === 'NUMBER_STEPPER' ? 1 : 'any'}
            placeholder={baseUnit === displayUnit ? q.placeholder ?? '' : undefined}
            value={displayValue}
            onChange={e => onChange(e.target.value === '' ? '' : e.target.valueAsNumber / ratio)} />
          {units && displayUnit && <SelectMenu className="w-28 shrink-0"
            ariaLabel={`${q.questionText} unit`} value={displayUnit}
            placeholder="Select unit" onChange={setSelectedUnit}
            options={Object.keys(units).map(unit => ({ value: unit, label: unit }))} />}
        </div>
        {q.unit && !units && <span className="text-xs text-gray-500">{q.unit}</span>}
        {hint}
      </div>
    );
  }

  if (type === 'DATE') {
    return (
      <div>
        <Label required={q.isRequired} htmlFor={id}>{q.questionText}</Label>
        <input id={id} className="input" type="date" value={value ?? ''} onChange={e => onChange(e.target.value)} />
        {hint}
      </div>
    );
  }

  if (type === 'SELECT') {
    const selected = value == null ? '' : String(value);
    const items = options.map(option => ({ value: option, label: option }));
    if (selected) items.unshift({ value: '', label: 'Select an option' });
    return (
      <div>
        <Label required={q.isRequired}>{q.questionText}</Label>
        <SelectMenu ariaLabel={q.questionText} value={selected}
          placeholder="Select an option" onChange={onChange} options={items} />
        {hint}
      </div>
    );
  }

  if (type === 'RADIO') {
    return (
      <div>
        <Label required={q.isRequired} htmlFor={id}>{q.questionText}</Label>
        <div className="flex flex-wrap gap-2 mt-1.5">
          {options.map(opt => (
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

  if (type === 'MULTISELECT' || type === 'CHECKBOX') {
    const selected: string[] = Array.isArray(value) ? value : [];
    return (
      <div>
        <Label required={q.isRequired} htmlFor={id}>{q.questionText}</Label>
        <div className="flex flex-wrap gap-2 mt-1.5">
          {options.map(opt => {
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
      <input id={id} className="input" placeholder={q.placeholder ?? ''} {...limits}
        value={value ?? ''} onChange={e => onChange(e.target.value)} />
      {hint}
    </div>
  );
};
