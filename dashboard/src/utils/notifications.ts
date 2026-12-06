import { notifications } from '@mantine/notifications';

export function successNotification(title: string, message: string) {
  notifications.show({ title, message, color: 'green' });
}

export function errorNotification(title: string, err: unknown) {
  const message = err instanceof Error ? err.message : String(err);
  notifications.show({ title, message, color: 'red' });
}
