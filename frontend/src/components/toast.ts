export interface ToastMessage {
  id: number;
  text: string;
  tone: 'done' | 'problem';
}

let messages: ToastMessage[] = [];
let nextId = 1;
const listeners = new Set<() => void>();

function publish(next: ToastMessage[]): void {
  messages = next;
  listeners.forEach((listener) => {
    listener();
  });
}

export function toast(text: string, tone: ToastMessage['tone'] = 'done'): void {
  const id = nextId++;
  publish([...messages.slice(-2), { id, text, tone }]);
  setTimeout(() => {
    publish(messages.filter((message) => message.id !== id));
  }, 6_000);
}

export const toastStore = {
  get: () => messages,
  subscribe: (listener: () => void) => {
    listeners.add(listener);
    return () => listeners.delete(listener);
  },
};
