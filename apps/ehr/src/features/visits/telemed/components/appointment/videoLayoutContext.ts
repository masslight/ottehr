import { createContext, useContext } from 'react';

export const VideoMinimizedContext = createContext<(() => void) | null>(null);

export const useVideoMinimized = (): { isMinimized: boolean; expand: () => void } => {
  const expand = useContext(VideoMinimizedContext);
  return { isMinimized: expand !== null, expand: expand ?? (() => undefined) };
};
