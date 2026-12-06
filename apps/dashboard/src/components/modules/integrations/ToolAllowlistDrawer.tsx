import {
  Badge,
  Button,
  Checkbox,
  Drawer,
  Group,
  Loader,
  Paper,
  Stack,
  Text,
} from '@mantine/core';
import { useEffect, useState } from 'react';
import {
  APIDiscoverMcpTools,
  APIUpdateIntegration,
} from '../../../api/integration.api';
import { DiscoveredToolDto, IntegrationDto } from '../../../dto/integration.dto';
import {
  errorNotification,
  successNotification,
} from '../../../utils/notifications';

interface ToolAllowlistDrawerProps {
  integration: IntegrationDto | null;
  onClose: () => void;
  onSaved: () => void;
}

export function ToolAllowlistDrawer({
  integration,
  onClose,
  onSaved,
}: ToolAllowlistDrawerProps) {
  const [tools, setTools] = useState<DiscoveredToolDto[]>([]);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!integration) return;
    setSelected(new Set(integration.allowedTools));
    setLoading(true);
    APIDiscoverMcpTools(integration.id)
      .then((discovered) => setTools(discovered))
      .catch((err) => {
        setTools([]);
        errorNotification('Tool discovery failed', err);
      })
      .finally(() => setLoading(false));
  }, [integration]);

  const toggleTool = (id: string) => {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectReadOnly = () => {
    setSelected(
      new Set(
        tools.filter((t) => t.riskTier === 'read').map((t) => t.namespacedId),
      ),
    );
  };

  const handleSave = async () => {
    if (!integration) return;
    setSaving(true);
    try {
      await APIUpdateIntegration(integration.id, {
        allowedTools: [...selected],
      });
      successNotification(
        'Allowlist updated',
        `${selected.size} tools enabled for ${integration.friendlyName}.`,
      );
      onSaved();
      onClose();
    } catch (err) {
      errorNotification('Failed to save allowlist', err);
    } finally {
      setSaving(false);
    }
  };

  return (
    <Drawer
      opened={Boolean(integration)}
      onClose={onClose}
      position="right"
      size="lg"
      title={
        integration ? `Tools — ${integration.friendlyName}` : 'Discover Tools'
      }
    >
      <Stack gap="sm">
        <Group justify="space-between">
          <Text size="xs" c="dimmed">
            Write tools require single-use approval at runtime (PRD v0.5).
          </Text>
          <Button
            size="xs"
            variant="default"
            onClick={selectReadOnly}
            disabled={loading || tools.length === 0}
          >
            Select read-only
          </Button>
        </Group>

        {loading && (
          <Group justify="center" py="xl">
            <Loader size="sm" />
            <Text size="sm" c="dimmed">
              Querying MCP server…
            </Text>
          </Group>
        )}

        {!loading && tools.length === 0 && (
          <Text size="sm" c="dimmed" py="md">
            No tools discovered. Verify the MCP endpoint and token.
          </Text>
        )}

        {!loading &&
          tools.map((tool) => (
            <Paper key={tool.namespacedId} withBorder p="xs">
              <Group align="flex-start" wrap="nowrap">
                <Checkbox
                  mt={3}
                  checked={selected.has(tool.namespacedId)}
                  onChange={() => toggleTool(tool.namespacedId)}
                />
                <Stack gap={2} style={{ flex: 1 }}>
                  <Group gap="xs">
                    <Text size="sm" fw={600}>
                      {tool.rawName}
                    </Text>
                    <Badge
                      size="xs"
                      color={tool.riskTier === 'write' ? 'yellow' : 'green'}
                    >
                      {tool.riskTier}
                    </Badge>
                  </Group>
                  {tool.description && (
                    <Text size="xs" c="dimmed">
                      {tool.description}
                    </Text>
                  )}
                </Stack>
              </Group>
            </Paper>
          ))}

        <Group justify="flex-end" mt="md">
          <Button variant="subtle" onClick={onClose} disabled={saving}>
            Cancel
          </Button>
          <Button onClick={handleSave} loading={saving} disabled={loading}>
            Save allowlist ({selected.size})
          </Button>
        </Group>
      </Stack>
    </Drawer>
  );
}
