import { ContentShare } from 'amazon-chime-sdk-component-library-react';
import { FC } from 'react';
import { TransformComponent, TransformWrapper } from 'react-zoom-pan-pinch';

const FILL_STYLE = { width: '100%', height: '100%' };

// Without this the mobile browser takes pinch and drag for its own page zoom and scroll.
const WRAPPER_STYLE = { ...FILL_STYLE, touchAction: 'none' };

export const SharedScreenView: FC<{ tileId: number }> = ({ tileId }) => (
  <TransformWrapper
    key={tileId}
    minScale={1}
    maxScale={5}
    wheel={{ wheelDisabled: true }}
    doubleClick={{ mode: 'toggle' }}
  >
    <TransformComponent wrapperStyle={WRAPPER_STYLE} contentStyle={FILL_STYLE}>
      <ContentShare tileId={tileId} />
    </TransformComponent>
  </TransformWrapper>
);
