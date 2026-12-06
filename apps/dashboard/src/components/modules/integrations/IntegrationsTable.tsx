import {
  Badge,
  Button,
  Group,
  Paper,
  Switch,
  Table,
  Text,
} from '@mantine/core';
import { IntegrationDto } from '../../../dto/integration.dto';

interface IntegrationsTableProps {
  items: IntegrationDto[];
  onToggleEnabled: (item: IntegrationDto) => void;
  onDiscoverTools: (item: IntegrationDto) => void;
  onRevoke: (item: IntegrationDto) => void;
}

export function IntegrationsTable({
  items,
  onToggleEnabled,
  onDiscoverTools,
  onRevoke,
}: IntegrationsTableProps) {
  if (items.length === 0) {
    return (
      <Paper withBorder p="xl">
        <Text size="sm" c="dimmed" ta="center">
          No integrations connected yet. Click &ldquo;Connect MCP&rdquo; to add
          NextForge or any Streamable HTTP MCP server.
        </Text>
      </Paper>
    );
  }

  return (
    <Paper withBorder>
      <Table striped highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Name</Table.Th>
            <Table.Th>Type</Table.Th>
            <Table.Th>Allowed Tools</Table.Th>
            <Table.Th>Status</Table.Th>
            <Table.Th>Actions</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {items.map((item) => (
            <Table.Tr key={item.id}>
              <Table.Td fw={600}>{item.friendlyName}</Table.Td>
              <Table.Td>
                <Badge size="sm" color="blue">
                  {item.type}
                </Badge>
              </Table.Td>
              <Table.Td>{item.allowedTools.length} allowed</Table.Td>
              <Table.Td>
                <Switch
                  checked={item.enabled}
                  onChange={() => onToggleEnabled(item)}
                  label={item.enabled ? 'Enabled' : 'Disabled'}
                />
              </Table.Td>
              <Table.Td>
                <Group gap="xs">
                  {item.type === 'mcp' && (
                    <Button
                      size="xs"
                      variant="default"
                      onClick={() => onDiscoverTools(item)}
                    >
                      Discover tools
                    </Button>
                  )}
                  <Button
                    size="xs"
                    color="red"
                    variant="subtle"
                    onClick={() => onRevoke(item)}
                  >
                    Revoke
                  </Button>
                </Group>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Paper>
  );
}
