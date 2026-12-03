import { useState } from 'react';
import type { JSX } from 'react';
import { Modal, Image, ActionIcon, Tooltip, Box } from '@mantine/core';
import { IconZoomIn } from '@tabler/icons-react';

interface SubmissionViewerProps {
  screenshotUrl: string;
}

export function SubmissionViewer({ screenshotUrl }: SubmissionViewerProps): JSX.Element {
  const [zoomed, setZoomed] = useState(false);

  return (
    <Box pos="relative" display="inline-block">
      <Image
        src={screenshotUrl}
        alt="Scorecard screenshot"
        maw="100%" mah={400} bdrs={8} style={{ cursor: 'pointer' }}
        onClick={() => setZoomed(true)}
      />
      <Tooltip label="Zoom">
        <ActionIcon
          pos="absolute" top={8} right={8}
          variant="filled"
          onClick={() => setZoomed(true)}
        >
          <IconZoomIn size={16} />
        </ActionIcon>
      </Tooltip>

      <Modal
        opened={zoomed}
        onClose={() => setZoomed(false)}
        size="xl"
        title="Scorecard Screenshot"
      >
        <Image src={screenshotUrl} alt="Scorecard screenshot" w="100%" />
      </Modal>
    </Box>
  );
}
