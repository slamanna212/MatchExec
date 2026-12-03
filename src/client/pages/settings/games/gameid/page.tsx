import { Text, Stack, Group, Button, TextInput, Skeleton, Card, Badge, Switch, Anchor, Breadcrumbs, Box, Image, useMantineTheme } from '@mantine/core';
import { useEffect, useMemo, useState } from 'react';
import { Link, useParams } from 'react-router';
import { IconSearch, IconDeviceFloppy } from '@tabler/icons-react';
import { logger } from '@/lib/logger/client';
import { showError, showSuccess } from '@/lib/notifications';
import { PageLayout } from '@/components/PageLayout';
import { apiGet, apiPatch, errorMessage } from '@/lib/api';
import { MapTile } from '@/components/shared/MapTile';
import { accentCardStyle } from '@/components/shared/accent-card';
import { withoutModeVariants } from '@/lib/utils/map-utils';
import classes from './game-settings.module.css';

interface Game {
  id: string;
  name: string;
  genre: string;
  developer: string;
  minPlayers: number;
  maxPlayers: number;
  iconUrl: string;
  coverUrl?: string;
  color?: string;
  supportsAllModes: boolean;
  mapCount: number;
  modeCount: number;
}

interface GameMap {
  id: string;
  name: string;
  modeId: string;
  imageUrl?: string;
  location?: string;
  modeName: string;
  tournament_enabled?: boolean;
}

interface GameMode {
  id: string;
  name: string;
  description?: string;
}

function PoolMapTile({ map, enabled, onToggle }: { map: GameMap; enabled: boolean; onToggle: () => void }) {
  return (
    <MapTile
      name={map.name}
      imageUrl={map.imageUrl}
      subtitle={map.location}
      fluid
      dimmed={!enabled}
      onClick={onToggle}
      role="switch"
      aria-checked={enabled}
      aria-label={map.name}
      tabIndex={0}
      onKeyDown={(e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); onToggle(); } }}
      actions={(
        <Box onClick={(e) => e.stopPropagation()}>
          <Switch checked={enabled} onChange={onToggle} size="sm" aria-label={`${map.name} in pool`} />
        </Box>
      )}
    />
  );
}

export default function GameDetailSettingsPage() {
  const { gameId } = useParams<{ gameId: string }>();
  const theme = useMantineTheme();
  const [game, setGame] = useState<Game | null>(null);
  const [maps, setMaps] = useState<GameMap[]>([]);
  const [modes, setModes] = useState<GameMode[]>([]);
  const [loading, setLoading] = useState(true);
  const [notFound, setNotFound] = useState(false);
  const [search, setSearch] = useState('');
  const [enabled, setEnabled] = useState<Record<string, boolean>>({});
  const [saved, setSaved] = useState<Record<string, boolean>>({});
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!gameId) return;
    async function load() {
      setLoading(true);
      try {
        const [games, mapData, modeData] = await Promise.all([
          apiGet<Game[]>('/api/games').catch(() => [] as Game[]),
          apiGet<GameMap[]>(`/api/games/${gameId}/maps`).catch(() => [] as GameMap[]),
          apiGet<typeof modes>(`/api/games/${gameId}/modes`).catch(() => [] as typeof modes),
        ]);
        const found = games.find(g => g.id === gameId) ?? null;
        setGame(found);
        setNotFound(!found);
        setMaps(withoutModeVariants(mapData));
        const initial: Record<string, boolean> = {};
        mapData.forEach(m => { initial[m.name] = m.tournament_enabled !== false; });
        setEnabled(initial);
        setSaved(initial);
        setModes(modeData);
      } catch (error) {
        logger.error('Error loading game:', error);
      } finally {
        setLoading(false);
      }
    }
    load();
  }, [gameId]);

  const poolCount = maps.filter(m => enabled[m.name] ?? true).length;
  const dirty = Object.keys(enabled).some(name => enabled[name] !== saved[name]);

  const groups = useMemo(() => {
    const q = search.trim().toLowerCase();
    const visible = maps.filter(m => !q
      || m.name.toLowerCase().includes(q)
      || m.location?.toLowerCase().includes(q)
      || m.modeName?.toLowerCase().includes(q));
    if (!game || game.supportsAllModes || modes.length === 0) {
      return visible.length ? [{ name: 'All maps', description: undefined as string | undefined, maps: visible }] : [];
    }
    const result = modes.map(mode => ({
      name: mode.name,
      description: mode.description,
      maps: visible.filter(m => m.modeName === mode.name),
    }));
    const known = new Set(modes.map(m => m.name));
    const other = visible.filter(m => !known.has(m.modeName));
    if (other.length) result.push({ name: 'Other', description: undefined, maps: other });
    return result.filter(g => g.maps.length > 0);
  }, [maps, modes, game, search]);

  const toggle = (name: string) => setEnabled(prev => ({ ...prev, [name]: !(prev[name] ?? true) }));

  const toggleAll = (group: GameMap[]) => {
    const allOn = group.every(m => enabled[m.name] ?? true);
    setEnabled(prev => {
      const next = { ...prev };
      group.forEach(m => { next[m.name] = !allOn; });
      return next;
    });
  };

  const handleSave = async () => {
    if (!game) return;
    setSaving(true);
    const updates = Object.keys(enabled)
      .filter(name => enabled[name] !== saved[name])
      .map(name => ({ name, tournament_enabled: enabled[name] }));
    try {
      await apiPatch(`/api/games/${game.id}/maps`, { updates }, 'Failed to save map pool');
      setSaved({ ...enabled });
      showSuccess('Map pool saved');
    } catch (error) {
      logger.error('Error saving map pool:', error);
      showError(errorMessage(error, 'An error occurred while saving the map pool'));
    } finally {
      setSaving(false);
    }
  };

  if (loading) {
    return (
      <PageLayout>
        <Stack gap="lg">
          <Skeleton height={44} width={240} />
          <Skeleton height={172} radius="md" />
          <Skeleton height={400} radius="md" />
        </Stack>
      </PageLayout>
    );
  }

  if (notFound || !game) {
    return (
      <PageLayout>
        <Stack gap="md">
          <Text c="dimmed">Game not found.</Text>
          <Anchor component={Link} to="/settings/games">Back to Games</Anchor>
        </Stack>
      </PageLayout>
    );
  }

  return (
    <PageLayout>
      <Stack gap="lg">
        <Breadcrumbs>
          <Anchor component={Link} to="/settings" size="sm">Settings</Anchor>
          <Anchor component={Link} to="/settings/games" size="sm">Games</Anchor>
          <Text size="sm" c="dimmed">{game.name}</Text>
        </Breadcrumbs>

        <Box className={classes.hero} style={accentCardStyle(game.color, theme)}>
          {game.coverUrl && <Image src={game.coverUrl} alt="" aria-hidden className={classes.heroBackdrop} />}
          <Group pos="relative" p="md" gap="lg" align="center" wrap="nowrap">
            {game.coverUrl && <Image src={game.coverUrl} alt="" w={88} h={132} fit="cover" radius="sm" className={classes.heroCover} />}
            <Stack gap={8} flex={1} miw={0}>
              <Group gap={10} wrap="nowrap">
                {game.iconUrl && <Image src={game.iconUrl} alt="" w={34} h={34} fit="contain" />}
                <Text ff="heading" fz={{ base: 22, sm: 28 }} fw={700} c="white">{game.name}</Text>
              </Group>
              <Group gap={6}>
                <Badge variant="filled" color="dark" size="sm">{game.mapCount} maps</Badge>
                <Badge variant="filled" color="dark" size="sm">{game.modeCount} modes</Badge>
                <Badge variant="filled" color="dark" size="sm">{game.minPlayers}–{game.maxPlayers} players</Badge>
              </Group>
            </Stack>
            <Box ta="right" style={{ flexShrink: 0 }}>
              <Text ff="heading" fz={34} fw={700} lh={1} c={game.color || 'gray.6'}>
                {poolCount}<Text span fz={20} c="gray.4"> / {maps.length}</Text>
              </Text>
              <Text size="sm" c="gray.4" mt={4}>maps in pool</Text>
            </Box>
          </Group>
        </Box>

        <Card padding="lg" radius="md" withBorder>
          <Stack gap="xl">
            <Group justify="space-between" align="flex-end" gap="md">
              <Box>
                <Text size="lg" fw={600}>Map Pool</Text>
                <Text size="sm" c="dimmed">Maps switched off are never picked for tournaments or series.</Text>
              </Box>
              <TextInput
                placeholder="Search maps..."
                leftSection={<IconSearch size={16} />}
                value={search}
                onChange={(e) => setSearch(e.currentTarget.value)}
                w={{ base: '100%', sm: 280 }}
              />
            </Group>

            {groups.length === 0 && (
              <Text c="dimmed" ta="center" py="xl">
                {maps.length === 0 ? 'No maps found for this game.' : `No maps matching "${search}"`}
              </Text>
            )}

            {groups.map(group => {
              const on = group.maps.filter(m => enabled[m.name] ?? true).length;
              return (
                <Stack key={group.name} gap="sm">
                  <Group gap="md" align="baseline" wrap="wrap">
                    <Text fw={600}>{group.name}</Text>
                    {group.description && <Text size="sm" c="dimmed" flex={1} miw={160}>{group.description}</Text>}
                    <Text size="sm" c="dimmed" ml="auto">{on} of {group.maps.length}</Text>
                    <Anchor component="button" type="button" size="sm" fw={600} onClick={() => toggleAll(group.maps)}>Toggle all</Anchor>
                  </Group>
                  <Box className={classes.mapGrid}>
                    {group.maps.map(map => (
                      <PoolMapTile key={map.id} map={map} enabled={enabled[map.name] ?? true} onToggle={() => toggle(map.name)} />
                    ))}
                  </Box>
                </Stack>
              );
            })}

            <Group justify="flex-end">
              <Button leftSection={<IconDeviceFloppy size={16} />} loading={saving} disabled={!dirty} onClick={handleSave}>
                Save Settings
              </Button>
            </Group>
          </Stack>
        </Card>
      </Stack>
    </PageLayout>
  );
}
