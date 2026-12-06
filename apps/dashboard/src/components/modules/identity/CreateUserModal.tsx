import {
  Button,
  Code,
  CopyButton,
  Group,
  Modal,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useState } from 'react';
import { APIAddUser } from '../../../api/identity.api';
import {
  errorNotification,
  successNotification,
} from '../../../utils/notifications';

interface CreateUserModalProps {
  opened: boolean;
  onClose: () => void;
  onCreated: () => void;
}

export function CreateUserModal({
  opened,
  onClose,
  onCreated,
}: CreateUserModalProps) {
  const [submitting, setSubmitting] = useState(false);
  const [issuedCode, setIssuedCode] = useState<string | null>(null);

  const form = useForm({
    initialValues: { displayName: '' },
    validate: {
      displayName: (v) => (v.trim() ? null : 'Display name is required'),
    },
  });

  const handleClose = () => {
    setIssuedCode(null);
    form.reset();
    onClose();
  };

  const handleSubmit = form.onSubmit(async (values) => {
    setSubmitting(true);
    try {
      const res = await APIAddUser(values.displayName.trim());
      setIssuedCode(res.linkCode);
      successNotification(
        'User created',
        'Send the one-time link command from WhatsApp within 10 minutes.',
      );
      onCreated();
    } catch (err) {
      errorNotification('Failed to create user', err);
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <Modal opened={opened} onClose={handleClose} title="Onboard WhatsApp User">
      {issuedCode ? (
        <Stack gap="sm">
          <Text size="sm">
            Have the user send this exact message to the WhatsApp bot within 10
            minutes:
          </Text>
          <Code block>{`link ${issuedCode}`}</Code>
          <Group justify="flex-end">
            <CopyButton value={`link ${issuedCode}`}>
              {({ copied, copy }) => (
                <Button variant="default" onClick={copy}>
                  {copied ? 'Copied' : 'Copy command'}
                </Button>
              )}
            </CopyButton>
            <Button onClick={handleClose}>Done</Button>
          </Group>
        </Stack>
      ) : (
        <form onSubmit={handleSubmit}>
          <Stack gap="sm">
            <TextInput
              label="Display name"
              placeholder="e.g. Kirti Joshi"
              withAsterisk
              {...form.getInputProps('displayName')}
            />
            <Group justify="flex-end" mt="sm">
              <Button variant="subtle" onClick={handleClose}>
                Cancel
              </Button>
              <Button type="submit" loading={submitting}>
                Create & generate link code
              </Button>
            </Group>
          </Stack>
        </form>
      )}
    </Modal>
  );
}
