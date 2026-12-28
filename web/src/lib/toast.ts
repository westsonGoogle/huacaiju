import { reactive } from 'vue';

export interface ToastItem {
  id: number;
  text: string;
  tone: 'info' | 'ok' | 'error';
}

export const toasts = reactive<ToastItem[]>([]);
let seq = 0;

export function toast(text: string, tone: ToastItem['tone'] = 'info', duration = 2400): void {
  const id = ++seq;
  toasts.push({ id, text, tone });
  if (toasts.length > 4) toasts.shift();
  window.setTimeout(() => {
    const i = toasts.findIndex((t) => t.id === id);
    if (i >= 0) toasts.splice(i, 1);
  }, duration);
}
