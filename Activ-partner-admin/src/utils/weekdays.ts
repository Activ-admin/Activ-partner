export const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'] as const;

export function weekdayOrder(day: string): number {
  const name = day.trim().toLowerCase();
  const index = weekdays.findIndex(weekday => {
    const label = weekday.toLowerCase();
    return name === label || name === label.slice(0, 3);
  });
  return index < 0 ? weekdays.length : index;
}
