import {
  Button,
  Group,
  Modal,
  PasswordInput,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useState } from 'react';
import { APIAddIntegration } from '../../../api/integration.api';
import {
  errorNotification,
  successNotification,
} from '../../../utils/notifications';

interface ConnectMcpModalProps {
  opened: boolean;
  onClose: () => void;
  onConnected: () => void;
}

export function ConnectMcpModal({
  opened,
  onClose,
  onConnected,
}: ConnectMcpModalProps) {
  const [submitting, setSubmitting] = useState(false);

  const form = useForm({
    initialValues: {
      friendlyName: 'nextforge',
      endpoint: 'https://nextforgeapi.nxin.tech/mcp',
      bearerToken: '',
    },
    validate: {
      friendlyName: (v) => (v.trim() ? null : 'Name is required'),
      endpoint: (v) =>
        /^https?:\/\/.+/.test(v.trim()) ? null : 'Enter a valid HTTP(S) URL',
      bearerToken: (v) => (v.trim() ? null : 'Bearer token is required'),
    },
  });

  const handleSubmit = form.onSubmit(async (values) => {
    setSubmitting(true);
    try {
      await APIAddIntegration({
        type: 'mcp',
        friendlyName: values.friendlyName.trim(),
        credentials: {
          endpoint: values.endpoint.trim(),
          bearerToken: values.bearerToken.trim(),
        },
      });
      successNotification(
        'MCP connected',
        `${values.friendlyName} credentials saved encrypted. Discover tools next to allowlist them.`,
      );
      form.reset();
      onConnected();
      onClose();
    } catch (err) {
      errorNotification('Failed to connect MCP', err);
    } finally {
      setSubmitting(false);
    }
  });

  return (
    <Modal opened={opened} onClose={onClose} title="Connect MCP Server">
      <form onSubmit={handleSubmit}>
        <Stack gap="sm">
          <Text size="xs" c="dimmed">
            Tokens are encrypted with AES-256-GCM in the control plane and never
            returned or stored in n8n.
          </Text>
          <TextInput
            label="Friendly name"
            placeholder="nextforge"
            withAsterisk
            {...form.getInputProps('friendlyName')}
          />
          <TextInput
            label="Streamable HTTP endpoint"
            placeholder="https://nextforgeapi.nxin.tech/mcp"
            withAsterisk
            {...form.getInputProps('endpoint')}
          />
          <PasswordInput
            label="Bearer token / PAT"
            placeholder="nf_pat_..."
            withAsterisk
            {...form.getInputProps('bearerToken')}
          />
          <Group justify="flex-end" mt="sm">
            <Button variant="subtle" onClick={onClose} disabled={submitting}>
              Cancel
            </Button>
            <Button type="submit" loading={submitting}>
              Connect server
            </Button>
          </Group>
        </Stack>
      </form>
    </Modal>
  );
}
