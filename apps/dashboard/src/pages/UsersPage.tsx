import {
  Alert,
  Button,
  Code,
  CopyButton,
  Group,
  Loader,
  Modal,
  Stack,
  Text,
} from '@mantine/core';
import { useState } from 'react';
import { APICreateLinkCode, APIGetUsers } from '../api/identity.api';
import { PageHeader } from '../components/common/PageHeader';
import { CreateUserModal } from '../components/modules/identity/CreateUserModal';
import { UsersTable } from '../components/modules/identity/UsersTable';
import { AdminUserDto } from '../dto/identity.dto';
import { useApiQuery } from '../hooks/use-api-query';
import { useSessionStore } from '../store/useSessionStore';
import { errorNotification } from '../utils/notifications';

export function UsersPage() {
  const token = useSessionStore((s) => s.token);
  const baseUrl = useSessionStore((s) => s.baseUrl);
  const [createOpen, setCreateOpen] = useState(false);
  const [freshCode, setFreshCode] = useState<{
    name: string;
    code: string;
  } | null>(null);

  const { data, error, isLoading, mutate } = useApiQuery(
    token ? `APIGetUsers:${baseUrl}:${token.slice(0, 12)}` : null,
    () => APIGetUsers(),
  );

  const handleGenerateCode = async (user: AdminUserDto) => {
    try {
      const res = await APICreateLinkCode(user.id);
      setFreshCode({ name: user.displayName, code: res.linkCode });
    } catch (err) {
      errorNotification('Could not generate link code', err);
    }
  };

  return (
    <Stack gap="md">
      <PageHeader
        title="WhatsApp Users"
        subtitle="Onboard users and issue 10-minute one-time link codes for @lid / @c.us senders."
        actions={
          <Button onClick={() => setCreateOpen(true)} disabled={!token}>
            Add user
          </Button>
        }
      />

      {!token && (
        <Alert color="yellow" title="Admin JWT required">
          Paste an admin JWT in the top bar (generate one with{' '}
          <code>node apps/backend/scripts/mint-admin-token.js</code>).
        </Alert>
      )}

      {error && (
        <Alert color="red" title="Could not load users">
          {error.message}
        </Alert>
      )}

      {isLoading ? (
        <Loader size="sm" />
      ) : (
        <UsersTable
          users={data ?? []}
          onGenerateCode={handleGenerateCode}
        />
      )}

      <CreateUserModal
        opened={createOpen}
        onClose={() => setCreateOpen(false)}
        onCreated={() => void mutate()}
      />

      <Modal
        opened={Boolean(freshCode)}
        onClose={() => setFreshCode(null)}
        title={freshCode ? `Link code for ${freshCode.name}` : 'Link code'}
      >
        {freshCode && (
          <Stack gap="sm">
            <Text size="sm">Send this from WhatsApp within 10 minutes:</Text>
            <Code block>{`link ${freshCode.code}`}</Code>
            <Group justify="flex-end">
              <CopyButton value={`link ${freshCode.code}`}>
                {({ copied, copy }) => (
                  <Button variant="default" onClick={copy}>
                    {copied ? 'Copied' : 'Copy command'}
                  </Button>
                )}
              </CopyButton>
              <Button onClick={() => setFreshCode(null)}>Done</Button>
            </Group>
          </Stack>
        )}
      </Modal>
    </Stack>
  );
}
