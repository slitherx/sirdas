export const colors = {
  bg: '#041012',
  panel: '#0a2224',
  panelRaised: '#0e2b2e',
  input: 'rgba(255,255,255,0.04)',
  border: 'rgba(164,226,218,0.14)',
  borderStrong: 'rgba(164,226,218,0.26)',
  text: '#e9f7f4',
  muted: '#8fb3ae',
  mutedSoft: 'rgba(143,179,174,0.68)',
  accent: '#5eead4',
  accentStrong: '#2bb7c9',
  accentInk: '#042423',
  danger: '#fb7185',
  warning: '#fbbf24',
  bubbleIn: '#112f32',
  bubbleOut: '#0f766e',
  bubbleOutEnd: '#0c6377',
  read: '#9af3ff',
} as const;

export const tones = [
  ['#a5f3e8', '#4cc9b9'],
  ['#bfe0ff', '#6aa9e9'],
  ['#ffe0a8', '#e9b05f'],
  ['#e6c8ff', '#b18be8'],
  ['#c7f0b8', '#84c973'],
  ['#ffc9c2', '#ee8b83'],
] as const;

export function toneFor(id: string): readonly [string, string] {
  let hash = 0;
  for (let index = 0; index < id.length; index += 1) {
    hash = (hash * 31 + id.charCodeAt(index)) >>> 0;
  }
  return tones[hash % tones.length] ?? tones[0];
}

export function initials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return '?';
  return parts
    .slice(0, 2)
    .map((part) => part[0]?.toLocaleUpperCase('tr-TR') ?? '')
    .join('');
}

function pad(value: number): string {
  return String(value).padStart(2, '0');
}

export function timeLabel(iso: string): string {
  const date = new Date(iso);
  return `${pad(date.getHours())}:${pad(date.getMinutes())}`;
}

export function listTime(iso?: string): string {
  if (!iso) return '';
  const date = new Date(iso);
  const now = new Date();
  if (date.toDateString() === now.toDateString()) return timeLabel(iso);
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}`;
}

export function dayLabel(iso: string): string {
  const date = new Date(iso);
  const now = new Date();
  const startOfDay = (value: Date) =>
    new Date(value.getFullYear(), value.getMonth(), value.getDate()).getTime();
  const dayDiff = Math.round((startOfDay(now) - startOfDay(date)) / 86_400_000);
  if (dayDiff === 0) return 'Bugün';
  if (dayDiff === 1) return 'Dün';
  return `${pad(date.getDate())}.${pad(date.getMonth() + 1)}.${date.getFullYear()}`;
}
