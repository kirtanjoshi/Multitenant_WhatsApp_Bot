import { Badge, Button, Group, Paper, Table, Text } from '@mantine/core';
import { AdminUserDto } from '../../../dto/identity.dto';

interface UsersTableProps {
  users: AdminUserDto[];
  onGenerateCode: (user: AdminUserDto) => void;
}

export function UsersTable({ users, onGenerateCode }: UsersTableProps) {
  if (users.length === 0) {
    return (
      <Paper withBorder p="xl">
        <Text size="sm" c="dimmed" ta="center">
          No users onboarded yet. Click &ldquo;Add user&rdquo; to generate a
          one-time WhatsApp link code.
        </Text>
      </Paper>
    );
  }

  return (
    <Paper withBorder>
      <Table striped highlightOnHover>
        <Table.Thead>
          <Table.Tr>
            <Table.Th>Display Name</Table.Th>
            <Table.Th>Status</Table.Th>
            <Table.Th>Linked WhatsApp IDs</Table.Th>
            <Table.Th>Actions</Table.Th>
          </Table.Tr>
        </Table.Thead>
        <Table.Tbody>
          {users.map((u) => (
            <Table.Tr key={u.id}>
              <Table.Td fw={600}>{u.displayName}</Table.Td>
              <Table.Td>
                <Badge
                  size="sm"
                  color={u.status === 'active' ? 'green' : 'red'}
                >
                  {u.status}
                </Badge>
              </Table.Td>
              <Table.Td>
                {u.senderIds.length === 0 ? (
                  <Text size="xs" c="dimmed">
                    Not linked yet
                  </Text>
                ) : (
                  <Group gap={6}>
                    {u.senderIds.map((sid) => (
                      <Badge key={sid} size="xs" color="gray">
                        {sid}
                      </Badge>
                    ))}
                  </Group>
                )}
              </Table.Td>
              <Table.Td>
                <Button
                  size="xs"
                  variant="default"
                  onClick={() => onGenerateCode(u)}
                >
                  New link code
                </Button>
              </Table.Td>
            </Table.Tr>
          ))}
        </Table.Tbody>
      </Table>
    </Paper>
  );
}
