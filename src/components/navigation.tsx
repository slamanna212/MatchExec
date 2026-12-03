import { logger } from '@/lib/logger/client';
import React, { useState, useEffect, useMemo } from 'react'
import type { JSX } from 'react';
import { Link, useLocation, useNavigate, type NavigateFunction } from 'react-router';
import { AppShell, NavLink, Burger, Group, ActionIcon, useMantineColorScheme, Image, Drawer, Stack, Tooltip, UnstyledButton, Avatar, ScrollArea, Text, Box } from '@mantine/core';
import { useDisclosure } from '@mantine/hooks'
import {
  IconTrophy,
  IconDeviceGamepad2,
  IconSettings,
  IconCode,
  IconSun,
  IconMoon,
  IconHistory,
  IconHash,
  IconAdjustments,
  IconClock,
  IconBrandDiscord,
  IconPaint,
  IconVolume,
  IconInfoCircle,
  IconHome,
  IconSwords,
  IconDatabaseExport,
  IconChartBar,
  IconRss,
  IconTimeline,
} from '@tabler/icons-react'
import type { VersionInfo } from '@/lib/version-client';
import { getVersionInfo } from '@/lib/version-client';
import { apiGet, apiPost } from '@/lib/api';
import classes from './navigation.module.css';

interface NavItemData {
  href: string;
  label: string;
  iconName: string;
  links?: Array<{ href: string; label: string; iconName: string }>;
}

interface NavRenderContext {
  pathname: string | null;
  mounted: boolean;
  iconSize: string;
  fontSize: string | undefined;
  onNavigate?: () => void;
  navigate: NavigateFunction;
  getIcon: (name: string) => React.ComponentType<{ size: string }>;
  desktopCollapsed: boolean;
}

function isNavSectionActive(itemHref: string, pathname: string | null): boolean {
  if (itemHref === '/settings') return Boolean(pathname?.startsWith('/settings'));
  if (itemHref === '/tournaments') return Boolean(pathname?.startsWith('/tournaments'));
  if (itemHref === '/matches') return Boolean(pathname?.startsWith('/matches'));
  if (itemHref === '/series') return Boolean(pathname?.startsWith('/series'));
  return false;
}

function SubNavLink({ link, ctx }: { link: { href: string; label: string; iconName: string }; ctx: NavRenderContext }) {
  const isActive = ctx.mounted && ctx.pathname === link.href;
  return (
    <NavLink
      href={link.href}
      label={link.label}
      leftSection={React.createElement(ctx.getIcon(link.iconName), { size: ctx.iconSize })}
      pl="xl"
      c={isActive ? 'gold.6' : 'gray.0'}
      fw={isActive ? 700 : 400}
      fz={ctx.fontSize}
      onClick={(event) => {
        event.preventDefault();
        ctx.navigate(link.href);
        ctx.onNavigate?.();
      }}
    />
  );
}

function NavItem({ item, ctx }: { item: NavItemData; ctx: NavRenderContext }) {
  const sectionActive = isNavSectionActive(item.href, ctx.pathname);
  const isActive = ctx.mounted && (ctx.pathname === item.href || sectionActive);
  const shouldShowLinks = Boolean(item.links) && sectionActive;

  if (ctx.desktopCollapsed) {
    return (
      <Tooltip key={item.href} label={item.label} position="right" withArrow>
        <UnstyledButton
          className={classes.iconButton}
          data-active={isActive || undefined}
          aria-label={item.label}
          onClick={() => {
            ctx.navigate(item.href);
            ctx.onNavigate?.();
          }}
        >
          {React.createElement(ctx.getIcon(item.iconName), { size: ctx.iconSize })}
        </UnstyledButton>
      </Tooltip>
    );
  }

  return (
    <Box key={item.href}>
      <NavLink
        href={item.href}
        label={item.label}
        leftSection={React.createElement(ctx.getIcon(item.iconName), { size: ctx.iconSize })}
        childrenOffset={0}
        c={isActive ? 'gold.6' : 'gray.0'}
        fw={isActive ? 700 : 400}
        fz={ctx.fontSize}
        onClick={(event) => {
          event.preventDefault();
          ctx.navigate(item.href);
          ctx.onNavigate?.();
        }}
      />
      {shouldShowLinks && item.links?.map((link) => (
        <SubNavLink key={link.href} link={link} ctx={ctx} />
      ))}
    </Box>
  );
}

// Icon map defined once outside the component — avoids object recreation on every render
const ICON_MAP: Record<string, React.ComponentType<{ size: string }>> = {
  home: IconHome,
  feed: IconRss,
  swords: IconSwords,
  history: IconHistory,
  trophy: IconTrophy,
  series: IconTimeline,
  gamepad: IconDeviceGamepad2,
  hash: IconHash,
  settings: IconSettings,
  adjustments: IconAdjustments,
  volume: IconVolume,
  clock: IconClock,
  discord: IconBrandDiscord,
  paint: IconPaint,
  info: IconInfoCircle,
  code: IconCode,
  database: IconDatabaseExport,
  chart: IconChartBar,
};

function getIcon(name: string): React.ComponentType<{ size: string }> {
  return ICON_MAP[name] ?? IconHome;
}

// Static navigation structure — defined outside the component so it's never re-allocated
const STATIC_NAV_ITEMS: NavItemData[] = [
  { label: 'Home',        href: '/',            iconName: 'home' },
  { label: 'Feed',        href: '/feed',         iconName: 'feed' },
  {
    label: 'Matches',
    href: '/matches',
    iconName: 'swords',
    links: [{ label: 'History', href: '/matches/history', iconName: 'history' }],
  },
  {
    label: 'Tournaments',
    href: '/tournaments',
    iconName: 'trophy',
    links: [{ label: 'History', href: '/tournaments/history', iconName: 'history' }],
  },
  {
    label: 'Series',
    href: '/series',
    iconName: 'series',
    links: [{ label: 'History', href: '/series/history', iconName: 'history' }],
  },
  {
    label: 'Settings',
    href: '/settings',
    iconName: 'settings',
    links: [
      { label: 'Application',   href: '/settings/application',   iconName: 'adjustments' },
      { label: 'Stats',         href: '/settings/stats',         iconName: 'chart' },
      { label: 'Announcer',     href: '/settings/announcer',     iconName: 'volume' },
      { label: 'Discord',       href: '/settings/discord',       iconName: 'discord' },
      { label: 'Games',         href: '/settings/games',         iconName: 'gamepad' },
      { label: 'Scheduler',     href: '/settings/scheduler',     iconName: 'clock' },
      { label: 'UI',            href: '/settings/ui',            iconName: 'paint' },
      { label: 'Backup & Restore', href: '/settings/backup-restore', iconName: 'database' },
      { label: 'Info',          href: '/settings/info',          iconName: 'info' },
    ],
  },
];

interface NavigationProps {
  children: React.ReactNode
}

function LogoutButton({ compact }: { compact?: boolean }): JSX.Element | null {
  const [enabled, setEnabled] = useState(false)
  useEffect(() => {
    apiGet<{ enabled?: boolean; authenticated?: boolean }>('/api/auth/status')
      .then(d => setEnabled(!!d.enabled && !!d.authenticated))
      .catch(() => setEnabled(false))
  }, [])
  if (!enabled) return null
  const logout = async () => {
    await apiPost('/api/auth/logout').catch(() => undefined)
    window.location.href = '/login'
  }
  return (
    <UnstyledButton onClick={logout} aria-label="Log out" className={classes.logout}>
      {compact ? '⎋' : 'Log out'}
    </UnstyledButton>
  )
}

/** Version label (update dot / build details tooltip) and the sun-moon theme toggle at the bottom of the sidebar. */
function VersionThemeRow({ versionInfo, onOpenFeed, colorScheme, onToggleColorScheme }: {
  versionInfo: VersionInfo | null;
  onOpenFeed: () => void;
  colorScheme: string;
  onToggleColorScheme: () => void;
}): JSX.Element {
  let version: JSX.Element = <Box />;
  if (versionInfo?.updateAvailable) {
    version = (
      <Tooltip label={`Update available: ${versionInfo.latestVersion}`} position="top" withArrow>
        <Group gap={5} onClick={onOpenFeed} style={{ cursor: 'pointer' }}>
          <Box component="span" className={classes.version}>{versionInfo.version}</Box>
          <Box component="span" className={classes.updateDot} />
        </Group>
      </Tooltip>
    );
  } else if (versionInfo) {
    const details = versionInfo.isDev
      ? `Branch: ${versionInfo.branch} | Commit: ${versionInfo.commitHash}`
      : `Branch: ${versionInfo.branch} | Env: ${versionInfo.platform ?? 'unknown'}`;
    version = (
      <Tooltip label={details} position="top" withArrow>
        <Box className={classes.version} style={{ cursor: 'help' }}>{versionInfo.version}</Box>
      </Tooltip>
    );
  }
  return (
    <Group justify="space-between" gap="xs">
      {version}
      {/* Sun / Moon pill toggle */}
      <UnstyledButton onClick={onToggleColorScheme} aria-label="Toggle color scheme" className={classes.togglePill}>
        <Box className={classes.toggleSide} data-active={colorScheme === 'light' ? 'sun' : undefined}><IconSun size="14" /></Box>
        <Box className={classes.toggleSide} data-active={colorScheme === 'dark' ? 'moon' : undefined}><IconMoon size="14" /></Box>
      </UnstyledButton>
    </Group>
  );
}

export function Navigation({ children }: NavigationProps): JSX.Element {
  const [opened, { toggle }] = useDisclosure(false)
  const { colorScheme, toggleColorScheme } = useMantineColorScheme()
  const navigate = useNavigate();
  const { pathname } = useLocation();
  const [mounted, setMounted] = useState(false)
  const [versionInfo, setVersionInfo] = useState<VersionInfo | null>(null)
  const [desktopCollapsed, setDesktopCollapsed] = useState(false)

  // Delay rendering until client is mounted to avoid hydration mismatches
  // rAF defers the setState call out of the synchronous effect body, satisfying the
  // react-compiler rule while still giving us the client-only flag we need.
  useEffect(() => {
    const frame = requestAnimationFrame(() => {
      const saved = localStorage.getItem('sidebar-collapsed');
      if (saved === 'true') setDesktopCollapsed(true);
      setMounted(true);
    });

    // Fetch version info from API
    getVersionInfo().then(setVersionInfo).catch((error) => {
      logger.error('Failed to fetch version info:', error);
    });

    return () => cancelAnimationFrame(frame);
  }, [])

  const toggleDesktopSidebar = () => {
    setDesktopCollapsed(prev => {
      const next = !prev;
      localStorage.setItem('sidebar-collapsed', String(next));
      return next;
    });
  };

  // Append dev-only item at runtime so the static array stays pure
  const navigationItems = useMemo(() => [
    ...STATIC_NAV_ITEMS,
    ...(import.meta.env.DEV ? [{ label: 'Dev', href: '/dev', iconName: 'code' }] : []),
  ], [])

  // Prevent hydration mismatch by not rendering until mounted
  if (!mounted) {
    return (
      <AppShell
        header={{ height: { base: 60, md: 0 } }}
        navbar={{
          width: { base: 200, md: 250 },
          breakpoint: 'md',
          collapsed: { mobile: true, desktop: false },
        }}
        padding="md"
      >
        <AppShell.Header hiddenFrom="md" withBorder={false} className={classes.header}>
          <Group h="100%" px="md">
            <Image
              src="/logo.svg"
              alt="MatchExec Logo"
              w={40}
              h={40}
              fit="contain"
            />
            <Burger opened={false} onClick={() => {}} size="sm" aria-label="Open navigation" color="gray.0" />
          </Group>
        </AppShell.Header>
        <AppShell.Navbar p="md" withBorder={false} className={`${classes.surface} ${classes.navbar}`}>
          <AppShell.Section>
            <Group mb="md" justify="center" hiddenFrom="base" visibleFrom="md">
              <Image
                src="/logo.svg"
                alt="MatchExec Logo"
                w={80}
                h={80}
                fit="contain"
              />
            </Group>
          </AppShell.Section>
          <AppShell.Section grow />
          <AppShell.Section>
            <Group mt="md" justify="center">
              <ActionIcon variant="outline" size={30} onClick={() => {}} color="gray.0">
                <IconMoon size="16" />
              </ActionIcon>
            </Group>
          </AppShell.Section>
        </AppShell.Navbar>
        <AppShell.Main>{children}</AppShell.Main>
      </AppShell>
    )
  }

  const renderNavItems = (options?: { onNavigate?: () => void; large?: boolean; collapsed?: boolean }) => {
    const ctx: NavRenderContext = {
      pathname,
      mounted,
      iconSize: options?.large ? '1.25rem' : '1rem',
      fontSize: options?.large ? '1rem' : undefined,
      onNavigate: options?.onNavigate,
      navigate,
      getIcon,
      desktopCollapsed: options?.collapsed ?? false,
    };
    return navigationItems.map((item) => <NavItem key={item.href} item={item} ctx={ctx} />);
  };

  return (
    <AppShell
      header={{ height: { base: 60, md: 0 } }}
      navbar={{
        width: { base: 200, md: desktopCollapsed ? 60 : 250 },
        breakpoint: 'md',
        collapsed: { mobile: true, desktop: false },
      }}
      transitionDuration={250}
      transitionTimingFunction="ease"
      padding="md"
    >
      <AppShell.Header hiddenFrom="md" withBorder={false} className={classes.header}>
        <Group h="100%" px="md">
          <Box component={Link} to="/" display="flex">
            <Image
              src="/logo.svg"
              alt="MatchExec Logo"
              w={40}
              h={40}
              fit="contain"
            />
          </Box>
          <Burger
            opened={opened}
            onClick={toggle}
            size="sm"
            aria-label="Toggle navigation"
            color="gray.0"
          />
        </Group>
      </AppShell.Header>

      {/* Mobile Drawer */}
      <Drawer
        opened={opened}
        onClose={toggle}
        position="left"
        size="45%"
        withCloseButton={false}
        hiddenFrom="md"
        classNames={{
          body: `${classes.surface} ${classes.drawerBody}`,
          content: `${classes.surface} ${classes.drawerContent}`,
          inner: classes.drawerInner,
          overlay: classes.drawerOverlay,
        }}
        overlayProps={{ backgroundOpacity: 0.6 }}
        transitionProps={{ transition: 'slide-right', duration: 250 }}
      >
        {/* Drawer Nav Items */}
        <Stack gap={4} flex={1} style={{ overflowY: 'auto' }} p="md" pt="xs">
          {renderNavItems({ onNavigate: toggle, large: true })}
        </Stack>

        {/* Drawer Footer */}
        <Box py={12} px="md" className={classes.footer}>
          <LogoutButton />
          <Box className={classes.separator} />

          {/* Version + theme toggle row */}
          <VersionThemeRow versionInfo={versionInfo} onOpenFeed={() => navigate('/feed')} colorScheme={colorScheme} onToggleColorScheme={toggleColorScheme} />

          {/* User card */}
          <Box className={classes.userCard}>
            <Avatar size={34} radius="xl" fz={17} className={classes.userAvatar}>👽</Avatar>
            <Text fw={600} className={classes.userName}>Space Man</Text>
          </Box>
        </Box>
      </Drawer>

      {/* Desktop Sidebar */}
      <AppShell.Navbar p={desktopCollapsed ? 'xs' : 'md'} withBorder={false} className={`${classes.surface} ${classes.navbar}`}>
        <AppShell.Section>
          <Group mb="xs" justify="center">
            <Tooltip label={desktopCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} position="right" withArrow>
              <UnstyledButton onClick={toggleDesktopSidebar} display="flex" aria-label={desktopCollapsed ? 'Expand sidebar' : 'Collapse sidebar'}>
                <Image
                  src="/logo.svg"
                  alt="MatchExec Logo"
                  w={desktopCollapsed ? 36 : 140}
                  h={desktopCollapsed ? 36 : 140}
                  fit="contain"
                  className={classes.logo}
                />
              </UnstyledButton>
            </Tooltip>
          </Group>
        </AppShell.Section>

        <AppShell.Section grow component={ScrollArea}>
          {renderNavItems({ collapsed: desktopCollapsed })}
        </AppShell.Section>

        <AppShell.Section>
          <Box py={12} px={desktopCollapsed ? 6 : 12} className={classes.footer}>
            <LogoutButton compact={desktopCollapsed} />
            <Box className={classes.separator} />

            {/* Version + theme toggle row (expanded) */}
            {!desktopCollapsed && (
              <VersionThemeRow versionInfo={versionInfo} onOpenFeed={() => navigate('/feed')} colorScheme={colorScheme} onToggleColorScheme={toggleColorScheme} />
            )}

            {/* Collapsed: update badge dot */}
            {desktopCollapsed && versionInfo?.updateAvailable && (
              <Tooltip label={`Update available: ${versionInfo.latestVersion}`} position="right" withArrow>
                <Group justify="center" onClick={() => navigate('/feed')} style={{ cursor: 'pointer' }}>
                  <Box component="span" className={classes.updateDot} />
                </Group>
              </Tooltip>
            )}

            {/* Collapsed: centered theme toggle */}
            {desktopCollapsed && (
              <Tooltip label={colorScheme === 'dark' ? 'Switch to light mode' : 'Switch to dark mode'} position="right" withArrow>
                <UnstyledButton onClick={() => toggleColorScheme()} aria-label="Toggle color scheme" className={classes.toggleButton}>
                  {colorScheme === 'dark' ? <IconSun size="15" /> : <IconMoon size="15" />}
                </UnstyledButton>
              </Tooltip>
            )}

            {/* User card */}
            <Tooltip label="Space Man" position="right" withArrow disabled={!desktopCollapsed}>
              <Box className={classes.userCard} data-collapsed={desktopCollapsed || undefined}>
                <Avatar size={desktopCollapsed ? 30 : 34} radius="xl" fz={desktopCollapsed ? 14 : 17} className={classes.userAvatar}>👽</Avatar>
                {!desktopCollapsed && <Text fw={600} className={classes.userName}>Space Man</Text>}
              </Box>
            </Tooltip>
          </Box>
        </AppShell.Section>
      </AppShell.Navbar>

      <AppShell.Main>{children}</AppShell.Main>
    </AppShell>
  )
}