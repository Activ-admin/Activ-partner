import { useState, type ComponentPropsWithoutRef } from 'react';

type FilePickerProps = Omit<ComponentPropsWithoutRef<'input'>, 'type' | 'className'>;

export function FilePicker({ onChange, ...props }: FilePickerProps) {
  const [selection, setSelection] = useState('No file chosen');

  return (
    <span className="inline-flex max-w-full items-center gap-2 text-xs text-gray-600">
      <span className="relative shrink-0">
        <input {...props} type="file"
          className="peer absolute inset-0 h-full w-full cursor-pointer opacity-0 disabled:cursor-not-allowed"
          onChange={event => {
            onChange?.(event);
            const files = event.currentTarget.files;
            setSelection(files && files.length > 1 ? `${files.length} files chosen` : files?.[0]?.name ?? 'No file chosen');
          }} />
        <span aria-hidden="true" className="pointer-events-none block rounded-md bg-primary-50 px-3 py-2 font-medium text-primary-700 peer-focus-visible:outline peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-primary-600">
          Choose File
        </span>
      </span>
      <span aria-hidden="true" className="min-w-0 truncate" title={selection}>{selection}</span>
    </span>
  );
}
