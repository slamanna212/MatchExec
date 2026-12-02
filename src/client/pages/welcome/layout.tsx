import { Outlet, useLocation, useNavigate } from 'react-router';
import { useEffect } from 'react';
import { IconSparkles, IconBrandDiscord, IconMessage } from '@tabler/icons-react';
import { ParticleField } from './ParticleField';
import styles from './welcome.module.css';
import { Box, Text } from '@mantine/core';

function getActiveStep(pathname: string): number {
  if (pathname.startsWith('/welcome/channels-setup')) return 2;
  if (pathname.startsWith('/welcome/discord-setup')) return 1;
  return 0;
}

const STEPS = [
  { num: '01', label: 'Welcome', Icon: IconSparkles },
  { num: '02', label: 'Discord', Icon: IconBrandDiscord },
  { num: '03', label: 'Channels', Icon: IconMessage },
];

function CheckIcon() {
  return (
    <svg width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden>
      <path d="M2.5 7.5l3 3 6-7" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

function Rail({ active, onStepClick }: { active: number; onStepClick: (i: number) => void }) {
  const fillPct = (active / (STEPS.length - 1)) * 100;

  return (
    <Box className={styles.rail}>
      <Box className={styles.track}>
        <Box className={styles.trackFill} w={`${fillPct}%`} />
      </Box>

      <Box className={styles.steps}>
        {STEPS.map((step, i) => {
          let state: 'done' | 'active' | 'todo';
          if (i < active) state = 'done';
          else if (i === active) state = 'active';
          else state = 'todo';

          return (
            <Box key={step.num} className={styles.step}>
              <Box
                className={styles.node}
                data-state={state}
                onClick={() => state === 'done' && onStepClick(i)}
                role={state === 'done' ? 'button' : undefined}
                aria-label={state === 'done' ? `Go to step ${step.label}` : undefined}
              >
                {state === 'done' ? <CheckIcon /> : <step.Icon size={14} />}
              </Box>
              <Box className={styles.stepLabels}>
                <Text ff="monospace" fz={10} lts="0.08em" c={state === 'active' ? 'gold.6' : 'dimmed'}>{step.num}</Text>
                <Text ff="heading" fz={12} fw={700} lts="0.04em" tt="uppercase" c={state === 'todo' ? 'dimmed' : undefined}>{step.label}</Text>
              </Box>
            </Box>
          );
        })}
      </Box>
    </Box>
  );
}

export default function WelcomeLayout() {
  const { pathname } = useLocation();
  const navigate = useNavigate();
  const activeStep = getActiveStep(pathname);
  useEffect(() => {
    // iOS 15-18: setting theme-color to transparent tells Safari to render
    // its toolbar with the native glass material instead of a solid tint.
    const meta = document.querySelector('meta[name="theme-color"]') as HTMLMetaElement | null;
    const prevTheme = meta?.content;
    if (meta) meta.content = 'transparent';

    // iOS 26+: Safari falls back to body background-color when no suitable
    // fixed element is near the bottom edge. Adding this class applies a
    // transparent body background via CSS (same specificity, later source
    // order than the dark-mode rule in globals.css) so the toolbar goes glass.
    document.body.classList.add('welcome-flow');

    return () => {
      if (meta && prevTheme !== undefined) meta.content = prevTheme;
      document.body.classList.remove('welcome-flow');
    };
  }, []);

  const handleStepClick = (step: number) => {
    if (step === 0) navigate('/welcome');
    else if (step === 1) navigate('/welcome/discord-setup');
    else if (step === 2) navigate('/welcome/channels-setup');
    // no-op for unrecognized step
  };

  return (
    <Box className={styles.page}>
      <ParticleField />
      <Box className={styles.content}>
        <Box className={styles.stage}>
          <Rail active={activeStep} onStepClick={handleStepClick} />
          <Box><Outlet /></Box>
        </Box>
      </Box>
    </Box>
  );
}
