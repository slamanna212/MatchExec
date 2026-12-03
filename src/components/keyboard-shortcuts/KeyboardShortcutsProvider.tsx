import { useHotkeys, useDisclosure } from '@mantine/hooks';
import { useNavigate } from 'react-router';
import { Modal, Table, Kbd, Text, Stack, Box } from '@mantine/core';
import type { ReactNode } from 'react';
import type { JSX } from 'react';

interface KeyboardShortcutsProviderProps {
  children: ReactNode;
}

const sections = [
  {
    title: 'Navigation',
    shortcuts: [
      { keys: ['T'], description: 'Go to tournaments' },
      { keys: ['M'], description: 'Go to matches' },
      { keys: ['H'], description: 'Go to home' },
      { keys: ['?'], description: 'Show this help' },
    ],
  },
  {
    title: 'Match',
    shortcuts: [
      { keys: ['Ctrl', 'Enter'], description: 'Move match to next phase' },
    ],
  },
  {
    title: 'Scoring',
    shortcuts: [
      { keys: ['↑', '↓'], description: 'Cycle maps' },
      { keys: ['1'], description: 'Blue team wins map' },
      { keys: ['2'], description: 'Red team wins map' },
    ],
  },
];

export function KeyboardShortcutsProvider({ children }: KeyboardShortcutsProviderProps): JSX.Element {
  const navigate = useNavigate();
  const [opened, { open, close }] = useDisclosure(false);

  useHotkeys([
    ['t', () => navigate('/tournaments')],
    ['m', () => navigate('/matches')],
    ['h', () => navigate('/')],
    ['shift+/', open, { usePhysicalKeys: true }],
  ]);

  return (
    <>
      {children}
      <Modal
        opened={opened}
        onClose={close}
        title="Keyboard Shortcuts"
        size="sm"
      >
        <Stack gap="lg">
          {sections.map(section => (
            <Box key={section.title}>
              <Text size="xs" fw={700} tt="uppercase" c="dimmed" mb="xs">
                {section.title}
              </Text>
              <Table withRowBorders={false} verticalSpacing="xs">
                <Table.Tbody>
                  {section.shortcuts.map(shortcut => (
                    <Table.Tr key={shortcut.description}>
                      <Table.Td w={120}>
                        <Text component="span" display="inline-flex" style={{ gap: 4, flexWrap: 'wrap' }}>
                          {shortcut.keys.map((key, i) => (
                            <Box component="span" key={i} display="inline-flex" style={{ alignItems: 'center', gap: 2 }}>
                              {i > 0 && <Box component="span" c="dimmed" fz="0.7rem">+</Box>}
                              <Kbd size="xs">{key}</Kbd>
                            </Box>
                          ))}
                        </Text>
                      </Table.Td>
                      <Table.Td>
                        <Text size="sm" c="dimmed">{shortcut.description}</Text>
                      </Table.Td>
                    </Table.Tr>
                  ))}
                </Table.Tbody>
              </Table>
            </Box>
          ))}
        </Stack>
      </Modal>
    </>
  );
}
