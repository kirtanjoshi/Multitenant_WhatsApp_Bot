import { Alert, Button, Loader, Stack } from '@mantine/core';
import { useState } from 'react';
import {
  APIDeleteIntegration,
  APIGetIntegrations,
  APIUpdateIntegration,
} from '../api/integration.api';
import { PageHeader } from '../components/common/PageHeader';
import { ConnectMcpModal } from '../components/modules/integrations/ConnectMcpModal';
import { IntegrationsTable } from '../components/modules/integrations/IntegrationsTable';
import { ToolAllowlistDrawer } from '../components/modules/integrations/ToolAllowlistDrawer';
import { IntegrationDto } from '../dto/integration.dto';
import { useApiQuery } from '../hooks/use-api-query';
import { useSessionStore } from '../store/useSessionStore';
import {
  errorNotification,
  successNotification,
} from '../utils/notifications';

export function IntegrationsPage() {
  const token = useSessionStore((s) => s.token);
  const baseUrl = useSessionStore((s) => s.baseUrl);
  const [connectOpen, setConnectOpen] = useState(false);
  const [activeToolTarget, setActiveToolTarget] =
    useState<IntegrationDto | null>(null);

  const { data, error, isLoading, mutate } = useApiQuery(
    token ? `APIGetIntegrations:${baseUrl}:${token.slice(0, 12)}` : null,
    () => APIGetIntegrations(),
  );

  const handleToggle = async (item: IntegrationDto) => {
    try {
      await APIUpdateIntegration(item.id, { enabled: !item.enabled });
      successNotification(
        'Integration updated',
        `${item.friendlyName} is now ${!item.enabled ? 'enabled' : 'disabled'}.`,
      );
      await mutate();
    } catch (err) {
      errorNotification('Update failed', err);
    }
  };

  const handleRevoke = async (item: IntegrationDto) => {
    try {
      await APIDeleteIntegration(item.id);
      successNotification(
        'Integration revoked',
        `${item.friendlyName} credentials wiped.`,
      );
      await mutate();
    } catch (err) {
      errorNotification('Revoke failed', err);
    }
  };

  return (
    <Stack gap="md">
      <PageHeader
        title="MCP & Integrations"
        subtitle="Connect Streamable HTTP MCP servers (such as NextForge) and approve allowed tools."
        actions={
          <Button onClick={() => setConnectOpen(true)} disabled={!token}>
            Connect MCP
          </Button>
        }
      />

      {!token && (
        <Alert color="yellow" title="Operator JWT required">
          Paste your operator JWT in the top bar (generate one locally with{' '}
          <code>node apps/backend/scripts/mint-admin-token.js</code>).
        </Alert>
      )}

      {error && (
        <Alert color="red" title="Could not load integrations">
          {error.message}
        </Alert>
      )}

      {isLoading ? (
        <Loader size="sm" />
      ) : (
        <IntegrationsTable
          items={data ?? []}
          onToggleEnabled={handleToggle}
          onDiscoverTools={setActiveToolTarget}
          onRevoke={handleRevoke}
        />
      )}

      <ConnectMcpModal
        opened={connectOpen}
        onClose={() => setConnectOpen(false)}
        onConnected={() => void mutate()}
      />

      <ToolAllowlistDrawer
        integration={activeToolTarget}
        onClose={() => setActiveToolTarget(null)}
        onSaved={() => void mutate()}
      />
    </Stack>
  );
}
