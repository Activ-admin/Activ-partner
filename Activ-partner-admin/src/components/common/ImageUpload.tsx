import React, { useState } from 'react';
import { X, Image } from 'lucide-react';
import { FilePicker } from '../ui/FilePicker';

interface ImageUploadProps {
  value?: string;
  onChange: (file: File | null, preview: string | null) => void;
  label?: string;
}

export const ImageUpload: React.FC<ImageUploadProps> = ({ value, onChange, label = 'Upload Image' }) => {
  const [preview, setPreview] = useState<string | null>(value || null);

  const handleFile = (file: File) => {
    const reader = new FileReader();
    reader.onloadend = () => {
      const result = reader.result as string;
      setPreview(result);
      onChange(file, result);
    };
    reader.readAsDataURL(file);
  };

  const handleDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file && file.type.startsWith('image/')) handleFile(file);
  };

  const handleRemove = () => {
    setPreview(null);
    onChange(null, null);
  };

  return (
    <div>
      {label && <label className="label">{label}</label>}
      {preview ? (
        <div className="relative w-full h-40 rounded-xl overflow-hidden border border-gray-200">
          <img src={preview} alt="Preview" className="w-full h-full object-cover" />
          <button
            type="button"
            onClick={handleRemove}
            className="absolute top-2 right-2 bg-red-500 text-white rounded-full p-1 hover:bg-red-600"
          >
            <X size={12} />
          </button>
        </div>
      ) : (
        <label
          onDrop={handleDrop}
          onDragOver={(e) => e.preventDefault()}
          className="w-full h-40 border-2 border-dashed border-gray-200 rounded-xl flex flex-col items-center justify-center cursor-pointer hover:border-primary-400 hover:bg-primary-50/50 transition-colors"
        >
          <span className="w-10 h-10 bg-primary-100 rounded-full flex items-center justify-center mb-2">
            <Image size={18} className="text-primary-600" />
          </span>
          <FilePicker aria-label={label || 'Upload image'} accept="image/*"
            onChange={event => { const file = event.target.files?.[0]; if (file) handleFile(file); }} />
          <span className="text-xs text-gray-400 mt-1">Drag and drop a PNG or JPG up to 5 MB</span>
        </label>
      )}
    </div>
  );
};
