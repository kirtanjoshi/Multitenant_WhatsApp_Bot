import {
  Alert,
  Badge,
  Button,
  Code,
  CopyButton,
  Group,
  Modal,
  Paper,
  Select,
  Stack,
  Table,
  Text,
  TextInput,
} from '@mantine/core';
import { useForm } from '@mantine/form';
import { useState } from 'react';
import {
  APIAddBridgeProject,
  APICancelBridgeJob,
  APIDeleteBridgeProject,
  APIGetBridgeJobs,
  APIGetBridgeProjects,
  APIGetBridgeWorkers,
  APIMintWorkerToken,
} from '../api/bridge.api';
import { PageHeader } from '../components/common/PageHeader';
import { CodingRunner } from '../dto/bridge.dto';
import { useApiQuery } from '../hooks/use-api-query';
import { useSessionStore } from '../store/useSessionStore';
import {
  errorNotification,
  successNotification,
} from '../utils/notifications';

export function CodingBridgePage() {
  const token = useSessionStore((s) => s.token);
  const baseUrl = useSessionStore((s) => s.baseUrl);
  const [addOpen, setAddOpen] = useState(false);
  const [minted, setMinted] = useState<string | null>(null);
  const keyPrefix = token ? `${baseUrl}:${token.slice(0, 12)}` : null;

  const projects = useApiQuery(
    keyPrefix ? `APIGetBridgeProjects:${keyPrefix}` : null,
    () => APIGetBridgeProjects(),
  );
  const workers = useApiQuery(
    keyPrefix ? `APIGetBridgeWorkers:${keyPrefix}` : null,
    () => APIGetBridgeWorkers(),
  );
  const jobs = useApiQuery(
    keyPrefix ? `APIGetBridgeJobs:${keyPrefix}` : null,
    () => APIGetBridgeJobs(),
  );

  const form = useForm({
    initialValues: {
      name: '',
      rootPath: '',
      runner: 'antigravity' as CodingRunner,
      antigravityProjectId: '',
    },
    validate: {
      name: (v) => (v.trim() ? null : 'Project name is required'),
      rootPath: (v) => (v.trim() ? null : 'Absolute folder path is required'),
    },
  });

  const handleAddProject = form.onSubmit(async (values) => {
    try {
      await APIAddBridgeProject({
        name: values.name.trim(),
        rootPath: values.rootPath.trim(),
        runner: values.runner,
        antigravityProjectId: values.antigravityProjectId.trim() || undefined,
      });
      successNotification('Project registered', `${values.name} added to allowlist.`);
      form.reset();
      setAddOpen(false);
      await projects.mutate();
    } catch (err) {
      errorNotification('Could not register project', err);
    }
  });

  const handleMintWorker = async () => {
    try {
      const res = await APIMintWorkerToken('laptop-worker');
      setMinted(res.workerToken);
      await workers.mutate();
    } catch (err) {
      errorNotification('Could not mint worker token', err);
    }
  };

  const handleRemoveProject = async (id: string) => {
    try {
      await APIDeleteBridgeProject(id);
      await projects.mutate();
    } catch (err) {
      errorNotification('Could not remove project', err);
    }
  };

  const handleCancelJob = async (id: string) => {
    try {
      await APICancelBridgeJob(id);
      successNotification('Cancel requested', `Job ${id.slice(0, 8)} updated.`);
      await jobs.mutate();
    } catch (err) {
      errorNotification('Cancel failed', err);
    }
  };

  const runCmd = minted
    ? `$env:CONTROL_PLANE_URL="${baseUrl}"; $env:BRIDGE_WORKER_TOKEN="${minted}"; node worker/bridge-worker.mjs`
    : '';

  return (
    <Stack gap="md">
      <PageHeader
        title="Coding Bridge"
        subtitle="Register local project folders and connect your laptop worker (Antigravity or Claude Code)."
        actions={
          <>
            <Button variant="default" onClick={handleMintWorker} disabled={!token}>
              Mint worker token
            </Button>
            <Button onClick={() => setAddOpen(true)} disabled={!token}>
              Register project
            </Button>
          </>
        }
      />

      {!token && (
        <Alert color="yellow" title="Operator JWT required">
          Paste your operator JWT in the top bar to manage projects and workers.
        </Alert>
      )}

      <Paper withBorder p="md">
        <Text fw={600} size="sm" mb="xs">
          Connected Laptop Workers
        </Text>
        {(workers.data ?? []).length === 0 ? (
          <Text size="xs" c="dimmed">
            No workers registered yet. Click &ldquo;Mint worker token&rdquo; and run{' '}
            <code>worker/bridge-worker.mjs</code> on your laptop.
          </Text>
        ) : (
          <Group gap="xs">
            {(workers.data ?? []).map((w) => (
              <Badge key={w.workerId} color={w.online ? 'green' : 'gray'}>
                {w.label} — {w.online ? 'online' : 'offline'}
              </Badge>
            ))}
          </Group>
        )}
      </Paper>

      <Paper withBorder>
        <Table striped highlightOnHover>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Project</Table.Th>
              <Table.Th>Runner</Table.Th>
              <Table.Th>Allowed Path</Table.Th>
              <Table.Th>Actions</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(projects.data ?? []).length === 0 ? (
              <Table.Tr>
                <Table.Td colSpan={4}>
                  <Text size="xs" c="dimmed" ta="center" py="sm">
                    No registered project folders yet.
                  </Text>
                </Table.Td>
              </Table.Tr>
            ) : (
              (projects.data ?? []).map((p) => (
                <Table.Tr key={p.id}>
                  <Table.Td fw={600}>{p.name}</Table.Td>
                  <Table.Td>
                    <Badge size="sm" color="blue">
                      {p.runner}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    <Code>{p.rootPath}</Code>
                  </Table.Td>
                  <Table.Td>
                    <Button
                      size="xs"
                      color="red"
                      variant="subtle"
                      onClick={() => handleRemoveProject(p.id)}
                    >
                      Remove
                    </Button>
                  </Table.Td>
                </Table.Tr>
              ))
            )}
          </Table.Tbody>
        </Table>
      </Paper>

      <Paper withBorder>
        <Table striped>
          <Table.Thead>
            <Table.Tr>
              <Table.Th>Recent Coding Jobs</Table.Th>
              <Table.Th>Runner</Table.Th>
              <Table.Th>Status</Table.Th>
              <Table.Th>Action</Table.Th>
            </Table.Tr>
          </Table.Thead>
          <Table.Tbody>
            {(jobs.data ?? []).length === 0 ? (
              <Table.Tr>
                <Table.Td colSpan={4}>
                  <Text size="xs" c="dimmed" ta="center" py="sm">
                    No coding jobs dispatched yet.
                  </Text>
                </Table.Td>
              </Table.Tr>
            ) : (
              (jobs.data ?? []).map((j) => (
                <Table.Tr key={j.id}>
                  <Table.Td>
                    <Text size="sm" fw={600}>
                      {j.projectName}
                    </Text>
                    <Text size="xs" c="dimmed">
                      {j.prompt.slice(0, 80)}
                    </Text>
                  </Table.Td>
                  <Table.Td>{j.runner}</Table.Td>
                  <Table.Td>
                    <Badge
                      size="sm"
                      color={
                        j.status === 'completed'
                          ? 'green'
                          : j.status === 'failed'
                            ? 'red'
                            : 'blue'
                      }
                    >
                      {j.status}
                    </Badge>
                  </Table.Td>
                  <Table.Td>
                    {(j.status === 'queued' || j.status === 'running') && (
                      <Button
                        size="xs"
                        color="red"
                        variant="subtle"
                        onClick={() => handleCancelJob(j.id)}
                      >
                        Cancel
                      </Button>
                    )}
                  </Table.Td>
                </Table.Tr>
              ))
            )}
          </Table.Tbody>
        </Table>
      </Paper>

      <Modal
        opened={addOpen}
        onClose={() => setAddOpen(false)}
        title="Register Local Project"
      >
        <form onSubmit={handleAddProject}>
          <Stack gap="sm">
            <TextInput
              label="Project name"
              placeholder="whatsapp-bot"
              withAsterisk
              {...form.getInputProps('name')}
            />
            <TextInput
              label="Absolute folder path"
              placeholder="E:\Coding\NextInTech\Whatsapp Bot"
              withAsterisk
              {...form.getInputProps('rootPath')}
            />
            <Select
              label="Runner"
              data={[
                { value: 'antigravity', label: 'Antigravity (CreateConversation)' },
                { value: 'claude', label: 'Claude Code CLI (headless)' },
              ]}
              {...form.getInputProps('runner')}
            />
            {form.values.runner === 'antigravity' && (
              <TextInput
                label="Antigravity Project ID (optional)"
                placeholder="Leave blank for default project"
                {...form.getInputProps('antigravityProjectId')}
              />
            )}
            <Group justify="flex-end" mt="sm">
              <Button variant="subtle" onClick={() => setAddOpen(false)}>
                Cancel
              </Button>
              <Button type="submit">Register</Button>
            </Group>
          </Stack>
        </form>
      </Modal>

      <Modal
        opened={Boolean(minted)}
        onClose={() => setMinted(null)}
        title="Worker Token (shown once)"
        size="lg"
      >
        <Stack gap="sm">
          <Text size="sm">
            Run this PowerShell command on your laptop to connect the local worker:
          </Text>
          <Code block>{runCmd}</Code>
          <Group justify="flex-end">
            <CopyButton value={runCmd}>
              {({ copied, copy }) => (
                <Button variant="default" onClick={copy}>
                  {copied ? 'Copied' : 'Copy command'}
                </Button>
              )}
            </CopyButton>
            <Button onClick={() => setMinted(null)}>Done</Button>
          </Group>
        </Stack>
      </Modal>
    </Stack>
  );
}
