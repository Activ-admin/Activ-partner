import React, { useState } from 'react';
import { Calendar, ChevronLeft, ChevronRight, X } from 'lucide-react';

interface DateTimePickerProps {
  value: string;
  onChange: (value: string) => void;
  placeholder?: string;
  showTime?: boolean;
}

const MONTHS = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

export const DateTimePicker: React.FC<DateTimePickerProps> = ({
  value,
  onChange,
  placeholder = 'dd-mm-yyyy --:--',
  showTime = true,
}) => {
  const [open, setOpen] = useState(false);

  const initialDate = value ? new Date(value) : new Date();
  const validInitial = Number.isNaN(initialDate.getTime()) ? new Date() : initialDate;

  const [viewYear, setViewYear] = useState(validInitial.getFullYear());
  const [viewMonth, setViewMonth] = useState(validInitial.getMonth());
  const [selectedDay, setSelectedDay] = useState(validInitial.getDate());
  const [hour12, setHour12] = useState(() => {
    const h = validInitial.getHours() % 12;
    return h === 0 ? 12 : h;
  });
  const [minute, setMinute] = useState(validInitial.getMinutes());
  const [ampm, setAmpm] = useState<'AM' | 'PM'>(validInitial.getHours() >= 12 ? 'PM' : 'AM');

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay();

  const pad = (n: number) => String(n).padStart(2, '0');

  const formatDisplay = (val: string) => {
    if (!val) return '';
    const d = new Date(val);
    if (Number.isNaN(d.getTime())) return val;
    if (!showTime) {
      return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()}`;
    }
    const h = d.getHours() % 12 || 12;
    const ap = d.getHours() >= 12 ? 'PM' : 'AM';
    return `${pad(d.getDate())}-${pad(d.getMonth() + 1)}-${d.getFullYear()} ${pad(h)}:${pad(d.getMinutes())} ${ap}`;
  };

  const handleConfirm = () => {
    if (!showTime) {
      onChange(`${viewYear}-${pad(viewMonth + 1)}-${pad(selectedDay)}`);
      setOpen(false);
      return;
    }
    let h24 = hour12 % 12;
    if (ampm === 'PM') h24 += 12;
    const iso = `${viewYear}-${pad(viewMonth + 1)}-${pad(selectedDay)}T${pad(h24)}:${pad(minute)}`;
    onChange(iso);
    setOpen(false);
  };

  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="input mt-1 flex items-center justify-between text-left w-full"
      >
        <span className={value ? 'text-gray-900' : 'text-gray-400'}>
          {value ? formatDisplay(value) : placeholder}
        </span>
        <Calendar size={16} className="text-gray-500 shrink-0" />
      </button>

      {open && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
          onClick={() => setOpen(false)}
        >
          <div
            className="w-full max-w-md rounded-2xl bg-[#FAFBE8] p-5 shadow-xl border border-gray-200 space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-semibold text-gray-900">
                {showTime ? 'Select Date & Time' : 'Select Date'}
              </h3>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-gray-500 hover:text-gray-800"
                aria-label="Close"
              >
                <X size={18} />
              </button>
            </div>

            {/* Calendar */}
            <div className="rounded-xl bg-white p-3 border border-gray-100">
              <div className="flex items-center justify-between mb-2">
                <button
                  type="button"
                  onClick={() => {
                    if (viewMonth === 0) {
                      setViewMonth(11);
                      setViewYear((y) => y - 1);
                    } else {
                      setViewMonth((m) => m - 1);
                    }
                  }}
                  className="p-1 rounded hover:bg-gray-100"
                >
                  <ChevronLeft size={16} />
                </button>
                <span className="text-sm font-semibold text-gray-900">
                  {MONTHS[viewMonth]} {viewYear}
                </span>
                <button
                  type="button"
                  onClick={() => {
                    if (viewMonth === 11) {
                      setViewMonth(0);
                      setViewYear((y) => y + 1);
                    } else {
                      setViewMonth((m) => m + 1);
                    }
                  }}
                  className="p-1 rounded hover:bg-gray-100"
                >
                  <ChevronRight size={16} />
                </button>
              </div>
              <div className="grid grid-cols-7 text-center text-xs text-gray-400 mb-1">
                {['Su', 'Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa'].map((d) => (
                  <span key={d} className="py-1">{d}</span>
                ))}
              </div>
              <div className="grid grid-cols-7 gap-1 text-center text-xs">
                {Array.from({ length: firstDayOfWeek }).map((_, i) => (
                  <span key={`empty-${i}`} />
                ))}
                {Array.from({ length: daysInMonth }, (_, i) => i + 1).map((day) => {
                  const isSelected = day === selectedDay;
                  return (
                    <button
                      key={day}
                      type="button"
                      onClick={() => setSelectedDay(day)}
                      className={`py-1.5 rounded-lg font-medium transition-colors ${
                        isSelected
                          ? 'bg-gray-900 text-white'
                          : 'text-gray-700 hover:bg-gray-100'
                      }`}
                    >
                      {day}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Time */}
            {showTime && (
              <div className="grid grid-cols-3 gap-3 text-center">
                <div>
                  <span className="text-xs font-medium text-gray-500 block mb-1">Hour</span>
                  <select
                    value={hour12}
                    onChange={(e) => setHour12(Number(e.target.value))}
                    className="input text-center bg-white"
                  >
                    {Array.from({ length: 12 }, (_, i) => i + 1).map((h) => (
                      <option key={h} value={h}>{pad(h)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className="text-xs font-medium text-gray-500 block mb-1">Minute</span>
                  <select
                    value={minute}
                    onChange={(e) => setMinute(Number(e.target.value))}
                    className="input text-center bg-white"
                  >
                    {Array.from({ length: 60 }, (_, i) => i).map((m) => (
                      <option key={m} value={m}>{pad(m)}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <span className="text-xs font-medium text-gray-500 block mb-1">AM / PM</span>
                  <select
                    value={ampm}
                    onChange={(e) => setAmpm(e.target.value as 'AM' | 'PM')}
                    className="input text-center bg-white"
                  >
                    <option value="AM">AM</option>
                    <option value="PM">PM</option>
                  </select>
                </div>
              </div>
            )}

            <p className="text-center text-sm font-medium text-gray-800">
              Selected: {pad(selectedDay)}-{pad(viewMonth + 1)}-{viewYear}
              {showTime ? ` ${pad(hour12)}:${pad(minute)} ${ampm}` : ''}
            </p>

            <div className="flex gap-3">
              <button
                type="button"
                onClick={() => {
                  onChange('');
                  setOpen(false);
                }}
                className="btn-secondary flex-1 rounded-full"
              >
                Clear
              </button>
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="btn-secondary flex-1 rounded-full"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirm}
                className="btn-primary flex-1 rounded-full"
              >
                Confirm
              </button>
            </div>
          </div>
        </div>
      )}
    </>
  );
};
