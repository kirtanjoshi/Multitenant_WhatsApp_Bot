import {
  AppShell,
  Badge,
  Group,
  NavLink,
  PasswordInput,
  Stack,
  Text,
  TextInput,
} from '@mantine/core';
import {
  IconPlugConnected,
  IconTerminal2,
  IconUsers,
} from '@tabler/icons-react';
import { Outlet, useLocation, useNavigate } from 'react-router-dom';
import { APIGetHealth } from '../api/health.api';
import { useApiQuery } from '../hooks/use-api-query';
import { useSessionStore } from '../store/useSessionStore';

export function DashboardLayout() {
  const location = useLocation();
  const navigate = useNavigate();
  const { baseUrl, token, setBaseUrl, setToken } = useSessionStore();

  const { data: health, error: healthErr } = useApiQuery(
    `APIGetHealth:${baseUrl}`,
    () => APIGetHealth(),
  );

  const isHealthy = Boolean(health && !healthErr);

  return (
    <AppShell
      header={{ height: 64 }}
      navbar={{ width: 240, breakpoint: 'sm' }}
      padding="lg"
    >
      <AppShell.Header>
        <Group h="100%" px="md" justify="space-between" wrap="nowrap">
          <Group gap="xs">
            <Text fw={700} size="md">
              WhatsApp AI Admin
            </Text>
            <Badge size="sm" color={isHealthy ? 'green' : 'red'}>
              {isHealthy ? 'Control Plane Up' : 'Offline'}
            </Badge>
          </Group>

          <Group gap="xs" wrap="nowrap">
            <TextInput
              size="xs"
              w={200}
              aria-label="Control plane URL"
              placeholder="http://localhost:3100"
              value={baseUrl}
              onChange={(e) => setBaseUrl(e.currentTarget.value)}
            />
            <PasswordInput
              size="xs"
              w={240}
              aria-label="Operator JWT"
              placeholder="Paste operator JWT…"
              value={token}
              onChange={(e) => setToken(e.currentTarget.value)}
            />
          </Group>
        </Group>
      </AppShell.Header>

      <AppShell.Navbar p="sm">
        <Stack gap={4}>
          <NavLink
            label="MCP & Integrations"
            leftSection={<IconPlugConnected size={16} />}
            active={location.pathname === '/' || location.pathname === '/integrations'}
            onClick={() => navigate('/integrations')}
          />
          <NavLink
            label="WhatsApp Users"
            leftSection={<IconUsers size={16} />}
            active={location.pathname === '/users'}
            onClick={() => navigate('/users')}
          />
          <NavLink
            label="Coding Bridge"
            leftSection={<IconTerminal2 size={16} />}
            active={location.pathname === '/bridge'}
            onClick={() => navigate('/bridge')}
          />
        </Stack>
      </AppShell.Navbar>

      <AppShell.Main>
        <Outlet />
      </AppShell.Main>
    </AppShell>
  );
}
